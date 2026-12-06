import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  createEliteStudentRosterController
} from "./eliteClassroomRuntimePreview.js";

import {
  createEliteChairObstacles
} from "./eliteClassroomDeskObstacles.js";

import {
  getEliteStudentAnchorPosition
} from "./eliteClassroomSeating.js";

const store = keys => ({
  keys: () => [...keys],

  requireStudent: studentKey => ({
    studentKey,
    displayLabel: studentKey,
    rawUnapprovedField: "must-not-enter-scene"
  })
});

const keys = Array.from(
  { length: 30 },
  (_, i) => "synthetic-student-" + i
);

function setup() {
  const scene = new THREE.Scene();
  const interactiveMeshes = [];

  const controller = createEliteStudentRosterController({
    scene,
    interactiveMeshes
  });

  return { scene, interactiveMeshes, controller };
}

test("empty store creates no fabricated students", () => {
  const { scene, controller } = setup();

  try {
    assert.deepEqual(controller.syncStore(store([])), {
      state: "empty",
      capacity: 30,
      totalCount: 0,
      visibleCount: 0
    });

    assert.equal(scene.children.length, 0);
  } finally {
    controller.dispose();
  }
});

test("30 real roster records occupy exactly 30 canonical Elite seats", () => {
  const { scene, interactiveMeshes, controller } = setup();

  try {
    const result = controller.syncStore(store(keys));

    assert.equal(result.state, "ready");
    assert.equal(result.visibleCount, 30);
    assert.equal(scene.children.length, 30);
    assert.equal(interactiveMeshes.length, 30);

    const chairs = createEliteChairObstacles();
    const avatarBoxes = [];

    for (let i = 0; i < 30; i++) {
      const mesh = interactiveMeshes[i];
      const anchor = getEliteStudentAnchorPosition(i);
      const chair = chairs[i];

      assert.equal(mesh.userData.studentKey, keys[i]);

      assert.deepEqual(
        Object.keys(mesh.userData).sort(),
        ["displayLabel", "studentKey"]
      );

      assert.deepEqual(
        mesh.position.toArray(),
        [anchor.x, anchor.y, anchor.z]
      );

      const box = new THREE.Box3().setFromObject(mesh);

      // Physical chair collision bounds stay unchanged.
      // HD cosmetics may overhang by a small, bounded amount.
      const xAllowance = 0.025;
      const frontAllowance = 0.012;
      const epsilon = 1e-6;

      assert.ok(anchor.x >= chair.minX);
      assert.ok(anchor.x <= chair.maxX);
      assert.ok(anchor.z >= chair.minZ);
      assert.ok(anchor.z <= chair.maxZ);

      assert.ok(box.min.x >= chair.minX - xAllowance - epsilon);
      assert.ok(box.max.x <= chair.maxX + xAllowance + epsilon);
      assert.ok(box.min.z >= chair.minZ - frontAllowance - epsilon);
      assert.ok(box.max.z <= chair.maxZ + epsilon);

      avatarBoxes.push(box);
    }

    // No two occupied avatar visual bounds may intersect.
    for (let i = 0; i < avatarBoxes.length; i++) {
      for (let j = i + 1; j < avatarBoxes.length; j++) {
        assert.equal(
          avatarBoxes[i].intersectsBox(avatarBoxes[j]),
          false,
          `Avatar seats ${i} and ${j} overlap`
        );
      }
    }

    assert.equal(
      new Set(interactiveMeshes.map(mesh => mesh.geometry)).size,
      8
    );

    assert.equal(
      new Set(interactiveMeshes.map(mesh => mesh.material)).size,
      1
    );
  } finally {
    controller.dispose();
  }
});

test("roster refresh preserves student identity and removes stale avatars", () => {
  const { scene, interactiveMeshes, controller } = setup();

  try {
    controller.syncStore(store(["a", "b"]));

    const oldB = interactiveMeshes[1];

    controller.syncStore(store(["b"]));

    assert.equal(scene.children.length, 1);
    assert.equal(interactiveMeshes.length, 1);
    assert.equal(interactiveMeshes[0], oldB);

    const anchor = getEliteStudentAnchorPosition(0);

    assert.deepEqual(
      oldB.position.toArray(),
      [anchor.x, anchor.y, anchor.z]
    );
  } finally {
    controller.dispose();
  }
});

test("overflow is reported without truncating the application store", () => {
  const { scene, interactiveMeshes, controller } = setup();

  try {
    controller.syncStore(store(keys));

    const overflowKeys = [...keys, "overflow"];
    const input = store(overflowKeys);

    const result = controller.syncStore(input);

    assert.deepEqual(result, {
      state: "overflow",
      capacity: 30,
      totalCount: 31,
      visibleCount: 0
    });

    assert.equal(input.keys().length, 31);
    assert.equal(scene.children.length, 0);
    assert.equal(interactiveMeshes.length, 0);
  } finally {
    controller.dispose();
  }
});

test("invalid identities fail closed without leaving stale avatars", () => {
  const { scene, controller } = setup();

  try {
    controller.syncStore(store(["a"]));

    const result = controller.syncStore(store(["a", "a"]));

    assert.equal(result.state, "invalid");
    assert.equal(result.visibleCount, 0);
    assert.equal(scene.children.length, 0);
  } finally {
    controller.dispose();
  }
});

test("shared avatar resources are disposed exactly once", () => {
  const { scene, interactiveMeshes, controller } = setup();

  controller.syncStore(store(["a", "b"]));

  const mesh = interactiveMeshes[0];

  let geometryDisposals = 0;
  let materialDisposals = 0;

  mesh.geometry.addEventListener("dispose", () => geometryDisposals++);
  mesh.material.addEventListener("dispose", () => materialDisposals++);

  controller.syncStore(store(["b"]));

  assert.equal(geometryDisposals, 0);
  assert.equal(materialDisposals, 0);

  controller.dispose();
  controller.dispose();

  assert.equal(scene.children.length, 0);
  assert.equal(interactiveMeshes.length, 0);
  assert.equal(geometryDisposals, 1);
  assert.equal(materialDisposals, 1);
});

test("App and Elite preview use the existing intelligence-store seam", () => {
  const app = readFileSync(
    new URL("../../App.jsx", import.meta.url),
    "utf8"
  );

  const preview = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  assert.ok(
    app.includes(
      "<EliteClassroomPreviewWorld intelligenceStore={classroomIntelligenceStore}"
    )
  );

  assert.ok(preview.includes("controller.syncStore(intelligenceStore)"));
  assert.ok(preview.includes("}, [intelligenceStore]);"));
  assert.ok(preview.includes("studentRoster?.dispose();"));
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  clockAngles,
  createEliteClassroomWallClock
} from "./eliteClassroomWallClock.js";

import {
  createEliteClassroomRuntimePreview
} from "./eliteClassroomRuntimePreview.js";

import {
  createEliteClassroomVisualDetailsE5
} from "./eliteClassroomVisualDetailsE5.js";

import {
  createEliteClassroomInteriorFidelity
} from "./eliteClassroomInteriorFidelity.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

const near = (a, b) => {
  assert.ok(
    Math.abs(a - b) < 1e-8,
    `${a} != ${b}`
  );
};

const at = (h, m, s, ms = 0) =>
  new Date(2026, 0, 15, h, m, s, ms).getTime();

function setup(mode = "retro") {
  const scene = new THREE.Scene();

  const palette = getEliteClassroomPalette(mode);

  const preview = createEliteClassroomRuntimePreview({
    scene,
    palette
  });

  const details = createEliteClassroomVisualDetailsE5({
    scene,
    palette
  });

  const fidelity = createEliteClassroomInteriorFidelity({
    scene,
    palette
  });

  const interiorRoots = [
    preview.root,
    preview.furniture?.root,
    details.root,
    fidelity.root
  ].filter(Boolean);

  return {
    scene,
    interiorRoots,

    dispose() {
      fidelity.dispose();
      details.dispose();
      preview.dispose();
    }
  };
}

test("midnight, noon and cardinal clock angles", () => {
  for (const h of [0, 12]) {
    const angles = clockAngles(at(h, 0, 0));

    near(angles.hour, 0);
    near(angles.minute, 0);
    near(angles.second, 0);
  }

  near(
    clockAngles(at(3, 0, 0)).hour,
    -Math.PI / 2
  );

  near(
    clockAngles(at(6, 0, 0)).hour,
    -Math.PI
  );

  near(
    clockAngles(at(9, 0, 0)).hour,
    -Math.PI * 1.5
  );
});

test("fractional hour and minute angles are accurate", () => {
  const angles = clockAngles(at(3, 30, 30));

  near(
    angles.hour,
    -2 * Math.PI * (3 + 30 / 60 + 30 / 3600) / 12
  );

  near(
    angles.minute,
    -2 * Math.PI * 30.5 / 60
  );

  near(angles.second, -Math.PI);
});

test("invalid timestamps are rejected", () => {
  for (const value of [NaN, Infinity, 1e20]) {
    assert.throws(() => clockAngles(value));
  }
});

for (const mode of ["retro", "hd"]) {
  test(`actual ${mode} interior supports a safe clock`, () => {
    const world = setup(mode);

    let clock;

    try {
      clock = createEliteClassroomWallClock({
        scene: world.scene,
        interiorRoots: world.interiorRoots,
        now: () => at(10, 10, 0)
      });

      const snapshot = clock.getSnapshot();

      assert.equal(snapshot.placement.wall, "front");
      assert.equal(snapshot.meshCount, 4);
      assert.equal(clock.root.parent, world.scene);

      const bounds = new THREE.Box3()
        .setFromObject(clock.root);

      const board = new THREE.Box3()
        .setFromObject(
          world.scene.getObjectByName("elite-blackboard")
        );

      const ceiling = new THREE.Box3()
        .setFromObject(
          world.scene.getObjectByName("elite-ceiling")
        );

      const wall = new THREE.Box3()
        .setFromObject(
          world.scene.getObjectByName("elite-wall-front-0")
        );

      assert.ok(bounds.min.y > board.max.y);
      assert.ok(bounds.max.y < ceiling.min.y);
      assert.ok(bounds.min.z > wall.max.z);

      const diameter = bounds.max.x - bounds.min.x;
      const geometryTolerance = 1e-6;

      assert.ok(
        Math.abs(diameter - 0.48) < geometryTolerance,
        `Float32 clock diameter mismatch: ${diameter}`
      );

      const materials = new Set();

      clock.root.traverse(object => {
        if (!object.isMesh) return;

        materials.add(object.material);

        assert.equal(object.castShadow, false);
        assert.equal(object.receiveShadow, false);
      });

      assert.equal(materials.size, 1);
    } finally {
      clock?.dispose();
      world.dispose();
    }
  });
}

test("clock catches up after pause and backward time change", () => {
  const world = setup();
  let nowMs = at(10, 10, 10);
  let clock;

  try {
    clock = createEliteClassroomWallClock({
      scene: world.scene,
      interiorRoots: world.interiorRoots,
      now: () => nowMs
    });

    const initial = clock.getSnapshot().angles;

    assert.equal(clock.update(), false);

    nowMs += 500;

    assert.equal(clock.update(), false);
    assert.equal(clock.getSnapshot().angles, initial);

    nowMs = at(11, 45, 59);

    assert.equal(clock.update(), true);

    assert.deepEqual(
      clock.getSnapshot().angles,
      clockAngles(nowMs)
    );

    nowMs = at(9, 0, 0);

    assert.equal(clock.update(), true);

    assert.deepEqual(
      clock.getSnapshot().angles,
      clockAngles(nowMs)
    );
  } finally {
    clock?.dispose();
    world.dispose();
  }
});

test("duplicate clock is rejected and resources dispose once", () => {
  const world = setup();
  let clock;

  try {
    clock = createEliteClassroomWallClock({
      scene: world.scene,
      interiorRoots: world.interiorRoots
    });

    assert.throws(() =>
      createEliteClassroomWallClock({
        scene: world.scene
      })
    );

    let geometryDisposals = 0;
    let materialDisposals = 0;

    const materials = new Set();

    clock.root.traverse(object => {
      if (!object.isMesh) return;

      object.geometry.addEventListener(
        "dispose",
        () => geometryDisposals++
      );

      materials.add(object.material);
    });

    for (const material of materials) {
      material.addEventListener(
        "dispose",
        () => materialDisposals++
      );
    }

    clock.dispose();
    clock.dispose();

    assert.equal(geometryDisposals, 4);
    assert.equal(materialDisposals, 1);

    assert.equal(clock.root.parent, null);
    assert.equal(clock.update(), false);
  } finally {
    clock?.dispose();
    world.dispose();
  }
});

test("rear wall fallback avoids an occupied front location", () => {
  const world = setup();

  const geometry = new THREE.BoxGeometry(
    0.65, 0.65, 0.2
  );

  const material = new THREE.MeshBasicMaterial();

  const blocker = new THREE.Mesh(geometry, material);

  const wall = new THREE.Box3().setFromObject(
    world.scene.getObjectByName("elite-wall-front-0")
  );

  const board = new THREE.Box3().setFromObject(
    world.scene.getObjectByName("elite-blackboard")
  );

  const ceiling = new THREE.Box3().setFromObject(
    world.scene.getObjectByName("elite-ceiling")
  );

  blocker.position.set(
    0,
    (board.max.y + ceiling.min.y) / 2,
    wall.max.z + 0.06
  );

  world.scene.add(blocker);

  let clock;

  try {
    clock = createEliteClassroomWallClock({
      scene: world.scene,
      interiorRoots: [
        ...world.interiorRoots,
        blocker
      ]
    });

    assert.equal(
      clock.getSnapshot().placement.wall,
      "rear"
    );

    near(clock.root.rotation.y, Math.PI);
  } finally {
    clock?.dispose();
    blocker.removeFromParent();
    geometry.dispose();
    material.dispose();
    world.dispose();
  }
});

test("existing preview owns clock update and disposal", () => {
  const source = readFileSync(
    new URL(
      "./EliteClassroomPreviewWorld.jsx",
      import.meta.url
    ),
    "utf8"
  );

  assert.equal(
    source.split("wallClock?.update();").length - 1,
    1
  );

  assert.equal(
    source.split("wallClock?.dispose();").length - 1,
    1
  );

  assert.equal(
    source.split("requestAnimationFrame(tick)").length - 1,
    1
  );

  assert.ok(
    source.includes("createEliteCameraRelativeVelocity")
  );

  assert.ok(
    source.includes("resolvePlayerCollision")
  );
});

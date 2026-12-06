import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  createEliteClassroomDoorInteraction
} from "./eliteClassroomDoorInteraction.js";

import {
  createEliteClassroomRuntimePreview,
  getEliteMovementBounds,
  createEliteStudentRosterController,
  pickEliteStudent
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

import {
  getEliteStudentAnchorPosition
} from "./eliteClassroomSeating.js";

function setup(mode = "retro") {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette(mode);

  const runtime = createEliteClassroomRuntimePreview({
    scene, palette
  });

  const details = createEliteClassroomVisualDetailsE5({
    scene, palette
  });

  const fidelity = createEliteClassroomInteriorFidelity({
    scene, palette
  });

  const leaf = scene.getObjectByName(
    "elite-corridor-door-closed"
  );

  const door = createEliteClassroomDoorInteraction({
    scene, palette
  });

  const camera = new THREE.PerspectiveCamera(
    60, 16 / 9, 0.1, 250
  );

  camera.position.set(3.02, 1.65, 2.7);
  camera.lookAt(4.5, 1.65, 2.7);

  return {
    scene, palette, runtime, details, fidelity,
    leaf, door, camera,

    dispose() {
      door.dispose();
      fidelity.dispose();
      details.dispose();
      runtime.dispose();
    }
  };
}

function settle(door) {
  let settled = null;

  for (let i = 0; i < 12; i++) {
    settled = door.update(0.05) || settled;
  }

  return settled;
}

function matrixOf(mesh) {
  mesh.updateWorldMatrix(true, false);
  return mesh.matrixWorld.elements.slice();
}

function hardwareMatrices(scene) {
  const metal = scene.getObjectByName(
    "elite-retro-detail-metal"
  );

  const matrix = new THREE.Matrix4();

  return metal.userData.partIds.map((id, i) => {
    metal.getMatrixAt(i, matrix);

    return {
      id,
      elements: matrix.elements.slice()
    };
  });
}

function closeEnough(a, b) {
  assert.equal(a.length, b.length);

  for (let i = 0; i < a.length; i++) {
    assert.ok(Math.abs(a[i] - b[i]) < 0.00001);
  }
}

function firstOpaqueHit(scene, from, to) {
  scene.updateMatrixWorld(true);

  const origin = new THREE.Vector3(...from);

  const direction = new THREE.Vector3(...to)
    .sub(origin)
    .normalize();

  const ray = new THREE.Raycaster(
    origin, direction, 0.001, 250
  );

  const objects = [];

  scene.traverseVisible(object => {
    if (
      object.isMesh &&
      !object.material.transparent &&
      object.material.visible !== false
    ) {
      objects.push(object);
    }
  });

  return ray.intersectObjects(objects, false)[0];
}

test("Door begins closed and corridor contains five opaque panels", () => {
  const s = setup();

  try {
    assert.equal(s.door.getSnapshot().state, "closed");
    assert.equal(s.door.getSnapshot().hardwareCount, 2);
    assert.equal(s.door.corridor.children.length, 5);

    assert.equal(
      new Set(
        s.door.corridor.children.map(mesh => mesh.geometry)
      ).size,
      1
    );

    for (const mesh of s.door.corridor.children) {
      assert.equal(mesh.material.transparent, false);
      assert.equal(mesh.material.depthWrite, true);
      assert.equal(mesh.material.depthTest, true);
      assert.equal(mesh.castShadow, false);
    }

    const hit = firstOpaqueHit(
      s.scene,
      [3.02, 1.65, 2.7],
      [10, 1.65, 2.7]
    );

    assert.equal(hit.object, s.leaf);
  } finally {
    s.dispose();
  }
});

test("Explicit interaction opens and closes the original door", () => {
  const s = setup();

  try {
    const original = matrixOf(s.leaf);

    assert.equal(s.door.canInteract(s.camera), true);

    assert.equal(
      s.door.toggleFromCamera(s.camera),
      "opening"
    );

    s.door.update(0.05);

    assert.ok(s.door.getSnapshot().progress > 0);
    assert.ok(s.door.getSnapshot().progress < 1);

    assert.equal(settle(s.door), "open");

    assert.notDeepEqual(matrixOf(s.leaf), original);

    assert.equal(s.door.canInteract(s.camera), true);

    assert.equal(
      s.door.toggleFromCamera(s.camera),
      "closing"
    );

    assert.equal(settle(s.door), "closed");

    closeEnough(matrixOf(s.leaf), original);
  } finally {
    s.dispose();
  }
});

test("Open doorway reveals an enclosed corridor rather than empty sky", () => {
  const s = setup();

  try {
    s.door.toggleFromCamera(s.camera);
    settle(s.door);

    for (const z of [2.45, 2.7, 2.95]) {
      for (const y of [0.4, 1.0, 1.65, 2.0]) {
        const hit = firstOpaqueHit(
          s.scene,
          [3.02, y, z],
          [12, y, z]
        );

        assert.ok(hit);
        assert.equal(hit.object.name, "elite-corridor-back-wall");
      }
    }
  } finally {
    s.dispose();
  }
});

test("Door hardware follows the leaf and unrelated instances are unchanged", () => {
  const s = setup();

  try {
    const initial = hardwareMatrices(s.scene);
    const initialLeaf = matrixOf(s.leaf);

    s.door.toggleFromCamera(s.camera);
    settle(s.door);

    const opened = hardwareMatrices(s.scene);

    const delta = new THREE.Matrix4()
      .fromArray(matrixOf(s.leaf))
      .multiply(
        new THREE.Matrix4()
          .fromArray(initialLeaf)
          .invert()
      );

    for (let i = 0; i < initial.length; i++) {
      const item = initial[i];

      if (item.id.startsWith("door-handle-")) {
        const expected = delta.clone().multiply(
          new THREE.Matrix4().fromArray(item.elements)
        );

        closeEnough(
          opened[i].elements,
          expected.elements
        );
      } else {
        assert.deepEqual(opened[i], item);
      }
    }

    s.door.toggleFromCamera(s.camera);
    settle(s.door);

    assert.deepEqual(
      hardwareMatrices(s.scene),
      initial
    );
  } finally {
    s.dispose();
  }
});

test("Door interaction rejects incorrect aim and out-of-range cameras", () => {
  const s = setup();

  try {
    s.camera.position.set(0, 1.65, 2.7);
    s.camera.lookAt(4.5, 1.65, 2.7);

    assert.equal(s.door.toggleFromCamera(s.camera), null);

    s.camera.position.set(3.02, 1.65, 2.7);
    s.camera.lookAt(1, 1.65, 2.7);

    assert.equal(s.door.toggleFromCamera(s.camera), null);

    s.camera.lookAt(4.5, 1.65, 4.5);

    assert.equal(s.door.toggleFromCamera(s.camera), null);

    assert.equal(s.door.getSnapshot().state, "closed");
  } finally {
    s.dispose();
  }
});

test("An intervening opaque object blocks door interaction", () => {
  const s = setup();

  const obstacle = new THREE.Mesh(
    new THREE.BoxGeometry(0.1, 0.4, 0.4),
    new THREE.MeshBasicMaterial({ color: 0x888888 })
  );

  obstacle.position.set(3.25, 1.65, 2.7);
  s.scene.add(obstacle);

  try {
    assert.equal(s.door.canInteract(s.camera), false);
    assert.equal(s.door.toggleFromCamera(s.camera), null);

    obstacle.visible = false;

    assert.equal(s.door.canInteract(s.camera), true);
  } finally {
    obstacle.removeFromParent();
    obstacle.geometry.dispose();
    obstacle.material.dispose();
    s.dispose();
  }
});

test("Door transitions support reversal without a transform discontinuity", () => {
  const s = setup();

  try {
    s.door.toggleFromCamera(s.camera);

    s.door.update(0.05);
    s.door.update(0.05);

    const previous = matrixOf(s.leaf);

    assert.equal(
      s.door.toggleFromCamera(s.camera),
      "closing"
    );

    assert.deepEqual(matrixOf(s.leaf), previous);

    assert.equal(settle(s.door), "closed");

    assert.throws(
      () => s.door.update(-1),
      RangeError
    );
  } finally {
    s.dispose();
  }
});

test("Existing movement bounds are unchanged by opening the door", () => {
  const originalBounds = getEliteMovementBounds();
  const s = setup();

  try {
    s.door.toggleFromCamera(s.camera);
    settle(s.door);

    assert.deepEqual(
      getEliteMovementBounds(),
      originalBounds
    );

    assert.equal(s.runtime.getSnapshot().deskCount, 15);
    assert.equal(s.runtime.getSnapshot().chairCount, 30);
  } finally {
    s.dispose();
  }
});

test("Student picking remains available independently of door interaction", () => {
  const s = setup();
  const interactiveMeshes = [];

  let roster;

  try {
    roster = createEliteStudentRosterController({
      scene: s.scene,
      palette: s.palette,
      interactiveMeshes
    });

    const keys = ["s0", "s1", "s2", "s3"];

    roster.syncStore({
      keys: () => keys.slice(),
      requireStudent: studentKey => ({
        studentKey,
        displayLabel: "Synthetic " + studentKey
      })
    });

    const seat = getEliteStudentAnchorPosition(3);

    s.camera.position.set(1.025, 1.65, seat.z);
    s.camera.lookAt(seat.x, 0.98, seat.z - 0.015);

    assert.equal(
      s.door.toggleFromCamera(s.camera),
      null
    );

    assert.equal(
      pickEliteStudent({
        scene: s.scene,
        camera: s.camera,
        interactiveMeshes
      }),
      "s3"
    );
  } finally {
    roster?.dispose();
    s.dispose();
  }
});

test("HD supports the same door behavior without requiring Retro hardware", () => {
  const s = setup("hd");

  try {
    assert.equal(s.door.getSnapshot().hardwareCount, 0);

    assert.equal(
      s.door.toggleFromCamera(s.camera),
      "opening"
    );

    assert.equal(settle(s.door), "open");
  } finally {
    s.dispose();
  }
});

test("Disposal restores borrowed transforms and releases corridor resources once", () => {
  const s = setup();

  const initial = matrixOf(s.leaf);
  const hardware = hardwareMatrices(s.scene);

  const resources = new Set();

  for (const mesh of s.door.corridor.children) {
    resources.add(mesh.geometry);
    resources.add(mesh.material);
  }

  assert.equal(resources.size, 4);

  const counts = new Map();

  for (const resource of resources) {
    counts.set(resource, 0);

    resource.addEventListener("dispose", () => {
      counts.set(resource, counts.get(resource) + 1);
    });
  }

  try {
    s.door.toggleFromCamera(s.camera);
    settle(s.door);

    s.door.dispose();
    s.door.dispose();

    assert.equal(s.door.corridor.parent, null);
    assert.equal(s.door.corridor.children.length, 0);

    closeEnough(matrixOf(s.leaf), initial);

    assert.deepEqual(
      hardwareMatrices(s.scene),
      hardware
    );

    for (const count of counts.values()) {
      assert.equal(count, 1);
    }

    assert.equal(
      s.door.toggleFromCamera(s.camera),
      null
    );
  } finally {
    s.dispose();
  }

  assert.equal(s.scene.children.length, 0);
});

test("Preview integrates door interaction into the existing explicit E branch", () => {
  const source = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  const eIndex = source.indexOf('e.code === "KeyE"');
  const doorIndex = source.indexOf(
    "doorInteraction?.toggleFromCamera(camera)"
  );
  const studentIndex = source.indexOf(
    "const studentKey = pickEliteStudent({"
  );

  assert.ok(eIndex >= 0);
  assert.ok(doorIndex > eIndex);
  assert.ok(studentIndex > doorIndex);

  assert.ok(
    source.slice(eIndex, doorIndex).includes("!e.repeat")
  );

  assert.ok(
    source.slice(eIndex, doorIndex).includes("controls?.isLocked")
  );

  assert.ok(
    source.slice(doorIndex, studentIndex).includes("return;")
  );

  assert.equal(
    source.split("doorInteraction?.update(dt)").length - 1,
    1
  );

  assert.ok(
    source.indexOf("doorInteraction?.dispose();") <
    source.indexOf("preview?.dispose();")
  );

  assert.ok(source.includes("Door: {doorStatus}"));

  assert.equal(
    (source.match(/renderer\.render\(scene, camera\)/gu) ?? []).length,
    1
  );
});

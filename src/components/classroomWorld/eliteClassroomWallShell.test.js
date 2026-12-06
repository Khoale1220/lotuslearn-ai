import assert from "node:assert/strict";
import test from "node:test";
import * as THREE from "three";

import {
  createEliteClassroomWallShell
} from "./eliteClassroomWallShell.js";

function cast(root, origin, direction) {
  root.updateMatrixWorld(true);

  const raycaster = new THREE.Raycaster(
    new THREE.Vector3(...origin),
    new THREE.Vector3(...direction).normalize(),
    0,
    20
  );

  return raycaster.intersectObjects(
    root.children,
    false
  );
}

test("Four real architectural walls are generated", () => {
  const scene = new THREE.Scene();
  const shell = createEliteClassroomWallShell({ scene });

  try {
    const snapshot = shell.getSnapshot();

    assert.deepEqual(snapshot.wallCounts, {
      front: 1,
      rear: 1,
      left: 10,
      right: 3
    });

    assert.equal(snapshot.meshCount, 15);
    assert.equal(scene.children.includes(shell.root), true);
  } finally {
    shell.dispose();
  }

  assert.equal(scene.children.length, 0);
});

test("Ocean-side window openings allow unobstructed rays", () => {
  const scene = new THREE.Scene();
  const shell = createEliteClassroomWallShell({ scene });

  try {
    for (const z of [-2.55, 0, 2.55]) {
      assert.equal(
        cast(shell.root, [0, 1.8, z], [-1, 0, 0]).length,
        0,
        `Window at z=${z} is obstructed`
      );
    }

    assert.ok(
      cast(shell.root, [0, 0.5, 0], [-1, 0, 0]).length > 0,
      "Solid wall below window must occlude"
    );

    assert.ok(
      cast(shell.root, [0, 3.0, 0], [-1, 0, 0]).length > 0,
      "Solid wall above window must occlude"
    );

    assert.ok(
      cast(shell.root, [0, 1.8, -1.3], [-1, 0, 0]).length > 0,
      "Solid wall between windows must occlude"
    );
  } finally {
    shell.dispose();
  }
});

test("Front and rear walls have no unintended openings", () => {
  const scene = new THREE.Scene();
  const shell = createEliteClassroomWallShell({ scene });

  try {
    assert.ok(
      cast(shell.root, [0, 1.65, 0], [0, 0, -1]).length > 0
    );

    assert.ok(
      cast(shell.root, [0, 1.65, 0], [0, 0, 1]).length > 0
    );
  } finally {
    shell.dispose();
  }
});

test("Corridor doorway is open but adjacent wall is solid", () => {
  const scene = new THREE.Scene();
  const shell = createEliteClassroomWallShell({ scene });

  try {
    assert.equal(
      cast(shell.root, [0, 1.4, 2.7], [1, 0, 0]).length,
      0
    );

    assert.ok(
      cast(shell.root, [0, 1.4, 0], [1, 0, 0]).length > 0
    );

    assert.ok(
      cast(shell.root, [0, 2.8, 2.7], [1, 0, 0]).length > 0
    );
  } finally {
    shell.dispose();
  }
});

test("Invalid scene is rejected without mutation", () => {
  assert.throws(
    () => createEliteClassroomWallShell({ scene: null }),
    TypeError
  );
});

test("Geometry and material disposal is idempotent", () => {
  const scene = new THREE.Scene();
  const shell = createEliteClassroomWallShell({ scene });

  const mesh = shell.root.children[0];

  let geometryDisposals = 0;
  let materialDisposals = 0;

  mesh.geometry.addEventListener("dispose", () => {
    geometryDisposals++;
  });

  mesh.material.addEventListener("dispose", () => {
    materialDisposals++;
  });

  shell.dispose();
  shell.dispose();

  assert.equal(geometryDisposals, 1);
  assert.equal(materialDisposals, 1);
  assert.equal(scene.children.length, 0);
  assert.equal(shell.getSnapshot().disposed, true);
});
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  createEliteClassroomHeadphoneMicrodetails
} from "./eliteClassroomHeadphoneMicrodetails.js";
import {
  createEliteClassroomHeadphoneInteraction
} from "./eliteClassroomHeadphoneInteraction.js";
import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

function createRetroFixture() {
  const scene = new THREE.Scene();
  const material = new THREE.MeshBasicMaterial();
  const geometry = new THREE.BoxGeometry(1, 1, 1);

  const desk = new THREE.Mesh(geometry, material);
  desk.name = "elite-teacher-desk-top";
  scene.add(desk);

  function addBatch(role, ids) {
    const mesh = new THREE.InstancedMesh(
      geometry, material, ids.length
    );
    mesh.name = "elite-retro-detail-" + role;
    mesh.userData.partIds = Object.freeze(ids);

    const dummy = new THREE.Object3D();
    dummy.updateMatrix();

    ids.forEach((_, index) =>
      mesh.setMatrixAt(index, dummy.matrix)
    );
    mesh.instanceMatrix.needsUpdate = true;
    scene.add(mesh);
    return mesh;
  }

  const metal = addBatch("metal", [
    "door-handle", "headphone-cup--1", "headphone-cup-1"
  ]);

  const dark = addBatch("dark", [
    "board-eraser-pad",
    "headphone-pad--1",
    "headphone-pad-1",
    ...Array.from(
      { length: 5 },
      (_, i) => "headphone-band-" + i
    )
  ]);

  const teacherBounds = new THREE.Box3(
    new THREE.Vector3(1.55, 0.7325, -3.815),
    new THREE.Vector3(2.75, 0.7875, -3.265)
  );

  const detail = createEliteClassroomHeadphoneMicrodetails({
    scene,
    palette: getEliteClassroomPalette("retro"),
    teacherBounds
  });

  return {
    scene, desk, metal, dark, detail,
    dispose() {
      detail.dispose();
      geometry.dispose();
      material.dispose();
    }
  };
}

test("CW-HF02B: shared geometry and non-pickable details", () => {
  const rig = createRetroFixture();

  try {
    assert.equal(
      rig.detail.root.name,
      "elite-retro-headphone-microdetails"
    );
    assert.equal(rig.detail.getSnapshot().meshCount, 2);
    assert.ok(rig.detail.getSnapshot().detailParts >= 14);

    const pieces = rig.detail.root.children;
    assert.strictEqual(pieces[0].geometry, pieces[1].geometry);

    for (const mesh of pieces) {
      assert.ok(mesh.isInstancedMesh);
      assert.equal(mesh.userData.interactionExcluded, true);

      const hits = [];
      mesh.raycast({}, hits);
      assert.deepEqual(hits, []);
    }
  } finally {
    rig.dispose();
  }

  assert.equal(
    rig.scene.getObjectByName("elite-retro-headphone-microdetails"),
    undefined
  );
});

test("CW-HF02B: pickup and return preserve nine original parts", () => {
  const rig = createRetroFixture();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 10);
  camera.position.set(2, 1.3, -3.2);
  camera.lookAt(2, 0.8, -3.5);

  const interaction = createEliteClassroomHeadphoneInteraction({
    scene: rig.scene,
    palette: getEliteClassroomPalette("retro")
  });

  const oldIntersection = THREE.Raycaster.prototype.intersectObjects;
  const before = new THREE.Matrix4();

  rig.metal.getMatrixAt(2, before);

  try {
    assert.equal(interaction.getSnapshot().state, "on-desk");
    assert.equal(interaction.getSnapshot().visibleParts, 9);

    // Controlled hit fixture, not a real-browser raycast acceptance.
    THREE.Raycaster.prototype.intersectObjects = () => [{
      object: rig.metal,
      instanceId: rig.metal.count - 1
    }];

    assert.equal(interaction.toggleFromCamera(camera), "carried");
    assert.equal(rig.metal.count, 1);
    assert.equal(rig.dark.count, 1);
    assert.equal(rig.detail.root.visible, false);
    assert.equal(interaction.getSnapshot().visibleParts, 0);

    THREE.Raycaster.prototype.intersectObjects = () => [{
      object: rig.desk
    }];

    assert.equal(interaction.toggleFromCamera(camera), "on-desk");
    assert.equal(rig.metal.count, 3);
    assert.equal(rig.dark.count, 8);
    assert.equal(rig.detail.root.visible, true);
    assert.equal(interaction.getSnapshot().visibleParts, 9);

    const after = new THREE.Matrix4();
    rig.metal.getMatrixAt(2, after);

    assert.deepEqual(after.elements, before.elements);
  } finally {
    THREE.Raycaster.prototype.intersectObjects = oldIntersection;
    interaction.dispose();
    rig.dispose();
  }
});

test("CW-HF02B: HD unavailable contract is preserved", () => {
  const scene = new THREE.Scene();
  const controller = createEliteClassroomHeadphoneInteraction({
    scene,
    palette: getEliteClassroomPalette("hd")
  });

  try {
    assert.equal(controller.getSnapshot().state, "unavailable");
    assert.equal(controller.getSnapshot().visibleParts, 0);
    assert.equal(scene.children.length, 0);
  } finally {
    controller.dispose();
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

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

function fixture(t) {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette("retro");

  const cleanup = [];

  t.after(() => {
    for (const dispose of cleanup.reverse()) {
      dispose();
    }
  });

  const runtime = createEliteClassroomRuntimePreview({
    scene, palette
  });

  cleanup.push(() => runtime.dispose());

  const details = createEliteClassroomVisualDetailsE5({
    scene, palette
  });

  cleanup.push(() => details.dispose());

  const fidelity = createEliteClassroomInteriorFidelity({
    scene, palette
  });

  cleanup.push(() => fidelity.dispose());

  const camera = new THREE.PerspectiveCamera(
    60, 16 / 9, 0.1, 250
  );

  return {
    scene, palette, runtime, details,
    fidelity, camera, cleanup
  };
}

import {
  createEliteClassroomHeadphoneInteraction
} from "./eliteClassroomHeadphoneInteraction.js";

import {
  createEliteStudentRosterController,
  pickEliteStudent
} from "./eliteClassroomRuntimePreview.js";

function makeHeadphones(t) {
  const s = fixture(t);

  const headphones = createEliteClassroomHeadphoneInteraction({
    scene: s.scene,
    palette: s.palette
  });

  s.cleanup.push(() => headphones.dispose());

  const desk = s.scene.getObjectByName(
    "elite-teacher-desk-top"
  );

  const metal = s.scene.getObjectByName(
    "elite-retro-detail-metal"
  );

  const dark = s.scene.getObjectByName(
    "elite-retro-detail-dark"
  );

  s.scene.updateMatrixWorld(true);

  function aimAtHeadphones() {
    const index = metal.userData.partIds.indexOf(
      "headphone-cup--1"
    );

    assert.ok(index >= 0);

    const matrix = new THREE.Matrix4();

    metal.getMatrixAt(index, matrix);

    const target = new THREE.Vector3()
      .setFromMatrixPosition(matrix)
      .applyMatrix4(metal.matrixWorld);

    s.camera.position.set(1.025, 1.65, target.z);
    s.camera.lookAt(target);
  }

  return {
    ...s,
    headphones,
    desk,
    metal,
    dark,
    aimAtHeadphones
  };
}

test("Nine headphone parts remain within the canonical teacher desk footprint", t => {
  const s = makeHeadphones(t);

  const deskBounds = new THREE.Box3().setFromObject(
    s.desk
  );

  const epsilon = 0.00001;

  let parts = 0;

  for (const mesh of [s.metal, s.dark]) {
    mesh.geometry.computeBoundingBox();

    for (const [index, id] of mesh.userData.partIds.entries()) {
      if (!id.startsWith("headphone-")) continue;

      const matrix = new THREE.Matrix4();

      mesh.getMatrixAt(index, matrix);
      matrix.premultiply(mesh.matrixWorld);

      const bounds = mesh.geometry.boundingBox
        .clone()
        .applyMatrix4(matrix);

      assert.ok(bounds.min.x >= deskBounds.min.x - epsilon);
      assert.ok(bounds.max.x <= deskBounds.max.x + epsilon);
      assert.ok(bounds.min.z >= deskBounds.min.z - epsilon);
      assert.ok(bounds.max.z <= deskBounds.max.z + epsilon);
      assert.ok(bounds.min.y >= deskBounds.max.y - epsilon);

      parts++;
    }
  }

  assert.equal(parts, 9);

  assert.deepEqual(s.headphones.getSnapshot(), {
    state: "on-desk",
    visibleParts: 9
  });
});

test("Headphone controller remount preserves deterministic borrowed resources", t => {
  const s = makeHeadphones(t);

  const meshes = [s.metal, s.dark];

  const matrices = meshes.map(
    mesh => Array.from(mesh.instanceMatrix.array)
  );

  const geometries = meshes.map(mesh => mesh.geometry);
  const materials = meshes.map(mesh => mesh.material);
  const originalCounts = meshes.map(mesh => mesh.count);

  let disposals = 0;

  s.metal.geometry.addEventListener("dispose", () => {
    disposals++;
  });

  s.metal.material.addEventListener("dispose", () => {
    disposals++;
  });

  s.aimAtHeadphones();

  assert.equal(
    s.headphones.toggleFromCamera(s.camera),
    "carried"
  );

  s.headphones.dispose();
  s.headphones.dispose();

  assert.deepEqual(
    meshes.map(mesh => mesh.count),
    originalCounts
  );

  const next = createEliteClassroomHeadphoneInteraction({
    scene: s.scene,
    palette: s.palette
  });

  s.cleanup.push(() => next.dispose());

  assert.deepEqual(next.getSnapshot(), {
    state: "on-desk",
    visibleParts: 9
  });

  assert.deepEqual(
    meshes.map(mesh => Array.from(mesh.instanceMatrix.array)),
    matrices
  );

  assert.deepEqual(
    meshes.map(mesh => mesh.geometry),
    geometries
  );

  assert.deepEqual(
    meshes.map(mesh => mesh.material),
    materials
  );

  next.dispose();

  assert.equal(disposals, 0);
});

test("Headphones are interactable but cannot impersonate a student target", t => {
  const s = makeHeadphones(t);
  const interactiveMeshes = [];

  const roster = createEliteStudentRosterController({
    scene: s.scene,
    palette: s.palette,
    interactiveMeshes
  });

  s.cleanup.push(() => roster.dispose());

  roster.syncStore({
    keys: () => ["synthetic-student"],
    requireStudent: studentKey => ({
      studentKey,
      displayLabel: "Synthetic Student"
    })
  });

  assert.equal(interactiveMeshes.length, 1);

  assert.equal(
    interactiveMeshes.includes(s.metal),
    false
  );

  assert.equal(
    interactiveMeshes.includes(s.dark),
    false
  );

  s.aimAtHeadphones();

  assert.equal(
    pickEliteStudent({
      scene: s.scene,
      camera: s.camera,
      interactiveMeshes
    }),
    null
  );

  assert.equal(
    s.headphones.toggleFromCamera(s.camera),
    "carried"
  );
});

test("Missing desk fails closed and HD allocates no headphone objects", () => {
  const scene = new THREE.Scene();

  assert.throws(
    () => createEliteClassroomHeadphoneInteraction({
      scene,
      palette: getEliteClassroomPalette("retro")
    }),
    /Teacher desk authority required/
  );

  const hd = createEliteClassroomHeadphoneInteraction({
    scene,
    palette: getEliteClassroomPalette("hd")
  });

  try {
    assert.deepEqual(hd.getSnapshot(), {
      state: "unavailable",
      visibleParts: 0
    });

    assert.equal(
      hd.toggleFromCamera(
        new THREE.PerspectiveCamera()
      ),
      null
    );

    assert.equal(scene.children.length, 0);
  } finally {
    hd.dispose();
  }
});

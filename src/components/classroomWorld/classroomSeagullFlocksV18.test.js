import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  createEliteClassroomOceanSurfaceV1
} from "./eliteClassroomOceanSurfaceV1.js";

import {
  createEliteClassroomExteriorLife
} from "./eliteClassroomExteriorLife.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

function fixture(t) {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette("retro");

  const ocean = createEliteClassroomOceanSurfaceV1({
    scene,
    mode: "retro"
  });

  let life;

  t.after(() => {
    life?.dispose();
    ocean.dispose();
  });

  life = createEliteClassroomExteriorLife({
    scene,
    palette,
    ocean
  });

  const ships = life.root.getObjectByName(
    "elite-retro-cargo-ships"
  );

  const birds = life.root.getObjectByName(
    "elite-retro-seabirds"
  );

  assert.ok(ships);
  assert.ok(birds);

  return { scene, palette, ocean, life, ships, birds };
}

function matrices(mesh) {
  return Array.from(mesh.instanceMatrix.array);
}

function matrixAt(mesh, index) {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(index, matrix);
  return matrix;
}

function assertOceanBounds(mesh, ocean) {
  const { nearEdgeX, size } = ocean.getSnapshot();

  for (let i = 0; i < mesh.count; i++) {
    const box = mesh.geometry.boundingBox
      .clone()
      .applyMatrix4(matrixAt(mesh, i));

    assert.ok(mesh.boundingBox.containsBox(box));
    assert.ok(box.max.x < nearEdgeX);
    assert.ok(box.min.x > nearEdgeX - size);
    assert.ok(box.min.z > -size / 2);
    assert.ok(box.max.z < size / 2);
  }
}

test("Elite preserves six seabirds in a single instanced mesh", t => {
  const { life, birds, ships, ocean } = fixture(t);

  assert.equal(life.getSnapshot().birds, 6);
  assert.equal(birds.count, 6);
  assert.equal(birds.isInstancedMesh, true);

  assert.equal(
    birds.geometry.index.count / 3 * birds.count,
    216
  );

  assert.equal(birds.material, ships.material);
  assert.equal(life.getSnapshot().triangleCount, 684);

  for (let i = 0; i < birds.count; i++) {
    const position = new THREE.Vector3()
      .setFromMatrixPosition(matrixAt(birds, i));

    assert.ok(position.y > ocean.mesh.position.y + 2);
  }
});

test("Equivalent seabird timelines reproduce identical transforms", t => {
  const a = fixture(t);
  const b = fixture(t);

  assert.deepEqual(
    matrices(a.birds),
    matrices(b.birds)
  );

  for (const dt of [0.016, 0.033, 0.05, 0.041, 0.025]) {
    a.life.update(dt);
    b.life.update(dt);
  }

  assert.deepEqual(
    matrices(a.birds),
    matrices(b.birds)
  );

  assert.deepEqual(
    a.life.getSnapshot(),
    b.life.getSnapshot()
  );
});

test("Bird meshes remain bounded exterior objects without student identity", t => {
  const { life, ocean, birds } = fixture(t);

  assert.equal(birds.userData.interactionExcluded, true);
  assert.equal(birds.userData.studentKey, undefined);
  assert.equal(birds.castShadow, false);
  assert.equal(birds.receiveShadow, false);

  assert.equal(birds.material.depthTest, true);
  assert.equal(birds.material.depthWrite, true);

  for (let step = 0; step < 400; step++) {
    life.update(0.05);

    if (step % 20 === 0) {
      assertOceanBounds(birds, ocean);
    }
  }
});

test("Bird flight advances position and orientation without rebuilding geometry", t => {
  const { life, birds } = fixture(t);

  const geometry = birds.geometry;
  const material = birds.material;

  const initial = matrixAt(birds, 0);

  const positionBefore = new THREE.Vector3()
    .setFromMatrixPosition(initial);

  const rotationBefore = new THREE.Quaternion()
    .setFromRotationMatrix(initial);

  for (let i = 0; i < 12; i++) {
    life.update(0.05);
  }

  const current = matrixAt(birds, 0);

  const positionAfter = new THREE.Vector3()
    .setFromMatrixPosition(current);

  const rotationAfter = new THREE.Quaternion()
    .setFromRotationMatrix(current);

  assert.ok(
    positionBefore.distanceTo(positionAfter) > 0.01
  );

  assert.ok(
    rotationBefore.angleTo(rotationAfter) > 0.01
  );

  assert.equal(birds.geometry, geometry);
  assert.equal(birds.material, material);
});

test("Exterior remount restores deterministic birds with independent resources", t => {
  const { scene, palette, ocean, life, birds } = fixture(t);

  const initial = matrices(birds);
  const previousGeometry = birds.geometry;

  life.update(0.05);
  life.dispose();

  assert.equal(life.getSnapshot().birds, 0);

  assert.equal(
    scene.getObjectByName("elite-retro-seabirds"),
    undefined
  );

  const next = createEliteClassroomExteriorLife({
    scene,
    palette,
    ocean
  });

  t.after(() => next.dispose());

  const nextBirds = next.root.getObjectByName(
    "elite-retro-seabirds"
  );

  assert.ok(nextBirds);
  assert.equal(next.getSnapshot().birds, 6);

  assert.notEqual(nextBirds.geometry, previousGeometry);
  assert.deepEqual(matrices(nextBirds), initial);

  next.dispose();

  assert.equal(next.root.parent, null);
  assert.equal(ocean.mesh.parent, scene);
});

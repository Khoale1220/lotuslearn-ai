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

test("Elite preserves three large cargo ships in one instanced batch", t => {
  const { life, ships, birds } = fixture(t);

  assert.equal(life.getSnapshot().ships, 3);
  assert.equal(life.getSnapshot().meshCount, 2);

  assert.equal(ships.isInstancedMesh, true);
  assert.equal(ships.count, 3);

  assert.equal(
    ships.geometry.index.count / 3 * ships.count,
    468
  );

  const size = ships.geometry.boundingBox.getSize(
    new THREE.Vector3()
  );

  assert.ok(size.z > 12);
  assert.equal(ships.material, birds.material);

  assert.equal(ships.castShadow, false);
  assert.equal(ships.receiveShadow, false);
  assert.equal(ships.material.depthTest, true);
  assert.equal(ships.material.depthWrite, true);
});

test("Cargo motion is deterministic for matching frame sequences", t => {
  const a = fixture(t);
  const b = fixture(t);

  const initial = matrices(a.ships);

  assert.deepEqual(initial, matrices(b.ships));

  for (const dt of [0.016, 0.033, 0, 0.025]) {
    a.life.update(dt);
    b.life.update(dt);
  }

  a.life.update(0.5);
  b.life.update(0.05);

  assert.deepEqual(
    matrices(a.ships),
    matrices(b.ships)
  );

  assert.notDeepEqual(
    matrices(a.ships),
    initial
  );

  const beforeInvalid = matrices(a.ships);

  assert.throws(() => a.life.update(-1), RangeError);
  assert.deepEqual(matrices(a.ships), beforeInvalid);
});

test("Cargo ships remain outside the classroom and are not student targets", t => {
  const { life, ocean, ships } = fixture(t);

  assert.equal(ships.userData.interactionExcluded, true);
  assert.equal(ships.userData.studentKey, undefined);

  const geometry = ships.geometry;
  const material = ships.material;

  for (let step = 0; step < 400; step++) {
    life.update(0.05);

    if (step % 20 !== 0) continue;

    assertOceanBounds(ships, ocean);

    for (let i = 0; i < ships.count; i++) {
      const position = new THREE.Vector3()
        .setFromMatrixPosition(matrixAt(ships, i));

      assert.ok(
        Math.abs(position.y - ocean.mesh.position.y) < 1e-6
      );
    }
  }

  assert.equal(ships.geometry, geometry);
  assert.equal(ships.material, material);
  assert.equal(life.root.children.length, 2);
});

test("Exterior disposal releases cargo resources without disposing the ocean", t => {
  const { scene, life, ocean, ships, birds } = fixture(t);

  const resources = new Set([
    ships,
    birds,
    ships.geometry,
    birds.geometry,
    ships.material,
    birds.material
  ]);

  assert.equal(resources.size, 5);

  const counts = new Map();

  for (const resource of resources) {
    counts.set(resource, 0);

    resource.addEventListener("dispose", () => {
      counts.set(resource, counts.get(resource) + 1);
    });
  }

  life.dispose();
  life.dispose();

  for (const count of counts.values()) {
    assert.equal(count, 1);
  }

  assert.equal(life.root.parent, null);
  assert.equal(life.root.children.length, 0);
  assert.equal(life.getSnapshot().ships, 0);
  assert.equal(ocean.mesh.parent, scene);
  assert.equal(ocean.getSnapshot().disposed, false);
});

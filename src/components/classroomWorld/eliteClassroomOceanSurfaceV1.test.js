import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import { createEliteClassroomWallShell } from "./eliteClassroomWallShell.js";
import { ELITE_CLASSROOM_GEOMETRY as room } from "./eliteClassroomGeometry.js";

import {
  ELITE_OCEAN_SURFACE_V1 as profile,
  createEliteClassroomOceanSurfaceV1
} from "./eliteClassroomOceanSurfaceV1.js";

test("PBR ocean is one depth-tested exterior mesh", () => {
  const scene = new THREE.Scene();
  const ocean = createEliteClassroomOceanSurfaceV1({ scene });

  try {
    assert.ok(ocean.mesh.material.isMeshPhysicalMaterial);
    assert.equal(ocean.mesh.material.depthTest, true);
    assert.equal(ocean.mesh.material.depthWrite, true);
    assert.equal(ocean.mesh.material.transparent, false);
    assert.equal(ocean.mesh.material.normalMap, ocean.normalMap);
    assert.equal(ocean.normalMap.image.width, 128);
    assert.equal(ocean.normalMap.colorSpace, THREE.NoColorSpace);
    assert.ok(ocean.getSnapshot().nearEdgeX < -room.width / 2);
    assert.equal(scene.children.length, 1);
  } finally {
    ocean.dispose();
  }

  assert.equal(scene.children.length, 0);
});

test("Ocean is visible only through architectural window openings", () => {
  const scene = new THREE.Scene();
  const shell = createEliteClassroomWallShell({ scene });
  const ocean = createEliteClassroomOceanSurfaceV1({ scene });

  try {
    scene.updateMatrixWorld(true);

    function firstHit(z, eyeY = 1.8) {
      const start = new THREE.Vector3(0, eyeY, z);
      const aim = new THREE.Vector3(-18, profile.level, z);

      const ray = new THREE.Raycaster(
        start,
        aim.sub(start).normalize(),
        0,
        85
      );

      const hits = ray.intersectObjects(
        [...shell.root.children, ocean.mesh],
        false
      );

      assert.ok(hits.length > 0);
      return hits[0].object;
    }

    for (const z of [-2.55, 0, 2.55]) {
      assert.equal(firstHit(z), ocean.mesh);
    }

    assert.notEqual(firstHit(-1.3), ocean.mesh);
    assert.notEqual(firstHit(0, 0.5), ocean.mesh);
  } finally {
    ocean.dispose();
    shell.dispose();
  }
});

test("Water normals animate without moving ocean into the room", () => {
  const scene = new THREE.Scene();
  const ocean = createEliteClassroomOceanSurfaceV1({ scene });

  try {
    const position = ocean.mesh.position.clone();
    const start = ocean.normalMap.offset.clone();

    ocean.update(0.016);

    assert.ok(ocean.normalMap.offset.x > start.x);
    assert.ok(ocean.normalMap.offset.y > start.y);
    assert.ok(ocean.mesh.position.equals(position));

    assert.throws(() => ocean.update(-1), RangeError);
    assert.throws(() => ocean.update(NaN), RangeError);
  } finally {
    ocean.dispose();
  }
});

test("GPU resources dispose exactly once", () => {
  const scene = new THREE.Scene();
  const ocean = createEliteClassroomOceanSurfaceV1({ scene });

  let geometryDisposals = 0;
  let materialDisposals = 0;
  let textureDisposals = 0;

  ocean.mesh.geometry.addEventListener("dispose", () => geometryDisposals++);
  ocean.mesh.material.addEventListener("dispose", () => materialDisposals++);
  ocean.normalMap.addEventListener("dispose", () => textureDisposals++);

  ocean.dispose();
  ocean.dispose();

  assert.equal(geometryDisposals, 1);
  assert.equal(materialDisposals, 1);
  assert.equal(textureDisposals, 1);
  assert.equal(ocean.getSnapshot().disposed, true);
});

test("Invalid scene is rejected", () => {
  assert.throws(
    () => createEliteClassroomOceanSurfaceV1({ scene: null }),
    TypeError
  );
});
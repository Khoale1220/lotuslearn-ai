import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  createEliteClassroomOceanSurfaceV1
} from "./eliteClassroomOceanSurfaceV1.js";

import {
  createEliteClassroomWallShell
} from "./eliteClassroomWallShell.js";

const preview = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
);

test("E2 preview uses the new ocean factory", () => {
  assert.match(
    preview,
    /createEliteClassroomOceanSurfaceV1\(\{\s*scene\s*,\s*mode\s*:\s*palette\.id\s*\}\)/
  );

  assert.match(
    preview,
    /ocean\?\.update\(dt\)/
  );

  assert.match(
    preview,
    /ocean\?\.dispose\(\)/
  );

  assert.doesNotMatch(preview, /\bseaGeometry\b/);
  assert.doesNotMatch(preview, /scene\.add\(sea\)/);
  assert.doesNotMatch(preview, /depthTest:\s*false/);
});

test("E2 new ocean respects physical wall occlusion", () => {
  const scene = new THREE.Scene();
  const walls = createEliteClassroomWallShell({ scene });
  const ocean = createEliteClassroomOceanSurfaceV1({ scene });

  try {
    scene.updateMatrixWorld(true);

    function firstObject(z, y) {
      const origin = new THREE.Vector3(0, y, z);
      const target = new THREE.Vector3(-18, 0.23, z);

      const ray = new THREE.Raycaster(
        origin,
        target.sub(origin).normalize(),
        0,
        100
      );

      const hits = ray.intersectObjects(
        [...walls.root.children, ocean.mesh],
        false
      );

      assert.ok(hits.length > 0);
      return hits[0].object;
    }

    for (const z of [-2.55, 0, 2.55]) {
      assert.equal(firstObject(z, 1.8), ocean.mesh);
    }

    assert.notEqual(firstObject(-1.3, 1.8), ocean.mesh);
    assert.notEqual(firstObject(0, 0.5), ocean.mesh);
  } finally {
    ocean.dispose();
    walls.dispose();
  }
});

test("E2 ocean lifecycle is repeatable", () => {
  const scene = new THREE.Scene();

  for (let i = 0; i < 5; i++) {
    const ocean = createEliteClassroomOceanSurfaceV1({
      scene
    });

    ocean.update(0.016);
    assert.equal(scene.children.includes(ocean.mesh), true);

    ocean.dispose();

    assert.equal(scene.children.length, 0);
    assert.equal(ocean.getSnapshot().disposed, true);
  }
});
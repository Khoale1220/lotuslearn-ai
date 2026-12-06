import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  ELITE_RENDER_LIMITS,
  getElitePreviewRenderSize
} from "./eliteClassroomRenderBudgetE4.js";

import {
  ELITE_CLASSROOM_GEOMETRY as room
} from "./eliteClassroomGeometry.js";

import {
  createEliteClassroomWallShell
} from "./eliteClassroomWallShell.js";

import {
  createEliteClassroomOceanSurfaceV1
} from "./eliteClassroomOceanSurfaceV1.js";

import {
  createEliteClassroomSkyEnvironmentV1
} from "./eliteClassroomSkyEnvironmentV1.js";

import {
  createEliteClassroomRuntimePreview
} from "./eliteClassroomRuntimePreview.js";

const previewCode = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
);

test("E4 viewport respects the 1280x720 render budget", () => {
  const fixtures = [
    [1920, 1080, 1280, 720],
    [2560, 1440, 1280, 720],
    [1280, 800, 1152, 720],
    [800, 1200, 480, 720],
    [375, 667, 375, 667]
  ];

  for (const [w, h, expectedW, expectedH] of fixtures) {
    const result = getElitePreviewRenderSize(w, h);

    assert.equal(result.width, expectedW);
    assert.equal(result.height, expectedH);
    assert.ok(result.width <= ELITE_RENDER_LIMITS.maxWidth);
    assert.ok(result.height <= ELITE_RENDER_LIMITS.maxHeight);
  }

  for (const dimensions of [
    [0, 720],
    [1280, 0],
    [NaN, 720],
    [Infinity, 720],
    [-10, 30]
  ]) {
    assert.throws(
      () => getElitePreviewRenderSize(...dimensions),
      RangeError
    );
  }

  assert.match(previewCode, /renderer\.setPixelRatio\(1\)/);
  assert.match(
    previewCode,
    /getElitePreviewRenderSize\(w,\s*h\)/
  );
});

test("E4 ocean rays pass through all three real windows", () => {
  const scene = new THREE.Scene();
  const shell = createEliteClassroomWallShell({ scene });
  const water = createEliteClassroomOceanSurfaceV1({ scene });

  const eye = new THREE.Vector3(0, 1.65, 0);

  try {
    scene.updateMatrixWorld(true);

    function firstHit(z, y) {
      const target = new THREE.Vector3(
        -room.width / 2,
        y,
        z
      );

      const ray = new THREE.Raycaster(
        eye,
        target.sub(eye).normalize(),
        0,
        100
      );

      const hits = ray.intersectObjects(
        [...shell.root.children, water.mesh],
        false
      );

      return hits[0]?.object;
    }

    let oceanRays = 0;

    for (const centerZ of [-2.55, 0, 2.55]) {
      for (const offsetZ of [-0.25, 0, 0.25]) {
        for (const y of [1.18, 1.32, 1.45]) {
          const z = centerZ + offsetZ;

          assert.equal(
            firstHit(z, y),
            water.mesh,
            `Ocean should be visible: z=${z}, y=${y}`
          );

          oceanRays++;
        }
      }

      assert.notEqual(
        firstHit(centerZ, 0.65),
        water.mesh,
        "Water visible below window sill"
      );

      assert.notEqual(
        firstHit(centerZ, 2.91),
        water.mesh,
        "Water visible above window"
      );
    }

    assert.equal(oceanRays, 27);

    for (const solidZ of [-3.75, -1.32, 1.32, 3.75]) {
      assert.notEqual(
        firstHit(solidZ, 1.2),
        water.mesh,
        `Water visible through solid wall at z=${solidZ}`
      );
    }

  } finally {
    water.dispose();
    shell.dispose();
  }
});

test("E4 sky and water share one environment", () => {
  const scene = new THREE.Scene();

  const preview = createEliteClassroomRuntimePreview({
    scene
  });

  const sky = createEliteClassroomSkyEnvironmentV1({
    scene
  });

  const water = createEliteClassroomOceanSurfaceV1({
    scene
  });

  try {
    assert.equal(scene.background, sky.texture);
    assert.equal(scene.environment, sky.texture);
    assert.equal(scene.background, scene.environment);

    assert.ok(water.mesh.material.isMeshPhysicalMaterial);

    const meshes = [];

    scene.traverse(object => {
      if (object.isMesh) meshes.push(object);
    });

    assert.ok(
      meshes.length <= 70,
      `Excessive mesh count: ${meshes.length}`
    );

    assert.ok(
      water.mesh.position.x + 160 < -room.width / 2
    );

  } finally {
    water.dispose();
    sky.dispose();
    preview.dispose();
  }
});
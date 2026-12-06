import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  createEliteSurfaceTextures
} from "./eliteClassroomSurfaceTextures.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

import {
  createEliteClassroomRuntimePreview
} from "./eliteClassroomRuntimePreview.js";

for (const mode of ["retro", "hd"]) {
  test(`CW-HF03A ${mode}: deterministic micro normals`, () => {
    const a = createEliteSurfaceTextures(mode);
    const b = createEliteSurfaceTextures(mode);

    try {
      for (const role of [
        "wallNormal", "floorNormal", "deskTopNormal"
      ]) {
        const first = a[role];
        const second = b[role];

        assert.equal(first.isDataTexture, true);
        assert.equal(first.colorSpace, THREE.NoColorSpace);
        assert.equal(first.image.width, 64);
        assert.equal(first.image.height, 64);

        assert.deepEqual(
          first.image.data, second.image.data
        );

        const bytes = first.image.data;

        assert.equal(bytes.length, 64 * 64 * 4);

        for (let i = 0; i < bytes.length; i += 4) {
          assert.equal(bytes[i + 3], 255);
          assert.ok(bytes[i + 2] >= 245);
        }
      }

      assert.equal(
        a.floor?.name ?? null,
        mode === "retro" ? "elite-retro-floor-tile" : null
      );

      assert.equal(
        a.deskTop?.name ?? null,
        mode === "retro" ? "elite-retro-desk-wood" : null
      );
    } finally {
      a.dispose();
      b.dispose();
    }
  });

  test(`CW-HF03A ${mode}: material-only refinement`, () => {
    const scene = new THREE.Scene();
    const palette = getEliteClassroomPalette(mode);
    const originalPalette = JSON.stringify(palette);

    const preview = createEliteClassroomRuntimePreview({
      scene, palette
    });

    try {
      const wall = scene.getObjectByName(
        "elite-wall-front-0"
      );

      const floor = scene.getObjectByName("elite-floor");
      const desk = scene.getObjectByName("elite-desktops");

      assert.ok(wall?.isMesh);
      assert.ok(floor?.isMesh);
      assert.ok(desk?.isInstancedMesh);

      assert.equal(
        wall.material.color.getHex(), palette.colors.wall
      );

      assert.equal(
        floor.material.color.getHex(), palette.colors.floor
      );

      assert.equal(
        desk.material.color.getHex(), palette.colors.deskTop
      );

      assert.equal(
        wall.material.normalMap?.name,
        "elite-wall-micro-normal"
      );

      assert.equal(
        floor.material.normalMap?.name,
        "elite-floor-micro-normal"
      );

      assert.equal(
        desk.material.normalMap?.name,
        "elite-desk-micro-normal"
      );

      assert.equal(desk.count, 15);
      assert.equal(scene.children.length, 3);
      assert.equal(JSON.stringify(palette), originalPalette);

      assert.equal(
        scene.getObjectByName("classroom-window-sun"),
        undefined
      );
    } finally {
      preview.dispose();
    }

    assert.equal(scene.children.length, 0);
  });
}

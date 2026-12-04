import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  createEliteStudentRosterController
} from "./eliteClassroomRuntimePreview.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

for (const mode of ["retro", "hd"]) {
  test(`CW-HF02A ${mode}: variant-aware detailed avatar and stable bounds`, () => {
    const scene = new THREE.Scene();
    const interactiveMeshes = [];

    const controller = createEliteStudentRosterController({
      scene,
      interactiveMeshes,
      palette: getEliteClassroomPalette(mode)
    });

    const store = {
      keys: () => ["synthetic-a", "synthetic-b"],
      requireStudent: (key) => ({
        studentKey: key,
        safeLabel: "Synthetic Student"
      })
    };

    try {
      const result = controller.syncStore(store);

      assert.equal(result.state, "ready");
      assert.equal(result.visibleCount, 2);
      assert.equal(interactiveMeshes.length, 2);

      const avatars = scene.children.filter(
        child => child.name === "elite-seated-student"
      );

      assert.equal(avatars.length, 2);
      if (mode === "retro") {
        assert.strictEqual(avatars[0].geometry, avatars[1].geometry);
      } else {
        assert.notStrictEqual(avatars[0].geometry, avatars[1].geometry);
        assert.equal(avatars[0].geometry.userData.syntheticAppearance?.preset, 0);
        assert.equal(avatars[1].geometry.userData.syntheticAppearance?.preset, 1);
      }
      assert.strictEqual(avatars[0].material, avatars[1].material);

      for (const avatar of avatars) {
        assert.equal(avatar.children.length, 0);
        assert.equal(avatar.material.vertexColors, true);
        assert.equal(avatar.material.flatShading, true);
      }

      const near = (a, b) => Math.abs(a - b) < 0.001;

      for (let seatIndex = 0; seatIndex < avatars.length; seatIndex++) {
        const geometry = avatars[seatIndex].geometry;

        assert.ok(geometry.getAttribute("position").count > 500);
        geometry.computeBoundingBox();

        const bounds = geometry.boundingBox;

        if (mode === "retro") {
          assert.ok(near(bounds.min.x, -0.205));
          assert.ok(near(bounds.max.x, 0.205));
          assert.ok(near(bounds.min.y, 0.08));
          assert.ok(near(bounds.max.y, 1.145));
          assert.ok(near(bounds.min.z, -0.19));
          assert.ok(near(bounds.max.z, 0.125));
        } else {
          // Envelope covers all 8 validated HD geometry variants.
          assert.ok(bounds.min.x >= -0.24 && bounds.max.x <= 0.24);
          assert.ok(bounds.min.y >= 0.075 && bounds.max.y <= 1.15);
          assert.ok(bounds.min.z >= -0.206 && bounds.max.z <= 0.19);

          assert.equal(
            geometry.userData.syntheticAppearance?.preset,
            seatIndex
          );
        }
      }
      const repeat = controller.syncStore(store);
      assert.equal(repeat.visibleCount, 2);
      assert.equal(interactiveMeshes.length, 2);
    } finally {
      controller.dispose();
    }

    assert.equal(interactiveMeshes.length, 0);
    assert.equal(scene.children.length, 0);
  });
}

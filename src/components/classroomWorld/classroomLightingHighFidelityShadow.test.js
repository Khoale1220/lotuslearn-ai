import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  CLASSROOM_LIGHTING_CONFIG,
  createClassroomLightingV2
} from "./classroomLightingV2.js";

const scenarios = [
  ["retro", "baseline", 4096, 1024],
  ["retro", "refined", 4096, 1024],
  ["hd", "baseline", 4096, 1024],
  ["hd", "refined", 4096, 2048],
  ["hd", "refined", 1024, 1024]
];

for (const [mode, detail, maxSize, expected] of scenarios) {
  test(`CW-HF03B ${mode}/${detail}/${maxSize}`, () => {
    const scene = new THREE.Scene();
    const previousType = THREE.PCFSoftShadowMap;

    const renderer = {
      shadowMap: {
        enabled: false,
        type: previousType
      },
      capabilities: {
        maxTextureSize: maxSize
      }
    };

    const lighting = createClassroomLightingV2({
      scene,
      renderer,
      presentationMode: mode,
      shadowDetail: detail
    });

    try {
      const sunlight = lighting.sunlight;

      assert.equal(scene.children.length, 1);
      assert.equal(sunlight.shadow.mapSize.x, expected);
      assert.equal(sunlight.shadow.mapSize.y, expected);

      assert.equal(
        sunlight.intensity,
        CLASSROOM_LIGHTING_CONFIG.sunlightIntensity
      );

      assert.deepEqual(
        sunlight.position.toArray(), [9, 11, 6]
      );

      assert.deepEqual(
        sunlight.target.position.toArray(), [-1, 1, -1]
      );

      assert.equal(sunlight.shadow.camera.left, -9);
      assert.equal(sunlight.shadow.camera.right, 9);
      assert.equal(sunlight.shadow.camera.top, 9);
      assert.equal(sunlight.shadow.camera.bottom, -9);
      assert.equal(sunlight.shadow.bias, -0.0004);
      assert.equal(sunlight.shadow.normalBias, 0.02);

      assert.equal(lighting.hemisphere.intensity, 0.7);
      assert.equal(lighting.ceilingPanelCount, 6);

      assert.equal(
        lighting.group.children.filter(x => x.isLight).length,
        2
      );

      assert.equal(
        lighting.group.children.filter(
          x => x.name.startsWith("ceiling-light-panel-")
        ).length,
        6
      );

      assert.equal(renderer.shadowMap.enabled, true);

      assert.equal(
        renderer.shadowMap.type,
        mode === "hd" ? THREE.PCFShadowMap : THREE.BasicShadowMap
      );
    } finally {
      lighting.dispose();
    }

    assert.equal(renderer.shadowMap.enabled, false);
    assert.equal(renderer.shadowMap.type, previousType);
    assert.equal(scene.children.length, 0);
  });
}

test("CW-HF03B invalid profile fails closed", () => {
  assert.throws(() => {
    createClassroomLightingV2({
      scene: new THREE.Scene(),
      renderer: {
        shadowMap: {
          enabled: false,
          type: THREE.BasicShadowMap
        }
      },
      presentationMode: "hd",
      shadowDetail: "unknown"
    });
  }, RangeError);
});

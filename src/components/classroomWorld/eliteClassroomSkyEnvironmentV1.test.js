import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  ELITE_SKY_PROFILE,
  createEliteClassroomSkyEnvironmentV1
} from "./eliteClassroomSkyEnvironmentV1.js";

test("Sky and PBR ocean share one environment map", () => {
  const scene = new THREE.Scene();
  const sky = createEliteClassroomSkyEnvironmentV1({ scene });

  try {
    assert.equal(scene.background, sky.texture);
    assert.equal(scene.environment, sky.texture);

    assert.equal(
      sky.texture.mapping,
      THREE.EquirectangularReflectionMapping
    );

    assert.equal(
      sky.texture.colorSpace,
      THREE.SRGBColorSpace
    );

    assert.equal(
      scene.environmentIntensity,
      ELITE_SKY_PROFILE.environmentIntensity
    );

    assert.equal(scene.children.length, 0);
  } finally {
    sky.dispose();
  }
});

test("Panorama has a smooth sky-to-horizon gradient", () => {
  const scene = new THREE.Scene();
  const sky = createEliteClassroomSkyEnvironmentV1({ scene });

  try {
    const { width, height, data } = sky.texture.image;

    assert.equal(width, 512);
    assert.equal(height, 256);
    assert.equal(data.length, width * height * 4);

    const sample = (y) => {
      const index = 4 * (y * width + Math.floor(width / 2));
      return Array.from(data.slice(index, index + 3));
    };

    const horizon = sample(Math.floor(height / 2));
    const zenith = sample(height - 1);

    assert.notDeepEqual(horizon, zenith);
    assert.ok(zenith[0] < horizon[0]);
    assert.ok(zenith[1] < horizon[1]);

    assert.equal(scene.fog.near, 65);
    assert.equal(scene.fog.far, 165);
  } finally {
    sky.dispose();
  }
});

test("Scene background and lighting settings are restored", () => {
  const scene = new THREE.Scene();

  const background = new THREE.Color(0x123456);
  const environment = new THREE.Texture();
  const fog = new THREE.Fog(0x445566, 10, 80);

  scene.background = background;
  scene.environment = environment;
  scene.fog = fog;
  scene.environmentIntensity = 1.2;

  const sky = createEliteClassroomSkyEnvironmentV1({ scene });

  let disposals = 0;

  sky.texture.addEventListener("dispose", () => {
    disposals++;
  });

  sky.dispose();
  sky.dispose();

  assert.equal(disposals, 1);
  assert.equal(scene.background, background);
  assert.equal(scene.environment, environment);
  assert.equal(scene.fog, fog);
  assert.equal(scene.environmentIntensity, 1.2);
  assert.equal(sky.getSnapshot().disposed, true);

  environment.dispose();
});

test("Invalid scene fails without allocating sky", () => {
  assert.throws(
    () => createEliteClassroomSkyEnvironmentV1({
      scene: null
    }),
    TypeError
  );
});
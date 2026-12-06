import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  ELITE_SKY_PROFILE,
  createEliteClassroomSkyEnvironmentV1
} from "./eliteClassroomSkyEnvironmentV1.js";

import {
  createEliteClassroomOceanSurfaceV1
} from "./eliteClassroomOceanSurfaceV1.js";

import {
  createEliteClassroomExteriorLife
} from "./eliteClassroomExteriorLife.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

function fixture(t, mode = "retro") {
  const scene = new THREE.Scene();

  const sky = createEliteClassroomSkyEnvironmentV1({
    scene, mode
  });

  t.after(() => sky.dispose());

  return { scene, sky };
}

test("Sky pixels are deterministic within a mode and preserve mode distinction", t => {
  const a = fixture(t);
  const b = fixture(t);
  const hd = fixture(t, "hd");

  assert.deepEqual(
    a.sky.texture.image.data,
    b.sky.texture.image.data
  );

  assert.notEqual(
    a.sky.texture,
    b.sky.texture
  );

  assert.notDeepEqual(
    a.sky.texture.image.data,
    hd.sky.texture.image.data
  );
});

test("Atmosphere is a texture environment without atmospheric mesh allocations", t => {
  const { scene, sky } = fixture(t);

  assert.equal(scene.children.length, 0);
  assert.equal(scene.background, sky.texture);
  assert.equal(scene.environment, sky.texture);

  assert.equal(sky.texture.isDataTexture, true);
  assert.equal(sky.texture.image.width, 512);
  assert.equal(sky.texture.image.height, 256);

  assert.equal(
    sky.texture.mapping,
    THREE.EquirectangularReflectionMapping
  );

  assert.equal(
    sky.texture.colorSpace,
    THREE.SRGBColorSpace
  );

  assert.equal(sky.texture.generateMipmaps, false);
  assert.equal(sky.texture.wrapS, THREE.RepeatWrapping);

  const data = sky.texture.image.data;

  for (let i = 3; i < data.length; i += 4) {
    assert.equal(data[i], 255);
  }

  assert.equal(scene.fog.near, ELITE_SKY_PROFILE.fogNear);
  assert.equal(scene.fog.far, ELITE_SKY_PROFILE.fogFar);
});

test("Ocean and exterior animation do not replace sky or fog authority", t => {
  const { scene, sky } = fixture(t);

  const fog = scene.fog;
  const background = scene.background;
  const environment = scene.environment;
  const intensity = scene.environmentIntensity;

  const ocean = createEliteClassroomOceanSurfaceV1({
    scene,
    mode: "retro"
  });

  let life;

  try {
    life = createEliteClassroomExteriorLife({
      scene,
      palette: getEliteClassroomPalette("retro"),
      ocean
    });

    for (let i = 0; i < 100; i++) {
      ocean.update(0.05);
      life.update(0.05);
    }

    assert.equal(scene.fog, fog);
    assert.equal(scene.background, background);
    assert.equal(scene.environment, environment);
    assert.equal(scene.environmentIntensity, intensity);
    assert.equal(scene.background, sky.texture);
  } finally {
    life?.dispose();
    ocean.dispose();
  }

  assert.equal(scene.children.length, 0);
  assert.equal(scene.fog, fog);
  assert.equal(scene.environment, sky.texture);
});

test("Sky disposal and remount restore previous scene ownership", () => {
  const scene = new THREE.Scene();

  const original = {
    background: new THREE.Color(0x123456),
    environment: new THREE.Texture(),
    fog: new THREE.Fog(0x334455, 2, 80),
    environmentIntensity: 0.43
  };

  Object.assign(scene, original);

  let first;
  let second;

  try {
    first = createEliteClassroomSkyEnvironmentV1({
      scene,
      mode: "retro"
    });

    let disposals = 0;

    first.texture.addEventListener("dispose", () => {
      disposals++;
    });

    first.dispose();
    first.dispose();

    assert.equal(disposals, 1);

    for (const key of Object.keys(original)) {
      assert.equal(scene[key], original[key]);
    }

    second = createEliteClassroomSkyEnvironmentV1({
      scene,
      mode: "retro"
    });

    assert.notEqual(second.texture, first.texture);

    assert.deepEqual(
      second.texture.image.data,
      first.texture.image.data
    );

    assert.equal(scene.environment, second.texture);

    second.dispose();

    for (const key of Object.keys(original)) {
      assert.equal(scene[key], original[key]);
    }
  } finally {
    second?.dispose();
    first?.dispose();
    original.environment.dispose();
  }
});

test("Unsupported sky mode fails without changing scene ownership", () => {
  const scene = new THREE.Scene();

  scene.background = new THREE.Color(0x112233);
  scene.fog = new THREE.Fog(0x334455, 2, 80);

  const background = scene.background;
  const fog = scene.fog;

  assert.throws(
    () => createEliteClassroomSkyEnvironmentV1({
      scene,
      mode: "unsupported"
    }),
    RangeError
  );

  assert.equal(scene.background, background);
  assert.equal(scene.fog, fog);
  assert.equal(scene.children.length, 0);
});

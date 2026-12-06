import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  ELITE_OCEAN_SURFACE_V1,
  createEliteClassroomOceanSurfaceV1
} from "./eliteClassroomOceanSurfaceV1.js";

import {
  ELITE_SKY_PROFILE,
  createEliteClassroomSkyEnvironmentV1
} from "./eliteClassroomSkyEnvironmentV1.js";

function fixture(t, mode = "retro") {
  const scene = new THREE.Scene();

  const previous = {
    background: new THREE.Color(0x123456),
    fog: new THREE.Fog(0x333333, 2, 80),
    environment: new THREE.Texture(),
    environmentIntensity: 0.43
  };

  Object.assign(scene, previous);

  let sky;
  let ocean;

  t.after(() => {
    ocean?.dispose();
    sky?.dispose();
    previous.environment.dispose();
  });

  sky = createEliteClassroomSkyEnvironmentV1({
    scene,
    mode
  });

  ocean = createEliteClassroomOceanSurfaceV1({
    scene,
    mode
  });

  return { scene, previous, sky, ocean };
}

test("Retro ocean preserves the current reduced geometry budget", t => {
  const retro = fixture(t);
  const hd = fixture(t, "hd");

  const a = retro.ocean.mesh.geometry;
  const b = hd.ocean.mesh.geometry;

  assert.equal(a.attributes.position.count, 1681);
  assert.equal(b.attributes.position.count, 6561);

  assert.equal(a.index.count / 3, 3200);
  assert.equal(b.index.count / 3, 12800);

  assert.equal(a.index.count / b.index.count, 0.25);

  assert.equal(ELITE_OCEAN_SURFACE_V1.size, 320);

  assert.deepEqual(
    retro.ocean.mesh.position.toArray(),
    hd.ocean.mesh.position.toArray()
  );

  assert.equal(retro.ocean.mesh.position.y, 0.23);
});

test("Actual sky and ocean use one shared sky environment and one ocean mesh", t => {
  const { scene, sky, ocean } = fixture(t);

  assert.equal(
    scene.getObjectByName("elite-preview-exterior-ocean"),
    ocean.mesh
  );

  assert.deepEqual(scene.children, [ocean.mesh]);

  assert.equal(scene.background, sky.texture);
  assert.equal(scene.environment, sky.texture);

  assert.equal(sky.texture.image.width, 512);
  assert.equal(sky.texture.image.height, 256);

  assert.equal(scene.fog.near, ELITE_SKY_PROFILE.fogNear);
  assert.equal(scene.fog.far, ELITE_SKY_PROFILE.fogFar);

  assert.equal(
    scene.environmentIntensity,
    ELITE_SKY_PROFILE.environmentIntensity
  );
});

test("Ocean uses the current repeating normal map and physical occlusion", t => {
  const { ocean } = fixture(t);

  const texture = ocean.normalMap;
  const material = ocean.mesh.material;

  assert.equal(material.normalMap, texture);
  assert.equal(material.isMeshPhysicalMaterial, true);

  assert.equal(texture.image.width, 128);
  assert.equal(texture.image.height, 128);

  assert.equal(texture.wrapS, THREE.RepeatWrapping);
  assert.equal(texture.wrapT, THREE.RepeatWrapping);

  assert.equal(texture.magFilter, THREE.LinearFilter);
  assert.equal(texture.minFilter, THREE.LinearMipmapLinearFilter);
  assert.equal(texture.generateMipmaps, true);

  assert.deepEqual(texture.repeat.toArray(), [40, 40]);

  assert.equal(material.depthTest, true);
  assert.equal(material.depthWrite, true);
  assert.equal(material.transparent, false);

  assert.equal(ocean.mesh.castShadow, false);
  assert.equal(ocean.mesh.receiveShadow, false);
  assert.equal(ocean.mesh.userData.interactionExcluded, true);
});

test("Ocean animation and texture generation remain deterministic", t => {
  const a = fixture(t);
  const b = fixture(t);

  assert.deepEqual(
    a.ocean.normalMap.image.data,
    b.ocean.normalMap.image.data
  );

  assert.deepEqual(
    a.sky.texture.image.data,
    b.sky.texture.image.data
  );

  const initial = a.ocean.normalMap.offset.toArray();

  for (const dt of [0.016, 0.033, 0, 0.05, 0.025]) {
    a.ocean.update(dt);
    b.ocean.update(dt);
  }

  // A long frame is clamped to the same simulation delta.
  a.ocean.update(0.8);
  b.ocean.update(0.05);

  assert.deepEqual(
    a.ocean.normalMap.offset.toArray(),
    b.ocean.normalMap.offset.toArray()
  );

  assert.notDeepEqual(
    a.ocean.normalMap.offset.toArray(),
    initial
  );

  const beforeInvalid = a.ocean.normalMap.offset.toArray();

  for (const invalid of [-1, NaN, Infinity]) {
    assert.throws(() => a.ocean.update(invalid), RangeError);
  }

  assert.deepEqual(
    a.ocean.normalMap.offset.toArray(),
    beforeInvalid
  );
});

test("Owned ocean and sky resources dispose exactly once and restore scene state", t => {
  const { scene, previous, sky, ocean } = fixture(t);

  const resources = [
    sky.texture,
    ocean.normalMap,
    ocean.mesh.geometry,
    ocean.mesh.material
  ];

  const counts = new Map();

  for (const resource of resources) {
    counts.set(resource, 0);

    resource.addEventListener("dispose", () => {
      counts.set(resource, counts.get(resource) + 1);
    });
  }

  ocean.dispose();
  ocean.dispose();

  sky.dispose();
  sky.dispose();

  for (const count of counts.values()) {
    assert.equal(count, 1);
  }

  assert.equal(scene.children.length, 0);

  for (const key of Object.keys(previous)) {
    assert.equal(scene[key], previous[key], key);
  }

  assert.equal(ocean.getSnapshot().disposed, true);
  assert.equal(sky.getSnapshot().disposed, true);

  assert.doesNotThrow(() => ocean.update(0.05));
});

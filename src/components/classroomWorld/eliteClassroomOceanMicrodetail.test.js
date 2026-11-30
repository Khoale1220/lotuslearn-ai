import { test } from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  ELITE_OCEAN_SURFACE_V1,
  createEliteClassroomOceanSurfaceV1
} from "./eliteClassroomOceanSurfaceV1.js";

function createFixture(mode) {
  const scene = new THREE.Scene();
  const ocean = createEliteClassroomOceanSurfaceV1({
    scene,
    mode
  });
  return { scene, ocean };
}

function originalNormalPixels() {
  const size = ELITE_OCEAN_SURFACE_V1.normalSize;
  const pixels = new Uint8Array(size * size * 4);
  const tau = 2 * Math.PI;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = tau * x / size;
      const v = tau * y / size;

      const a = Math.cos(3 * u + 2 * v);
      const b = Math.cos(7 * u - 5 * v);
      const c = Math.cos(11 * u + 9 * v);

      const n = new THREE.Vector3(
        -(0.15 * a + 0.08 * b + 0.04 * c),
        -(0.11 * a - 0.09 * b + 0.035 * c),
        1
      ).normalize();

      const i = 4 * (y * size + x);

      pixels[i] = Math.round(127.5 * (1 + n.x));
      pixels[i + 1] = Math.round(127.5 * (1 + n.y));
      pixels[i + 2] = Math.round(127.5 * (1 + n.z));
      pixels[i + 3] = 255;
    }
  }

  return pixels;
}

function approximately(actual, expected, tolerance = 1e-9) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} differs from ${expected}`
  );
}

test("HF04.1B preserves retro normal pixels exactly", () => {
  const { ocean } = createFixture("retro");

  try {
    assert.deepEqual(
      ocean.normalMap.image.data,
      originalNormalPixels()
    );
  } finally {
    ocean.dispose();
  }
});

test("HF04.1B HD adds restrained normal microdetails", () => {
  const { ocean } = createFixture("hd");

  try {
    const actual = ocean.normalMap.image.data;
    const baseline = originalNormalPixels();

    assert.equal(actual.length, baseline.length);

    let changed = 0;
    let maximumDifference = 0;

    for (let i = 0; i < actual.length; i++) {
      const difference = Math.abs(actual[i] - baseline[i]);

      if (difference > 0) changed++;
      maximumDifference = Math.max(maximumDifference, difference);

      if (i % 4 === 3) {
        assert.equal(actual[i], 255);
      }
    }

    assert.ok(changed > 0);
    assert.ok(maximumDifference <= 4);
  } finally {
    ocean.dispose();
  }
});

test("HF04.1B HD normal generation remains deterministic", () => {
  const first = createFixture("hd").ocean;
  const second = createFixture("hd").ocean;

  try {
    assert.deepEqual(
      first.normalMap.image.data,
      second.normalMap.image.data
    );

    assert.notEqual(first.normalMap, second.normalMap);
  } finally {
    first.dispose();
    second.dispose();
  }
});

test("HF04.1B preserves texture dimensions and filters", () => {
  for (const mode of ["retro", "hd"]) {
    const { ocean } = createFixture(mode);

    try {
      const map = ocean.normalMap;

      assert.equal(map.image.width, 128);
      assert.equal(map.image.height, 128);
      assert.equal(map.repeat.x, 40);
      assert.equal(map.repeat.y, 40);

      assert.equal(map.wrapS, THREE.RepeatWrapping);
      assert.equal(map.wrapT, THREE.RepeatWrapping);
      assert.equal(map.magFilter, THREE.LinearFilter);
      assert.equal(map.minFilter, THREE.LinearMipmapLinearFilter);
      assert.equal(map.colorSpace, THREE.NoColorSpace);
      assert.equal(map.generateMipmaps, true);
    } finally {
      ocean.dispose();
    }
  }
});

test("HF04.1B preserves ocean material and base palette", () => {
  for (const mode of ["retro", "hd"]) {
    const { ocean } = createFixture(mode);

    try {
      const retro = mode === "retro";
      const material = ocean.mesh.material;

      assert.equal(material.isMeshPhysicalMaterial, true);
      assert.equal(
        material.color.getHex(),
        retro ? 0x247caa : 0x267f9b
      );

      assert.equal(material.vertexColors, retro);
      assert.equal(material.roughness, retro ? 0.44 : 0.24);
      assert.equal(material.clearcoat, retro ? 0 : 0.55);
      assert.equal(material.clearcoatRoughness, 0.17);
      assert.equal(material.normalMap, ocean.normalMap);

      approximately(
        material.normalScale.x,
        retro ? 0.27 : 0.37
      );

      assert.equal(material.transparent, false);
      assert.equal(material.depthTest, true);
      assert.equal(material.depthWrite, true);
      assert.equal(material.fog, true);
    } finally {
      ocean.dispose();
    }
  }
});

test("HF04.1B preserves geometry and exterior placement", () => {
  for (const mode of ["retro", "hd"]) {
    const { scene, ocean } = createFixture(mode);

    try {
      const mesh = ocean.mesh;
      const segments = mode === "retro" ? 40 : 80;

      assert.equal(scene.children.length, 1);
      assert.equal(scene.children[0], mesh);
      assert.equal(mesh.geometry.parameters.width, 320);
      assert.equal(mesh.geometry.parameters.height, 320);
      assert.equal(mesh.geometry.parameters.widthSegments, segments);
      assert.equal(mesh.geometry.parameters.heightSegments, segments);

      approximately(mesh.position.y, 0.23);
      approximately(mesh.rotation.x, -Math.PI / 2);

      assert.ok(ocean.getSnapshot().nearEdgeX < 0);
      assert.equal(mesh.userData.interactionExcluded, true);
      assert.equal(mesh.castShadow, false);
      assert.equal(mesh.receiveShadow, false);
    } finally {
      ocean.dispose();
    }
  }
});

test("HF04.1B preserves frame-independent drift and delta cap", () => {
  const first = createFixture("hd").ocean;
  const second = createFixture("hd").ocean;

  try {
    for (let i = 0; i < 60; i++) {
      first.update(1 / 60);
    }

    for (let i = 0; i < 120; i++) {
      second.update(1 / 120);
    }

    approximately(first.normalMap.offset.x, 0.004);
    approximately(first.normalMap.offset.y, 0.006);

    approximately(
      first.normalMap.offset.x,
      second.normalMap.offset.x
    );

    approximately(
      first.normalMap.offset.y,
      second.normalMap.offset.y
    );

    const before = first.normalMap.offset.x;

    first.update(1);

    approximately(
      first.normalMap.offset.x - before,
      0.05 * 0.004
    );

    assert.throws(() => first.update(-1), RangeError);
    assert.throws(() => first.update(NaN), RangeError);
  } finally {
    first.dispose();
    second.dispose();
  }
});

test("HF04.1B preserves idempotent resource disposal", () => {
  const { scene, ocean } = createFixture("hd");

  const counts = {
    geometry: 0,
    material: 0,
    texture: 0
  };

  ocean.mesh.geometry.addEventListener("dispose", () => {
    counts.geometry++;
  });

  ocean.mesh.material.addEventListener("dispose", () => {
    counts.material++;
  });

  ocean.normalMap.addEventListener("dispose", () => {
    counts.texture++;
  });

  ocean.dispose();
  ocean.dispose();

  assert.deepEqual(counts, {
    geometry: 1,
    material: 1,
    texture: 1
  });

  assert.equal(scene.children.length, 0);
  assert.equal(ocean.getSnapshot().disposed, true);

  const before = ocean.normalMap.offset.clone();

  ocean.update(1);

  assert.ok(ocean.normalMap.offset.equals(before));
});
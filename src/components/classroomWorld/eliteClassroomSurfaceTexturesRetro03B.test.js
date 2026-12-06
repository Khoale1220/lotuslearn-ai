import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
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

import {
  ELITE_CLASSROOM_GEOMETRY as room
} from "./eliteClassroomGeometry.js";

const roles = ["floor", "deskTop", "board", "noticeboard"];

test("Retro creates exactly four deterministic RGBA textures", () => {
  const a = createEliteSurfaceTextures("retro");
  const b = createEliteSurfaceTextures("retro");

  try {
    const dimensions = [
      [64, 64],
      [64, 32],
      [64, 32],
      [32, 32]
    ];

    let bytes = 0;

    for (let i = 0; i < roles.length; i++) {
      const role = roles[i];
      const texture = a[role];
      const [width, height] = dimensions[i];

      assert.ok(texture.isDataTexture);
      assert.equal(texture.image.width, width);
      assert.equal(texture.image.height, height);

      assert.deepEqual(
        texture.image.data,
        b[role].image.data
      );

      assert.notEqual(texture, b[role]);

      const data = texture.image.data;

      bytes += data.byteLength;

      const values = new Set();

      for (let j = 0; j < data.length; j += 4) {
        assert.equal(data[j], data[j + 1]);
        assert.equal(data[j], data[j + 2]);
        assert.equal(data[j + 3], 255);

        values.add(data[j]);
      }

      assert.ok(values.size > 5);
    }

    assert.equal(bytes, 36864);

    assert.notDeepEqual(
      a.deskTop.image.data,
      a.board.image.data
    );
  } finally {
    a.dispose();
    b.dispose();
  }
});

test("texture sampling preserves pixels and enables mipmapped minification", () => {
  const pack = createEliteSurfaceTextures("retro");

  try {
    for (const role of roles) {
      const texture = pack[role];

      assert.equal(
        texture.colorSpace,
        THREE.SRGBColorSpace
      );

      assert.equal(
        texture.magFilter,
        THREE.NearestFilter
      );

      assert.equal(
        texture.minFilter,
        THREE.NearestMipmapLinearFilter
      );

      assert.equal(texture.generateMipmaps, true);
      assert.equal(texture.anisotropy, 1);
      assert.equal(texture.wrapS, THREE.RepeatWrapping);
      assert.equal(texture.wrapT, THREE.RepeatWrapping);
    }

    assert.deepEqual(
      pack.floor.repeat.toArray(),
      [room.width / 0.6, room.depth / 0.6]
    );

    assert.deepEqual(
      pack.deskTop.repeat.toArray(),
      [1, 1]
    );
  } finally {
    pack.dispose();
  }
});

test("HD mode allocates no procedural maps", () => {
  const pack = createEliteSurfaceTextures("hd");

  try {
    for (const role of roles) {
      assert.equal(pack[role], null);
    }
  } finally {
    pack.dispose();
    pack.dispose();
  }

  assert.throws(
    () => createEliteSurfaceTextures("unknown"),
    RangeError
  );
});

function setup(mode) {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette(mode);

  const runtime = createEliteClassroomRuntimePreview({
    scene,
    palette
  });

  return { scene, palette, runtime };
}

function collectMeshSignature(scene) {
  scene.updateMatrixWorld(true);

  const signature = [];

  scene.traverse(mesh => {
    if (!mesh.isMesh) return;
    if (mesh.userData.visualOnly === true) {
      assert.equal(mesh.userData.interactionExcluded, true);
      return;
    }

    signature.push({
      name: mesh.name,
      matrix: mesh.matrixWorld.elements.slice(),
      positions: Array.from(
        mesh.geometry.attributes.position.array
      ),
      indices: mesh.geometry.index
        ? Array.from(mesh.geometry.index.array)
        : null,
      instances: mesh.isInstancedMesh
        ? Array.from(mesh.instanceMatrix.array)
        : null,
      shadow: [
        mesh.castShadow,
        mesh.receiveShadow
      ]
    });
  });

  return signature;
}

test("Retro textures are wired to real surfaces without changing geometry", () => {
  const hd = setup("hd");
  const retro = setup("retro");

  try {
    const targets = [
      ["elite-floor", "elite-retro-floor-tile", "floor"],
      ["elite-desktops", "elite-retro-desk-wood", "deskTop"],
      ["elite-teacher-desk-top", "elite-retro-desk-wood", "deskTop"],
      ["elite-blackboard", "elite-retro-chalkboard", "board"],
      ["elite-noticeboard--1", "elite-retro-noticeboard-paper", "noticeboard"],
      ["elite-noticeboard-1", "elite-retro-noticeboard-paper", "noticeboard"]
    ];

    const allowed = new Set(
      targets.map(([name]) => name)
    );

    const maps = new Set();

    for (const [name, mapName, colorRole] of targets) {
      const mesh = retro.scene.getObjectByName(name);
      const hdMesh = hd.scene.getObjectByName(name);

      assert.equal(hdMesh.material.map, null);

      assert.ok(mesh.material.map?.isDataTexture);
      assert.equal(mesh.material.map.name, mapName);

      assert.equal(
        mesh.material.color.getHex(),
        retro.palette.colors[colorRole]
      );

      maps.add(mesh.material.map);
    }

    assert.equal(maps.size, 4);

    assert.equal(
      retro.scene.getObjectByName("elite-desktops").material.map,
      retro.scene.getObjectByName("elite-teacher-desk-top").material.map
    );

    retro.scene.traverse(mesh => {
      if (!mesh.isMesh || allowed.has(mesh.name)) return;

      assert.equal(mesh.material.map, null);
    });

    const hdOnlyDetails = hd.scene.getObjectByName(
      "elite-furniture-hd-joints-and-rails"
    );
    assert.ok(hdOnlyDetails?.isInstancedMesh);
    assert.equal(hdOnlyDetails.userData.visualOnly, true);
    assert.equal(hdOnlyDetails.userData.interactionExcluded, true);
    assert.deepEqual(
      collectMeshSignature(retro.scene),
      collectMeshSignature(hd.scene)
    );

    assert.equal(retro.runtime.getSnapshot().deskCount, 15);
    assert.equal(retro.runtime.getSnapshot().chairCount, 30);
  } finally {
    retro.runtime.dispose();
    hd.runtime.dispose();
  }
});

test("runtime-owned textures dispose exactly once", () => {
  const s = setup("retro");

  const meshes = [
    "elite-floor",
    "elite-desktops",
    "elite-blackboard",
    "elite-noticeboard-1"
  ];

  const maps = meshes.map(name =>
    s.scene.getObjectByName(name).material.map
  );

  const counts = [0, 0, 0, 0];

  maps.forEach((texture, index) => {
    texture.addEventListener(
      "dispose",
      () => counts[index]++
    );
  });

  try {
    assert.deepEqual(counts, [0, 0, 0, 0]);
  } finally {
    s.runtime.dispose();
    s.runtime.dispose();
  }

  assert.deepEqual(counts, [1, 1, 1, 1]);
  assert.equal(s.scene.children.length, 0);
});

test("separate classroom scenes own independent texture resources", () => {
  const a = setup("retro");
  const b = setup("retro");

  try {
    const first =
      a.scene.getObjectByName("elite-floor").material.map;

    const second =
      b.scene.getObjectByName("elite-floor").material.map;

    assert.notEqual(first, second);

    let secondDisposed = 0;

    second.addEventListener(
      "dispose",
      () => secondDisposed++
    );

    a.runtime.dispose();

    assert.equal(secondDisposed, 0);

    b.runtime.dispose();

    assert.equal(secondDisposed, 1);
  } finally {
    a.runtime.dispose();
    b.runtime.dispose();
  }
});

test("texture resources are initialized outside the animation loop", () => {
  const runtime = readFileSync(
    new URL("./eliteClassroomRuntimePreview.js", import.meta.url),
    "utf8"
  );

  const preview = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  assert.equal(
    (runtime.match(/createEliteSurfaceTextures\(palette\.id\)/gu) ?? []).length,
    1
  );

  assert.ok(runtime.includes("surfaceTextures?.dispose();"));

  assert.ok(!preview.includes("new THREE.DataTexture("));
  assert.ok(!preview.includes("createEliteSurfaceTextures("));

  assert.equal(
    (preview.match(/renderer\.render\(scene, camera\)/gu) ?? []).length,
    1
  );
});

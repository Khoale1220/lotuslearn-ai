import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as THREE from "three";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

import {
  createEliteSurfaceTextures
} from "./eliteClassroomSurfaceTextures.js";

import {
  createEliteClassroomRuntimePreview
} from "./eliteClassroomRuntimePreview.js";

import {
  createEliteClassroomOceanSurfaceV1
} from "./eliteClassroomOceanSurfaceV1.js";

import {
  createEliteClassroomSkyEnvironmentV1
} from "./eliteClassroomSkyEnvironmentV1.js";

test("Retro chalk and paper textures contain deliberate decorative pixels", t => {
  const pack = createEliteSurfaceTextures("retro");

  t.after(() => pack.dispose());

  function pixel(texture, x, top) {
    const { width, height, data } = texture.image;
    return data[((height - 1 - top) * width + x) * 4];
  }

  assert.ok(pixel(pack.board, 5, 5) >= 238);
  assert.ok(pixel(pack.board, 5, 16) >= 238);
  assert.ok(pixel(pack.board, 0, 0) <= 102);

  assert.ok(pixel(pack.noticeboard, 3, 3) >= 240);
  assert.ok(pixel(pack.noticeboard, 0, 0) < 152);

  const maps = [
    pack.floor, pack.deskTop,
    pack.board, pack.noticeboard
  ];

  assert.equal(new Set(maps).size, 4);

  assert.equal(
    maps.reduce((n,m) => n + m.image.data.byteLength, 0),
    36864
  );
});

test("Noticeboards share one owned texture and board reuses its map", () => {
  for (const mode of ["retro", "hd"]) {
    const scene = new THREE.Scene();

    const room = createEliteClassroomRuntimePreview({
      scene,
      palette: getEliteClassroomPalette(mode)
    });

    try {
      const board = scene.getObjectByName("elite-blackboard").material;
      const left = scene.getObjectByName("elite-noticeboard--1").material;
      const right = scene.getObjectByName("elite-noticeboard-1").material;

      if (mode === "retro") {
        assert.ok(left.map?.isDataTexture);
        assert.equal(left.map, right.map);

        assert.equal(board.emissiveMap, board.map);
        assert.equal(board.emissiveIntensity, 0.38);

        let disposals = 0;

        left.map.addEventListener(
          "dispose", () => disposals++
        );

        room.dispose();
        room.dispose();

        assert.equal(disposals, 1);
      } else {
        assert.equal(left.map, null);
        assert.equal(right.map, null);
        assert.equal(board.emissiveMap, null);
      }
    } finally {
      room.dispose();
    }

    assert.equal(scene.children.length, 0);
  }
});

test("Retro ocean vertex colors preserve geometry and original normal maps", () => {
  const hd = createEliteClassroomOceanSurfaceV1({
    scene: new THREE.Scene(), mode: "hd"
  });

  const retro = createEliteClassroomOceanSurfaceV1({
    scene: new THREE.Scene(), mode: "retro"
  });

  try {
    const g = retro.mesh.geometry;
    const color = g.getAttribute("color");

    assert.equal(g.getAttribute("position").count, 1681);
    assert.equal(g.index.count / 3, 3200);

    assert.equal(color.count, 1681);
    assert.equal(color.itemSize, 3);
    assert.equal(retro.mesh.material.vertexColors, true);

    const values = Array.from(color.array);

    assert.ok(values.every(
      v => Number.isFinite(v) && v >= 0 && v <= 1
    ));

    assert.ok(Math.max(...values) - Math.min(...values) > 0.2);

    assert.equal(hd.mesh.geometry.getAttribute("color"), undefined);
    assert.equal(hd.mesh.material.vertexColors, false);

    assert.equal(hd.mesh.geometry.index.count / 3, 12800);

    const digest = data =>
      createHash("sha256").update(data).digest("hex");

    assert.equal(
      hd.normalMap.image.data.length,
      retro.normalMap.image.data.length
    );

    assert.notEqual(
      digest(hd.normalMap.image.data),
      digest(retro.normalMap.image.data)
    );

    assert.equal(retro.mesh.castShadow, false);
    assert.equal(retro.mesh.receiveShadow, false);
    assert.equal(retro.mesh.userData.interactionExcluded, true);
  } finally {
    hd.dispose();
    retro.dispose();
  }
});

test("Warm Retro lighting preserves HD and canonical shadow infrastructure", () => {
  const source = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  const a = source.indexOf("light = new THREE.Group();");
  const end = "scene.add(light);";
  const b = source.indexOf(end, a);

  assert.ok(a >= 0 && b > a);

  const code = source.slice(a, b + end.length);

  for (const mode of ["retro", "hd"]) {
    const scene = new THREE.Scene();
    const palette = getEliteClassroomPalette(mode);

    const light = runInNewContext(
      "let light;\n" + code + "\nlight;",
      { THREE, palette, scene },
      { timeout: 1000 }
    );

    const sun = light.children.find(x => x.isDirectionalLight);
    const hemi = light.children.find(x => x.isHemisphereLight);

    const sky = createEliteClassroomSkyEnvironmentV1({
      scene, mode
    });

    try {
      assert.equal(light.children.length, 2);
      assert.ok(sun && hemi);

      assert.equal(sun.castShadow, true);
      assert.deepEqual(sun.shadow.mapSize.toArray(), [1024,1024]);

      assert.equal(sun.shadow.intensity, mode === "retro" ? 0.65 : 1);

      assert.equal(
        hemi.intensity,
        mode === "retro" ? 1.05 : 1.6
      );

      assert.equal(
        sun.intensity,
        mode === "retro" ? 2.4 : 2
      );

      assert.equal(scene.environmentIntensity, 0.85);

      assert.deepEqual(
        Array.from(sky.texture.image.data.slice(0,3)),
        mode === "retro" ? [159,151,132] : [90,156,188]
      );

      assert.equal(scene.environment, sky.texture);
    } finally {
      sky.dispose();
      sun.shadow.dispose();
      scene.remove(light);
    }

    assert.equal(scene.children.length, 0);
  }
});

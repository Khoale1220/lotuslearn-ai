import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  createEliteAdaptiveResolutionController,
  getEliteHdVisualV2Enabled,
  getEliteHdVisualV2RenderSize,
  getEliteRenderProfile
} from "./eliteClassroomRenderBudgetE4.js";
import { getEliteClassroomPalette } from "./eliteClassroomVisualPalette.js";
import {
  createEliteClassroomRuntimePreview,
  createEliteStudentRosterController,
  pickEliteStudent
} from "./eliteClassroomRuntimePreview.js";
import { createEliteClassroomVisualDetailsE5 } from "./eliteClassroomVisualDetailsE5.js";
import { createEliteClassroomHdVisualV2 } from "./eliteClassroomHdVisualV2.js";
import {
  ELITE_HD_AVATAR_VARIANT_COUNT,
  createEliteHdStudentAvatarGeometry
} from "./eliteHdStudentAvatarFidelityV2.js";

test("HD Visual V2 flag only activates when cwEliteRender=hd and cwHdVisualV2=1", () => {
  assert.equal(getEliteHdVisualV2Enabled(""), false);
  assert.equal(getEliteHdVisualV2Enabled("?cwEliteRender=hd"), false);
  assert.equal(getEliteHdVisualV2Enabled("?cwHdVisualV2=1"), false);
  assert.equal(getEliteHdVisualV2Enabled("?cwEliteRender=retro&cwHdVisualV2=1"), false);
  assert.equal(getEliteHdVisualV2Enabled("?cwEliteRender=hd&cwHdVisualV2=1"), true);

  assert.equal(getEliteRenderProfile("").id, "retro");
  assert.equal(getEliteRenderProfile("").visualV2, undefined);
  assert.equal(getEliteRenderProfile("?cwEliteRender=hd").visualV2, undefined);

  const v2 = getEliteRenderProfile("?cwEliteRender=hd&cwHdVisualV2=1");
  assert.equal(v2.id, "hd");
  assert.equal(v2.visualV2, true);
  assert.equal(v2.antialias, true);
  assert.equal(v2.imageRendering, "auto");
});

test("HD Visual V2 render size and adaptive resolution controller stay bounded", () => {
  assert.deepEqual(
    getEliteHdVisualV2RenderSize(1280, 720, { devicePixelRatio: 2, qualityScale: 1 }),
    { width: 1920, height: 1080 }
  );
  assert.deepEqual(
    getEliteHdVisualV2RenderSize(1920, 1080, { devicePixelRatio: 2, qualityScale: 1 }),
    { width: 1920, height: 1080 }
  );
  assert.deepEqual(
    getEliteHdVisualV2RenderSize(1280, 720, { devicePixelRatio: 1, qualityScale: 0.75 }),
    { width: 960, height: 540 }
  );

  const controller = createEliteAdaptiveResolutionController({
    sampleWindow: 4,
    targetFrameMs: 20,
    lowFrameMs: 12
  });
  assert.equal(controller.getScale(), 1);

  for (let i = 0; i < 4; i++) controller.recordFrame(0.03);
  assert.ok(controller.getScale() < 1);
  assert.ok(controller.getScale() >= 0.72);

  for (let i = 0; i < 16; i++) controller.recordFrame(0.008);
  assert.equal(controller.getScale(), 1);
});

test("HD Visual V2 upgrades lighting, PBR textures, trim, and restores cleanly on dispose", () => {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette("hd");
  const renderer = {
    toneMappingExposure: palette.lighting.exposure,
    capabilities: { maxTextureSize: 2048 },
    domElement: { dataset: {} }
  };

  const light = new THREE.Group();
  const hemi = new THREE.HemisphereLight(
    palette.lighting.sky,
    palette.lighting.ground,
    palette.lighting.hemisphereIntensity
  );
  const sun = new THREE.DirectionalLight(
    palette.lighting.sunColor,
    palette.lighting.sunIntensity
  );
  sun.position.set(-6, 10, 4);
  sun.shadow.mapSize.set(1024, 1024);
  light.add(hemi, sun);
  scene.add(light);
  scene.environmentIntensity = 0.85;

  const preview = createEliteClassroomRuntimePreview({ scene, palette });
  const details = createEliteClassroomVisualDetailsE5({ scene, palette });

  let resizeCount = 0;
  const hdV2 = createEliteClassroomHdVisualV2({
    renderer,
    scene,
    light,
    preview,
    details,
    onAdaptiveResize: () => {
      resizeCount += 1;
    }
  });

  try {
    const floor = scene.getObjectByName("elite-floor");
    const board = scene.getObjectByName("elite-blackboard");
    const desk = scene.getObjectByName("elite-desktops");
    const notice = scene.getObjectByName("elite-noticeboard--1");

    assert.ok(floor.material.map?.isDataTexture);
    assert.ok(floor.material.roughnessMap?.isDataTexture);
    assert.ok(floor.material.normalMap?.isDataTexture);
    assert.equal(floor.material.map.colorSpace, THREE.SRGBColorSpace);
    assert.equal(floor.material.roughnessMap.colorSpace, THREE.NoColorSpace);
    assert.equal(floor.material.map.magFilter, THREE.LinearFilter);

    assert.ok(board.material.map?.isDataTexture);
    assert.ok(board.material.roughnessMap?.isDataTexture);
    assert.ok(desk.material.map?.isDataTexture);
    assert.ok(notice.material.map?.isDataTexture);

    assert.ok(sun.intensity > hemi.intensity * 2);
    assert.deepEqual(sun.shadow.mapSize.toArray(), [2048, 2048]);
    assert.equal(sun.shadow.bias, -0.00025);

    const trim = scene.getObjectByName("elite-hdv2-architectural-trim");
    const aprons = scene.getObjectByName("elite-hdv2-desk-aprons");
    const frames = scene.getObjectByName("elite-hdv2-board-frames");
    assert.ok(trim?.isInstancedMesh && trim.count > 10);
    assert.equal(aprons?.count, 16);
    assert.ok(frames?.isInstancedMesh && frames.count === 13);

    for (const obj of [trim, aprons, frames]) {
      assert.equal(obj.userData.visualOnly, true);
      assert.equal(obj.userData.interactionExcluded, true);
    }

    const ray = new THREE.Raycaster(new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, -1));
    assert.equal(ray.intersectObjects([trim, aprons, frames], false).length, 0);
    assert.equal(typeof scene.onAfterRender, "function");
    assert.equal(resizeCount, 0);
  } finally {
    hdV2.dispose();
    hdV2.dispose();
  }

  assert.equal(scene.getObjectByName("elite-classroom-hd-visual-v2"), undefined);
  assert.equal(scene.getObjectByName("elite-floor").material.map, null);
  assert.equal(scene.getObjectByName("elite-blackboard").material.map, null);
  assert.equal(hemi.intensity, palette.lighting.hemisphereIntensity);
  assert.equal(sun.intensity, palette.lighting.sunIntensity);
  assert.deepEqual(sun.shadow.mapSize.toArray(), [1024, 1024]);
  assert.equal(scene.environmentIntensity, 0.85);
  assert.equal(renderer.toneMappingExposure, palette.lighting.exposure);

  details.dispose();
  preview.dispose();
  sun.shadow.dispose();
  scene.remove(light);
  assert.equal(scene.children.length, 0);
});

test("HD Visual V2 student avatars upgrade shading, preserve bounds, and stay pickable", () => {
  for (let i = 0; i < ELITE_HD_AVATAR_VARIANT_COUNT; i++) {
    const g = createEliteHdStudentAvatarGeometry(i, { visualV2: true });
    try {
      const pos = g.getAttribute("position");
      const col = g.getAttribute("color");
      const norm = g.getAttribute("normal");
      const uv = g.getAttribute("uv");

      assert.ok(pos && col && norm && uv);
      assert.equal(pos.count, col.count);
      assert.equal(pos.count, norm.count);
      assert.equal(g.userData.facialDetail.mode, "procedural-near-v2");

      const tris = g.index ? g.index.count / 3 : pos.count / 3;
      assert.ok(tris > 5000 && tris < 11000, `Unexpected triangle count: ${tris}`);

      assert.ok(g.boundingBox.min.x >= -0.24 && g.boundingBox.max.x <= 0.24);
      assert.ok(g.boundingBox.min.y >= 0.075 && g.boundingBox.max.y <= 1.15);
      assert.ok(g.boundingBox.min.z >= -0.206 && g.boundingBox.max.z <= 0.19);
    } finally {
      g.dispose();
    }
  }

  const scene = new THREE.Scene();
  const interactiveMeshes = [];
  const roster = createEliteStudentRosterController({
    scene,
    interactiveMeshes,
    palette: getEliteClassroomPalette("hd")
  });

  try {
    roster.syncStore({
      keys: () => ["stu-1", "stu-2"],
      requireStudent: (k) => ({ studentKey: k, safeLabel: k })
    });

    assert.equal(interactiveMeshes[0].material.flatShading, true);
    roster.setVisualV2(true);
    assert.equal(interactiveMeshes[0].material.flatShading, false);
    assert.equal(interactiveMeshes[0].material.roughness, 0.62);
    assert.equal(interactiveMeshes[0].geometry.userData.facialDetail.mode, "procedural-near-v2");

    const target = interactiveMeshes[0];
    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 100);
    camera.position.set(target.position.x, 1.0, target.position.z - 1.2);
    camera.lookAt(target.position.x, 0.9, target.position.z);

    assert.equal(
      pickEliteStudent({ scene, camera, interactiveMeshes }),
      "stu-1"
    );
  } finally {
    roster.dispose();
  }
});

test("HD V2 initialization rollback restores scene and disposes textures", () => {
  const scene = new THREE.Scene();
  const light = new THREE.Group();
  const hemi = new THREE.HemisphereLight(0xffffff, 0x111111, 1.2);
  const sun = new THREE.DirectionalLight(0xffffff, 1.8);
  sun.position.set(-3, 5, 1);
  light.add(hemi, sun);
  scene.add(light);
  scene.environmentIntensity = 0.81;

  const renderer = {
    toneMappingExposure: 0.88,
    capabilities: { maxTextureSize: 2048 },
    domElement: { dataset: {} }
  };

  const originalLookup = scene.getObjectByName;
  const originalDispose = THREE.Texture.prototype.dispose;
  const initialAfterRender = scene.onAfterRender;
  const initialPosition = sun.position.clone();
  const initialMapSize = sun.shadow.mapSize.clone();
  let disposedTextures = 0;

  try {
    scene.getObjectByName = function (name) {
      if (name === "elite-floor") throw new Error("injected V2 failure");
      return originalLookup.call(this, name);
    };
    THREE.Texture.prototype.dispose = function (...args) {
      disposedTextures++;
      return originalDispose.apply(this, args);
    };
    assert.throws(
      () => createEliteClassroomHdVisualV2({ renderer, scene, light }),
      /injected V2 failure/
    );
  } finally {
    scene.getObjectByName = originalLookup;
    THREE.Texture.prototype.dispose = originalDispose;
  }

  assert.equal(disposedTextures, 11);
  assert.equal(hemi.intensity, 1.2);
  assert.equal(sun.intensity, 1.8);
  assert.ok(sun.position.equals(initialPosition));
  assert.ok(sun.shadow.mapSize.equals(initialMapSize));
  assert.equal(scene.environmentIntensity, 0.81);
  assert.equal(renderer.toneMappingExposure, 0.88);
  assert.equal(scene.onAfterRender, initialAfterRender);
  assert.equal(scene.getObjectByName("elite-classroom-hd-visual-v2"), undefined);
  sun.shadow.dispose();
});

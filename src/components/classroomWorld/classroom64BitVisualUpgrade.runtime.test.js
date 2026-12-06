import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const world = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

function once(seam) {
  assert.equal(world.split(seam).length - 1, 1, seam);
}

function ordered(...seams) {
  let previous = -1;

  for (const seam of seams) {
    const index = world.indexOf(seam, previous + 1);
    assert.ok(index > previous, seam);
    previous = index;
  }
}

import * as THREE from "three";

import {
  getEliteRenderProfile,
  getEliteRetroRenderSize,
  getElitePreviewRenderSize
} from "./eliteClassroomRenderBudgetE4.js";

import {
  createEliteClassroomRuntimePreview
} from "./eliteClassroomRuntimePreview.js";

import {
  createEliteClassroomVisualDetailsE5
} from "./eliteClassroomVisualDetailsE5.js";

import {
  createEliteClassroomSkyEnvironmentV1
} from "./eliteClassroomSkyEnvironmentV1.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

function fixture(t) {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette("retro");

  const preview = createEliteClassroomRuntimePreview({
    scene, palette
  });

  t.after(() => preview.dispose());

  const details = createEliteClassroomVisualDetailsE5({
    scene, palette
  });

  t.after(() => details.dispose());

  return { scene, palette, preview, details };
}

test("Elite visual runtime contract", async t => {
  await t.test("uses a single bounded render profile", () => {
    assert.equal(getEliteRenderProfile("").id, "retro");

    assert.deepEqual(
      getEliteRetroRenderSize(1920, 1080),
      { width: 640, height: 360 }
    );

    assert.deepEqual(
      getElitePreviewRenderSize(1920, 1080),
      { width: 1280, height: 720 }
    );

    once("new THREE.WebGLRenderer(");
    once("renderer.render(scene, camera);");

    ordered(
      "renderer.setPixelRatio(1)",
      "preview = createEliteClassroomRuntimePreview(",
      "const resize = () => {",
      "const tick = () => {"
    );
  });

  await t.test("releases scene owners before renderer disposal", () => {
    ordered(
      "cancelAnimationFrame(frame);",
      "studentRoster?.dispose();",
      "preview?.dispose();",
      "details?.dispose();",
      "sky?.dispose();",
      "renderer?.dispose();"
    );
  });

  await t.test("uses sRGB sky environment and actual surface maps", st => {
    const s = fixture(st);

    const sky = createEliteClassroomSkyEnvironmentV1({
      scene: s.scene,
      mode: "retro"
    });

    st.after(() => sky.dispose());

    assert.equal(
      sky.texture.colorSpace,
      THREE.SRGBColorSpace
    );

    assert.equal(
      sky.texture.minFilter,
      THREE.LinearFilter
    );

    assert.equal(s.scene.environment, sky.texture);

    for (const name of ["elite-floor", "elite-blackboard"]) {
      const mesh = s.scene.getObjectByName(name);

      assert.ok(mesh?.isMesh, name);
      assert.equal(mesh.material.map?.isTexture, true);
    }

    assert.match(
      world,
      /renderer\.outputColorSpace = THREE\.SRGBColorSpace/
    );
  });

  await t.test("physical glass is confined to the three window accents", st => {
    const s = fixture(st);

    const physical = [];

    s.details.root.traverse(object => {
      if (object.isMesh && object.material.isMeshPhysicalMaterial) {
        physical.push(object);
      }
    });

    assert.deepEqual(
      physical.map(mesh => mesh.name).sort(),
      ["elite-glass-0", "elite-glass-1", "elite-glass-2"]
    );

    assert.equal(
      new Set(physical.map(mesh => mesh.material)).size,
      1
    );

    for (const mesh of physical) {
      assert.equal(mesh.material.transparent, true);
      assert.equal(mesh.material.opacity, 0.13);
      assert.equal(mesh.material.depthWrite, false);
    }
  });

  await t.test("preserves textured floor and canonical shadow settings", st => {
    const s = fixture(st);

    const floor = s.scene.getObjectByName("elite-floor");

    assert.equal(floor.receiveShadow, true);
    assert.equal(floor.castShadow, false);
    assert.equal(floor.material.map.isTexture, true);

    once("renderer.shadowMap.type = THREE.PCFShadowMap;");
    once("sun.shadow.mapSize.set(1024, 1024);");

    assert.doesNotMatch(
      world,
      /new THREE\.WebGLRenderTarget\(/
    );
  });

  await t.test("locomotion authority is independent of rendering quality", () => {
    once("stepPlayerLocomotion({");
    once("resolvePlayerCollision({");
    once("resolveVelocityAfterCollision({");

    assert.doesNotMatch(world, /stepPlayerMovement\(\{/);
  });
});

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as THREE from "three";

import {
  getEliteRenderProfile,
  getEliteRetroRenderSize,
  getElitePreviewRenderSize
} from "./eliteClassroomRenderBudgetE4.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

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
  createEliteClassroomOceanSurfaceV1
} from "./eliteClassroomOceanSurfaceV1.js";

function source(name) {
  return readFileSync(
    new URL("./" + name, import.meta.url),
    "utf8"
  ).replace(/\r\n/g, "\n");
}

const world = source("EliteClassroomPreviewWorld.jsx");

function once(token) {
  assert.equal(world.split(token).length - 1, 1, token);
}

function ordered(...tokens) {
  let index = -1;

  for (const token of tokens) {
    const next = world.indexOf(token, index + 1);
    assert.ok(next > index, token);
    index = next;
  }
}

function region(startToken, endToken, includeEnd = false) {
  const start = world.indexOf(startToken);
  const end = world.indexOf(endToken, start + startToken.length);

  assert.ok(start >= 0 && end > start, startToken);

  return world.slice(
    start,
    includeEnd ? end + endToken.length : end
  );
}

function lightRig(t, mode = "retro", scene = new THREE.Scene()) {
  const palette = getEliteClassroomPalette(mode);

  const code = region(
    "light = new THREE.Group();",
    "scene.add(light);",
    true
  );

  const light = runInNewContext(
    "let light;\n" + code + "\nlight;",
    { THREE, palette, scene },
    { timeout: 1000 }
  );

  const hemi = light.children.find(x => x.isHemisphereLight);
  const sun = light.children.find(x => x.isDirectionalLight);

  assert.ok(hemi && sun);

  t.after(() => {
    if (light.parent) {
      sun.shadow.dispose();
      light.removeFromParent();
    }
  });

  return { scene, palette, light, hemi, sun };
}

function disposeActualLight(s) {
  const code = world.match(
    /if \(light\) \{\s*light\.traverse\(\(object\) => \{[\s\S]*?scene\.remove\(light\);\s*\}/
  );

  assert.ok(code, "Actual light teardown required");

  runInNewContext(
    code[0],
    { light: s.light, scene: s.scene },
    { timeout: 1000 }
  );
}

function rendererSettings(mode = "retro") {
  const palette = getEliteClassroomPalette(mode);
  const renderer = {
    shadowMap: {},
    setPixelRatio(value) {
      this.pixelRatio = value;
    }
  };

  const code = region(
    "renderer.setPixelRatio(1);",
    "Object.assign(renderer.domElement.style"
  );

  runInNewContext(
    code,
    { renderer, THREE, palette },
    { timeout: 1000 }
  );

  return renderer;
}

function roomFixture(t, mode = "retro") {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette(mode);

  let room, details;

  t.after(() => {
    details?.dispose();
    room?.dispose();
  });

  room = createEliteClassroomRuntimePreview({ scene, palette });
  details = createEliteClassroomVisualDetailsE5({ scene, palette });

  return { scene, palette, room, details };
}

function skyFixture(t, mode = "retro", scene = new THREE.Scene()) {
  const sky = createEliteClassroomSkyEnvironmentV1({
    scene, mode
  });

  t.after(() => sky.dispose());

  return { scene, sky };
}

function mesh(s, name) {
  const result = s.scene.getObjectByName(name);
  assert.ok(result?.isMesh, name);
  return result;
}

const visualOwners = [
  "eliteClassroomRuntimePreview.js",
  "eliteClassroomWallShell.js",
  "eliteClassroomFurnitureV1.js",
  "eliteClassroomVisualDetailsE5.js",
  "eliteClassroomInteriorFidelity.js",
  "eliteClassroomOceanSurfaceV1.js",
  "eliteClassroomExteriorLife.js"
];

function noRendererWrites() {
  for (const name of visualOwners) {
    assert.doesNotMatch(
      source(name),
      /renderer\.(?:shadowMap|toneMapping|outputColorSpace)/
    );
  }
}

function noAdditionalLightRig() {
  for (const name of visualOwners) {
    assert.doesNotMatch(
      source(name),
      /new THREE\.(?:Hemisphere|Directional|Point|Spot|Ambient)Light\(/
    );
  }
}

function checkProfiles() {
  const retro = getEliteRenderProfile("");
  const hd = getEliteRenderProfile("?cwEliteRender=hd");

  assert.equal(retro.id, "retro");
  assert.equal(retro.antialias, false);
  assert.equal(retro.imageRendering, "pixelated");

  assert.equal(hd.id, "hd");
  assert.equal(hd.antialias, true);
  assert.equal(hd.imageRendering, "auto");

  assert.deepEqual(
    getEliteRetroRenderSize(1920, 1080),
    { width: 640, height: 360 }
  );

  assert.deepEqual(
    getElitePreviewRenderSize(1920, 1080),
    { width: 1280, height: 720 }
  );
}

function checkLocomotion() {
  ordered(
    "createThreeCameraMovementInput(keys)",
    "stepPlayerLocomotion({",
    "resolvePlayerCollision({",
    "resolveVelocityAfterCollision({"
  );

  assert.doesNotMatch(world, /stepPlayerMovement\(\{/);
}

test("Canonical furniture owns actual wood and metal material response", t => {
  const s = roomFixture(t);

  const top = mesh(s, "elite-desktops").material;
  const metal = mesh(s, "elite-desk-legs").material;

  assert.equal(top.roughness, 0.82);
  assert.equal(metal.roughness, 0.67);
  assert.equal(metal.metalness, 0.15);

  assert.ok(top.map?.isTexture);
});

test("Presentation policy does not acquire material mutation authority", () => {
  checkProfiles();

  const budget = source("eliteClassroomRenderBudgetE4.js");

  assert.doesNotMatch(
    budget,
    /material\.|MeshStandardMaterial|MeshPhysicalMaterial/
  );
});

test("Palette assigns semantic colors without changing material response", t => {
  for (const mode of ["retro", "hd"]) {
    const s = roomFixture(t, mode);

    for (const [name, role] of [
      ["elite-floor", "floor"],
      ["elite-blackboard", "board"],
      ["elite-desktops", "deskTop"],
      ["elite-desk-legs", "furnitureMetal"]
    ]) {
      assert.equal(
        mesh(s, name).material.color.getHex(),
        s.palette.colors[role]
      );
    }

    assert.equal(mesh(s, "elite-desktops").material.roughness, 0.82);
  }
});

test("Material behavior remains independent of Retro and HD selection", t => {
  const retro = roomFixture(t, "retro");
  const hd = roomFixture(t, "hd");

  for (const name of [
    "elite-floor", "elite-blackboard",
    "elite-desktops", "elite-desk-legs",
    "elite-glass-0"
  ]) {
    const a = mesh(retro, name).material;
    const b = mesh(hd, name).material;

    for (const key of [
      "type", "roughness", "metalness",
      "opacity", "transparent", "depthWrite"
    ]) {
      assert.equal(a[key], b[key], name + ":" + key);
    }
  }
});

test("Material owners preserve texture ownership and renderer isolation", t => {
  const s = roomFixture(t);

  for (const name of [
    "elite-floor", "elite-blackboard", "elite-desktops"
  ]) {
    assert.ok(mesh(s, name).material.map?.isTexture);
  }

  const glass = mesh(s, "elite-glass-0").material;

  assert.equal(glass.isMeshPhysicalMaterial, true);
  assert.equal(glass.opacity, 0.13);
  assert.equal(glass.depthWrite, false);

  noRendererWrites();
});

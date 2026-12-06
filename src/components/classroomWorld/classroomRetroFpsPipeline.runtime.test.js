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

test("Elite Retro FPS runtime ownership", async t => {
  await t.test("Render profile precedes room and roster construction", () => {
    ordered(
      "const renderProfile = getEliteRenderProfile(",
      "renderer = new THREE.WebGLRenderer(",
      "preview = createEliteClassroomRuntimePreview(",
      "studentRoster = createEliteStudentRosterController({"
    );
  });

  await t.test("Student HUD remains tied to the current inspection target", () => {
    assert.match(
      world,
      /intelligenceStore\.requireStudent\(selectedStudentKey\)/
    );

    assert.match(
      world,
      /if \(record\?\.studentKey === selectedStudentKey\)/
    );

    assert.match(
      world,
      /\{selectedStudent && \(\s*<aside/
    );
  });

  await t.test("Frame cancellation precedes disposal of scene owners", () => {
    ordered(
      "cancelAnimationFrame(frame);",
      "studentRoster?.dispose();",
      "preview?.dispose();",
      "renderer?.dispose();"
    );
  });

  await t.test("Actual resize respects profile and physical camera aspect", () => {
    const actual = world.match(
      /const resize = \(\) => \{[\s\S]*?\n      \};/
    );

    assert.ok(actual);

    for (const [mode, width, height, expected] of [
      ["retro", 1920, 1080, [640, 360, false]],
      ["hd", 1920, 1080, [1280, 720, false]],
      ["retro", 800, 600, [480, 360, false]],
      ["retro", 320, 180, [320, 180, false]]
    ]) {
      const calls = [];
      let projectionUpdates = 0;

      const camera = {
        aspect: 1,
        updateProjectionMatrix() {
          projectionUpdates++;
        }
      };

      runInNewContext(
        actual[0] + "\nresize();",
        {
          host: {
            clientWidth: width,
            clientHeight: height
          },
          renderer: {
            setSize(...args) { calls.push(args); }
          },
          camera,
          renderProfile: getEliteRenderProfile(
            "?cwEliteRender=" + mode
          ),
          getElitePreviewRenderSize,
          getEliteRetroRenderSize
        },
        { timeout: 1000 }
      );

      assert.deepEqual(calls, [expected]);
      assert.equal(camera.aspect, width / height);
      assert.equal(projectionUpdates, 1);
    }
  });

  await t.test("Movement remains independent of presentation quality", () => {
    checkLocomotion();
    checkProfiles();
  });
});

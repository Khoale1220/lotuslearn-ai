import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  createEliteClassroomRuntimePreview
} from "./eliteClassroomRuntimePreview.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

function source(name) {
  return readFileSync(
    new URL("./" + name, import.meta.url),
    "utf8"
  ).replace(/\r\n/g, "\n");
}

const world = source("EliteClassroomPreviewWorld.jsx");

test("Elite visual ownership is constructed before the active render loop", () => {
  const room = world.indexOf(
    "preview = createEliteClassroomRuntimePreview("
  );

  const fidelity = world.indexOf(
    "interiorFidelity = createEliteClassroomInteriorFidelity("
  );

  const tick = world.indexOf("const tick = () => {");

  assert.ok(room >= 0);
  assert.ok(fidelity > room);
  assert.ok(tick > fidelity);

  assert.doesNotMatch(
    world,
    /interiorFidelity\?*\.(?:tick|update)\(/
  );
});

test("Elite restores borrowed visibility and portal layer ownership", t => {
  const scene = new THREE.Scene();

  const visible = new THREE.Group();
  const hidden = new THREE.Group();
  const portal = new THREE.Group();
  const camera = new THREE.PerspectiveCamera();

  hidden.visible = false;
  portal.name = "cw06-v16-ocean-door-portal";
  portal.layers.set(3);

  const originalMask = portal.layers.mask;

  scene.add(visible, hidden, portal, camera);

  const runtime = createEliteClassroomRuntimePreview({
    scene,
    palette: getEliteClassroomPalette("retro")
  });

  t.after(() => runtime.dispose());

  assert.equal(visible.visible, false);
  assert.equal(hidden.visible, false);
  assert.equal(camera.visible, true);
  assert.notEqual(portal.layers.mask, originalMask);

  runtime.dispose();
  runtime.dispose();

  assert.equal(visible.visible, true);
  assert.equal(hidden.visible, false);
  assert.equal(portal.visible, true);
  assert.equal(portal.layers.mask, originalMask);

  assert.deepEqual(
    scene.children,
    [visible, hidden, portal, camera]
  );
});

test("Visual construction does not acquire gameplay or network authority", () => {
  const runtime = source("eliteClassroomRuntimePreview.js");

  const start = runtime.indexOf(
    "function createEliteClassroomRuntimePreview("
  );

  const end = runtime.indexOf(
    "function createEliteStudentAvatarGeometry("
  );

  assert.ok(start >= 0 && end > start);

  const construction = runtime.slice(start, end);

  const details = source("eliteClassroomInteriorFidelity.js");

  for (const text of [construction, details]) {
    assert.doesNotMatch(
      text,
      /emitTeacherInterventionCommand|onTeacherIntervention|stepPlayerLocomotion|resolvePlayerCollision|new THREE\.Raycaster|requestAnimationFrame|fetch\(/
    );
  }
});

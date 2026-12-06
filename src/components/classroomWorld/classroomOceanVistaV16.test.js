import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  createEliteClassroomRuntimePreview
} from "./eliteClassroomRuntimePreview.js";

import {
  createEliteClassroomVisualDetailsE5
} from "./eliteClassroomVisualDetailsE5.js";

import {
  createEliteClassroomInteriorFidelity
} from "./eliteClassroomInteriorFidelity.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

function fixture(t) {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette("retro");

  const cleanup = [];

  t.after(() => {
    for (const dispose of cleanup.reverse()) {
      dispose();
    }
  });

  const runtime = createEliteClassroomRuntimePreview({
    scene, palette
  });

  cleanup.push(() => runtime.dispose());

  const details = createEliteClassroomVisualDetailsE5({
    scene, palette
  });

  cleanup.push(() => details.dispose());

  const fidelity = createEliteClassroomInteriorFidelity({
    scene, palette
  });

  cleanup.push(() => fidelity.dispose());

  const camera = new THREE.PerspectiveCamera(
    60, 16 / 9, 0.1, 250
  );

  return {
    scene, palette, runtime, details,
    fidelity, camera, cleanup
  };
}

import {
  createEliteClassroomDoorInteraction
} from "./eliteClassroomDoorInteraction.js";

import {
  createEliteClassroomSkyEnvironmentV1
} from "./eliteClassroomSkyEnvironmentV1.js";

import {
  createEliteClassroomOceanSurfaceV1
} from "./eliteClassroomOceanSurfaceV1.js";

function makeDoor(t) {
  const s = fixture(t);

  const door = createEliteClassroomDoorInteraction({
    scene: s.scene,
    palette: s.palette
  });

  s.cleanup.push(() => door.dispose());

  s.camera.position.set(3.02, 1.65, 2.7);
  s.camera.lookAt(4.5, 1.65, 2.7);

  return { ...s, door };
}

test("Door and three animated shades retain independent state", t => {
  const s = makeDoor(t);

  assert.equal(s.door.getSnapshot().state, "closed");

  assert.deepEqual(
    s.details.getSnapshot().shadesOpen,
    [1, 1, 1]
  );

  s.details.requestShadeToggle(0);

  assert.equal(
    s.door.toggleFromCamera(s.camera),
    "opening"
  );

  for (let i = 0; i < 20; i++) {
    s.door.update(0.05);
    s.details.updateShades(0.05);
  }

  assert.equal(s.door.getSnapshot().state, "open");

  assert.deepEqual(
    s.details.getSnapshot().shadesOpen,
    [0, 1, 1]
  );

  s.details.requestShadeToggle(1, {
    reducedMotion: true
  });

  assert.equal(
    s.door.toggleFromCamera(s.camera),
    "closing"
  );

  for (let i = 0; i < 20; i++) {
    s.door.update(0.05);
    s.details.updateShades(0.05);
  }

  assert.equal(s.door.getSnapshot().state, "closed");

  assert.deepEqual(
    s.details.getSnapshot().shadesOpen,
    [0, 0, 1]
  );
});

test("Missing canonical door fails without creating replacement geometry", () => {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette("retro");

  assert.throws(
    () => createEliteClassroomDoorInteraction({
      scene, palette
    }),
    /Existing Elite door authority required/
  );

  assert.equal(scene.children.length, 0);
});

test("Open corridor retains physical occlusion with ocean and sky installed", t => {
  const s = makeDoor(t);

  const sky = createEliteClassroomSkyEnvironmentV1({
    scene: s.scene,
    mode: "retro"
  });

  s.cleanup.push(() => sky.dispose());

  const ocean = createEliteClassroomOceanSurfaceV1({
    scene: s.scene,
    mode: "retro"
  });

  s.cleanup.push(() => ocean.dispose());

  assert.equal(
    s.door.toggleFromCamera(s.camera),
    "opening"
  );

  for (let i = 0; i < 12; i++) {
    s.door.update(0.05);
  }

  assert.equal(s.door.getSnapshot().state, "open");

  s.scene.updateMatrixWorld(true);

  const objects = [];

  s.scene.traverseVisible(object => {
    if (
      object.isMesh &&
      !object.material.transparent &&
      object.material.visible !== false
    ) {
      objects.push(object);
    }
  });

  for (const z of [2.45, 2.7, 2.95]) {
    for (const y of [0.4, 1.0, 1.65, 2.0]) {
      const ray = new THREE.Raycaster(
        new THREE.Vector3(3.02, y, z),
        new THREE.Vector3(1, 0, 0),
        0.001,
        250
      );

      const hit = ray.intersectObjects(
        objects, false
      )[0];

      assert.ok(hit);

      assert.equal(
        hit.object.name,
        "elite-corridor-back-wall"
      );

      assert.notEqual(hit.object, ocean.mesh);
    }
  }

  assert.equal(s.scene.background, sky.texture);
});

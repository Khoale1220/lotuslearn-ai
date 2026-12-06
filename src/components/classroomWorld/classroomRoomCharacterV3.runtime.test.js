import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

function readSource(name) {
  return readFileSync(
    new URL("./" + name, import.meta.url),
    "utf8"
  ).replace(/\r\n/g, "\n");
}

const world = readSource("EliteClassroomPreviewWorld.jsx");

function once(token, source = world) {
  assert.equal(source.split(token).length - 1, 1, token);
}

function ordered(...tokens) {
  let previous = -1;

  for (const token of tokens) {
    const next = world.indexOf(token, previous + 1);
    assert.ok(next > previous, token);
    previous = next;
  }
}

function count(source, pattern) {
  return [...source.matchAll(pattern)].length;
}

function extract(start, end) {
  const a = world.indexOf(start);
  const b = world.indexOf(end, a + start.length);

  assert.ok(a >= 0 && b > a, start);
  return world.slice(a, b);
}

function locomotion() {
  ordered(
    "createThreeCameraMovementInput(keys)",
    "stepPlayerLocomotion({",
    "resolvePlayerCollision({",
    "resolveVelocityAfterCollision({"
  );

  assert.doesNotMatch(world, /stepPlayerMovement\(\{/);
}

import * as THREE from "three";

import {
  createEliteClassroomRuntimePreview,
  createEliteStudentRosterController,
  pickEliteStudent
} from "./eliteClassroomRuntimePreview.js";

import {
  createEliteClassroomVisualDetailsE5
} from "./eliteClassroomVisualDetailsE5.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

import {
  getEliteRenderProfile,
  getEliteRetroRenderSize,
  getElitePreviewRenderSize
} from "./eliteClassroomRenderBudgetE4.js";

function store(keys) {
  return {
    keys: () => keys.slice(),
    requireStudent: studentKey => ({
      studentKey,
      displayLabel: "QA Student",
      rawScore: 99
    })
  };
}

function fixture(t, mode = "retro") {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette(mode);
  const interactiveMeshes = [];

  let room;
  let details;
  let roster;

  t.after(() => {
    roster?.dispose();
    details?.dispose();
    room?.dispose();
  });

  room = createEliteClassroomRuntimePreview({
    scene, palette
  });

  details = createEliteClassroomVisualDetailsE5({
    scene, palette
  });

  roster = createEliteStudentRosterController({
    scene, palette, interactiveMeshes
  });

  return {
    scene, palette, room, details,
    roster, interactiveMeshes
  };
}

function shadeFixture(t) {
  const scene = new THREE.Scene();

  const details = createEliteClassroomVisualDetailsE5({
    scene,
    palette: getEliteClassroomPalette("retro")
  });

  t.after(() => details.dispose());

  return { scene, details };
}

function profiles() {
  assert.equal(getEliteRenderProfile("").id, "retro");

  assert.equal(
    getEliteRenderProfile("").imageRendering,
    "pixelated"
  );

  assert.equal(
    getEliteRenderProfile("").antialias,
    false
  );

  assert.deepEqual(
    getEliteRetroRenderSize(1920, 1080),
    { width: 640, height: 360 }
  );

  assert.deepEqual(
    getElitePreviewRenderSize(1920, 1080),
    { width: 1280, height: 720 }
  );

  assert.equal(
    getEliteRenderProfile("?cwEliteRender=hd").id,
    "hd"
  );
}

test("Elite room and character runtime ownership", async t => {
  await t.test("Room and visual owners precede roster and rendering", () => {
        ordered(
          "const palette = getEliteClassroomPalette(renderProfile.id);",
          "preview = createEliteClassroomRuntimePreview(",
          "details = createEliteClassroomVisualDetailsE5(",
          "interiorFidelity = createEliteClassroomInteriorFidelity(",
          "studentRoster = createEliteStudentRosterController({",
          "const tick = () => {"
        );
      });

  await t.test("Student hydration preserves canonical room resources", t => {
        const s = fixture(t);

        const roomRoot = s.room.root;

        const desk = s.scene.getObjectByName("elite-desktops");
        const geometry = desk.geometry;

        const keys = Array.from(
          { length: 30 }, (_, i) => "qa-" + i
        );

        assert.equal(
          s.roster.syncStore(store(keys)).visibleCount, 30
        );

        assert.equal(s.room.getSnapshot().deskCount, 15);
        assert.equal(s.room.getSnapshot().chairCount, 30);

        assert.equal(s.room.root, roomRoot);
        assert.equal(desk.geometry, geometry);

        assert.equal(
          new Set(s.interactiveMeshes.map(
            mesh => mesh.position.toArray().join(",")
          )).size,
          30
        );

        assert.equal(
          s.roster.syncStore(null).state, "empty"
        );

        assert.equal(s.interactiveMeshes.length, 0);
        assert.equal(roomRoot.parent, s.scene);
      });

  await t.test("Roster resources dispose before room foundation", () => {
        ordered(
          "cancelAnimationFrame(frame);",
          "studentRoster?.dispose();",
          "wallClock?.dispose();",
          "headphoneInteraction?.dispose();",
          "doorInteraction?.dispose();",
          "preview?.dispose();",
          "renderer?.dispose();"
        );
      });

  await t.test("Camera-relative locomotion remains authoritative", () => locomotion());
});

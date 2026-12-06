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

function frameEvents(inspecting = false) {
  const events = [];

  const source = extract(
    "const tick = () => {",
    "\n      };"
  ) + "\n};";

  const sandbox = {
    frame: 0,

    frameTimer: {
      update() { events.push("timer-update"); },
      getDelta() {
        events.push("timer-read");
        return 0.2;
      }
    },

    requestAnimationFrame() {
      events.push("raf");
      return 1;
    },

    controls: { isLocked: inspecting },

    selectedKeyRef: {
      current: inspecting ? "qa" : null
    },

    velocity: { x: 1, z: 1 },

    cameraRelativeVelocity: {
      reset() { events.push("reset"); }
    },

    ocean: {
      update(dt) { events.push(["ocean", dt]); }
    },

    exteriorLife: {
      update(dt) { events.push(["life", dt]); }
    },

    doorInteraction: {
      update(dt) {
        events.push(["door", dt]);
        return "open";
      }
    },

    setDoorStatus(value) {
      events.push(["door-status", value]);
    },

    details: {
      updateShades(dt) {
        events.push(["shade", dt]);
      }
    },

    syncShadePhase() { events.push("shade-phase"); },

    wallClock: {
      update() { events.push("clock"); }
    },

    renderer: {
      render() { events.push("render"); }
    },

    runtimeDiagnostics: {
      observeFrame() { events.push("observe"); }
    },

    scene: {},
    camera: {}
  };

  runInNewContext(
    source + "\ntick();",
    sandbox,
    { timeout: 1000 }
  );

  assert.equal(sandbox.velocity.x, 0);
  assert.equal(sandbox.velocity.z, 0);

  return events;
}

function expectedFrame() {
  return [
    "raf", "timer-update", "timer-read", "reset",
    ["ocean", 0.05],
    ["life", 0.05],
    ["door", 0.05],
    ["door-status", "open"],
    ["shade", 0.05],
    "shade-phase", "clock", "render", "observe"
  ];
}

function keyHarness({
  door = null,
  headphones = null,
  student = null,
  locked = true,
  reducedMotion = false
} = {}) {
  const calls = [];
  const keys = new Set(["KeyW"]);

  const selectedKeyRef = { current: null };
  const controls = {
    isLocked: locked,

    unlock() {
      this.isLocked = false;
      calls.push("unlock");
    }
  };

  const source = extract(
    "const onKeyDown = (e) => {",
    "\n    };"
  ) + "\n};";

  const sandbox = {
    controls,
    keys,
    selectedKeyRef,
    scene: {},
    camera: {},
    interactiveMeshes: [],
    velocity: { x: 1, z: 1 },

    doorInteraction: {
      toggleFromCamera() {
        calls.push("door");
        return door;
      }
    },

    headphoneInteraction: {
      toggleFromCamera() {
        calls.push("headphones");
        return headphones;
      }
    },

    pickEliteStudent() {
      calls.push("pick");
      return student;
    },

    intelligenceStoreRef: {
      current: { has: key => key === student }
    },

    setDoorStatus() {},
    setHeadphoneStatus() {},
    setFeedbackTarget() {},
    setInterventionError() {},

    setSelectedStudentKey(key) {
      calls.push(key === null ? "dismiss" : "select:" + key);
    },

    cameraRelativeVelocity: {
      reset() { calls.push("velocity-reset"); }
    },

    details: {
      requestShadeToggle(index, options) {
        calls.push(
          "shade:" + index + ":" + options.reducedMotion
        );
      }
    },

    runtimeDiagnostics: {
      recordTransition(event) {
        calls.push("trace:" + event);
      }
    },

    window: {
      matchMedia: () => ({ matches: reducedMotion })
    }
  };

  const handler = runInNewContext(
    source + "\nonKeyDown;",
    sandbox,
    { timeout: 1000 }
  );

  function press(code, repeat = false) {
    let prevented = false;

    handler({
      code, repeat,
      preventDefault() { prevented = true; }
    });

    return prevented;
  }

  return {
    calls, keys, controls, selectedKeyRef, press
  };
}

test("Elite final polish runtime ownership", async t => {
  await t.test("Render profile and exterior owners precede diagnostics", () => {
        ordered(
          "const renderProfile = getEliteRenderProfile(",
          "preview = createEliteClassroomRuntimePreview(",
          "exteriorLife = createEliteClassroomExteriorLife(",
          "studentRoster = createEliteStudentRosterController({",
          "runtimeDiagnostics = createEliteClassroomRuntimeDiagnostics({"
        );

        profiles();
      });

  await t.test("Visual updates continue outside movement and inspection gating", () => {
        assert.deepEqual(frameEvents(false), expectedFrame());
        assert.deepEqual(frameEvents(true), expectedFrame());
      });

  await t.test("Center-screen picking respects occlusion and target membership", t => {
        const scene = new THREE.Scene();

        const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 250);

        camera.lookAt(0, 0, -1);

        const geometry = new THREE.BoxGeometry(0.5, 0.5, 0.5);
        const material = new THREE.MeshStandardMaterial();

        const student = new THREE.Mesh(geometry, material);
        const obstruction = new THREE.Mesh(geometry, material);

        student.position.z = -1.5;
        student.userData.studentKey = "qa";

        scene.add(student);

        t.after(() => {
          scene.remove(student, obstruction);
          geometry.dispose();
          material.dispose();
        });

        const pick = () => pickEliteStudent({
          scene, camera, interactiveMeshes: [student]
        });

        assert.equal(pick(), "qa");

        obstruction.position.z = -0.75;
        scene.add(obstruction);

        assert.equal(pick(), null);

        obstruction.visible = false;

        assert.equal(pick(), "qa");

        student.position.z = -10;

        assert.equal(pick(), null);
      });

  await t.test("Diagnostics and visual owners release in safe order", () => {
        ordered(
          "cancelAnimationFrame(frame);",
          "runtimeDiagnostics?.dispose();",
          "controls?.dispose();",
          "studentRoster?.dispose();",
          "exteriorLife?.dispose();",
          "ocean?.dispose();",
          "renderer?.dispose();"
        );
      });

  await t.test("Locomotion remains authoritative", () => locomotion());
});

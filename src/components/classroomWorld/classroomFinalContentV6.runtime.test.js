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

test("Elite environmental content runtime contract", async t => {
  await t.test("Visual details are constructed once", () => {
        once("details = createEliteClassroomVisualDetailsE5(");
      });

  await t.test("Shades update inside the existing animation loop", () => {
        once("details?.updateShades(dt);");
        assert.deepEqual(frameEvents(), expectedFrame());
      });

  await t.test("Details dispose once during teardown", () => {
        once("details?.dispose();");
        ordered("cancelAnimationFrame(frame);", "details?.dispose();");
      });

  await t.test("One keyboard handler owns environmental input", () => {
        once('window.addEventListener("keydown", onKeyDown);');
        once('window.removeEventListener("keydown", onKeyDown);');

        const h = keyHarness();
        h.press("Digit1");

        assert.ok(h.calls.includes("shade:0:false"));
        assert.ok(!h.calls.includes("pick"));
      });

  await t.test("Three window accents use canonical scene geometry", t => {
        const s = shadeFixture(t);

        assert.equal(s.details.getSnapshot().glassCount, 3);
        assert.equal(s.details.getSnapshot().shadeCount, 3);

        for (let i = 0; i < 3; i++) {
          assert.ok(s.scene.getObjectByName("elite-glass-" + i));
          assert.ok(s.scene.getObjectByName("elite-shade-" + i));
        }
      });

  await t.test("Shade states expose distinct indexed snapshots", t => {
        const s = shadeFixture(t);

        s.details.requestShadeToggle(1);

        const states = s.details.getShadeAnimationSnapshot();

        assert.deepEqual(states.map(x => x.index), [0, 1, 2]);

        assert.deepEqual(
          states.map(x => x.phase),
          ["open", "closing", "open"]
        );

        assert.equal(states[1].target, 0);
      });

  await t.test("Digit keys require lock and ignore repeat activation", () => {
        const h = keyHarness({ reducedMotion: true });

        assert.equal(h.press("Digit3"), true);
        assert.equal(h.press("Digit3", true), true);

        assert.equal(
          h.calls.filter(x => x === "shade:2:true").length,
          1
        );

        const unlocked = keyHarness({ locked: false });

        unlocked.press("Digit1");

        assert.equal(unlocked.calls.length, 0);
      });

  await t.test("Shade travel uses clamped delta and settles after 0.75 seconds", t => {
        const s = shadeFixture(t);

        s.details.requestShadeToggle(0);
        s.details.updateShades(0.8);

        const initial = s.details.getShadeAnimationSnapshot()[0];

        assert.ok(initial.current > 0 && initial.current < 1);
        assert.equal(initial.phase, "closing");

        for (let i = 0; i < 14; i++) {
          s.details.updateShades(0.05);
        }

        assert.deepEqual(
          s.details.getSnapshot().shadesOpen,
          [0, 1, 1]
        );

        assert.equal(
          s.details.getShadeAnimationSnapshot()[0].phase,
          "closed"
        );
      });

  await t.test("Retro output uses the bounded pixelated render profile", () => {
        profiles();
        once("renderer.setPixelRatio(1);");
        assert.match(world, /imageRendering: renderProfile\.imageRendering/);
      });

  await t.test("Shade geometry and material dispose exactly once", t => {
        const s = shadeFixture(t);
        const mesh = s.scene.getObjectByName("elite-shade-0");

        let geometryDisposals = 0;
        let materialDisposals = 0;

        mesh.geometry.addEventListener("dispose", () => geometryDisposals++);
        mesh.material.addEventListener("dispose", () => materialDisposals++);

        s.details.dispose();
        s.details.dispose();

        assert.equal(geometryDisposals, 1);
        assert.equal(materialDisposals, 1);
        assert.equal(s.scene.children.length, 0);
      });

  await t.test("Environmental keyboard events do not submit interventions", () => {
        const handler = extract(
          "const onKeyDown = (e) => {",
          "\n    };"
        );

        assert.doesNotMatch(
          handler,
          /onTeacherIntervention|applySelectedIntervention/
        );

        once("onClick={applySelectedIntervention}");
        assert.match(world, /actionType: "probe_understanding"/);
      });

  await t.test("Locomotion remains authoritative", () => locomotion());
});

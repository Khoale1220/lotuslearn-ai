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

const v11 = readSource("classroomInteractionAuthorityV11.js");
const v13 = readSource("classroomInputStateTimelineV13.js");
const audio = readSource("classroomEnvironmentalAudioV20.js");

test("Elite interaction routing and protected V11 contracts", async t => {
  await t.test("Active runtime owns one keyboard registration", () => {
        once("const onKeyDown = (e) => {");
        once('window.addEventListener("keydown", onKeyDown);');
      });

  await t.test("Actual KeyE handler preserves door and headphone priority", () => {
        const a = keyHarness({
          door: "opening",
          headphones: "carried",
          student: "qa"
        });

        a.press("KeyE");

        assert.deepEqual(
          a.calls,
          ["door", "trace:door-interaction"]
        );

        const b = keyHarness({
          headphones: "carried",
          student: "qa"
        });

        b.press("KeyE");

        assert.deepEqual(
          b.calls,
          ["door", "headphones", "trace:headphone-interaction"]
        );
      });

  await t.test("Student inspection requires explicit intervention confirmation", () => {
        const h = keyHarness({ student: "qa" });

        h.press("KeyE");

        assert.deepEqual(h.calls, [
          "door", "headphones", "pick", "select:qa",
          "velocity-reset", "trace:student-inspect", "unlock"
        ]);

        assert.equal(h.selectedKeyRef.current, "qa");
        assert.equal(h.keys.size, 0);
        assert.equal(h.controls.isLocked, false);

        h.press("Escape");

        assert.equal(h.selectedKeyRef.current, null);

        once("onClick={applySelectedIntervention}");
        assert.match(world, /actionType: "probe_understanding"/);
      });

  await t.test("Protected V11 retains its center-ray implementation contract", () => {
        assert.match(v11, /new THREE\.Raycaster\(\)/u);
        assert.match(v11, /centerNdc/u);
        assert.match(v11, /raycaster\.setFromCamera/u);
      });

  await t.test("Protected V11 retains layer-zero raycast isolation", () => {
        assert.match(v11, /raycastLayer:\s*0/u);
        assert.match(v11, /raycaster\.layers\.set/u);
      });

  await t.test("Protected V11 retains legacy candidate providers", () => {
        assert.match(v11, /provider:\s*"student"/u);
        assert.match(v11, /provider:\s*"window-shade"/u);
        assert.match(v11, /sortInteractionCandidates/u);
      });

  await t.test("Protected V11 retains legacy distance-tie policy", () => {
        assert.match(v11, /distanceTieEpsilon/u);
        assert.match(v11, /studentPriority:\s*200/u);
        assert.match(v11, /windowShadePriority:\s*100/u);
      });

  await t.test("Protected V11 retains delegation source contract", () => {
        assert.match(v11, /delegated:\s*true/u);
        assert.match(v11, /findSystemWindowShadeInvoker/u);
      });

  await t.test("Protected V11 retains handled-event suppression contract", () => {
        assert.match(v11, /if\s*\(\s*result\.handled\s*\)/u);
        assert.match(v11, /stopImmediatePropagation/u);
      });

  await t.test("Input listeners release before roster disposal", () => {
        ordered(
          'window.removeEventListener("keydown", onKeyDown);',
          'window.removeEventListener("keyup", onKeyUp);',
          "controls?.dispose();",
          "studentRoster?.dispose();"
        );
      });

  await t.test("Locomotion remains authoritative", () => locomotion());

  await t.test("Diagnostics observes the existing render loop", () => {
        once("runtimeDiagnostics?.observeFrame();");

        ordered(
          "renderer.render(scene, camera);",
          "runtimeDiagnostics?.observeFrame();"
        );
      });
});

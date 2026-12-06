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

test("Elite initializes controls and roster before diagnostics, then publishes controls after first render", () => {
        ordered(
          "controls = new PointerLockControls(",
          "studentRoster = createEliteStudentRosterController({",
          "rosterControllerRef.current = studentRoster;",
          "runtimeDiagnostics = createEliteClassroomRuntimeDiagnostics({",
          "const tick = () => {",
          "startup = createEliteClassroomStartup({",
          "tick();",
          "controlsRef.current = controls;"
        );
      });

test("One runtime authority exists per active domain", () => {
        for (const token of [
          "new THREE.WebGLRenderer(",
          "new PointerLockControls(",
          "studentRoster = createEliteStudentRosterController({",
          "runtimeDiagnostics = createEliteClassroomRuntimeDiagnostics({",
          "requestAnimationFrame(tick)",
          "renderer.render(scene, camera);"
        ]) {
          once(token);
        }
      });

test("Frame timing preserves bounded simulation and post-render observation", () => {
        assert.deepEqual(frameEvents(), expectedFrame());

        ordered(
          "frameTimer.update();",
          "const dt = Math.min(frameTimer.getDelta(), 0.05);",
          "stepPlayerLocomotion({",
          "ocean?.update(dt);",
          "renderer.render(scene, camera);",
          "runtimeDiagnostics?.observeFrame();"
        );
      });

test("Active pointer-lock and document listeners have symmetric cleanup", () => {
        for (const [event, handler] of [
          ["keydown", "onKeyDown"],
          ["keyup", "onKeyUp"],
          ["blur", "onBlur"]
        ]) {
          once('window.addEventListener("' + event + '", ' + handler + ');');
          once('window.removeEventListener("' + event + '", ' + handler + ');');
        }

        for (const [event, handler] of [
          ["lock", "onLock"],
          ["unlock", "onUnlock"]
        ]) {
          once('controls.addEventListener("' + event + '", ' + handler + ');');
          once('controls?.removeEventListener("' + event + '", ' + handler + ');');
        }

        once('document.addEventListener("visibilitychange", onVisibilityChange);');
        once('document.removeEventListener("visibilitychange", onVisibilityChange);');
      });

test("Protected Legacy V13 and V11 retain original capture-listener contracts", () => {
        for (const [source, event, handler] of [
          [v13, "keydown", "onKeyDown"],
          [v13, "keyup", "onKeyUp"],
          [v13, "blur", "onBlur"],
          [v11, "keydown", "onKeyDown"]
        ]) {
          for (const action of ["add", "remove"]) {
            const pattern = new RegExp(
              "windowObject\\." + action +
              'EventListener\\(\\s*"' + event +
              '"\\s*,\\s*' + handler +
              "\\s*,\\s*true\\s*\\)",
              "gu"
            );

            assert.equal(count(source, pattern), 1);
          }
        }
      });

test("Cleanup cancels frames before releasing runtime owners", () => {
        ordered(
          "cancelAnimationFrame(frame);",
          "runtimeDiagnostics?.dispose();",
          "observer?.disconnect();",
          "controls?.dispose();",
          "studentRoster?.dispose();",
          "preview?.dispose();",
          "sky?.dispose();",
          "renderer?.dispose();",
          "renderer?.domElement.remove();"
        );
      });

test("Protected V20 retains standalone camera audio-listener contract", () => {
        assert.equal(
          count(audio, /new\s+THREE\.AudioListener\s*\(\s*\)/gu),
          1
        );

        assert.equal(
          count(audio, /camera\.add\s*\(\s*listener\s*\)/gu),
          1
        );
      });

test("Active subsystem construction and teardown remain singular", () => {
        for (const [owner, factory] of [
          ["preview", "createEliteClassroomRuntimePreview"],
          ["sky", "createEliteClassroomSkyEnvironmentV1"],
          ["details", "createEliteClassroomVisualDetailsE5"],
          ["interiorFidelity", "createEliteClassroomInteriorFidelity"],
          ["doorInteraction", "createEliteClassroomDoorInteraction"],
          ["headphoneInteraction", "createEliteClassroomHeadphoneInteraction"],
          ["wallClock", "createEliteClassroomWallClock"],
          ["ocean", "createEliteClassroomOceanSurfaceV1"],
          ["exteriorLife", "createEliteClassroomExteriorLife"],
          ["studentRoster", "createEliteStudentRosterController"]
        ]) {
          once(owner + " = " + factory + "(");
          once(owner + "?.dispose();");
        }
      });

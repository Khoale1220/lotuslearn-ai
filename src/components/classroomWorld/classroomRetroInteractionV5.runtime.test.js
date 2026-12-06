import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as THREE from "three";

import {
  createEliteStudentRosterController
} from "./eliteClassroomRuntimePreview.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

import {
  getEliteRenderProfile,
  getEliteRetroRenderSize,
  getElitePreviewRenderSize
} from "./eliteClassroomRenderBudgetE4.js";

import {
  captureTeacherInterventionFeedbackTargetV53 as capture,
  createClassroomInterventionFeedbackV53 as feedback
} from "./classroomInterventionFeedbackV53.js";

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

function actualFrame(inspecting = false) {
  const events = [];

  const start = world.indexOf("const tick = () => {");
  const end = world.indexOf("\n      };", start);

  assert.ok(start >= 0 && end > start);

  const tick = world.slice(start, end) + "\n};";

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

    velocity: { x: 1, z: 2 },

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
      updateShades(dt) { events.push(["shade", dt]); }
    },

    syncShadePhase() {
      events.push("shade-phase");
    },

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
    tick + "\ntick();",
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

test("Elite Retro interaction runtime contract", async t => {
  await t.test("Actual animation loop uses bounded delta", () => {
    assert.deepEqual(actualFrame(false), expectedFrame());
    assert.deepEqual(actualFrame(true), expectedFrame());

    once("requestAnimationFrame(tick)");
    once("renderer.render(scene, camera);");
  });

  await t.test("HUD and intervention remain outside frame updates", () => {
    const start = world.indexOf("const tick = () => {");
    const end = world.indexOf("\n      };", start);

    assert.ok(start >= 0 && end > start);

    const tick = world.slice(start, end);

    assert.doesNotMatch(
      tick,
      /syncStore\(|onTeacherIntervention|applySelectedIntervention|createStudentHudRows/
    );

    assert.match(
      world,
      /intelligenceStore\.requireStudent\(selectedStudentKey\)/
    );

    assert.match(
      world,
      /if \(record\?\.studentKey === selectedStudentKey\)/
    );

    assert.match(world, /\{selectedStudent && \(\s*<aside/);
  });

  await t.test("Student visuals do not own intervention authority", st => {
    const scene = new THREE.Scene();
    const interactiveMeshes = [];

    const roster = createEliteStudentRosterController({
      scene,
      interactiveMeshes,
      palette: getEliteClassroomPalette("retro")
    });

    st.after(() => roster.dispose());

    roster.syncStore({
      keys: () => ["qa-a", "qa-b"],
      requireStudent: studentKey => ({
        studentKey,
        displayLabel: "Synthetic Student",
        rawScore: 99
      })
    });

    assert.equal(interactiveMeshes.length, 2);

    const [a, b] = interactiveMeshes;

    assert.equal(a.isMesh, true);
    assert.equal(a.geometry, b.geometry);
    assert.equal(a.material, b.material);

    assert.deepEqual(
      Object.keys(a.userData).sort(),
      ["displayLabel", "studentKey"]
    );

    assert.equal(a.userData.rawScore, undefined);

    assert.doesNotMatch(
      source("eliteClassroomRuntimePreview.js"),
      /emitTeacherInterventionCommand|persistTeacherIntervention|onTeacherIntervention/
    );
  });

  await t.test("Feedback remains presentation-only and student-correlated", () => {
    const a = {
      studentKey: "qa-a",
      safeLabel: "Student A"
    };

    const b = {
      studentKey: "qa-b",
      safeLabel: "Student B"
    };

    const target = capture(a);

    assert.ok(Object.isFrozen(target));

    for (const phase of [
      "pending", "success", "conflict", "error"
    ]) {
      const result = feedback({
        status: { phase },
        selectedStudent: a,
        target
      });

      assert.equal(result.phase, phase);
      assert.equal(result.studentKey, "qa-a");

      assert.equal(
        feedback({
          status: { phase },
          selectedStudent: b,
          target
        }),
        null
      );
    }

    assert.doesNotMatch(
      source("classroomInterventionFeedbackV53.js"),
      /fetch\(|XMLHttpRequest|persistTeacherIntervention/
    );
  });

  await t.test("Actual APPLY handler submits only one explicit command", () => {
    const actual = world.match(
      /  function applySelectedIntervention\(\) \{[\s\S]*?\n  \}/
    );

    assert.ok(actual);

    const calls = [];
    const store = {};

    const sandbox = {
      selectedStudent: { studentKey: "qa" },
      pending: false,

      submissionRef: { current: false },
      selectedKeyRef: { current: "qa" },

      intelligenceStore: store,
      intelligenceStoreRef: { current: store },

      setInterventionError() {},
      setFeedbackTarget() {},

      captureTeacherInterventionFeedbackTargetV53: capture,

      onTeacherIntervention(command) {
        assert.ok(Object.isFrozen(command));

        calls.push(JSON.parse(JSON.stringify(command)));
      }
    };

    const apply = runInNewContext(
      actual[0] + "\napplySelectedIntervention;",
      sandbox,
      { timeout: 1000 }
    );

    apply();
    apply();

    assert.deepEqual(calls, [{
      studentKey: "qa",
      actionType: "probe_understanding"
    }]);

    sandbox.submissionRef.current = false;
    sandbox.selectedKeyRef.current = "stale";

    apply();

    assert.equal(calls.length, 1);

    sandbox.selectedKeyRef.current = "qa";
    sandbox.pending = true;

    apply();

    assert.equal(calls.length, 1);

    once("onClick={applySelectedIntervention}");
  });

  await t.test("Retro presentation remains bounded and pixelated", () => {
    const retro = getEliteRenderProfile("");
    const hd = getEliteRenderProfile("?cwEliteRender=hd");

    assert.equal(retro.id, "retro");
    assert.equal(retro.antialias, false);
    assert.equal(retro.imageRendering, "pixelated");

    assert.equal(hd.id, "hd");
    assert.equal(hd.antialias, true);

    assert.deepEqual(
      getEliteRetroRenderSize(1920, 1080),
      { width: 640, height: 360 }
    );

    assert.deepEqual(
      getElitePreviewRenderSize(1920, 1080),
      { width: 1280, height: 720 }
    );

    assert.doesNotMatch(
      world,
      /new THREE\.WebGLRenderTarget\(/
    );
  });

  await t.test("Locomotion and collision remain authoritative", () => {
    ordered(
      "createThreeCameraMovementInput(keys)",
      "stepPlayerLocomotion({",
      "resolvePlayerCollision({",
      "resolveVelocityAfterCollision({"
    );

    assert.doesNotMatch(world, /stepPlayerMovement\(\{/);
    assert.doesNotMatch(world, /controls\.moveForward\(/);
    assert.doesNotMatch(world, /controls\.moveRight\(/);
  });
});

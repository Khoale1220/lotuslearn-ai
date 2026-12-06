import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";

import {
  createEliteClassroomRuntimeDiagnostics
} from "./eliteClassroomRuntimeDiagnostics.js";

import {
  verifyEliteInputTrace
} from "./eliteClassroomInputTrace.js";

import {
  CLASSROOM_RUNTIME_ACCEPTANCE_V56 as protocol
} from "./classroomRuntimeAcceptanceBridgeV56.js";

const world = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

const start = world.indexOf("    const onKeyDown = (e) => {");

const end = world.indexOf(
  "    try {\n      const renderProfile",
  start
);

assert.ok(start >= 0 && end > start);

const handlers = world.slice(start, end);

function harness(t, traceEnabled = true) {
  const keys = new Set();
  const selectedKeyRef = { current: null };
  const document = { hidden: false };
  const target = new EventTarget();
  const snapshots = [];
  const calls = [];

  const camera = {
    position: { x: 1, y: 1.65, z: 3 },
    quaternion: { x: 0, y: 0, z: 0, w: 1 }
  };

  const controls = {
    isLocked: true,
    unlock() {
      this.isLocked = false;
      calls.push("unlock");
    }
  };

  const state = {
    door: null,
    headphone: null,
    allowed: true
  };

  const scene = { traverse() {} };

  let time = 0;

  const diagnostics = createEliteClassroomRuntimeDiagnostics({
    enabled: true,
    traceEnabled,
    target,
    scene,
    renderer: { info: {} },

    now: () => {
      time += 16;
      return time;
    },

    readInteractionState: () => ({
      pointerLocked: controls.isLocked,
      inspecting: Boolean(selectedKeyRef.current)
    }),

    readTraceState: () => ({
      camera,
      keys,
      pointerLocked: controls.isLocked,
      inspecting: Boolean(selectedKeyRef.current)
    })
  });

  const receive = event => snapshots.push(event.detail);

  target.addEventListener(protocol.snapshotEvent, receive);

  t.after(() => {
    diagnostics.dispose();
    target.removeEventListener(protocol.snapshotEvent, receive);
  });

  const context = {
    runtimeDiagnostics: diagnostics,
    keys,
    selectedKeyRef,
    document,
    controls,
    camera,
    scene,
    interactiveMeshes: [],

    velocity: { x: 1, z: 2 },

    cameraRelativeVelocity: {
      reset() {
        calls.push("reset");
      }
    },

    setSelectedStudentKey(value) {
      calls.push(["selection", value]);
    },

    setFeedbackTarget(value) {
      calls.push(["feedback", value]);
    },

    setInterventionError(value) {
      calls.push(["error", value]);
    },

    setLocked(value) {
      calls.push(["locked", value]);
    },

    setDoorStatus(value) {
      calls.push(["door", value]);
    },

    setHeadphoneStatus(value) {
      calls.push(["headphone", value]);
    },

    doorInteraction: {
      toggleFromCamera: () => state.door
    },

    headphoneInteraction: {
      toggleFromCamera: () => state.headphone
    },

    pickEliteStudent: () => "PRIVATE_SENTINEL",

    intelligenceStoreRef: {
      current: {
        has: key =>
          state.allowed && key === "PRIVATE_SENTINEL"
      }
    },

    details: {
      requestShadeToggle(index) {
        calls.push(["shade", index]);
      }
    },

    window: {
      matchMedia: () => ({ matches: false })
    }
  };

  const api = compileFunction(
    handlers + `
      return {
        onKeyDown,
        onKeyUp,
        onBlur,
        onVisibilityChange,
        onLock,
        onUnlock,
        getVelocity: () => velocity
      };
    `,
    Object.keys(context)
  )(...Object.values(context));

  const event = (code, repeat = false) => ({
    code,
    repeat,
    preventDefault() {}
  });

  return {
    ...api,
    keys,
    selectedKeyRef,
    document,
    controls,
    camera,
    state,
    calls,
    target,
    diagnostics,
    snapshots,

    down(code, repeat = false) {
      api.onKeyDown(event(code, repeat));
    },

    up(code) {
      api.onKeyUp(event(code));
    },

    trace() {
      return diagnostics.readRuntimeSnapshot().inputTrace;
    },

    request() {
      target.dispatchEvent(
        new Event(protocol.requestEvent)
      );

      return snapshots.at(-1);
    }
  };
}

test("Actual handlers produce no trace when trace mode is disabled", t => {
  const h = harness(t, false);

  h.down("KeyW");
  h.up("KeyW");
  h.diagnostics.observeFrame();

  assert.equal(h.trace(), null);
  assert.equal(h.request().runtime.inputTrace, null);
});

test("Actual accepted WASD chord has ordered active-key evidence", t => {
  const h = harness(t);

  h.down("KeyW");
  h.down("KeyD");
  h.down("KeyW", true);
  h.down("KeyX");
  h.up("KeyW");
  h.up("KeyW");
  h.up("KeyD");

  const snapshot = h.trace();

  assert.deepEqual(
    snapshot.events.map(event => [
      event.kind,
      event.code,
      event.state.activeKeys
    ]),
    [
      ["key-down", "KeyW", ["KeyW"]],
      ["key-down", "KeyD", ["KeyD", "KeyW"]],
      ["key-up", "KeyW", ["KeyD"]],
      ["key-up", "KeyD", []]
    ]
  );

  assert.equal(verifyEliteInputTrace(snapshot), true);
});

test("Unlocked gameplay cannot generate accepted movement evidence", t => {
  const h = harness(t);

  h.controls.isLocked = false;

  h.down("KeyW");
  h.down("KeyE");
  h.down("Digit1");

  assert.equal(h.keys.size, 0);
  assert.equal(h.trace().eventCount, 0);
});

test("Inspection blocks gameplay input without recording private identity", t => {
  const h = harness(t);

  h.selectedKeyRef.current = "PRIVATE_SENTINEL";

  h.down("KeyD");
  h.down("KeyE");
  h.down("Digit2");

  assert.equal(h.trace().eventCount, 0);
  assert.equal(h.keys.size, 0);
});

test("Blur resets actual keys and velocity before recording evidence", t => {
  const h = harness(t);

  h.down("KeyW");
  h.down("KeyD");
  h.onBlur();

  const last = h.trace().events.at(-1);

  assert.equal(last.kind, "input-reset");
  assert.deepEqual(last.state.activeKeys, []);
  assert.deepEqual(h.getVelocity(), { x: 0, z: 0 });
});

test("Visibility reset only occurs when document becomes hidden", t => {
  const h = harness(t);

  h.down("KeyW");
  h.onVisibilityChange();

  assert.equal(h.keys.has("KeyW"), true);
  assert.equal(h.trace().eventCount, 1);

  h.document.hidden = true;
  h.onVisibilityChange();

  assert.equal(h.keys.size, 0);
  assert.equal(h.trace().events.at(-1).kind, "input-reset");
});

test("Lock and unlock notifications retain canonical input state", t => {
  const h = harness(t);

  h.onLock();
  h.down("KeyW");

  h.controls.isLocked = false;
  h.onUnlock();

  const events = h.trace().events;

  assert.equal(events[0].kind, "lock-notified");

  const last = events.at(-1);

  assert.equal(last.kind, "unlock-notified");
  assert.equal(last.state.pointerLocked, false);
  assert.deepEqual(last.state.activeKeys, []);
  assert.deepEqual(h.getVelocity(), { x: 0, z: 0 });
});

test("Door and headphone outcomes retain priority without repeat activation", t => {
  const h = harness(t);

  h.state.door = "active";
  h.state.headphone = "active";

  h.down("KeyE");
  h.down("KeyE", true);

  h.state.door = null;
  h.down("KeyE");

  h.state.headphone = null;
  h.state.allowed = false;
  h.down("KeyE");

  assert.deepEqual(
    h.trace().events.map(event => event.kind),
    [
      "door-interaction",
      "headphone-interaction",
      "interaction-miss"
    ]
  );
});

test("Student inspection captures post-reset state without identity leakage", t => {
  const h = harness(t);

  h.down("KeyW");
  h.down("KeyE");

  const snapshot = h.trace();
  const last = snapshot.events.at(-1);

  assert.equal(last.kind, "student-inspect");
  assert.equal(last.state.inspecting, true);
  assert.deepEqual(last.state.activeKeys, []);

  assert.equal(h.controls.isLocked, false);

  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /PRIVATE_SENTINEL|studentKey/
  );
});

test("Escape clears feedback and inspection without implicit pointer relock", t => {
  const h = harness(t);

  h.down("KeyE");
  h.down("Escape");

  assert.equal(h.selectedKeyRef.current, null);
  assert.equal(h.controls.isLocked, false);

  const last = h.trace().events.at(-1);

  assert.equal(last.kind, "inspection-dismissed");
  assert.equal(last.state.inspecting, false);

  assert.ok(
    h.calls.some(
      item => Array.isArray(item) &&
        item[0] === "feedback" &&
        item[1] === null
    )
  );
});

test("Three independent shade requests exclude repeat and invalid codes", t => {
  const h = harness(t);

  for (const code of ["Digit1", "Digit2", "Digit3"]) {
    h.down(code);
    h.down(code, true);
  }

  h.down("Digit4");

  assert.deepEqual(
    h.trace().events.map(event => [
      event.kind,
      event.code
    ]),
    [
      ["shade-request", "Digit1"],
      ["shade-request", "Digit2"],
      ["shade-request", "Digit3"]
    ]
  );

  assert.deepEqual(
    h.calls.filter(
      item => Array.isArray(item) && item[0] === "shade"
    ),
    [["shade", 0], ["shade", 1], ["shade", 2]]
  );
});

test("Frame checkpoints sample changed state at configured cadence", t => {
  const h = harness(t);

  h.diagnostics.observeFrame();

  assert.equal(h.trace().eventCount, 1);

  h.camera.position.z -= 1;

  for (let i = 0; i < 13; i++) {
    h.diagnostics.observeFrame();
  }

  assert.equal(h.trace().eventCount, 1);

  h.diagnostics.observeFrame();

  assert.equal(h.trace().eventCount, 2);

  for (let i = 0; i < 15; i++) {
    h.diagnostics.observeFrame();
  }

  assert.equal(h.trace().eventCount, 2);
  assert.equal(verifyEliteInputTrace(h.trace()), true);
});

test("Actual V56 snapshot exposes verified handler evidence and tears down", t => {
  const h = harness(t);

  h.down("KeyW");
  h.diagnostics.observeFrame();

  const snapshot = h.request();

  assert.equal(snapshot.sequence, 1);

  assert.equal(
    verifyEliteInputTrace(snapshot.runtime.inputTrace),
    true
  );

  assert.equal(
    snapshot.interaction.gameplayActive,
    true
  );

  h.diagnostics.dispose();

  h.target.dispatchEvent(
    new Event(protocol.requestEvent)
  );

  assert.equal(h.snapshots.length, 1);
});

test("Production wiring retains one keyboard authority and one render loop", () => {
  for (const pattern of [
    /window\.addEventListener\("keydown"/g,
    /window\.addEventListener\("keyup"/g,
    /requestAnimationFrame\(tick\)/g
  ]) {
    assert.equal((world.match(pattern) ?? []).length, 1);
  }

  assert.match(world, /get\("cwTrace"\) === "1"/);
  assert.match(world, /stepPlayerLocomotion\(\{/);
  assert.match(world, /resolveVelocityAfterCollision\(\{/);

  assert.doesNotMatch(
    world,
    /createClassroomInputStateTimelineV13\(|createClassroomInteractionAuthorityV11\(/
  );

  const render = world.indexOf(
    "renderer.render(scene, camera);"
  );

  const observe = world.indexOf(
    "runtimeDiagnostics?.observeFrame();"
  );

  assert.ok(render >= 0 && observe > render);

  const cancel = world.indexOf(
    "cancelAnimationFrame(frame);"
  );

  const dispose = world.indexOf(
    "runtimeDiagnostics?.dispose();",
    cancel
  );

  assert.ok(cancel >= 0 && dispose > cancel);
});

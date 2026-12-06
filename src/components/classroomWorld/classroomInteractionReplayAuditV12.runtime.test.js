import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import {
  createEliteInputTrace,
  verifyEliteInputTrace
} from "./eliteClassroomInputTrace.js";

import {
  deterministicFingerprint,
  createClassroomInteractionReplayAuditV12
} from "./classroomInteractionReplayAuditV12.js";

const read = name =>
  readFileSync(new URL(name, import.meta.url), "utf8");

const world = read("./EliteClassroomPreviewWorld.jsx");
const source = read("./eliteClassroomInputTrace.js");

function makeRecorder(t) {
  const state = {
    camera: {
      position: { x: 1, y: 1.65, z: 3 },
      quaternion: { x: 0, y: 0, z: 0, w: 1 }
    },
    keys: new Set(),
    pointerLocked: true,
    inspecting: false
  };

  const recorder = createEliteInputTrace({
    readState: () => state
  });

  t.after(() => recorder.dispose());

  return { state, recorder };
}

function sample(t) {
  const f = makeRecorder(t);

  f.recorder.record("checkpoint");

  f.state.keys.add("KeyW");
  f.recorder.record("key-down", "KeyW");

  f.state.camera.position.z = 2.5;
  f.recorder.record("checkpoint");

  f.state.keys.delete("KeyW");
  f.recorder.record("key-up", "KeyW");

  return f.recorder.snapshot();
}

test("Equivalent runtime evidence produces identical traces", t => {
  assert.deepEqual(sample(t), sample(t));
});

test("Fingerprint chain independently verifies every event", t => {
  const snapshot = sample(t);

  let previousFingerprint = "00000000";

  for (const [index, event] of snapshot.events.entries()) {
    const { fingerprint, ...body } = event;

    assert.equal(body.sequence, index + 1);

    assert.equal(
      fingerprint,
      deterministicFingerprint({
        previousFingerprint,
        event: body
      })
    );

    previousFingerprint = fingerprint;
  }

  assert.equal(
    snapshot.finalFingerprint,
    previousFingerprint
  );

  assert.equal(verifyEliteInputTrace(snapshot), true);
});

test("Camera state is canonicalized to deterministic precision", t => {
  const a = makeRecorder(t);
  const b = makeRecorder(t);

  a.state.camera.position.x = 1.12345601;
  b.state.camera.position.x = 1.12345602;

  a.recorder.record("checkpoint");
  b.recorder.record("checkpoint");

  assert.deepEqual(
    a.recorder.snapshot(),
    b.recorder.snapshot()
  );
});

test("Different camera states produce different fingerprints", t => {
  const a = makeRecorder(t);
  const b = makeRecorder(t);

  b.state.camera.position.z -= 1;

  a.recorder.record("checkpoint");
  b.recorder.record("checkpoint");

  assert.notEqual(
    a.recorder.snapshot().finalFingerprint,
    b.recorder.snapshot().finalFingerprint
  );
});

test("Recorded state is detached from later camera mutation", t => {
  const { state, recorder } = makeRecorder(t);

  recorder.record("checkpoint");

  const before = recorder.snapshot();

  state.camera.position.x = 99;
  state.keys.add("KeyW");

  assert.equal(before.events[0].state.camera.position.x, 1);
  assert.deepEqual(before.events[0].state.activeKeys, []);

  assert.ok(Object.isFrozen(before));
  assert.ok(Object.isFrozen(before.events));
  assert.ok(Object.isFrozen(before.events[0]));
  assert.ok(Object.isFrozen(before.events[0].state));
  assert.ok(Object.isFrozen(before.events[0].state.camera.position));

  assert.equal(verifyEliteInputTrace(before), true);
});

test("Unrecomputed mutation invalidates the fingerprint chain", t => {
  const changed = structuredClone(sample(t));

  changed.events[1].state.activeKeys = ["KeyD"];

  assert.equal(verifyEliteInputTrace(changed), false);
});

test("Event reordering or removal invalidates the trace", t => {
  const original = sample(t);

  const reordered = structuredClone(original);
  reordered.events.reverse();

  assert.equal(verifyEliteInputTrace(reordered), false);

  const removed = structuredClone(original);
  removed.events.splice(1, 1);

  assert.equal(verifyEliteInputTrace(removed), false);
});

test("Unrecognized event kinds and key codes are rejected", t => {
  const { recorder } = makeRecorder(t);

  for (const [kind, code] of [
    ["unknown-event", null],
    ["key-down", "KeyX"],
    ["key-up", "Enter"],
    ["shade-request", "Digit4"],
    ["door-interaction", "PRIVATE_SENTINEL"]
  ]) {
    assert.equal(recorder.record(kind, code), false);
  }

  assert.equal(recorder.snapshot().eventCount, 0);
});

test("Trace state uses an explicit privacy projection", t => {
  const { state, recorder } = makeRecorder(t);

  state.studentKey = "PRIVATE_SENTINEL";
  state.rawSubmission = "PRIVATE_SENTINEL";
  state.camera.privateMetadata = "PRIVATE_SENTINEL";

  state.keys.add("KeyW");
  state.keys.add("PRIVATE_SENTINEL");

  recorder.record("checkpoint");

  const snapshot = recorder.snapshot();

  assert.deepEqual(
    Object.keys(snapshot.events[0].state).sort(),
    [
      "activeKeys",
      "camera",
      "inspecting",
      "pointerLocked"
    ]
  );

  assert.deepEqual(
    snapshot.events[0].state.activeKeys,
    ["KeyW"]
  );

  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /PRIVATE_SENTINEL|studentKey|rawSubmission/
  );
});

test("Duplicate checkpoints do not suppress explicit actions", t => {
  const { recorder } = makeRecorder(t);

  assert.equal(recorder.record("checkpoint"), true);
  assert.equal(recorder.record("checkpoint"), false);

  assert.equal(recorder.record("door-interaction"), true);
  assert.equal(recorder.record("door-interaction"), true);

  assert.equal(recorder.snapshot().eventCount, 3);
});

test("Trace reaches bounded capacity without further state reads", t => {
  const { state } = makeRecorder(t);

  let reads = 0;

  const recorder = createEliteInputTrace({
    readState() {
      reads++;
      return state;
    }
  });

  t.after(() => recorder.dispose());

  for (let i = 0; i < 1024; i++) {
    recorder.record("door-interaction");
  }

  const snapshot = recorder.snapshot();

  assert.equal(snapshot.eventCount, 512);
  assert.equal(snapshot.capacityReached, true);
  assert.equal(reads, 512);

  assert.equal(verifyEliteInputTrace(snapshot), true);
});

test("Capture failure is isolated and later capture can recover", t => {
  const { state } = makeRecorder(t);

  let fail = true;

  const recorder = createEliteInputTrace({
    readState() {
      if (fail) throw new Error("PRIVATE_SENTINEL");
      return state;
    }
  });

  t.after(() => recorder.dispose());

  assert.equal(recorder.record("checkpoint"), false);

  fail = false;

  assert.equal(recorder.record("checkpoint"), true);

  const snapshot = recorder.snapshot();

  assert.equal(snapshot.captureErrors, 1);
  assert.equal(snapshot.eventCount, 1);
  assert.equal(verifyEliteInputTrace(snapshot), true);

  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /PRIVATE_SENTINEL/
  );
});

test("Disposal is idempotent and does not mutate exported evidence", t => {
  const { recorder } = makeRecorder(t);

  recorder.record("checkpoint");

  const snapshot = recorder.snapshot();

  recorder.dispose();
  recorder.dispose();

  assert.equal(recorder.snapshot(), null);
  assert.equal(recorder.record("checkpoint"), false);

  assert.equal(snapshot.eventCount, 1);
  assert.equal(verifyEliteInputTrace(snapshot), true);
});

test("Retained V12 validator still rejects duplicate activation", () => {
  const audit = createClassroomInteractionReplayAuditV12();

  const candidate = {
    provider: "window-shade",
    interactionType: "window-shade",
    interactionKey: "shade-1"
  };

  const result = {
    handled: true,
    interactionType: "window-shade",
    interactionKey: "shade-1"
  };

  audit.recordDecision({
    pickSequence: 1,
    candidate
  });

  for (let i = 0; i < 2; i++) {
    audit.recordActivation({
      pickSequence: 1,
      candidate,
      result
    });
  }

  const validation = audit.verifySelf();

  assert.equal(validation.valid, false);

  assert.ok(
    validation.issues.some(
      issue => issue.startsWith("DOUBLE_FIRE:")
    )
  );

  audit.dispose();
});

test("Trace remains passive and does not claim replay execution", t => {
  const snapshot = sample(t);

  assert.equal(snapshot.replayExecutionSupported, false);

  assert.doesNotMatch(
    source,
    /Date\.now|performance\.now|Math\.random|randomUUID/
  );

  assert.doesNotMatch(
    source,
    /addEventListener|requestAnimationFrame|setInterval\(|setTimeout\(/
  );

  assert.match(
    world,
    /runtimeDiagnostics\?\.recordTransition\("door-interaction"\)/
  );

  assert.match(
    world,
    /runtimeDiagnostics\?\.recordTransition\("student-inspect"\)/
  );
});

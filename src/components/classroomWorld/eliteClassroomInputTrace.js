import {
  deterministicFingerprint,
  stableStringify
} from "./classroomInteractionReplayAuditV12.js";

import {
  canonicalCameraState
} from "./classroomInputStateTimelineV13.js";

const VERSION = "CW06_ELITE_INPUT_TRACE_V1";
const CAPACITY = 512;
const INITIAL_FINGERPRINT = "00000000";

const MOVEMENT_KEYS = Object.freeze([
  "KeyW", "KeyA", "KeyS", "KeyD"
]);

const SHADE_KEYS = Object.freeze([
  "Digit1", "Digit2", "Digit3"
]);

const STATE_EVENTS = new Set([
  "checkpoint",
  "input-reset",
  "lock-notified",
  "unlock-notified",
  "inspection-dismissed",
  "door-interaction",
  "headphone-interaction",
  "student-inspect",
  "interaction-miss"
]);

function validEvent(kind, code) {
  if (kind === "key-down" || kind === "key-up") {
    return MOVEMENT_KEYS.includes(code);
  }

  if (kind === "shade-request") {
    return SHADE_KEYS.includes(code);
  }

  return STATE_EVENTS.has(kind) && code === null;
}

function projectState(value) {
  if (!value || !value.camera || !value.keys) {
    throw new TypeError("Trace state is unavailable");
  }

  const camera = canonicalCameraState(value.camera);

  return Object.freeze({
    camera: Object.freeze({
      position: Object.freeze(camera.position),
      quaternion: Object.freeze(camera.quaternion)
    }),

    activeKeys: Object.freeze(
      MOVEMENT_KEYS.filter(key => value.keys.has(key)).sort()
    ),

    pointerLocked: value.pointerLocked === true,
    inspecting: value.inspecting === true
  });
}

export function verifyEliteInputTrace(trace) {
  try {
    if (
      trace?.version !== VERSION ||
      !Array.isArray(trace.events) ||
      trace.events.length > CAPACITY
    ) {
      return false;
    }

    let previousFingerprint = INITIAL_FINGERPRINT;

    for (const [index, event] of trace.events.entries()) {
      const {
        fingerprint,
        ...body
      } = event;

      if (
        body.sequence !== index + 1 ||
        !validEvent(body.kind, body.code)
      ) {
        return false;
      }

      const expected = deterministicFingerprint({
        previousFingerprint,
        event: body
      });

      if (fingerprint !== expected) return false;

      previousFingerprint = fingerprint;
    }

    return trace.finalFingerprint === previousFingerprint;
  } catch {
    return false;
  }
}

export function createEliteInputTrace({ readState }) {
  if (typeof readState !== "function") {
    throw new TypeError("Trace state reader is required");
  }

  const events = [];

  let finalFingerprint = INITIAL_FINGERPRINT;
  let lastState = null;
  let captureErrors = 0;
  let disposed = false;

  function record(kind, code = null) {
    if (disposed || events.length >= CAPACITY) {
      return false;
    }

    if (!validEvent(kind, code)) {
      return false;
    }

    try {
      const state = projectState(readState());
      const canonicalState = stableStringify(state);

      if (
        kind === "checkpoint" &&
        canonicalState === lastState
      ) {
        return false;
      }

      const body = {
        sequence: events.length + 1,
        kind,
        code,
        state
      };

      const fingerprint = deterministicFingerprint({
        previousFingerprint: finalFingerprint,
        event: body
      });

      events.push(Object.freeze({
        ...body,
        fingerprint
      }));

      finalFingerprint = fingerprint;
      lastState = canonicalState;

      return true;
    } catch {
      captureErrors++;
      return false;
    }
  }

  function snapshot() {
    if (disposed) return null;

    return Object.freeze({
      version: VERSION,
      capacity: CAPACITY,
      capacityReached: events.length === CAPACITY,
      eventCount: events.length,
      events: Object.freeze([...events]),
      finalFingerprint,
      captureErrors,

      replayExecutionSupported: false
    });
  }

  function dispose() {
    if (disposed) return;

    disposed = true;
    events.length = 0;
    lastState = null;
  }

  return Object.freeze({
    record,
    snapshot,
    dispose
  });
}

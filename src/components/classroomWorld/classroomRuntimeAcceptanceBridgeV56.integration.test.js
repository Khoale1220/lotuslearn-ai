import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import {
  createEliteClassroomRuntimeDiagnostics as create
} from "./eliteClassroomRuntimeDiagnostics.js";

import {
  CLASSROOM_RUNTIME_ACCEPTANCE_V56 as protocol
} from "./classroomRuntimeAcceptanceBridgeV56.js";

function fixture() {
  const target = new EventTarget();
  const received = [];

  const state = {
    pointerLocked: false,
    inspecting: false,
    studentKey: "PRIVATE_SENTINEL"
  };

  target.addEventListener(
    protocol.snapshotEvent,
    event => received.push(event.detail)
  );

  const d = create({
    enabled: true,
    target,
    renderer: { info: {} },
    scene: { traverse() {} },
    readInteractionState: () => state
  });

  return {
    target,
    received,
    state,
    d,

    request() {
      target.dispatchEvent(
        new Event(protocol.requestEvent)
      );

      return received.at(-1);
    }
  };
}

test("Actual V56 events publish one sequenced snapshot per request", () => {
  const f = fixture();

  assert.equal(f.received.length, 0);

  const first = f.request();

  assert.equal(first.version, protocol.version);
  assert.equal(first.sequence, 1);

  f.d.observeFrame();

  const second = f.request();

  assert.equal(second.sequence, 2);
  assert.equal(second.runtime.frameCount, 1);
  assert.equal(f.received.length, 2);

  f.d.dispose();
});

test("Request-time lock and inspection reflect current runtime state", () => {
  const f = fixture();

  assert.equal(
    f.request().interaction.mode,
    "PLAYING_UNLOCKED"
  );

  f.state.pointerLocked = true;

  assert.deepEqual(
    f.request().interaction,
    {
      mode: "PLAYING_LOCKED",
      gameplayActive: true,
      pointerLocked: true
    }
  );

  f.state.inspecting = true;

  assert.equal(
    f.request().interaction.mode,
    "INSPECTING_STUDENT"
  );

  assert.equal(
    f.request().interaction.gameplayActive,
    false
  );

  f.state.pointerLocked = false;

  assert.equal(
    f.request().interaction.pointerLocked,
    false
  );

  f.d.dispose();
});

test("Snapshot excludes student keys and private request metadata", () => {
  const f = fixture();

  f.target.dispatchEvent(
    new CustomEvent(protocol.requestEvent, {
      detail: {
        studentKey: "PRIVATE_SENTINEL"
      }
    })
  );

  assert.equal(f.received.length, 1);

  assert.doesNotMatch(
    JSON.stringify(f.received[0]),
    /PRIVATE_SENTINEL|studentKey/
  );

  assert.ok(Object.isFrozen(f.received[0]));

  f.d.dispose();
});

test("Dispose removes request listener and remount is independent", () => {
  const f = fixture();

  f.request();
  f.d.dispose();
  f.d.dispose();
  f.request();

  assert.equal(f.received.length, 1);

  const next = create({
    enabled: true,
    target: f.target,
    renderer: { info: {} },
    scene: { traverse() {} },
    readInteractionState: () => f.state
  });

  assert.equal(f.request().sequence, 1);
  assert.equal(f.received.length, 2);

  next.dispose();
  f.request();

  assert.equal(f.received.length, 2);
});

test("Disabled diagnostics never subscribe to request events", () => {
  const target = new EventTarget();

  let count = 0;

  target.addEventListener(
    protocol.snapshotEvent,
    () => count++
  );

  assert.equal(
    create({ enabled: false, target }),
    null
  );

  target.dispatchEvent(
    new Event(protocol.requestEvent)
  );

  assert.equal(count, 0);
});

test("Production bridge remains local, opt-in and read-only", () => {
  const world = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  const source = readFileSync(
    new URL("./eliteClassroomRuntimeDiagnostics.js", import.meta.url),
    "utf8"
  );

  assert.match(
    world,
    /target: window,\s*renderer,\s*scene,\s*readInteractionState:/
  );

  assert.match(
    world,
    /inspecting: Boolean\(selectedKeyRef.current\)/
  );

  assert.match(
    source,
    /createClassroomRuntimeAcceptanceBridgeV56\(/
  );

  assert.doesNotMatch(
    source,
    /\bfetch\s*\(|XMLHttpRequest|WebSocket|localStorage|sessionStorage|requestAnimationFrame|new THREE\./
  );
});

import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";

import {
  createEliteInputTrace,
  verifyEliteInputTrace
} from "./eliteClassroomInputTrace.js";

import {
  createEliteClassroomRuntimeDiagnostics
} from "./eliteClassroomRuntimeDiagnostics.js";

import {
  CLASSROOM_RUNTIME_ACCEPTANCE_V56
} from "./classroomRuntimeAcceptanceBridgeV56.js";

const world = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

const runtime = readFileSync(
  new URL("./eliteClassroomRuntimePreview.js", import.meta.url),
  "utf8"
);

function ordered(source, ...parts) {
  let previous = -1;

  for (const part of parts) {
    const index = source.indexOf(part, previous + 1);

    assert.ok(
      index > previous,
      `Missing/out of order: ${part}`
    );

    previous = index;
  }
}

const handlerStart = world.indexOf(
  "    const onKeyDown = (e) => {"
);

const handlerEnd = world.indexOf(
  "    try {\n      const renderProfile",
  handlerStart
);

assert.ok(
  handlerStart >= 0 &&
  handlerEnd > handlerStart
);

const handlerSource = world.slice(
  handlerStart,
  handlerEnd
);

function harness() {
  const evidence = [];
  const keys = new Set();
  const selectedKeyRef = { current: null };
  const document = { hidden: false };
  const calls = [];

  const controls = {
    isLocked: true,
    unlock() {
      calls.push("unlock");
      this.isLocked = false;
    }
  };

  const state = {
    target: "synthetic-a",
    door: null,
    headphone: null,
    allowed: true
  };

  const store = {
    has: key => state.allowed && key === state.target
  };

  const context = {
    runtimeDiagnostics: {
      recordTransition(kind, code = null) {
        evidence.push({
          kind,
          code,
          activeKeys: [...keys].sort()
        });
      }
    },

    keys,
    controls,
    document,
    selectedKeyRef,

    velocity: { x: 1, z: 2 },

    cameraRelativeVelocity: {
      reset: () => calls.push("reset")
    },

    setSelectedStudentKey: key =>
      calls.push(["selection", key]),

    setFeedbackTarget: () => {},
    setInterventionError: () => {},

    setLocked: value =>
      calls.push(["locked", value]),

    setDoorStatus: value =>
      calls.push(["door", value]),

    setHeadphoneStatus: value =>
      calls.push(["headphone", value]),

    doorInteraction: {
      toggleFromCamera: () => state.door
    },

    headphoneInteraction: {
      toggleFromCamera: () => state.headphone
    },

    pickEliteStudent: () => {
      calls.push("pick");
      return state.target;
    },

    intelligenceStoreRef: { current: store },

    scene: {},
    camera: {},
    interactiveMeshes: [],

    details: {
      requestShadeToggle: index =>
        calls.push(["shade", index])
    },

    window: {
      matchMedia: () => ({ matches: false })
    }
  };

  const build = compileFunction(
    handlerSource + `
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
  );

  const api = build(...Object.values(context));

  const event = (code, repeat = false) => ({
    code,
    repeat,
    preventDefault() {}
  });

  return {
    ...api,
    evidence,
    keys,
    controls,
    selectedKeyRef,
    document,
    calls,
    state,

    down: (code, repeat) =>
      api.onKeyDown(event(code, repeat)),

    up: code =>
      api.onKeyUp(event(code))
  };
}

test("Elite explicitly acquires pointer lock and owns lock listeners", () => {
  assert.match(
    world,
    /new PointerLockControls\(/
  );

  assert.match(
    world,
    /if \(!selectedKeyRef\.current\) controlsRef\.current\?\.lock\(\)/
  );

  for (const [event, handler] of [
    ["lock", "onLock"],
    ["unlock", "onUnlock"]
  ]) {
    ordered(
      world,
      `controls.addEventListener("${event}", ${handler})`,
      `controls?.removeEventListener("${event}", ${handler})`
    );
  }
});

test("Keyboard and focus listeners are paired with teardown", () => {
  for (const [host, event, handler] of [
    ["window", "keydown", "onKeyDown"],
    ["window", "keyup", "onKeyUp"],
    ["window", "blur", "onBlur"],
    ["document", "visibilitychange", "onVisibilityChange"]
  ]) {
    ordered(
      world,
      `${host}.addEventListener("${event}", ${handler})`,
      `${host}.removeEventListener("${event}", ${handler})`
    );
  }
});

test("WASD chords retain independent pressed-key state", () => {
  for (const [a, b] of [
    ["KeyW", "KeyD"],
    ["KeyD", "KeyW"],
    ["KeyS", "KeyA"],
    ["KeyA", "KeyS"]
  ]) {
    const h = harness();

    h.down(a);
    h.down(b);
    h.down(a, true);

    assert.deepEqual([...h.keys], [a, b]);

    h.up(a);

    assert.deepEqual([...h.keys], [b]);

    h.up(b);

    assert.equal(h.keys.size, 0);
  }
});

test("Unlocked and selected-student states block new movement", () => {
  const h = harness();

  h.controls.isLocked = false;

  h.down("KeyW");
  h.down("KeyE");

  assert.equal(h.keys.size, 0);
  assert.deepEqual(h.calls, []);

  h.controls.isLocked = true;
  h.selectedKeyRef.current = "synthetic-a";

  h.down("KeyD");
  h.down("KeyE");

  assert.equal(h.keys.size, 0);
  assert.deepEqual(h.calls, []);

  h.onLock();

  assert.deepEqual(h.calls, ["unlock"]);
});

test("Blur, hidden document and unlock reset input and velocity", () => {
  for (const mode of ["blur", "hidden", "unlock"]) {
    const h = harness();

    h.down("KeyW");
    h.down("KeyD");

    if (mode === "blur") h.onBlur();

    if (mode === "hidden") {
      h.document.hidden = true;
      h.onVisibilityChange();
    }

    if (mode === "unlock") h.onUnlock();

    assert.equal(h.keys.size, 0);

    assert.deepEqual(
      h.getVelocity(),
      { x: 0, z: 0 }
    );

    assert.ok(h.calls.includes("reset"));
  }
});

test("Explicit non-repeat E selects a registered student and stops movement", () => {
  const h = harness();

  h.down("KeyW");
  h.down("KeyE", true);

  assert.deepEqual(h.calls, []);

  h.state.allowed = false;
  h.down("KeyE");

  assert.equal(h.selectedKeyRef.current, null);
  assert.equal(h.keys.has("KeyW"), true);

  h.state.allowed = true;
  h.down("KeyE");

  assert.equal(
    h.selectedKeyRef.current,
    "synthetic-a"
  );

  assert.ok(
    h.calls.some(
      c => Array.isArray(c) &&
        c[0] === "selection" &&
        c[1] === "synthetic-a"
    )
  );

  assert.equal(h.keys.size, 0);

  assert.deepEqual(
    h.getVelocity(),
    { x: 0, z: 0 }
  );

  assert.ok(h.calls.includes("unlock"));

  h.down("Escape");

  assert.equal(h.selectedKeyRef.current, null);
});

test("Door and headphone actions precede student targeting", () => {
  for (const field of ["door", "headphone"]) {
    const h = harness();

    h.state[field] = "active";
    h.down("KeyE");

    assert.deepEqual(
      h.calls,
      [[field, "active"]]
    );

    assert.equal(
      h.selectedKeyRef.current,
      null
    );
  }
});

test("Movement, collision, velocity feedback and camera use one path", () => {
  ordered(
    world,
    "const movementInput = createThreeCameraMovementInput(keys);",
    "const moved = stepPlayerLocomotion({",
    "const resolvedPosition = resolvePlayerCollision({",
    "velocity = resolveVelocityAfterCollision({",
    "camera.position.set(\n            resolvedPosition.x,"
  );

  assert.match(
    world,
    /const obstacles = \[\s*\.\.\.createEliteDeskObstacles\(\[\]\),\s*\.\.\.createEliteChairObstacles\(\),/
  );

  assert.match(
    world,
    /resolvePlayerCollision\(\{\s*previousPosition,\s*proposedPosition: moved\.position,\s*bounds,\s*obstacles\s*\}\)/
  );

  assert.match(
    world,
    /camera\.position\.set\(\s*resolvedPosition\.x,\s*1\.65,\s*resolvedPosition\.z\s*\)/
  );
});

test("Picking uses the active camera and bounded interaction distance", () => {
  assert.match(
    world,
    /pickEliteStudent\(\{\s*scene,\s*camera,\s*interactiveMeshes\s*\}\)/
  );

  assert.match(
    runtime,
    /raycaster\.far = INTERACTION_DISTANCE/
  );

  assert.match(
    runtime,
    /raycaster\.setFromCamera\(\s*new THREE\.Vector2\(0, 0\),\s*camera\s*\)/
  );

  assert.match(
    runtime,
    /scene\.traverseVisible\(/
  );

  assert.match(
    runtime,
    /interactiveMeshes\.includes\(first\.object\)/
  );
});

test("One render loop and ordered disposal paths are retained", () => {
  for (const pattern of [
    /new THREE\.Scene\(/g,
    /new PointerLockControls\(/g,
    /requestAnimationFrame\(tick\)/g,
    /renderer\.render\(scene, camera\)/g
  ]) {
    assert.equal(
      (world.match(pattern) ?? []).length,
      1
    );
  }

  ordered(
    world,
    "cancelAnimationFrame(frame);",
    "observer?.disconnect();",
    "controls?.dispose();",
    "studentRoster?.dispose();",
    "preview?.dispose();",
    "renderer?.dispose();",
    "renderer?.domElement.remove();"
  );

  for (const controller of [
    "wallClock",
    "headphoneInteraction",
    "doorInteraction",
    "exteriorLife",
    "ocean",
    "interiorFidelity",
    "details",
    "sky"
  ]) {
    assert.ok(
      world.includes(`${controller}?.dispose();`)
    );
  }
});

test("Runtime selection uses sanitized store and no TypeScript imports", () => {
  assert.match(
    world,
    /intelligenceStore\.requireStudent\(selectedStudentKey\)/
  );

  assert.match(
    world,
    /setSelectedStudentKey\(studentKey\)/
  );

  for (const source of [world, runtime]) {
    assert.doesNotMatch(
      source,
      /\b(?:rawSubmission|rawSubmissions|studentName|email|rawAnalysis)\b/
    );

    assert.doesNotMatch(
      source,
      /from\s+["'][^"']+\.(?:ts|tsx)["']/i
    );
  }
});


test("Trace records only accepted movement transitions", () => {
  const h = harness();

  h.down("KeyW");
  h.down("KeyW", true);
  h.down("KeyD");
  h.down("KeyX");
  h.up("KeyX");
  h.up("KeyW");
  h.up("KeyW");

  assert.deepEqual(h.evidence, [
    {
      kind: "key-down",
      code: "KeyW",
      activeKeys: ["KeyW"]
    },
    {
      kind: "key-down",
      code: "KeyD",
      activeKeys: ["KeyD", "KeyW"]
    },
    {
      kind: "key-up",
      code: "KeyW",
      activeKeys: ["KeyD"]
    }
  ]);

  h.onBlur();

  assert.deepEqual(h.evidence.at(-1), {
    kind: "input-reset",
    code: null,
    activeKeys: []
  });
});

test("Trace ignores blocked gameplay input", () => {
  const h = harness();

  h.controls.isLocked = false;
  h.down("KeyW");
  h.down("KeyE");
  h.down("Digit1");

  assert.deepEqual(h.evidence, []);

  h.controls.isLocked = true;
  h.selectedKeyRef.current = "PRIVATE_SENTINEL";

  h.down("KeyD");
  h.down("KeyE");
  h.down("Digit2");

  assert.deepEqual(h.evidence, []);

  h.down("Escape");

  assert.equal(
    h.evidence.at(-1).kind,
    "inspection-dismissed"
  );
});

test("Trace distinguishes explicit interaction outcomes without double recording", () => {
  const h = harness();

  h.state.door = "active";
  h.down("KeyE");
  h.down("KeyE", true);

  h.state.door = null;
  h.state.headphone = "active";
  h.down("KeyE");

  h.state.headphone = null;
  h.state.allowed = false;
  h.down("KeyE");

  h.down("Digit2");
  h.down("Digit2", true);

  h.state.allowed = true;
  h.down("KeyE");

  assert.deepEqual(
    h.evidence.map(item => item.kind),
    [
      "door-interaction",
      "headphone-interaction",
      "interaction-miss",
      "shade-request",
      "student-inspect"
    ]
  );

  assert.equal(h.evidence[3].code, "Digit2");

  assert.doesNotMatch(
    JSON.stringify(h.evidence),
    /synthetic-a|studentKey/
  );
});

function makeTraceState() {
  return {
    camera: {
      position: { x: 1, y: 1.65, z: 3 },
      quaternion: { x: 0, y: 0, z: 0, w: 1 }
    },

    keys: new Set(),
    pointerLocked: true,
    inspecting: false,

    studentKey: "PRIVATE_SENTINEL",
    rawSubmission: "PRIVATE_SENTINEL"
  };
}

test("Equivalent trace state sequences produce identical fingerprints", () => {
  function run() {
    const state = makeTraceState();

    const recorder = createEliteInputTrace({
      readState: () => state
    });

    recorder.record("checkpoint");

    state.keys.add("KeyW");
    recorder.record("key-down", "KeyW");

    state.camera.position.z = 2.5;
    recorder.record("checkpoint");

    state.keys.delete("KeyW");
    recorder.record("key-up", "KeyW");

    const snapshot = recorder.snapshot();

    recorder.dispose();

    return snapshot;
  }

  const first = run();
  const second = run();

  assert.equal(first.eventCount, 4);
  assert.deepEqual(first, second);
  assert.equal(verifyEliteInputTrace(first), true);
  assert.equal(first.replayExecutionSupported, false);

  const tampered = structuredClone(first);

  tampered.events[1].state.activeKeys = ["KeyD"];

  assert.equal(
    verifyEliteInputTrace(tampered),
    false
  );
});

test("Trace rejects unknown input and projects only allowed state", () => {
  const state = makeTraceState();

  state.keys.add("KeyW");
  state.keys.add("PRIVATE_SENTINEL");

  const recorder = createEliteInputTrace({
    readState: () => state
  });

  assert.equal(
    recorder.record("key-down", "KeyX"),
    false
  );

  assert.equal(
    recorder.record("PRIVATE_SENTINEL"),
    false
  );

  assert.equal(
    recorder.record("checkpoint"),
    true
  );

  assert.equal(
    recorder.record("checkpoint"),
    false
  );

  const snapshot = recorder.snapshot();

  assert.deepEqual(
    snapshot.events[0].state.activeKeys,
    ["KeyW"]
  );

  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /PRIVATE_SENTINEL|studentKey|rawSubmission/
  );

  assert.ok(Object.isFrozen(snapshot.events));
  assert.ok(Object.isFrozen(snapshot.events[0].state));
  assert.ok(Object.isFrozen(snapshot.events[0].state.camera.position));

  recorder.dispose();
});

test("Trace capacity stops further capture and fingerprint growth", () => {
  const state = makeTraceState();

  let reads = 0;

  const recorder = createEliteInputTrace({
    readState() {
      reads++;
      return state;
    }
  });

  for (let i = 0; i < 1200; i++) {
    recorder.record("door-interaction");
  }

  const snapshot = recorder.snapshot();

  assert.equal(snapshot.eventCount, 512);
  assert.equal(snapshot.capacityReached, true);
  assert.equal(reads, 512);
  assert.equal(verifyEliteInputTrace(snapshot), true);

  recorder.dispose();
  recorder.dispose();

  assert.equal(recorder.snapshot(), null);
  assert.equal(recorder.record("checkpoint"), false);
});

test("Trace read failures do not propagate into gameplay", () => {
  const recorder = createEliteInputTrace({
    readState() {
      throw new Error("PRIVATE_SENTINEL");
    }
  });

  assert.doesNotThrow(() => recorder.record("checkpoint"));

  const snapshot = recorder.snapshot();

  assert.equal(snapshot.captureErrors, 1);
  assert.equal(snapshot.eventCount, 0);
  assert.equal(verifyEliteInputTrace(snapshot), true);

  assert.doesNotMatch(
    JSON.stringify(snapshot),
    /PRIVATE_SENTINEL/
  );

  recorder.dispose();
});

test("V56 publishes trace only when separately enabled", () => {
  const state = makeTraceState();

  for (const traceEnabled of [false, true]) {
    const target = new EventTarget();
    const received = [];

    target.addEventListener(
      CLASSROOM_RUNTIME_ACCEPTANCE_V56.snapshotEvent,
      event => received.push(event.detail)
    );

    let time = 0;

    const diagnostics = createEliteClassroomRuntimeDiagnostics({
      enabled: true,
      traceEnabled,
      target,

      renderer: { info: {} },
      scene: { traverse() {} },

      readInteractionState: () => state,
      readTraceState: () => state,

      now: () => {
        time += 16;
        return time;
      }
    });

    diagnostics.observeFrame();

    state.camera.position.z -= 0.5;

    for (let i = 0; i < 14; i++) {
      diagnostics.observeFrame();
    }

    target.dispatchEvent(new Event(
      CLASSROOM_RUNTIME_ACCEPTANCE_V56.requestEvent
    ));

    assert.equal(received.length, 1);

    const snapshot = received[0].runtime;

    assert.equal(snapshot.frameCount, 15);

    if (traceEnabled) {
      assert.equal(snapshot.inputTrace.eventCount, 2);

      assert.equal(
        verifyEliteInputTrace(snapshot.inputTrace),
        true
      );
    } else {
      assert.equal(snapshot.inputTrace, null);
    }

    diagnostics.dispose();

    target.dispatchEvent(new Event(
      CLASSROOM_RUNTIME_ACCEPTANCE_V56.requestEvent
    ));

    assert.equal(received.length, 1);
  }
});

test("Trace retains existing runtime authority and one render loop", () => {
  assert.equal(
    (world.match(/requestAnimationFrame\(tick\)/g) ?? []).length,
    1
  );

  assert.equal(
    (world.match(/window\.addEventListener\("keydown"/g) ?? []).length,
    1
  );

  assert.equal(
    (world.match(/window\.addEventListener\("keyup"/g) ?? []).length,
    1
  );

  assert.doesNotMatch(
    world,
    /createClassroomInteractionAuthorityV11\(|createClassroomInputStateTimelineV13\(/
  );

  assert.match(world, /get\("cwTrace"\) === "1"/);
  assert.match(world, /stepPlayerLocomotion\(\{/);
  assert.match(world, /resolvePlayerCollision\(\{/);
});

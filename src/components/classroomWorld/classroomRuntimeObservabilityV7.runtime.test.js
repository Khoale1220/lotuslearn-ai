import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import {
  createEliteClassroomRuntimeDiagnostics as create,
  isEliteRuntimeDiagnosticsEnabled as enabled
} from "./eliteClassroomRuntimeDiagnostics.js";

const world = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
);

const helper = readFileSync(
  new URL("./eliteClassroomRuntimeDiagnostics.js", import.meta.url),
  "utf8"
);

function fixture(overrides = {}) {
  let time = 0;
  let traversals = 0;

  const renderer = {
    info: {
      render: { calls: 8, triangles: 120 },
      memory: { geometries: 3, textures: 2 },
      programs: [{}]
    }
  };

  const objects = [
    {
      name: "SYNTHETIC_PRIVATE_SENTINEL",
      isMesh: true,
      userData: {
        interactionType: "student",
        studentKey: "PRIVATE_SENTINEL"
      }
    },
    {
      name: "PRIVATE_SENTINEL",
      position: { x: NaN, y: 0, z: 0 },
      userData: {
        interactionType: "PRIVATE_SENTINEL"
      }
    }
  ];

  const scene = {
    traverse(visitor) {
      traversals++;
      objects.forEach(visitor);
    }
  };

  const d = create({
    enabled: true,
    target: new EventTarget(),
    renderer,
    scene,
    now: () => time,

    readInteractionState: () => ({
      pointerLocked: true
    }),

    ...overrides
  });

  return {
    d,
    renderer,

    advance(dt) {
      time += dt;
      d.observeFrame();
    },

    traversals: () => traversals
  };
}

test("Diagnostics are local and opt-in, default is disabled", () => {
  for (const hostname of [
    "localhost", "127.0.0.1", "[::1]", "::1"
  ]) {
    assert.equal(enabled({
      hostname, search: "?cwDiagnostics=1"
    }), true);

    assert.equal(enabled({
      hostname, search: "?cwDiagnostics=0"
    }), false);
  }

  assert.equal(enabled({
    hostname: "example.com",
    search: "?cwDiagnostics=1"
  }), false);

  assert.equal(enabled({
    hostname: "localhost", search: ""
  }), false);

  assert.equal(create(), null);
});

test("Samples actual post-render intervals without fabricating the first interval", () => {
  const { d, advance } = fixture();

  advance(16);

  assert.equal(
    d.readRuntimeSnapshot().frameTiming.count,
    0
  );

  advance(16);
  advance(16);

  const s = d.readRuntimeSnapshot();

  assert.equal(s.frameCount, 3);
  assert.equal(s.frameTiming.count, 2);
  assert.equal(s.frameTiming.averageMs, 16);
  assert.equal(s.frameTiming.estimatedFps, 62.5);
  assert.equal(s.gpuFrameTimeMeasured, false);

  d.dispose();
});

test("Long frames are measured without simulation delta clamping", () => {
  const { d, advance } = fixture();

  advance(16);
  advance(300);
  advance(16);

  const m = d.readRuntimeSnapshot().frameTiming;

  assert.equal(m.maximumMs, 300);
  assert.equal(m.longFrameCount, 1);
  assert.equal(m.severeFrameCount, 1);

  assert.ok(
    m.p95Ms > 250 &&
    m.p99Ms >= m.p95Ms
  );

  d.dispose();
});

test("Rolling timing sample is bounded to 240 intervals", () => {
  const { d, advance } = fixture();

  advance(1);
  advance(200);

  for (let i = 0; i < 240; i++) {
    advance(16);
  }

  const s = d.readRuntimeSnapshot();

  assert.equal(s.frameCount, 242);
  assert.equal(s.frameTiming.count, 240);
  assert.equal(s.frameTiming.maximumMs, 16);

  d.dispose();
});

test("Scene traversal is on request and not during every render", () => {
  const f = fixture();

  for (let i = 0; i < 500; i++) {
    f.advance(16);
  }

  assert.equal(f.traversals(), 0);

  f.d.readRuntimeSnapshot();

  assert.equal(f.traversals(), 1);

  f.d.dispose();
});

test("Renderer counters are read-only and current", () => {
  const { d, renderer } = fixture();

  const before = structuredClone(renderer.info);
  const s = d.readRuntimeSnapshot();

  assert.equal(s.renderer.calls, 8);
  assert.equal(s.renderer.triangles, 120);
  assert.equal(s.renderer.geometries, 3);
  assert.equal(s.renderer.textures, 2);

  assert.deepEqual(renderer.info, before);

  renderer.info.render.calls = 9;

  assert.equal(
    d.readRuntimeSnapshot().renderer.calls,
    9
  );

  d.dispose();
});

test("Scene audit exposes counters without identity or arbitrary metadata", () => {
  const { d } = fixture();

  const s = d.readRuntimeSnapshot();

  assert.equal(s.scene.objectCount, 2);
  assert.equal(s.scene.invalidTransformCount, 1);
  assert.equal(s.scene.interactionTypeCounts.student, 1);
  assert.equal(s.scene.interactionTypeCounts.other, 1);

  assert.doesNotMatch(
    JSON.stringify(s),
    /PRIVATE_SENTINEL|studentKey/
  );

  assert.ok(
    Object.isFrozen(s.scene.interactionTypeCounts)
  );

  assert.ok(Object.isFrozen(s.frameTiming));

  d.dispose();
});

test("Invalid clock samples are isolated and reported", () => {
  const timestamps = [0, 16, NaN, 50, 49, 60, 76];

  const { d } = fixture({
    now: () => timestamps.shift()
  });

  for (let i = 0; i < 7; i++) {
    d.observeFrame();
  }

  const s = d.readRuntimeSnapshot();

  assert.equal(s.samplingErrors, 2);
  assert.equal(s.frameTiming.count, 2);
  assert.equal(s.frameTiming.averageMs, 16);

  d.dispose();
});

test("Diagnostic dependency failures are isolated from gameplay", () => {
  const { d } = fixture({
    now() {
      throw new Error("PRIVATE_SENTINEL");
    },

    scene: {
      traverse() {
        throw new Error("PRIVATE_SENTINEL");
      }
    }
  });

  assert.doesNotThrow(() => d.observeFrame());

  const s = d.readRuntimeSnapshot();

  assert.equal(s.samplingErrors, 1);
  assert.equal(s.snapshotError, true);
  assert.equal(s.scene, null);

  assert.doesNotMatch(
    JSON.stringify(s),
    /PRIVATE_SENTINEL/
  );

  d.dispose();
});

test("Production samples after render and disposes before renderer", () => {
  assert.equal(
    (world.match(/runtimeDiagnostics\?\.observeFrame\(\)/g) ?? []).length,
    1
  );

  const render = world.indexOf(
    "renderer.render(scene, camera);"
  );

  const observe = world.indexOf(
    "runtimeDiagnostics?.observeFrame();"
  );

  assert.ok(render >= 0);
  assert.ok(observe > render);

  assert.match(
    world,
    /if \(isEliteRuntimeDiagnosticsEnabled\(window.location\)\)/
  );

  const cancel = world.indexOf(
    "cancelAnimationFrame(frame);"
  );

  const dispose = world.indexOf(
    "runtimeDiagnostics?.dispose();",
    cancel
  );

  assert.ok(cancel >= 0);
  assert.ok(dispose > cancel);

  assert.ok(
    world.indexOf("renderer?.dispose();") > dispose
  );

  assert.equal(
    (world.match(/requestAnimationFrame\(tick\)/g) ?? []).length,
    1
  );

  assert.doesNotMatch(
    helper,
    /requestAnimationFrame|setInterval\(|setTimeout\(|\bfetch\s*\(/
  );
});

test("Diagnostics preserve established gameplay authorities", () => {
  for (const seam of [
    "createThreeCameraMovementInput(keys)",
    "stepPlayerLocomotion({",
    "resolvePlayerCollision({",
    "resolveVelocityAfterCollision({",
    "details?.updateShades(dt)",
    "wallClock?.update()",
    "onClick={applySelectedIntervention}"
  ]) {
    assert.ok(world.includes(seam), seam);
  }
});

test("Disposal is idempotent and ends sampling", () => {
  const { d, advance } = fixture();

  advance(16);
  d.dispose();
  d.dispose();
  advance(16);

  assert.equal(d.readRuntimeSnapshot(), null);
});

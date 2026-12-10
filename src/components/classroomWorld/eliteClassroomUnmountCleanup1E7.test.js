import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";

const source = readFileSync(
  new URL("../../App.jsx", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

const begin =
  "  useEffect(() => {\n    const requestIdRef = analysisRequestIdRef;";

const finishMarker = "\n  }, []);";

const start = source.indexOf(begin);
const finish = source.indexOf(finishMarker, start);

assert.ok(start >= 0, "UNMOUNT_EFFECT_MISSING");
assert.ok(finish > start, "UNMOUNT_EFFECT_BOUNDARY_MISSING");

assert.equal(
  source.indexOf(begin, start + begin.length),
  -1,
  "DUPLICATE_UNMOUNT_EFFECT"
);

const effectSource = source.slice(
  start,
  finish + finishMarker.length
);

function createHarness() {
  const owner = {
    analysis: { id: "analysis-A" },
    view: "results"
  };

  const requestIdRef = { current: 7 };
  const abortRef = { current: new AbortController() };
  const timer = { id: "result-navigation-timer" };
  const timerRef = { current: timer };
  const ownerRef = { current: owner };
  const cleared = [];

  let effectSetup = null;

  const sandbox = {
    analysisRequestIdRef: requestIdRef,
    analysisAbortRef: abortRef,
    analysisResultTimerRef: timerRef,
    interventionSessionRef: ownerRef,

    useEffect(setup, dependencies) {
      assert.equal(dependencies.length, 0);
      effectSetup = setup;
    },

    clearTimeout(value) {
      cleared.push(value);
    }
  };

  vm.runInNewContext(
    effectSource,
    sandbox,
    { timeout: 3000 }
  );

  assert.equal(typeof effectSetup, "function");

  return {
    setup: effectSetup,
    requestIdRef,
    abortRef,
    timerRef,
    ownerRef,
    owner,
    timer,
    cleared
  };
}

test("E7-C unmount aborts pending analysis", () => {
  const world = createHarness();

  const controller = world.abortRef.current;
  const cleanup = world.setup();

  assert.equal(controller.signal.aborted, false);

  cleanup();

  assert.equal(controller.signal.aborted, true);
  assert.equal(world.abortRef.current, null);
  assert.equal(world.requestIdRef.current, 8);
});

test("E7-C unmount clears delayed result timer", () => {
  const world = createHarness();

  world.setup()();

  assert.equal(world.timerRef.current, null);
  assert.equal(world.cleared.length, 1);
  assert.equal(world.cleared[0], world.timer);
});

test("E7-C unmount invalidates intervention owner", () => {
  const world = createHarness();

  world.setup()();

  assert.notEqual(world.ownerRef.current, world.owner);
  assert.equal(world.ownerRef.current.analysis, null);
  assert.equal(world.ownerRef.current.view, null);
});

test("E7-C StrictMode effect replay does not abort new work", () => {
  const world = createHarness();

  // Simulate development StrictMode cleanup + setup.
  world.setup()();

  const secondController = new AbortController();
  const secondTimer = { id: "second-timer" };

  world.abortRef.current = secondController;
  world.timerRef.current = secondTimer;
  world.ownerRef.current = {
    analysis: { id: "analysis-B" },
    view: "results"
  };

  const secondCleanup = world.setup();

  assert.equal(secondController.signal.aborted, false);
  assert.equal(world.timerRef.current, secondTimer);

  secondCleanup();

  assert.equal(secondController.signal.aborted, true);
  assert.equal(world.timerRef.current, null);
  assert.equal(world.requestIdRef.current, 9);

  assert.deepEqual(
    world.cleared,
    [world.timer, secondTimer]
  );
});

test("E7-C stale pipeline continuation uses generation guard", () => {
  assert.match(
    source,
    /analysisRequestIdRef\.current === requestId\s*&&\s*!controller\.signal\.aborted/
  );
});
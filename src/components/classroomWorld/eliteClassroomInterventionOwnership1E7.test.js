import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import vm from "node:vm";
import test from "node:test";

const source = readFileSync(
  new URL("../../App.jsx", import.meta.url),
  "utf8"
);

const begin =
  "const handleAdjustIntervention = async (intervention, action) => {";

const end = "const handleUpdateMisconceptionStatus =";

const start = source.indexOf(begin);
const finish = source.indexOf(end, start);

assert.ok(start >= 0 && finish > start);

const handler = source.slice(start, finish);

test("E7-B: ownership guard exists before state mutation", () => {
  assert.match(source, /useLayoutEffect\(/);
  assert.match(source, /interventionSessionRef/);
  assert.match(handler, /const initiatingSession = interventionSessionRef\.current/);
  assert.match(
    handler,
    /interventionSessionRef\.current === initiatingSession/
  );
  assert.match(
    handler,
    /initiatingSession\.view === "results"/
  );

  assert.ok(
    handler.indexOf("interventionSessionRef.current === initiatingSession") <
    handler.indexOf("setActiveAnalysis(updatedResult)")
  );
});

function createWorld() {
  const A = {
    id: "analysis-A",
    interventions: [{
      interventionId: "IV-A",
      status: "pending"
    }]
  };

  const B = {
    id: "analysis-B",
    interventions: [{
      interventionId: "IV-B",
      status: "pending"
    }]
  };

  const originalA = A;
  const ownerA = { analysis: A, view: "results" };
  const ownerRef = { current: ownerA };

  const state = {
    active: A,
    saved: new Map([
      [A.id, A],
      [B.id, B]
    ]),
    errors: []
  };

  let release = null;

  const context = {
    activeAnalysis: A,
    interventionSessionRef: ownerRef,

    fetch(url) {
      assert.equal(url, "/api/intervention/adjust");

      return new Promise(resolve => {
        release = resolve;
      });
    },

    setActiveAnalysis(value) {
      state.active = value;
    },

    saveAnalysis(value) {
      state.saved.set(value.id, value);
    },

    console: {
      error(...args) {
        state.errors.push(args.join(" "));
      }
    }
  };

  vm.runInNewContext(
    handler + "\nglobalThis.__adjust = handleAdjustIntervention;",
    context,
    { timeout: 3000 }
  );

  return {
    state,
    A,
    B,
    originalA,
    ownerRef,

    start() {
      return context.__adjust(A.interventions[0], "approve");
    },

    selectB() {
      state.active = B;
      ownerRef.current = { analysis: B, view: "results" };
    },

    leaveResults() {
      ownerRef.current = { analysis: A, view: "overview" };
    },

    returnToA() {
      state.active = A;
      ownerRef.current = { analysis: A, view: "results" };
    },

    finish() {
      assert.equal(typeof release, "function");

      release({
        ok: true,
        json: async () => ({
          interventionId: "IV-A",
          status: "approved"
        })
      });
    }
  };
}

test("E7-B: current-session adjustment is retained", async () => {
  const w = createWorld();

  const task = w.start();
  w.finish();
  await task;

  assert.equal(w.state.active.id, "analysis-A");
  assert.equal(w.state.active.interventions[0].status, "approved");
  assert.equal(
    w.state.saved.get("analysis-A").interventions[0].status,
    "approved"
  );
  assert.equal(w.state.errors.length, 0);
});

test("E7-B: stale A response cannot replace B", async () => {
  const w = createWorld();

  const task = w.start();
  w.selectB();
  w.finish();
  await task;

  assert.equal(w.state.active.id, "analysis-B");
  assert.equal(
    w.state.saved.get("analysis-A").interventions[0].status,
    "pending"
  );
  assert.equal(
    w.state.saved.get("analysis-B").interventions[0].status,
    "pending"
  );
  assert.equal(w.state.errors.length, 0);
});

test("E7-B: leaving Results invalidates ownership", async () => {
  const w = createWorld();

  const task = w.start();
  w.leaveResults();
  w.finish();
  await task;

  assert.equal(w.state.active, w.originalA);
  assert.equal(
    w.state.saved.get("analysis-A").interventions[0].status,
    "pending"
  );
});

test("E7-B: A to B to A does not revive old request", async () => {
  const w = createWorld();

  const task = w.start();
  w.selectB();
  w.returnToA();
  w.finish();
  await task;

  assert.equal(w.state.active, w.originalA);
  assert.equal(
    w.state.saved.get("analysis-A").interventions[0].status,
    "pending"
  );
});
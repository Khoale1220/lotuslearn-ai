import test from "node:test";

import fs from "node:fs";
import path from "node:path";
import vm from "node:vm";
import assert from "node:assert/strict";
import { TextDecoder } from "node:util";

import { fileURLToPath } from "node:url";

const root = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
  "..",
  ".."
);

const app = fs.readFileSync(
  path.join(root, "src/App.jsx"), "utf8"
);

const session = fs.readFileSync(
  path.join(
    root,
    "src/components/classroomWorld/eliteClassroomBoardSessionV13.js"
  ),
  "utf8"
);

function extract(start, end) {
  const a = app.indexOf(start);
  const b = app.indexOf(end, a + start.length);

  assert.ok(a >= 0 && b > a,
    "SOURCE_CONTRACT_CHANGED: " + start);

  return app.slice(a, b);
}

assert.match(app, /analysisRequestIdRef/);
assert.match(app, /analysisAbortRef/);
assert.match(app, /analysisResultTimerRef/);
assert.match(app, /terminalCompleted/);

const source = [
  session.replace(/^export\s+/gm, ""),

  "const activeAnalysis = null;",

  extract(
    "  const analysisRequestIdRef = useRef(0);",
    "  const [, setLastTeacherIntervention]"
  ),

  extract(
    "  const saveAnalysis = (",
    "  const startPipelineAnalysis = async ("
  ),

  extract(
    "  const startPipelineAnalysis = async (",
    "  const handleQuickDemo = () => {"
  ),

  extract(
    "  const handleNavigate = (target) => {",
    "  const classroomIntelligenceStore = useMemo("
  ),

  "globalThis.__run = startPipelineAnalysis;",
  "globalThis.__navigate = handleNavigate;",
  "globalThis.__title = selectBoardTitleForAnalysis;"
].join("\n");

function createWorld() {
  const state = {
    activeAnalysis: null,
    pendingLessonBoardTitle: null,
    activeContext: null,
    rawSubmissions: [],
    savedAnalyses: [],
    savedSessions: [],
    cachedSubmissions: [],
    pipelineStage: 1,
    pipelineDetail: "",
    pipelineError: null,
    currentView: "overview"
  };

  const requests = [];
  const timers = new Map();
  let nextTimer = 0;

  const sandbox = {
    TextDecoder,
    AbortController,
    useRef(value) {
      return { current: value };
    },
    console: {
      warn() {},
      error() {}
    },
    setTimeout(callback) {
      const id = ++nextTimer;
      timers.set(id, callback);
      return id;
    },
    clearTimeout(id) {
      timers.delete(id);
    },
    fetch(url, init) {
      return new Promise(resolve => {
        requests.push({ url, init, resolve });
      });
    }
  };

  for (const key of Object.keys(state)) {
    const setter = "set" +
      key.charAt(0).toUpperCase() +
      key.slice(1);

    sandbox[setter] = value => {
      state[key] = typeof value === "function"
        ? value(state[key])
        : value;
    };
  }

  vm.runInNewContext("const useEffect = () => {};\n" + source, sandbox, {
    timeout: 3000
  });

  return {
    state,
    requests,
    timers,
    run: sandbox.__run,
    navigate: sandbox.__navigate,
    title: sandbox.__title,
    flushTimers() {
      const pending = [...timers.values()];
      timers.clear();

      for (const callback of pending) {
        callback();
      }
    }
  };
}

function result(label, marker = "original") {
  return {
    id: "analysis-" + label,
    marker,
    context: {
      lessonTitle: "Full lesson " + label
    },
    studentObservations: [],
    misconceptionClusters: [],
    interventions: []
  };
}

function begin(world, label, shortTitle) {
  const task = world.run(
    { lessonTitle: "Full lesson " + label },
    [{
      studentId: "SYNTHETIC-01",
      studentText: "Synthetic evidence only"
    }],
    { lessonBoardTitle: shortTitle }
  );

  const req = world.requests.at(-1);

  assert.equal(req.url, "/api/analyze-stream");
  assert.ok(req.init.signal);
  assert.equal(req.init.signal.aborted, false);

  return { task, req };
}

function streamResponse(results) {
  const events = results.map(item =>
    "event: complete\n" +
    "data: " + JSON.stringify(item) + "\n\n"
  ).join("");

  let sent = false;

  return {
    ok: true,
    body: {
      getReader() {
        return {
          async read() {
            if (sent) {
              return { done: true };
            }

            sent = true;

            return {
              done: false,
              value: Buffer.from(events, "utf8")
            };
          }
        };
      }
    }
  };
}

async function complete(run, results) {
  run.req.resolve(streamResponse(results));
  await run.task;
}

async function fail500(run) {
  run.req.resolve({
    ok: false,
    status: 500,
    json: async () => ({
      message: "Synthetic server failure"
    })
  });

  await run.task;
}

async function tests() {
  // F1: A succeeds, B fails.

  const w1 = createWorld();

  await complete(
    begin(w1, "A", "TITLE A"),
    [result("A")]
  );

  w1.flushTimers();

  await fail500(
    begin(w1, "B", "TITLE B")
  );

  assert.equal(
    w1.state.pipelineError,
    "Synthetic server failure"
  );

  assert.equal(w1.state.activeAnalysis.id, "analysis-A");

  assert.equal(
    w1.title(result("A"), w1.state.savedSessions),
    "TITLE A"
  );

  assert.equal(w1.state.savedSessions.length, 1);

  console.log("F1_HTTP500_ISOLATION=PASS");

  // F2: Retry B from actual captured retry state.

  const retryTask = w1.run(
    w1.state.activeContext,
    w1.state.rawSubmissions,
    {
      lessonBoardTitle: w1.state.pendingLessonBoardTitle
    }
  );

  const retry = {
    task: retryTask,
    req: w1.requests.at(-1)
  };

  await complete(retry, [result("B")]);
  w1.flushTimers();

  assert.equal(w1.state.activeAnalysis.id, "analysis-B");

  assert.equal(
    w1.title(result("B"), w1.state.savedSessions),
    "TITLE B"
  );

  assert.equal(
    w1.title(result("A"), w1.state.savedSessions),
    "TITLE A"
  );

  assert.equal(w1.state.savedSessions.length, 2);
  assert.equal(w1.state.pipelineError, null);

  console.log("F2_RETRY_B=PASS");

  // F3: Navigation invalidates a pending request.

  const w3 = createWorld();

  await complete(
    begin(w3, "A", "TITLE A"),
    [result("A")]
  );

  w3.flushTimers();

  const pendingB = begin(w3, "B", "TITLE B");

  w3.navigate("overview");

  assert.equal(pendingB.req.init.signal.aborted, true);

  await complete(pendingB, [result("B")]);

  w3.flushTimers();

  assert.equal(w3.state.currentView, "overview");
  assert.equal(w3.state.activeAnalysis.id, "analysis-A");
  assert.equal(w3.state.savedSessions.length, 1);

  assert.equal(
    w3.title(result("A"), w3.state.savedSessions),
    "TITLE A"
  );

  console.log("F3_CANCELLED_REQUEST_ISOLATION=PASS");

  // F4a: Duplicate SSE completion is ignored.

  const w4 = createWorld();

  await complete(
    begin(w4, "X", "TITLE X"),
    [
      result("X", "first"),
      result("X", "duplicate")
    ]
  );

  assert.equal(
    w4.state.activeAnalysis.marker,
    "first"
  );

  assert.equal(w4.state.savedSessions.length, 1);

  console.log("F4_DUPLICATE_SSE=PASS");

  // F4b: An older request finishes after a newer request.

  const w5 = createWorld();

  const oldC = begin(w5, "C", "TITLE C");
  const newD = begin(w5, "D", "TITLE D");

  assert.equal(oldC.req.init.signal.aborted, true);

  await complete(newD, [result("D")]);
  w5.flushTimers();

  await complete(oldC, [result("C")]);
  w5.flushTimers();

  assert.equal(w5.state.activeAnalysis.id, "analysis-D");
  assert.equal(w5.state.savedSessions.length, 1);

  assert.equal(
    w5.title(result("D"), w5.state.savedSessions),
    "TITLE D"
  );

  console.log("F4_OUT_OF_ORDER_COMPLETION=PASS");

  // F4c: A delayed error must not overwrite newer state.

  const w6 = createWorld();

  const oldE = begin(w6, "E", "TITLE E");
  const newF = begin(w6, "F", "TITLE F");

  await complete(newF, [result("F")]);
  w6.flushTimers();

  await fail500(oldE);

  assert.equal(w6.state.activeAnalysis.id, "analysis-F");
  assert.equal(w6.state.pipelineError, null);
  assert.equal(w6.state.savedSessions.length, 1);

  console.log("F4_STALE_ERROR_IGNORED=PASS");

  // Timer: completion navigation must be cancellable.

  const w7 = createWorld();

  await complete(
    begin(w7, "T", "TITLE T"),
    [result("T")]
  );

  assert.equal(w7.timers.size, 1);

  w7.navigate("overview");

  assert.equal(w7.timers.size, 0);

  w7.flushTimers();

  assert.equal(w7.state.currentView, "overview");

  console.log("STALE_RESULT_TIMER=PASS");

  // Fallback: an obsolete HTTP fallback cannot save B.

  const w8 = createWorld();

  await complete(
    begin(w8, "A", "TITLE A"),
    [result("A")]
  );

  w8.flushTimers();

  const fallbackB = begin(w8, "B", "TITLE B");

  fallbackB.req.resolve({
    ok: true,
    body: null
  });

  for (let i = 0; i < 30; i++) {
    if (w8.requests.length >= 3) break;
    await Promise.resolve();
  }

  assert.equal(w8.requests.length, 3);

  const fallbackRequest = w8.requests[2];

  assert.equal(fallbackRequest.url, "/api/analyze");

  assert.equal(
    fallbackRequest.init.signal,
    fallbackB.req.init.signal
  );

  w8.navigate("overview");

  assert.equal(
    fallbackRequest.init.signal.aborted,
    true
  );

  fallbackRequest.resolve({
    ok: true,
    json: async () => result("B")
  });

  await fallbackB.task;

  assert.equal(w8.state.activeAnalysis.id, "analysis-A");
  assert.equal(w8.state.savedSessions.length, 1);
  assert.equal(w8.state.currentView, "overview");

  console.log("STALE_HTTP_FALLBACK_ISOLATION=PASS");

  console.log(
    "TEST_SCOPE=EXTRACTED_APP_SOURCE_SYNTHETIC"
  );

  console.log("REAL_AI_REQUESTS_SENT=0");
  console.log("BROWSER_TESTED_IN_THIS_STEP=False");
  console.log("PRODUCTION_SOURCE_CHANGED=False");
}

test("Phase 1E.5 failure and retry isolation", tests);

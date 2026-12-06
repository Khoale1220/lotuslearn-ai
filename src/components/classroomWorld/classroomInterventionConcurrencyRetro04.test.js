import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";

import {
  createTeacherInterventionCommand,
  materializeTeacherIntervention
} from "./teacherInterventionCommand.js";

import {
  createIdleTeacherInterventionStatus,
  createPendingTeacherInterventionStatus,
  createSuccessTeacherInterventionStatus,
  createFailureTeacherInterventionStatus
} from "./teacherInterventionStatus.js";

import {
  TEACHER_INTERVENTION_ENDPOINT,
  persistTeacherInterventionCommand
} from "./teacherInterventionClient.js";

import {
  captureTeacherInterventionFeedbackTargetV53,
  createClassroomInterventionFeedbackV53
} from "./classroomInterventionFeedbackV53.js";

const appSource = readFileSync(
  new URL("../../App.jsx", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

const eliteSource = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

function extract(source, start, ending) {
  assert.equal(source.split(start).length - 1, 1);

  const index = source.indexOf(start);
  const end = source.indexOf(ending, index + start.length);

  assert.ok(index >= 0 && end > index);

  return source.slice(index, end + ending.length);
}

const appHandler = extract(
  appSource,
  "  const handleTeacherIntervention = (input) => {",
  "\n  };"
);

const eliteHandler = extract(
  eliteSource,
  "  function applySelectedIntervention() {",
  "\n  }"
);

const closeHandler = extract(
  eliteSource,
  "  function closeStudentHud() {",
  "\n  }"
);

const resetEffect = extract(
  eliteSource,
  '  useEffect(() => {\n    if (teacherInterventionStatus?.phase !== "pending") {',
  "\n  }, [teacherInterventionStatus]);"
);

function evaluate(source, bindings, result = "") {
  const fn = compileFunction(
    source + "\n" + result,
    Object.keys(bindings)
  );

  return fn(...Object.values(bindings));
}

const flush = () => new Promise(resolve => setImmediate(resolve));

const studentA = Object.freeze({
  studentKey: "student-a",
  displayLabel: "Synthetic A"
});

const studentB = Object.freeze({
  studentKey: "student-b",
  displayLabel: "Synthetic B"
});

const intent = student => Object.freeze({
  studentKey: student.studentKey,
  actionType: "probe_understanding"
});

function harness() {
  const ref = { current: null };
  const retryRef = { current: new Map() };

  const state = {
    status: createIdleTeacherInterventionStatus(),
    history: [],
    requests: [],
    last: null,
    failSynchronously: false
  };

  function fetchImpl(url, options) {
    assert.equal(url, TEACHER_INTERVENTION_ENDPOINT);
    assert.equal(options.method, "POST");

    assert.equal(
      options.headers["Content-Type"],
      "application/json"
    );

    return new Promise((resolve, reject) => {
      state.requests.push({
        payload: JSON.parse(options.body),
        resolve,
        reject
      });
    });
  }

  // Each invocation creates a new callback closure,
  // simulating a new App render with the same useRef.

  function renderApp() {
    return evaluate(
      appHandler,
      {
        teacherInterventionInFlightRef: ref,
        teacherInterventionRetryRef: retryRef,
        createTeacherInterventionCommand,
        materializeTeacherIntervention,
        createPendingTeacherInterventionStatus,
        createSuccessTeacherInterventionStatus,
        createFailureTeacherInterventionStatus,

        setLastTeacherIntervention(value) {
          state.last = value;
        },

        setTeacherInterventionStatus(value) {
          state.status = value;
          state.history.push(value.phase);
        },

        persistTeacherInterventionCommand(payload) {
          if (state.failSynchronously) {
            throw new Error("Synthetic synchronous transport failure");
          }

          return persistTeacherInterventionCommand(
            payload,
            { fetchImpl }
          );
        }
      },
      "return handleTeacherIntervention;"
    );
  }

  function respond(index, code = 201, payload) {
    if (payload === undefined) {
      assert.ok(code === 200 || code === 201,
        "Explicit failure payload required");
      payload = {
        ok: true,
        created: code === 201,
        intervention: state.requests[index].payload
      };
    }
    state.requests[index].resolve(
      new Response(JSON.stringify(payload), {
        status: code,
        headers: {
          "Content-Type": "application/json"
        }
      })
    );
  }

  return {
    state,
    ref,
    renderApp,
    handle: renderApp(),
    respond
  };
}

function eliteHarness(app, student = studentA) {
  const store = Object.freeze({
    has: key => key === student.studentKey,
    requireStudent: () => student
  });

  const submissionRef = { current: false };
  const selectedKeyRef = { current: student.studentKey };
  const intelligenceStoreRef = { current: store };

  const ui = {
    target: null,
    selectedKey: student.studentKey,
    error: "",
    emitted: []
  };

  function render(overrides = {}) {
    return evaluate(
      eliteHandler,
      {
        selectedStudent: student,
        pending: app.state.status.phase === "pending",
        submissionRef,
        selectedKeyRef,
        intelligenceStoreRef,
        intelligenceStore: store,

        captureTeacherInterventionFeedbackTargetV53,

        setFeedbackTarget(value) {
          ui.target = value;
        },

        setInterventionError(value) {
          ui.error = value;
        },

        onTeacherIntervention(value) {
          ui.emitted.push(value);
          return app.handle(value);
        },

        ...overrides
      },
      "return applySelectedIntervention;"
    );
  }

  function feedback() {
    if (!ui.target) return null;

    return createClassroomInterventionFeedbackV53({
      status: app.state.status,
      selectedStudent: student,
      target: ui.target
    });
  }

  function synchronize() {
    evaluate(resetEffect, {
      teacherInterventionStatus: app.state.status,
      submissionRef,
      useEffect(callback) {
        callback();
      }
    });
  }

  function close() {
    evaluate(
      closeHandler,
      {
        selectedKeyRef,

        setSelectedStudentKey(value) {
          ui.selectedKey = value;
        },

        setFeedbackTarget(value) {
          ui.target = value;
        },

        setInterventionError(value) {
          ui.error = value;
        }
      },
      "return closeStudentHud;"
    )();
  }

  return {
    ui,
    render,
    feedback,
    synchronize,
    close,
    submissionRef,
    selectedKeyRef,
    intelligenceStoreRef
  };
}

test("App rejects concurrent calls across old and new render closures", async () => {
  const h = harness();

  const first = h.handle(intent(studentA));

  assert.equal(h.state.requests.length, 1);
  assert.equal(h.ref.current, first);
  assert.equal(h.state.status.phase, "pending");

  assert.deepEqual(
    h.state.requests[0].payload,
    JSON.parse(JSON.stringify(first))
  );

  assert.throws(
    () => h.handle(intent(studentB)),
    /already being saved/
  );

  const newRender = h.renderApp();

  assert.throws(
    () => newRender(intent(studentB)),
    /already being saved/
  );

  assert.equal(h.state.requests.length, 1);
  assert.equal(h.state.last, first);
  assert.equal(h.ref.current, first);
  assert.deepEqual(h.state.history, ["pending"]);

  h.respond(0);
  await flush();

  assert.equal(h.state.status.phase, "success");
  assert.equal(h.ref.current, null);

  const second = newRender(intent(studentB));

  assert.notEqual(second, first);
  assert.notEqual(second.interventionKey, first.interventionKey);
  assert.equal(h.state.requests.length, 2);
  assert.equal(h.state.last, second);

  h.respond(1);
  await flush();

  assert.deepEqual(h.state.history, [
    "pending", "success", "pending", "success"
  ]);

  assert.equal(h.ref.current, null);
});

test("Late completion cannot overwrite a different request owner", async () => {
  const h = harness();

  h.handle(intent(studentA));

  // Adversarial ownership replacement.
  // Normal production code cannot acquire a second
  // owner while the first is pending.

  const replacementOwner = Object.freeze({
    syntheticOwner: true
  });

  h.ref.current = replacementOwner;

  const previousStatus = h.state.status;

  h.state.requests[0].reject(
    new Error("Synthetic late failure")
  );

  await flush();

  assert.equal(h.ref.current, replacementOwner);
  assert.equal(h.state.status, previousStatus);
  assert.deepEqual(h.state.history, ["pending"]);

  h.ref.current = null;

  h.handle(intent(studentB));
  h.respond(1);

  await flush();

  assert.equal(h.state.status.phase, "success");
  assert.equal(h.ref.current, null);
});

test("HTTP conflict is sanitized and releases the single-flight lock", async () => {
  const h = harness();

  h.handle(intent(studentA));

  h.respond(0, 409, {
    error: {
      code: "INTERVENTION_CONFLICT",
      message: "PRIVATE_SYNTHETIC_DIAGNOSTIC"
    }
  });

  await flush();

  assert.equal(h.state.status.phase, "conflict");
  assert.equal(h.ref.current, null);

  assert.ok(
    !JSON.stringify(h.state.status)
      .includes("PRIVATE_SYNTHETIC_DIAGNOSTIC")
  );

  h.handle(intent(studentA));
  h.respond(1);

  await flush();

  assert.equal(h.state.status.phase, "success");
  assert.equal(h.ref.current, null);
});

test("Network failure releases the lock and allows a successful retry", async () => {
  const h = harness();

  h.handle(intent(studentA));

  h.state.requests[0].reject(
    new Error("PRIVATE_NETWORK_DIAGNOSTIC")
  );

  await flush();

  assert.equal(h.state.status.phase, "error");
  assert.equal(h.ref.current, null);

  assert.ok(
    !JSON.stringify(h.state.status)
      .includes("PRIVATE_NETWORK_DIAGNOSTIC")
  );

  h.handle(intent(studentA));
  h.respond(1);

  await flush();

  assert.equal(h.state.status.phase, "success");
  assert.equal(h.ref.current, null);
});

test("Invalid intent does not acquire the request lock", async () => {
  const h = harness();

  assert.throws(
    () => h.handle({
      studentKey: "student-a",
      actionType: "unsupported_action"
    }),
    TypeError
  );

  assert.equal(h.ref.current, null);
  assert.equal(h.state.status.phase, "idle");
  assert.equal(h.state.requests.length, 0);

  h.handle(intent(studentA));
  h.respond(0);

  await flush();

  assert.equal(h.state.status.phase, "success");
});

test("Synchronous transport failure cannot strand the App lock", async () => {
  const h = harness();

  h.state.failSynchronously = true;

  h.handle(intent(studentA));

  assert.equal(h.state.status.phase, "error");
  assert.equal(h.ref.current, null);
  assert.equal(h.state.requests.length, 0);

  h.state.failSynchronously = false;

  h.handle(intent(studentA));
  h.respond(0);

  await flush();

  assert.equal(h.state.status.phase, "success");
  assert.equal(h.ref.current, null);
});

test("Actual Elite handler sends exactly one canonical command and displays success", async () => {
  const h = harness();
  const elite = eliteHarness(h);

  const apply = elite.render();

  apply();
  apply();
  apply();

  assert.equal(h.state.requests.length, 1);
  assert.deepEqual(elite.ui.emitted, [intent(studentA)]);
  assert.ok(Object.isFrozen(elite.ui.emitted[0]));

  assert.equal(elite.feedback().phase, "pending");
  assert.equal(elite.feedback().studentKey, studentA.studentKey);

  elite.render()();

  assert.equal(h.state.requests.length, 1);

  h.respond(0);
  await flush();

  elite.synchronize();

  assert.equal(elite.submissionRef.current, false);
  assert.equal(elite.feedback().phase, "success");
  assert.equal(elite.feedback().studentKey, studentA.studentKey);
  assert.equal(elite.feedback().title, "INTERVENTION APPLIED");
});

test("Elite rejects stale selections, stale stores and missing callbacks", () => {
  const h = harness();

  const a = eliteHarness(h);
  const staleSelection = a.render();

  a.selectedKeyRef.current = studentB.studentKey;
  staleSelection();

  const b = eliteHarness(h);
  const staleStore = b.render();

  b.intelligenceStoreRef.current = {};
  staleStore();

  const c = eliteHarness(h);

  c.render({ onTeacherIntervention: null })();

  assert.equal(h.state.requests.length, 0);
  assert.equal(h.ref.current, null);
});

test("App rejects a stale Elite render without projecting incorrect feedback", async () => {
  const h = harness();

  const eliteA = eliteHarness(h, studentA);
  const eliteB = eliteHarness(h, studentB);

  // Both callbacks captured idle status before
  // the first request started.

  const applyA = eliteA.render();
  const applyB = eliteB.render();

  applyA();
  applyB();

  assert.equal(h.state.requests.length, 1);
  assert.equal(h.state.status.phase, "pending");
  assert.equal(h.state.last.studentKey, studentA.studentKey);

  assert.equal(eliteB.ui.target, null);
  assert.equal(eliteB.feedback(), null);
  assert.equal(eliteB.submissionRef.current, false);
  assert.ok(eliteB.ui.error.length > 0);

  h.respond(0);
  await flush();

  eliteA.synchronize();

  assert.equal(eliteA.feedback().phase, "success");
  assert.equal(eliteB.feedback(), null);
});

test("Closing the HUD does not cancel persistence or leak feedback", async () => {
  const h = harness();
  const elite = eliteHarness(h);

  const apply = elite.render();

  apply();
  elite.close();

  assert.equal(elite.ui.target, null);
  assert.equal(elite.selectedKeyRef.current, null);

  assert.notEqual(h.ref.current, null);
  assert.equal(h.state.requests.length, 1);

  h.respond(0);
  await flush();

  elite.synchronize();

  assert.equal(h.state.status.phase, "success");
  assert.equal(h.ref.current, null);
  assert.equal(elite.feedback(), null);

  apply();

  assert.equal(h.state.requests.length, 1);
});

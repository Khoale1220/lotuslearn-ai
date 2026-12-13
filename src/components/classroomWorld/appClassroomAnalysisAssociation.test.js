
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";

import {
  createTeacherInterventionCommand,
  materializeTeacherIntervention
} from "./teacherInterventionCommand.js";

import {
  createPendingTeacherInterventionStatus,
  createSuccessTeacherInterventionStatus,
  createFailureTeacherInterventionStatus
} from "./teacherInterventionStatus.js";

import {
  validateTeacherInterventionPayload
} from "../../../server/validation/teacherInterventionValidation.js";

const source = readFileSync(
  new URL("../../App.jsx", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

function extract(name) {
  const marker = "  const " + name + " = (input) => {";
  assert.equal(source.split(marker).length, 2);

  const first = source.indexOf(marker);
  const last = source.indexOf("\n  };", first);

  assert.ok(first >= 0 && last > first);

  return source.slice(first, last + "\n  };".length);
}

const core = extract("handleTeacherIntervention");
const wrapper = extract("handleClassroomTeacherIntervention");

const intent = Object.freeze({
  studentKey: "student-04",
  actionType: "probe_understanding"
});

const flush = () => new Promise(resolve => setImmediate(resolve));

function harness() {
  const requests = [];
  const statuses = [];

  const owner = { current: null };
  const inFlight = { current: null };
  const retry = { current: new Map() };

  const roster = new Set(["student-04", "student-05"]);

  function render(analysis, options = {}) {
    const view = options.view ?? "classroom-world";

    if (!options.keepOwner) {
      owner.current = {
        analysis,
        view
      };
    }

    const bindings = {
      activeAnalysis: analysis,
      currentView: view,
      interventionSessionRef: owner,
      classroomIntelligenceStore: roster,

      teacherInterventionInFlightRef: inFlight,
      teacherInterventionRetryRef: retry,

      createTeacherInterventionCommand,
      materializeTeacherIntervention,

      createPendingTeacherInterventionStatus,
      createSuccessTeacherInterventionStatus,
      createFailureTeacherInterventionStatus,

      setLastTeacherIntervention() {},

      setTeacherInterventionStatus(value) {
        statuses.push(value.phase);
      },

      persistTeacherInterventionCommand(wire) {
        const canonical =
          validateTeacherInterventionPayload(wire);

        return new Promise((resolve, reject) => {
          requests.push({
            wire,
            canonical,
            resolve,
            reject
          });
        });
      }
    };

    const factory = compileFunction(
      core + "\n" + wrapper +
      "\nreturn handleClassroomTeacherIntervention;",
      Object.keys(bindings)
    );

    return factory(...Object.values(bindings));
  }

  return {
    render,
    requests,
    statuses,
    owner,
    retry,
    inFlight
  };
}

test("Active analysis reaches canonical server contract", async () => {
  const h = harness();

  const submit = h.render({ id: "analysis-qa-a" });

  const intervention = submit(intent);

  assert.equal(h.requests.length, 1);

  assert.deepEqual(intervention.provenance, {
    source: "classroom-world",
    analysisKey: "analysis-qa-a"
  });

  assert.equal(
    h.requests[0].canonical.analysisKey,
    "analysis-qa-a"
  );

  assert.equal(
    h.requests[0].canonical.studentKey,
    "student-04"
  );

  assert.deepEqual(h.statuses, ["pending"]);

  h.requests[0].resolve({});
  await flush();

  assert.deepEqual(h.statuses, ["pending", "success"]);
  assert.equal(h.inFlight.current, null);
});

test("Missing active analysis cannot dispatch", () => {
  const h = harness();

  assert.throws(
    () => h.render(null)(intent),
    /Active classroom analysis is required/
  );

  assert.equal(h.requests.length, 0);
});

test("Invalid analysis identifiers cannot dispatch", () => {
  const h = harness();

  for (const id of [
    "", " ", " analysis-qa-a ", null, 42,
    "x".repeat(161)
  ]) {
    assert.throws(
      () => h.render({ id })(intent),
      /Active classroom analysis is required/
    );
  }

  assert.equal(h.requests.length, 0);
});

test("Non-classroom view cannot dispatch", () => {
  const h = harness();

  const submit = h.render(
    { id: "analysis-qa-a" },
    { view: "overview" }
  );

  assert.throws(
    () => submit(intent),
    /Active classroom analysis is required/
  );

  assert.equal(h.requests.length, 0);
});

test("Stale callback after session change cannot dispatch", () => {
  const h = harness();

  const stale = h.render({ id: "analysis-qa-a" });

  h.render({ id: "analysis-qa-b" });

  assert.throws(
    () => stale(intent),
    /Active classroom analysis is required/
  );

  assert.equal(h.requests.length, 0);
});

test("Conflicting caller analysis identity is rejected", () => {
  const h = harness();

  const submit = h.render({ id: "analysis-qa-a" });

  assert.throws(
    () => submit({
      ...intent,
      analysisKey: "analysis-qa-b"
    }),
    /does not match the active session/
  );

  assert.equal(h.requests.length, 0);
});

test("Student outside active roster cannot dispatch", () => {
  const h = harness();

  const submit = h.render({ id: "analysis-qa-a" });

  assert.throws(
    () => submit({
      ...intent,
      studentKey: "student-99"
    }),
    /not in the active classroom roster/
  );

  assert.equal(h.requests.length, 0);
});

test("Unexpected raw payload field remains rejected", () => {
  const h = harness();

  const submit = h.render({ id: "analysis-qa-a" });

  assert.throws(
    () => submit({
      ...intent,
      rawSubmission: "synthetic-private-canary"
    }),
    /Unsupported/
  );

  assert.equal(h.requests.length, 0);
});

test("Failed A retry remains isolated from same student in B", async () => {
  const h = harness();

  const a = { id: "analysis-qa-a" };
  const b = { id: "analysis-qa-b" };

  const firstA = h.render(a)(intent);

  h.requests[0].reject(new Error("Synthetic failure"));

  await flush();

  assert.equal(h.inFlight.current, null);
  assert.equal(h.retry.current.size, 1);

  const firstB = h.render(b)(intent);

  assert.notEqual(
    firstA.interventionKey,
    firstB.interventionKey
  );

  assert.equal(
    firstB.provenance.analysisKey,
    "analysis-qa-b"
  );

  h.requests[1].resolve({});

  await flush();

  assert.equal(h.retry.current.size, 1);

  const retryA = h.render(a)(intent);

  assert.deepEqual(retryA, firstA);

  assert.deepEqual(
    h.requests[2].wire,
    h.requests[0].wire
  );

  h.requests[2].resolve({});

  await flush();

  assert.equal(h.retry.current.size, 0);
  assert.equal(h.inFlight.current, null);

  assert.deepEqual(
    h.requests.map(x => x.canonical.analysisKey),
    [
      "analysis-qa-a",
      "analysis-qa-b",
      "analysis-qa-a"
    ]
  );
});

test("Exactly one Elite route uses association guard", () => {
  const elements = source.match(
    /<EliteClassroomPreviewWorld\b[^<>]*?\/>/gu
  ) ?? [];

  assert.equal(elements.length, 1);

  assert.match(
    elements[0],
    /onTeacherIntervention=\{handleClassroomTeacherIntervention\}/
  );

  assert.doesNotMatch(
    elements[0],
    /onTeacherIntervention=\{handleTeacherIntervention\}/
  );
});

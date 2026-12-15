import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";

const worldSource = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
);

const appSource = readFileSync(
  new URL("../../App.jsx", import.meta.url),
  "utf8"
);

const matches = [
  ...worldSource.matchAll(
    /^  function applySelectedIntervention\(\) \{\r?\n[\s\S]*?^  \}/gm
  )
];

assert.equal(
  matches.length,
  1,
  "One actual teacher action handler required"
);

const handlerSource = matches[0][0];

function harness(overrides = {}) {
  const calls = [];
  const errors = [];
  const feedback = [];
  const store = {};

  const student = {
    studentKey: "student-synthetic",
    displayLabel: "Synthetic"
  };

  const refs = {
    selectedKeyRef: { current: student.studentKey },
    intelligenceStoreRef: { current: store },
    submissionRef: { current: false }
  };

  const context = {
    selectedStudent: student,
    pending: false,
    ...refs,
    intelligenceStore: store,

    onTeacherIntervention: command =>
      calls.push(command),

    setInterventionError: error =>
      errors.push(error),

    setFeedbackTarget: target =>
      feedback.push(target),

    captureTeacherInterventionFeedbackTargetV53:
      record => ({ studentKey: record.studentKey }),

    ...overrides
  };

  const factory = compileFunction(
    handlerSource + "\nreturn applySelectedIntervention;",
    Object.keys(context)
  );

  return {
    run: factory(...Object.values(context)),
    calls,
    errors,
    feedback,
    context
  };
}

test("Elite accepts the optional canonical callback prop", () => {
  assert.match(
    worldSource,
    /onTeacherIntervention\s*=\s*null/
  );
});

test("One explicit action emits exactly one frozen minimal command", () => {
  const h = harness();

  h.run();

  assert.equal(h.calls.length, 1);

  assert.deepEqual(h.calls[0], {
    studentKey: "student-synthetic",
    actionType: "probe_understanding"
  });

  assert.ok(Object.isFrozen(h.calls[0]));

  assert.deepEqual(h.feedback, [
    { studentKey: "student-synthetic" }
  ]);

  assert.equal(h.context.submissionRef.current, true);
  assert.deepEqual(h.errors, [""]);
});

test("No callback or selected student means no side effects", () => {
  for (const overrides of [
    { onTeacherIntervention: null },
    { selectedStudent: null }
  ]) {
    const h = harness(overrides);

    h.run();

    assert.deepEqual(h.calls, []);
    assert.deepEqual(h.errors, []);
    assert.deepEqual(h.feedback, []);
    assert.equal(h.context.submissionRef.current, false);
  }
});

test("Pending and already-submitted actions cannot emit", () => {
  for (const overrides of [
    { pending: true },
    { submissionRef: { current: true } }
  ]) {
    const h = harness(overrides);

    h.run();

    assert.deepEqual(h.calls, []);
    assert.deepEqual(h.feedback, []);
  }
});

test("Stale selection and stale intelligence store cannot emit", () => {
  for (const overrides of [
    { selectedKeyRef: { current: "other" } },
    { intelligenceStoreRef: { current: {} } }
  ]) {
    const h = harness(overrides);

    h.run();

    assert.deepEqual(h.calls, []);
    assert.deepEqual(h.feedback, []);
    assert.equal(h.context.submissionRef.current, false);
  }
});

test("Reentrant and repeated clicks remain single-flight", () => {
  const commands = [];
  let h;

  h = harness({
    onTeacherIntervention(command) {
      commands.push(command);
      h.run();
    }
  });

  h.run();
  h.run();

  assert.equal(commands.length, 1);
  assert.equal(h.feedback.length, 1);
});

test("Synchronous callback failure clears submission and feedback", () => {
  const h = harness({
    onTeacherIntervention() {
      throw new Error("synthetic");
    }
  });

  h.run();

  assert.equal(h.context.submissionRef.current, false);
  assert.equal(h.feedback.at(-1), null);

  assert.match(
    h.errors.at(-1),
    /could not be submitted/i
  );
});

test("World does not own command materialization or persistence", () => {
  assert.doesNotMatch(
    worldSource,
    /materializeTeacherIntervention|createTeacherInterventionCommand|teacherInterventionContract|teacherInterventionCommand\.js|persistTeacherInterventionCommand/
  );
});

test("Intervention action does not own identity or timestamp generation", () => {
  assert.doesNotMatch(
    handlerSource,
    /randomUUID|Date\.now|new Date\s*\(/
  );
});

test("World remains network free and excludes raw student surfaces", () => {
  assert.doesNotMatch(
    worldSource,
    /\bfetch\s*\(|\baxios\b|XMLHttpRequest/
  );

  for (const field of [
    "rawSubmission",
    "rawSubmissions",
    "studentName",
    "email",
    "rawAnalysis"
  ]) {
    assert.equal(
      worldSource.includes(field),
      false,
      field
    );
  }
});

test("App connects the canonical callback exactly once", () => {
  assert.doesNotMatch(
    appSource,
    /<ClassroomWorld\b/u
  );

  const elements =
    appSource.match(
      /<EliteClassroomPreviewWorld\b[^<>]*?\/>/gu
    ) ?? [];

  assert.equal(elements.length, 1);

  assert.equal(
    (elements[0].match(
      /\bonTeacherIntervention\s*=/gu
    ) ?? []).length,
    1
  );

  assert.equal(
    (elements[0].match(
      /onTeacherIntervention=\{handleClassroomTeacherIntervention\}/gu
    ) ?? []).length,
    1
  );
});

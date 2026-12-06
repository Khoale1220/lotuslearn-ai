import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

import {
  captureTeacherInterventionFeedbackTargetV53 as capture,
  createClassroomInterventionFeedbackV53 as feedback
} from "./classroomInterventionFeedbackV53.js";

const read = name =>
  readFileSync(new URL(name, import.meta.url), "utf8");

const world = read("./EliteClassroomPreviewWorld.jsx");
const moduleSource = read("./classroomInterventionFeedbackV53.js");
const css = read("./classroomWorld.css");

const a = Object.freeze({
  studentKey: "synthetic-a",
  safeLabel: "Student A"
});

const b = Object.freeze({
  studentKey: "synthetic-b",
  safeLabel: "Student B"
});

const target = capture(a);

test("Feedback capture preserves immutable minimal identity", () => {
  assert.deepEqual(target, {
    studentKey: a.studentKey,
    label: a.safeLabel
  });

  assert.ok(Object.isFrozen(target));
  assert.equal(capture(null), null);
  assert.equal(capture({ studentKey: " " }), null);
});

test("Actual feedback supports all four accessible request phases", () => {
  for (const [phase, role, ariaLive, title] of [
    ["pending", "status", "polite", "INTERVENTION IN PROGRESS"],
    ["success", "status", "polite", "INTERVENTION APPLIED"],
    ["conflict", "alert", "assertive", "INTERVENTION NEEDS REVIEW"],
    ["error", "alert", "assertive", "INTERVENTION FAILED"]
  ]) {
    const result = feedback({
      status: { phase },
      selectedStudent: a,
      target
    });

    assert.equal(result.phase, phase);
    assert.equal(result.role, role);
    assert.equal(result.ariaLive, ariaLive);
    assert.equal(result.title, title);
    assert.equal(result.studentKey, a.studentKey);
    assert.equal(result.studentLabel, a.safeLabel);
    assert.ok(Object.isFrozen(result));
    assert.ok(result.detail.length > 0);
  }
});

test("Feedback cannot appear on another student's HUD", () => {
  for (const phase of [
    "pending", "success", "conflict", "error"
  ]) {
    assert.equal(
      feedback({
        status: { phase },
        selectedStudent: b,
        target
      }),
      null
    );
  }
});

test("Missing selection, missing target and unknown phase fail closed", () => {
  for (const options of [
    { status: { phase: "success" }, selectedStudent: null, target },
    { status: { phase: "success" }, selectedStudent: a, target: null },
    { status: { phase: "unknown" }, selectedStudent: a, target },
    { status: null, selectedStudent: a, target }
  ]) {
    assert.equal(feedback(options), null);
  }
});

test("Production captures target before issuing explicit intervention", () => {
  const start = world.indexOf(
    "function applySelectedIntervention()"
  );

  assert.ok(start >= 0);

  const captureIndex = world.indexOf(
    "captureTeacherInterventionFeedbackTargetV53(selectedStudent)",
    start
  );

  const callbackIndex = world.indexOf(
    "onTeacherIntervention(Object.freeze(",
    start
  );

  assert.ok(captureIndex > start);
  assert.ok(callbackIndex > captureIndex);
});

test("Production projects App-owned status through correlated feedback", () => {
  assert.match(
    world,
    /createClassroomInterventionFeedbackV53\(\{\s*status: teacherInterventionStatus,\s*selectedStudent,\s*target: feedbackTarget\s*\}\)/
  );

  for (const value of [
    'role={interventionFeedback.role}',
    'aria-live={interventionFeedback.ariaLive}',
    'data-phase={interventionFeedback.phase}',
    '{interventionFeedback.title}',
    '{interventionFeedback.detail}'
  ]) {
    assert.ok(world.includes(value), value);
  }

  assert.equal(
    world.split(
      'className="classroom-world__teacher-intervention-status"'
    ).length - 1,
    1
  );
});

test("V53 remains a presentation-only module", () => {
  for (const forbidden of [
    "fetch(",
    "XMLHttpRequest",
    "WebSocket",
    "persistTeacherIntervention",
    "/api/teacher-interventions",
    "new THREE.",
    "Raycaster",
    "setTimeout(",
    "setInterval("
  ]) {
    assert.ok(
      !moduleSource.includes(forbidden),
      forbidden
    );
  }
});

test("Retained feedback CSS distinguishes request phases", () => {
  for (const phase of [
    "pending", "success", "conflict", "error"
  ]) {
    assert.ok(
      css.includes(
        '.classroom-world__teacher-intervention-status[data-phase="' +
        phase +
        '"]'
      ),
      phase
    );
  }
});

test("Privacy: internal studentKey is not exposed as a feedback DOM attribute", () => {
  assert.doesNotMatch(
    world,
    /data-student-key=\{interventionFeedback\.studentKey\}/
  );
});
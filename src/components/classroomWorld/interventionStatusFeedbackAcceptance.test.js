import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const read = name =>
  readFileSync(new URL(name, import.meta.url), "utf8");

const app = read("../../App.jsx");
const world = read("./EliteClassroomPreviewWorld.jsx");
const status = read("./teacherInterventionStatus.js");
const css = read("./classroomWorld.css");

test("App owns canonical intervention request lifecycle", () => {
  for (const name of [
    "teacherInterventionStatus",
    "setTeacherInterventionStatus",
    "createPendingTeacherInterventionStatus",
    "createSuccessTeacherInterventionStatus",
    "createFailureTeacherInterventionStatus"
  ]) {
    assert.ok(app.includes(name), name);
  }
});

test("Existing synchronous orchestrator remains intact", () => {
  assert.match(
    app,
    /onTeacherIntervention=\{handleClassroomTeacherIntervention\}/
  );

  assert.doesNotMatch(
    app,
    /handleTeacherIntervention\s*=\s*async/
  );
});

test("App provides status to the active Elite runtime", () => {
  const elements = app.match(
    /<EliteClassroomPreviewWorld\b[^<>]*?\/>/gu
  ) ?? [];

  assert.equal(elements.length, 1);

  assert.match(
    elements[0],
    /teacherInterventionStatus=\{teacherInterventionStatus\}/
  );
});

test("Pending state disables the control and guards the handler", () => {
  assert.match(
    world,
    /const pending = teacherInterventionStatus\?\.phase === "pending"/
  );

  assert.match(world, /disabled=\{pending\}/);
  assert.match(world, /aria-busy=\{pending\}/);
  assert.match(world, /SAVING\.\.\./);

  assert.match(
    world,
    /!selectedStudent\s*\|\|\s*pending\s*\|\|\s*submissionRef\.current/
  );
});

test("Intervention feedback exposes accessible phase-specific metadata", () => {
  assert.match(
    world,
    /role=\{interventionFeedback\.role\}/
  );

  assert.match(
    world,
    /aria-live=\{interventionFeedback\.ariaLive\}/
  );

  assert.match(world, /aria-atomic="true"/);
  assert.match(world, /role="alert"/);
});

test("Elite remains network and persistence free", () => {
  assert.doesNotMatch(
    world,
    /\bfetch\s*\(|\baxios\b|XMLHttpRequest|postgresql:\/\//
  );
});

test("Status model retains established sanitized messages", () => {
  for (const value of [
    "INTERVENTION SAVED",
    "INTERVENTION CONFLICT",
    "INTERVENTION FAILED"
  ]) {
    assert.ok(status.includes(value), value);
  }

  assert.doesNotMatch(status, /error\?\.message/);
});

test("Intervention status retains pixel presentation", () => {
  assert.match(
    css,
    /\.classroom-world__teacher-intervention-status/
  );

  assert.match(css, /image-rendering:\s*pixelated/);
});

test("Terminal status releases the synchronous submission guard", () => {
  assert.match(
    world,
    /if \(teacherInterventionStatus\?\.phase !== "pending"\) \{\s*submissionRef\.current = false;/
  );
});

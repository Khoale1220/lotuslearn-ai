import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";
import * as React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { transformSync } from "esbuild";

import {
  captureTeacherInterventionFeedbackTargetV53,
  createClassroomInterventionFeedbackV53
} from "./classroomInterventionFeedbackV53.js";

import {
  createPendingTeacherInterventionStatus,
  createSuccessTeacherInterventionStatus,
  createFailureTeacherInterventionStatus
} from "./teacherInterventionStatus.js";

const world = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
);

const marker = "{interventionFeedback && (";

assert.equal(world.split(marker).length - 1, 1);

const start = world.indexOf(marker) + marker.length;
const end = world.indexOf("\n              )}", start);

assert.ok(end > start);

const fragment = world.slice(start, end);

const compiled = transformSync(
  "function renderFeedback(interventionFeedback) {" +
  "return interventionFeedback && (" +
  fragment +
  ");}",
  {
    loader: "jsx",
    jsx: "transform",
    jsxFactory: "React.createElement",
    jsxFragment: "React.Fragment"
  }
).code;

const renderFeedback = compileFunction(
  compiled + "\nreturn renderFeedback;",
  ["React"]
)(React);

const student = Object.freeze({
  studentKey: "student-synthetic",
  displayLabel: "Synthetic Student"
});

const target =
  captureTeacherInterventionFeedbackTargetV53(student);

function render(status, selected = student) {
  const feedback =
    createClassroomInterventionFeedbackV53({
      status,
      selectedStudent: selected,
      target
    });

  return renderToStaticMarkup(
    renderFeedback(feedback)
  );
}

function count(text, value) {
  return text.split(value).length - 1;
}

test("Error feedback renders its identical message once", () => {
  const html = render(
    createFailureTeacherInterventionStatus({
      status: 500,
      message: "private diagnostic detail"
    })
  );

  assert.equal(count(html, "INTERVENTION FAILED"), 1);
  assert.match(html, /role="alert"/);
  assert.match(html, /aria-live="assertive"/);
  assert.match(html, /data-phase="error"/);
  assert.doesNotMatch(html, /private diagnostic detail/);
});

test("Success feedback preserves distinct title and detail", () => {
  const html = render(
    createSuccessTeacherInterventionStatus()
  );

  assert.equal(count(html, "INTERVENTION APPLIED"), 1);
  assert.equal(count(html, "INTERVENTION SAVED"), 1);
  assert.match(html, /role="status"/);
  assert.match(html, /data-phase="success"/);
  assert.doesNotMatch(html, /data-student-key=/);
  assert.doesNotMatch(html, /student-synthetic/);
});

test("Pending feedback preserves saving state", () => {
  const html = render(
    createPendingTeacherInterventionStatus()
  );

  assert.equal(count(html, "INTERVENTION IN PROGRESS"), 1);
  assert.equal(count(html, "SAVING INTERVENTION..."), 1);
  assert.match(html, /aria-live="polite"/);
  assert.match(html, /data-phase="pending"/);
});

test("Conflict feedback preserves review details", () => {
  const html = render(
    createFailureTeacherInterventionStatus({
      status: 409
    })
  );

  assert.equal(count(html, "INTERVENTION NEEDS REVIEW"), 1);
  assert.equal(count(html, "INTERVENTION CONFLICT"), 1);
  assert.match(html, /role="alert"/);
  assert.match(html, /data-phase="conflict"/);
});

test("Feedback never leaks into another student HUD", () => {
  const html = render(
    createSuccessTeacherInterventionStatus(),
    {
      studentKey: "different-student",
      displayLabel: "Different Student"
    }
  );

  assert.equal(html, "");
});

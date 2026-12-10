import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  normalizeBoardSessionTitle,
  selectBoardTitleForAnalysis,
  upsertBoardSession
} from "./eliteClassroomBoardSessionV13.js";

const first = {
  id: "analysis-A",
  context: { lessonTitle: "Full lesson A" }
};

const second = {
  id: "analysis-B",
  context: { lessonTitle: "Full lesson B" }
};

function session(result) {
  return {
    result,
    sanitizedSubmissions: [],
    savedAt: "2026-12-06T00:00:00.000Z"
  };
}

test("optional short title never changes the academic title", () => {
  assert.equal(normalizeBoardSessionTitle(" GRAMMAR REVIEW "), "GRAMMAR REVIEW");
  assert.equal(normalizeBoardSessionTitle("   "), null);
  assert.equal(normalizeBoardSessionTitle(123), null);
  assert.equal(first.context.lessonTitle, "Full lesson A");
});

test("pending B must not change the active board belonging to A", () => {
  const saved = upsertBoardSession([], session(first), "TITLE A");
  const pendingB = normalizeBoardSessionTitle("TITLE B");

  assert.equal(pendingB, "TITLE B");
  assert.equal(selectBoardTitleForAnalysis(first, saved), "TITLE A");
});

test("completed B and session switching restore correct titles", () => {
  let saved = upsertBoardSession([], session(first), "TITLE A");
  saved = upsertBoardSession(saved, session(second), "TITLE B");

  assert.equal(selectBoardTitleForAnalysis(second, saved), "TITLE B");
  assert.equal(selectBoardTitleForAnalysis(first, saved), "TITLE A");
  assert.equal(saved.length, 2);
});

test("legacy sessions fall back to full titles", () => {
  assert.equal(selectBoardTitleForAnalysis(first, [session(first)]), null);
  assert.equal(selectBoardTitleForAnalysis(null, []), null);
});

test("editing an analysis preserves its presentation metadata", () => {
  let saved = upsertBoardSession([], session(first), "TITLE A");
  const updated = {
    ...first,
    interventions: [{ interventionId: "i1" }]
  };

  saved = upsertBoardSession(saved, session(updated));

  assert.equal(selectBoardTitleForAnalysis(updated, saved), "TITLE A");
  assert.equal(saved[0].result.interventions.length, 1);
});

test("new analysis without a short title cannot inherit A", () => {
  let saved = upsertBoardSession([], session(first), "TITLE A");
  saved = upsertBoardSession(saved, session(second), null);

  assert.equal(selectBoardTitleForAnalysis(second, saved), null);
  assert.equal(selectBoardTitleForAnalysis(first, saved), "TITLE A");
});

test("retry completion replaces metadata for the same analysis", () => {
  let saved = upsertBoardSession([], session(first), "TITLE A");
  saved = upsertBoardSession(saved, session(first), "REVISED A");

  assert.equal(selectBoardTitleForAnalysis(first, saved), "REVISED A");
  assert.equal(saved.length, 1);
});

test("App wires session metadata to both completion paths", () => {
  const app = readFileSync(new URL("../../App.jsx", import.meta.url), "utf8");

  assert.match(app, /const classroomBoardTitle = selectBoardTitleForAnalysis/);
  assert.match(app, /upsertBoardSession\(prev,/);
  assert.match(app, /saveAnalysis\(data, requestedBoardTitle\)/);
  assert.match(app, /saveAnalysis\(parsedData, requestedBoardTitle\)/);
  assert.match(app, /lessonBoardTitle: pendingLessonBoardTitle/);
  assert.match(app, /lessonBoardTitle=\{classroomBoardTitle\}/);
  assert.doesNotMatch(app, /setClassroomBoardTitle/);
  assert.match(app, /body: JSON\.stringify\(\{ context, submissions \}\)/);
});
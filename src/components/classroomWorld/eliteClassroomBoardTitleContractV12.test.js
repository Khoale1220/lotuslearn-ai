import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

import {
  normalizeEliteLessonTitle,
  resolveEliteLessonBoardTitle
} from "./eliteClassroomLessonBoardV1.js";

import {
  DEMO_CONTEXT,
  DEMO_LESSON_BOARD_TITLE
} from "../../data/demoClassroom.js";

test("short title is explicit, not inferred", () => {
  const full =
    "Diagnostic Assessment: Present Perfect vs. Past Simple";

  assert.equal(
    resolveEliteLessonBoardTitle({ lessonTitle: full }),
    normalizeEliteLessonTitle(full)
  );

  assert.equal(
    resolveEliteLessonBoardTitle({
      lessonTitle: full,
      lessonBoardTitle: "Present Perfect vs. Past Simple"
    }),
    "Present Perfect vs. Past Simple"
  );

  assert.equal(
    resolveEliteLessonBoardTitle({
      lessonTitle: full,
      lessonBoardTitle: "   "
    }),
    normalizeEliteLessonTitle(full)
  );
});

test("fallback and Unicode handling", () => {
  assert.equal(
    resolveEliteLessonBoardTitle({}),
    "CLASSROOM WORLD"
  );

  assert.equal(
    resolveEliteLessonBoardTitle({
      lessonTitle: "Bài học dài",
      lessonBoardTitle: "  So sánh các thì  "
    }),
    "So sánh các thì"
  );

  assert.equal(
    resolveEliteLessonBoardTitle({
      lessonTitle: "Full",
      lessonBoardTitle: 123
    }),
    "Full"
  );
});

test("demo full title remains unchanged", () => {
  assert.equal(
    DEMO_CONTEXT.lessonTitle,
    "Diagnostic Assessment: Present Perfect vs. Past Simple"
  );

  assert.equal(
    DEMO_LESSON_BOARD_TITLE,
    "Present Perfect vs. Past Simple"
  );

  assert.equal(
    Object.hasOwn(DEMO_CONTEXT, "lessonBoardTitle"),
    false
  );
});

test("presentation stays outside analysis API", () => {
  const app = readFileSync(
    new URL("../../App.jsx", import.meta.url), "utf8"
  );
  const world = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );
  const wizard = readFileSync(
    new URL("../NewAnalysisWizard.jsx", import.meta.url),
    "utf8"
  );
  const schema = readFileSync(
    new URL("../../../server/schemas/apiSchemas.js", import.meta.url),
    "utf8"
  );

  assert.match(app, /lessonBoardTitle=\{classroomBoardTitle\}/);
  assert.match(app, /presentation\s*=\s*\{\}/);
  assert.match(world, /resolveEliteLessonBoardTitle/);
  assert.match(world, /\[lessonTitle,\s*lessonBoardTitle\]/);
  assert.match(wizard, /id="field-board-title"/);
  assert.match(
    wizard,
    /onStartAnalysis\(context,\s*submissions,\s*\{\s*lessonBoardTitle\s*\}\)/
  );
  assert.doesNotMatch(schema, /lessonBoardTitle/);
});
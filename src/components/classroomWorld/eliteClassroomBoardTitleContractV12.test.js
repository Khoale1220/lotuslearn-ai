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

test("E8E Unicode regression preserves meaningful joiners", () => {
  const teacher = "\u{1F469}\u200D\u{1F3EB}";

  assert.equal(
    normalizeEliteLessonTitle(teacher),
    teacher
  );

  assert.equal(
    normalizeEliteLessonTitle("a\u200Cb"),
    "a\u200Cb"
  );

  assert.equal(
    normalizeEliteLessonTitle(teacher.repeat(80)),
    teacher.repeat(71) + "\u2026"
  );
});

test("E8E Unicode regression invalid short title uses full title", () => {
  for (const invalid of [
    "\u202E\u200B",
    "\u200C\u200D",
    " \u200D "
  ]) {
    assert.equal(
      resolveEliteLessonBoardTitle({
        lessonTitle: "Full lesson title",
        lessonBoardTitle: invalid
      }),
      "Full lesson title"
    );
  }

  assert.equal(
    resolveEliteLessonBoardTitle({
      lessonTitle: "Full lesson title",
      lessonBoardTitle: "CLASSROOM WORLD"
    }),
    "CLASSROOM WORLD"
  );

  assert.equal(
    normalizeEliteLessonTitle("A\u202EB"),
    "AB"
  );

  assert.equal(
    normalizeEliteLessonTitle("\u200D"),
    "CLASSROOM WORLD"
  );
});

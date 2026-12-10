import test from "node:test";
import assert from "node:assert/strict";

import {
  splitEliteGraphemes,
  drawEliteLessonTitle
} from "./eliteClassroomLessonBoardLayoutV1.js";

import {
  normalizeEliteLessonTitle
} from "./eliteClassroomLessonBoardV1.js";

function fakeCanvasContext() {
  const draws = [];

  const ctx = {
    font: "",

    measureText(text) {
      const size = Number(this.font.match(/(\d+)px/)?.[1] ?? 10);
      return { width: [...text].length * size * 0.58 };
    },

    fillText(text, x, y) {
      assert.equal(arguments.length, 3);
      draws.push({
        text, x, y,
        width: this.measureText(text).width
      });
    }
  };

  return { ctx, draws };
}

for (const mode of ["retro", "hd"]) {
  test(`${mode}: long titles fit on two readable lines`, () => {
    const width = mode === "retro" ? 256 : 1024;
    const height = width / 2;

    const title =
      "Diagnostic Assessment: Present Perfect vs. Past Simple";

    const { ctx, draws } = fakeCanvasContext();

    const result = drawEliteLessonTitle(ctx, title, {
      mode, width, height
    });

    assert.equal(result.lines.length, 2);
    assert.equal(
      draws.map(row => row.text).join(" "),
      title
    );

    assert.ok(draws.every(row =>
      row.width <= width * 0.86
    ));

    assert.ok(draws[0].y < draws[1].y);
  });

  test(`${mode}: Vietnamese text fits without losing accents`, () => {
    const width = mode === "retro" ? 256 : 1024;
    const title =
      "Tiết học: So sánh thì hiện tại hoàn thành và quá khứ đơn";

    const { ctx, draws } = fakeCanvasContext();

    drawEliteLessonTitle(ctx, title, {
      mode, width, height: width / 2
    });

    assert.equal(
      draws.map(row => row.text).join(" "),
      title
    );

    assert.ok(draws.every(row =>
      row.width <= width * 0.86
    ));
  });

  test(`${mode}: short title remains a single line`, () => {
    const width = mode === "retro" ? 256 : 1024;
    const { ctx, draws } = fakeCanvasContext();

    const result = drawEliteLessonTitle(
      ctx, "CLASSROOM WORLD", {
        mode, width, height: width / 2
      }
    );

    assert.equal(result.lines.length, 1);
    assert.equal(draws[0].text, "CLASSROOM WORLD");
  });
}

test("long titles signal truncation with ellipsis", () => {
  const title = normalizeEliteLessonTitle("Z".repeat(100));

  assert.equal(title.length, 72);
  assert.ok(title.endsWith("…"));
});

test("Unicode grapheme clusters stay intact", () => {
  const normalized = normalizeEliteLessonTitle("e\u0301");
  assert.equal(normalized, "\u00e9");

  const emoji = "👩‍🏫".repeat(80);
  const result = normalizeEliteLessonTitle(emoji);

  assert.equal(splitEliteGraphemes(result).length, 72);
  assert.ok(result.endsWith("…"));
});
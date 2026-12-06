import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const world = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
);

const css = readFileSync(
  new URL("./classroomWorld.css", import.meta.url),
  "utf8"
);

test("intervention panel exists once outside student field map", () => {
  const map = world.indexOf("{rows.map(");
  const listEnd = world.indexOf("</dl>", map);
  const panel = world.indexOf(
    'className="classroom-world__teacher-intervention"'
  );
  const footer = world.indexOf(
    'className="cw-world__student-hud-footer"'
  );

  assert.ok(map >= 0);
  assert.ok(listEnd > map);
  assert.ok(panel > listEnd);
  assert.ok(footer > panel);

  assert.equal(
    world.split('className="classroom-world__teacher-intervention-trigger"').length - 1,
    1
  );

  assert.equal(
    world.split('className="classroom-world__teacher-intervention"').length - 1,
    1
  );
});

test("intervention controls remain in normal HUD document flow", () => {
  for (const selector of [
    "classroom-world__teacher-intervention",
    "classroom-world__teacher-intervention-trigger"
  ]) {
    const start = css.indexOf("." + selector + " {");
    assert.ok(start >= 0);
    const end = css.indexOf("}", start);
    assert.ok(end > start);
    const rule = css.slice(start, end);
    assert.ok(rule.includes("position: static;"));
    assert.ok(!rule.includes("position: absolute;"));
  }

  assert.ok(css.includes(".cw-world__student-card > button {"));
});

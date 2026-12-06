import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";

const world = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
);

const css = readFileSync(
  new URL("./classroomWorld.css", import.meta.url),
  "utf8"
);

test("Elite retains one pointer-lock state authority", () => {
  assert.equal(
    (world.match(/const \[locked, setLocked\] = useState/g) ?? []).length,
    1
  );

  assert.equal(
    (world.match(/new PointerLockControls\(/g) ?? []).length,
    1
  );
});

test("Passive status HUD does not consume pointer input", () => {
  const start = world.indexOf('role="status"');

  assert.ok(start >= 0);

  const end = world.indexOf(
    "<strong>CLASSROOM WORLD</strong>",
    start
  );

  assert.ok(end > start);

  assert.match(
    world.slice(start, end),
    /pointerEvents:\s*"none"/
  );
});

test("Crosshair is gated by lock and inspection state", () => {
  assert.match(
    world,
    /\{locked && !selectedStudentKey && \(\s*<span/
  );

  assert.match(
    world,
    /aria-hidden="true"[\s\S]*?pointerEvents:\s*"none"/
  );
});

test("Viewport relock remains an explicit permitted action", () => {
  assert.match(
    world,
    /if \(!selectedKeyRef\.current\) controlsRef\.current\?\.lock\(\)/
  );

  assert.ok(world.includes("CLICK ROOM TO WALK"));
  assert.ok(world.includes("CLICK ROOM TO RESUME"));
});

test("Movement is gated by actual lock and selection state", () => {
  assert.match(
    world,
    /if \(controls\.isLocked && !selectedKeyRef\.current\)/
  );
});

test("No duplicate HUD pointer authority is introduced", () => {
  assert.doesNotMatch(
    world,
    /\bsetHudPointer\b|\bsetGameplayActive\b/
  );
});

test("Student dialog remains independently interactive", () => {
  assert.match(
    world,
    /\{selectedStudent && \(\s*<aside\s+className="cw-world__student-hud"/
  );

  assert.match(
    world,
    /onClick=\{closeStudentHud\}/
  );

  assert.match(
    world,
    /onClick=\{applySelectedIntervention\}/
  );

  const match = css.match(
    /\.cw-world__student-hud\s*\{([^}]+)\}/
  );

  assert.ok(match);

  assert.doesNotMatch(
    match[1],
    /pointer-events:\s*none/
  );
});

test("Student HUD preserves scrollable layout and nonintercepting decoration", () => {
  assert.match(
    css,
    /\.cw-world__student-hud\s*\{[^}]*overflow:\s*auto/
  );

  assert.match(
    css,
    /\.cw-world__student-hud::before\s*\{[^}]*pointer-events:\s*none/
  );
});

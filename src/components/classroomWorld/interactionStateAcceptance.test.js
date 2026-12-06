import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";

const world = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

test("Elite owns pointer-lock and student selection state independently", () => {
  assert.match(
    world,
    /const \[locked, setLocked\] = useState\(false\)/
  );

  assert.match(
    world,
    /const \[selectedStudentKey, setSelectedStudentKey\] = useState\(null\)/
  );

  assert.equal(
    (world.match(/new PointerLockControls\(/g) ?? []).length,
    1
  );
});

test("Viewport requests pointer lock only outside inspection", () => {
  assert.match(
    world,
    /if \(!selectedKeyRef\.current\) controlsRef\.current\?\.lock\(\)/
  );
});

test("Student inspection clears movement before releasing pointer lock", () => {
  const start = world.indexOf(
    "if (studentKey && store?.has?.(studentKey))"
  );

  assert.ok(start >= 0);

  const end = world.indexOf("controls.unlock();", start);

  assert.ok(end > start);

  const branch = world.slice(start, end);

  for (const value of [
    "selectedKeyRef.current = studentKey;",
    "setSelectedStudentKey(studentKey);",
    "keys.clear();",
    "velocity = { x: 0, z: 0 };",
    "cameraRelativeVelocity.reset();"
  ]) {
    assert.ok(branch.includes(value), value);
  }
});

test("Actual close handler clears selection, feedback and local error", () => {
  const matches = [
    ...world.matchAll(
      /^  function closeStudentHud\(\) \{[\s\S]*?^  \}/gm
    )
  ];

  assert.equal(matches.length, 1);

  const selectedKeyRef = { current: "synthetic-a" };
  const calls = [];

  const context = {
    selectedKeyRef,
    setSelectedStudentKey: value =>
      calls.push(["student", value]),
    setFeedbackTarget: value =>
      calls.push(["feedback", value]),
    setInterventionError: value =>
      calls.push(["error", value])
  };

  const close = compileFunction(
    matches[0][0] + "\nreturn closeStudentHud;",
    Object.keys(context)
  )(...Object.values(context));

  close();

  assert.equal(selectedKeyRef.current, null);

  assert.deepEqual(calls, [
    ["student", null],
    ["feedback", null],
    ["error", ""]
  ]);

  assert.doesNotMatch(matches[0][0], /\.lock\(/);
});

test("Escape dismisses inspection and clears pressed keys", () => {
  const start = world.indexOf(
    'if (e.code === "Escape" && selectedKeyRef.current)'
  );

  assert.ok(start >= 0);

  const end = world.indexOf("return;", start);

  assert.ok(end > start);

  const branch = world.slice(start, end);

  for (const value of [
    "selectedKeyRef.current = null;",
    "setSelectedStudentKey(null);",
    "setFeedbackTarget(null);",
    'setInterventionError("");',
    "keys.clear();"
  ]) {
    assert.ok(branch.includes(value), value);
  }
});

test("Explicit intervention uses the retained guarded callback seam", () => {
  assert.match(
    world,
    /onClick=\{applySelectedIntervention\}/
  );

  assert.match(
    world,
    /onTeacherIntervention\(Object\.freeze\(\{\s*studentKey: selectedStudent\.studentKey,\s*actionType: "probe_understanding"\s*\}\)\)/
  );

  assert.doesNotMatch(
    world,
    /onClick=\{\(\)\s*=>\s*onTeacherIntervention\(/
  );
});

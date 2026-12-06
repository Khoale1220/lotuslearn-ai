import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const app = readFileSync(
  new URL("../../App.jsx", import.meta.url),
  "utf8"
);

const preview = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
);

test("Elite runtime is default and lazy-loaded", () => {
  assert.match(app, /get\("cwElitePreview"\)\s*===\s*"1"/);
  assert.match(app, /lazy\(\(\)\s*=>\s*import\(/);
  assert.match(app, /<EliteClassroomPreviewWorld/);
  assert.ok(app.includes('const EliteClassroomPreviewWorld = lazy(() => import("./components/classroomWorld/EliteClassroomPreviewWorld.jsx"));'));
  assert.equal((app.match(/<ClassroomWorld\b/g) ?? []).length, 0);
});

test("Elite scene uses shared geometry and collision", () => {
  assert.match(preview, /createEliteClassroomRuntimePreview/);
  assert.match(preview, /getEliteMovementBounds/);
  assert.match(preview, /createEliteDeskObstacles\(\[\]\)/);
  assert.match(preview, /resolvePlayerCollision/);
  assert.match(preview, /createThreeCameraMovementInput/);
});

test("Ocean is exterior and does not override depth testing", () => {
  assert.match(preview, /createEliteClassroomOceanSurfaceV1\(\{\s*scene\s*,\s*mode\s*:\s*palette\.id\s*\}\)/);
  assert.doesNotMatch(preview, /depthTest:\s*false/);
  assert.doesNotMatch(preview, /renderOrder:\s*20/);
});

test("Preview preserves explicit disposal lifecycle", () => {
  assert.match(preview, /preview\?\.dispose\(\)/);
  assert.match(preview, /renderer\?\.dispose\(\)/);
  assert.match(preview, /cancelAnimationFrame\(frame\)/);
});
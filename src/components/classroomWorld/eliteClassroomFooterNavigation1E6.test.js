import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

const source = readFileSync(
  new URL("../../App.jsx", import.meta.url),
  "utf8"
);

test("Footer Privacy uses request-aware navigation", () => {
  assert.match(
    source,
    /onClick=\{\(\) => handleNavigate\("privacy"\)\}/
  );

  assert.doesNotMatch(
    source,
    /onClick=\{\(\) => setCurrentView\("privacy"\)\}/
  );
});

test("request-aware navigation invalidates pending analysis", () => {
  const start = source.indexOf(
    "const handleNavigate = (target) => {"
  );

  const end = source.indexOf(
    "const classroomIntelligenceStore",
    start
  );

  assert.ok(start >= 0 && end > start);

  const handler = source.slice(start, end);

  assert.match(
    handler,
    /if \(target !== "processing"\)\s*\{\s*invalidateActiveAnalysisRequest\(\);\s*\}/
  );
});
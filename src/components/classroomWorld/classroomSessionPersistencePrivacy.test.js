import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

test("student sessions are not persisted in browser localStorage", () => {
  const source = readFileSync(
    new URL("../../App.jsx", import.meta.url),
    "utf8"
  );

  assert.doesNotMatch(
    source,
    /localStorage\.(?:getItem|setItem)\(\s*["']lotuslearn_sessions/
  );
});

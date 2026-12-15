import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext, compileFunction } from "node:vm";
import { transformSync } from "esbuild";

import {
  getEliteRenderProfile
} from "./eliteClassroomRenderBudgetE4.js";

const source = readFileSync(
  new URL("../../App.jsx", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

const matches = [
  ...source.matchAll(
    /<Suspense fallback=\{<div role="status">Loading Classroom World\.\.\.<\/div>\}>\s*\{currentView === "classroom-world" && \([\s\S]*?\n\s*\)\}\s*<\/Suspense>/gu
  )
];

assert.equal(matches.length, 1);

const compiled = transformSync(
  "(" + matches[0][0] + ")",
  {
    loader: "jsx",
    jsxFactory: "h",
    format: "esm"
  }
).code;

const Elite = Symbol("Elite");
const Legacy = Symbol("Legacy");
const Suspense = Symbol("Suspense");

const store = Object.freeze({ synthetic: true });
const status = Object.freeze({ phase: "pending" });
const handler = () => {};

function evaluate(view, search) {
  const tree = runInNewContext(
    compiled,
    {
      activeAnalysis: null,
      classroomBoardTitle: null,
      h(type, props, ...children) {
        return { type, props: props ?? {}, children };
      },
      Suspense,
      ClassroomWorld: Legacy,
      EliteClassroomPreviewWorld: Elite,
      currentView: view,
      URLSearchParams,
      window: { location: { search } },
      classroomIntelligenceStore: store,
      teacherInterventionStatus: status,
      handleClassroomTeacherIntervention: handler
    },
    { timeout: 1000 }
  );

  assert.equal(tree.type, Suspense);

  const runtimes = [];

  function walk(node) {
    if (!node || typeof node !== "object") return;

    if (node.type === Elite || node.type === Legacy) {
      runtimes.push(node);
    }

    for (const child of node.children ?? []) {
      walk(child);
    }
  }

  walk(tree);
  return runtimes;
}

test("Default Classroom World menu mounts exactly one Elite Retro runtime", () => {
  for (const search of [
    "",
    "?unrelated=1",
    "?cwElitePreview=1",
    "?cwElitePreview=01",
    "?cwElitePreview=unknown"
  ]) {
    const result = evaluate("classroom-world", search);

    assert.equal(result.length, 1);
    assert.equal(result[0].type, Elite);
    assert.equal(getEliteRenderProfile(search).id, "retro");
  }
});

test("Retired zero flag cannot restore the Legacy runtime", () => {
  for (const search of [
    "?cwElitePreview=0",
    "?cwElitePreview=0&cwEliteRender=hd"
  ]) {
    const result = evaluate("classroom-world", search);

    assert.equal(result.length, 1);
    assert.equal(result[0].type, Elite);
  }
});

test("Elite HD comparison remains available", () => {
  for (const search of [
    "?cwEliteRender=hd",
    "?cwElitePreview=1&cwEliteRender=hd"
  ]) {
    const result = evaluate("classroom-world", search);

    assert.equal(result.length, 1);
    assert.equal(result[0].type, Elite);
    assert.equal(getEliteRenderProfile(search).id, "hd");
  }
});

test("Elite render profiles preserve canonical business prop identity", () => {
  for (const search of [
    "",
    "?cwElitePreview=0",
    "?cwElitePreview=1&cwEliteRender=hd"
  ]) {
    const [runtime] = evaluate("classroom-world", search);

    assert.equal(runtime.props.intelligenceStore, store);
    assert.equal(runtime.props.teacherInterventionStatus, status);
    assert.equal(runtime.props.onTeacherIntervention, handler);
    assert.equal(runtime.props.lessonTitle, null);
    assert.equal(runtime.props.lessonBoardTitle, null);

    assert.deepEqual(
      Object.keys(runtime.props).sort(),
      [
        "intelligenceStore",
        "lessonBoardTitle",
        "lessonTitle",
        "onTeacherIntervention",
        "teacherInterventionStatus"
      ]
    );
  }
});

test("Non-classroom views never mount either classroom runtime", () => {
  for (const view of [
    "overview", "results", "students",
    "privacy", "new-analysis", "processing"
  ]) {
    for (const search of [
      "", "?cwElitePreview=1", "?cwElitePreview=0"
    ]) {
      assert.equal(evaluate(view, search).length, 0);
    }
  }
});

test("Overview startup and direct preview links remain unchanged", () => {
  const anchor =
    "  const [currentView, setCurrentView] = useState(() => {";

  const start = source.indexOf(anchor);
  const end = source.indexOf("\n  });", start);

  assert.ok(start >= 0 && end > start);

  const initializer = source.slice(start, end + 6);

  const run = compileFunction(
    initializer + "\nreturn currentView;",
    ["useState", "window", "URLSearchParams"]
  );

  for (const [search, expected] of [
    ["", "overview"],
    ["?cwElitePreview=0", "overview"],
    ["?cwEliteRender=hd", "overview"],
    ["?cwElitePreview=1", "classroom-world"],
    ["?cwElitePreview=1&cwEliteRender=hd", "classroom-world"]
  ]) {
    assert.equal(
      run(
        fn => [fn(), () => {}],
        { location: { search } },
        URLSearchParams
      ),
      expected
    );
  }
});

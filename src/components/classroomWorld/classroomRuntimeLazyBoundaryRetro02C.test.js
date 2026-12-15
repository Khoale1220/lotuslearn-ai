import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { createElement, isValidElement, Suspense } from "react";

const source = readFileSync(
  new URL("../../App.jsx", import.meta.url),
  "utf8"
);

test("Elite-only classroom runtime is lazy-loaded", () => {
  assert.doesNotMatch(
    source,
    /\bimport\s+(?:ClassroomWorld|EliteClassroomPreviewWorld)\s+from\s+["']/
  );

  assert.ok(!source.includes(
    'const ClassroomWorld = lazy(() => import("./components/classroomWorld/ClassroomWorld.jsx"));'
  ));
  assert.doesNotMatch(source, /<ClassroomWorld\b/u);

  assert.ok(source.includes(
    'const EliteClassroomPreviewWorld = lazy(() => import("./components/classroomWorld/EliteClassroomPreviewWorld.jsx"));'
  ));
});

test("shared suspense boundary preserves exclusive runtime and prop identity", () => {
  const matches = [
    ...source.matchAll(
      /<Suspense fallback=\{<div role="status">Loading Classroom World\.\.\.<\/div>\}>\s*\{currentView === "classroom-world" && \([\s\S]*?\n\s*\)\}\s*<\/Suspense>/gu
    )
  ];

  assert.equal(matches.length, 1);

  const compiled = transformSync(matches[0][0], {
    loader: "jsx",
    jsx: "transform",
    jsxFactory: "createElement",
    target: "es2022"
  }).code;

  function Legacy() {
    return null;
  }

  function Elite() {
    return null;
  }

  const handler = () => {};
  const store = Object.freeze({ synthetic: true });
  const status = Object.freeze({ phase: "idle" });

  function collect(node) {
    if (Array.isArray(node)) {
      return node.flatMap(collect);
    }

    if (!isValidElement(node)) return [];

    if (node.type === Legacy || node.type === Elite) {
      return [node];
    }

    return [
      ...collect(node.props.children),
      ...collect(node.props.fallback)
    ];
  }

  for (const [view, search, expected] of [
    ["classroom-world", "", Elite],
    ["classroom-world", "?cwElitePreview=0", Elite],
    ["classroom-world", "?cwElitePreview=1", Elite],
    ["overview", "", null],
    ["overview", "?cwElitePreview=1", null],
    ["results", "?cwElitePreview=1", null]
  ]) {
    const tree = runInNewContext(
      compiled,
      {
        activeAnalysis: null,
        classroomBoardTitle: null,
        createElement,
        Suspense,
        URLSearchParams,
        currentView: view,

        window: {
          location: { search }
        },

        ClassroomWorld: Legacy,
        EliteClassroomPreviewWorld: Elite,

        classroomIntelligenceStore: store,
        teacherInterventionStatus: status,
        handleClassroomTeacherIntervention: handler
      },
      { timeout: 1000 }
    );

    assert.equal(tree.type, Suspense);
    assert.equal(tree.props.fallback.props.role, "status");

    const worlds = collect(tree);

    if (!expected) {
      assert.equal(worlds.length, 0);
      continue;
    }

    assert.equal(worlds.length, 1);

    const world = worlds[0];

    assert.equal(world.type, expected);
    assert.equal(world.props.intelligenceStore, store);
    assert.equal(world.props.teacherInterventionStatus, status);
    assert.equal(world.props.onTeacherIntervention, handler);
  }
});

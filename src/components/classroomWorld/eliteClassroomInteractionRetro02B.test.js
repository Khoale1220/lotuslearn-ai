import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";
import { runInNewContext } from "node:vm";
import { transformSync } from "esbuild";
import { createElement, isValidElement, Suspense } from "react";

import {
  createEliteStudentRosterController,
  pickEliteStudent
} from "./eliteClassroomRuntimePreview.js";

import {
  createEliteClassroomFurnitureV1
} from "./eliteClassroomFurnitureV1.js";

import {
  getEliteStudentAnchorPosition
} from "./eliteClassroomSeating.js";

function setup() {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);
  const geometry = new THREE.BoxGeometry(0.3, 0.3, 0.3);
  const material = new THREE.MeshBasicMaterial();

  camera.position.set(0, 1, 0);
  camera.lookAt(0, 1, -1);

  const student = new THREE.Mesh(geometry, material);
  student.position.set(0, 1, -1.5);
  student.userData.studentKey = "synthetic-a";

  scene.add(student);

  const interactiveMeshes = [student];

  const pick = () => pickEliteStudent({
    scene,
    camera,
    interactiveMeshes
  });

  function dispose() {
    geometry.dispose();
    material.dispose();
  }

  return {
    scene, camera, geometry, material,
    student, interactiveMeshes, pick, dispose
  };
}

test("center-camera ray selects an occupied seat", () => {
  const s = setup();

  try {
    assert.equal(s.pick(), "synthetic-a");
  } finally {
    s.dispose();
  }
});

test("range contract rejects distant students", () => {
  const s = setup();

  try {
    s.student.position.z = -4;
    assert.equal(s.pick(), null);
  } finally {
    s.dispose();
  }
});

test("furniture blocks a student ray but hidden geometry does not", () => {
  const s = setup();

  try {
    const wall = new THREE.Mesh(s.geometry, s.material);
    wall.position.set(0, 1, -0.6);
    s.scene.add(wall);

    assert.equal(s.pick(), null);

    wall.visible = false;

    assert.equal(s.pick(), "synthetic-a");
  } finally {
    s.dispose();
  }
});

test("nearest student wins and stale unregistered meshes cannot be selected", () => {
  const s = setup();

  try {
    const nearer = new THREE.Mesh(s.geometry, s.material);
    nearer.position.set(0, 1, -0.8);
    nearer.userData.studentKey = "synthetic-b";
    s.scene.add(nearer);
    s.interactiveMeshes.push(nearer);

    assert.equal(s.pick(), "synthetic-b");

    s.interactiveMeshes.pop();

    assert.equal(s.pick(), null);
  } finally {
    s.dispose();
  }
});

test("empty and hidden rosters cannot yield a target", () => {
  const s = setup();

  try {
    s.student.visible = false;
    assert.equal(s.pick(), null);

    s.student.visible = true;
    s.interactiveMeshes.length = 0;
    assert.equal(s.pick(), null);
  } finally {
    s.dispose();
  }
});

test("a student can be picked from an aisle with real Elite furniture", () => {
  const scene = new THREE.Scene();
  const interactiveMeshes = [];
  const furniture = createEliteClassroomFurnitureV1({ scene });

  const controller = createEliteStudentRosterController({
    scene,
    interactiveMeshes
  });

  const keys = Array.from(
    { length: 30 },
    (_, i) => "synthetic-" + i
  );

  try {
    controller.syncStore({
      keys: () => keys,
      requireStudent: studentKey => ({
        studentKey,
        displayLabel: studentKey
      })
    });

    const anchor = getEliteStudentAnchorPosition(3);

    const camera = new THREE.PerspectiveCamera(60, 1, 0.1, 100);

    camera.position.set(1.025, 1.65, anchor.z);
    camera.lookAt(anchor.x, 0.98, anchor.z - 0.015);

    assert.equal(
      pickEliteStudent({ scene, camera, interactiveMeshes }),
      keys[3]
    );
  } finally {
    controller.dispose();
    furniture.dispose();
  }
});

test("Elite HUD uses sanitized fields and one explicit intervention action", () => {
  const source = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  const list = source.indexOf("</dl>");
  const button = source.indexOf(
    'className="classroom-world__teacher-intervention-trigger"'
  );

  assert.ok(list >= 0 && button > list);

  assert.equal(
    source.split(
      'className="classroom-world__teacher-intervention-trigger"'
    ).length - 1,
    1
  );

  assert.ok(source.includes("ALLOWED_FIELDS"));
  assert.ok(source.includes("submissionRef.current"));
  assert.ok(source.includes('actionType: "probe_understanding"'));
  assert.ok(source.includes("onTeacherIntervention(Object.freeze("));
  assert.ok(source.includes("controls.unlock()"));
  assert.ok(source.includes("!selectedKeyRef.current"));
  assert.ok(!source.includes("persistTeacherInterventionCommand"));
  assert.ok(!source.includes("fetch("));
});

test("App preserves the canonical Elite business seam", () => {
  const source = readFileSync(
    new URL("../../App.jsx", import.meta.url),
    "utf8"
  );

  const start = source.indexOf("<EliteClassroomPreviewWorld ");
  const end = source.indexOf("/>", start);
  const elite = source.slice(start, end);

  assert.ok(elite.includes("intelligenceStore={classroomIntelligenceStore}"));
  assert.ok(elite.includes("onTeacherIntervention={handleClassroomTeacherIntervention}"));
  assert.ok(elite.includes("teacherInterventionStatus={teacherInterventionStatus}"));

  assert.doesNotMatch(source, /<ClassroomWorld\b/u);
});


/*
 * Exercise the actual App route expression with
 * inert React components and synthetic props.
 *
 * This verifies routing and prop identity.
 * It does not initialize WebGL or persist data.
 */

test("App defines exactly one Elite runtime element", () => {
  const source = readFileSync(
    new URL("../../App.jsx", import.meta.url),
    "utf8"
  );

  assert.doesNotMatch(source, /<ClassroomWorld\b/u);
  for (const component of [
    "EliteClassroomPreviewWorld"
  ]) {
    const pattern = new RegExp(
      "<" + component + "\\b[^<>]*?\\/>",
      "gu"
    );

    const elements = source.match(pattern) ?? [];

    assert.equal(elements.length, 1, component);

    const props = elements[0].match(
      /\bonTeacherIntervention\s*=/gu
    ) ?? [];

    assert.equal(props.length, 1, component);

    assert.match(
      elements[0],
      /onTeacherIntervention=\{handleClassroomTeacherIntervention\}/u
    );
  }
});

test("actual App JSX route selects one runtime and preserves shared authorities", () => {
  const source = readFileSync(
    new URL("../../App.jsx", import.meta.url),
    "utf8"
  );

  const routeMatches = [
    ...source.matchAll(
      /\{(currentView === "classroom-world" && \([\s\S]*?\n\s*\))\}/gu
    )
  ];

  assert.equal(
    routeMatches.length,
    1,
    "Exactly one Classroom World route is required"
  );

  const expression = routeMatches[0][1];

  // Neither runtime may be defined outside the route.

  assert.doesNotMatch(source, /<ClassroomWorld\b/u);
  for (const component of [
    "EliteClassroomPreviewWorld"
  ]) {
    const pattern = new RegExp(
      "<" + component + "\\b",
      "gu"
    );

    assert.equal(
      (expression.match(pattern) ?? []).length,
      1,
      component + " must occur in the exclusive route"
    );

    assert.equal(
      (source.match(pattern) ?? []).length,
      1,
      component + " must not occur elsewhere"
    );
  }

  const compiled = transformSync(expression, {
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

  const intelligenceStore = Object.freeze({
    fixture: true
  });

  const interventionStatus = Object.freeze({
    phase: "idle"
  });

  const handler = () => {};

  function collectWorlds(node, result = []) {
    if (Array.isArray(node)) {
      for (const child of node) {
        collectWorlds(child, result);
      }

      return result;
    }

    if (!isValidElement(node)) return result;

    if (node.type === Legacy || node.type === Elite) {
      result.push(node);
    }

    collectWorlds(node.props.children, result);
    collectWorlds(node.props.fallback, result);

    return result;
  }

  const cases = [
    {
      view: "classroom-world",
      search: "",
      expected: Elite
    },
    {
      view: "classroom-world",
      search: "?cwElitePreview=0",
      expected: Elite
    },
    {
      view: "classroom-world",
      search: "?cwElitePreview=1",
      expected: Elite
    },
    {
      view: "overview",
      search: "",
      expected: null
    },
    {
      view: "overview",
      search: "?cwElitePreview=1",
      expected: null
    },
    {
      view: "results",
      search: "?cwElitePreview=1",
      expected: null
    }
  ];

  for (const item of cases) {
    const label = item.view + " " + item.search;

    const tree = runInNewContext(
      compiled,
      {
        activeAnalysis: null,
        classroomBoardTitle: null,
        createElement,
        Suspense,
        URLSearchParams,

        currentView: item.view,

        window: {
          location: {
            search: item.search
          }
        },

        ClassroomWorld: Legacy,
        EliteClassroomPreviewWorld: Elite,

        classroomIntelligenceStore: intelligenceStore,
        handleClassroomTeacherIntervention: handler,
        teacherInterventionStatus: interventionStatus
      },
      { timeout: 1000 }
    );

    const worlds = collectWorlds(tree);

    if (item.expected === null) {
      assert.equal(worlds.length, 0, label);
      assert.equal(tree, false, label);
      continue;
    }

    assert.equal(
      worlds.length,
      1,
      "Exactly one runtime element: " + label
    );

    const world = worlds[0];

    assert.equal(world.type, item.expected, label);

    assert.equal(
      world.props.onTeacherIntervention,
      handler,
      label
    );

    assert.equal(
      world.props.intelligenceStore,
      intelligenceStore,
      label
    );

    assert.equal(
      world.props.teacherInterventionStatus,
      interventionStatus,
      label
    );

    assert.equal(tree.type, Suspense, label);
  }
});

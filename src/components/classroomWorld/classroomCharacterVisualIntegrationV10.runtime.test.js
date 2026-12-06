import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const world = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

function once(seam) {
  assert.equal(world.split(seam).length - 1, 1, seam);
}

function ordered(...seams) {
  let previous = -1;

  for (const seam of seams) {
    const index = world.indexOf(seam, previous + 1);
    assert.ok(index > previous, seam);
    previous = index;
  }
}

import * as THREE from "three";

import {
  createEliteStudentRosterController,
  pickEliteStudent
} from "./eliteClassroomRuntimePreview.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

function store(keys) {
  return {
    keys: () => [...keys],

    requireStudent: studentKey => ({
      studentKey,
      displayLabel: "QA " + studentKey,

      // Synthetic private-data sentinels.
      rawScore: 99,
      email: "synthetic@example.invalid"
    })
  };
}

function fixture(t) {
  const scene = new THREE.Scene();
  const interactiveMeshes = [];

  const controller = createEliteStudentRosterController({
    scene,
    interactiveMeshes,
    palette: getEliteClassroomPalette("retro")
  });

  t.after(() => controller.dispose());

  return { scene, controller, interactiveMeshes };
}

import { runInNewContext } from "node:vm";

import {
  createEliteClassroomRuntimePreview
} from "./eliteClassroomRuntimePreview.js";

test("Elite character integration runtime contract", async t => {
  await t.test("constructs one roster controller", () => {
    once("studentRoster = createEliteStudentRosterController({");
    once("rosterControllerRef.current = studentRoster;");
  });

  await t.test("constructs roster after the canonical room", () => {
    ordered(
      "preview = createEliteClassroomRuntimePreview(",
      "studentRoster = createEliteStudentRosterController({",
      "rosterControllerRef.current = studentRoster;",
      "const tick = () => {"
    );
  });

  await t.test("synchronizes roster from store changes rather than sprite ticks", () => {
    once("controller.syncStore(intelligenceStore)");

    const start = world.indexOf("const tick = () => {");
    const end = world.indexOf("\n      };", start);

    assert.ok(start >= 0 && end > start);

    const tick = world.slice(start, end);

    assert.doesNotMatch(tick, /syncStore\(/);
    assert.match(tick, /renderer\.render\(scene, camera\)/);

    assert.match(world, /\}, \[intelligenceStore\]\);/);
  });

  await t.test("disposes shared student resources exactly once", st => {
    const s = fixture(st);

    s.controller.syncStore(store(["a", "b"]));

    const first = s.interactiveMeshes[0];

    let geometryDisposals = 0;
    let materialDisposals = 0;

    first.geometry.addEventListener("dispose", () => {
      geometryDisposals++;
    });

    first.material.addEventListener("dispose", () => {
      materialDisposals++;
    });

    s.controller.syncStore(store(["a"]));

    assert.equal(geometryDisposals, 0);
    assert.equal(materialDisposals, 0);

    s.controller.dispose();
    s.controller.dispose();

    assert.equal(geometryDisposals, 1);
    assert.equal(materialDisposals, 1);
    assert.equal(s.interactiveMeshes.length, 0);

    once("studentRoster?.dispose();");
  });

  await t.test("avatars use shared 3D geometry instead of a sprite overlay", st => {
    const s = fixture(st);

    s.controller.syncStore(store(["a", "b", "c"]));

    const geometry = s.interactiveMeshes[0].geometry;
    const material = s.interactiveMeshes[0].material;

    for (const mesh of s.interactiveMeshes) {
      assert.equal(mesh.isMesh, true);
      assert.notEqual(mesh.isSprite, true);
      assert.equal(mesh.geometry, geometry);
      assert.equal(mesh.material, material);
      assert.equal(mesh.material.vertexColors, true);
      assert.equal(mesh.material.flatShading, true);
      assert.ok(mesh.geometry.getAttribute("color"));
    }
  });

  await t.test("visual meshes expose only projected student identity", st => {
    const s = fixture(st);

    s.controller.syncStore(store(["qa"]));

    const mesh = s.interactiveMeshes[0];

    assert.deepEqual(
      Object.keys(mesh.userData).sort(),
      ["displayLabel", "studentKey"]
    );

    assert.equal(mesh.userData.studentKey, "qa");
    assert.equal(Object.isFrozen(mesh.userData), true);
    assert.equal(mesh.userData.rawScore, undefined);
    assert.equal(mesh.userData.email, undefined);
  });

  await t.test("room disposal restores borrowed pre-existing object visibility", () => {
    const scene = new THREE.Scene();

    const visible = new THREE.Group();
    visible.name = "qa-visible";
    visible.visible = true;

    const hidden = new THREE.Group();
    hidden.name = "qa-hidden";
    hidden.visible = false;

    scene.add(visible, hidden);

    const preview = createEliteClassroomRuntimePreview({
      scene,
      palette: getEliteClassroomPalette("retro")
    });

    try {
      assert.equal(visible.visible, false);
      assert.equal(hidden.visible, false);
      assert.equal(visible.parent, scene);
      assert.equal(hidden.parent, scene);
    } finally {
      preview.dispose();
    }

    assert.equal(visible.visible, true);
    assert.equal(hidden.visible, false);
    assert.deepEqual(scene.children, [visible, hidden]);
  });

  await t.test("preserves the locomotion and collision authority chain", () => {
    once("stepPlayerLocomotion({");
    once("resolvePlayerCollision({");
    once("resolveVelocityAfterCollision({");

    assert.doesNotMatch(world, /stepPlayerMovement\(\{/);
  });

  await t.test("actual teacher handler submits one explicit minimal command", () => {
    const source = world.match(
      /  function applySelectedIntervention\(\) \{[\s\S]*?\n  \}/
    );

    assert.ok(source, "Actual intervention handler required");

    const calls = [];
    const store = {};

    const sandbox = {
      selectedStudent: { studentKey: "qa" },
      pending: false,

      submissionRef: { current: false },
      selectedKeyRef: { current: "qa" },

      intelligenceStore: store,
      intelligenceStoreRef: { current: store },

      setInterventionError() {},
      setFeedbackTarget() {},

      captureTeacherInterventionFeedbackTargetV53() {
        return Object.freeze({});
      },

      onTeacherIntervention(command) {
        assert.equal(Object.isFrozen(command), true);

        calls.push(JSON.parse(JSON.stringify(command)));
      }
    };

    runInNewContext(
      source[0] + "\napplySelectedIntervention();\napplySelectedIntervention();",
      sandbox,
      { timeout: 1000 }
    );

    assert.deepEqual(calls, [{
      studentKey: "qa",
      actionType: "probe_understanding"
    }]);

    sandbox.submissionRef.current = false;
    sandbox.selectedKeyRef.current = "stale-selection";

    runInNewContext(
      source[0] + "\napplySelectedIntervention();",
      sandbox,
      { timeout: 1000 }
    );

    assert.equal(calls.length, 1);
  });

  await t.test("preserves animated shade update before rendering", () => {
    ordered(
      "details?.updateShades(dt);",
      "syncShadePhase();",
      "renderer.render(scene, camera);"
    );
  });

  await t.test("observability uses the existing frame loop", () => {
    once("requestAnimationFrame(tick)");
    once("renderer.render(scene, camera);");
    once("runtimeDiagnostics?.observeFrame();");

    ordered(
      "renderer.render(scene, camera);",
      "runtimeDiagnostics?.observeFrame();"
    );
  });
});

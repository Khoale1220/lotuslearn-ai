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

import { describe } from "node:test";

describe("Elite character hydration lifecycle", () => {
  test("starts empty and hydrates only when store data becomes available", t => {
    const s = fixture(t);

    assert.equal(s.controller.syncStore(null).state, "empty");
    assert.equal(s.interactiveMeshes.length, 0);

    const keys = Array.from(
      { length: 30 },
      (_, i) => "student-" + i
    );

    const result = s.controller.syncStore(store(keys));

    assert.equal(result.state, "ready");
    assert.equal(result.capacity, 30);
    assert.equal(result.visibleCount, 30);
    assert.equal(s.interactiveMeshes.length, 30);

    assert.equal(
      new Set(s.interactiveMeshes.map(mesh =>
        mesh.position.toArray().join(",")
      )).size,
      30
    );
  });

  test("reconciles changed roster without duplicating unchanged students", t => {
    const s = fixture(t);

    s.controller.syncStore(store(["a", "b", "c"]));

    const a = s.interactiveMeshes.find(
      mesh => mesh.userData.studentKey === "a"
    );

    const b = s.interactiveMeshes.find(
      mesh => mesh.userData.studentKey === "b"
    );

    const geometry = a.geometry;

    s.controller.syncStore(store(["a", "c", "d"]));

    assert.equal(s.interactiveMeshes.length, 3);
    assert.ok(s.interactiveMeshes.includes(a));
    assert.ok(!s.interactiveMeshes.includes(b));
    assert.equal(b.parent, null);

    assert.deepEqual(
      s.interactiveMeshes.map(mesh =>
        mesh.userData.studentKey
      ).sort(),
      ["a", "c", "d"]
    );

    assert.ok(
      s.interactiveMeshes.every(mesh => mesh.geometry === geometry)
    );
  });

  test("overflow and invalid stores fail closed and allow later recovery", t => {
    const s = fixture(t);

    s.controller.syncStore(store(["a", "b"]));

    const keys = Array.from(
      { length: 31 },
      (_, i) => "student-" + i
    );

    const overflow = s.controller.syncStore(store(keys));

    assert.equal(overflow.state, "overflow");
    assert.equal(overflow.totalCount, 31);
    assert.equal(overflow.visibleCount, 0);
    assert.equal(keys.length, 31);
    assert.equal(s.interactiveMeshes.length, 0);

    const invalid = s.controller.syncStore(store(["a", "a"]));

    assert.equal(invalid.state, "invalid");
    assert.equal(s.interactiveMeshes.length, 0);

    assert.equal(
      s.controller.syncStore(store(["recovered"])).visibleCount,
      1
    );

    assert.equal(
      s.controller.syncStore(null).state,
      "empty"
    );

    assert.equal(s.scene.children.length, 0);
  });

  test("cleanup is safe even when roster never materializes", t => {
    const s = fixture(t);

    assert.doesNotThrow(() => s.controller.dispose());
    assert.doesNotThrow(() => s.controller.dispose());

    assert.equal(s.scene.children.length, 0);
    assert.equal(s.interactiveMeshes.length, 0);

    assert.throws(
      () => s.controller.syncStore(store(["a"])),
      /disposed/
    );
  });
});

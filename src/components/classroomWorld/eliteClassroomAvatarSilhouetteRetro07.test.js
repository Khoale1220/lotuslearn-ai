import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  createEliteStudentRosterController
} from "./eliteClassroomRuntimePreview.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

function fixture(mode, count) {
  const scene = new THREE.Scene();
  const interactiveMeshes = [];

  const controller = createEliteStudentRosterController({
    scene,
    interactiveMeshes,
    palette: getEliteClassroomPalette(mode)
  });

  const keys = Array.from(
    { length: count },
    (_, i) => "qa-" + i
  );

  controller.syncStore({
    keys: () => [...keys],
    requireStudent: studentKey => ({
      studentKey,
      displayLabel: "Synthetic QA",
      privateScore: 99
    })
  });

  return { scene, interactiveMeshes, controller };
}

test("Retro retains its envelope and HD reuses eight geometries", () => {
  for (const mode of ["retro", "hd"]) {
    const f = fixture(mode, 30);

    try {
      assert.equal(f.interactiveMeshes.length, 30);

      const geometries = new Set(
        f.interactiveMeshes.map(x => x.geometry)
      );

      assert.equal(geometries.size, mode === "retro" ? 1 : 8);

      const material = f.interactiveMeshes[0].material;

      for (const student of f.interactiveMeshes) {
        assert.equal(student.material, material);
        assert.deepEqual(
          Object.keys(student.userData).sort(),
          ["displayLabel", "studentKey"]
        );
      }

      if (mode === "retro") {
        const g = f.interactiveMeshes[0].geometry;
        g.computeBoundingBox();

        const actual = [
          ...g.boundingBox.min.toArray(),
          ...g.boundingBox.max.toArray()
        ];

        const expected = [
          -0.205, 0.08, -0.19,
           0.205, 1.145, 0.125
        ];

        actual.forEach((value, i) =>
          assert.ok(Math.abs(value - expected[i]) < 1e-5)
        );

        assert.equal(g.index.count / 3, 396);
        assert.equal(g.getAttribute("position").count, 792);
      } else {
        for (const g of geometries) {
          g.computeBoundingBox();

          const triangles = g.index.count / 3;
          const vertices = g.getAttribute("position").count;

          assert.ok(triangles >= 7060 && triangles <= 8092);
          assert.ok(vertices >= 4901 && vertices <= 5675);

          assert.ok([
            ...g.boundingBox.min.toArray(),
            ...g.boundingBox.max.toArray()
          ].every(Number.isFinite));
        }
      }

      assert.equal(material.vertexColors, true);
    } finally {
      f.controller.dispose();
    }

    assert.equal(f.scene.children.length, 0);
  }
});

test("Retro head retains a tapered jaw and valid normals", () => {
  const f = fixture("retro", 1);

  try {
    const geometry = f.interactiveMeshes[0].geometry;
    const positions = geometry.getAttribute("position");
    const normals = geometry.getAttribute("normal");

    assert.equal(positions.count, 792);
    assert.equal(geometry.index.count / 3, 396);

    const vertex = new THREE.Vector3();

    function contains(x, y, z) {
      const expected = new THREE.Vector3(x, y, z);

      for (let i = 0; i < positions.count; i++) {
        vertex.fromBufferAttribute(positions, i);

        if (vertex.distanceTo(expected) < 1e-5) {
          return true;
        }
      }

      return false;
    }

    // The jaw is narrower than the original upper head.
    assert.equal(contains(0.078, 0.865, 0.08), true);
    assert.equal(contains(-0.078, 0.865, 0.08), true);
    assert.equal(contains(0.1, 1.095, 0.08), true);
    assert.equal(contains(-0.1, 1.095, 0.08), true);

    // The original untapered jaw corner is absent.
    assert.equal(contains(0.1, 0.865, 0.08), false);

    assert.ok(
      Array.from(normals.array).every(Number.isFinite)
    );

  } finally {
    f.controller.dispose();
  }
});

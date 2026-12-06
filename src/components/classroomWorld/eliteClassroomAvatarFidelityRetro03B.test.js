import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  createEliteClassroomRuntimePreview,
  createEliteStudentRosterController,
  pickEliteStudent
} from "./eliteClassroomRuntimePreview.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

import {
  getEliteStudentAnchorPosition
} from "./eliteClassroomSeating.js";

import {
  createEliteClassroomVisualDetailsE5
} from "./eliteClassroomVisualDetailsE5.js";

import {
  createEliteClassroomInteriorFidelity
} from "./eliteClassroomInteriorFidelity.js";

function storeFor(keys, label = "Synthetic") {
  return {
    keys() {
      return keys.slice();
    },

    requireStudent(studentKey) {
      return Object.freeze({
        studentKey,
        displayLabel: label + " " + studentKey,
        unapprovedField: "DO_NOT_COPY_TO_SCENE"
      });
    }
  };
}

function setup(mode, keys = ["s0"]) {
  const scene = new THREE.Scene();
  const interactiveMeshes = [];
  const palette = getEliteClassroomPalette(mode);

  const roster = createEliteStudentRosterController({
    scene,
    interactiveMeshes,
    palette
  });

  roster.syncStore(storeFor(keys));

  return {
    scene,
    roster,
    interactiveMeshes,
    palette,
    dispose() {
      roster.dispose();
    }
  };
}

function triangles(mesh) {
  return mesh.geometry.index.count / 3;
}

function near(a, b, epsilon = 1e-6) {
  assert.ok(
    Math.abs(a - b) <= epsilon,
    "Expected " + a + " to equal " + b
  );
}

test("HD increases fidelity while Retro retains a bounded geometry budget", () => {
  const hd = setup("hd");
  const retro = setup("retro");

  try {
    const a = hd.interactiveMeshes[0];
    const b = retro.interactiveMeshes[0];

    assert.equal(triangles(a), 7060);
    assert.equal(triangles(b), 396);

    assert.equal(a.geometry.attributes.position.count, 4901);
    assert.equal(b.geometry.attributes.position.count, 792);

    for (const mesh of [a, b]) {
      assert.equal(mesh.children.length, 0);
      assert.equal(mesh.material.vertexColors, true);
      assert.equal(mesh.material.flatShading, true);
      assert.equal(mesh.material.map, null);
      assert.ok(mesh.geometry.boundingBox);
      assert.ok(mesh.geometry.boundingSphere);
    }
  } finally {
    hd.dispose();
    retro.dispose();
  }
});

test("Retro preserves the canonical envelope independently of HD cosmetics", () => {
  const hd = setup("hd");
  const retro = setup("retro");

  try {
    const b = retro.interactiveMeshes[0].geometry.boundingBox;
    const expected = [-0.205, 0.08, -0.19, 0.205, 1.145, 0.125];
    const actual = [...b.min.toArray(), ...b.max.toArray()];

    actual.forEach((v, i) => near(v, expected[i]));

    const a = hd.interactiveMeshes[0].geometry.boundingBox;
    assert.ok(a.min.x < b.min.x);
    assert.ok(a.min.z < b.min.z);

    // HD seat clearance is verified separately by the roster tests.
  } finally {
    hd.dispose();
    retro.dispose();
  }
});

test("Thirty Retro avatars preserve seat identity and share one geometry and material", () => {
  const keys = Array.from(
    { length: 30 },
    (_, i) => "s" + i
  );

  const s = setup("retro", keys);

  try {
    assert.equal(s.interactiveMeshes.length, 30);

    assert.equal(
      new Set(s.interactiveMeshes.map(m => m.geometry)).size,
      1
    );

    assert.equal(
      new Set(s.interactiveMeshes.map(m => m.material)).size,
      1
    );

    let triangleCount = 0;

    for (let i = 0; i < keys.length; i++) {
      const mesh = s.interactiveMeshes.find(
        m => m.userData.studentKey === keys[i]
      );

      assert.ok(mesh);

      const anchor = getEliteStudentAnchorPosition(i);

      near(mesh.position.x, anchor.x);
      near(mesh.position.y, anchor.y);
      near(mesh.position.z, anchor.z);

      assert.deepEqual(
        Object.keys(mesh.userData).sort(),
        ["displayLabel", "studentKey"]
      );

      assert.ok(
        !JSON.stringify(mesh.userData)
          .includes("DO_NOT_COPY_TO_SCENE")
      );

      triangleCount += triangles(mesh);
    }

    assert.equal(triangleCount, 30 * 396);
  } finally {
    s.dispose();
  }
});

test("Avatar appearance is deterministic and independent of student identity", () => {
  const a = setup("retro", ["s0"]);
  const b = setup("retro", ["different-student"]);

  try {
    const g1 = a.interactiveMeshes[0].geometry;
    const g2 = b.interactiveMeshes[0].geometry;

    assert.notEqual(g1, g2);

    assert.deepEqual(
      g1.attributes.position.array,
      g2.attributes.position.array
    );

    assert.deepEqual(
      g1.attributes.color.array,
      g2.attributes.color.array
    );

    assert.deepEqual(g1.index.array, g2.index.array);

    const colors = new Set();
    const values = g1.attributes.color.array;

    for (let i = 0; i < values.length; i += 3) {
      colors.add(
        [values[i], values[i + 1], values[i + 2]]
          .join(",")
      );
    }

    assert.ok(colors.size >= 10);
  } finally {
    a.dispose();
    b.dispose();
  }
});

test("Roster refresh reuses existing meshes and geometry", () => {
  const s = setup("retro", ["a", "b", "c"]);

  try {
    const original = s.interactiveMeshes.find(
      mesh => mesh.userData.studentKey === "b"
    );

    const result = s.roster.syncStore(
      storeFor(["b", "d"], "Updated")
    );

    assert.equal(result.visibleCount, 2);

    const updated = s.interactiveMeshes.find(
      mesh => mesh.userData.studentKey === "b"
    );

    assert.equal(updated, original);

    const seat = getEliteStudentAnchorPosition(0);

    near(updated.position.x, seat.x);
    near(updated.position.z, seat.z);

    assert.equal(updated.userData.displayLabel, "Updated b");

    assert.ok(
      s.interactiveMeshes.every(
        mesh => mesh.geometry === original.geometry
      )
    );
  } finally {
    s.dispose();
  }
});

test("Retro capacity overflow fails closed without truncating the store", () => {
  const s = setup("retro", ["a", "b"]);

  try {
    const keys = Array.from(
      { length: 31 },
      (_, i) => "s" + i
    );

    const store = storeFor(keys);
    const result = s.roster.syncStore(store);

    assert.equal(result.state, "overflow");
    assert.equal(result.totalCount, 31);
    assert.equal(result.visibleCount, 0);
    assert.equal(s.interactiveMeshes.length, 0);
    assert.equal(store.keys().length, 31);

    const restored = s.roster.syncStore(
      storeFor(["a"])
    );

    assert.equal(restored.visibleCount, 1);
  } finally {
    s.dispose();
  }
});

test("Retro student picking works with all current interior layers", () => {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette("retro");
  const interactiveMeshes = [];

  const runtime = createEliteClassroomRuntimePreview({
    scene,
    palette
  });

  let details;
  let fidelity;
  let roster;

  try {
    details = createEliteClassroomVisualDetailsE5({
      scene,
      palette
    });

    fidelity = createEliteClassroomInteriorFidelity({
      scene,
      palette
    });

    roster = createEliteStudentRosterController({
      scene,
      palette,
      interactiveMeshes
    });

    const keys = Array.from(
      { length: 30 },
      (_, i) => "s" + i
    );

    assert.equal(
      roster.syncStore(storeFor(keys)).visibleCount,
      30
    );

    const anchor = getEliteStudentAnchorPosition(3);

    const camera = new THREE.PerspectiveCamera(
      60, 16 / 9, 0.1, 250
    );

    camera.position.set(1.025, 1.65, anchor.z);
    camera.lookAt(anchor.x, 0.98, anchor.z - 0.015);

    assert.equal(
      pickEliteStudent({
        scene,
        camera,
        interactiveMeshes
      }),
      "s3"
    );
  } finally {
    roster?.dispose();
    fidelity?.dispose();
    details?.dispose();
    runtime.dispose();
  }

  assert.equal(scene.children.length, 0);
  assert.equal(interactiveMeshes.length, 0);
});

test("Shared avatar GPU resources dispose exactly once", () => {
  const s = setup("retro", ["a", "b", "c"]);

  const geometry = s.interactiveMeshes[0].geometry;
  const material = s.interactiveMeshes[0].material;

  let geometryDisposed = 0;
  let materialDisposed = 0;

  geometry.addEventListener(
    "dispose",
    () => geometryDisposed++
  );

  material.addEventListener(
    "dispose",
    () => materialDisposed++
  );

  try {
    s.roster.syncStore(storeFor(["b"]));

    assert.equal(geometryDisposed, 0);
    assert.equal(materialDisposed, 0);
  } finally {
    s.dispose();
    s.dispose();
  }

  assert.equal(geometryDisposed, 1);
  assert.equal(materialDisposed, 1);
  assert.equal(s.interactiveMeshes.length, 0);
  assert.equal(s.scene.children.length, 0);
});

test("HD remains the default and unsupported avatar modes fail closed", () => {
  const scene = new THREE.Scene();
  const interactiveMeshes = [];

  const roster = createEliteStudentRosterController({
    scene,
    interactiveMeshes
  });

  try {
    roster.syncStore(storeFor(["a"]));

    assert.equal(triangles(interactiveMeshes[0]), 7060);
  } finally {
    roster.dispose();
  }

  assert.throws(
    () => createEliteStudentRosterController({
      scene,
      palette: { id: "unsupported" }
    }),
    RangeError
  );

  assert.equal(scene.children.length, 0);
});

test("Preview passes its canonical palette into the roster controller", () => {
  const source = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  assert.match(
    source,
    /studentRoster = createEliteStudentRosterController\(\{\s*scene,\s*interactiveMeshes,\s*palette\s*\}\);/u
  );

  assert.equal(
    (source.match(/createEliteStudentRosterController\(/gu) ?? []).length,
    1
  );

  assert.ok(
    source.includes("studentRoster?.dispose();")
  );

  assert.equal(
    (source.match(/renderer\.render\(scene, camera\)/gu) ?? []).length,
    1
  );
});

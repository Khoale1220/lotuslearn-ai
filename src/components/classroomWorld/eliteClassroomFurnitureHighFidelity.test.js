import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { getEliteClassroomPalette } from "./eliteClassroomVisualPalette.js";
import {
  createEliteDeskObstacles,
  createEliteChairObstacles
} from "./eliteClassroomDeskObstacles.js";
import {
  createEliteClassroomFurnitureV1
} from "./eliteClassroomFurnitureV1.js";

const canonicalNames = [
  "elite-desktops",
  "elite-desk-legs",
  "elite-chair-seats",
  "elite-chair-backs",
  "elite-chair-legs"
];

function fixture(mode) {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette(mode);
  const furniture = createEliteClassroomFurnitureV1({
    scene, palette
  });
  return { scene, furniture, palette };
}

function byName(furniture, name) {
  return furniture.root.getObjectByName(name);
}

function near(actual, expected, tolerance = 1e-5) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} differs from ${expected}`
  );
}

test("HF05A retro preserves original mesh inventory", () => {
  const { scene, furniture, palette } = fixture("retro");
  try {
    assert.equal(furniture.getSnapshot().deskCount, 15);
    assert.equal(furniture.getSnapshot().chairCount, 30);
    assert.equal(furniture.getSnapshot().meshCount, 8);
    assert.equal(
      byName(furniture, "elite-furniture-hd-joints-and-rails"),
      undefined
    );
    assert.equal(scene.children.length, 1);
    assert.equal(
      byName(furniture, "elite-desktops").material.color.getHex(),
      palette.colors.deskTop
    );
    assert.equal(
      byName(furniture, "elite-chair-seats").material.color.getHex(),
      palette.colors.chair
    );
    assert.equal(
      byName(furniture, "elite-desk-legs").material.color.getHex(),
      palette.colors.furnitureMetal
    );
  } finally {
    furniture.dispose();
  }
  assert.equal(scene.children.length, 0);
});

test("HF05A HD adds one non-pickable instanced layer", () => {
  const { furniture } = fixture("hd");
  try {
    const detail = byName(
      furniture, "elite-furniture-hd-joints-and-rails"
    );
    assert.equal(detail?.isInstancedMesh, true);
    assert.equal(detail.count, 152);
    assert.equal(furniture.getSnapshot().meshCount, 9);
    assert.equal(
      detail.geometry,
      byName(furniture, "elite-desktops").geometry
    );
    assert.equal(
      detail.material,
      byName(furniture, "elite-desk-legs").material
    );
    assert.equal(detail.userData.visualOnly, true);
    assert.equal(detail.userData.interactionExcluded, true);
    assert.equal(detail.castShadow, false);
    assert.equal(detail.receiveShadow, false);

    const hits = [];
    detail.raycast(new THREE.Raycaster(), hits);
    assert.deepEqual(hits, []);
  } finally {
    furniture.dispose();
  }
});

test("HF05A canonical instance transforms remain unchanged", () => {
  const retro = fixture("retro");
  const hd = fixture("hd");

  try {
    for (const name of canonicalNames) {
      const before = byName(retro.furniture, name);
      const after = byName(hd.furniture, name);

      assert.equal(before.count, after.count);
      assert.deepEqual(
        Array.from(before.instanceMatrix.array),
        Array.from(after.instanceMatrix.array),
        name
      );
    }

    for (const name of [
      "elite-teacher-desk-top",
      "elite-teacher-desk-leg--1",
      "elite-teacher-desk-leg-1"
    ]) {
      const before = byName(retro.furniture, name);
      const after = byName(hd.furniture, name);

      assert.deepEqual(
        before.position.toArray(),
        after.position.toArray()
      );
      assert.deepEqual(
        before.scale.toArray(),
        after.scale.toArray()
      );
    }
  } finally {
    retro.furniture.dispose();
    hd.furniture.dispose();
  }
});

test("HF05A new details remain within furniture bounds", () => {
  const { furniture } = fixture("hd");
  try {
    const detail = byName(
      furniture, "elite-furniture-hd-joints-and-rails"
    );
    furniture.root.updateMatrixWorld(true);

    const canonical = new THREE.Box3().makeEmpty();

    for (const mesh of furniture.root.children) {
      if (mesh !== detail) {
        canonical.union(
          new THREE.Box3().setFromObject(mesh, true)
        );
      }
    }

    const complete = new THREE.Box3().setFromObject(
      furniture.root, true
    );

    for (const axis of ["x", "y", "z"]) {
      near(complete.min[axis], canonical.min[axis]);
      near(complete.max[axis], canonical.max[axis]);
    }

    const matrix = new THREE.Matrix4();
    detail.getMatrixAt(0, matrix);

    const position = new THREE.Vector3();
    const scale = new THREE.Vector3();

    matrix.decompose(
      position, new THREE.Quaternion(), scale
    );

    near(position.y, 0.721);
    near(scale.y, 0.014);
  } finally {
    furniture.dispose();
  }
});

test("HF05A preserves collision obstacle footprints", () => {
  const capture = () => JSON.stringify({
    desks: createEliteDeskObstacles([]),
    chairs: createEliteChairObstacles()
  });

  const before = capture();
  const { furniture } = fixture("hd");

  try {
    assert.equal(capture(), before);
  } finally {
    furniture.dispose();
  }
});

test("HF05A shared resources dispose exactly once", () => {
  const { scene, furniture } = fixture("hd");

  const desk = byName(furniture, "elite-desktops");
  const metal = byName(furniture, "elite-desk-legs");
  const chair = byName(furniture, "elite-chair-seats");

  const counts = {
    geometry: 0, top: 0, metal: 0, chair: 0
  };

  desk.geometry.addEventListener(
    "dispose", () => counts.geometry++
  );
  desk.material.addEventListener(
    "dispose", () => counts.top++
  );
  metal.material.addEventListener(
    "dispose", () => counts.metal++
  );
  chair.material.addEventListener(
    "dispose", () => counts.chair++
  );

  furniture.dispose();
  furniture.dispose();

  assert.deepEqual(counts, {
    geometry: 1, top: 1, metal: 1, chair: 1
  });
  assert.equal(scene.children.length, 0);
  assert.equal(furniture.getSnapshot().disposed, true);
});
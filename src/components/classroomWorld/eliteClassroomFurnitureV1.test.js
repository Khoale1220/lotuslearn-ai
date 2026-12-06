import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  ELITE_CLASSROOM_GEOMETRY as room
} from "./eliteClassroomGeometry.js";

import {
  createEliteDeskFootprints,
  getEliteSeatPosition
} from "./eliteClassroomSeating.js";

import {
  createEliteDeskObstacles
} from "./eliteClassroomDeskObstacles.js";

import {
  ELITE_TEACHER_DESK,
  createEliteClassroomFurnitureV1
} from "./eliteClassroomFurnitureV1.js";

function transform(mesh, index) {
  const matrix = new THREE.Matrix4();
  mesh.getMatrixAt(index, matrix);

  const position = new THREE.Vector3();
  const rotation = new THREE.Quaternion();
  const scale = new THREE.Vector3();

  matrix.decompose(position, rotation, scale);
  return { position, scale };
}

test("Fifteen 3D desks align with collision footprints", () => {
  const scene = new THREE.Scene();
  const furniture = createEliteClassroomFurnitureV1({ scene });

  try {
    const desks = createEliteDeskFootprints();
    const tops = furniture.root.getObjectByName("elite-desktops");

    const roster = Array.from(
      { length: 30 },
      (_, seatIndex) => ({
        studentKey: `student-${seatIndex}`,
        seatIndex
      })
    );

    const obstacles = createEliteDeskObstacles(roster);

    assert.equal(tops.isInstancedMesh, true);
    assert.equal(tops.count, 15);
    assert.equal(obstacles.length, 15);
    assert.equal(furniture.getSnapshot().meshCount, 9);
    const hdDetails = furniture.root.getObjectByName(
      "elite-furniture-hd-joints-and-rails"
    );
    assert.ok(hdDetails?.isInstancedMesh);
    assert.equal(hdDetails.userData.visualOnly, true);
    assert.equal(hdDetails.userData.interactionExcluded, true);

    for (let i = 0; i < 15; i++) {
      const desk = desks[i];
      const obstacle = obstacles[i];
      const { position, scale } = transform(tops, i);

      const minX = position.x - scale.x / 2;
      const maxX = position.x + scale.x / 2;
      const minZ = position.z - scale.z / 2;
      const maxZ = position.z + scale.z / 2;

      for (const [actual, expected] of [
        [minX, desk.minX],
        [maxX, desk.maxX],
        [minZ, desk.minZ],
        [maxZ, desk.maxZ],
        [minX, obstacle.minX],
        [maxX, obstacle.maxX],
        [minZ, obstacle.minZ],
        [maxZ, obstacle.maxZ]
      ]) {
        assert.ok(Math.abs(actual - expected) < 1e-6);
      }
    }
  } finally {
    furniture.dispose();
  }
});

test("Thirty green chairs stay inside classroom bounds", () => {
  const scene = new THREE.Scene();
  const furniture = createEliteClassroomFurnitureV1({ scene });

  try {
    const chairs = furniture.root.getObjectByName(
      "elite-chair-seats"
    );

    assert.equal(chairs.count, 30);
    assert.equal(
      furniture.root.getObjectByName("elite-chair-backs").count,
      30
    );

    for (let i = 0; i < 30; i++) {
      const seat = getEliteSeatPosition(i);
      const { position, scale } = transform(chairs, i);

      assert.ok(Math.abs(position.x - seat.x) < 1e-6);
      assert.ok(
        Math.abs(position.x) + scale.x / 2 <
          room.width / 2
      );
      assert.ok(
        Math.abs(position.z) + scale.z / 2 <
          room.depth / 2
      );
    }
  } finally {
    furniture.dispose();
  }
});

test("Teacher desk fits in the front teaching zone", () => {
  const scene = new THREE.Scene();
  const furniture = createEliteClassroomFurnitureV1({ scene });

  try {
    const top = furniture.root.getObjectByName(
      "elite-teacher-desk-top"
    );

    assert.ok(top?.isMesh);

    assert.ok(
      Math.abs(top.position.x) +
        ELITE_TEACHER_DESK.width / 2 <
        room.width / 2
    );

    assert.ok(
      Math.abs(top.position.z) +
        ELITE_TEACHER_DESK.depth / 2 <
        room.depth / 2
    );

    assert.ok(
      top.position.z + ELITE_TEACHER_DESK.depth / 2 <
        createEliteDeskFootprints()[0].minZ
    );
  } finally {
    furniture.dispose();
  }
});

test("Owned resources are disposed exactly once", () => {
  const scene = new THREE.Scene();
  const furniture = createEliteClassroomFurnitureV1({ scene });

  const top = furniture.root.getObjectByName("elite-desktops");
  let geometryDisposed = 0;
  let materialDisposed = 0;

  top.geometry.addEventListener("dispose", () => {
    geometryDisposed++;
  });

  top.material.addEventListener("dispose", () => {
    materialDisposed++;
  });

  furniture.dispose();
  furniture.dispose();

  assert.equal(scene.children.length, 0);
  assert.equal(geometryDisposed, 1);
  assert.equal(materialDisposed, 1);
  assert.equal(furniture.getSnapshot().disposed, true);
});

test("Invalid scene authority is rejected", () => {
  assert.throws(
    () => createEliteClassroomFurnitureV1({ scene: null }),
    TypeError
  );
});
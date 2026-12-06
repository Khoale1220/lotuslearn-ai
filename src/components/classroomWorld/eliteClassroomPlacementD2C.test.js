import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  getEliteSeatPosition,
  getEliteStudentAnchorPosition
} from "./eliteClassroomSeating.js";

import {
  createEliteDeskObstacles
} from "./eliteClassroomDeskObstacles.js";

import {
  createEliteClassroomFurnitureV1
} from "./eliteClassroomFurnitureV1.js";

import {
  ELITE_CLASSROOM_GEOMETRY as room
} from "./eliteClassroomGeometry.js";

test("D2C student anchors match the chair positions", () => {
  const scene = new THREE.Scene();
  const furniture = createEliteClassroomFurnitureV1({ scene });

  try {
    const chairs = furniture.root.getObjectByName(
      "elite-chair-seats"
    );

    const matrix = new THREE.Matrix4();
    const position = new THREE.Vector3();

    for (let i = 0; i < 30; i++) {
      const desk = getEliteSeatPosition(i);
      const anchor = getEliteStudentAnchorPosition(i);

      chairs.getMatrixAt(i, matrix);
      position.setFromMatrixPosition(matrix);

      assert.ok(Math.abs(anchor.x - position.x) < 1e-6);
      assert.ok(Math.abs(anchor.z - position.z) < 1e-6);
      assert.ok(Math.abs(anchor.z - desk.z - 0.51) < 1e-8);
      assert.ok(Math.abs(anchor.x) < room.width / 2);
      assert.ok(Math.abs(anchor.z) < room.depth / 2);
    }
  } finally {
    furniture.dispose();
  }
});

test("D2C fixed desks exist independently of roster occupancy", () => {
  const empty = createEliteDeskObstacles([]);

  const occupied = createEliteDeskObstacles([
    { studentKey: "student-a", seatIndex: 0 },
    { studentKey: "student-b", seatIndex: 1 }
  ]);

  assert.equal(empty.length, 15);
  assert.deepEqual(empty, occupied);

  assert.equal(new Set(
    empty.map(item => item.obstacleKey)
  ).size, 15);

  for (const obstacle of empty) {
    assert.ok(Object.isFrozen(obstacle));
    assert.ok(obstacle.minX < obstacle.maxX);
    assert.ok(obstacle.minZ < obstacle.maxZ);
  }
});

test("D2C roster validation remains fail-closed", () => {
  assert.throws(
    () => createEliteDeskObstacles([
      { studentKey: "duplicate", seatIndex: 0 },
      { studentKey: "duplicate", seatIndex: 1 }
    ]),
    /Duplicate/
  );

  assert.throws(
    () => createEliteDeskObstacles([
      { studentKey: "x", seatIndex: 30 }
    ]),
    RangeError
  );
});

test("D2C proposed camera spawn avoids fixed desks", () => {
  const camera = new THREE.PerspectiveCamera(
    56, 16 / 9, 0.1, 50
  );

  camera.position.set(2.5, 1.65, 5.5);
  camera.lookAt(0, 1.4, 0);

  const direction = new THREE.Vector3();
  camera.getWorldDirection(direction);
  direction.y = 0;
  direction.normalize();

  camera.position.addScaledVector(direction, 2.0);

  const p = camera.position;
  const radius = 0.35;
  const inset = room.wallThickness / 2;

  assert.ok(Math.abs(p.x) + radius < room.width / 2 - inset);
  assert.ok(Math.abs(p.z) + radius < room.depth / 2 - inset);

  for (const desk of createEliteDeskObstacles([])) {
    const collision =
      p.x > desk.minX - radius &&
      p.x < desk.maxX + radius &&
      p.z > desk.minZ - radius &&
      p.z < desk.maxZ + radius;

    assert.equal(collision, false, desk.obstacleKey);
  }
});
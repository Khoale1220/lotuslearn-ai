import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  createEliteDeskObstacles,
  createEliteChairObstacles
} from "./eliteClassroomDeskObstacles.js";

import {
  ELITE_TEACHER_DESK,
  createEliteClassroomFurnitureV1
} from "./eliteClassroomFurnitureV1.js";

import {
  getEliteStudentAnchorPosition
} from "./eliteClassroomSeating.js";

import {
  getEliteMovementBounds,
  projectEliteStudentRoster
} from "./eliteClassroomRuntimePreview.js";

import {
  createDynamicStudentRoster
} from "./studentRoster.js";

import {
  DEFAULT_PLAYER_COLLISION_CONFIG,
  collidesWithAnyObstacle,
  resolvePlayerCollision
} from "./playerCollision.js";

const desks = createEliteDeskObstacles([]);
const chairs = createEliteChairObstacles();
const bounds = getEliteMovementBounds();
const radius = DEFAULT_PLAYER_COLLISION_CONFIG.radius;

const teacher = ELITE_TEACHER_DESK;

const teacherObstacle = {
  minX: teacher.x - teacher.width / 2,
  maxX: teacher.x + teacher.width / 2,
  minZ: teacher.z - teacher.depth / 2,
  maxZ: teacher.z + teacher.depth / 2
};

const allObstacles = [
  ...desks,
  ...chairs,
  teacherObstacle
];

const close = (actual, expected) =>
  assert.ok(
    Math.abs(actual - expected) < 1e-6,
    "Expected " + expected + ", received " + actual
  );

test("physical furniture collision exists independently of roster", () => {
  assert.equal(desks.length, 15);
  assert.equal(chairs.length, 30);
  assert.equal(allObstacles.length, 46);

  assert.equal(
    new Set(chairs.map(chair => chair.seatIndex)).size,
    30
  );

  assert.equal(
    new Set(chairs.map(chair => chair.obstacleKey)).size,
    30
  );

  assert.ok(Object.isFrozen(chairs));

  for (const chair of chairs) {
    assert.ok(Object.isFrozen(chair));
    assert.equal(chair.kind, "chair");
    assert.equal(chair.studentKey, null);

    assert.ok(chair.minX > bounds.minX);
    assert.ok(chair.maxX < bounds.maxX);
    assert.ok(chair.minZ > bounds.minZ);
    assert.ok(chair.maxZ < bounds.maxZ);
  }
});

test("chair obstacle bounds match actual rendered instance geometry", () => {
  const scene = new THREE.Scene();
  const furniture = createEliteClassroomFurnitureV1({ scene });

  const matrix = new THREE.Matrix4();

  function instanceBox(mesh, index) {
    assert.ok(mesh?.isInstancedMesh);
    mesh.getMatrixAt(index, matrix);

    return new THREE.Box3(
      new THREE.Vector3(-0.5, -0.5, -0.5),
      new THREE.Vector3(0.5, 0.5, 0.5)
    ).applyMatrix4(matrix);
  }

  try {
    const seats = furniture.root.getObjectByName("elite-chair-seats");
    const backs = furniture.root.getObjectByName("elite-chair-backs");
    const legs = furniture.root.getObjectByName("elite-chair-legs");

    for (const chair of chairs) {
      const i = chair.seatIndex;

      const rendered = instanceBox(seats, i)
        .union(instanceBox(backs, i));

      for (let leg = 0; leg < 4; leg++) {
        rendered.union(instanceBox(legs, 4 * i + leg));
      }

      close(rendered.min.x, chair.minX);
      close(rendered.max.x, chair.maxX);
      close(rendered.min.z, chair.minZ);
      close(rendered.max.z, chair.maxZ);
    }
  } finally {
    furniture.dispose();
  }
});

test("existing camera spawn is collision free with every chair", () => {
  const spawn = { x: 1.025, z: 3.55 };

  assert.equal(
    collidesWithAnyObstacle(spawn, allObstacles, radius),
    false
  );

  const result = resolvePlayerCollision({
    previousPosition: spawn,
    proposedPosition: spawn,
    bounds,
    obstacles: allObstacles,
    radius
  });

  assert.deepEqual(result, spawn);
});

test("all four aisles remain traversable with chair collision", () => {
  const [left, center, right] = desks.slice(0, 3);

  const lanes = [
    (bounds.minX + left.minX) / 2,
    (left.maxX + center.minX) / 2,
    (center.maxX + right.minX) / 2,
    (right.maxX + bounds.maxX) / 2
  ];

  for (let i = 0; i < lanes.length; i++) {
    const x = lanes[i];

    // The teacher desk limits the right-hand front area.
    const steps = i === 1 || i === 2 ? 95 : 92;

    let previousPosition = { x, z: 3.55 };

    for (let step = 0; step < steps; step++) {
      const proposedPosition = {
        x,
        z: 3.55 - (step + 1) * 0.07
      };

      const resolved = resolvePlayerCollision({
        previousPosition,
        proposedPosition,
        bounds,
        obstacles: allObstacles,
        radius
      });

      close(resolved.x, proposedPosition.x);
      close(resolved.z, proposedPosition.z);

      previousPosition = resolved;
    }
  }
});

test("rear chair blocks movement before the desk behind it", () => {
  const chair = chairs[24];
  const x = (chair.minX + chair.maxX) / 2;

  const result = resolvePlayerCollision({
    previousPosition: { x, z: 3.55 },
    proposedPosition: { x, z: 2.95 },
    bounds,
    obstacles: allObstacles,
    radius
  });

  close(result.z, chair.maxZ + radius);
});

test("dynamic roster projects onto every Elite chair without identity loss", () => {
  const keys = Array.from(
    { length: 30 },
    (_, i) => "synthetic-student-" + i
  );

  const store = {
    keys: () => keys,
    requireStudent: studentKey => ({
      studentKey,
      displayLabel: studentKey
    })
  };

  const legacy = createDynamicStudentRoster(store);
  const elite = projectEliteStudentRoster(legacy);

  assert.equal(elite.length, 30);

  for (let i = 0; i < elite.length; i++) {
    assert.equal(elite[i].studentKey, keys[i]);
    assert.equal(elite[i].seatIndex, i);

    assert.deepEqual(
      elite[i].position,
      getEliteStudentAnchorPosition(i)
    );
  }

  assert.deepEqual(projectEliteStudentRoster([]), []);

  assert.throws(() => projectEliteStudentRoster([
    legacy[0],
    legacy[0]
  ]));

  assert.throws(() => projectEliteStudentRoster([
    ...legacy,
    { studentKey: "overflow", seatIndex: 30 }
  ]));
});

test("Elite preview uses physical chair collision", () => {
  const source = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  assert.ok(source.includes("...createEliteChairObstacles()"));
});

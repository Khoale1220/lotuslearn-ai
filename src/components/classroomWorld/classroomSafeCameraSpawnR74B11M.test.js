import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";
import * as THREE from "three";

import {
  getEliteMovementBounds
} from "./eliteClassroomRuntimePreview.js";

import {
  createEliteDeskObstacles,
  createEliteChairObstacles
} from "./eliteClassroomDeskObstacles.js";

import {
  ELITE_TEACHER_DESK
} from "./eliteClassroomFurnitureV1.js";

import {
  DEFAULT_PLAYER_COLLISION_CONFIG,
  isCenterWithinBounds,
  collidesWithAnyObstacle,
  resolvePlayerCollision
} from "./playerCollision.js";

import {
  stepPlayerLocomotion
} from "./playerLocomotion.js";

const source = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
);

const start = source.indexOf(
  "const camera = new THREE.PerspectiveCamera("
);

const end = source.indexOf(
  "let renderer, controls",
  start
);

assert.ok(start >= 0 && end > start);

const initialize = compileFunction(
  source.slice(start, end) +
    "\nreturn { camera, bounds, obstacles };",
  [
    "THREE",
    "getEliteMovementBounds",
    "createEliteDeskObstacles",
    "createEliteChairObstacles",
    "ELITE_TEACHER_DESK"
  ]
);

function spawn() {
  return initialize(
    THREE,
    getEliteMovementBounds,
    createEliteDeskObstacles,
    createEliteChairObstacles,
    ELITE_TEACHER_DESK
  );
}

const radius = DEFAULT_PLAYER_COLLISION_CONFIG.radius;

test("Actual Elite camera preserves current FOV and eye height", () => {
  const { camera } = spawn();

  assert.equal(camera.fov, 60);
  assert.equal(camera.near, 0.1);
  assert.equal(camera.far, 250);
  assert.equal(camera.position.y, 1.65);

  const forward = camera.getWorldDirection(
    new THREE.Vector3()
  );

  assert.ok(forward.z < -0.99);
  assert.ok(Math.abs(forward.x) < 1e-9);
});

test("Actual camera spawn lies within radius-adjusted room boundaries", () => {
  const { camera, bounds } = spawn();

  assert.ok(
    isCenterWithinBounds(
      camera.position, bounds, radius
    )
  );

  assert.ok(
    bounds.maxZ - camera.position.z - radius > 0
  );
});

test("Actual spawn is clear of student and teacher furniture", () => {
  const { camera, obstacles } = spawn();

  assert.equal(obstacles.length, 46);

  assert.equal(
    collidesWithAnyObstacle(
      camera.position, obstacles, radius
    ),
    false
  );
});

test("First forward movement from spawn remains collision free", () => {
  const { camera, bounds, obstacles } = spawn();

  const direction = camera.getWorldDirection(
    new THREE.Vector3()
  );

  direction.y = 0;
  direction.normalize();

  const previousPosition = {
    x: camera.position.x,
    z: camera.position.z
  };

  const moved = stepPlayerLocomotion({
    position: previousPosition,
    velocity: { x: 0, z: 0 },
    input: { forward: true },
    yaw: Math.atan2(-direction.x, -direction.z),
    deltaSeconds: 0.05
  });

  const resolved = resolvePlayerCollision({
    previousPosition,
    proposedPosition: moved.position,
    bounds,
    obstacles,
    radius
  });

  assert.ok(resolved.z < previousPosition.z);
  assert.ok(Math.abs(resolved.x - previousPosition.x) < 1e-9);

  assert.ok(
    isCenterWithinBounds(resolved, bounds, radius)
  );

  assert.equal(
    collidesWithAnyObstacle(
      resolved, obstacles, radius
    ),
    false
  );
});

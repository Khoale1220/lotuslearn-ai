import assert from "node:assert/strict";
import test from "node:test";

import {
  INTERACTION_DISTANCE
} from "./classroomWorldContract.js";

import {
  createEliteDeskObstacles,
  createEliteChairObstacles
} from "./eliteClassroomDeskObstacles.js";

import {
  createEliteDeskFootprints,
  getEliteStudentAnchorPosition
} from "./eliteClassroomSeating.js";

import {
  getEliteMovementBounds
} from "./eliteClassroomRuntimePreview.js";

import {
  resolvePlayerCollision,
  collidesWithAnyObstacle,
  isCenterWithinBounds,
  DEFAULT_PLAYER_COLLISION_CONFIG
} from "./playerCollision.js";

const bounds = getEliteMovementBounds();

const radius = DEFAULT_PLAYER_COLLISION_CONFIG.radius;

const obstacles = [
  ...createEliteDeskObstacles([]),
  ...createEliteChairObstacles()
];

const footprints = createEliteDeskFootprints();

const aisleX = [
  (footprints[0].maxX + footprints[1].minX) / 2,
  (footprints[1].maxX + footprints[2].minX) / 2
];

const center = o => ({
  x: (o.minX + o.maxX) / 2,
  z: (o.minZ + o.maxZ) / 2
});

const legal = p =>
  isCenterWithinBounds(p, bounds, radius) &&
  !collidesWithAnyObstacle(p, obstacles, radius);

const contains = (o, p) =>
  p.x >= o.minX &&
  p.x <= o.maxX &&
  p.z >= o.minZ &&
  p.z <= o.maxZ;

const step = (p, q) =>
  resolvePlayerCollision({
    previousPosition: p,
    proposedPosition: q,
    bounds,
    obstacles,
    radius
  });

test("Elite furniture collision geometry is deterministic", () => {
  assert.equal(obstacles.length, 45);

  assert.equal(
    new Set(obstacles.map(o => o.obstacleKey)).size,
    45
  );

  assert.deepEqual([
    ...createEliteDeskObstacles([]),
    ...createEliteChairObstacles()
  ], obstacles);
});

test("Every Elite furniture AABB is finite and within playable bounds", () => {
  for (const o of obstacles) {
    for (const k of ["minX", "maxX", "minZ", "maxZ"]) {
      assert.ok(Number.isFinite(o[k]));
    }

    assert.ok(
      o.minX < o.maxX && o.minZ < o.maxZ,
      o.obstacleKey
    );

    assert.ok(
      o.minX >= bounds.minX && o.maxX <= bounds.maxX,
      o.obstacleKey
    );

    assert.ok(
      o.minZ >= bounds.minZ && o.maxZ <= bounds.maxZ,
      o.obstacleKey
    );
  }
});

test("Each student anchor corresponds to its chair and paired desk", () => {
  for (let i = 0; i < 30; i++) {
    const a = getEliteStudentAnchorPosition(i);

    const chair = obstacles.find(
      o => o.kind === "chair" && o.seatIndex === i
    );

    const f = footprints.find(
      o => o.seatIndices.includes(i)
    );

    assert.ok(chair && f);
    assert.ok(contains(chair, a), chair.obstacleKey);

    const desk = obstacles.find(
      o => o.obstacleKey === `desk:${f.id}`
    );

    assert.ok(desk);

    assert.ok(
      Math.hypot(
        a.x - center(desk).x,
        a.z - center(desk).z
      ) <= INTERACTION_DISTANCE
    );
  }
});

test("Player cannot enter any desk or chair from either legal aisle", () => {
  for (const o of obstacles) {
    const q = center(o);

    const starts = aisleX
      .map(x => ({ x, z: q.z }))
      .filter(legal);

    assert.ok(
      starts.length > 0,
      `No legal probe: ${o.obstacleKey}`
    );

    for (const p of starts) {
      const result = step(p, q);

      assert.ok(legal(result), o.obstacleKey);
      assert.ok(!contains(o, result), o.obstacleKey);
    }
  }
});

test("Both aisles remain traversable with all 45 colliders", () => {
  for (const x of aisleX) {
    let p = { x, z: 3.3 };

    assert.ok(legal(p));

    for (let i = 1; i <= 90; i++) {
      const q = { x, z: 3.3 - i * 0.07 };

      p = step(p, q);

      assert.ok(legal(p));

      assert.ok(
        Math.abs(p.x - q.x) < 1e-8 &&
        Math.abs(p.z - q.z) < 1e-8
      );
    }
  }
});

test("All student anchors have a collision-free aisle point within interaction range", () => {
  for (let i = 0; i < 30; i++) {
    const a = getEliteStudentAnchorPosition(i);

    assert.ok(
      aisleX.some(
        x => legal({ x, z: a.z }) &&
          Math.abs(x - a.x) <= INTERACTION_DISTANCE
      ),
      `Seat ${i}`
    );
  }
});

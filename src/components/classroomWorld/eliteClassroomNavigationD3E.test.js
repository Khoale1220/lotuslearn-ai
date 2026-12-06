import test from "node:test";
import assert from "node:assert/strict";

import {
  createEliteDeskObstacles
} from "./eliteClassroomDeskObstacles.js";

import {
  ELITE_SEATING_PLAN
} from "./eliteClassroomSeating.js";

import {
  getEliteMovementBounds
} from "./eliteClassroomRuntimePreview.js";

import {
  resolvePlayerCollision
} from "./playerCollision.js";

const desks = createEliteDeskObstacles([]);
const [left, center, right] = desks.slice(0, 3);
const bounds = getEliteMovementBounds();
const radius = 0.35;

test("All four Elite aisles have navigation clearance", () => {
  const clearances = [
    left.minX - bounds.minX - 2 * radius,
    center.minX - left.maxX - 2 * radius,
    right.minX - center.maxX - 2 * radius,
    bounds.maxX - right.maxX - 2 * radius
  ];

  for (const [i, value] of clearances.entries()) {
    assert.ok(
      value >= 0.12 - 1e-8,
      `Aisle ${i + 1} clearance=${value}`
    );
  }
});

test("Player traverses two internal aisles", () => {
  const teacher = {
    minX: 1.55, maxX: 2.75,
    minZ: -3.815, maxZ: -3.265
  };

  const obstacles = [...desks, teacher];

  const lanes = [
    (left.maxX + center.minX) / 2,
    (center.maxX + right.minX) / 2
  ];

  for (const x of lanes) {
    let previousPosition = { x, z: 3.55 };

    for (let step = 0; step < 95; step++) {
      const proposedPosition = {
        x,
        z: 3.55 - (step + 1) * 0.07
      };

      const result = resolvePlayerCollision({
        previousPosition,
        proposedPosition,
        bounds,
        obstacles,
        radius
      });

      assert.ok(
        Math.abs(result.z - proposedPosition.z) < 1e-8,
        `Blocked lane ${x} at step ${step}`
      );

      previousPosition = result;
    }
  }
});

test("Two chairs fit each narrowed desk", () => {
  assert.equal(ELITE_SEATING_PLAN.deskHalfWidth, 0.60);
  assert.ok(
    ELITE_SEATING_PLAN.seatOffsetX + 0.43 / 2 <=
    ELITE_SEATING_PLAN.deskHalfWidth
  );
});
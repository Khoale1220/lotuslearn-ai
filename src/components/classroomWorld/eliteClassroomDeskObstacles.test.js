import test from "node:test";
import assert from "node:assert/strict";

import {
  createEliteDeskObstacles
} from "./eliteClassroomDeskObstacles.js";

import {
  createEliteDeskFootprints
} from "./eliteClassroomSeating.js";

import {
  ELITE_CLASSROOM_GEOMETRY as room
} from "./eliteClassroomGeometry.js";

import {
  resolvePlayerCollision
} from "./playerCollision.js";

const roster = (...indices) =>
  indices.map(seatIndex => ({
    studentKey: `s-${seatIndex}`,
    seatIndex
  }));

test("Paired students share one physical collider", () => {
  const result = createEliteDeskObstacles(roster(0, 1));

  assert.equal(result.length, 15);

  const desk = createEliteDeskFootprints()[0];

  for (const key of ["minX", "maxX", "minZ", "maxZ"]) {
    assert.equal(result[0][key], desk[key]);
  }

  assert.ok(Object.isFrozen(result));
  assert.ok(Object.isFrozen(result[0]));
});

test("Thirty students use fifteen non-overlapping desk colliders", () => {
  const students = roster(
    ...Array.from({ length: 30 }, (_, i) => i)
  );

  const result = createEliteDeskObstacles(students);

  assert.equal(result.length, 15);

  for (const [index, a] of result.entries()) {
    assert.ok(a.minX >= -room.width / 2);
    assert.ok(a.maxX <= room.width / 2);
    assert.ok(a.minZ >= -room.depth / 2);
    assert.ok(a.maxZ <= room.depth / 2);

    for (const b of result.slice(index + 1)) {
      const dx =
        Math.min(a.maxX, b.maxX) -
        Math.max(a.minX, b.minX);

      const dz =
        Math.min(a.maxZ, b.maxZ) -
        Math.max(a.minZ, b.minZ);

      assert.ok(dx <= 0 || dz <= 0);
    }
  }
});

test("Player can traverse the central aisle", () => {
  const students = roster(
    ...Array.from({ length: 30 }, (_, i) => i)
  );

  const obstacles = createEliteDeskObstacles(students);

  const bounds = {
    minX: -room.width / 2,
    maxX: room.width / 2,
    minZ: -room.depth / 2,
    maxZ: room.depth / 2
  };

  const left = obstacles[0];
  const center = obstacles[1];

  const aisleWidth = center.minX - left.maxX;
  const aisleX = (left.maxX + center.minX) / 2;

  assert.ok(aisleWidth > 0.7);

  let current = {
    x: aisleX,
    z: 3.3
  };

  for (let step = 0; step < 90; step++) {
    const proposed = {
      x: aisleX,
      z: 3.3 - step * 0.07
    };

    const resolved = resolvePlayerCollision({
      previousPosition: current,
      proposedPosition: proposed,
      bounds,
      obstacles,
      radius: 0.35
    });

    assert.ok(
      Math.abs(resolved.z - proposed.z) < 1e-8,
      `Aisle blocked at step ${step}`
    );

    current = resolved;
  }
});

test("Invalid seats and duplicate occupancy fail closed", () => {
  assert.throws(
    () => createEliteDeskObstacles(roster(0, 0)),
    /Duplicate/
  );

  assert.throws(
    () => createEliteDeskObstacles(roster(30)),
    RangeError
  );

  assert.throws(
    () => createEliteDeskObstacles(roster(-1)),
    RangeError
  );

  assert.throws(
    () => createEliteDeskObstacles(null),
    TypeError
  );
});

test("Empty roster creates no invisible collision", () => {
  assert.equal(createEliteDeskObstacles([]).length, 15);
});
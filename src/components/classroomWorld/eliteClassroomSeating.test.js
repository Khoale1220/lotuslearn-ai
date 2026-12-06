import test from "node:test";
import assert from "node:assert/strict";

import {
  ELITE_SEATING_PLAN,
  getEliteSeatPosition,
  createEliteDeskFootprints
} from "./eliteClassroomSeating.js";

import {
  ELITE_CLASSROOM_GEOMETRY as room
} from "./eliteClassroomGeometry.js";

const seats = Array.from(
  { length: 30 },
  (_, i) => getEliteSeatPosition(i)
);

const desks = createEliteDeskFootprints();

test("30 stable seats face the front board", () => {
  assert.equal(ELITE_SEATING_PLAN.rows, 5);
  assert.equal(ELITE_SEATING_PLAN.seatsPerRow, 6);

  assert.deepEqual(
    ELITE_SEATING_PLAN.frontDirection,
    { x: 0, z: -1 }
  );

  assert.equal(
    new Set(seats.map(s => `${s.x}/${s.z}`)).size,
    30
  );

  for (let i = 0; i < seats.length; i++) {
    assert.deepEqual(seats[i], getEliteSeatPosition(i));
    assert.equal(seats[i].y, 0);
    assert.ok(Math.abs(seats[i].x) < room.width / 2);
    assert.ok(Math.abs(seats[i].z) < room.depth / 2);
  }
});

test("15 desks fit inside walls without overlap", () => {
  assert.equal(desks.length, 15);

  assert.equal(
    new Set(desks.map(d => d.id)).size,
    15
  );

  for (let i = 0; i < desks.length; i++) {
    const a = desks[i];

    assert.ok(a.minX > -room.width / 2);
    assert.ok(a.maxX < room.width / 2);
    assert.ok(a.minZ > -room.depth / 2);
    assert.ok(a.maxZ < room.depth / 2);

    for (const b of desks.slice(i + 1)) {
      const overlapX =
        Math.min(a.maxX, b.maxX) -
        Math.max(a.minX, b.minX);

      const overlapZ =
        Math.min(a.maxZ, b.maxZ) -
        Math.max(a.minZ, b.minZ);

      assert.ok(
        overlapX <= 0 || overlapZ <= 0,
        `${a.id} overlaps ${b.id}`
      );
    }
  }
});

test("Every seat belongs to one paired desk", () => {
  const indices = desks.flatMap(d => d.seatIndices);

  assert.deepEqual(
    indices.slice().sort((a, b) => a - b),
    Array.from({ length: 30 }, (_, i) => i)
  );

  for (const desk of desks) {
    for (const index of desk.seatIndices) {
      const seat = getEliteSeatPosition(index);

      assert.ok(
        seat.x >= desk.minX &&
        seat.x <= desk.maxX
      );

      assert.ok(
        seat.z >= desk.minZ &&
        seat.z <= desk.maxZ
      );
    }
  }
});

test("Desk aisles and wall clearances are preserved", () => {
  const first = desks.slice(0, 3);

  assert.ok(
    first[1].minX - first[0].maxX >= 0.75
  );

  assert.ok(
    first[2].minX - first[1].maxX >= 0.75
  );

  assert.ok(
    first[0].minX + room.width / 2 >= 0.70
  );

  assert.ok(
    room.width / 2 - first[2].maxX >= 0.70
  );
});

test("Invalid seat indices are rejected", () => {
  for (const index of [
    -1, 0.5, 30, 999, NaN, Infinity
  ]) {
    assert.throws(
      () => getEliteSeatPosition(index),
      RangeError
    );
  }
});
import assert from "node:assert/strict";
import test from "node:test";
import {
  createEliteDeskObstacles,
  createEliteChairObstacles
} from "./eliteClassroomDeskObstacles.js";
import {
  createEliteDeskFootprints,
  getEliteStudentAnchorPosition,
  ELITE_CHAIR_FOOTPRINT
} from "./eliteClassroomSeating.js";

const roster = Array.from({ length: 30 }, (_, seatIndex) => ({
  studentKey: `student-${seatIndex}`,
  seatIndex
}));

test("Elite desks have deterministic paired physical identities and bounds", () => {
  const desks = createEliteDeskObstacles(roster);
  const footprints = createEliteDeskFootprints();

  assert.equal(desks.length, 15);
  assert.equal(footprints.length, 15);
  assert.equal(new Set(desks.map(d => d.obstacleKey)).size, 15);

  for (const [i, d] of desks.entries()) {
    const f = footprints[i];

    assert.equal(d.obstacleKey, `desk:${f.id}`);
    assert.equal(d.kind, "desk");
    assert.equal(d.studentKey, null);
    assert.equal(d.seatIndex, null);

    for (const k of ["minX", "maxX", "minZ", "maxZ"]) {
      assert.equal(d[k], f[k]);
    }

    assert.equal(f.seatIndices.length, 2);
  }

  assert.deepEqual(
    footprints.flatMap(f => f.seatIndices),
    roster.map(s => s.seatIndex)
  );
});

test("Physical desk geometry is independent of occupancy and roster order", () => {
  const full = createEliteDeskObstacles(roster);

  for (const input of [
    [],
    [roster[0]],
    roster.slice().reverse()
  ]) {
    assert.deepEqual(createEliteDeskObstacles(input), full);
  }
});

test("All thirty chair colliders align with student anchors", () => {
  const chairs = createEliteChairObstacles();

  assert.equal(chairs.length, 30);
  assert.equal(new Set(chairs.map(c => c.obstacleKey)).size, 30);

  for (const [i, c] of chairs.entries()) {
    const a = getEliteStudentAnchorPosition(i);

    assert.equal(c.obstacleKey, `chair:elite:${i}`);
    assert.equal(c.kind, "chair");
    assert.equal(c.studentKey, null);
    assert.equal(c.seatIndex, i);

    assert.equal(
      c.minX,
      a.x - ELITE_CHAIR_FOOTPRINT.width / 2
    );

    assert.equal(
      c.maxX,
      a.x + ELITE_CHAIR_FOOTPRINT.width / 2
    );

    assert.ok(c.minZ < a.z && c.maxZ > a.z);
  }
});

test("Desk and chair descriptors are immutable", () => {
  for (const list of [
    createEliteDeskObstacles(roster),
    createEliteChairObstacles()
  ]) {
    assert.ok(Object.isFrozen(list));

    for (const item of list) {
      assert.ok(Object.isFrozen(item));
    }
  }
});

test("All furniture has finite nondegenerate AABBs", () => {
  for (const d of [
    ...createEliteDeskObstacles(roster),
    ...createEliteChairObstacles()
  ]) {
    for (const k of ["minX", "maxX", "minZ", "maxZ"]) {
      assert.ok(Number.isFinite(d[k]), `${d.obstacleKey}:${k}`);
    }

    assert.ok(d.minX < d.maxX);
    assert.ok(d.minZ < d.maxZ);
  }
});

test("Malformed roster and student identity fail closed", () => {
  for (const bad of [
    null,
    {},
    [null],
    [{ studentKey: "", seatIndex: 0 }],
    [{ studentKey: " ", seatIndex: 0 }]
  ]) {
    assert.throws(
      () => createEliteDeskObstacles(bad),
      TypeError
    );
  }
});

test("Invalid or nonintegral seats fail closed", () => {
  for (const seatIndex of [-1, 30, 0.5, NaN]) {
    assert.throws(
      () => createEliteDeskObstacles([
        { studentKey: "s", seatIndex }
      ]),
      RangeError
    );
  }
});

test("Duplicate student keys or occupied seats are rejected", () => {
  assert.throws(
    () => createEliteDeskObstacles([
      { studentKey: "s", seatIndex: 0 },
      { studentKey: "s", seatIndex: 1 }
    ]),
    /Duplicate/
  );

  assert.throws(
    () => createEliteDeskObstacles([
      { studentKey: "s1", seatIndex: 0 },
      { studentKey: "s2", seatIndex: 0 }
    ]),
    /Duplicate/
  );
});

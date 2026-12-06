import test from "node:test";
import assert from "node:assert/strict";

import { seatToWorld } from "./classroomWorldContract.js";
import {
  getEliteStudentAnchorPosition
} from "./eliteClassroomSeating.js";
import {
  projectEliteStudentRoster
} from "./eliteClassroomRuntimePreview.js";

test("Legacy seating remains unchanged", () => {
  for (let i = 0; i < 36; i++) {
    const row = Math.floor(i / 6);
    const column = i % 6;

    assert.deepEqual(seatToWorld(i), {
      x: (column - 2.5) * 2,
      y: 0,
      z: -4 - row * 2.5
    });
  }
});

test("Elite preview owns independent student anchors", () => {
  const roster = Array.from(
    { length: 30 },
    (_, seatIndex) => ({
      studentKey: `student-${seatIndex}`,
      seatIndex
    })
  );

  const projected = projectEliteStudentRoster(roster);

  assert.equal(projected.length, 30);

  for (let i = 0; i < 30; i++) {
    assert.deepEqual(
      projected[i].position,
      getEliteStudentAnchorPosition(i)
    );
  }
});

test("Elite capacity does not alter legacy overflow", () => {
  assert.throws(
    () => projectEliteStudentRoster([
      { studentKey: "overflow", seatIndex: 30 }
    ]),
    RangeError
  );

  assert.deepEqual(seatToWorld(30), {
    x: -5, y: 0, z: -16.5
  });
});
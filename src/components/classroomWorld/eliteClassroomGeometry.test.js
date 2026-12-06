import test from "node:test";
import assert from "node:assert/strict";

import {
  ELITE_CLASSROOM_GEOMETRY as room,
  getWallSegments,
  isWallSolidAt
} from "./eliteClassroomGeometry.js";

function envelope(segment, wall) {
  const axis = ["left", "right"].includes(wall) ? "z" : "x";

  return [
    segment.position[axis] - segment.size[axis] / 2,
    segment.position[axis] + segment.size[axis] / 2,
    segment.position.y - segment.size.y / 2,
    segment.position.y + segment.size.y / 2
  ];
}

test("Elite classroom geometry has one aperture authority", () => {
  assert.deepEqual(
    [room.width, room.depth, room.height],
    [7.2, 8.8, 3.4]
  );

  assert.equal(
    room.openings.filter(
      o => o.kind === "window" &&
        o.wall === "left" &&
        o.view === "ocean"
    ).length,
    3
  );

  assert.equal(
    room.openings.filter(
      o => o.kind === "door" &&
        o.wall === "right" &&
        o.view === "corridor"
    ).length,
    1
  );

  for (const wall of ["front", "rear", "left", "right"]) {
    assert.ok(getWallSegments(wall).length > 0);
  }
});

test("Openings have no wall and surrounding areas remain solid", () => {
  for (const o of room.openings) {
    assert.equal(
      isWallSolidAt(o.wall, o.center, o.sill + o.height / 2),
      false,
      o.id
    );

    assert.equal(
      isWallSolidAt(o.wall, o.center, o.sill + o.height + 0.05),
      true,
      o.id
    );

    if (o.sill > 0) {
      assert.equal(
        isWallSolidAt(o.wall, o.center, o.sill / 2),
        true,
        o.id
      );
    }
  }
});

test("Wall segments do not overlap apertures", () => {
  for (const wall of ["front", "rear", "left", "right"]) {
    for (const solid of getWallSegments(wall)) {
      const [a, b, bottom, top] = envelope(solid, wall);

      assert.ok(
        solid.size.x > 0 &&
        solid.size.y > 0 &&
        solid.size.z > 0
      );

      for (const o of room.openings.filter(i => i.wall === wall)) {
        const dx =
          Math.min(b, o.center + o.width / 2) -
          Math.max(a, o.center - o.width / 2);

        const dy =
          Math.min(top, o.sill + o.height) -
          Math.max(bottom, o.sill);

        assert.ok(
          dx <= 1e-8 || dy <= 1e-8,
          `${wall} intersects ${o.id}`
        );
      }
    }
  }
});

test("Sampled walls match the architectural aperture contract", () => {
  for (const wall of ["front", "rear", "left", "right"]) {
    const half = (
      ["front", "rear"].includes(wall)
        ? room.width
        : room.depth
    ) / 2;

    const solids = getWallSegments(wall);

    for (let along = -half + 0.037; along < half; along += 0.173) {
      for (let y = 0.031; y < room.height; y += 0.191) {
        const covered = solids.some(s => {
          const [a, b, bottom, top] = envelope(s, wall);

          return (
            along > a &&
            along < b &&
            y > bottom &&
            y < top
          );
        });

        assert.equal(
          covered,
          isWallSolidAt(wall, along, y),
          `${wall}: ${along},${y}`
        );
      }
    }
  }
});

test("Unknown wall names are rejected", () => {
  assert.throws(() => getWallSegments("ocean"), RangeError);
  assert.throws(() => isWallSolidAt("ocean", 0, 1), RangeError);
});
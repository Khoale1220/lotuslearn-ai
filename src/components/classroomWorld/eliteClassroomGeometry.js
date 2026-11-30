const ELITE_CLASSROOM_GEOMETRY = Object.freeze({
  width: 7.2,
  depth: 8.8,
  height: 3.4,
  wallThickness: 0.16,
  openings: Object.freeze([
    Object.freeze({
      id: "left-window-front",
      wall: "left",
      kind: "window",
      center: -2.55,
      width: 1.45,
      sill: 1.05,
      height: 1.55,
      view: "ocean"
    }),
    Object.freeze({
      id: "left-window-middle",
      wall: "left",
      kind: "window",
      center: 0,
      width: 1.45,
      sill: 1.05,
      height: 1.55,
      view: "ocean"
    }),
    Object.freeze({
      id: "left-window-rear",
      wall: "left",
      kind: "window",
      center: 2.55,
      width: 1.45,
      sill: 1.05,
      height: 1.55,
      view: "ocean"
    }),
    Object.freeze({
      id: "right-corridor-door",
      wall: "right",
      kind: "door",
      center: 2.7,
      width: 1.05,
      sill: 0,
      height: 2.2,
      view: "corridor"
    })
  ])
});

function getWallHalfLength(wall, spec = ELITE_CLASSROOM_GEOMETRY) {
  if (!["front", "rear", "left", "right"].includes(wall)) {
    throw new RangeError("Unknown classroom wall");
  }

  return (
    wall === "front" || wall === "rear"
      ? spec.width
      : spec.depth
  ) / 2;
}

function getWallSegments(wall, spec = ELITE_CLASSROOM_GEOMETRY) {
  const half = getWallHalfLength(wall, spec);

  const openings = spec.openings
    .filter(opening => opening.wall === wall)
    .sort((a, b) => a.center - b.center);

  const segments = [];

  function addSegment(from, to, bottom, top) {
    if (to - from <= 1e-8 || top - bottom <= 1e-8) {
      return;
    }

    const middle = (from + to) / 2;
    const verticalCenter = (bottom + top) / 2;
    const horizontalSize = to - from;
    const verticalSize = top - bottom;
    const t = spec.wallThickness;

    const position =
      wall === "front"
        ? { x: middle, y: verticalCenter, z: -spec.depth / 2 }
        : wall === "rear"
          ? { x: middle, y: verticalCenter, z: spec.depth / 2 }
          : {
              x: wall === "left"
                ? -spec.width / 2
                : spec.width / 2,
              y: verticalCenter,
              z: middle
            };

    const size =
      wall === "front" || wall === "rear"
        ? { x: horizontalSize, y: verticalSize, z: t }
        : { x: t, y: verticalSize, z: horizontalSize };

    segments.push(Object.freeze({
      wall,
      position: Object.freeze(position),
      size: Object.freeze(size)
    }));
  }

  let cursor = -half;

  for (const opening of openings) {
    const begin = opening.center - opening.width / 2;
    const end = opening.center + opening.width / 2;
    const top = opening.sill + opening.height;

    if (
      begin < cursor - 1e-8 ||
      begin < -half ||
      end > half ||
      top > spec.height ||
      opening.sill < 0
    ) {
      throw new RangeError(
        `Invalid or overlapping opening: ${opening.id}`
      );
    }

    addSegment(cursor, begin, 0, spec.height);
    addSegment(begin, end, 0, opening.sill);
    addSegment(begin, end, top, spec.height);

    cursor = end;
  }

  addSegment(cursor, half, 0, spec.height);

  return Object.freeze(segments);
}

function isWallSolidAt(
  wall,
  along,
  y,
  spec = ELITE_CLASSROOM_GEOMETRY
) {
  const half = getWallHalfLength(wall, spec);

  if (
    !Number.isFinite(along) ||
    !Number.isFinite(y) ||
    Math.abs(along) > half ||
    y < 0 ||
    y > spec.height
  ) {
    return false;
  }

  return !spec.openings.some(opening =>
    opening.wall === wall &&
    Math.abs(along - opening.center) < opening.width / 2 &&
    y > opening.sill &&
    y < opening.sill + opening.height
  );
}

export {
  ELITE_CLASSROOM_GEOMETRY,
  getWallSegments,
  isWallSolidAt
};
import { ELITE_CLASSROOM_GEOMETRY } from "./eliteClassroomGeometry.js";

// Provisional dimensions, not measured school dimensions.
const ELITE_SEATING_PLAN = Object.freeze({
  rows: 5,
  seatsPerRow: 6,
  pairCentersX: Object.freeze([-2.05, 0, 2.05]),
  firstRowZ: -2.25,
  rowPitch: 1.12,
  seatOffsetX: 0.33,
  deskHalfWidth: 0.60,
  deskHalfDepth: 0.38,
  frontDirection: Object.freeze({ x: 0, z: -1 })
});

function getEliteSeatPosition(
  seatIndex,
  plan = ELITE_SEATING_PLAN
) {
  if (
    !Number.isInteger(seatIndex) ||
    seatIndex < 0 ||
    seatIndex >= plan.rows * plan.seatsPerRow
  ) {
    throw new RangeError(
      "Elite seatIndex must be between 0 and 29"
    );
  }

  const row = Math.floor(seatIndex / plan.seatsPerRow);
  const column = seatIndex % plan.seatsPerRow;
  const pair = Math.floor(column / 2);

  const offset = column % 2 === 0
    ? -plan.seatOffsetX
    : plan.seatOffsetX;

  return Object.freeze({
    x: plan.pairCentersX[pair] + offset,
    y: 0,
    z: plan.firstRowZ + row * plan.rowPitch
  });
}

function createEliteDeskFootprints(
  spec = ELITE_CLASSROOM_GEOMETRY,
  plan = ELITE_SEATING_PLAN
) {
  const footprints = [];
  const inset = spec.wallThickness / 2;

  for (let row = 0; row < plan.rows; row++) {
    const centerZ = plan.firstRowZ + row * plan.rowPitch;

    for (
      let pair = 0;
      pair < plan.pairCentersX.length;
      pair++
    ) {
      const centerX = plan.pairCentersX[pair];

      const footprint = Object.freeze({
        id: `elite-desk-${row + 1}-${pair + 1}`,

        seatIndices: Object.freeze([
          row * plan.seatsPerRow + pair * 2,
          row * plan.seatsPerRow + pair * 2 + 1
        ]),

        minX: centerX - plan.deskHalfWidth,
        maxX: centerX + plan.deskHalfWidth,
        minZ: centerZ - plan.deskHalfDepth,
        maxZ: centerZ + plan.deskHalfDepth
      });

      if (
        footprint.minX <= -spec.width / 2 + inset ||
        footprint.maxX >= spec.width / 2 - inset ||
        footprint.minZ <= -spec.depth / 2 + inset ||
        footprint.maxZ >= spec.depth / 2 - inset
      ) {
        throw new RangeError(
          `Desk outside room: ${footprint.id}`
        );
      }

      footprints.push(footprint);
    }
  }

  return Object.freeze(footprints);
}

const ELITE_CHAIR_FOOTPRINT = Object.freeze({
  width: 0.43,
  seatDepth: 0.39,
  backOffsetZ: 0.18,
  backDepth: 0.055
});

const ELITE_CHAIR_REAR_OFFSET = 0.51;

function getEliteStudentAnchorPosition(seatIndex) {
  const deskSeat = getEliteSeatPosition(seatIndex);

  return Object.freeze({
    x: deskSeat.x,
    y: deskSeat.y,
    z: deskSeat.z + ELITE_CHAIR_REAR_OFFSET
  });
}

export {
  ELITE_SEATING_PLAN,
  ELITE_CHAIR_FOOTPRINT,
  getEliteSeatPosition,
  getEliteStudentAnchorPosition,
  createEliteDeskFootprints
};
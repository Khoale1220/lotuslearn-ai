import {
  createEliteDeskFootprints,
  ELITE_SEATING_PLAN,
  ELITE_CHAIR_FOOTPRINT,
  getEliteStudentAnchorPosition
} from "./eliteClassroomSeating.js";

function createEliteDeskObstacles(roster) {
  if (!Array.isArray(roster)) {
    throw new TypeError("roster must be an array");
  }

  const desks = createEliteDeskFootprints();
  const usedSeats = new Set();
  const usedStudents = new Set();

  for (const student of roster) {
    if (
      !student ||
      typeof student.studentKey !== "string" ||
      student.studentKey.trim().length === 0
    ) {
      throw new TypeError("Student must have a valid studentKey");
    }

    const { seatIndex, studentKey } = student;

    if (
      !Number.isInteger(seatIndex) ||
      seatIndex < 0 ||
      seatIndex >= 30
    ) {
      throw new RangeError("Elite collision seats must be 0 through 29");
    }

    if (
      usedSeats.has(seatIndex) ||
      usedStudents.has(studentKey)
    ) {
      throw new Error("Duplicate student key or occupied seat");
    }

    usedSeats.add(seatIndex);
    usedStudents.add(studentKey);
  }

  // Physical desks remain present even when roster is empty.
  return Object.freeze(
    desks.map(desk => Object.freeze({
      obstacleKey: `desk:${desk.id}`,
      kind: "desk",
      studentKey: null,
      seatIndex: null,
      minX: desk.minX,
      maxX: desk.maxX,
      minZ: desk.minZ,
      maxZ: desk.maxZ
    }))
  );
}

function createEliteChairObstacles() {
  const dimensions = ELITE_CHAIR_FOOTPRINT;

  const capacity =
    ELITE_SEATING_PLAN.rows *
    ELITE_SEATING_PLAN.seatsPerRow;

  const halfWidth = dimensions.width / 2;

  const front = Math.min(
    -dimensions.seatDepth / 2,
    dimensions.backOffsetZ - dimensions.backDepth / 2
  );

  const rear = Math.max(
    dimensions.seatDepth / 2,
    dimensions.backOffsetZ + dimensions.backDepth / 2
  );

  return Object.freeze(
    Array.from({ length: capacity }, (_, seatIndex) => {
      const anchor = getEliteStudentAnchorPosition(seatIndex);

      return Object.freeze({
        obstacleKey: "chair:elite:" + seatIndex,
        kind: "chair",
        studentKey: null,
        seatIndex,
        minX: anchor.x - halfWidth,
        maxX: anchor.x + halfWidth,
        minZ: anchor.z + front,
        maxZ: anchor.z + rear
      });
    })
  );
}

export {
  createEliteDeskObstacles,
  createEliteChairObstacles
};
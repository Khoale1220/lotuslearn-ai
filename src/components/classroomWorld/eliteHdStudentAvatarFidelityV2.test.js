import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  ELITE_HD_AVATAR_VARIANT_COUNT,
  createEliteHdStudentAvatarGeometry
} from "./eliteHdStudentAvatarFidelityV2.js";
import {
  createEliteStudentRosterController
} from "./eliteClassroomRuntimePreview.js";

test("HF06 CHAR-V2 HD variants retain seated bounds and clothing diversity", () => {
  assert.equal(ELITE_HD_AVATAR_VARIANT_COUNT, 8);
  const garments = new Set();
  const hairstyles = new Set();

  for (let i = 0; i < ELITE_HD_AVATAR_VARIANT_COUNT; i++) {
    const g = createEliteHdStudentAvatarGeometry(i);
    try {
      assert.ok(g.getAttribute("position").count > 100);
      assert.equal(g.getAttribute("position").count,
        g.getAttribute("color").count);
      assert.ok(g.boundingBox.min.y >= 0.06);
      assert.ok(g.boundingBox.max.y <= 1.18);
      assert.ok(g.boundingBox.min.x >= -0.29);
      assert.ok(g.boundingBox.max.x <= 0.29);
      garments.add(g.userData.syntheticAppearance.lowerGarment);
      hairstyles.add(g.userData.syntheticAppearance.hair);
    } finally {
      g.dispose();
    }
  }

  assert.deepEqual([...garments].sort(), ["skirt", "trousers"]);
  assert.equal(hairstyles.size, 8);
});

test("HF06 CHAR-V2 maps twelve synthetic seats to shared HD variants", () => {
  const scene = new THREE.Scene();
  const interactiveMeshes = [];
  const controller = createEliteStudentRosterController({
    scene,
    interactiveMeshes,
    palette: { id: "hd" }
  });

  const ids = Array.from(
    { length: 12 }, (_, i) => `synthetic-student-${i + 1}`
  );
  const store = {
    keys: () => ids,
    requireStudent: key => ({ studentKey: key })
  };

  try {
    const state = controller.syncStore(store);
    assert.equal(state.totalCount, 12);
    assert.equal(state.visibleCount, 12);

    const students = interactiveMeshes.filter(
      mesh => mesh.name === "elite-seated-student"
    );
    assert.equal(students.length, 12);

    const byKey = new Map(
      students.map(mesh => [mesh.userData.studentKey, mesh])
    );
    assert.equal(byKey.size, 12);

    for (let seat = 0; seat < ids.length; seat++) {
      const appearance =
        byKey.get(ids[seat]).geometry.userData.syntheticAppearance;
      assert.equal(
        appearance.preset,
        seat % ELITE_HD_AVATAR_VARIANT_COUNT
      );
    }

    assert.equal(
      students.filter(mesh =>
        mesh.geometry.userData.syntheticAppearance.lowerGarment === "skirt"
      ).length,
      6
    );
  } finally {
    controller.dispose();
  }
});
test("HF06 V3 facial detail preserves geometry contracts", () => {
  const baseline = [
    4536, 4992, 4536, 5196,
    4536, 4992, 4536, 5568
  ];

  const irisColors = new Set();
  const expressions = new Set();

  for (let i = 0; i < ELITE_HD_AVATAR_VARIANT_COUNT; i++) {
    const g = createEliteHdStudentAvatarGeometry(i);

    try {
      const face = g.userData.facialDetail;
      assert.equal(face?.revision, 3);

      const position = g.getAttribute("position");
      const color = g.getAttribute("color");
      const normal = g.getAttribute("normal");
      const uv = g.getAttribute("uv");

      assert.ok(position && color && normal && uv);
      assert.equal(position.count, color.count);
      assert.equal(position.count, normal.count);
      assert.equal(position.count, uv.count);

      const triangles = g.index
        ? g.index.count / 3
        : position.count / 3;

      assert.ok(triangles > baseline[i]);
      assert.ok(triangles < 11000);

      assert.ok(g.boundingBox.min.y >= 0.06);
      assert.ok(g.boundingBox.max.y <= 1.18);

      const target = new THREE.Color(0xeee6dc);
      let scleraFound = false;

      for (let k = 0; k < color.count; k++) {
        if (
          Math.abs(color.getX(k) - target.r) < 0.0001 &&
          Math.abs(color.getY(k) - target.g) < 0.0001 &&
          Math.abs(color.getZ(k) - target.b) < 0.0001
        ) {
          scleraFound = true;
          break;
        }
      }

      assert.ok(scleraFound, "Eye detail color must exist");
      irisColors.add(face.irisColor);
      expressions.add(face.expression);
    } finally {
      g.dispose();
    }
  }

  assert.equal(irisColors.size, 4);
  assert.ok(expressions.size >= 3);
});
test("HF06 V3 P0.1 natural proportions preserve bounds", () => {
  for (let i = 0; i < ELITE_HD_AVATAR_VARIANT_COUNT; i++) {
    const geometry = createEliteHdStudentAvatarGeometry(i);

    try {
      assert.equal(
        geometry.userData.facialDetail?.anatomyTuning,
        "v3-p0-1"
      );

      const position = geometry.getAttribute("position");
      const normal = geometry.getAttribute("normal");
      const color = geometry.getAttribute("color");
      const uv = geometry.getAttribute("uv");

      assert.ok(position && normal && color && uv);
      assert.equal(position.count, normal.count);
      assert.equal(position.count, color.count);
      assert.equal(position.count, uv.count);

      const bounds = geometry.boundingBox;

      assert.ok(bounds.min.x >= -0.27);
      assert.ok(bounds.max.x <= 0.27);
      assert.ok(bounds.min.y >= 0.06);
      assert.ok(bounds.max.y <= 1.18);
    } finally {
      geometry.dispose();
    }
  }
});
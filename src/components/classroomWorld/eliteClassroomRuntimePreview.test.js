import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  projectEliteStudentRoster,
  getEliteMovementBounds,
  createEliteClassroomRuntimePreview
} from "./eliteClassroomRuntimePreview.js";

test("Elite preview preserves ocean and lighting", () => {
  const scene = new THREE.Scene();

  const ocean = new THREE.Group();
  ocean.name = "cw15-ocean-sky-world";

  const lighting = new THREE.Group();
  lighting.name = "classroom-lighting-v2";

  const oldFurniture = new THREE.Group();
  oldFurniture.name = "classroom-furniture-v2";

  scene.add(ocean, lighting, oldFurniture);

  const preview = createEliteClassroomRuntimePreview({ scene });

  try {
    assert.equal(ocean.visible, true);
    assert.equal(lighting.visible, true);
    assert.equal(oldFurniture.visible, false);

    assert.equal(preview.getSnapshot().active, true);
    assert.equal(preview.getSnapshot().deskCount, 15);
    assert.equal(preview.getSnapshot().chairCount, 30);
    assert.ok(preview.getSnapshot().wallMeshCount > 0);
  } finally {
    preview.dispose();
  }

  assert.equal(oldFurniture.visible, true);
  assert.equal(scene.children.length, 3);
});

test("Elite preview has window openings in physical walls", () => {
  const scene = new THREE.Scene();
  const preview = createEliteClassroomRuntimePreview({ scene });

  try {
    const shell = preview.wallShell.root;

    shell.updateMatrixWorld(true);

    function hits(y, z) {
      return new THREE.Raycaster(
        new THREE.Vector3(0, y, z),
        new THREE.Vector3(-1, 0, 0),
        0,
        10
      ).intersectObjects(shell.children, false).length;
    }

    assert.equal(hits(1.8, 0), 0);
    assert.ok(hits(0.5, 0) > 0);
    assert.ok(hits(1.8, -1.3) > 0);
  } finally {
    preview.dispose();
  }
});

test("Student anchors and room capacity fail closed", () => {
  const roster = [
    { studentKey: "a", seatIndex: 0 },
    { studentKey: "b", seatIndex: 1 }
  ];

  const projected = projectEliteStudentRoster(roster);

  assert.equal(projected.length, 2);
  assert.equal(projected[0].position.z, -1.74);
  assert.equal(projected[1].position.z, -1.74);

  assert.throws(
    () => projectEliteStudentRoster([
      { studentKey: "bad", seatIndex: 30 }
    ]),
    RangeError
  );

  assert.throws(
    () => projectEliteStudentRoster(
      Array.from({ length: 31 }, (_, seatIndex) => ({
        studentKey: String(seatIndex),
        seatIndex
      }))
    ),
    RangeError
  );
});

test("Movement bounds are inset from the new walls", () => {
  const bounds = getEliteMovementBounds();

  assert.ok(bounds.minX > -3.6);
  assert.ok(bounds.maxX < 3.6);
  assert.ok(bounds.minZ > -4.4);
  assert.ok(bounds.maxZ < 4.4);
});
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

import {
  createEliteClassroomRuntimePreview,
  createEliteStudentRosterController,
  getEliteMovementBounds,
  pickEliteStudent
} from "./eliteClassroomRuntimePreview.js";

import {
  createEliteClassroomVisualDetailsE5
} from "./eliteClassroomVisualDetailsE5.js";

import {
  createEliteClassroomInteriorFidelity
} from "./eliteClassroomInteriorFidelity.js";

import {
  getEliteStudentAnchorPosition
} from "./eliteClassroomSeating.js";

const EPS = 0.00001;

function setup(mode = "retro") {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette(mode);

  const runtime = createEliteClassroomRuntimePreview({
    scene,
    palette
  });

  const details = createEliteClassroomVisualDetailsE5({
    scene,
    palette
  });

  let fidelity = null;

  return {
    scene,
    palette,
    runtime,

    createFidelity() {
      fidelity = createEliteClassroomInteriorFidelity({
        scene,
        palette
      });

      return fidelity;
    },

    dispose() {
      fidelity?.dispose();
      details.dispose();
      runtime.dispose();
    }
  };
}

function bounds(mesh, index = null) {
  mesh.updateWorldMatrix(true, false);

  if (!mesh.geometry.boundingBox) {
    mesh.geometry.computeBoundingBox();
  }

  const matrix = mesh.matrixWorld.clone();

  if (index !== null) {
    const local = new THREE.Matrix4();
    mesh.getMatrixAt(index, local);
    matrix.multiply(local);
  }

  return mesh.geometry.boundingBox.clone().applyMatrix4(matrix);
}

function partBounds(root, id) {
  for (const mesh of root.children) {
    const index = mesh.userData.partIds.indexOf(id);

    if (index >= 0) {
      return bounds(mesh, index);
    }
  }

  throw new Error("Missing part: " + id);
}

function withinXZ(inner, outer) {
  return (
    inner.min.x >= outer.min.x - EPS &&
    inner.max.x <= outer.max.x + EPS &&
    inner.min.z >= outer.min.z - EPS &&
    inner.max.z <= outer.max.z + EPS
  );
}

test("Retro has 42 details in four instanced material groups", () => {
  const s = setup();

  try {
    const fidelity = s.createFidelity();

    assert.equal(fidelity.getSnapshot().meshCount, 4);
    assert.equal(fidelity.getSnapshot().instanceCount, 42);

    assert.equal(
      new Set(
        fidelity.root.children.map(mesh => mesh.geometry)
      ).size,
      1
    );

    assert.equal(
      new Set(
        fidelity.root.children.map(mesh => mesh.material)
      ).size,
      4
    );

    const ids = [];

    for (const mesh of fidelity.root.children) {
      assert.ok(mesh.isInstancedMesh);
      assert.ok(mesh.boundingBox);
      assert.ok(mesh.boundingSphere);
      assert.equal(mesh.castShadow, false);
      assert.equal(mesh.receiveShadow, true);
      assert.equal(mesh.material.map, null);
      assert.equal(mesh.userData.interactionExcluded, true);

      ids.push(...mesh.userData.partIds);
    }

    assert.equal(new Set(ids).size, 42);
    assert.equal(s.runtime.getSnapshot().deskCount, 15);
    assert.equal(s.runtime.getSnapshot().chairCount, 30);

    const triangles = fidelity.root.children.reduce(
      (sum, mesh) =>
        sum + mesh.geometry.index.count / 3 * mesh.count,
      0
    );

    assert.equal(triangles, 504);
  } finally {
    s.dispose();
  }
});

test("Desk details remain within all original desk footprints", () => {
  const s = setup();

  try {
    const f = s.createFidelity();

    const desks = s.scene.getObjectByName("elite-desktops");

    for (let i = 0; i < desks.count; i++) {
      const desk = bounds(desks, i);
      const apron = partBounds(f.root, "desk-apron-" + i);

      assert.ok(withinXZ(apron, desk));
      assert.ok(apron.max.y <= desk.min.y + EPS);
      assert.ok(apron.min.y > 0);
    }

    const teacher = bounds(
      s.scene.getObjectByName("elite-teacher-desk-top")
    );

    assert.ok(withinXZ(
      partBounds(f.root, "teacher-desk-apron"),
      teacher
    ));
  } finally {
    s.dispose();
  }
});

test("Board frames preserve board extents and props sit on the tray", () => {
  const s = setup();

  try {
    const f = s.createFidelity();

    for (const [name, prefix] of [
      ["elite-blackboard", "board-frame"],
      ["elite-noticeboard--1", "notice-left"],
      ["elite-noticeboard-1", "notice-right"]
    ]) {
      const original = bounds(
        s.scene.getObjectByName(name)
      );

      for (const direction of ["horizontal", "vertical"]) {
        for (const side of [-1, 1]) {
          const frame = partBounds(
            f.root,
            prefix + "-" + direction + "-" + side
          );

          assert.ok(frame.min.x >= original.min.x - EPS);
          assert.ok(frame.max.x <= original.max.x + EPS);

          assert.ok(frame.min.y >= original.min.y - EPS);
          assert.ok(frame.max.y <= original.max.y + EPS);

          assert.ok(
            Math.abs(frame.min.z - original.max.z) <= EPS
          );
        }
      }
    }

    const tray = bounds(
      s.scene.getObjectByName("elite-blackboard-chalk-tray")
    );

    for (const id of [
      "board-chalk",
      "board-eraser-base",
      "board-eraser-pad"
    ]) {
      const prop = partBounds(f.root, id);

      assert.ok(withinXZ(prop, tray));
      assert.ok(prop.min.y >= tray.max.y - EPS);
    }
  } finally {
    s.dispose();
  }
});

test("Headphones remain on teacher desk and door hardware remains bounded", () => {
  const s = setup();

  try {
    const f = s.createFidelity();

    const desk = bounds(
      s.scene.getObjectByName("elite-teacher-desk-top")
    );

    let headphones = 0;

    for (const mesh of f.root.children) {
      for (const id of mesh.userData.partIds) {
        if (!id.startsWith("headphone-")) continue;

        const item = partBounds(f.root, id);

        assert.ok(withinXZ(item, desk));
        assert.ok(item.min.y >= desk.max.y - EPS);
        assert.ok(item.max.y <= desk.max.y + 0.20);

        headphones++;
      }
    }

    assert.equal(headphones, 9);

    const door = bounds(
      s.scene.getObjectByName("elite-corridor-door-closed")
    );

    for (const id of [
      "door-handle-plate",
      "door-handle-lever"
    ]) {
      const handle = partBounds(f.root, id);

      assert.ok(handle.max.x <= door.min.x + EPS);

      assert.ok(
        handle.min.x >= getEliteMovementBounds().maxX - EPS
      );

      assert.ok(handle.min.z >= door.min.z - EPS);
      assert.ok(handle.max.z <= door.max.z + EPS);
    }
  } finally {
    s.dispose();
  }
});

test("Original architectural mesh transforms remain untouched", () => {
  const s = setup();

  try {
    s.scene.updateMatrixWorld(true);

    const original = [];

    s.scene.traverse(mesh => {
      if (!mesh.isMesh) return;

      original.push({
        mesh,
        matrix: mesh.matrixWorld.elements.slice(),

        instances: mesh.isInstancedMesh
          ? Array.from(mesh.instanceMatrix.array)
          : null,

        geometry: mesh.geometry,
        material: mesh.material,
        visible: mesh.visible
      });
    });

    s.createFidelity();
    s.scene.updateMatrixWorld(true);

    for (const old of original) {
      assert.deepEqual(
        old.mesh.matrixWorld.elements,
        old.matrix
      );

      assert.equal(old.mesh.geometry, old.geometry);
      assert.equal(old.mesh.material, old.material);
      assert.equal(old.mesh.visible, old.visible);

      if (old.instances) {
        assert.deepEqual(
          Array.from(old.mesh.instanceMatrix.array),
          old.instances
        );
      }
    }
  } finally {
    s.dispose();
  }
});

test("Actual student picking remains available with new interior details", () => {
  const s = setup();
  const interactiveMeshes = [];

  let roster;

  try {
    s.createFidelity();

    roster = createEliteStudentRosterController({
      scene: s.scene,
      interactiveMeshes
    });

    const keys = ["s0", "s1", "s2", "s3"];

    const result = roster.syncStore({
      keys() {
        return keys.slice();
      },

      requireStudent(studentKey) {
        return Object.freeze({
          studentKey,
          displayLabel: "Synthetic " + studentKey
        });
      }
    });

    assert.equal(result.visibleCount, 4);

    const anchor = getEliteStudentAnchorPosition(3);

    const camera = new THREE.PerspectiveCamera(
      60, 16 / 9, 0.1, 250
    );

    camera.position.set(1.025, 1.65, anchor.z);
    camera.lookAt(anchor.x, 0.98, anchor.z - 0.015);

    assert.equal(
      pickEliteStudent({
        scene: s.scene,
        camera,
        interactiveMeshes
      }),
      "s3"
    );
  } finally {
    roster?.dispose();
    s.dispose();
  }
});

test("HD allocates no additional interior resources", () => {
  const s = setup("hd");

  try {
    const before = s.scene.children.slice();
    const f = s.createFidelity();

    assert.equal(f.root, null);

    assert.deepEqual(f.getSnapshot(), {
      meshCount: 0,
      instanceCount: 0
    });

    assert.deepEqual(s.scene.children, before);
  } finally {
    s.dispose();
  }
});

test("Every owned detail resource is disposed exactly once", () => {
  const s = setup();

  try {
    const f = s.createFidelity();

    const resources = new Set();

    for (const mesh of f.root.children) {
      resources.add(mesh);
      resources.add(mesh.geometry);
      resources.add(mesh.material);
    }

    assert.equal(resources.size, 9);

    const counts = new Map();

    for (const resource of resources) {
      counts.set(resource, 0);

      resource.addEventListener("dispose", () => {
        counts.set(resource, counts.get(resource) + 1);
      });
    }

    f.dispose();
    f.dispose();

    assert.equal(f.root.parent, null);
    assert.equal(f.root.children.length, 0);

    for (const count of counts.values()) {
      assert.equal(count, 1);
    }
  } finally {
    s.dispose();
  }
});

test("Missing anchors fail before scene mutation", () => {
  const scene = new THREE.Scene();

  assert.throws(
    () => createEliteClassroomInteriorFidelity({
      scene,
      palette: getEliteClassroomPalette("retro")
    }),
    /15 desks/
  );

  assert.equal(scene.children.length, 0);
});

test("Preview owns one interior factory and explicit cleanup", () => {
  const source = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  const creation =
    "interiorFidelity = createEliteClassroomInteriorFidelity({ scene, palette });";

  assert.equal(source.split(creation).length - 1, 1);
  assert.ok(source.includes("interiorFidelity?.dispose();"));

  assert.ok(source.indexOf(creation) < source.indexOf("const tick ="));

  assert.equal(
    (source.match(/renderer\.render\(scene, camera\)/gu) ?? []).length,
    1
  );
});

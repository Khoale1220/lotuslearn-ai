import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  createEliteClassroomExteriorLife
} from "./eliteClassroomExteriorLife.js";

import {
  createEliteClassroomOceanSurfaceV1
} from "./eliteClassroomOceanSurfaceV1.js";

import {
  createEliteClassroomSkyEnvironmentV1
} from "./eliteClassroomSkyEnvironmentV1.js";

import {
  createEliteClassroomRuntimePreview,
  createEliteStudentRosterController,
  pickEliteStudent
} from "./eliteClassroomRuntimePreview.js";

import {
  createEliteClassroomVisualDetailsE5
} from "./eliteClassroomVisualDetailsE5.js";

import {
  createEliteClassroomInteriorFidelity
} from "./eliteClassroomInteriorFidelity.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

import {
  getEliteStudentAnchorPosition
} from "./eliteClassroomSeating.js";

function setup(mode = "retro", full = false) {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette(mode);

  const runtime = full
    ? createEliteClassroomRuntimePreview({ scene, palette })
    : null;

  const details = full
    ? createEliteClassroomVisualDetailsE5({ scene, palette })
    : null;

  const fidelity = full
    ? createEliteClassroomInteriorFidelity({ scene, palette })
    : null;

  const sky = createEliteClassroomSkyEnvironmentV1({ scene, mode });
  const ocean = createEliteClassroomOceanSurfaceV1({ scene, mode });

  const life = createEliteClassroomExteriorLife({
    scene,
    palette,
    ocean
  });

  return {
    scene,
    palette,
    runtime,
    details,
    sky,
    ocean,
    life,

    dispose() {
      life.dispose();
      ocean.dispose();
      sky.dispose();
      fidelity?.dispose();
      details?.dispose();
      runtime?.dispose();
    }
  };
}

function matrices(life) {
  return life.root.children.map(mesh =>
    Array.from(mesh.instanceMatrix.array)
  );
}

test("Retro exterior has three ships and six birds in two batches", () => {
  const s = setup();

  try {
    const snapshot = s.life.getSnapshot();

    assert.equal(snapshot.ships, 3);
    assert.equal(snapshot.birds, 6);
    assert.equal(snapshot.meshCount, 2);
    assert.equal(snapshot.triangleCount, 684);

    const meshes = s.life.root.children;

    assert.equal(
      new Set(meshes.map(mesh => mesh.geometry)).size,
      2
    );

    assert.equal(
      new Set(meshes.map(mesh => mesh.material)).size,
      1
    );

    for (const mesh of meshes) {
      assert.ok(mesh.isInstancedMesh);
      assert.ok(mesh.boundingBox);
      assert.ok(mesh.boundingSphere);

      assert.equal(
        mesh.instanceMatrix.usage,
        THREE.DynamicDrawUsage
      );

      assert.equal(mesh.castShadow, false);
      assert.equal(mesh.receiveShadow, false);
      assert.equal(mesh.material.depthTest, true);
      assert.equal(mesh.material.depthWrite, true);
      assert.equal(mesh.material.transparent, false);
      assert.equal(mesh.material.fog, true);
      assert.equal(mesh.material.map, null);

      assert.equal(
        mesh.userData.interactionExcluded,
        true
      );
    }

    assert.equal(
      s.scene.background,
      s.sky.texture
    );

    assert.equal(
      s.scene.environment,
      s.sky.texture
    );
  } finally {
    s.dispose();
  }
});

test("Motion is deterministic, bounded and advances with delta time", () => {
  const a = setup();
  const b = setup();

  try {
    assert.deepEqual(
      matrices(a.life),
      matrices(b.life)
    );

    const initial = matrices(a.life);

    a.life.update(0);

    assert.deepEqual(matrices(a.life), initial);

    a.life.update(0.5);
    b.life.update(0.05);

    assert.deepEqual(
      matrices(a.life),
      matrices(b.life)
    );

    assert.notDeepEqual(
      matrices(a.life),
      initial
    );

    assert.equal(
      a.life.getSnapshot().elapsed,
      0.05
    );

    for (const bad of [-1, NaN, Infinity, undefined]) {
      assert.throws(
        () => a.life.update(bad),
        RangeError
      );
    }
  } finally {
    a.dispose();
    b.dispose();
  }
});

test("All moving instances stay inside ocean and conservative culling bounds", () => {
  const s = setup();

  try {
    const { nearEdgeX, size } = s.ocean.getSnapshot();
    const matrix = new THREE.Matrix4();

    for (let step = 0; step < 12000; step++) {
      s.life.update(0.05);

      if (step % 100 !== 0 && step !== 11999) {
        continue;
      }

      for (const mesh of s.life.root.children) {
        for (let i = 0; i < mesh.count; i++) {
          mesh.getMatrixAt(i, matrix);

          const actual = mesh.geometry.boundingBox
            .clone()
            .applyMatrix4(matrix);

          assert.ok(
            mesh.boundingBox.containsBox(actual)
          );

          assert.ok(actual.max.x < nearEdgeX);
          assert.ok(actual.min.x > nearEdgeX - size);
          assert.ok(actual.min.z > -size / 2);
          assert.ok(actual.max.z < size / 2);
        }
      }
    }
  } finally {
    s.dispose();
  }
});

function firstOpaqueHit(scene, origin, target) {
  scene.updateMatrixWorld(true);

  const objects = [];

  scene.traverseVisible(object => {
    if (
      object.isMesh &&
      object.material.visible !== false &&
      !object.material.transparent
    ) {
      objects.push(object);
    }
  });

  const from = new THREE.Vector3(...origin);
  const to = new THREE.Vector3(...target);
  const direction = to.clone().sub(from).normalize();

  const ray = new THREE.Raycaster(
    from,
    direction,
    0.001,
    from.distanceTo(to) + 1
  );

  return ray.intersectObjects(objects, false)[0];
}

test("Open left window permits a direct ship sightline", () => {
  const s = setup("retro", true);

  try {
    s.details.setShadeOpenness(1, 1);

    const shipX =
      s.ocean.getSnapshot().nearEdgeX - 40;

    const hit = firstOpaqueHit(
      s.scene,
      [-3.0, 1.65, 0.35],
      [shipX, 0.8, 0.35]
    );

    assert.ok(hit);
    assert.equal(
      hit.object.name,
      "elite-retro-cargo-ships"
    );

    s.details.setShadeOpenness(1, 0);

    const closed = firstOpaqueHit(
      s.scene,
      [-3.0, 1.65, 0.35],
      [shipX, 0.8, 0.35]
    );

    assert.ok(closed);
    assert.equal(closed.object.name, "elite-shade-1");
  } finally {
    s.dispose();
  }
});

test("Solid walls and closed corridor door occlude exterior sightlines", () => {
  const s = setup("retro", true);

  try {
    const shipX =
      s.ocean.getSnapshot().nearEdgeX - 40;

    // Solid left wall between two window openings.
    const wall = firstOpaqueHit(
      s.scene,
      [-3.0, 1.65, 1.275],
      [shipX, 0.8, 1.275]
    );

    assert.ok(wall);
    assert.match(wall.object.name, /^elite-wall-/);

    // Closed corridor door on the opposite wall.
    const door = firstOpaqueHit(
      s.scene,
      [1.025, 1.65, 2.7],
      [20, 1.65, 2.7]
    );

    assert.ok(door);

    assert.equal(
      door.object.name,
      "elite-corridor-door-closed"
    );

    for (const direction of [-1, 1]) {
      const hit = firstOpaqueHit(
        s.scene,
        [1.025, 1.65, 0],
        [1.025, 1.65, direction * 30]
      );

      assert.ok(hit);

      assert.ok(
        !hit.object.name.startsWith("elite-retro-cargo")
      );

      assert.ok(
        !hit.object.name.startsWith("elite-retro-seabirds")
      );
    }
  } finally {
    s.dispose();
  }
});

test("Exterior life does not interfere with actual student picking", () => {
  const s = setup("retro", true);
  const interactiveMeshes = [];

  let roster;

  try {
    roster = createEliteStudentRosterController({
      scene: s.scene,
      palette: s.palette,
      interactiveMeshes
    });

    const keys = Array.from(
      { length: 30 },
      (_, i) => "s" + i
    );

    assert.equal(
      roster.syncStore({
        keys() {
          return keys.slice();
        },

        requireStudent(studentKey) {
          return {
            studentKey,
            displayLabel: "Synthetic " + studentKey
          };
        }
      }).visibleCount,
      30
    );

    const anchor = getEliteStudentAnchorPosition(3);

    const camera = new THREE.PerspectiveCamera(
      60, 16 / 9, 0.1, 250
    );

    camera.position.set(1.025, 1.65, anchor.z);
    camera.lookAt(anchor.x, 0.98, anchor.z - 0.015);

    s.life.update(0.05);

    assert.equal(
      pickEliteStudent({
        scene: s.scene,
        camera,
        interactiveMeshes
      }),
      "s3"
    );

    assert.equal(interactiveMeshes.length, 30);
  } finally {
    roster?.dispose();
    s.dispose();
  }
});

test("HD preserves the existing ocean without new exterior resources", () => {
  const s = setup("hd");

  try {
    assert.equal(s.life.root, null);

    assert.deepEqual(s.life.getSnapshot(), {
      ships: 0,
      birds: 0,
      meshCount: 0,
      triangleCount: 0
    });

    assert.equal(s.ocean.mesh.parent, s.scene);
    assert.equal(s.scene.background, s.sky.texture);
  } finally {
    s.dispose();
  }
});

test("Missing or invalid ocean authority fails without scene mutation", () => {
  const scene = new THREE.Scene();

  assert.throws(
    () => createEliteClassroomExteriorLife({
      scene,
      palette: getEliteClassroomPalette("retro")
    }),
    TypeError
  );

  assert.equal(scene.children.length, 0);
});

test("Exterior disposal releases owned resources exactly once", () => {
  const s = setup();

  const resources = new Set();

  for (const mesh of s.life.root.children) {
    resources.add(mesh);
    resources.add(mesh.geometry);
    resources.add(mesh.material);
  }

  assert.equal(resources.size, 5);

  const counts = new Map();

  for (const resource of resources) {
    counts.set(resource, 0);

    resource.addEventListener("dispose", () => {
      counts.set(resource, counts.get(resource) + 1);
    });
  }

  try {
    s.life.dispose();
    s.life.dispose();

    assert.equal(s.life.root.parent, null);
    assert.equal(s.life.root.children.length, 0);

    assert.equal(s.ocean.mesh.parent, s.scene);
    assert.equal(s.scene.background, s.sky.texture);

    for (const count of counts.values()) {
      assert.equal(count, 1);
    }

    assert.doesNotThrow(() => s.life.update(0.05));
  } finally {
    s.dispose();
  }

  assert.equal(s.scene.children.length, 0);
});

test("Preview initializes, updates and disposes exterior life once", () => {
  const source = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  const creation =
    "exteriorLife = createEliteClassroomExteriorLife({ scene, palette, ocean });";

  assert.equal(source.split(creation).length - 1, 1);

  assert.ok(
    source.indexOf(creation) <
    source.indexOf("const tick =")
  );

  assert.equal(
    source.split("exteriorLife?.update(dt);").length - 1,
    1
  );

  assert.ok(
    source.indexOf("exteriorLife?.update(dt);") <
    source.indexOf("renderer.render(scene, camera)")
  );

  assert.ok(
    source.indexOf("exteriorLife?.dispose();") <
    source.indexOf("ocean?.dispose();")
  );

  assert.equal(
    (source.match(/renderer\.render\(scene, camera\)/gu) ?? []).length,
    1
  );
});

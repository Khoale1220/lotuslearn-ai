import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  createEliteClassroomRuntimePreview,
  createEliteStudentRosterController
} from "./eliteClassroomRuntimePreview.js";

import {
  createEliteClassroomVisualDetailsE5
} from "./eliteClassroomVisualDetailsE5.js";

import {
  createEliteClassroomInteriorFidelity
} from "./eliteClassroomInteriorFidelity.js";

import {
  createEliteClassroomDoorInteraction
} from "./eliteClassroomDoorInteraction.js";

import {
  createEliteClassroomHeadphoneInteraction
} from "./eliteClassroomHeadphoneInteraction.js";

import {
  createEliteClassroomWallClock
} from "./eliteClassroomWallClock.js";

import {
  createEliteClassroomSkyEnvironmentV1
} from "./eliteClassroomSkyEnvironmentV1.js";

import {
  createEliteClassroomOceanSurfaceV1
} from "./eliteClassroomOceanSurfaceV1.js";

import {
  createEliteClassroomExteriorLife
} from "./eliteClassroomExteriorLife.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

function fixture(t, {
  scene = new THREE.Scene(),
  studentCount = 30
} = {}) {
  const palette = getEliteClassroomPalette("retro");
  const owners = [];
  const interactiveMeshes = [];

  let closed = false;
  let now = new Date(2026, 10, 29, 10, 0, 0).getTime();

  function own(value) {
    owners.push(value);
    return value;
  }

  function close() {
    if (closed) return;

    closed = true;

    const errors = [];

    for (const owner of [...owners].reverse()) {
      try {
        owner.dispose();
      } catch (error) {
        errors.push(error);
      }
    }

    if (errors.length) {
      throw new AggregateError(
        errors, "Graphics teardown failed"
      );
    }
  }

  t.after(close);

  const room = own(
    createEliteClassroomRuntimePreview({
      scene, palette
    })
  );

  const sky = own(
    createEliteClassroomSkyEnvironmentV1({
      scene, mode: palette.id
    })
  );

  const details = own(
    createEliteClassroomVisualDetailsE5({
      scene, palette
    })
  );

  const fidelity = own(
    createEliteClassroomInteriorFidelity({
      scene, palette
    })
  );

  const door = own(
    createEliteClassroomDoorInteraction({
      scene, palette
    })
  );

  const headphones = own(
    createEliteClassroomHeadphoneInteraction({
      scene, palette
    })
  );

  const clock = own(
    createEliteClassroomWallClock({
      scene,
      now: () => now,

      interiorRoots: [
        room.root,
        room.furniture?.root,
        details.root,
        fidelity.root
      ].filter(Boolean)
    })
  );

  const ocean = own(
    createEliteClassroomOceanSurfaceV1({
      scene, mode: palette.id
    })
  );

  const life = own(
    createEliteClassroomExteriorLife({
      scene, palette, ocean
    })
  );

  const roster = own(
    createEliteStudentRosterController({
      scene, palette, interactiveMeshes
    })
  );

  const keys = Array.from(
    { length: studentCount },
    (_, i) => "qa-student-" + String(i).padStart(2, "0")
  );

  const rosterSnapshot = roster.syncStore({
    keys: () => keys.slice(),

    requireStudent: studentKey => ({
      studentKey,
      displayLabel: "Synthetic Student"
    })
  });

  assert.equal(
    rosterSnapshot.visibleCount,
    studentCount
  );

  const camera = new THREE.PerspectiveCamera(
    60, 16 / 9, 0.1, 250
  );

  camera.position.set(3.02, 1.65, 2.7);
  camera.lookAt(4.5, 1.65, 2.7);

  scene.updateMatrixWorld(true);

  return {
    scene, palette, room, sky, details,
    fidelity, door, headphones, clock,
    ocean, life, roster, rosterSnapshot,
    interactiveMeshes, camera, close,

    advance(dt) {
      now += dt * 1000;

      ocean.update(dt);
      life.update(dt);
      door.update(dt);
      details.updateShades(dt);
      clock.update();
    }
  };
}

function collectSceneResources(scene) {
  const resources = new Set();

  function include(resource) {
    if (resource && typeof resource.dispose === "function") {
      resources.add(resource);
    }
  }

  function materialResources(material) {
    if (!material) return;

    include(material);

    for (const value of Object.values(material)) {
      if (value?.isTexture) include(value);
    }
  }

  scene.traverse(object => {
    if (!object.isMesh) return;

    include(object.geometry);

    const materials = Array.isArray(object.material)
      ? object.material
      : [object.material];

    materials.forEach(materialResources);
  });

  if (scene.background?.isTexture) {
    include(scene.background);
  }

  if (scene.environment?.isTexture) {
    include(scene.environment);
  }

  return resources;
}

function countObjects(scene) {
  let count = 0;

  scene.traverse(() => count++);

  return count;
}

test("Integrated Retro classroom uses one canonical room and 30 shared-resource avatars", t => {
  const s = fixture(t);

  assert.equal(s.room.getSnapshot().deskCount, 15);
  assert.equal(s.room.getSnapshot().chairCount, 30);
  assert.equal(s.rosterSnapshot.state, "ready");
  assert.equal(s.rosterSnapshot.visibleCount, 30);

  assert.equal(s.interactiveMeshes.length, 30);

  assert.equal(
    new Set(
      s.interactiveMeshes.map(mesh => mesh.geometry)
    ).size,
    1
  );

  assert.equal(
    new Set(
      s.interactiveMeshes.map(mesh => mesh.material)
    ).size,
    1
  );

  for (const mesh of s.interactiveMeshes) {
    assert.equal(mesh.isMesh, true);
    assert.equal(mesh.material.vertexColors, true);
    assert.equal(mesh.material.flatShading, true);
    assert.ok(mesh.geometry.getAttribute("color"));
  }

  let spriteCount = 0;

  s.scene.traverse(object => {
    if (object.isSprite) spriteCount++;
  });

  assert.equal(spriteCount, 0);

  assert.equal(s.fidelity.getSnapshot().meshCount, 4);
  assert.equal(s.fidelity.getSnapshot().instanceCount, 42);

  assert.equal(
    new Set(
      s.fidelity.root.children.map(mesh => mesh.geometry)
    ).size,
    1
  );

  for (const mesh of s.fidelity.root.children) {
    assert.equal(mesh.isInstancedMesh, true);
    assert.equal(mesh.castShadow, false);
    assert.equal(mesh.userData.interactionExcluded, true);
  }

  assert.equal(s.life.getSnapshot().ships, 3);
  assert.equal(s.life.getSnapshot().birds, 6);
  assert.equal(s.life.getSnapshot().meshCount, 2);

  assert.equal(s.clock.getSnapshot().meshCount, 4);
  assert.equal(s.door.getSnapshot().state, "closed");
  assert.equal(s.headphones.getSnapshot().visibleParts, 9);
  assert.equal(s.details.getSnapshot().shadeCount, 3);

  assert.equal(s.scene.background, s.sky.texture);
  assert.equal(s.scene.environment, s.sky.texture);
});

test("Concurrent environment animations preserve scene resources without explicit full-scene traversal", t => {
  const s = fixture(t, { studentCount: 0 });

  const beforeResources = collectSceneResources(s.scene);
  const beforeObjects = countObjects(s.scene);

  const desk = s.scene.getObjectByName("elite-teacher-desk-top");
  const deskTransform = [...desk.matrixWorld.elements];

  const offsetBefore = s.ocean.normalMap.offset.toArray();

  const ships = s.life.root.getObjectByName(
    "elite-retro-cargo-ships"
  );

  const birds = s.life.root.getObjectByName(
    "elite-retro-seabirds"
  );

  const shipTransforms = Array.from(
    ships.instanceMatrix.array
  );

  const birdTransforms = Array.from(
    birds.instanceMatrix.array
  );

  const clockBefore = s.clock.getSnapshot().epochSecond;
  const fogBefore = s.scene.fog;

  assert.equal(
    s.door.toggleFromCamera(s.camera),
    "opening"
  );

  s.details.requestShadeToggle(0);

  const traverse = s.scene.traverse;
  const traverseVisible = s.scene.traverseVisible;

  try {
    s.scene.traverse = () => {
      throw new Error("Unexpected scene traversal during animation");
    };

    s.scene.traverseVisible = () => {
      throw new Error("Unexpected visible traversal during animation");
    };

    for (let i = 0; i < 120; i++) {
      s.advance(0.05);
    }
  } finally {
    s.scene.traverse = traverse;
    s.scene.traverseVisible = traverseVisible;
  }

  s.scene.updateMatrixWorld(true);

  const afterResources = collectSceneResources(s.scene);

  assert.equal(afterResources.size, beforeResources.size);

  for (const resource of afterResources) {
    assert.ok(beforeResources.has(resource));
  }

  assert.equal(countObjects(s.scene), beforeObjects);

  assert.deepEqual(
    [...desk.matrixWorld.elements],
    deskTransform
  );

  assert.notDeepEqual(
    s.ocean.normalMap.offset.toArray(),
    offsetBefore
  );

  assert.notDeepEqual(
    Array.from(ships.instanceMatrix.array),
    shipTransforms
  );

  assert.notDeepEqual(
    Array.from(birds.instanceMatrix.array),
    birdTransforms
  );

  assert.equal(s.door.getSnapshot().state, "open");

  assert.deepEqual(
    s.details.getSnapshot().shadesOpen,
    [0, 1, 1]
  );

  assert.equal(
    s.clock.getSnapshot().epochSecond,
    clockBefore + 6
  );

  assert.equal(s.scene.fog, fogBefore);
  assert.equal(s.scene.environment, s.sky.texture);
  assert.equal(s.headphones.getSnapshot().state, "on-desk");
});

test("Integrated scene teardown releases observed geometry, material and texture owners once", t => {
  const s = fixture(t);

  const resources = collectSceneResources(s.scene);
  const counts = new Map();

  assert.ok(resources.size > 0);

  for (const resource of resources) {
    counts.set(resource, 0);

    resource.addEventListener("dispose", () => {
      counts.set(resource, counts.get(resource) + 1);
    });
  }

  s.close();
  s.close();

  for (const [resource, count] of counts) {
    assert.equal(
      count,
      1,
      "Unexpected disposal count for " +
        (resource.name || resource.type || resource.uuid)
    );
  }

  assert.equal(s.scene.children.length, 0);
  assert.equal(s.interactiveMeshes.length, 0);
  assert.equal(s.scene.background, null);
  assert.equal(s.scene.environment, null);
  assert.equal(s.scene.fog, null);
});

test("Complete Retro scene remount recreates deterministic independent resources", t => {
  const scene = new THREE.Scene();

  const first = fixture(t, { scene });

  const firstGeometry = first.interactiveMeshes[0].geometry;
  const firstMaterial = first.interactiveMeshes[0].material;
  const firstSky = first.sky.texture;

  const firstPositions = first.interactiveMeshes.map(
    mesh => mesh.position.toArray()
  );

  const firstPixels = firstSky.image.data.slice();
  const firstObjects = countObjects(scene);

  first.close();

  assert.equal(scene.children.length, 0);

  const second = fixture(t, { scene });

  assert.equal(countObjects(scene), firstObjects);

  assert.equal(
    second.rosterSnapshot.visibleCount,
    30
  );

  assert.notEqual(
    second.interactiveMeshes[0].geometry,
    firstGeometry
  );

  assert.notEqual(
    second.interactiveMeshes[0].material,
    firstMaterial
  );

  assert.notEqual(second.sky.texture, firstSky);

  assert.deepEqual(
    second.sky.texture.image.data,
    firstPixels
  );

  assert.deepEqual(
    second.interactiveMeshes.map(
      mesh => mesh.position.toArray()
    ),
    firstPositions
  );

  assert.equal(second.fidelity.getSnapshot().instanceCount, 42);

  second.close();

  assert.equal(scene.children.length, 0);
});

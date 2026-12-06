import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import { ELITE_CLASSROOM_GEOMETRY as room } from "./eliteClassroomGeometry.js";
import { createEliteClassroomDoorInteraction } from "./eliteClassroomDoorInteraction.js";

test("HF06 door ignores corridor-only decoration but respects real occlusion", () => {
  const opening = room.openings.find(
    item => item.kind === "door" && item.wall === "right"
  );
  assert.ok(opening, "Door opening must exist");

  const scene = new THREE.Scene();
  const x = room.width / 2 - room.wallThickness / 2;
  const y = opening.height / 2;
  const z = opening.center;

  const leaf = new THREE.Mesh(
    new THREE.BoxGeometry(0.1, opening.height, opening.width),
    new THREE.MeshBasicMaterial({ color: 0xaaaaaa })
  );
  leaf.name = "elite-corridor-door-closed";
  leaf.position.set(x, y, z);
  scene.add(leaf);

  const palette = {
    id: "hd",
    colors: new Proxy({}, { get: () => 0xadbfc7 })
  };

  const camera = new THREE.PerspectiveCamera(56, 1, 0.1, 100);
  camera.position.set(x - 1.3, y, z);
  camera.lookAt(x, y, z);
  camera.updateMatrixWorld(true);

  let door = null;
  let blocker = null;

  try {
    door = createEliteClassroomDoorInteraction({ scene, palette });

    const corridor = scene.getObjectByName("elite-enclosed-corridor");
    assert.ok(corridor?.isGroup, "Corridor authority must exist");

    blocker = new THREE.Mesh(
      new THREE.BoxGeometry(0.12, 0.5, 0.5),
      new THREE.MeshBasicMaterial({ color: 0xffffff })
    );
    blocker.position.set(x - 0.55, y, z);
    scene.add(blocker);
    scene.updateMatrixWorld(true);

    assert.ok(
      !door.toggleFromCamera(camera),
      "Real furniture-like obstruction must block interaction"
    );

    blocker.userData.interactionExcluded = true;

    assert.ok(
      !door.toggleFromCamera(camera),
      "Exclusion flag outside corridor must not bypass occlusion"
    );

    corridor.add(blocker);
    scene.updateMatrixWorld(true);

    assert.ok(
      door.toggleFromCamera(camera),
      "Corridor decoration must not prevent legitimate door interaction"
    );
  } finally {
    door?.dispose();
    blocker?.removeFromParent();
    blocker?.geometry.dispose();
    blocker?.material.dispose();
    leaf.geometry.dispose();
    leaf.material.dispose();
  }
});
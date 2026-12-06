import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  createEliteClassroomRuntimePreview,
  getEliteMovementBounds
} from "./eliteClassroomRuntimePreview.js";

import {
  createEliteDeskObstacles
} from "./eliteClassroomDeskObstacles.js";

import {
  ELITE_TEACHER_DESK
} from "./eliteClassroomFurnitureV1.js";

import {
  createThreeCameraMovementInput
} from "./threeCameraInputBridge.js";

import {
  stepPlayerLocomotion
} from "./playerLocomotion.js";

import {
  resolvePlayerCollision
} from "./playerCollision.js";

test("Preview URL selects classroom on first load", () => {
  const app = readFileSync(
    new URL("../../App.jsx", import.meta.url),
    "utf8"
  );

  assert.match(
    app,
    /const \[currentView, setCurrentView\] = useState\(\(\) =>/
  );

  assert.match(
    app,
    /get\("cwElitePreview"\) === "1"/
  );

  assert.match(
    app,
    /return elitePreviewRequested \? "classroom-world" : "overview"/
  );
});

test("Ocean rays reach water only through Elite windows", () => {
  const scene = new THREE.Scene();
  const preview = createEliteClassroomRuntimePreview({ scene });

  const water = new THREE.Mesh(
    new THREE.PlaneGeometry(300, 300),
    new THREE.MeshBasicMaterial({
      side: THREE.DoubleSide
    })
  );

  water.rotation.x = -Math.PI / 2;
  water.position.set(-154.5, 0.24, 0);
  scene.add(water);

  try {
    scene.updateMatrixWorld(true);

    function firstHit(z, eyeY = 1.8) {
      const origin = new THREE.Vector3(0, eyeY, z);
      const target = new THREE.Vector3(-18, 0.24, z);

      const direction = target.sub(origin).normalize();

      const ray = new THREE.Raycaster(
        origin, direction, 0, 100
      );

      const hits = ray.intersectObjects(
        [...preview.wallShell.root.children, water],
        false
      );

      assert.ok(hits.length > 0, "Expected a ray hit");
      return hits[0].object;
    }

    for (const z of [-2.55, 0, 2.55]) {
      assert.equal(
        firstHit(z),
        water,
        `Ocean obscured through window z=${z}`
      );
    }

    assert.notEqual(
      firstHit(-1.3),
      water,
      "Ocean visible through solid wall"
    );

    assert.notEqual(
      firstHit(0, 0.5),
      water,
      "Ocean visible below window sill"
    );
  } finally {
    preview.dispose();
    scene.remove(water);
    water.geometry.dispose();
    water.material.dispose();
  }
});

test("W moves forward from the safe preview spawn", () => {
  const position = { x: 1.025, z: 3.55 };

  const moved = stepPlayerLocomotion({
    position,
    velocity: { x: 0, z: 0 },
    input: createThreeCameraMovementInput(
      new Set(["KeyW"])
    ),
    yaw: 0,
    deltaSeconds: 0.05
  });

  assert.ok(moved.position.z < position.z);

  const t = ELITE_TEACHER_DESK;
  const obstacles = [
    ...createEliteDeskObstacles([]),
    {
      minX: t.x - t.width / 2,
      maxX: t.x + t.width / 2,
      minZ: t.z - t.depth / 2,
      maxZ: t.z + t.depth / 2
    }
  ];

  const resolved = resolvePlayerCollision({
    previousPosition: position,
    proposedPosition: moved.position,
    bounds: getEliteMovementBounds(),
    obstacles
  });

  assert.ok(
    resolved.z < position.z,
    "Forward movement was blocked at spawn"
  );
});
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const world = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

function once(seam) {
  assert.equal(world.split(seam).length - 1, 1, seam);
}

function ordered(...seams) {
  let previous = -1;

  for (const seam of seams) {
    const index = world.indexOf(seam, previous + 1);
    assert.ok(index > previous, seam);
    previous = index;
  }
}

import * as THREE from "three";
import { runInNewContext } from "node:vm";

test("Elite camera preserves its current projection and player height", () => {
  const source = world.match(
    /const camera = new THREE\.PerspectiveCamera\([^\n]+\);\n\s*camera\.position\.set\([^\n]+\);\n\s*camera\.lookAt\([^\n]+\);/
  );

  assert.ok(source, "Actual camera initialization required");

  const camera = runInNewContext(
    source[0] + "\ncamera;",
    { THREE },
    { timeout: 1000 }
  );

  assert.equal(camera.fov, 60);
  assert.equal(camera.aspect, 16 / 9);
  assert.equal(camera.near, 0.1);
  assert.equal(camera.far, 250);
  assert.equal(camera.position.y, 1.65);

  assert.match(
    world,
    /camera\.position\.set\(\s*resolvedPosition\.x,\s*1\.65,\s*resolvedPosition\.z\s*\)/
  );
});

test("PointerLockControls preserves current pitch limits", () => {
  assert.match(
    world,
    /new PointerLockControls\(\s*camera,\s*renderer\.domElement\s*\)/
  );

  assert.match(
    world,
    /controls\.minPolarAngle = Math\.PI \/ 3;/
  );

  assert.match(
    world,
    /controls\.maxPolarAngle = 7 \* Math\.PI \/ 9;/
  );
});

test("Movement remains camera-relative and collision-authoritative", () => {
  ordered(
    "controls.getDirection(direction);",
    "direction.y = 0;",
    "direction.normalize();",
    "const yaw = Math.atan2(-direction.x, -direction.z);",
    "stepPlayerLocomotion({",
    "resolvePlayerCollision({",
    "resolveVelocityAfterCollision({"
  );

  assert.match(
    world,
    /input: movementInput,\s*yaw,\s*deltaSeconds: dt/
  );

  assert.doesNotMatch(world, /controls\.moveForward\(/);
  assert.doesNotMatch(world, /controls\.moveRight\(/);
});

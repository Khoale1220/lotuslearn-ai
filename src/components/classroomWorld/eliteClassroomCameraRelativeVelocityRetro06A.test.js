import test from "node:test";
import assert from "node:assert/strict";
import { createEliteCameraRelativeVelocity } from "./eliteClassroomCameraRelativeVelocity.js";
import { stepPlayerLocomotion, resolveVelocityAfterCollision } from "./playerLocomotion.js";
import { resolvePlayerCollision } from "./playerCollision.js";
import { getMovementIntent } from "./playerMovement.js";

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-8, `${a} != ${b}`);
const zero = { x: 0, z: 0 };
const rad = (degrees) => degrees * Math.PI / 180;

const world = (input, yaw, speed = 3.5) => {
  const { forward, right } = getMovementIntent(input);

  return {
    x: speed * (-Math.sin(yaw) * forward + Math.cos(yaw) * right),
    z: speed * (-Math.cos(yaw) * forward - Math.sin(yaw) * right)
  };
};

for (const input of [
  { forward: true },
  { backward: true },
  { left: true },
  { right: true },
  { forward: true, right: true }
]) {
  test(`held intent turns smoothly: ${JSON.stringify(input)}`, () => {
    for (const hz of [30, 60, 120]) {
      const motion = createEliteCameraRelativeVelocity();
      let velocity = world(input, 0);
      let position = zero;

      motion.prepare({ velocity, input, yaw: 0 });

      for (let i = 1; i <= hz; i++) {
        const yaw = Math.PI * i / hz;

        const moved = stepPlayerLocomotion({
          position,
          velocity: motion.prepare({ velocity, input, yaw }),
          input,
          yaw,
          deltaSeconds: 1 / hz
        });

        const expected = world(input, yaw);

        near(moved.velocity.x, expected.x);
        near(moved.velocity.z, expected.z);

        velocity = moved.velocity;
        position = moved.position;
      }
    }
  });
}

test("rapid yaw change preserves speed without bypassing acceleration from rest", () => {
  const motion = createEliteCameraRelativeVelocity();
  const input = { forward: true };

  motion.prepare({ velocity: zero, input, yaw: 0 });

  const moved = stepPlayerLocomotion({
    position: zero,
    velocity: motion.prepare({
      velocity: zero,
      input,
      yaw: Math.PI / 2
    }),
    input,
    yaw: Math.PI / 2,
    deltaSeconds: 1 / 60
  });

  near(Math.hypot(moved.velocity.x, moved.velocity.z), 10 / 60);
});

test("yaw wrap preserves camera-relative direction", () => {
  const motion = createEliteCameraRelativeVelocity();
  const input = { forward: true };
  const velocity = world(input, rad(179));

  motion.prepare({ velocity, input, yaw: rad(179) });

  const next = motion.prepare({
    velocity,
    input,
    yaw: rad(-179)
  });

  const expected = world(input, rad(-179));

  near(next.x, expected.x);
  near(next.z, expected.z);
});

test("release, changed intent and reset do not rotate old momentum", () => {
  const motion = createEliteCameraRelativeVelocity();
  const velocity = { x: 0, z: -3.5 };
  const input = { forward: true };

  motion.prepare({ velocity, input, yaw: 0 });

  assert.deepEqual(
    motion.prepare({ velocity, input: {}, yaw: Math.PI / 2 }),
    velocity
  );

  assert.deepEqual(
    motion.prepare({ velocity, input, yaw: Math.PI }),
    velocity
  );

  assert.deepEqual(
    motion.prepare({
      velocity,
      input: { backward: true },
      yaw: 0
    }),
    velocity
  );

  motion.reset();

  assert.deepEqual(
    motion.prepare({
      velocity,
      input: { backward: true },
      yaw: Math.PI / 2
    }),
    velocity
  );
});

test("collision remains authoritative and blocks travel into a desk", () => {
  const motion = createEliteCameraRelativeVelocity();
  const input = { forward: true };
  const position = { x: 0, z: 0 };
  const velocity = world(input, 0);

  motion.prepare({ velocity, input, yaw: 0 });

  const yaw = -Math.PI / 2;

  const moved = stepPlayerLocomotion({
    position,
    velocity: motion.prepare({ velocity, input, yaw }),
    input,
    yaw,
    deltaSeconds: 0.05
  });

  const resolved = resolvePlayerCollision({
    previousPosition: position,
    proposedPosition: moved.position,
    bounds: {
      minX: -5,
      maxX: 5,
      minZ: -5,
      maxZ: 5
    },
    obstacles: [{
      minX: 0.4,
      maxX: 1,
      minZ: -1,
      maxZ: 1
    }]
  });

  near(resolved.x, 0.05);

  const next = resolveVelocityAfterCollision({
    previousPosition: position,
    proposedPosition: moved.position,
    resolvedPosition: resolved,
    velocity: moved.velocity
  });

  near(next.x, 0);
});

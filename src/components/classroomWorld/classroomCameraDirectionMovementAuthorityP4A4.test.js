import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";
import { createThreeCameraMovementInput } from "./threeCameraInputBridge.js";
import { stepPlayerLocomotion } from "./playerLocomotion.js";

const source = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url), "utf8"
);

const start = source.indexOf("controls.getDirection(direction);");
const end = source.indexOf("const movementInput =", start);

assert.ok(start >= 0 && end > start);

const yawFor = compileFunction(
  source.slice(start, end) + "\nreturn yaw;",
  ["controls", "direction"]
);

function yawFrom(x, y, z) {
  const direction = {
    x, y, z,

    lengthSq() {
      return this.x ** 2 + this.y ** 2 + this.z ** 2;
    },

    set(a, b, c) {
      Object.assign(this, { x: a, y: b, z: c });
    },

    normalize() {
      const n = Math.sqrt(this.lengthSq());
      this.set(this.x / n, this.y / n, this.z / n);
    }
  };

  return yawFor({ getDirection() {} }, direction);
}

test("Movement yaw comes from horizontal camera direction", () => {
  for (const [x, z] of [[0,-1], [1,0], [0,1], [-1,0]]) {
    const yaw = yawFrom(x, 0.6, z);

    assert.ok(Math.abs(-Math.sin(yaw) - x) < 1e-9);
    assert.ok(Math.abs(-Math.cos(yaw) - z) < 1e-9);
  }
});

test("Vertical camera direction uses finite forward fallback", () => {
  assert.equal(Math.abs(yawFrom(0, 1, 0)), 0);
});

test("WASD stays camera-relative at four cardinal headings", () => {
  for (const [x, z] of [[0,-1], [1,0], [0,1], [-1,0]]) {
    for (const [key, ex, ez] of [
      ["KeyW", x, z],
      ["KeyS", -x, -z],
      ["KeyD", -z, x],
      ["KeyA", z, -x]
    ]) {
      const result = stepPlayerLocomotion({
        position: { x: 0, z: 0 },
        velocity: { x: 0, z: 0 },
        input: createThreeCameraMovementInput(new Set([key])),
        yaw: yawFrom(x, 0.6, z),
        deltaSeconds: 0.05
      });

      const v = result.velocity;

      assert.ok(v.x * ex + v.z * ez > 0, key);
      assert.ok(Math.abs(v.x * ez - v.z * ex) < 1e-9, key);
    }
  }
});

test("Production uses camera-relative velocity and not Euler yaw", () => {
  assert.match(
    source,
    /velocity: cameraRelativeVelocity\.prepare\(\{\s*velocity,\s*input: movementInput,\s*yaw\s*\}\)/
  );

  assert.match(
    source,
    /input: movementInput,\s*yaw,\s*deltaSeconds: dt/
  );

  assert.doesNotMatch(
    source,
    /yaw:\s*camera\.rotation\.y/
  );
});

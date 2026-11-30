import { getMovementIntent } from "./playerMovement.js";

function createEliteCameraRelativeVelocity() {
  let previousYaw = null;
  let previousIntent = null;

  function reset() {
    previousYaw = null;
    previousIntent = null;
  }

  function prepare({ velocity, input, yaw }) {
    if (!Number.isFinite(yaw)) {
      throw new TypeError("yaw must be finite");
    }

    const intent = getMovementIntent(input);
    const active = intent.forward !== 0 || intent.right !== 0;
    let result = velocity;

    if (
      active &&
      previousIntent &&
      previousYaw !== null &&
      previousIntent.forward === intent.forward &&
      previousIntent.right === intent.right
    ) {
      const delta = yaw - previousYaw;
      const c = Math.cos(delta);
      const s = Math.sin(delta);

      // Three.js camera-relative horizontal basis (-Z forward).
      result = {
        x: c * velocity.x + s * velocity.z,
        z: -s * velocity.x + c * velocity.z
      };
    }

    previousYaw = yaw;
    previousIntent = active ? intent : null;
    return result;
  }

  return Object.freeze({ prepare, reset });
}

export { createEliteCameraRelativeVelocity };

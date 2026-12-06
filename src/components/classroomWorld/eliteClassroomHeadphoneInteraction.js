import * as THREE from "three";

import {
  INTERACTION_DISTANCE
} from "./classroomWorldContract.js";

function createEliteClassroomHeadphoneInteraction({
  scene,
  palette
} = {}) {
  if (!scene?.isScene) {
    throw new TypeError("THREE.Scene required");
  }

  if (palette?.id === "hd") {
    return Object.freeze({
      toggleFromCamera() {
        return null;
      },
      getSnapshot() {
        return Object.freeze({
          state: "unavailable",
          visibleParts: 0
        });
      },
      dispose() {}
    });
  }

  if (palette?.id !== "retro") {
    throw new RangeError("Unsupported headphone palette");
  }

  const desk = scene.getObjectByName(
    "elite-teacher-desk-top"
  );

  if (!desk?.isMesh) {
    throw new Error("Teacher desk authority required");
  }

  const batches = [];
  const microdetails = scene.getObjectByName(
    "elite-retro-headphone-microdetails"
  );
  if (microdetails && !microdetails.isGroup) {
    throw new Error("Invalid headphone microdetail authority");
  }

  // The headphone instances form the final contiguous
  // suffix of the metal and dark detail batches.
  // Preserve every preceding instance and its identity.

  for (const [role, expectedParts] of [
    ["metal", 2],
    ["dark", 7]
  ]) {
    const mesh = scene.getObjectByName(
      "elite-retro-detail-" + role
    );

    if (!mesh?.isInstancedMesh) {
      throw new Error("Missing headphone batch: " + role);
    }

    const ids = mesh.userData.partIds;

    if (
      !Array.isArray(ids) ||
      ids.length !== mesh.count ||
      new Set(ids).size !== ids.length
    ) {
      throw new Error("Invalid headphone instance authority");
    }

    const first = mesh.count - expectedParts;

    if (
      first < 0 ||
      ids.slice(0, first).some(id =>
        id.startsWith("headphone-")
      ) ||
      ids.slice(first).length !== expectedParts ||
      !ids.slice(first).every(id =>
        id.startsWith("headphone-")
      )
    ) {
      throw new Error(
        "Headphone instances must form a contiguous suffix"
      );
    }

    batches.push({
      mesh,
      fullCount: mesh.count,
      reducedCount: first,
      expectedParts
    });
  }

  let carried = false;
  let disposed = false;

  function setCarried(next) {
    if (next === carried) return;

    for (const batch of batches) {
      const expected = carried
        ? batch.reducedCount
        : batch.fullCount;

      if (batch.mesh.count !== expected) {
        throw new Error(
          "Headphone instance count changed externally"
        );
      }
    }

    for (const batch of batches) {
      batch.mesh.count = next
        ? batch.reducedCount
        : batch.fullCount;

      // Existing transforms remain unchanged.
      // Update bounds only during explicit interaction.
      batch.mesh.computeBoundingBox();
      batch.mesh.computeBoundingSphere();
    }

    if (microdetails) {
      microdetails.visible = !next;
    }

    carried = next;
  }

  function firstVisibleHit(camera) {
    if (!camera?.isPerspectiveCamera) return null;

    scene.updateMatrixWorld(true);
    camera.updateWorldMatrix(true, false);

    const raycaster = new THREE.Raycaster();

    raycaster.layers.mask = camera.layers.mask;
    raycaster.setFromCamera({ x: 0, y: 0 }, camera);

    raycaster.near = 0.001;
    raycaster.far = INTERACTION_DISTANCE;

    const candidates = [];

    scene.traverseVisible(object => {
      if (
        object.isMesh &&
        object.layers.test(camera.layers)
      ) {
        candidates.push(object);
      }
    });

    const hits = raycaster.intersectObjects(
      candidates,
      false
    );

    for (const hit of hits) {
      const object = hit.object;

      const material = Array.isArray(object.material)
        ? object.material[hit.face?.materialIndex ?? 0]
        : object.material;

      if (
        !material ||
        material.visible === false ||
        (material.transparent && material.opacity <= 0.01)
      ) {
        continue;
      }

      return hit;
    }

    return null;
  }

  function isHeadphoneHit(hit) {
    return batches.some(batch =>
      hit.object === batch.mesh &&
      Number.isInteger(hit.instanceId) &&
      hit.instanceId >= batch.reducedCount &&
      hit.instanceId < batch.fullCount
    );
  }

  return Object.freeze({
    toggleFromCamera(camera) {
      if (disposed) return null;

      const hit = firstVisibleHit(camera);

      if (!hit) return null;

      if (!carried && isHeadphoneHit(hit)) {
        setCarried(true);
        return "carried";
      }

      if (carried && hit.object === desk) {
        setCarried(false);
        return "on-desk";
      }

      return null;
    },

    getSnapshot() {
      return Object.freeze({
        state: disposed
          ? "disposed"
          : carried ? "carried" : "on-desk",

        visibleParts: carried || disposed
          ? 0
          : batches.reduce(
              (sum, batch) => sum + batch.expectedParts,
              0
            )
      });
    },

    dispose() {
      if (disposed) return;

      if (carried) setCarried(false);

      disposed = true;

      // No GPU disposal: resources are owned by
      // the existing interior fidelity module.
    }
  });
}

export { createEliteClassroomHeadphoneInteraction };

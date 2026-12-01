import * as THREE from "three";

import {
  ELITE_CLASSROOM_GEOMETRY as room
} from "./eliteClassroomGeometry.js";

import {
  INTERACTION_DISTANCE
} from "./classroomWorldContract.js";

const DURATION = 0.4;
const EPSILON = 0.00001;

function createEliteClassroomDoorInteraction({
  scene,
  palette
} = {}) {
  if (!scene?.isScene) {
    throw new TypeError("THREE.Scene required");
  }

  if (!["hd", "retro"].includes(palette?.id)) {
    throw new RangeError("Unsupported door palette");
  }

  const leaf = scene.getObjectByName(
    "elite-corridor-door-closed"
  );

  const opening = room.openings.find(item =>
    item.kind === "door" && item.wall === "right"
  );

  if (!leaf?.isMesh || !leaf.parent || !opening) {
    throw new Error("Existing Elite door authority required");
  }

  scene.updateMatrixWorld(true);
  leaf.geometry.computeBoundingBox();

  const closedBounds = leaf.geometry.boundingBox.clone()
    .applyMatrix4(leaf.matrixWorld);

  const original = {
    position: leaf.position.clone(),
    quaternion: leaf.quaternion.clone(),
    scale: leaf.scale.clone(),
    world: leaf.matrixWorld.clone()
  };

  const pivot = new THREE.Vector3(
    (closedBounds.min.x + closedBounds.max.x) / 2,
    0,
    closedBounds.min.z
  );

  // The decorative hardware already belongs to the
  // interior fidelity module. Borrow its transforms;
  // do not create or dispose its geometry/material.

  const hardware = [];
  const metal = scene.getObjectByName("elite-retro-detail-metal");

  if (palette.id === "retro") {
    if (!metal?.isInstancedMesh) {
      throw new Error("Retro door hardware authority required");
    }

    for (const id of [
      "door-handle-plate",
      "door-handle-lever"
    ]) {
      const index = metal.userData.partIds.indexOf(id);

      if (index < 0) {
        throw new Error("Missing door hardware: " + id);
      }

      const local = new THREE.Matrix4();
      metal.getMatrixAt(index, local);

      hardware.push({
        index,
        local,
        world: metal.matrixWorld.clone().multiply(local)
      });
    }
  }

  // Fully enclosed view-only corridor. Its shell overlaps
  // the existing architectural wall at the entrance.

  const corridor = new THREE.Group();
  corridor.name = "elite-enclosed-corridor";

  const t = room.wallThickness;
  const x0 = room.width / 2 - t / 2;
  const x1 = x0 + 2.3;
  const midX = (x0 + x1) / 2;
  const halfZ = opening.width / 2 + 0.25;
  const centerZ = opening.center;

  const floorY = -0.005;
  const ceilingY = opening.height + 0.25;
  const height = ceilingY - floorY;
  const middleY = (ceilingY + floorY) / 2;
  const width = halfZ * 2 + 2 * t;

  const geometry = new THREE.BoxGeometry(1, 1, 1);

  const materials = new Map();

  function materialFor(role) {
    if (!materials.has(role)) {
      materials.set(role, new THREE.MeshStandardMaterial({
        color: palette.colors[role],
        roughness: 0.94,
        metalness: 0,
        transparent: false,
        depthTest: true,
        depthWrite: true
      }));
    }

    return materials.get(role);
  }

  function panel(name, role, position, size) {
    const mesh = new THREE.Mesh(
      geometry,
      materialFor(role)
    );

    mesh.name = "elite-corridor-" + name;
    mesh.position.set(...position);
    mesh.scale.set(...size);

    mesh.castShadow = false;
    mesh.receiveShadow = true;
    mesh.userData.interactionExcluded = true;

    corridor.add(mesh);
  }

  const motion = new THREE.Matrix4();
  const rotation = new THREE.Matrix4();
  const inverse = new THREE.Matrix4();
  const local = new THREE.Matrix4();

  const fromPivot = new THREE.Matrix4().makeTranslation(
    -pivot.x, -pivot.y, -pivot.z
  );

  const toPivot = new THREE.Matrix4().makeTranslation(
    pivot.x, pivot.y, pivot.z
  );

  let progress = 0;
  let target = 0;
  let disposed = false;

  function updateHardwareBounds() {
    if (hardware.length === 0) return;

    metal.instanceMatrix.needsUpdate = true;
    metal.computeBoundingBox();
    metal.computeBoundingSphere();
  }

  function restoreDoor() {
    leaf.position.copy(original.position);
    leaf.quaternion.copy(original.quaternion);
    leaf.scale.copy(original.scale);
    leaf.updateMatrix();

    for (const item of hardware) {
      metal.setMatrixAt(item.index, item.local);
    }

    updateHardwareBounds();
    scene.updateMatrixWorld(true);
  }

  function applyTransform() {
    if (progress === 0) {
      restoreDoor();
      return;
    }

    // Smoothstep interpolation; outward swing only.
    const eased = progress * progress * (3 - 2 * progress);

    rotation.makeRotationY(eased * Math.PI / 2);

    motion.copy(toPivot)
      .multiply(rotation)
      .multiply(fromPivot);

    leaf.parent.updateWorldMatrix(true, false);

    inverse.copy(leaf.parent.matrixWorld).invert();

    local.copy(inverse)
      .multiply(motion)
      .multiply(original.world);

    local.decompose(
      leaf.position,
      leaf.quaternion,
      leaf.scale
    );

    leaf.updateMatrix();

    if (hardware.length > 0) {
      metal.updateWorldMatrix(true, false);

      inverse.copy(metal.matrixWorld).invert();

      for (const item of hardware) {
        local.copy(inverse)
          .multiply(motion)
          .multiply(item.world);

        metal.setMatrixAt(item.index, local);
      }

      updateHardwareBounds();
    }

    leaf.updateWorldMatrix(false, false);
  }

  function isDoorHardware(hit) {
    return hardware.some(item =>
      hit.object === metal &&
      hit.instanceId === item.index
    );
  }

  // Doorway is the persistent interaction target even
  // when the door leaf has swung away from the entrance.

  function canInteract(camera) {
    if (disposed || !camera?.isCamera) return false;

    scene.updateMatrixWorld(true);
    camera.updateWorldMatrix(true, false);

    const raycaster = new THREE.Raycaster();
    raycaster.layers.mask = camera.layers.mask;

    raycaster.setFromCamera({ x: 0, y: 0 }, camera);

    const ray = raycaster.ray;

    if (
      ray.origin.x >= closedBounds.min.x ||
      ray.direction.x <= EPSILON
    ) {
      return false;
    }

    const distance =
      (closedBounds.min.x - ray.origin.x) /
      ray.direction.x;

    if (
      distance <= 0 ||
      distance > INTERACTION_DISTANCE
    ) {
      return false;
    }

    const point = ray.at(distance, new THREE.Vector3());

    if (
      point.y < closedBounds.min.y ||
      point.y > closedBounds.max.y ||
      point.z < closedBounds.min.z ||
      point.z > closedBounds.max.z
    ) {
      return false;
    }

    raycaster.near = 0.001;
    raycaster.far = distance + EPSILON;

    const candidates = [];

    scene.traverseVisible(object => {
      if (
        object.isMesh &&
        !(object.parent === corridor &&
          object.userData?.interactionExcluded === true) &&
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

      if (object === leaf || isDoorHardware(hit)) {
        continue;
      }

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

      // Never interact through furniture or students.
      if (hit.distance <= distance + EPSILON) {
        return false;
      }
    }

    return true;
  }

  function dispose() {
    if (disposed) return;
    disposed = true;

    restoreDoor();
    corridor.removeFromParent();
    corridor.clear();

    geometry.dispose();

    for (const material of materials.values()) {
      material.dispose();
    }

    materials.clear();
  }

  try {
    panel(
      "back-wall", "wall",
      [x1 + t / 2, middleY, centerZ],
      [t, height, width]
    );

    for (const side of [-1, 1]) {
      panel(
        "side-wall-" + side,
        "wall",
        [midX, middleY, centerZ + side * (halfZ + t / 2)],
        [x1 - x0, height, t]
      );
    }

    panel(
      "floor", "floor",
      [midX + t / 2, floorY - t / 2, centerZ],
      [x1 - x0 + t, t, width]
    );

    panel(
      "ceiling", "ceiling",
      [midX + t / 2, ceilingY + t / 2, centerZ],
      [x1 - x0 + t, t, width]
    );

    scene.add(corridor);

  } catch (error) {
    dispose();
    throw error;
  }

  return Object.freeze({
    corridor,

    canInteract,

    toggleFromCamera(camera) {
      if (!canInteract(camera)) return null;

      target = target === 0 ? 1 : 0;

      return target === 1 ? "opening" : "closing";
    },

    update(deltaSeconds) {
      if (disposed) return null;

      if (
        !Number.isFinite(deltaSeconds) ||
        deltaSeconds < 0
      ) {
        throw new RangeError("Invalid door delta");
      }

      if (progress === target) return null;

      const step = Math.min(deltaSeconds, 0.05) / DURATION;

      const next = target === 1
        ? Math.min(1, progress + step)
        : Math.max(0, progress - step);

      if (next === progress) return null;

      progress = next;
      applyTransform();

      if (progress === target) {
        return target === 1 ? "open" : "closed";
      }

      return null;
    },

    getSnapshot() {
      return Object.freeze({
        progress,
        target,
        disposed,
        corridorMeshCount: corridor.children.length,
        hardwareCount: hardware.length,
        state: progress === target
          ? target === 1 ? "open" : "closed"
          : target === 1 ? "opening" : "closing"
      });
    },

    dispose
  });
}

export { createEliteClassroomDoorInteraction };

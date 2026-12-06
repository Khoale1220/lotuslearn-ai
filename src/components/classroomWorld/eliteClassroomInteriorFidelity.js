import * as THREE from "three";
import { createEliteClassroomHeadphoneMicrodetails } from "./eliteClassroomHeadphoneMicrodetails.js";

function meshBounds(scene, name, instanceIndex = null) {
  const mesh = scene.getObjectByName(name);

  if (!mesh?.isMesh) {
    throw new Error("Missing Elite interior anchor: " + name);
  }

  mesh.updateWorldMatrix(true, false);

  if (!mesh.geometry.boundingBox) {
    mesh.geometry.computeBoundingBox();
  }

  const bounds = mesh.geometry.boundingBox.clone();
  const matrix = mesh.matrixWorld.clone();

  if (instanceIndex !== null) {
    if (
      !mesh.isInstancedMesh ||
      instanceIndex < 0 ||
      instanceIndex >= mesh.count
    ) {
      throw new RangeError("Invalid interior instance anchor");
    }

    const instanceMatrix = new THREE.Matrix4();
    mesh.getMatrixAt(instanceIndex, instanceMatrix);

    matrix.multiply(instanceMatrix);
  }

  return bounds.applyMatrix4(matrix);
}

function createEliteClassroomInteriorFidelity({
  scene,
  palette
} = {}) {
  if (!scene?.isScene) {
    throw new TypeError("THREE.Scene required");
  }

  if (palette?.id === "hd") {
    return Object.freeze({
      root: null,
      getSnapshot() {
        return Object.freeze({
          meshCount: 0,
          instanceCount: 0
        });
      },
      dispose() {}
    });
  }

  if (palette?.id !== "retro") {
    throw new RangeError("Unsupported interior palette");
  }

  const root = new THREE.Group();
  root.name = "elite-retro-interior-fidelity";

  const groups = {
    wood: [],
    metal: [],
    chalk: [],
    dark: []
  };

  function add(role, id, position, size, rotationZ = 0) {
    if (!groups[role]) {
      throw new Error("Unknown interior material role");
    }

    if (
      !position.every(Number.isFinite) ||
      !size.every(value => Number.isFinite(value) && value > 0) ||
      !Number.isFinite(rotationZ)
    ) {
      throw new RangeError("Invalid interior transform");
    }

    groups[role].push({
      id,
      position,
      size,
      rotationZ
    });
  }

  function apron(bounds, id) {
    const center = bounds.getCenter(new THREE.Vector3());
    const size = bounds.getSize(new THREE.Vector3());

    add(
      "wood",
      id,
      [
        center.x,
        bounds.min.y - 0.0425,
        bounds.max.z - 0.06
      ],
      [size.x - 0.16, 0.085, 0.04]
    );
  }

  const desktops = scene.getObjectByName("elite-desktops");

  if (!desktops?.isInstancedMesh || desktops.count !== 15) {
    throw new Error("Elite desk authority requires 15 desks");
  }

  for (let i = 0; i < desktops.count; i++) {
    apron(
      meshBounds(scene, "elite-desktops", i),
      "desk-apron-" + i
    );
  }

  const teacher = meshBounds(scene, "elite-teacher-desk-top");

  apron(teacher, "teacher-desk-apron");

  // Frames sit within the board's existing width and height.
  // Only their shallow decorative depth extends toward the room.

  function frame(name, prefix) {
    const b = meshBounds(scene, name);
    const center = b.getCenter(new THREE.Vector3());
    const size = b.getSize(new THREE.Vector3());

    const trim = 0.037;
    const z = b.max.z + 0.011;

    for (const side of [-1, 1]) {
      add(
        "wood",
        prefix + "-horizontal-" + side,
        [
          center.x,
          center.y + side * (size.y - trim) / 2,
          z
        ],
        [size.x, trim, 0.022]
      );

      add(
        "wood",
        prefix + "-vertical-" + side,
        [
          center.x + side * (size.x - trim) / 2,
          center.y,
          z
        ],
        [trim, size.y - trim * 2, 0.022]
      );
    }
  }

  frame("elite-blackboard", "board-frame");
  frame("elite-noticeboard--1", "notice-left");
  frame("elite-noticeboard-1", "notice-right");

  // Closed corridor door: decorative hardware only.

  const door = meshBounds(
    scene,
    "elite-corridor-door-closed"
  );

  const handleZ = door.max.z - 0.20;

  add(
    "metal",
    "door-handle-plate",
    [door.min.x - 0.008, 1.02, handleZ],
    [0.016, 0.12, 0.065]
  );

  add(
    "metal",
    "door-handle-lever",
    [door.min.x - 0.029, 1.04, handleZ - 0.04],
    [0.023, 0.032, 0.12]
  );

  // Chalk and eraser sit on the existing tray.

  const tray = meshBounds(scene, "elite-blackboard-chalk-tray");
  const trayCenter = tray.getCenter(new THREE.Vector3());

  add(
    "chalk",
    "board-chalk",
    [tray.max.x - 0.40, tray.max.y + 0.009, trayCenter.z],
    [0.075, 0.018, 0.018]
  );

  add(
    "wood",
    "board-eraser-base",
    [tray.max.x - 0.62, tray.max.y + 0.015, trayCenter.z],
    [0.14, 0.03, 0.075]
  );

  add(
    "dark",
    "board-eraser-pad",
    [tray.max.x - 0.62, tray.max.y + 0.036, trayCenter.z],
    [0.14, 0.012, 0.075]
  );

  // Synthetic low-poly headphones.
  // All components are inside the teacher desk footprint.

  const teacherCenter = teacher.getCenter(new THREE.Vector3());

  const hx = teacher.max.x - 0.30;
  const hy = teacher.max.y;
  const hz = teacherCenter.z + 0.04;

  for (const side of [-1, 1]) {
    add(
      "metal",
      "headphone-cup-" + side,
      [hx + side * 0.10, hy + 0.045, hz],
      [0.052, 0.09, 0.095]
    );

    add(
      "dark",
      "headphone-pad-" + side,
      [hx + side * 0.066, hy + 0.045, hz],
      [0.024, 0.078, 0.09]
    );
  }

  const bandPoints = [
    [-0.10, 0.075],
    [-0.10, 0.135],
    [-0.065, 0.170],
    [0.065, 0.170],
    [0.10, 0.135],
    [0.10, 0.075]
  ];

  for (let i = 0; i < bandPoints.length - 1; i++) {
    const a = bandPoints[i];
    const b = bandPoints[i + 1];

    const dx = b[0] - a[0];
    const dy = b[1] - a[1];

    add(
      "dark",
      "headphone-band-" + i,
      [
        hx + (a[0] + b[0]) / 2,
        hy + (a[1] + b[1]) / 2,
        hz
      ],
      [Math.hypot(dx, dy) + 0.012, 0.023, 0.045],
      Math.atan2(dy, dx)
    );
  }

  // Allocate resources only after all anchors are validated.

  const geometry = new THREE.BoxGeometry(1, 1, 1);

  const ownedMaterials = [];
  const ownedMeshes = [];
  let headphoneMicrodetails = null;

  const dummy = new THREE.Object3D();

  const colors = {
    wood: new THREE.Color(
      palette.colors.deskTop
    ).multiplyScalar(0.52),

    metal: new THREE.Color(
      palette.colors.furnitureMetal
    ),

    chalk: new THREE.Color(
      palette.colors.lightLens
    ),

    dark: new THREE.Color(
      palette.colors.furnitureMetal
    ).multiplyScalar(0.30)
  };

  let disposed = false;

  function dispose() {
    if (disposed) return;

    disposed = true;
    headphoneMicrodetails?.dispose();
    root.removeFromParent();

    for (const mesh of ownedMeshes) mesh.dispose();
    for (const material of ownedMaterials) material.dispose();

    geometry.dispose();
    root.clear();
  }

  try {
    for (const [role, entries] of Object.entries(groups)) {
      const material = new THREE.MeshStandardMaterial({
        color: colors[role],
        roughness: role === "metal" ? 0.68 : 0.88,
        metalness: role === "metal" ? 0.15 : 0
      });

      ownedMaterials.push(material);

      const mesh = new THREE.InstancedMesh(
        geometry,
        material,
        entries.length
      );

      ownedMeshes.push(mesh);

      mesh.name = "elite-retro-detail-" + role;

      mesh.castShadow = false;
      mesh.receiveShadow = true;

      mesh.userData.interactionExcluded = true;

      mesh.userData.partIds = Object.freeze(
        entries.map(entry => entry.id)
      );

      entries.forEach((entry, index) => {
        dummy.position.set(...entry.position);
        dummy.scale.set(...entry.size);
        dummy.rotation.set(0, 0, entry.rotationZ);
        dummy.updateMatrix();

        mesh.setMatrixAt(index, dummy.matrix);
      });

      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();

      root.add(mesh);
    }

    scene.add(root);
    headphoneMicrodetails = createEliteClassroomHeadphoneMicrodetails({
      scene,
      palette,
      teacherBounds: teacher
    });

  } catch (error) {
    dispose();
    throw error;
  }

  return Object.freeze({
    root,

    getSnapshot() {
      return Object.freeze({
        disposed,
        meshCount: root.children.length,

        instanceCount: root.children.reduce(
          (total, mesh) => total + mesh.count,
          0
        )
      });
    },

    dispose
  });
}

export {
  createEliteClassroomInteriorFidelity
};

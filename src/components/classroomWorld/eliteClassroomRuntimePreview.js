import * as THREE from "three";
import { createEliteSurfaceTextures } from "./eliteClassroomSurfaceTextures.js";
import { getEliteClassroomPalette } from "./eliteClassroomVisualPalette.js";
import { INTERACTION_DISTANCE } from "./classroomWorldContract.js";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";
import { createDynamicStudentRoster } from "./studentRoster.js";
import { createStudentSceneRoster } from "./studentSceneRoster.js";
import {
  ELITE_HD_AVATAR_VARIANT_COUNT,
  createEliteHdStudentAvatarGeometry
} from "./eliteHdStudentAvatarFidelityV2.js";

import {
  ELITE_CLASSROOM_GEOMETRY as room
} from "./eliteClassroomGeometry.js";

import {
  ELITE_SEATING_PLAN,
  getEliteStudentAnchorPosition
} from "./eliteClassroomSeating.js";

import {
  createEliteClassroomWallShell
} from "./eliteClassroomWallShell.js";

import {
  createEliteClassroomFurnitureV1
} from "./eliteClassroomFurnitureV1.js";

function projectEliteStudentRoster(roster) {
  if (!Array.isArray(roster)) {
    throw new TypeError("Student roster must be an array");
  }

  if (roster.length > 30) {
    throw new RangeError("Elite classroom supports at most 30 students");
  }

  const seenSeats = new Set();

  return Object.freeze(roster.map(student => {
    if (!student || !Number.isInteger(student.seatIndex)) {
      throw new TypeError("Student requires a seatIndex");
    }

    if (student.seatIndex < 0 || student.seatIndex >= 30) {
      throw new RangeError("Student seat outside Elite classroom");
    }

    if (seenSeats.has(student.seatIndex)) {
      throw new Error("Duplicate occupied seat");
    }

    seenSeats.add(student.seatIndex);

    return Object.freeze({
      ...student,
      position: getEliteStudentAnchorPosition(student.seatIndex)
    });
  }));
}

function getEliteMovementBounds() {
  const wallClearance = room.wallThickness / 2 + 0.02;

  return Object.freeze({
    minX: -room.width / 2 + wallClearance,
    maxX: room.width / 2 - wallClearance,
    minZ: -room.depth / 2 + wallClearance,
    maxZ: room.depth / 2 - wallClearance
  });
}

function createEliteClassroomRuntimePreview({
  scene,
  palette = getEliteClassroomPalette()
} = {}) {
  if (!scene || scene.isScene !== true) {
    throw new TypeError("THREE.Scene required");
  }

  const preservedRootNames = new Set([
    "cw15-ocean-sky-world",
    "classroom-lighting-v2"
  ]);

  const hidden = [];

  for (const child of [...scene.children]) {
    if (child.isCamera || preservedRootNames.has(child.name)) {
      continue;
    }

    hidden.push({
      object: child,
      visible: child.visible
    });

    child.visible = false;
  }

  let shell = null;
  let furniture = null;
  let root = null;
  let surfaceTextures = null;

  const geometries = [];
  const materials = [];

  const portal = scene.getObjectByName(
    "cw06-v16-ocean-door-portal"
  );

  const previousPortalMask = portal?.layers.mask ?? null;

  if (portal) {
    // Prevent legacy transparent portal from drawing over walls.
    portal.layers.set(31);
  }

  function restoreLegacy() {
    if (portal && previousPortalMask !== null) {
      portal.layers.mask = previousPortalMask;
    }

    for (const item of hidden) {
      item.object.visible = item.visible;
    }
  }

  function disposeOwnedGeometry() {
    if (root) {
      scene.remove(root);
    }

    for (const geometry of geometries) {
      geometry.dispose();
    }

    for (const material of materials) {
      material.dispose();
    }

    furniture?.dispose();
    shell?.dispose();
    surfaceTextures?.dispose();
  }

  try {
    surfaceTextures = createEliteSurfaceTextures(palette.id);
    shell = createEliteClassroomWallShell({
      scene, palette, surfaceTextures
    });
    furniture = createEliteClassroomFurnitureV1({
      scene,
      palette,
      surfaceTextures
    });

    root = new THREE.Group();
    root.name = "elite-classroom-preview-interior";

    function addPanel(name, size, position, color) {
      const geometry = new THREE.BoxGeometry(...size);
      const material = new THREE.MeshStandardMaterial({
        color,
        normalMap: name === "elite-floor"
          ? surfaceTextures.floorNormal
          : null,
        normalScale: new THREE.Vector2(0.07, 0.07),
        map: name === "elite-floor"
          ? surfaceTextures.floor
          : name === "elite-blackboard"
            ? surfaceTextures.board
            : name.startsWith("elite-noticeboard-")
              ? surfaceTextures.noticeboard
              : null,
        roughness: 0.87,
        metalness: 0
      });

      if (palette.id === "retro" && name === "elite-blackboard") {
        material.emissive.setHex(0xf5e8c9);
        material.emissiveMap = surfaceTextures.board;
        material.emissiveIntensity = 0.38;
      }

      geometries.push(geometry);
      materials.push(material);

      const mesh = new THREE.Mesh(geometry, material);

      mesh.name = name;
      mesh.position.set(...position);
      mesh.receiveShadow = true;
      mesh.castShadow = name !== "elite-floor";
      mesh.userData.interactionExcluded = true;

      root.add(mesh);
      return mesh;
    }

    addPanel(
      "elite-floor",
      [room.width, 0.10, room.depth],
      [0, -0.055, 0],
      palette.colors.floor
    );

    addPanel(
      "elite-ceiling",
      [room.width, 0.09, room.depth],
      [0, room.height + 0.045, 0],
      palette.colors.ceiling
    );

    addPanel(
      "elite-blackboard",
      [3.25, 1.17, 0.055],
      [0, 1.93, -room.depth / 2 + 0.115],
      palette.colors.board
    );

    for (const side of [-1, 1]) {
      addPanel(
        `elite-noticeboard-${side}`,
        [0.82, 1.05, 0.055],
        [side * 2.25, 1.93, -room.depth / 2 + 0.12],
        palette.colors.noticeboard
      );
    }

    // Closed corridor door until hallway geometry is available.
    addPanel(
      "elite-corridor-door-closed",
      [0.065, 2.16, 1.03],
      [room.width / 2 - 0.025, 1.08, 2.7],
      palette.colors.door
    );

    for (const opening of room.openings) {
      if (opening.kind !== "window") continue;

      const x = -room.width / 2 + 0.11;
      const halfWidth = opening.width / 2;
      const centerY = opening.sill + opening.height / 2;

      for (const side of [-1, 1]) {
        addPanel(
          `${opening.id}-vertical-${side}`,
          [0.07, opening.height, 0.065],
          [x, centerY, opening.center + side * halfWidth],
          palette.colors.windowTrim
        );
      }

      for (const y of [
        opening.sill,
        opening.sill + opening.height
      ]) {
        addPanel(
          `${opening.id}-horizontal-${y}`,
          [0.07, 0.065, opening.width],
          [x, y, opening.center],
          palette.colors.windowTrim
        );
      }
    }

    scene.add(root);
  } catch (error) {
    disposeOwnedGeometry();
    restoreLegacy();
    throw error;
  }

  let disposed = false;

  return {
    root,
    wallShell: shell,
    furniture,

    getSnapshot() {
      return Object.freeze({
        active: !disposed,
        hiddenLegacyRoots: hidden.length,
        wallMeshCount: shell.getSnapshot().meshCount,
        deskCount: furniture.getSnapshot().deskCount,
        chairCount: furniture.getSnapshot().chairCount
      });
    },

    dispose() {
      if (disposed) return;

      disposed = true;
      disposeOwnedGeometry();
      restoreLegacy();
    }
  };
}


/*
 * Spatial-validation avatars.
 * Appearance is synthetic and independent of student identity.
 * Geometry and material are shared across all occupied seats.
 */
function createEliteStudentAvatarGeometry(mode = "hd") {
  if (mode !== "hd" && mode !== "retro") {
    throw new RangeError("Unsupported Elite avatar mode");
  }

  const parts = [];

  function part(
    width, height, depth, x, y, z, hex,
    widthAtBottom = 1, widthAtTop = 1
  ) {
    const geometry = new THREE.BoxGeometry(
      width, height, depth
    );

    if (
      mode === "retro" &&
      (widthAtBottom !== 1 || widthAtTop !== 1)
    ) {
      const positions = geometry.getAttribute("position");

      for (let i = 0; i < positions.count; i++) {
        const factor = positions.getY(i) < 0
          ? widthAtBottom
          : widthAtTop;

        positions.setX(
          i, positions.getX(i) * factor
        );
      }

      positions.needsUpdate = true;

      // Recompute normals after deforming the original
      // vertices; do not subdivide or add new triangles.
      geometry.computeVertexNormals();
    }

    geometry.translate(x, y, z);

    const color = new THREE.Color(hex);
    const count = geometry.getAttribute("position").count;
    const values = new Float32Array(count * 3);

    for (let i = 0; i < count; i++) {
      values[i * 3] = color.r;
      values[i * 3 + 1] = color.g;
      values[i * 3 + 2] = color.b;
    }

    geometry.setAttribute(
      "color",
      new THREE.BufferAttribute(values, 3)
    );

    parts.push(geometry);
  }

  try {
    if (mode === "retro") {
      // Synthetic appearance only. Never derived from
      // student identity, intelligence data or demographics.
      const shirt = 0xb4c9cc;
      const skin = 0xc89d78;
      const hair = 0x3e3330;
      const trousers = 0x3f4a57;
      const collar = 0xd2ddd1;
      const seam = 0x789aa2;

      // Preserve the original seated body envelope.
      part(0.28, 0.34, 0.19, 0, 0.66, 0.015, shirt, 0.86, 1);
      part(0.09, 0.08, 0.09, 0, 0.85, -0.015, skin);
      part(0.20, 0.23, 0.19, 0, 0.98, -0.015, skin, 0.78, 1);
      part(0.21, 0.07, 0.20, 0, 1.11, -0.015, hair, 1, 0.8);

      for (const side of [-1, 1]) {
        // Split the original arm into sleeve and hand.
        part(0.07, 0.18, 0.14, side * 0.17, 0.715, -0.035, shirt, 0.82, 1);
        part(0.07, 0.09, 0.14, side * 0.17, 0.58, -0.035, skin);

        // Original seated leg geometry.
        part(0.12, 0.12, 0.30, side * 0.07, 0.52, -0.025, trousers);
        part(0.10, 0.30, 0.105, side * 0.07, 0.32, -0.12, trousers);

        // Shoe upper and sole preserve the original bounds.
        part(0.12, 0.085, 0.16, side * 0.07, 0.1375, -0.11, 0x39424a);
        part(0.12, 0.015, 0.16, side * 0.07, 0.0875, -0.11, 0x232c33);

        // Small, neutral pixel-art facial features.
        part(0.016, 0.012, 0.008, side * 0.046, 1.0, -0.113, 0x332923);
        part(0.025, 0.007, 0.006, side * 0.046, 1.025, -0.113, hair);
      }

      // Hair fringe and rear hair silhouette.
      part(0.15, 0.036, 0.014, 0.015, 1.073, -0.109, hair);
      part(0.192, 0.082, 0.014, 0, 1.034, 0.08, hair);

      // Subtle nose and neutral mouth.
      part(0.023, 0.028, 0.014, 0, 0.976, -0.116, 0xb98a69);
      part(0.032, 0.007, 0.008, 0, 0.950, -0.113, 0x95644e);

      // Uniform collar, front seam and rear yoke.
      part(0.12, 0.028, 0.008, 0, 0.805, -0.083, collar);
      part(0.012, 0.19, 0.007, 0, 0.68, -0.083, seam);
      part(0.22, 0.035, 0.008, 0, 0.785, 0.113, 0x9fb8be);
    } else {
      const shirt = 0x748eaa;
      const skin = 0xc89d78;
      const hair = 0x49392f;
      const trousers = 0x3f4a57;

      // Torso, neck, head and hair.
      part(0.28, 0.34, 0.19, 0, 0.66, 0.015, shirt);
      part(0.09, 0.08, 0.09, 0, 0.85, -0.015, skin);
      part(0.20, 0.23, 0.19, 0, 0.98, -0.015, skin);
      part(0.21, 0.07, 0.20, 0, 1.11, -0.015, hair);

      for (const side of [-1, 1]) {
        // Arms and seated legs.
        part(0.07, 0.27, 0.14, side * 0.17, 0.67, -0.035, shirt);
        part(0.12, 0.12, 0.30, side * 0.07, 0.52, -0.025, trousers);
        part(0.10, 0.30, 0.105, side * 0.07, 0.32, -0.12, trousers);
        part(0.12, 0.10, 0.16, side * 0.07, 0.13, -0.11, 0x333a43);

        // Simple non-photorealistic eyes, facing the front board.
        part(0.022, 0.023, 0.008, side * 0.046, 1.0, -0.113, 0x332923);
      }
    }

    // CW-HF02A: facial micro-details inside the accepted
    // seated-avatar silhouette. No new scene meshes.
    // Synthetic appearance is independent of student data.
    const faceHair = mode === "retro" ? 0x3e3330 : 0x49392f;
    const faceShade = 0xb98a69;

    for (const side of [-1, 1]) {
      // Upper eyelid and subtle cheek definition.
      part(0.023, 0.004, 0.003,
        side * 0.046, 1.010, -0.116, faceShade);
      part(0.017, 0.005, 0.003,
        side * 0.070, 0.967, -0.112, faceShade);

      // Small hair strands beneath the original fringe.
      part(0.015, 0.015, 0.005,
        side * 0.068, 1.064, -0.108, faceHair);

      if (mode === "hd") {
        part(0.025, 0.006, 0.003,
          side * 0.046, 1.027, -0.115, faceHair);
      }
    }

    if (mode === "hd") {
      // Match the neutral expression already used by retro.
      part(0.020, 0.024, 0.008,
        0, 0.977, -0.115, faceShade);
      part(0.030, 0.006, 0.005,
        0, 0.950, -0.114, 0x95644e);
    }
    const merged = mergeGeometries(parts);

    if (!merged) throw new Error("Avatar geometry merge failed");

    merged.computeBoundingBox();
    merged.computeBoundingSphere();

    return merged;
  } finally {
    for (const geometry of parts) geometry.dispose();
  }
}

function createEliteStudentRosterController({
  scene,
  interactiveMeshes = [],
  palette = getEliteClassroomPalette()
} = {}) {
  if (!scene?.isScene) {
    throw new TypeError("THREE.Scene required");
  }

  if (!Array.isArray(interactiveMeshes)) {
    throw new TypeError("interactiveMeshes must be an array");
  }

  const capacity =
    ELITE_SEATING_PLAN.rows *
    ELITE_SEATING_PLAN.seatsPerRow;

  const geometry = createEliteStudentAvatarGeometry(palette.id);
  // Reusable synthetic visual archetypes, never inferred from intelligence.
  const hdAvatarVariants = palette.id === "hd"
    ? Array.from(
        { length: ELITE_HD_AVATAR_VARIANT_COUNT },
        (_, i) => createEliteHdStudentAvatarGeometry(i)
      )
    : [];

  let hdVisualV2 = false;
  let hdV2AvatarVariants = null;

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    flatShading: true,
    roughness: 0.9,
    metalness: 0
  });

  const sceneRoster = createStudentSceneRoster({
    scene,
    interactiveMeshes,

    createStudentMesh() {
      const mesh = new THREE.Mesh(geometry, material);

      mesh.name = "elite-seated-student";
      mesh.castShadow = true;
      mesh.receiveShadow = true;

      return mesh;
    },

    // Shared resources belong to the controller, not each avatar.
    disposeStudentMesh() {}
  });

  let disposed = false;

  function snapshot(state, totalCount, visibleCount) {
    return Object.freeze({
      state,
      capacity,
      totalCount,
      visibleCount
    });
  }

  function syncStore(store) {
    if (disposed) {
      throw new Error("Elite roster controller is disposed");
    }

    let roster;
    let projected;

    try {
      roster = store == null
        ? []
        : createDynamicStudentRoster(store);

      if (roster.length > capacity) {
        sceneRoster.sync([]);

        // Do not truncate or mutate the application store.
        return snapshot("overflow", roster.length, 0);
      }

      projected = projectEliteStudentRoster(roster);
    } catch {
      sceneRoster.sync([]);

      return snapshot("invalid", null, 0);
    }

    const result = sceneRoster.sync(projected);

    // Preserve the existing roster and pickable meshes.
    // A seat's visual presentation is synthetic, not a demographic claim.
    const activeVariants = hdVisualV2 && hdV2AvatarVariants
      ? hdV2AvatarVariants
      : hdAvatarVariants;

    if (activeVariants.length) {
      const seatByKey = new Map(
        projected.map(student => [student.studentKey, student.seatIndex])
      );

      for (const mesh of interactiveMeshes) {
        if (mesh.name !== "elite-seated-student") continue;
        const seatIndex = seatByKey.get(mesh.userData.studentKey);
        if (Number.isInteger(seatIndex)) {
          mesh.geometry =
            activeVariants[seatIndex % activeVariants.length];
        }
      }
    }

    return snapshot(
      projected.length ? "ready" : "empty",
      roster.length,
      result.size
    );
  }

  function dispose() {
    if (disposed) return;

    disposed = true;

    try {
      sceneRoster.dispose();
    } finally {
      geometry.dispose();
      for (const avatarGeometry of hdAvatarVariants) {
        avatarGeometry.dispose();
      }
      if (hdV2AvatarVariants) {
        for (const avatarGeometry of hdV2AvatarVariants) {
          avatarGeometry.dispose();
        }
      }
      material.dispose();
    }
  }

  function setVisualV2(enabled) {
    if (disposed || palette.id !== "hd") return false;
    const next = Boolean(enabled);
    if (next === hdVisualV2) return hdVisualV2;

    if (next && !hdV2AvatarVariants) {
      const created = [];
      try {
        for (let i = 0; i < ELITE_HD_AVATAR_VARIANT_COUNT; i++) {
          created.push(createEliteHdStudentAvatarGeometry(i, { visualV2: true }));
        }
      } catch (error) {
        for (const geometry of created) geometry.dispose();
        throw error;
      }
      hdV2AvatarVariants = created;
    }

    material.flatShading = !next;
    material.roughness = next ? 0.62 : 0.9;
    material.metalness = next ? 0.02 : 0;
    material.needsUpdate = true;

    const activeVariants = next ? hdV2AvatarVariants : hdAvatarVariants;
    for (const mesh of interactiveMeshes) {
      if (mesh.name !== "elite-seated-student") continue;
      const idx = hdAvatarVariants.indexOf(mesh.geometry);
      const v2Idx = hdV2AvatarVariants ? hdV2AvatarVariants.indexOf(mesh.geometry) : -1;
      const variantIndex = idx >= 0 ? idx : v2Idx;
      if (variantIndex >= 0) {
        mesh.geometry = activeVariants[variantIndex];
      }
    }

    hdVisualV2 = next;
    return hdVisualV2;
  }

  return Object.freeze({
    syncStore,
    setVisualV2,
    dispose
  });
}


/*
 * Center-camera student picking.
 * Visible furniture and other opaque geometry can block selection.
 * No per-frame raycast is required: the caller invokes this on E.
 */
function pickEliteStudent({
  scene,
  camera,
  interactiveMeshes
}) {
  if (!scene?.isScene || !camera?.isCamera) {
    throw new TypeError("Scene and camera required");
  }

  if (!Array.isArray(interactiveMeshes)) {
    throw new TypeError("interactiveMeshes must be an array");
  }

  if (!interactiveMeshes.length) return null;

  scene.updateMatrixWorld(true);
  camera.updateMatrixWorld(true);

  const raycaster = new THREE.Raycaster();

  raycaster.near = 0.01;
  raycaster.far = INTERACTION_DISTANCE;

  raycaster.setFromCamera(
    new THREE.Vector2(0, 0),
    camera
  );

  const visibleMeshes = [];

  scene.traverseVisible(object => {
    if (!object.isMesh) return;

    const materials = Array.isArray(object.material)
      ? object.material
      : [object.material];

    if (materials.some(material =>
      material &&
      material.visible !== false &&
      !(material.transparent && material.opacity <= 0.01)
    )) {
      visibleMeshes.push(object);
    }
  });

  const hits = raycaster.intersectObjects(visibleMeshes, false);

  const first = hits.find(hit => {
    const material = Array.isArray(hit.object.material)
      ? hit.object.material[hit.face?.materialIndex ?? 0]
      : hit.object.material;

    return material &&
      material.visible !== false &&
      !(material.transparent && material.opacity <= 0.01);
  });

  if (!first || !interactiveMeshes.includes(first.object)) {
    return null;
  }

  const studentKey = first.object.userData.studentKey;

  return typeof studentKey === "string" && studentKey.trim()
    ? studentKey
    : null;
}

export {
  pickEliteStudent,
  createEliteStudentRosterController,
  projectEliteStudentRoster,
  getEliteMovementBounds,
  createEliteClassroomRuntimePreview
};
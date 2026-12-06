import * as THREE from "three";
import { getEliteClassroomPalette } from "./eliteClassroomVisualPalette.js";

import {
  ELITE_CLASSROOM_GEOMETRY,
  getWallSegments
} from "./eliteClassroomGeometry.js";

const WALL_NAMES = Object.freeze([
  "front",
  "rear",
  "left",
  "right"
]);

function createEliteClassroomWallShell({
  scene,
  spec = ELITE_CLASSROOM_GEOMETRY,
  palette = getEliteClassroomPalette(),
  surfaceTextures = null
} = {}) {
  if (!scene || scene.isScene !== true) {
    throw new TypeError("THREE.Scene required");
  }

  const root = new THREE.Group();
  root.name = "elite-classroom-wall-shell";

  const material = new THREE.MeshStandardMaterial({
    color: palette.colors.wall,
    normalMap: surfaceTextures?.wallNormal ?? null,
    normalScale: new THREE.Vector2(0.065, 0.065),
    roughness: 0.94,
    metalness: 0
  });

  const geometries = [];
  const wallCounts = {};

  try {
    for (const wall of WALL_NAMES) {
      const segments = getWallSegments(wall, spec);
      wallCounts[wall] = segments.length;

      segments.forEach((segment, index) => {
        const geometry = new THREE.BoxGeometry(
          segment.size.x,
          segment.size.y,
          segment.size.z
        );

        geometries.push(geometry);

        const mesh = new THREE.Mesh(
          geometry,
          material
        );

        mesh.name = `elite-wall-${wall}-${index}`;

        mesh.position.set(
          segment.position.x,
          segment.position.y,
          segment.position.z
        );

        mesh.castShadow = true;
        mesh.receiveShadow = true;

        mesh.userData.eliteWall = wall;
        mesh.userData.interactionExcluded = true;

        root.add(mesh);
      });
    }
  } catch (error) {
    for (const geometry of geometries) {
      geometry.dispose();
    }

    material.dispose();
    throw error;
  }

  scene.add(root);

  let disposed = false;

  return {
    root,

    getSnapshot() {
      return {
        wallCounts: { ...wallCounts },
        meshCount: root.children.length,
        disposed
      };
    },

    dispose() {
      if (disposed) return;

      disposed = true;
      scene.remove(root);

      for (const geometry of geometries) {
        geometry.dispose();
      }

      material.dispose();
    }
  };
}

export { createEliteClassroomWallShell };
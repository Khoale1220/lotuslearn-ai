import * as THREE from "three";
import { getEliteClassroomPalette } from "./eliteClassroomVisualPalette.js";
import {
  ELITE_CHAIR_FOOTPRINT,
  createEliteDeskFootprints,
  getEliteSeatPosition,
  getEliteStudentAnchorPosition
} from "./eliteClassroomSeating.js";

const ELITE_TEACHER_DESK = Object.freeze({
  x: 2.15,
  z: -3.54,
  width: 1.2,
  depth: 0.55
});

function createEliteClassroomFurnitureV1({
  scene,
  palette = getEliteClassroomPalette(),
  surfaceTextures = null
} = {}) {
  if (!scene || scene.isScene !== true) {
    throw new TypeError("A THREE.Scene is required");
  }

  const desks = createEliteDeskFootprints();
  const root = new THREE.Group();
  root.name = "elite-classroom-furniture-v1";

  const geometry = new THREE.BoxGeometry(1, 1, 1);

  const materials = {
    top: new THREE.MeshStandardMaterial({
      color: palette.colors.deskTop,
      map: surfaceTextures?.deskTop ?? null,
      normalMap: surfaceTextures?.deskTopNormal ?? null,
      normalScale: new THREE.Vector2(0.075, 0.075),
      roughness: 0.82
    }),
    metal: new THREE.MeshStandardMaterial({
      color: palette.colors.furnitureMetal,
      roughness: 0.67,
      metalness: 0.15
    }),
    chair: new THREE.MeshStandardMaterial({
      color: palette.colors.chair,
      roughness: 0.78
    })
  };

  const dummy = new THREE.Object3D();

  function instanced(name, material, count) {
    const mesh = new THREE.InstancedMesh(
      geometry, material, count
    );
    mesh.name = name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.interactionExcluded = true;
    root.add(mesh);
    return mesh;
  }

  function setAt(mesh, i, x, y, z, w, h, d) {
    dummy.position.set(x, y, z);
    dummy.scale.set(w, h, d);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }

  const desktops = instanced(
    "elite-desktops", materials.top, desks.length
  );
  const deskLegs = instanced(
    "elite-desk-legs", materials.metal, desks.length * 4
  );
  const chairSeats = instanced(
    "elite-chair-seats", materials.chair, 30
  );
  const chairBacks = instanced(
    "elite-chair-backs", materials.chair, 30
  );
  const chairLegs = instanced(
    "elite-chair-legs", materials.metal, 120
  );

  // HF05A: one HD-only instanced layer using shared resources.
  const hdDetails = palette.id === "hd"
    ? instanced(
        "elite-furniture-hd-joints-and-rails",
        materials.metal,
        desks.length * 10 + 2
      )
    : null;
  let hdDetailIndex = 0;

  if (hdDetails) {
    hdDetails.castShadow = false;
    hdDetails.receiveShadow = false;
    hdDetails.userData.visualOnly = true;
    hdDetails.raycast = () => {};
  }

  function addHdDetail(x, y, z, w, h, d) {
    if (!hdDetails) return;
    setAt(hdDetails, hdDetailIndex++, x, y, z, w, h, d);
  }

  for (let i = 0; i < desks.length; i++) {
    const desk = desks[i];
    const x = (desk.minX + desk.maxX) / 2;
    const z = (desk.minZ + desk.maxZ) / 2;
    const width = desk.maxX - desk.minX;
    const depth = desk.maxZ - desk.minZ;

    setAt(desktops, i, x, 0.75, z, width, 0.05, depth);
    for (const side of [-1, 1]) {
      addHdDetail(
        x, 0.721, z + side * (depth / 2 - 0.06),
        width - 0.22, 0.014, 0.014
      );
    }

    let leg = 4 * i;
    for (const dx of [-width / 2 + 0.09, width / 2 - 0.09]) {
      for (const dz of [-depth / 2 + 0.09, depth / 2 - 0.09]) {
        setAt(
          deskLegs, leg++, x + dx, 0.365, z + dz,
          0.045, 0.73, 0.045
        );
        addHdDetail(x + dx, 0.708, z + dz, 0.05, 0.038, 0.05);
      }
    }

    for (const seatIndex of desk.seatIndices) {
      const seat = getEliteSeatPosition(seatIndex);
      const chairZ = getEliteStudentAnchorPosition(seatIndex).z;

      setAt(
        chairSeats, seatIndex, seat.x, 0.44, chairZ,
        ELITE_CHAIR_FOOTPRINT.width,
        0.06,
        ELITE_CHAIR_FOOTPRINT.seatDepth
      );
      for (const side of [-1, 1]) {
        addHdDetail(
          seat.x, 0.412, chairZ + side * 0.14,
          0.34, 0.016, 0.014
        );
      }
      setAt(
        chairBacks, seatIndex, seat.x, 0.74,
        chairZ + ELITE_CHAIR_FOOTPRINT.backOffsetZ,
        ELITE_CHAIR_FOOTPRINT.width,
        0.54,
        ELITE_CHAIR_FOOTPRINT.backDepth
      );

      let chairLeg = 4 * seatIndex;

      for (const dx of [-0.17, 0.17]) {
        for (const dz of [-0.14, 0.14]) {
          setAt(
            chairLegs, chairLeg++,
            seat.x + dx, 0.22, chairZ + dz,
            0.04, 0.44, 0.04
          );
        }
      }
    }
  }

  function addTeacherPart(name, material, x, y, z, w, h, d) {
    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.position.set(x, y, z);
    mesh.scale.set(w, h, d);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.interactionExcluded = true;
    root.add(mesh);
  }

  const t = ELITE_TEACHER_DESK;

  addTeacherPart(
    "elite-teacher-desk-top",
    materials.top,
    t.x, 0.76, t.z,
    t.width, 0.055, t.depth
  );

  for (const side of [-1, 1]) {
    addTeacherPart(
      `elite-teacher-desk-leg-${side}`,
      materials.metal,
      t.x + side * (t.width / 2 - 0.095),
      0.365,
      t.z,
      0.055,
      0.73,
      t.depth - 0.13
    );
  }

  for (const side of [-1, 1]) {
    addHdDetail(
      t.x, 0.728, t.z + side * (t.depth / 2 - 0.06),
      t.width - 0.24, 0.014, 0.014
    );
  }

  if (hdDetails && hdDetailIndex !== hdDetails.count) {
    throw new Error("HF05A_HD_DETAIL_COUNT_MISMATCH");
  }

  for (const mesh of [
    desktops, deskLegs, chairSeats, chairBacks, chairLegs,
    ...(hdDetails ? [hdDetails] : [])
  ]) {
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
  }

  scene.add(root);
  let disposed = false;

  return {
    root,

    getSnapshot() {
      return Object.freeze({
        deskCount: desktops.count,
        chairCount: chairSeats.count,
        meshCount: root.children.length,
        disposed
      });
    },

    dispose() {
      if (disposed) return;
      disposed = true;
      scene.remove(root);
      geometry.dispose();

      for (const material of Object.values(materials)) {
        material.dispose();
      }
    }
  };
}

export {
  ELITE_TEACHER_DESK,
  createEliteClassroomFurnitureV1
};
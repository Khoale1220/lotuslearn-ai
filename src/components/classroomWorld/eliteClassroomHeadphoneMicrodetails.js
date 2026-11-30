import * as THREE from "three";

// CW-HF02B: purely visual embellishment.
// The original nine headphone instances remain authoritative.
function createEliteClassroomHeadphoneMicrodetails({
  scene,
  palette,
  teacherBounds
} = {}) {
  if (!scene?.isScene || palette?.id !== "retro" || !teacherBounds?.isBox3) {
    throw new TypeError("Retro scene, palette and teacher bounds required");
  }

  const center = teacherBounds.getCenter(new THREE.Vector3());
  const hx = teacherBounds.max.x - 0.30;
  const hy = teacherBounds.max.y;
  const hz = center.z + 0.04;
  const elements = { trim: [], stitch: [] };

  function add(role, x, y, z, w, h, d) {
    elements[role].push({
      position: [x, y, z],
      size: [w, h, d]
    });
  }

  for (const side of [-1, 1]) {
    // Small cup-shell edges and hinge faces.
    // Positions remain inside the original cup footprint.
    add("trim", hx + side * 0.100, hy + 0.080,
      hz + 0.040, 0.013, 0.004, 0.004);
    add("trim", hx + side * 0.100, hy + 0.019,
      hz + 0.040, 0.013, 0.004, 0.004);
    add("trim", hx + side * 0.100, hy + 0.135,
      hz + 0.024, 0.012, 0.014, 0.003);

    // Tiny cushion seam marks.
    for (const padY of [0.020, 0.046, 0.072]) {
      add("stitch", hx + side * 0.066, hy + padY,
        hz + 0.046, 0.009, 0.003, 0.002);
    }
  }

  // Subtle seam on the existing headband.
  add("stitch", hx, hy + 0.170,
    hz + 0.0235, 0.090, 0.004, 0.002);
  add("trim", hx, hy + 0.170,
    hz + 0.0235, 0.014, 0.005, 0.002);

  const root = new THREE.Group();
  root.name = "elite-retro-headphone-microdetails";
  root.userData.interactionExcluded = true;

  const geometry = new THREE.BoxGeometry(1, 1, 1);
  const materials = [];
  const dummy = new THREE.Object3D();
  let disposed = false;

  function dispose() {
    if (disposed) return;
    disposed = true;
    root.removeFromParent();
    for (const child of root.children) child.dispose();
    for (const material of materials) material.dispose();
    geometry.dispose();
    root.clear();
  }

  try {
    const metal = new THREE.Color(palette.colors.furnitureMetal);

    for (const [role, parts] of Object.entries(elements)) {
      const material = new THREE.MeshStandardMaterial({
        color: metal.clone().multiplyScalar(
          role === "trim" ? 1.10 : 0.46
        ),
        roughness: role === "trim" ? 0.67 : 0.94,
        metalness: role === "trim" ? 0.18 : 0,
        flatShading: true
      });

      materials.push(material);

      const mesh = new THREE.InstancedMesh(
        geometry, material, parts.length
      );
      mesh.name = `elite-headphone-microdetail-${role}`;
      mesh.userData.interactionExcluded = true;
      mesh.castShadow = false;
      mesh.receiveShadow = true;

      // Decoration never blocks the existing pickup ray.
      mesh.raycast = () => {};

      parts.forEach((part, index) => {
        dummy.position.set(...part.position);
        dummy.scale.set(...part.size);
        dummy.rotation.set(0, 0, 0);
        dummy.updateMatrix();
        mesh.setMatrixAt(index, dummy.matrix);
      });

      mesh.instanceMatrix.needsUpdate = true;
      mesh.computeBoundingBox();
      mesh.computeBoundingSphere();
      root.add(mesh);
    }

    scene.add(root);
  } catch (error) {
    dispose();
    throw error;
  }

  return Object.freeze({
    root,
    getSnapshot() {
      return Object.freeze({
        visible: !disposed && root.visible,
        meshCount: root.children.length,
        detailParts: Object.values(elements).reduce(
          (n, parts) => n + parts.length, 0
        )
      });
    },
    dispose
  });
}

export { createEliteClassroomHeadphoneMicrodetails };

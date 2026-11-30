import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const TAU = Math.PI * 2;
const PERIOD = 600;

function buildGeometry(parts) {
  const geometries = [];
  let merged = null;

  try {
    for (const part of parts) {
      const [
        size,
        position,
        hex,
        rotationZ = 0,
        taper = false
      ] = part;

      const geometry = new THREE.BoxGeometry(...size);
      geometries.push(geometry);

      if (taper) {
        const vertices = geometry.attributes.position;

        for (let i = 0; i < vertices.count; i++) {
          if (vertices.getZ(i) > 0) {
            vertices.setX(i, vertices.getX(i) * 0.28);
          }
        }

        geometry.computeVertexNormals();
      }

      geometry.rotateZ(rotationZ);
      geometry.translate(...position);

      const color = new THREE.Color(hex);
      const count = geometry.attributes.position.count;
      const colors = new Float32Array(count * 3);

      for (let i = 0; i < count; i++) {
        colors[i * 3] = color.r;
        colors[i * 3 + 1] = color.g;
        colors[i * 3 + 2] = color.b;
      }

      geometry.setAttribute(
        "color",
        new THREE.BufferAttribute(colors, 3)
      );
    }

    merged = mergeGeometries(geometries, false);

    if (!merged) {
      throw new Error("Exterior geometry merge failed");
    }

    merged.computeBoundingBox();
    merged.computeBoundingSphere();

    return merged;

  } catch (error) {
    merged?.dispose();
    throw error;

  } finally {
    for (const geometry of geometries) {
      geometry.dispose();
    }
  }
}

function createShipGeometry() {
  // Ship faces local +Z.
  // Its origin is the mean water level.
  const parts = [
    [[2.8, 1.15, 12.4], [0, 0.36, -0.9], 0x384955],
    [[2.8, 1.15, 2.2], [0, 0.36, 6.4], 0x384955, 0, true],
    [[2.5, 0.15, 11.9], [0, 1.01, -0.9], 0x856152],

    [[2.15, 1.05, 2.1], [0, 1.61, -5.4], 0xe4dfcc],
    [[2.30, 0.42, 1.45], [0, 2.345, -5.1], 0xece5d5],
    [[2.16, 0.15, 0.04], [0, 2.36, -4.354], 0x354b59],
    [[0.52, 0.75, 0.52], [0, 2.49, -6.0], 0x82634b]
  ];

  const colors = [
    0xac644e, 0x568b8c, 0xb59a61,
    0x708398, 0xb78b5d, 0x7e9b88
  ];

  for (let row = 0; row < 3; row++) {
    for (let column = 0; column < 2; column++) {
      const index = row * 2 + column;
      const height = 0.68 + (row % 2) * 0.20;

      parts.push([
        [1.02, height, 1.65],
        [
          column === 0 ? -0.57 : 0.57,
          1.085 + height / 2,
          -2.0 + row * 2.15
        ],
        colors[index]
      ]);
    }
  }

  return buildGeometry(parts);
}

function createBirdGeometry() {
  return buildGeometry([
    [[0.18, 0.16, 0.43], [0, 0, 0], 0xe6e8df],
    [[0.62, 0.06, 0.23], [-0.36, 0.08, -0.025], 0xc6cfcf, -0.30],
    [[0.62, 0.06, 0.23], [0.36, 0.08, -0.025], 0xc6cfcf, 0.30]
  ]);
}

function buildMotionBounds(mesh, paths) {
  const local = mesh.geometry.boundingBox;

  // Sphere radius around the local origin, rather than
  // the bounding sphere's potentially offset center.
  const radius = Math.hypot(
    Math.max(Math.abs(local.min.x), Math.abs(local.max.x)),
    Math.max(Math.abs(local.min.y), Math.abs(local.max.y)),
    Math.max(Math.abs(local.min.z), Math.abs(local.max.z))
  ) + 0.02;

  const bounds = new THREE.Box3();

  for (const p of paths) {
    bounds.expandByPoint(new THREE.Vector3(
      p.x - p.a - radius,
      p.y - p.bob - radius,
      p.z - p.b - radius
    ));

    bounds.expandByPoint(new THREE.Vector3(
      p.x + p.a + radius,
      p.y + p.bob + radius,
      p.z + p.b + radius
    ));
  }

  mesh.boundingBox = bounds;
  mesh.boundingSphere = bounds.getBoundingSphere(
    new THREE.Sphere()
  );
}

function createEliteClassroomExteriorLife({
  scene,
  palette,
  ocean
} = {}) {
  if (!scene?.isScene) {
    throw new TypeError("THREE.Scene required");
  }

  if (palette?.id === "hd") {
    return Object.freeze({
      root: null,
      update() {},
      dispose() {},

      getSnapshot() {
        return Object.freeze({
          ships: 0,
          birds: 0,
          meshCount: 0,
          triangleCount: 0
        });
      }
    });
  }

  if (palette?.id !== "retro") {
    throw new RangeError("Unsupported exterior palette");
  }

  if (
    !ocean?.mesh?.isMesh ||
    ocean.mesh.parent !== scene ||
    ocean.mesh.name !== "elite-preview-exterior-ocean"
  ) {
    throw new TypeError("Existing Elite ocean authority required");
  }

  const oceanSnapshot = ocean.getSnapshot();

  const nearX = oceanSnapshot.nearEdgeX;
  const size = oceanSnapshot.size;
  const level = ocean.mesh.position.y;

  if (
    !Number.isFinite(nearX) ||
    !Number.isFinite(size) ||
    !Number.isFinite(level) ||
    size < 140
  ) {
    throw new RangeError("Invalid ocean spatial contract");
  }

  const shipPaths = [
    {
      x: nearX - 42,
      y: level,
      z: 0,
      a: 2,
      b: 15,
      bob: 0,
      period: 120,
      phase: 0
    },
    {
      x: nearX - 74,
      y: level,
      z: -14,
      a: 2.5,
      b: 18,
      bob: 0,
      period: 150,
      phase: 1.4
    },
    {
      x: nearX - 105,
      y: level,
      z: 19,
      a: 3,
      b: 20,
      bob: 0,
      period: 100,
      phase: 3.6
    }
  ];

  const birdPaths = Array.from(
    { length: 6 },
    (_, i) => ({
      x: nearX - 12 - i * 3,
      y: level + 3.1 + (i % 3) * 0.65,
      z: ((i % 3) - 1) * 5,
      a: 1.8,
      b: 8 + i % 3,
      bob: 0.22,
      period: [12, 15, 20][i % 3],
      phase: i * 1.7
    })
  );

  const root = new THREE.Group();
  root.name = "elite-retro-exterior-life";

  const geometries = [];
  const meshes = [];

  let material = null;
  let disposed = false;
  let elapsed = 0;

  const dummy = new THREE.Object3D();

  function writeTransforms(mesh, paths, bird) {
    for (let i = 0; i < paths.length; i++) {
      const p = paths[i];

      const angle =
        TAU * elapsed / p.period + p.phase;

      const cosine = Math.cos(angle);
      const sine = Math.sin(angle);

      dummy.position.set(
        p.x + p.a * cosine,
        p.y + p.bob * Math.sin(angle * 2),
        p.z + p.b * sine
      );

      const heading = Math.atan2(
        -p.a * sine,
        p.b * cosine
      );

      dummy.rotation.set(
        0,
        heading,
        bird ? 0.18 * Math.sin(angle * 2) : 0
      );

      dummy.updateMatrix();

      mesh.setMatrixAt(i, dummy.matrix);
    }

    mesh.instanceMatrix.needsUpdate = true;
  }

  function makeMesh(name, geometry, paths) {
    const mesh = new THREE.InstancedMesh(
      geometry,
      material,
      paths.length
    );

    meshes.push(mesh);

    mesh.name = name;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.interactionExcluded = true;

    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);

    buildMotionBounds(mesh, paths);

    if (
      mesh.boundingBox.max.x >= nearX ||
      mesh.boundingBox.min.x <= nearX - size ||
      mesh.boundingBox.min.z <= -size / 2 ||
      mesh.boundingBox.max.z >= size / 2
    ) {
      throw new RangeError(
        "Exterior motion envelope exceeds ocean bounds"
      );
    }

    root.add(mesh);

    return mesh;
  }

  function dispose() {
    if (disposed) return;

    disposed = true;
    root.removeFromParent();

    for (const mesh of meshes) {
      mesh.dispose();
    }

    for (const geometry of geometries) {
      geometry.dispose();
    }

    material?.dispose();
    root.clear();
  }

  let ships;
  let birds;

  try {
    material = new THREE.MeshStandardMaterial({
      vertexColors: true,
      flatShading: true,
      roughness: 0.88,
      metalness: 0,
      depthTest: true,
      depthWrite: true,
      transparent: false,
      fog: true
    });

    const shipGeometry = createShipGeometry();
    geometries.push(shipGeometry);

    const birdGeometry = createBirdGeometry();
    geometries.push(birdGeometry);

    ships = makeMesh(
      "elite-retro-cargo-ships",
      shipGeometry,
      shipPaths
    );

    birds = makeMesh(
      "elite-retro-seabirds",
      birdGeometry,
      birdPaths
    );

    writeTransforms(ships, shipPaths, false);
    writeTransforms(birds, birdPaths, true);

    scene.add(root);

  } catch (error) {
    dispose();
    throw error;
  }

  return Object.freeze({
    root,

    update(deltaSeconds) {
      if (disposed) return;

      if (
        !Number.isFinite(deltaSeconds) ||
        deltaSeconds < 0
      ) {
        throw new RangeError("Invalid exterior delta");
      }

      const dt = Math.min(deltaSeconds, 0.05);

      if (dt === 0) return;

      elapsed = (elapsed + dt) % PERIOD;

      writeTransforms(ships, shipPaths, false);
      writeTransforms(birds, birdPaths, true);
    },

    getSnapshot() {
      return Object.freeze({
        disposed,
        elapsed,
        ships: disposed ? 0 : ships.count,
        birds: disposed ? 0 : birds.count,
        meshCount: root.children.length,

        triangleCount: root.children.reduce(
          (sum, mesh) =>
            sum + mesh.geometry.index.count / 3 * mesh.count,
          0
        )
      });
    },

    dispose
  });
}

export { createEliteClassroomExteriorLife };

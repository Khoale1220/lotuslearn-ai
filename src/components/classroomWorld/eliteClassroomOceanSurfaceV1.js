import * as THREE from "three";
import { ELITE_CLASSROOM_GEOMETRY as room } from "./eliteClassroomGeometry.js";

const ELITE_OCEAN_SURFACE_V1 = Object.freeze({
  size: 320,
  nearEdgeClearance: 1.2,
  level: 0.23,
  subdivisions: 80,
  normalSize: 128,
  normalRepeat: 40,
  driftU: 0.004,
  driftV: 0.006
});

function createOceanNormalMap(refined = false) {
  const size = ELITE_OCEAN_SURFACE_V1.normalSize;
  const pixels = new Uint8Array(size * size * 4);
  const tau = 2 * Math.PI;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = tau * x / size;
      const v = tau * y / size;
      const a = Math.cos(3 * u + 2 * v);
      const b = Math.cos(7 * u - 5 * v);
      const c = Math.cos(11 * u + 9 * v);

      // HF04.1B: restrained HD-only micro-wave detail.
      // Integer harmonics preserve seamless texture tiling.
      const d = refined ? Math.cos(17 * u + 13 * v) : 0;
      const e = refined ? Math.cos(23 * u - 19 * v) : 0;

      const baseX = -(0.15 * a + 0.08 * b + 0.04 * c);
      const baseY = -(0.11 * a - 0.09 * b + 0.035 * c);

      const n = new THREE.Vector3(
        refined ? baseX - 0.012 * d - 0.006 * e : baseX,
        refined ? baseY - 0.009 * d + 0.005 * e : baseY,
        1
      ).normalize();

      const i = 4 * (y * size + x);
      pixels[i] = Math.round(127.5 * (1 + n.x));
      pixels[i + 1] = Math.round(127.5 * (1 + n.y));
      pixels[i + 2] = Math.round(127.5 * (1 + n.z));
      pixels[i + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(
    pixels, size, size, THREE.RGBAFormat
  );

  texture.name = "elite-ocean-multifrequency-normal";
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;

  texture.repeat.set(
    ELITE_OCEAN_SURFACE_V1.normalRepeat,
    ELITE_OCEAN_SURFACE_V1.normalRepeat
  );

  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;

  return texture;
}

function createEliteClassroomOceanSurfaceV1({ scene, mode = "hd" } = {}) {
  if (!scene?.isScene) {
    throw new TypeError("A THREE.Scene is required");
  }

  if (mode !== "hd" && mode !== "retro") {
    throw new RangeError("Unsupported Elite ocean mode");
  }

  const retro = mode === "retro";
  const settings = ELITE_OCEAN_SURFACE_V1;
  const subdivisions = retro ? 40 : settings.subdivisions;
  const normalMap = createOceanNormalMap(!retro);

  const geometry = new THREE.PlaneGeometry(
    settings.size,
    settings.size,
    subdivisions,
    subdivisions
  );

  const positions = geometry.getAttribute("position");

  for (let i = 0; i < positions.count; i++) {
    const x = positions.getX(i);
    const y = positions.getY(i);

    positions.setZ(
      i,
      0.065 * Math.sin(x * 0.18 + y * 0.075) +
      0.028 * Math.sin(x * 0.42 - y * 0.21)
    );
  }

  geometry.computeVertexNormals();

  if (retro) {
    const colors = new Float32Array(positions.count * 3);

    for (let i = 0; i < positions.count; i++) {
      const x = positions.getX(i);
      const y = positions.getY(i);

      const band = 0.5 + 0.5 * Math.sin(
        x * 0.19 + y * 0.12 +
        0.7 * Math.sin(y * 0.16)
      );

      colors[i * 3] = 0.68 + 0.27 * band;
      colors[i * 3 + 1] = 0.82 + 0.18 * band;
      colors[i * 3 + 2] = 0.85 + 0.15 * band;
    }

    geometry.setAttribute(
      "color", new THREE.BufferAttribute(colors, 3)
    );
  }

  const material = new THREE.MeshPhysicalMaterial({
    color: retro ? 0x247caa : 0x267f9b,
    vertexColors: retro,
    roughness: retro ? 0.44 : 0.24,
    metalness: 0,
    clearcoat: retro ? 0 : 0.55,
    clearcoatRoughness: 0.17,
    normalMap,
    normalScale: new THREE.Vector2().setScalar(retro ? 0.27 : 0.37),
    side: THREE.FrontSide,
    transparent: false,
    depthTest: true,
    depthWrite: true,
    fog: true
  });

  const mesh = new THREE.Mesh(geometry, material);

  mesh.name = "elite-preview-exterior-ocean";
  mesh.rotation.x = -Math.PI / 2;

  mesh.position.set(
    -room.width / 2 - settings.nearEdgeClearance - settings.size / 2,
    settings.level,
    0
  );

  mesh.castShadow = false;
  mesh.receiveShadow = false;
  mesh.userData.interactionExcluded = true;

  scene.add(mesh);

  let disposed = false;

  return Object.freeze({
    mesh,
    normalMap,

    update(deltaSeconds) {
      if (disposed) return;

      if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) {
        throw new RangeError("deltaSeconds must be finite and nonnegative");
      }

      const dt = Math.min(deltaSeconds, 0.05);

      normalMap.offset.x =
        (normalMap.offset.x + dt * settings.driftU) % 1;

      normalMap.offset.y =
        (normalMap.offset.y + dt * settings.driftV) % 1;
    },

    getSnapshot() {
      return Object.freeze({
        disposed,
        size: settings.size,
        normalTextureSize: settings.normalSize,
        nearEdgeX: mesh.position.x + settings.size / 2,
        material: "MeshPhysicalMaterial"
      });
    },

    dispose() {
      if (disposed) return;

      disposed = true;
      scene.remove(mesh);
      geometry.dispose();
      material.dispose();
      normalMap.dispose();
    }
  });
}

export {
  ELITE_OCEAN_SURFACE_V1,
  createEliteClassroomOceanSurfaceV1
};
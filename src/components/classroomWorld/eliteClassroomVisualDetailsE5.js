import * as THREE from "three";
import { getEliteClassroomPalette } from "./eliteClassroomVisualPalette.js";
import {
  ELITE_CLASSROOM_GEOMETRY as room,
  getWallSegments
} from "./eliteClassroomGeometry.js";

// HD-only deterministic fabric weave. Generated once, never per frame.
function createShadeWeaveNormal() {
  const size = 64;
  const pixels = new Uint8Array(size * size * 4);
  const tau = Math.PI * 2;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const nx = 0.055 * Math.sin(tau * 8 * x / size)
        + 0.020 * Math.cos(tau * 3 * y / size);
      const ny = 0.050 * Math.cos(tau * 8 * y / size);
      const inv = 1 / Math.hypot(nx, ny, 1);
      const i = (y * size + x) * 4;

      pixels[i] = Math.round(127.5 * (1 + nx * inv));
      pixels[i + 1] = Math.round(127.5 * (1 + ny * inv));
      pixels[i + 2] = Math.round(127.5 * (1 + inv));
      pixels[i + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(
    pixels, size, size, THREE.RGBAFormat
  );
  texture.name = "elite-hd-shade-fabric-normal";
  texture.colorSpace = THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(6, 10);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.needsUpdate = true;
  return texture;
}

function createEliteClassroomVisualDetailsE5({
  scene,
  palette = getEliteClassroomPalette()
} = {}) {
  if (!scene?.isScene) {
    throw new TypeError("A THREE.Scene is required");
  }

  const root = new THREE.Group();
  root.name = "elite-classroom-realistic-details-e5";

  const geometries = new Set();

  const materials = {
    lowerWall: new THREE.MeshStandardMaterial({
      color: palette.colors.lowerWall,
      roughness: 0.96
    }),
    glass: new THREE.MeshPhysicalMaterial({
      color: 0xe0f4fa,
      transparent: true,
      opacity: 0.13,
      roughness: 0.08,
      metalness: 0,
      depthWrite: false,
      side: THREE.DoubleSide
    }),
    shade: new THREE.MeshStandardMaterial({
      color: palette.colors.shade,
      roughness: 0.97,
      side: THREE.DoubleSide
    }),
    frame: new THREE.MeshStandardMaterial({
      color: palette.colors.windowHardware,
      metalness: 0.25,
      roughness: 0.5
    }),
    lightFrame: new THREE.MeshStandardMaterial({
      color: palette.colors.lightFrame,
      roughness: 0.72
    }),
    lightLens: new THREE.MeshStandardMaterial({
      color: palette.colors.lightLens,
      emissive: palette.colors.lightEmissive,
      emissiveIntensity: 0.6,
      roughness: 0.6
    }),
    aircon: new THREE.MeshStandardMaterial({
      color: palette.colors.aircon,
      roughness: 0.74
    }),
    vent: new THREE.MeshStandardMaterial({
      color: palette.colors.vent,
      roughness: 0.85
    })  };

  const shadeWeaveNormal = palette.id === "hd"
    ? createShadeWeaveNormal()
    : null;

  if (shadeWeaveNormal) {
    materials.shade.normalMap = shadeWeaveNormal;
    materials.shade.normalScale.set(0.12, 0.12);
  }

  function box(name, size, position, material) {
    const geometry = new THREE.BoxGeometry(...size);
    geometries.add(geometry);

    const mesh = new THREE.Mesh(geometry, material);
    mesh.name = name;
    mesh.position.set(...position);
    mesh.receiveShadow = true;
    mesh.userData.interactionExcluded = true;
    root.add(mesh);

    return mesh;
  }

  function repeatedBoxes(name, material, transforms) {
    const geometry = new THREE.BoxGeometry(1, 1, 1);
    geometries.add(geometry);

    const mesh = new THREE.InstancedMesh(
      geometry,
      material,
      transforms.length
    );

    mesh.name = name;

    const dummy = new THREE.Object3D();

    transforms.forEach((t, index) => {
      dummy.position.set(t[0], t[1], t[2]);
      dummy.scale.set(t[3], t[4], t[5]);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    });

    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingSphere();
    mesh.userData.interactionExcluded = true;
    root.add(mesh);

    return mesh;
  }

  // Lower wall paint follows solid wall geometry.
  // Door and window apertures remain unobstructed.
  const lowerBands = [];

  for (const wall of ["front", "rear", "left", "right"]) {
    for (const segment of getWallSegments(wall)) {
      const bottom = segment.position.y - segment.size.y / 2;
      const top = segment.position.y + segment.size.y / 2;
      const low = Math.max(0, bottom);
      const high = Math.min(1.02, top);

      if (high - low < 0.02) continue;

      const y = (low + high) / 2;
      const h = high - low;
      const p = segment.position;
      const s = segment.size;

      if (wall === "front") {
        lowerBands.push([p.x, y, p.z + 0.092, s.x, h, 0.012]);
      }
      if (wall === "rear") {
        lowerBands.push([p.x, y, p.z - 0.092, s.x, h, 0.012]);
      }
      if (wall === "left") {
        lowerBands.push([p.x + 0.092, y, p.z, 0.012, h, s.z]);
      }
      if (wall === "right") {
        lowerBands.push([p.x - 0.092, y, p.z, 0.012, h, s.z]);
      }
    }
  }

  repeatedBoxes(
    "elite-lower-wall-paint",
    materials.lowerWall,
    lowerBands
  );

  const windows = room.openings.filter(
    opening => opening.kind === "window" &&
      opening.wall === "left"
  );

  const shades = [];
  const openness = [];  const housings = [];
  const mullions = [];
  const hdFrameDetails = [];
  const hdHousingSeams = [];

  windows.forEach((opening, index) => {
    const innerX = -room.width / 2 + 0.11;
    const midY = opening.sill + opening.height / 2;

    box(
      `elite-glass-${index}`,
      [0.016, opening.height - 0.1, opening.width - 0.1],
      [innerX, midY, opening.center],
      materials.glass
    );

    mullions.push([
      innerX + 0.035,
      midY,
      opening.center,
      0.045,
      opening.height - 0.05,
      0.043
    ]);

    const shade = box(
      `elite-shade-${index}`,
      [0.028, 1, opening.width - 0.12],
      [innerX + 0.11, opening.sill + opening.height, opening.center],
      materials.shade
    );

    shade.visible = false;
    shades.push(shade);
    openness.push(1);    housings.push([
      innerX + 0.11,
      opening.sill + opening.height + 0.065,
      opening.center,
      0.1,
      0.13,
      opening.width + 0.07
    ]);

    if (palette.id === "hd") {
      for (const side of [-1, 1]) {
        hdFrameDetails.push([
          innerX + 0.083,
          midY,
          opening.center + side * (opening.width / 2 - 0.05),
          0.012,
          opening.height - 0.12,
          0.014
        ]);

        hdHousingSeams.push([
          innerX + 0.163,
          opening.sill + opening.height + 0.065,
          opening.center + side * (opening.width / 2 + 0.018),
          0.01,
          0.095,
          0.012
        ]);
      }

      for (const edgeY of [
        opening.sill + 0.05,
        opening.sill + opening.height - 0.05
      ]) {
        hdFrameDetails.push([
          innerX + 0.083,
          edgeY,
          opening.center,
          0.012,
          0.014,
          opening.width - 0.12
        ]);
      }
    }
  });

  repeatedBoxes(
    "elite-window-mullions",
    materials.frame,
    mullions
  );  repeatedBoxes(
    "elite-roller-shade-housings",
    materials.frame,
    housings
  );

  if (palette.id === "hd") {
    const entrance = room.openings.find(
      opening => opening.kind === "door" && opening.wall === "right"
    );

    if (!entrance) {
      throw new Error("HF05B_DOOR_OPENING_MISSING");
    }

    // Static trim belongs to the wall jamb, not the animated leaf.
    const doorX = room.width / 2 - room.wallThickness / 2 - 0.02;

    for (const side of [-1, 1]) {
      hdFrameDetails.push([
        doorX,
        entrance.height / 2,
        entrance.center + side * (entrance.width / 2 + 0.028),
        0.014,
        entrance.height - 0.08,
        0.014
      ]);
    }

    hdFrameDetails.push([
      doorX,
      entrance.height + 0.025,
      entrance.center,
      0.014,
      0.014,
      entrance.width + 0.07
    ]);

    for (const [name, material, transforms] of [
      ["elite-hd-window-door-microtrim", materials.frame, hdFrameDetails],
      ["elite-hd-shade-housing-seams", materials.vent, hdHousingSeams]
    ]) {
      const detail = repeatedBoxes(name, material, transforms);
      detail.castShadow = false;
      detail.receiveShadow = false;
      detail.userData.visualOnly = true;
      detail.raycast = function noArchitecturalDetailRaycast() {};
    }
  }

  // Six decorative LED panels, sharing only two draw-call groups.
  const ledFrames = [];
  const ledLenses = [];

  for (const x of [-1.25, 1.25]) {
    for (const z of [-2.5, 0, 2.5]) {
      ledFrames.push([
        x, room.height - 0.036, z,
        0.72, 0.035, 1
      ]);

      ledLenses.push([
        x, room.height - 0.064, z,
        0.64, 0.012, 0.91
      ]);
    }
  }

  repeatedBoxes(
    "elite-ceiling-led-frames",
    materials.lightFrame,
    ledFrames
  );

  repeatedBoxes(
    "elite-ceiling-led-lenses",
    materials.lightLens,
    ledLenses
  );

  // HF05C: HD-only board and ceiling LED finishing details.
  // No changes to canonical surfaces, light output or controls.
  if (palette.id === "hd") {
    const boardZ = -room.depth / 2 + 0.148;

    const boardTrim = [
      [-1.583, 1.93, boardZ, 0.008, 1.08, 0.006],
      [1.583, 1.93, boardZ, 0.008, 1.08, 0.006],
      [0, 2.475, boardZ, 3.16, 0.008, 0.006],
      [0, 1.385, boardZ, 3.16, 0.008, 0.006]
    ];

    const ledBezel = [];

    for (const x of [-1.25, 1.25]) {
      for (const z of [-2.5, 0, 2.5]) {
        for (const side of [-1, 1]) {
          ledBezel.push([
            x + side * 0.338,
            room.height - 0.071,
            z,
            0.008, 0.004, 0.91
          ]);
          ledBezel.push([
            x,
            room.height - 0.071,
            z + side * 0.470,
            0.65, 0.004, 0.008
          ]);
        }
      }
    }

    for (const [name, material, parts] of [
      ["elite-hd-board-inset-trim", materials.frame, boardTrim],
      ["elite-hd-led-bezel-seams", materials.lightFrame, ledBezel]
    ]) {
      const detail = repeatedBoxes(name, material, parts);
      detail.castShadow = false;
      detail.receiveShadow = false;
      detail.userData.visualOnly = true;
      detail.raycast = function noFixtureDetailRaycast() {};
    }
  }

  box(
    "elite-wall-airconditioner",
    [0.27, 0.41, 1.08],
    [3.29, 2.94, -2.35],
    materials.aircon
  );

  box(
    "elite-wall-airconditioner-vent",
    [0.012, 0.06, 0.88],
    [3.149, 2.8, -2.35],
    materials.vent
  );

  box(
    "elite-blackboard-chalk-tray",
    [3.4, 0.036, 0.16],
    [0, 1.31, -room.depth / 2 + 0.22],
    materials.frame
  );

  function getOpening(index) {
    if (
      !Number.isInteger(index) ||
      index < 0 ||
      index >= shades.length
    ) {
      throw new RangeError("Window index must be 0, 1, or 2");
    }

    return windows[index];
  }

  const SHADE_TRAVEL_SECONDS = 0.75;
  const SHADE_MIN_SECONDS = 0.08;
  const SHADE_MAX_DELTA_SECONDS = 0.05;

  const shadeMotion = openness.map(value => ({
    start: value,
    target: value,
    elapsed: 0,
    duration: 0,
    active: false
  }));

  function applyShadeGeometry(index, value) {
    const opening = getOpening(index);

    if (
      !Number.isFinite(value) ||
      value < 0 ||
      value > 1
    ) {
      throw new RangeError(
        "Shade openness must be between 0 and 1"
      );
    }

    const shade = shades[index];
    const extent = (1 - value) * opening.height;

    shade.visible = extent > 0.015;
    shade.scale.y = Math.max(0.001, extent);
    shade.position.y =
      opening.sill + opening.height - extent / 2;

    openness[index] = value;

    shade.updateMatrix();
    shade.updateMatrixWorld(true);

    return value;
  }

  function setShadeOpenness(index, value) {
    if (disposed) {
      throw new Error("Shade owner is disposed");
    }

    const applied = applyShadeGeometry(index, value);
    const state = shadeMotion[index];

    state.start = applied;
    state.target = applied;
    state.elapsed = 0;
    state.duration = 0;
    state.active = false;

    return applied;
  }

  function requestShadeToggle(index, { reducedMotion = false } = {}) {
    getOpening(index);

    if (disposed) {
      throw new Error("Shade owner is disposed");
    }

    const state = shadeMotion[index];
    const target = state.target > 0.5 ? 0 : 1;

    if (reducedMotion) {
      return setShadeOpenness(index, target);
    }

    state.start = openness[index];
    state.target = target;
    state.elapsed = 0;

    const distance = Math.abs(target - state.start);

    if (distance <= 1e-9) {
      setShadeOpenness(index, target);
      return target;
    }

    state.duration = Math.max(
      SHADE_MIN_SECONDS,
      SHADE_TRAVEL_SECONDS * distance
    );

    state.active = true;

    return target;
  }

  function updateShades(deltaSeconds) {
    if (disposed) return false;

    if (!Number.isFinite(deltaSeconds) || deltaSeconds < 0) {
      throw new RangeError(
        "Shade delta must be finite and nonnegative"
      );
    }

    const dt = Math.min(
      deltaSeconds,
      SHADE_MAX_DELTA_SECONDS
    );

    if (dt === 0) return false;

    let changed = false;

    for (let i = 0; i < shadeMotion.length; i++) {
      const state = shadeMotion[i];

      if (!state.active) continue;

      state.elapsed = Math.min(
        state.duration,
        state.elapsed + dt
      );

      const complete =
        state.duration - state.elapsed <= 1e-9;

      const t = complete
        ? 1
        : state.elapsed / state.duration;

      const eased = t * t * (3 - 2 * t);

      const next = complete
        ? state.target
        : state.start + (state.target - state.start) * eased;

      if (next !== openness[i]) {
        applyShadeGeometry(i, next);
        changed = true;
      }

      if (complete) {
        state.active = false;
        state.start = state.target;
        state.elapsed = state.duration;
      }
    }

    return changed;
  }

  function getShadePhaseCode() {
    let code = 0;
    let place = 1;

    for (let i = 0; i < shadeMotion.length; i++) {
      const state = shadeMotion[i];

      const phase = state.active
        ? state.target > state.start ? 1 : 3
        : openness[i] === 1 ? 0
          : openness[i] === 0 ? 2 : 4;

      code += phase * place;
      place *= 5;
    }

    return code;
  }

  function getShadeAnimationSnapshot() {
    return Object.freeze(
      shadeMotion.map((state, index) =>
        Object.freeze({
          index,
          current: openness[index],
          target: state.target,
          active: state.active,
          phase: state.active
            ? state.target > state.start
              ? "opening"
              : "closing"
            : openness[index] === 1
              ? "open"
              : openness[index] === 0
                ? "closed"
                : "partial"
        })
      )
    );
  }

  function toggleShade(index) {
    getOpening(index);
    return setShadeOpenness(
      index,
      openness[index] > 0.5 ? 0 : 1
    );
  }

  // Synchronize initial shade geometry.
  // All shades start fully open and use the same
  // geometry authority as subsequent animation.
  for (let i = 0; i < shades.length; i++) {
    applyShadeGeometry(i, openness[i]);
  }

  scene.add(root);

  let disposed = false;

  return {
    root,
    setShadeOpenness,
    toggleShade,
    requestShadeToggle,
    updateShades,
    getShadeAnimationSnapshot,
    getShadePhaseCode,

    getSnapshot() {
      return Object.freeze({
        disposed,
        glassCount: windows.length,
        shadeCount: shades.length,
        wallBandSegments: lowerBands.length,
        ceilingLights: ledLenses.length,
        shadesOpen: Object.freeze([...openness])
      });
    },

    dispose() {
      if (disposed) return;
      disposed = true;

      for (const state of shadeMotion) {
        state.active = false;
      }

      scene.remove(root);

      for (const geometry of geometries) {
        geometry.dispose();
      }      shadeWeaveNormal?.dispose();

      for (const material of Object.values(materials)) {
        material.dispose();
      }
    }
  };
}

export { createEliteClassroomVisualDetailsE5 };
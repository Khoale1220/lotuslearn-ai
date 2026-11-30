import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

const CLOCK_RADIUS = 0.24;
const CLOCK_DEPTH = 0.08;
const CLOCK_CLEARANCE = 0.004;
const CLOCK_NAME = "elite-classroom-wall-clock";
const TAU = Math.PI * 2;

const COLORS = Object.freeze({
  rim: 0x36434a,
  face: 0xf1e8ce,
  ink: 0x29333a,
  second: 0xa54e40
});

function clockAngles(nowMs) {
  if (!Number.isFinite(nowMs)) {
    throw new TypeError("Clock timestamp must be finite");
  }

  const date = new Date(nowMs);

  if (!Number.isFinite(date.getTime())) {
    throw new RangeError("Invalid clock timestamp");
  }

  const h = date.getHours() % 12;
  const m = date.getMinutes();
  const s = date.getSeconds();

  return Object.freeze({
    hour: -TAU * (h + m / 60 + s / 3600) / 12,
    minute: -TAU * (m + s / 60) / 60,
    second: -TAU * s / 60
  });
}

function requireBox(scene, name) {
  const object = scene.getObjectByName(name);

  if (!object?.isMesh) {
    throw new Error(`Clock anchor missing: ${name}`);
  }

  const box = new THREE.Box3().setFromObject(object);

  if (box.isEmpty()) {
    throw new Error(`Clock anchor empty: ${name}`);
  }

  return box;
}

function resolveWallClockPlacement({
  scene,
  interiorRoots = []
}) {
  scene.updateMatrixWorld(true);

  const board = requireBox(scene, "elite-blackboard");
  const ceiling = requireBox(scene, "elite-ceiling");

  const x = (board.min.x + board.max.x) / 2;
  const y = (board.max.y + ceiling.min.y) / 2;

  const radius = CLOCK_RADIUS;

  if (
    y - radius < board.max.y + 0.05 ||
    y + radius > ceiling.min.y - 0.05
  ) {
    throw new RangeError("Insufficient wall clock vertical clearance");
  }

  const obstacles = [];

  for (const root of interiorRoots) {
    if (!root?.isObject3D) {
      throw new TypeError("Invalid interior root");
    }

    root.traverseVisible(object => {
      if (object.isMesh) {
        obstacles.push(
          new THREE.Box3().setFromObject(object)
        );
      }
    });
  }

  for (const side of ["front", "rear"]) {
    const wall = requireBox(
      scene,
      `elite-wall-${side}-0`
    );

    if (
      x - radius < wall.min.x ||
      x + radius > wall.max.x ||
      y - radius < wall.min.y ||
      y + radius > wall.max.y
    ) {
      continue;
    }

    const normal = side === "front" ? 1 : -1;

    const wallFace = normal === 1
      ? wall.max.z
      : wall.min.z;

    const z = wallFace + normal * CLOCK_CLEARANCE;
    const far = z + normal * CLOCK_DEPTH;

    const volume = new THREE.Box3(
      new THREE.Vector3(
        x - radius,
        y - radius,
        Math.min(z, far)
      ),
      new THREE.Vector3(
        x + radius,
        y + radius,
        Math.max(z, far)
      )
    );

    const occupied = obstacles.some(box =>
      volume.intersectsBox(box)
    );

    if (occupied) continue;

    return Object.freeze({
      wall: side,
      x,
      y,
      z,
      rotationY: normal === 1 ? 0 : Math.PI
    });
  }

  throw new Error("No safe wall clock placement");
}

function createEliteClassroomWallClock({
  scene,
  interiorRoots = [],
  now = Date.now,
  mode = "retro"
} = {}) {
  if (!scene?.isScene) {
    throw new TypeError("THREE.Scene required");
  }

  if (typeof now !== "function") {
    throw new TypeError("Clock time provider required");
  }

  if (mode !== "hd" && mode !== "retro") {
    throw new RangeError("Unsupported clock presentation mode");
  }

  if (scene.getObjectByName(CLOCK_NAME)) {
    throw new Error("Duplicate classroom wall clock");
  }

  const initialTime = now();

  clockAngles(initialTime);

  const placement = resolveWallClockPlacement({
    scene,
    interiorRoots
  });

  const root = new THREE.Group();

  root.name = CLOCK_NAME;

  root.position.set(
    placement.x,
    placement.y,
    placement.z
  );

  root.rotation.y = placement.rotationY;

  root.userData.interactionExcluded = true;

  const geometries = new Set();

  const material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 0.85,
    metalness: 0
  });

  let hourHand;
  let minuteHand;
  let secondHand;

  let lastSecond = null;
  let angles = null;
  let disposed = false;

  function colored(geometry, hex) {
    geometries.add(geometry);

    const color = new THREE.Color(hex);

    const count = geometry
      .getAttribute("position").count;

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

    return geometry;
  }

  function disc(radius, depth, z, color) {
    const geometry = new THREE.CylinderGeometry(
      radius,
      radius,
      depth,
      24
    );

    geometry.rotateX(Math.PI / 2);
    geometry.translate(0, 0, z);

    return colored(geometry, color);
  }

  function addMesh(name, geometry) {
    geometry.computeBoundingBox();
    geometry.computeBoundingSphere();

    const mesh = new THREE.Mesh(geometry, material);

    mesh.name = name;
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    mesh.userData.interactionExcluded = true;

    root.add(mesh);

    return mesh;
  }

  function hand(name, width, length, z, color) {
    const tail = 0.016;

    const geometry = new THREE.BoxGeometry(
      width,
      length + tail,
      0.003
    );

    geometry.translate(
      0,
      (length - tail) / 2,
      z
    );

    return addMesh(
      name,
      colored(geometry, color)
    );
  }

  function update(nowMs = now()) {
    if (disposed) return false;

    if (!Number.isFinite(nowMs)) {
      throw new TypeError("Clock timestamp must be finite");
    }

    const second = Math.floor(nowMs / 1000);

    if (second === lastSecond) {
      return false;
    }

    const next = clockAngles(nowMs);

    hourHand.rotation.z = next.hour;
    minuteHand.rotation.z = next.minute;
    secondHand.rotation.z = next.second;

    angles = next;
    lastSecond = second;

    return true;
  }

  function getSnapshot() {
    return Object.freeze({
      disposed,
      placement,
      angles,
      epochSecond: lastSecond,
      meshCount: root.children.length,
      radius: CLOCK_RADIUS
    });
  }

  function dispose() {
    if (disposed) return;

    disposed = true;

    root.removeFromParent();

    for (const geometry of geometries) {
      geometry.dispose();
    }

    geometries.clear();
    material.dispose();
  }

  try {
    const staticParts = [
      disc(CLOCK_RADIUS, 0.04, 0.02, COLORS.rim),
      disc(0.216, 0.008, 0.043, COLORS.face),
      disc(0.014, 0.006, 0.074, COLORS.ink)
    ];

    for (let i = 0; i < 12; i++) {
      const major = i % 3 === 0;

      const mark = new THREE.BoxGeometry(
        major ? 0.012 : 0.006,
        major ? 0.028 : 0.016,
        0.003
      );

      mark.translate(
        0,
        major ? 0.184 : 0.192,
        0.050
      );

      mark.rotateZ(-i * TAU / 12);

      staticParts.push(colored(mark, COLORS.ink));
    }

    // HF05C: finer dial detail only in HD.
    // Keep the same static merged mesh and all three hands.
    if (mode === "hd") {
      for (let i = 0; i < 60; i++) {
        if (i % 5 === 0) continue;

        const tick = new THREE.BoxGeometry(
          0.0022, 0.0075, 0.0018
        );
        tick.translate(0, 0.195, 0.0505);
        tick.rotateZ(-i * TAU / 60);
        staticParts.push(colored(tick, COLORS.ink));
      }

      const dialRing = new THREE.TorusGeometry(
        0.209, 0.0015, 4, 48
      );
      dialRing.translate(0, 0, 0.049);
      staticParts.push(colored(dialRing, COLORS.rim));
    }

    const merged = mergeGeometries(
      staticParts,
      false
    );

    if (!merged) {
      throw new Error("Clock static geometry merge failed");
    }

    geometries.add(merged);

    for (const geometry of staticParts) {
      geometry.dispose();
      geometries.delete(geometry);
    }

    addMesh("elite-clock-static", merged);

    hourHand = hand(
      "elite-clock-hour",
      0.014,
      0.105,
      0.056,
      COLORS.ink
    );

    minuteHand = hand(
      "elite-clock-minute",
      0.009,
      0.163,
      0.062,
      COLORS.ink
    );

    secondHand = hand(
      "elite-clock-second",
      0.0045,
      0.178,
      0.068,
      COLORS.second
    );

    update(initialTime);

    scene.add(root);
  } catch (error) {
    dispose();
    throw error;
  }

  return Object.freeze({
    root,
    update,
    getSnapshot,
    dispose
  });
}

export {
  clockAngles,
  resolveWallClockPlacement,
  createEliteClassroomWallClock
};

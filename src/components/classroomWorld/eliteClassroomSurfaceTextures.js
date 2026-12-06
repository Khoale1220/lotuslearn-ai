import * as THREE from "three";

import {
  ELITE_CLASSROOM_GEOMETRY as room
} from "./eliteClassroomGeometry.js";

function noise(x, y, seed) {
  let value =
    Math.imul(x + 1, 0x1f123bb5) ^
    Math.imul(y + 1, 0x5f356495) ^
    seed;

  value = Math.imul(
    value ^ (value >>> 16),
    0x45d9f3b
  );

  return (value ^ (value >>> 16)) >>> 0;
}

function floorShade(x, y) {
  // One repeat represents one approximately 0.6 m tile.
  if (x === 0 || y === 0) return 190;

  if (x === 1 || y === 1) return 255;

  const broad =
    noise(Math.floor(x / 8), Math.floor(y / 8), 17) % 9;

  const grain = noise(x, y, 71) % 7;

  return 239 + broad + grain;
}

function woodShade(x, y) {
  // Long horizontal grain, with short low-contrast details.
  const band = noise(0, y, 113) % 31;

  const detail =
    noise(Math.floor(x / 8), y, 211) % 12;

  return 210 + band + detail;
}

const CHALK_GLYPHS = Object.freeze({
  R: ["11110","10001","10001","11110","10100","10010","10001"],
  E: ["11111","10000","10000","11110","10000","10000","11111"],
  A: ["01110","10001","10001","11111","10001","10001","10001"],
  D: ["11110","10001","10001","10001","10001","10001","11110"],
  T: ["11111","00100","00100","00100","00100","00100","00100"],
  H: ["10001","10001","10001","11111","10001","10001","10001"],
  I: ["11111","00100","00100","00100","00100","00100","11111"],
  N: ["10001","11001","10101","10011","10001","10001","10001"],
  K: ["10001","10010","10100","11000","10100","10010","10001"]
});

function wordPixel(word, x, y, left, top) {
  const dx = x - left;
  const dy = y - top;

  if (dx < 0 || dy < 0 || dy >= 7) return false;

  const letter = word[Math.floor(dx / 6)];

  return Boolean(letter && dx % 6 < 5 &&
    CHALK_GLYPHS[letter][dy][dx % 6] === "1");
}

function boardShade(x, y) {
  const top = 31 - y;

  const writing = wordPixel("READ", x, top, 5, 5) ||
    wordPixel("THINK", x, top, 5, 16);

  const diagram = x >= 40 && x <= 57 &&
    top >= 8 && top <= 22 &&
    (x === 40 || x === 57 || top === 8 || top === 22 ||
      (top === 14 && x >= 44 && x <= 53));

  if (writing || diagram) {
    return 238 + noise(x,y,401) % 13;
  }

  return 78 +
    noise(Math.floor(x/8),Math.floor(y/4),307) % 17 +
    noise(x,y,401) % 8;
}

const PAPER_RECTS = [
  [3,3,14,14],
  [17,5,28,18],
  [7,20,24,28]
];

function noticeShade(x, y) {
  const top = 31 - y;

  for (const [l,t,r,b] of PAPER_RECTS) {
    if (x >= l && x <= r && top >= t && top <= b) {
      const line = x > l + 1 && x < r - 1 &&
        top > t + 2 && top < b - 1 &&
        (top-t) % 3 === 0;

      return line ? 167 : 240 + noise(x,y,523) % 9;
    }
  }

  return 132 + noise(x,y,607) % 20;
}

function makeTexture({
  name,
  width,
  height,
  sample,
  repeatX = 1,
  repeatY = 1
}) {
  const data = new Uint8Array(width * height * 4);

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const index = (y * width + x) * 4;
      const shade = sample(x, y);

      data[index] = shade;
      data[index + 1] = shade;
      data[index + 2] = shade;
      data[index + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(
    data,
    width,
    height,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  );

  texture.name = name;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = 1;

  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);

  texture.needsUpdate = true;

  return texture;
}

function makeMicroNormalTexture({
  name, seed, repeatX = 1, repeatY = 1
}) {
  // CW-HF03A: deterministic tangent-space micro normals.
  // No base-color, geometry, light or animation changes.
  const width = 64;
  const height = 64;
  const data = new Uint8Array(width * height * 4);

  const sample = (x, y) =>
    (noise(
      (x + width) % width,
      (y + height) % height,
      seed
    ) % 17) - 8;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const sx = (
        sample(x - 1, y) - sample(x + 1, y)
      ) * 0.012;

      const sy = (
        sample(x, y - 1) - sample(x, y + 1)
      ) * 0.012;

      const inv = 1 / Math.hypot(sx, sy, 1);
      const offset = (y * width + x) * 4;

      data[offset] =
        Math.round((sx * inv * 0.5 + 0.5) * 255);
      data[offset + 1] =
        Math.round((sy * inv * 0.5 + 0.5) * 255);
      data[offset + 2] =
        Math.round((inv * 0.5 + 0.5) * 255);
      data[offset + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(
    data,
    width,
    height,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  );

  texture.name = name;
  texture.colorSpace = THREE.NoColorSpace;
  texture.magFilter = THREE.NearestFilter;
  texture.minFilter = THREE.NearestMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.needsUpdate = true;

  return texture;
}

function createEliteSurfaceTextures(mode = "hd") {
  if (mode !== "hd" && mode !== "retro") {
    throw new RangeError("Unsupported Elite surface texture mode");
  }

  const owned = [];
  let disposed = false;

  function create(spec) {
    const texture = makeTexture(spec);
    owned.push(texture);
    return texture;
  }

  let floor = null;
  let deskTop = null;
  let board = null;
  let noticeboard = null;
  let wallNormal = null;
  let floorNormal = null;
  let deskTopNormal = null;

  try {
    wallNormal = makeMicroNormalTexture({
      name: "elite-wall-micro-normal",
      seed: 719, repeatX: 2, repeatY: 2
    });
    owned.push(wallNormal);

    floorNormal = makeMicroNormalTexture({
      name: "elite-floor-micro-normal",
      seed: 811,
      repeatX: room.width / 0.6,
      repeatY: room.depth / 0.6
    });
    owned.push(floorNormal);

    deskTopNormal = makeMicroNormalTexture({
      name: "elite-desk-micro-normal",
      seed: 907
    });
    owned.push(deskTopNormal);
    if (mode === "retro") {
      floor = create({
        name: "elite-retro-floor-tile",
        width: 64,
        height: 64,
        sample: floorShade,
        repeatX: room.width / 0.6,
        repeatY: room.depth / 0.6
      });

      deskTop = create({
        name: "elite-retro-desk-wood",
        width: 64,
        height: 32,
        sample: woodShade
      });

      board = create({
        name: "elite-retro-chalkboard",
        width: 64,
        height: 32,
        sample: boardShade
      });

      noticeboard = create({
        name: "elite-retro-noticeboard-paper",
        width: 32,
        height: 32,
        sample: noticeShade
      });
    }
  } catch (error) {
    for (const texture of owned) texture.dispose();
    throw error;
  }

  return Object.freeze({
    floor,
    deskTop,
    board,
    noticeboard,
    wallNormal,
    floorNormal,
    deskTopNormal,
    dispose() {
      if (disposed) return;

      disposed = true;

      for (const texture of owned) {
        texture.dispose();
      }
    }
  });
}

export {
  createEliteSurfaceTextures
};

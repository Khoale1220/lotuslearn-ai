import * as THREE from "three";
import {
  ELITE_CLASSROOM_GEOMETRY as room,
  getWallSegments
} from "./eliteClassroomGeometry.js";
import { ELITE_TEACHER_DESK } from "./eliteClassroomFurnitureV1.js";
import { createEliteAdaptiveResolutionController } from "./eliteClassroomRenderBudgetE4.js";

function hash2d(x, y, seed) {
  let v =
    Math.imul(x + 17, 0x1f123bb5) ^
    Math.imul(y + 31, 0x5f356495) ^
    seed;
  v = Math.imul(v ^ (v >>> 16), 0x45d9f3b);
  return ((v ^ (v >>> 16)) >>> 0) / 4294967295;
}

function smoothNoise(x, y, seed) {
  const xi = Math.floor(x);
  const yi = Math.floor(y);
  const xf = x - xi;
  const yf = y - yi;
  const u = xf * xf * (3 - 2 * xf);
  const v = yf * yf * (3 - 2 * yf);

  const a = hash2d(xi, yi, seed);
  const b = hash2d(xi + 1, yi, seed);
  const c = hash2d(xi, yi + 1, seed);
  const d = hash2d(xi + 1, yi + 1, seed);

  return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
}

function fbm(x, y, seed) {
  return (
    0.55 * smoothNoise(x, y, seed) +
    0.30 * smoothNoise(x * 2.03, y * 2.03, seed + 19) +
    0.15 * smoothNoise(x * 4.11, y * 4.11, seed + 53)
  );
}

function clampByte(n) {
  return Math.max(0, Math.min(255, Math.round(n)));
}

function buildNormalFromHeight(heightField, width, height, strength) {
  const bytes = new Uint8Array(width * height * 4);
  const at = (x, y) =>
    heightField[((y + height) % height) * width + ((x + width) % width)];

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const dx = (at(x - 1, y) - at(x + 1, y)) * strength;
      const dy = (at(x, y - 1) - at(x, y + 1)) * strength;
      const inv = 1 / Math.hypot(dx, dy, 1);
      const idx = (y * width + x) * 4;
      bytes[idx] = clampByte((dx * inv * 0.5 + 0.5) * 255);
      bytes[idx + 1] = clampByte((dy * inv * 0.5 + 0.5) * 255);
      bytes[idx + 2] = clampByte((inv * 0.5 + 0.5) * 255);
      bytes[idx + 3] = 255;
    }
  }
  return bytes;
}

function makeDataTexture({
  name,
  data,
  width,
  height,
  srgb = true,
  repeatX = 1,
  repeatY = 1,
  anisotropy = 4,
  ownedTextures
}) {
  const texture = new THREE.DataTexture(
    data,
    width,
    height,
    THREE.RGBAFormat,
    THREE.UnsignedByteType
  );
  ownedTextures.push(texture);
  texture.name = name;
  texture.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  texture.wrapS = THREE.RepeatWrapping;
  texture.wrapT = THREE.RepeatWrapping;
  texture.repeat.set(repeatX, repeatY);
  texture.magFilter = THREE.LinearFilter;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;
  texture.anisotropy = anisotropy;
  texture.needsUpdate = true;
  return texture;
}

function createWoodPlankFloorTextures(ownedTextures) {
  const w = 256;
  const h = 256;
  const albedo = new Uint8Array(w * h * 4);
  const rough = new Uint8Array(w * h * 4);
  const heightField = new Float32Array(w * h);

  const plankRows = 8;
  const plankH = h / plankRows;

  for (let y = 0; y < h; y++) {
    const row = Math.floor(y / plankH);
    const localY = y % plankH;
    const jointX = (row * 97 + 41) % w;
    const isRowSeam = localY === 0 || localY === plankH - 1;

    for (let x = 0; x < w; x++) {
      const plankCol = Math.floor(((x - jointX + w) % w) / 128);
      const localX = (x - jointX + w) % 128;
      const isColSeam = localX === 0;
      const seam = isRowSeam || isColSeam;

      const plankSeed = row * 31 + plankCol * 17;
      const plankTint = (hash2d(row, plankCol, 409) - 0.5) * 16;
      const grain =
        Math.sin(y * 0.85 + fbm(x * 0.04, y * 0.25, 101 + plankSeed) * 6.5) *
          0.5 +
        0.5;
      const micro = fbm(x * 0.16, y * 0.05, 211 + plankSeed);

      const idx = (y * w + x) * 4;
      const cell = y * w + x;

      if (seam) {
        albedo[idx] = 132;
        albedo[idx + 1] = 108;
        albedo[idx + 2] = 80;
        albedo[idx + 3] = 255;

        rough[idx] = 228;
        rough[idx + 1] = 228;
        rough[idx + 2] = 228;
        rough[idx + 3] = 255;

        heightField[cell] = 0.08;
      } else {
        const bevel =
          localY === 1 || localY === plankH - 2 || localX === 1 ? -10 : 0;
        const shade = plankTint + (grain - 0.5) * 14 + (micro - 0.5) * 10 + bevel;

        albedo[idx] = clampByte(216 + shade);
        albedo[idx + 1] = clampByte(188 + shade * 0.88);
        albedo[idx + 2] = clampByte(148 + shade * 0.74);
        albedo[idx + 3] = 255;

        const rVal = clampByte(104 + (1 - grain) * 26 + (micro - 0.5) * 18);
        rough[idx] = rVal;
        rough[idx + 1] = rVal;
        rough[idx + 2] = rVal;
        rough[idx + 3] = 255;

        heightField[cell] = 0.78 + grain * 0.12 + bevel * 0.015;
      }
    }
  }

  const repeatX = room.width / 1.35;
  const repeatY = room.depth / 1.35;

  const map = makeDataTexture({
    ownedTextures,
    name: "elite-hdv2-floor-map",
    data: albedo,
    width: w,
    height: h,
    srgb: true,
    repeatX,
    repeatY
  });
  const roughnessMap = makeDataTexture({
    ownedTextures,
    name: "elite-hdv2-floor-roughness",
    data: rough,
    width: w,
    height: h,
    srgb: false,
    repeatX,
    repeatY
  });
  const normalMap = makeDataTexture({
    ownedTextures,
    name: "elite-hdv2-floor-normal",
    data: buildNormalFromHeight(heightField, w, h, 0.9),
    width: w,
    height: h,
    srgb: false,
    repeatX,
    repeatY
  });

  return { map, roughnessMap, normalMap };
}

function createDeskMapleTextures(ownedTextures) {
  const w = 256;
  const h = 256;
  const albedo = new Uint8Array(w * h * 4);
  const rough = new Uint8Array(w * h * 4);
  const heightField = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const warp = fbm(x * 0.025, y * 0.08, 331) * 5.0;
      const ring = Math.sin((y * 0.19 + warp) * Math.PI) * 0.5 + 0.5;
      const fiber = fbm(x * 0.05, y * 0.35, 509);
      const edge =
        x < 4 || x >= w - 4 || y < 4 || y >= h - 4 ? -12 : 0;

      const delta = (ring - 0.5) * 14 + (fiber - 0.5) * 10 + edge;
      const idx = (y * w + x) * 4;

      albedo[idx] = clampByte(228 + delta);
      albedo[idx + 1] = clampByte(206 + delta * 0.88);
      albedo[idx + 2] = clampByte(174 + delta * 0.72);
      albedo[idx + 3] = 255;

      const rVal = clampByte(112 + (1 - ring) * 24 + (fiber - 0.5) * 14);
      rough[idx] = rVal;
      rough[idx + 1] = rVal;
      rough[idx + 2] = rVal;
      rough[idx + 3] = 255;

      heightField[y * w + x] = 0.75 + ring * 0.14 + fiber * 0.08;
    }
  }

  const map = makeDataTexture({
    ownedTextures,
    name: "elite-hdv2-desk-map",
    data: albedo,
    width: w,
    height: h,
    srgb: true
  });
  const roughnessMap = makeDataTexture({
    ownedTextures,
    name: "elite-hdv2-desk-roughness",
    data: rough,
    width: w,
    height: h,
    srgb: false
  });
  const normalMap = makeDataTexture({
    ownedTextures,
    name: "elite-hdv2-desk-normal",
    data: buildNormalFromHeight(heightField, w, h, 0.55),
    width: w,
    height: h,
    srgb: false
  });

  return { map, roughnessMap, normalMap };
}

function createWallPlasterTextures(ownedTextures) {
  const w = 128;
  const h = 128;
  const rough = new Uint8Array(w * h * 4);
  const heightField = new Float32Array(w * h);

  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const n = fbm(x * 0.18, y * 0.18, 701);
      const fine = hash2d(x, y, 743);
      const idx = (y * w + x) * 4;
      const rVal = clampByte(218 + (n - 0.5) * 24 + (fine - 0.5) * 10);
      rough[idx] = rVal;
      rough[idx + 1] = rVal;
      rough[idx + 2] = rVal;
      rough[idx + 3] = 255;
      heightField[y * w + x] = n * 0.7 + fine * 0.3;
    }
  }

  const roughnessMap = makeDataTexture({
    ownedTextures,
    name: "elite-hdv2-wall-roughness",
    data: rough,
    width: w,
    height: h,
    srgb: false,
    repeatX: 4,
    repeatY: 3
  });
  const normalMap = makeDataTexture({
    ownedTextures,
    name: "elite-hdv2-wall-normal",
    data: buildNormalFromHeight(heightField, w, h, 0.45),
    width: w,
    height: h,
    srgb: false,
    repeatX: 4,
    repeatY: 3
  });

  return { roughnessMap, normalMap };
}
const FONT_5X7 = Object.freeze({
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01111", "10000", "10000", "10000", "10000", "10000", "01111"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01111", "10000", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["11111", "00100", "00100", "00100", "00100", "00100", "11111"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11110", "00001", "00001", "01110", "00001", "00001", "11110"],
  "4": ["10010", "10010", "10010", "11111", "00010", "00010", "00010"],
  "+": ["00000", "00100", "00100", "11111", "00100", "00100", "00000"],
  "=": ["00000", "00000", "11111", "00000", "11111", "00000", "00000"],
  "(": ["00100", "01000", "01000", "01000", "01000", "01000", "00100"],
  ")": ["00100", "00010", "00010", "00010", "00010", "00010", "00100"],
  ":": ["00000", "00100", "00100", "00000", "00100", "00100", "00000"]
});

function createBlackboardTextures(ownedTextures) {
  const w = 512;
  const h = 256;
  const chalkMask = new Float32Array(w * h);

  function stampDot(cx, cy, radius, strength) {
    const minX = Math.max(0, Math.floor(cx - radius));
    const maxX = Math.min(w - 1, Math.ceil(cx + radius));
    const minY = Math.max(0, Math.floor(cy - radius));
    const maxY = Math.min(h - 1, Math.ceil(cy + radius));
    for (let y = minY; y <= maxY; y++) {
      for (let x = minX; x <= maxX; x++) {
        const d = Math.hypot(x - cx, y - cy);
        if (d <= radius) {
          const alpha = (1 - d / radius) * strength;
          const idx = y * w + x;
          if (alpha > chalkMask[idx]) chalkMask[idx] = alpha;
        }
      }
    }
  }

  function drawLine(x0, y0, x1, y1, radius = 1.6, strength = 0.92) {
    const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) * 1.5));
    for (let i = 0; i <= steps; i++) {
      const t = i / steps;
      stampDot(x0 + (x1 - x0) * t, y0 + (y1 - y0) * t, radius, strength);
    }
  }

  function drawText(text, startX, startY, scale = 3) {
    let cursor = startX;
    for (const ch of text) {
      if (ch === " ") {
        cursor += 4 * scale;
        continue;
      }
      const glyph = FONT_5X7[ch];
      if (glyph) {
        for (let gy = 0; gy < 7; gy++) {
          for (let gx = 0; gx < 5; gx++) {
            if (glyph[gy][gx] === "1") {
              stampDot(
                cursor + gx * scale,
                startY + gy * scale,
                scale * 0.72,
                0.9
              );
            }
          }
        }
      }
      cursor += 6 * scale;
    }
  }

  drawText("LINEAR FUNCTIONS", 28, 24, 3);
  drawLine(28, 52, 260, 52, 1.5, 0.75);
  drawText("F(X) = MX + B", 34, 72, 3);
  drawText("Y = 2X + 3", 34, 114, 3);
  drawText("SLOPE M = 2", 34, 156, 3);

  const gx = 382;
  const gy = 136;
  drawLine(298, gy, 476, gy, 1.7, 0.85);
  drawLine(gx, 42, gx, 224, 1.7, 0.85);
  drawLine(312, 206, 458, 60, 2.1, 0.96);
  drawLine(342, 176, 412, 176, 1.3, 0.6);
  drawLine(412, 176, 412, 106, 1.3, 0.6);

  const albedo = new Uint8Array(w * h * 4);
  const rough = new Uint8Array(w * h * 4);

  for (let y = 0; y < h; y++) {
    const top = h - 1 - y;
    for (let x = 0; x < w; x++) {
      const smudge = fbm(x * 0.02, top * 0.04, 823);
      const grain = hash2d(x, top, 881);
      const dust = Math.max(0, smudge - 0.45) * 0.28;
      const chalk = Math.min(1, chalkMask[top * w + x] * (0.85 + 0.15 * grain) + dust);

      const baseR = 34 + (smudge - 0.5) * 14;
      const baseG = 72 + (smudge - 0.5) * 18;
      const baseB = 55 + (smudge - 0.5) * 14;

      const idx = (y * w + x) * 4;
      albedo[idx] = clampByte(baseR * (1 - chalk) + 236 * chalk);
      albedo[idx + 1] = clampByte(baseG * (1 - chalk) + 238 * chalk);
      albedo[idx + 2] = clampByte(baseB * (1 - chalk) + 228 * chalk);
      albedo[idx + 3] = 255;

      const rVal = clampByte(192 + chalk * 56);
      rough[idx] = rVal;
      rough[idx + 1] = rVal;
      rough[idx + 2] = rVal;
      rough[idx + 3] = 255;
    }
  }

  const map = makeDataTexture({
    ownedTextures,
    name: "elite-hdv2-blackboard-map",
    data: albedo,
    width: w,
    height: h,
    srgb: true
  });
  const roughnessMap = makeDataTexture({
    ownedTextures,
    name: "elite-hdv2-blackboard-roughness",
    data: rough,
    width: w,
    height: h,
    srgb: false
  });

  return { map, roughnessMap };
}

function createNoticeboardTexture(ownedTextures) {
  const w = 256;
  const h = 256;
  const albedo = new Uint8Array(w * h * 4);

  const papers = [
    { l: 18, t: 18, r: 114, b: 128, header: [54, 114, 134], pin: [204, 68, 56] },
    { l: 134, t: 24, r: 236, b: 136, header: [204, 132, 54], pin: [46, 138, 108] },
    { l: 26, t: 146, r: 126, b: 238, header: [76, 128, 96], pin: [54, 102, 182] },
    { l: 142, t: 152, r: 234, b: 236, header: [176, 78, 72], pin: [224, 178, 52] }
  ];

  for (let y = 0; y < h; y++) {
    const top = h - 1 - y;
    for (let x = 0; x < w; x++) {
      const cork = fbm(x * 0.25, top * 0.25, 919);
      const grain = hash2d(x, top, 953);
      let r = 186 + (cork - 0.5) * 28 + (grain - 0.5) * 12;
      let g = 144 + (cork - 0.5) * 22 + (grain - 0.5) * 10;
      let b = 94 + (cork - 0.5) * 16 + (grain - 0.5) * 8;

      for (const p of papers) {
        if (x >= p.l + 3 && x <= p.r + 3 && top >= p.t + 3 && top <= p.b + 3) {
          r *= 0.72;
          g *= 0.72;
          b *= 0.72;
        }
      }

      for (const p of papers) {
        if (x >= p.l && x <= p.r && top >= p.t && top <= p.b) {
          const paperNoise = (grain - 0.5) * 6;
          r = 244 + paperNoise;
          g = 241 + paperNoise;
          b = 232 + paperNoise;

          if (top <= p.t + 16) {
            r = p.header[0];
            g = p.header[1];
            b = p.header[2];
          } else if (
            x > p.l + 10 &&
            x < p.r - 12 &&
            top > p.t + 24 &&
            top < p.b - 10 &&
            (top - p.t) % 10 < 3
          ) {
            r = 148;
            g = 154;
            b = 160;
          }

          const pinX = (p.l + p.r) * 0.5;
          const pinY = p.t + 8;
          if (Math.hypot(x - pinX, top - pinY) < 4.5) {
            r = p.pin[0];
            g = p.pin[1];
            b = p.pin[2];
          }
        }
      }

      const idx = (y * w + x) * 4;
      albedo[idx] = clampByte(r);
      albedo[idx + 1] = clampByte(g);
      albedo[idx + 2] = clampByte(b);
      albedo[idx + 3] = 255;
    }
  }

  const map = makeDataTexture({
    ownedTextures,
    name: "elite-hdv2-noticeboard-map",
    data: albedo,
    width: w,
    height: h,
    srgb: true
  });
  return map;
}
function meshBounds(mesh, instanceIndex = null) {
  mesh.updateWorldMatrix(true, false);
  if (!mesh.geometry.boundingBox) {
    mesh.geometry.computeBoundingBox();
  }
  const bounds = mesh.geometry.boundingBox.clone();
  const matrix = mesh.matrixWorld.clone();

  if (instanceIndex !== null) {
    const instanceMatrix = new THREE.Matrix4();
    mesh.getMatrixAt(instanceIndex, instanceMatrix);
    matrix.multiply(instanceMatrix);
  }
  return bounds.applyMatrix4(matrix);
}

function createEliteClassroomHdVisualV2({
  renderer,
  scene,
  light,
  preview,
  details,
  onAdaptiveResize = null
} = {}) {
  if (!scene?.isScene) {
    throw new TypeError("THREE.Scene required");
  }

  const ownedTextures = [];
  const ownedGeometries = [];
  const ownedMaterials = [];
  const savedMaterials = new Map();
  const savedState = {};

  function trackMaterial(material, updates) {
    if (!material || savedMaterials.has(material)) return;
    savedMaterials.set(material, {
      color: material.color ? material.color.getHex() : null,
      emissive: material.emissive ? material.emissive.getHex() : null,
      emissiveIntensity: material.emissiveIntensity,
      roughness: material.roughness,
      metalness: material.metalness,
      map: material.map ?? null,
      normalMap: material.normalMap ?? null,
      roughnessMap: material.roughnessMap ?? null,
      normalScale: material.normalScale ? material.normalScale.clone() : null
    });

    if (updates.color !== undefined && material.color) {
      material.color.setHex(updates.color);
    }
    if (updates.emissive !== undefined && material.emissive) {
      material.emissive.setHex(updates.emissive);
    }
    if (updates.emissiveIntensity !== undefined) {
      material.emissiveIntensity = updates.emissiveIntensity;
    }
    if (updates.roughness !== undefined) {
      material.roughness = updates.roughness;
    }
    if (updates.metalness !== undefined) {
      material.metalness = updates.metalness;
    }
    if (updates.map !== undefined) {
      material.map = updates.map;
    }
    if (updates.normalMap !== undefined) {
      material.normalMap = updates.normalMap;
    }
    if (updates.roughnessMap !== undefined) {
      material.roughnessMap = updates.roughnessMap;
    }
    if (updates.normalScale !== undefined && material.normalScale) {
      material.normalScale.set(updates.normalScale[0], updates.normalScale[1]);
    }
    material.needsUpdate = true;
  }

  const v2Root = new THREE.Group();
  v2Root.name = "elite-classroom-hd-visual-v2";

  const hemi = light?.children?.find((c) => c.isHemisphereLight) ?? null;
  const sun = light?.children?.find((c) => c.isDirectionalLight) ?? null;

  let adaptive = null;
  const previousAfterRender = scene.onAfterRender;
  let disposed = false;

  function cleanup() {
    if (disposed) return;
    disposed = true;

    if (adaptive) {
      scene.onAfterRender = previousAfterRender;
      if (renderer?.domElement?.dataset) {
        delete renderer.domElement.dataset.eliteQualityScale;
      }
    }

    scene.remove(v2Root);

    if (hemi && savedState.hemi) {
      hemi.color.setHex(savedState.hemi.color);
      hemi.groundColor.setHex(savedState.hemi.groundColor);
      hemi.intensity = savedState.hemi.intensity;
    }

    if (sun && savedState.sun) {
      sun.position.copy(savedState.sun.position);
      sun.color.setHex(savedState.sun.color);
      sun.intensity = savedState.sun.intensity;
      if (sun.shadow.map) {
        sun.shadow.map.dispose();
        sun.shadow.map = null;
      }
      sun.shadow.mapSize.copy(savedState.sun.mapSize);
      Object.assign(sun.shadow.camera, {
        left: savedState.sun.left,
        right: savedState.sun.right,
        top: savedState.sun.top,
        bottom: savedState.sun.bottom,
        near: savedState.sun.near,
        far: savedState.sun.far
      });
      sun.shadow.bias = savedState.sun.bias;
      sun.shadow.normalBias = savedState.sun.normalBias;
      sun.shadow.radius = savedState.sun.radius;
      sun.shadow.camera.updateProjectionMatrix();
    }

    if (savedState.environmentIntensity !== undefined) {
      scene.environmentIntensity = savedState.environmentIntensity;
    }
    if (renderer && savedState.toneMappingExposure !== undefined) {
      renderer.toneMappingExposure = savedState.toneMappingExposure;
    }

    for (const [material, orig] of savedMaterials.entries()) {
      if (orig.color !== null && material.color) {
        material.color.setHex(orig.color);
      }
      if (orig.emissive !== null && material.emissive) {
        material.emissive.setHex(orig.emissive);
      }
      if (orig.emissiveIntensity !== undefined) {
        material.emissiveIntensity = orig.emissiveIntensity;
      }
      if (orig.roughness !== undefined) material.roughness = orig.roughness;
      if (orig.metalness !== undefined) material.metalness = orig.metalness;
      material.map = orig.map;
      material.normalMap = orig.normalMap;
      material.roughnessMap = orig.roughnessMap;
      if (orig.normalScale && material.normalScale) {
        material.normalScale.copy(orig.normalScale);
      }
      material.needsUpdate = true;
    }

    for (const geometry of ownedGeometries) geometry.dispose();
    for (const material of ownedMaterials) material.dispose();
    for (const texture of ownedTextures) texture.dispose();
  }

  try {
  if (hemi) {
    savedState.hemi = {
      color: hemi.color.getHex(),
      groundColor: hemi.groundColor.getHex(),
      intensity: hemi.intensity
    };
    hemi.color.setHex(0xdceeff);
    hemi.groundColor.setHex(0x8e7c68);
    hemi.intensity = 0.72;
  }

  if (sun) {
    savedState.sun = {
      position: sun.position.clone(),
      color: sun.color.getHex(),
      intensity: sun.intensity,
      mapSize: sun.shadow.mapSize.clone(),
      left: sun.shadow.camera.left,
      right: sun.shadow.camera.right,
      top: sun.shadow.camera.top,
      bottom: sun.shadow.camera.bottom,
      near: sun.shadow.camera.near,
      far: sun.shadow.camera.far,
      bias: sun.shadow.bias,
      normalBias: sun.shadow.normalBias,
      radius: sun.shadow.radius
    };

    sun.position.set(-8.5, 6.8, 3.6);
    sun.color.setHex(0xffe9c7);
    sun.intensity = 2.85;

    const maxTex = renderer?.capabilities?.maxTextureSize ?? 2048;
    const shadowSize = maxTex >= 2048 ? 2048 : 1024;
    if (sun.shadow.map) {
      sun.shadow.map.dispose();
      sun.shadow.map = null;
    }
    sun.shadow.mapSize.set(shadowSize, shadowSize);
    Object.assign(sun.shadow.camera, {
      left: -6.5,
      right: 6.5,
      top: 6.5,
      bottom: -6.5,
      near: 0.5,
      far: 26
    });
    sun.shadow.bias = -0.00025;
    sun.shadow.normalBias = 0.015;
    sun.shadow.radius = 2.2;
    sun.shadow.camera.updateProjectionMatrix();
  }

  savedState.environmentIntensity = scene.environmentIntensity;
  scene.environmentIntensity = 0.48;

  if (renderer) {
    savedState.toneMappingExposure = renderer.toneMappingExposure;
    renderer.toneMappingExposure = 1.06;
  }

  const ceilingBounce = new THREE.PointLight(0xfff1d8, 2.6, 13.5, 1.1);
  ceilingBounce.name = "elite-hdv2-ceiling-bounce";
  ceilingBounce.position.set(0.3, 2.35, -0.4);
  v2Root.add(ceilingBounce);

  const rearBounce = new THREE.PointLight(0xfff1d8, 1.4, 11.0, 1.1);
  rearBounce.name = "elite-hdv2-rear-bounce";
  rearBounce.position.set(0.0, 2.25, 2.3);
  v2Root.add(rearBounce);

  const windowFill = new THREE.DirectionalLight(0xc8e4ff, 0.48);
  windowFill.name = "elite-hdv2-window-fill";
  windowFill.position.set(-10, 2.0, 0);
  windowFill.castShadow = false;
  v2Root.add(windowFill);

  const floorTex = createWoodPlankFloorTextures(ownedTextures);
  const deskTex = createDeskMapleTextures(ownedTextures);
  const wallTex = createWallPlasterTextures(ownedTextures);
  const boardTex = createBlackboardTextures(ownedTextures);
  const noticeMap = createNoticeboardTexture(ownedTextures);

  const floorMesh = scene.getObjectByName("elite-floor");
  if (floorMesh?.material) {
    trackMaterial(floorMesh.material, {
      color: 0xf7f2ea,
      map: floorTex.map,
      roughnessMap: floorTex.roughnessMap,
      normalMap: floorTex.normalMap,
      normalScale: [0.18, 0.18],
      roughness: 0.85,
      metalness: 0.02
    });
  }

  const ceilingMesh = scene.getObjectByName("elite-ceiling");
  if (ceilingMesh?.material) {
    trackMaterial(ceilingMesh.material, {
      color: 0xf2eee4,
      roughness: 0.92
    });
  }

  const wallFront = scene.getObjectByName("elite-wall-front-0");
  if (wallFront?.material) {
    trackMaterial(wallFront.material, {
      color: 0xf4efe4,
      normalMap: wallTex.normalMap,
      roughnessMap: wallTex.roughnessMap,
      normalScale: [0.10, 0.10],
      roughness: 0.92
    });
  }

  const lowerWall = scene.getObjectByName("elite-lower-wall-paint");
  if (lowerWall?.material) {
    trackMaterial(lowerWall.material, {
      color: 0x8ba19c,
      normalMap: wallTex.normalMap,
      roughnessMap: wallTex.roughnessMap,
      normalScale: [0.08, 0.08],
      roughness: 0.88
    });
  }

  const boardMesh = scene.getObjectByName("elite-blackboard");
  if (boardMesh?.material) {
    trackMaterial(boardMesh.material, {
      color: 0xffffff,
      map: boardTex.map,
      roughnessMap: boardTex.roughnessMap,
      roughness: 0.86,
      metalness: 0
    });
  }

  for (const side of [-1, 1]) {
    const nb = scene.getObjectByName(`elite-noticeboard-${side}`);
    if (nb?.material) {
      trackMaterial(nb.material, {
        color: 0xffffff,
        map: noticeMap,
        roughness: 0.88,
        metalness: 0
      });
    }
  }

  const desktops = scene.getObjectByName("elite-desktops");
  if (desktops?.material) {
    trackMaterial(desktops.material, {
      color: 0xf7f2e8,
      map: deskTex.map,
      roughnessMap: deskTex.roughnessMap,
      normalMap: deskTex.normalMap,
      normalScale: [0.10, 0.10],
      roughness: 0.78,
      metalness: 0.02
    });
  }

  const deskLegs = scene.getObjectByName("elite-desk-legs");
  if (deskLegs?.material) {
    trackMaterial(deskLegs.material, {
      color: 0x4e595f,
      roughness: 0.38,
      metalness: 0.55
    });
  }

  const chairSeats = scene.getObjectByName("elite-chair-seats");
  if (chairSeats?.material) {
    trackMaterial(chairSeats.material, {
      color: 0x4d736a,
      roughness: 0.48,
      metalness: 0.02
    });
  }

  const mullions = scene.getObjectByName("elite-window-mullions");
  if (mullions?.material) {
    trackMaterial(mullions.material, {
      color: 0x465256,
      roughness: 0.42,
      metalness: 0.45
    });
  }

  const ledLenses = scene.getObjectByName("elite-ceiling-led-lenses");
  if (ledLenses?.material) {
    trackMaterial(ledLenses.material, {
      color: 0xfff8eb,
      emissive: 0xfff0d4,
      emissiveIntensity: 0.95,
      roughness: 0.45
    });
  }

  const ledFrames = scene.getObjectByName("elite-ceiling-led-frames");
  if (ledFrames?.material) {
    trackMaterial(ledFrames.material, {
      color: 0x6b7779,
      roughness: 0.48,
      metalness: 0.35
    });
  }

  const doorLeaf = scene.getObjectByName("elite-corridor-door-closed");
  if (doorLeaf?.material) {
    trackMaterial(doorLeaf.material, {
      color: 0xa68967,
      normalMap: deskTex.normalMap,
      roughnessMap: deskTex.roughnessMap,
      normalScale: [0.08, 0.08],
      roughness: 0.76
    });
  }

  const boxGeometry = new THREE.BoxGeometry(1, 1, 1);
  ownedGeometries.push(boxGeometry);

  const trimMaterial = new THREE.MeshStandardMaterial({
    color: 0xe4ddd0,
    roughness: 0.74,
    metalness: 0.02
  });
  ownedMaterials.push(trimMaterial);
  const oakFrameMaterial = new THREE.MeshStandardMaterial({
    color: 0x76553b,
    roughness: 0.66,
    metalness: 0.02,
    normalMap: deskTex.normalMap,
    normalScale: new THREE.Vector2(0.08, 0.08)
  });
  ownedMaterials.push(oakFrameMaterial);
  const apronMaterial = new THREE.MeshStandardMaterial({
    color: 0x465157,
    roughness: 0.44,
    metalness: 0.48
  });
  ownedMaterials.push(apronMaterial);
  const chalkMaterial = new THREE.MeshStandardMaterial({
    color: 0xf4f2e8,
    roughness: 0.94,
    metalness: 0
  });
  ownedMaterials.push(chalkMaterial);

  const dummy = new THREE.Object3D();
  function buildInstancedBatch(name, material, items, shadows = true) {
    if (!items.length) return null;
    const mesh = new THREE.InstancedMesh(boxGeometry, material, items.length);
    mesh.name = name;
    items.forEach(([x, y, z, sx, sy, sz], index) => {
      dummy.position.set(x, y, z);
      dummy.scale.set(sx, sy, sz);
      dummy.updateMatrix();
      mesh.setMatrixAt(index, dummy.matrix);
    });
    mesh.instanceMatrix.needsUpdate = true;
    mesh.computeBoundingBox();
    mesh.computeBoundingSphere();
    mesh.castShadow = shadows;
    mesh.receiveShadow = true;
    mesh.userData.visualOnly = true;
    mesh.userData.interactionExcluded = true;
    mesh.raycast = () => {};
    v2Root.add(mesh);
    return mesh;
  }

  const trimBoxes = [];
  for (const wall of ["front", "rear", "left", "right"]) {
    for (const seg of getWallSegments(wall)) {
      const bottom = seg.position.y - seg.size.y / 2;
      const top = seg.position.y + seg.size.y / 2;
      const p = seg.position;
      const s = seg.size;

      if (bottom <= 0.05) {
        if (wall === "front") {
          trimBoxes.push([p.x, 0.048, p.z + 0.09, s.x, 0.095, 0.018]);
        } else if (wall === "rear") {
          trimBoxes.push([p.x, 0.048, p.z - 0.09, s.x, 0.095, 0.018]);
        } else if (wall === "left") {
          trimBoxes.push([p.x + 0.09, 0.048, p.z, 0.018, 0.095, s.z]);
        } else if (wall === "right") {
          trimBoxes.push([p.x - 0.09, 0.048, p.z, 0.018, 0.095, s.z]);
        }
      }

      if (bottom <= 1.02 && top >= 1.02) {
        if (wall === "front") {
          trimBoxes.push([p.x, 1.02, p.z + 0.094, s.x, 0.042, 0.024]);
        } else if (wall === "rear") {
          trimBoxes.push([p.x, 1.02, p.z - 0.094, s.x, 0.042, 0.024]);
        } else if (wall === "left") {
          trimBoxes.push([p.x + 0.094, 1.02, p.z, 0.024, 0.042, s.z]);
        } else if (wall === "right") {
          trimBoxes.push([p.x - 0.094, 1.02, p.z, 0.024, 0.042, s.z]);
        }
      }
    }
  }

  for (const opening of room.openings) {
    if (opening.kind === "window" && opening.wall === "left") {
      trimBoxes.push([
        -room.width / 2 + 0.115,
        opening.sill - 0.014,
        opening.center,
        0.21,
        0.028,
        opening.width + 0.08
      ]);
    } else if (opening.kind === "door" && opening.wall === "right") {
      const doorX = room.width / 2 - 0.092;
      for (const side of [-1, 1]) {
        trimBoxes.push([
          doorX,
          opening.height / 2,
          opening.center + side * (opening.width / 2 + 0.026),
          0.028,
          opening.height,
          0.052
        ]);
      }
      trimBoxes.push([
        doorX,
        opening.height + 0.026,
        opening.center,
        0.028,
        0.052,
        opening.width + 0.104
      ]);
    }
  }
  buildInstancedBatch("elite-hdv2-architectural-trim", trimMaterial, trimBoxes, false);

  const aprons = [];
  if (desktops?.isInstancedMesh) {
    for (let i = 0; i < desktops.count; i++) {
      const b = meshBounds(desktops, i);
      const c = b.getCenter(new THREE.Vector3());
      const sz = b.getSize(new THREE.Vector3());
      aprons.push([c.x, b.min.y - 0.055, b.min.z + 0.075, sz.x - 0.16, 0.11, 0.024]);
    }
  }
  const teacherTop = scene.getObjectByName("elite-teacher-desk-top");
  if (teacherTop?.isMesh) {
    const tb = meshBounds(teacherTop);
    const tc = tb.getCenter(new THREE.Vector3());
    const tsz = tb.getSize(new THREE.Vector3());
    aprons.push([
      ELITE_TEACHER_DESK.x,
      tb.min.y - 0.075,
      tc.z + tsz.z / 2 - 0.08,
      tsz.x - 0.20,
      0.15,
      0.024
    ]);
  }
  buildInstancedBatch("elite-hdv2-desk-aprons", apronMaterial, aprons, true);

  const oakFrames = [];
  for (const name of [
    "elite-blackboard",
    "elite-noticeboard--1",
    "elite-noticeboard-1"
  ]) {
    const target = scene.getObjectByName(name);
    if (!target?.isMesh) continue;
    const b = meshBounds(target);
    const c = b.getCenter(new THREE.Vector3());
    const sz = b.getSize(new THREE.Vector3());
    const frameW = 0.044;
    const z = b.max.z + 0.012;

    for (const side of [-1, 1]) {
      oakFrames.push([
        c.x,
        c.y + side * (sz.y / 2 + frameW / 2 - 0.008),
        z,
        sz.x + frameW * 1.6,
        frameW,
        0.028
      ]);
      oakFrames.push([
        c.x + side * (sz.x / 2 + frameW / 2 - 0.008),
        c.y,
        z,
        frameW,
        sz.y,
        0.028
      ]);
    }
  }

  const tray = scene.getObjectByName("elite-blackboard-chalk-tray");
  const chalkSticks = [];
  if (tray?.isMesh) {
    const tb = meshBounds(tray);
    const tc = tb.getCenter(new THREE.Vector3());
    oakFrames.push([tb.max.x - 0.58, tb.max.y + 0.014, tc.z, 0.14, 0.028, 0.068]);
    chalkSticks.push([tb.max.x - 0.34, tb.max.y + 0.008, tc.z, 0.072, 0.015, 0.015]);
    chalkSticks.push([tb.max.x - 0.24, tb.max.y + 0.008, tc.z + 0.018, 0.058, 0.015, 0.015]);
  }
  buildInstancedBatch("elite-hdv2-board-frames", oakFrameMaterial, oakFrames, true);
  buildInstancedBatch("elite-hdv2-tray-chalk", chalkMaterial, chalkSticks, false);

  scene.add(v2Root);

  adaptive = typeof onAdaptiveResize === "function"
    ? createEliteAdaptiveResolutionController()
    : null;
  let lastFrameAt = null;

  if (adaptive) {
    if (renderer?.domElement?.dataset) {
      renderer.domElement.dataset.eliteQualityScale = String(adaptive.getScale());
    }
    scene.onAfterRender = function hdVisualV2AfterRender(...args) {
      if (typeof previousAfterRender === "function") {
        previousAfterRender.apply(this, args);
      }
      const now = globalThis.performance?.now?.();
      if (Number.isFinite(now)) {
        if (lastFrameAt !== null) {
          const dt = Math.min(0.05, Math.max(0, (now - lastFrameAt) / 1000));
          const result = adaptive.recordFrame(dt);
          if (result.changed) {
            if (renderer?.domElement?.dataset) {
              renderer.domElement.dataset.eliteQualityScale = String(result.scale);
            }
            onAdaptiveResize();
          }
        }
        lastFrameAt = now;
      }
    };
  }

  return Object.freeze({
    root: v2Root,

    getSnapshot() {
      return Object.freeze({
        active: !disposed,
        childCount: v2Root.children.length,
        ownedTextures: ownedTextures.length,
        ownedMaterials: ownedMaterials.length,
        restoredMaterials: savedMaterials.size,
        previewAttached: Boolean(preview),
        detailsAttached: Boolean(details)
      });
    },

    dispose: cleanup
  });
  } catch (error) {
    try {
      cleanup();
    } catch (cleanupError) {
      throw new AggregateError([error, cleanupError], "HD V2 rollback failed");
    }
    throw error;
  }
}

export { createEliteClassroomHdVisualV2 };

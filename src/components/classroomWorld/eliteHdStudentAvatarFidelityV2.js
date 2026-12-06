import * as THREE from "three";
import { mergeGeometries } from "three/addons/utils/BufferGeometryUtils.js";

// Synthetic appearance presets, unrelated to student intelligence.
const PRESETS = Object.freeze([
  { hair: "crop", skirt: false, hc: 0x252528, skin: 0xcda481, face: 1.00, build: 0.96 },
  { hair: "bob", skirt: true, hc: 0x302522, skin: 0xd9ad89, face: 1.05, build: 0.95 },
  { hair: "side", skirt: false, hc: 0x41332a, skin: 0xbe9574, face: 0.97, build: 1.03 },
  { hair: "ponytail", skirt: true, hc: 0x242023, skin: 0xcda17f, face: 0.99, build: 1.00 },
  { hair: "textured", skirt: false, hc: 0x302e2a, skin: 0xd1a782, face: 1.02, build: 0.98 },
  { hair: "shoulder", skirt: true, hc: 0x47362c, skin: 0xc59975, face: 1.04, build: 0.97 },
  { hair: "swept", skirt: false, hc: 0x211f21, skin: 0xb99170, face: 1.00, build: 1.06 },
  { hair: "braid", skirt: true, hc: 0x322923, skin: 0xd3aa88, face: 0.96, build: 1.00 }
]);

const ELITE_HD_AVATAR_VARIANT_COUNT = PRESETS.length;

function createEliteHdStudentAvatarGeometry(
  variantIndex = 0,
  { visualV2 = false } = {}
) {
  if (!Number.isInteger(variantIndex) ||
      variantIndex < 0 || variantIndex >= PRESETS.length) {
    throw new RangeError("Unknown synthetic Elite HD avatar preset");
  }

  const p = PRESETS[variantIndex];
  const parts = [];
  const cream = 0xf0ede0; // Reference-inspired, not official uniform.
  const green = 0x24584a;
  const navy = 0x27394c;
  const hair = p.hc;
  const skin = p.skin;
  const b = p.build;
  const f = p.face;

  const sphereSegU = visualV2 ? 16 : 12;
  const sphereSegV = visualV2 ? 11 : 9;

  function add(g, hex, x, y, z, sx = 1, sy = 1, sz = 1, tilt = 0, shadeBias = 0) {
    g.scale(sx, sy, sz);
    if (tilt) g.rotateZ(tilt);
    g.translate(x, y, z);
    const rgb = new THREE.Color(hex);
    const pos = g.getAttribute("position");
    const colors = new Float32Array(pos.count * 3);

    if (visualV2 && shadeBias !== 0) {
      g.computeBoundingBox();
      const minY = g.boundingBox.min.y;
      const spanY = Math.max(0.001, g.boundingBox.max.y - minY);
      for (let i = 0; i < pos.count; i++) {
        const t = (pos.getY(i) - minY) / spanY;
        const factor = 1 + shadeBias * (t - 0.5);
        colors[i * 3] = Math.min(1, Math.max(0, rgb.r * factor));
        colors[i * 3 + 1] = Math.min(1, Math.max(0, rgb.g * factor));
        colors[i * 3 + 2] = Math.min(1, Math.max(0, rgb.b * factor));
      }
    } else {
      for (let n = 0; n < colors.length; n += 3) {
        colors[n] = rgb.r;
        colors[n + 1] = rgb.g;
        colors[n + 2] = rgb.b;
      }
    }
    g.setAttribute("color", new THREE.BufferAttribute(colors, 3));
    parts.push(g);
  }

  function oval(hex, x, y, z, rx, ry, rz, shadeBias = 0) {
    const isMicro = visualV2 && Math.max(rx, ry, rz) < 0.025;
    const segU = isMicro ? 8 : sphereSegU;
    const segV = isMicro ? 6 : sphereSegV;
    add(
      new THREE.SphereGeometry(1, segU, segV),
      hex, x, y, z, rx, ry, rz, 0, shadeBias
    );
  }

  function capsule(hex, x, y, z, radius, length, rx = 0, ry = 0, rz = 0, shadeBias = 0) {
    const g = new THREE.CapsuleGeometry(radius, length, 4, 10);
    if (rx) g.rotateX(rx);
    if (ry) g.rotateY(ry);
    if (rz) g.rotateZ(rz);
    add(g, hex, x, y, z, 1, 1, 1, 0, shadeBias);
  }

  function box(hex, x, y, z, w, h, d, tilt = 0) {
    add(new THREE.BoxGeometry(1, 1, 1),
      hex, x, y, z, w, h, d, tilt);
  }

  function stroke(hex, path, radius) {
    const curve = new THREE.CatmullRomCurve3(
      path.map(([x, y, z]) => new THREE.Vector3(x, y, z))
    );
    add(new THREE.TubeGeometry(curve, visualV2 ? 10 : 8, radius, visualV2 ? 6 : 5, false),
      hex, 0, 0, 0);
  }

  try {
    // Rounded seated torso and sloped shoulders.
    oval(cream, 0, 0.697, 0.015, 0.146 * b, 0.185, 0.098, visualV2 ? 0.14 : 0);
    oval(cream, -0.126 * b, 0.768, 0.010, 0.051, 0.051, 0.076, visualV2 ? 0.10 : 0);
    oval(cream, 0.126 * b, 0.768, 0.010, 0.051, 0.051, 0.076, visualV2 ? 0.10 : 0);
    if (visualV2) {
      oval(cream, 0, 0.805, 0.002, 0.095 * b, 0.036, 0.068, 0.08);
    }
    oval(skin, 0, 0.855, -0.012, 0.047, 0.058, 0.047, visualV2 ? -0.12 : 0);

    for (const side of [-1, 1]) {
      if (visualV2) {
        // Continuous angled shoulder -> upper arm -> forearm resting forward
        capsule(
          cream,
          side * 0.168 * b, 0.708, -0.018,
          0.044, 0.095,
          0.32, 0, side * -0.08,
          0.10
        );
        box(green, side * 0.174 * b, 0.654, -0.046, 0.076, 0.016, 0.088);
        capsule(
          skin,
          side * 0.171 * b, 0.608, -0.072,
          0.032, 0.072,
          0.95, 0, side * 0.10,
          0.08
        );
      } else {
        oval(cream, side * 0.174 * b, 0.683, -0.035,
          0.053, 0.116, 0.071);
        box(green, side * 0.178 * b, 0.644, -0.035,
          0.087, 0.018, 0.104);
        oval(skin, side * 0.179 * b, 0.589, -0.055,
          0.037, 0.058, 0.042);
      }

      oval(navy, side * 0.073, 0.514, -0.026,
        0.061, 0.065, 0.136, visualV2 ? 0.10 : 0);
      oval(navy, side * 0.072, 0.317, -0.112,
        0.053, 0.159, 0.057, visualV2 ? 0.12 : 0);
      oval(0x29313b, side * 0.072, 0.132, -0.121,
        0.057, 0.055, 0.083);
      box(0x1d252d, side * 0.072, 0.085, -0.122,
        0.114, 0.014, 0.165);
    }

    if (p.skirt) {
      add(new THREE.CylinderGeometry(0.125 * b, 0.167 * b, 0.11, visualV2 ? 16 : 12),
        navy, 0, 0.533, 0.02, 1, 1, 1, 0, visualV2 ? 0.12 : 0);
      for (const side of [-1, 0, 1]) {
        box(0x3e5567, side * 0.07, 0.522, -0.143,
          0.012, 0.075, 0.009);
      }
    } else {
      box(green, 0, 0.543, -0.081, 0.070, 0.015, 0.013);
    }

    // Polo collar, placket and sleeve piping.
    box(green, -0.039, 0.818, -0.067,
      0.065, 0.024, 0.022, -0.28);
    box(green, 0.039, 0.818, -0.067,
      0.065, 0.024, 0.022, 0.28);
    box(0x467a68, 0, 0.742, -0.089,
      0.010, 0.117, 0.010);

    // Human-like head, cheeks, chin and ears.
    oval(skin, 0, 0.986, -0.018, 0.104 * f, 0.119, 0.102, visualV2 ? 0.08 : 0);
    oval(skin, 0, 0.931, -0.032, 0.077 * f, 0.052, 0.080, visualV2 ? 0.06 : 0);

    const irisColor = [
      0x4b362b, 0x5a4330, 0x65523c, 0x3c312b
    ][variantIndex % 4];
    const expression = [
      "soft-smile", "focused", "neutral", "soft-smile"
    ][variantIndex % 4];
    const eyeY = 1.003 + (variantIndex % 3) * 0.002;

    for (const side of [-1, 1]) {
      const ex = side * 0.044;

      oval(skin, side * 0.105 * f, 0.982, -0.006,
        0.016, 0.032, 0.027);

      oval(0xeee6dc, ex, eyeY, -0.115,
        0.016, 0.009, 0.003);
      oval(irisColor, ex + side * 0.001,
        eyeY - 0.001, -0.119,
        0.006, 0.007, 0.002);
      oval(0x201b1a, ex + side * 0.001,
        eyeY - 0.001, -0.122,
        0.0028, 0.0043, 0.0015);
      oval(0xffffff, ex - 0.001,
        eyeY + 0.002, -0.124,
        0.0012, 0.0014, 0.0008);

      stroke(0x775345, [
        [ex - 0.017, eyeY + 0.002, -0.115],
        [ex, eyeY + 0.010, -0.119],
        [ex + 0.017, eyeY + 0.002, -0.115]
      ], 0.0018);

      stroke(0x947264, [
        [ex - 0.015, eyeY - 0.006, -0.115],
        [ex, eyeY - 0.009, -0.119],
        [ex + 0.015, eyeY - 0.006, -0.115]
      ], 0.0013);

      stroke(hair, [
        [ex - 0.020, eyeY + 0.031, -0.110],
        [ex, eyeY + 0.037, -0.116],
        [ex + 0.020, eyeY + 0.031, -0.110]
      ], 0.0024);
    }

    oval(skin, 0, 0.917, -0.048,
      0.063 * f, 0.034, 0.070);

    oval(skin, 0, 0.978, -0.112,
      0.009, 0.020, 0.008);
    oval(0xb58970, 0, 0.958, -0.120,
      0.011, 0.007, 0.006);

    for (const side of [-1, 1]) {
      oval(0x805747, side * 0.008,
        0.952, -0.125,
        0.002, 0.0015, 0.001);
    }

    const lipMidY =
      expression === "soft-smile" ? 0.931 : 0.934;

    stroke(0x946658, [
      [-0.019, 0.938, -0.118],
      [0, lipMidY, -0.123],
      [0.019, 0.938, -0.118]
    ], 0.0016);

    stroke(0xb67c70, [
      [-0.014, 0.931, -0.118],
      [0, 0.928, -0.123],
      [0.014, 0.931, -0.118]
    ], 0.0012);

    // Eight reusable hair silhouettes.
    add(new THREE.SphereGeometry(
      1, sphereSegU, visualV2 ? 10 : 8, 0, Math.PI * 2, 0, Math.PI * (visualV2 ? 0.59 : 0.55)
    ), hair, 0, 1.073, -0.012, 0.111 * f, 0.075, 0.110, 0, visualV2 ? 0.18 : 0);

    if (p.hair === "side" || p.hair === "swept") {
      oval(hair, -0.050, 1.076, -0.103,
        0.062, 0.025, 0.022, visualV2 ? 0.12 : 0);
    }

    if (p.hair === "textured" || p.hair === "crop") {
      oval(hair, 0.027, 1.090, -0.030,
        0.067, 0.035, 0.075, visualV2 ? 0.14 : 0);
    }

    if (["bob", "shoulder", "ponytail", "braid"].includes(p.hair)) {
      oval(hair, 0, 0.995, 0.079,
        0.112 * f, 0.109, 0.050, visualV2 ? 0.14 : 0);

      for (const side of [-1, 1]) {
        oval(hair, side * 0.099 * f, 0.974, 0.013,
          0.033, p.hair === "shoulder" ? 0.118 : 0.083, 0.053, visualV2 ? 0.12 : 0);
      }
    }

    if (p.hair === "ponytail") {
      oval(hair, 0.066, 0.967, 0.133,
        0.043, 0.081, 0.043, visualV2 ? 0.15 : 0);
      box(green, 0.064, 1.019, 0.139,
        0.05, 0.014, 0.04);
    }

    if (p.hair === "braid") {
      for (let n = 0; n < 3; n++) {
        oval(hair, 0.071, 1.001 - 0.052 * n, 0.132,
          0.030 - 0.004 * n, 0.036, 0.033, visualV2 ? 0.12 : 0);
      }
    }

    const merged = mergeGeometries(parts);
    if (!merged) {
      throw new Error("Unable to merge Elite HD avatar geometry");
    }
    merged.computeBoundingBox();
    merged.computeBoundingSphere();

    merged.userData.syntheticAppearance = Object.freeze({
      preset: variantIndex,
      hair: p.hair,
      lowerGarment: p.skirt ? "skirt" : "trousers"
    });
    merged.userData.facialDetail = Object.freeze({
      revision: 3,
      irisColor,
      expression,
      mode: visualV2 ? "procedural-near-v2" : "procedural-near",
      anatomyTuning: "v3-p0-1"
    });
    return merged;
  } finally {
    for (const g of parts) g.dispose();
  }
}

export {
  ELITE_HD_AVATAR_VARIANT_COUNT,
  createEliteHdStudentAvatarGeometry
};

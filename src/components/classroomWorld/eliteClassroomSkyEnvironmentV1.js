import * as THREE from "three";

const ELITE_SKY_PROFILE = Object.freeze({
  width: 512,
  height: 256,
  fogNear: 65,
  fogFar: 165,
  environmentIntensity: 0.85
});

const clampByte = (value) =>
  Math.max(0, Math.min(255, Math.round(value)));

const mix = (from, to, alpha) =>
  from + (to - from) * alpha;

function buildEliteSkyTexture(mode) {
  const retro = mode === "retro";
  const { width, height } = ELITE_SKY_PROFILE;
  const bytes = new Uint8Array(width * height * 4);

  const horizon = retro ? [195, 219, 232] : [185, 208, 223];
  const zenith = retro ? [66, 133, 199] : [89, 151, 210];
  const below = retro ? [159, 151, 132] : [90, 156, 188];

  const sun = new THREE.Vector3(-6, 10, 4).normalize();

  for (let y = 0; y < height; y++) {
    const latitude = Math.PI * (y / (height - 1) - 0.5);
    const altitude = Math.sin(latitude);
    const blend = Math.pow(Math.abs(altitude), 0.75);
    const target = altitude >= 0 ? zenith : below;
    const cosLatitude = Math.cos(latitude);

    for (let x = 0; x < width; x++) {
      const longitude =
        2 * Math.PI * (x / (width - 1) - 0.5);

      const sunDot =
        cosLatitude * Math.cos(longitude) * sun.x +
        altitude * sun.y +
        cosLatitude * Math.sin(longitude) * sun.z;

      const glow =
        38 * Math.pow(Math.max(0, sunDot), 80);

      const cloud = altitude > 0
        ? Math.max(
            0,
            Math.sin(longitude * 11 + latitude * 19) *
            Math.sin(longitude * 7 - latitude * 13) -
            0.42
          ) * (retro ? 46 : 19) * (1 - altitude)
        : 0;

      const pixel = (y * width + x) * 4;

      bytes[pixel] = clampByte(
        mix(horizon[0], target[0], blend) + glow + cloud
      );

      bytes[pixel + 1] = clampByte(
        mix(horizon[1], target[1], blend) +
        glow * 0.76 + cloud
      );

      bytes[pixel + 2] = clampByte(
        mix(horizon[2], target[2], blend) +
        glow * 0.45 + cloud
      );

      bytes[pixel + 3] = 255;
    }
  }

  const texture = new THREE.DataTexture(
    bytes,
    width,
    height,
    THREE.RGBAFormat
  );

  texture.name = "elite-sky-equirectangular-environment";
  texture.mapping = THREE.EquirectangularReflectionMapping;
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.minFilter = THREE.LinearFilter;
  texture.magFilter = THREE.LinearFilter;
  texture.generateMipmaps = false;
  texture.wrapS = THREE.RepeatWrapping;
  texture.needsUpdate = true;

  return texture;
}

function createEliteClassroomSkyEnvironmentV1({ scene, mode = "hd" } = {}) {
  if (!scene?.isScene) {
    throw new TypeError("A THREE.Scene is required");
  }

  if (mode !== "hd" && mode !== "retro") {
    throw new RangeError("Unsupported Elite sky mode");
  }

  const previous = {
    background: scene.background,
    environment: scene.environment,
    fog: scene.fog,
    environmentIntensity: scene.environmentIntensity
  };

  const texture = buildEliteSkyTexture(mode);

  scene.background = texture;
  scene.environment = texture;

  scene.environmentIntensity =
    ELITE_SKY_PROFILE.environmentIntensity;

  scene.fog = new THREE.Fog(
    mode === "retro" ? 0xc3dbe8 : 0xb9d0df,
    ELITE_SKY_PROFILE.fogNear,
    ELITE_SKY_PROFILE.fogFar
  );

  let disposed = false;

  return Object.freeze({
    texture,

    getSnapshot() {
      return Object.freeze({
        disposed,
        width: ELITE_SKY_PROFILE.width,
        height: ELITE_SKY_PROFILE.height,
        sharedReflectionEnvironment:
          scene.environment === texture,
        backgroundIsSky:
          scene.background === texture
      });
    },

    dispose() {
      if (disposed) return;
      disposed = true;

      scene.background = previous.background;
      scene.environment = previous.environment;
      scene.fog = previous.fog;
      scene.environmentIntensity =
        previous.environmentIntensity;

      texture.dispose();
    }
  });
}

export {
  ELITE_SKY_PROFILE,
  createEliteClassroomSkyEnvironmentV1
};
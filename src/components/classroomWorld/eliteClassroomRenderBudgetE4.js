const ELITE_RENDER_LIMITS = Object.freeze({
  maxWidth: 1280,
  maxHeight: 720
});

const ELITE_HD_V2_RENDER_LIMITS = Object.freeze({
  maxWidth: 1920,
  maxHeight: 1080,
  maxPixelRatio: 1.5
});

const ELITE_RETRO_RENDER_LIMITS = Object.freeze({
  maxWidth: 640,
  maxHeight: 360
});

const ELITE_RENDER_PROFILES = Object.freeze({
  retro: Object.freeze({
    id: "retro",
    limits: ELITE_RETRO_RENDER_LIMITS,
    antialias: false,
    imageRendering: "pixelated"
  }),

  hd: Object.freeze({
    id: "hd",
    limits: ELITE_RENDER_LIMITS,
    antialias: true,
    imageRendering: "auto"
  }),

  hdVisualV2: Object.freeze({
    id: "hd",
    limits: ELITE_HD_V2_RENDER_LIMITS,
    antialias: true,
    imageRendering: "auto",
    visualV2: true
  })
});

function getEliteHdVisualV2Enabled(search = "") {
  const params = new URLSearchParams(search);
  return (
    params.get("cwEliteRender") === "hd" &&
    params.get("cwHdVisualV2") === "1"
  );
}

function getEliteRenderProfile(search = "") {
  const params = new URLSearchParams(search);
  if (params.get("cwEliteRender") !== "hd") {
    return ELITE_RENDER_PROFILES.retro;
  }

  return params.get("cwHdVisualV2") === "1"
    ? ELITE_RENDER_PROFILES.hdVisualV2
    : ELITE_RENDER_PROFILES.hd;
}

function getBoundedRenderSize(width, height, limits) {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new RangeError(
      "Viewport dimensions must be finite and positive"
    );
  }

  const ratio = Math.min(
    1,
    limits.maxWidth / width,
    limits.maxHeight / height
  );

  return Object.freeze({
    width: Math.max(1, Math.floor(width * ratio)),
    height: Math.max(1, Math.floor(height * ratio))
  });
}

function getElitePreviewRenderSize(width, height) {
  return getBoundedRenderSize(
    width,
    height,
    ELITE_RENDER_PROFILES.hd.limits
  );
}

function getEliteHdVisualV2RenderSize(
  width,
  height,
  { devicePixelRatio = 1, qualityScale = 1 } = {}
) {
  if (
    !Number.isFinite(width) ||
    !Number.isFinite(height) ||
    width <= 0 ||
    height <= 0
  ) {
    throw new RangeError(
      "Viewport dimensions must be finite and positive"
    );
  }

  const dpr = Number.isFinite(devicePixelRatio)
    ? Math.min(
        ELITE_HD_V2_RENDER_LIMITS.maxPixelRatio,
        Math.max(1, devicePixelRatio)
      )
    : 1;

  const scale = Number.isFinite(qualityScale)
    ? Math.min(1, Math.max(0.7, qualityScale))
    : 1;

  const targetW = width * dpr * scale;
  const targetH = height * dpr * scale;

  const ratio = Math.min(
    1,
    ELITE_HD_V2_RENDER_LIMITS.maxWidth / targetW,
    ELITE_HD_V2_RENDER_LIMITS.maxHeight / targetH
  );

  return Object.freeze({
    width: Math.max(1, Math.floor(targetW * ratio)),
    height: Math.max(1, Math.floor(targetH * ratio))
  });
}

function createEliteAdaptiveResolutionController({
  minScale = 0.72,
  maxScale = 1,
  targetFrameMs = 19.5,
  lowFrameMs = 13.5,
  sampleWindow = 24
} = {}) {
  let scale = maxScale;
  let accumulatedMs = 0;
  let count = 0;

  return {
    recordFrame(deltaSeconds) {
      if (!Number.isFinite(deltaSeconds) || deltaSeconds <= 0) {
        return { scale, changed: false };
      }

      accumulatedMs += deltaSeconds * 1000;
      count += 1;

      if (count < sampleWindow) {
        return { scale, changed: false };
      }

      const avgMs = accumulatedMs / count;
      accumulatedMs = 0;
      count = 0;

      let nextScale = scale;
      if (avgMs > targetFrameMs && scale > minScale) {
        nextScale = Math.max(minScale, Number((scale - 0.08).toFixed(2)));
      } else if (avgMs < lowFrameMs && scale < maxScale) {
        nextScale = Math.min(maxScale, Number((scale + 0.04).toFixed(2)));
      }

      const changed = Math.abs(nextScale - scale) >= 0.005;
      scale = nextScale;
      return { scale, changed };
    },

    getScale() {
      return scale;
    }
  };
}

function getEliteRetroRenderSize(width, height) {
  return getBoundedRenderSize(
    width,
    height,
    ELITE_RENDER_PROFILES.retro.limits
  );
}

export {
  ELITE_RENDER_LIMITS,
  ELITE_HD_V2_RENDER_LIMITS,
  ELITE_RETRO_RENDER_LIMITS,
  ELITE_RENDER_PROFILES,
  getEliteHdVisualV2Enabled,
  getEliteRenderProfile,
  getElitePreviewRenderSize,
  getEliteHdVisualV2RenderSize,
  createEliteAdaptiveResolutionController,
  getEliteRetroRenderSize
};
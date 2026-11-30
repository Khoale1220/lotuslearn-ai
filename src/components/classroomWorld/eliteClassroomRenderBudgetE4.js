const ELITE_RENDER_LIMITS = Object.freeze({
  maxWidth: 1280,
  maxHeight: 720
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
  })
});

function getEliteRenderProfile(search = "") {
  return new URLSearchParams(search).get("cwEliteRender") === "hd"
    ? ELITE_RENDER_PROFILES.hd
    : ELITE_RENDER_PROFILES.retro;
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

function getEliteRetroRenderSize(width, height) {
  return getBoundedRenderSize(
    width,
    height,
    ELITE_RENDER_PROFILES.retro.limits
  );
}

export {
  ELITE_RENDER_LIMITS,
  ELITE_RETRO_RENDER_LIMITS,
  ELITE_RENDER_PROFILES,
  getEliteRenderProfile,
  getElitePreviewRenderSize,
  getEliteRetroRenderSize
};
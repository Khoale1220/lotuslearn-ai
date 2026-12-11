import * as THREE from "three";
import { splitEliteGraphemes, drawEliteLessonTitle } from "./eliteClassroomLessonBoardLayoutV1.js";

export function isEliteLessonBoardEnabled(flag) {
  return flag === null || flag === "1";
}

const FALLBACK_TITLE = "CLASSROOM WORLD";

function cleanEliteLessonTitle(value) {
  if (typeof value !== "string") return null;

  const cleaned = value
    .replace(/[\u200B\u200E\u200F\u202A-\u202E\u2066-\u2069]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .normalize("NFC");

  // Preserve joiners within meaningful text, not as a title on their own.
  return cleaned.replace(/[\u200C\u200D]/g, "").trim()
    ? cleaned
    : null;
}

function normalizeEliteLessonTitle(value) {
  const cleaned = cleanEliteLessonTitle(value);
  if (cleaned === null) return FALLBACK_TITLE;

  const glyphs = splitEliteGraphemes(cleaned);

  return glyphs.length > 72
    ? glyphs.slice(0, 71).join("") + "\u2026"
    : cleaned;
}

function resolveEliteLessonBoardTitle({
  lessonTitle = null,
  lessonBoardTitle = null
} = {}) {
  return normalizeEliteLessonTitle(
    cleanEliteLessonTitle(lessonBoardTitle) ?? lessonTitle
  );
}
function createEliteLessonBoardV1({
  scene,
  mode = "hd",
  lessonTitle = null,
  canvasFactory = () => document.createElement("canvas")
} = {}) {
  if (!scene?.isScene) throw new TypeError("THREE.Scene required");
  if (mode !== "retro" && mode !== "hd") {
    throw new RangeError("Unsupported board mode");
  }

  const board = scene.getObjectByName("elite-blackboard");
  if (!board?.isMesh || Array.isArray(board.material)) {
    throw new Error("Elite blackboard mesh unavailable");
  }

  const material = board.material;
  const oldMap = material.map;
  const oldEmissiveMap = material.emissiveMap;
  const oldColor = material.color.clone();

  const canvas = canvasFactory();
  canvas.width = mode === "retro" ? 256 : 1024;
  canvas.height = mode === "retro" ? 128 : 512;

  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("2D canvas unavailable");

  const texture = new THREE.CanvasTexture(canvas);
  texture.name = "elite-lesson-board-v1";
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.magFilter = mode === "retro"
    ? THREE.NearestFilter : THREE.LinearFilter;
  texture.minFilter = mode === "retro"
    ? THREE.NearestMipmapNearestFilter
    : THREE.LinearMipmapLinearFilter;
  texture.generateMipmaps = true;

  let currentTitle = null;
  let disposed = false;

  function paint(raw) {
    const title = normalizeEliteLessonTitle(raw);
    if (title === currentTitle) return false;

    ctx.fillStyle = mode === "retro" ? "#203a2c" : "#245341";
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillStyle = mode === "retro" ? "#f0e5c6" : "#e4eee5";

    drawEliteLessonTitle(ctx, title, {
      mode,
      width: canvas.width,
      height: canvas.height
    });
    currentTitle = title;
    texture.needsUpdate = true;
    return true;
  }

  try {
    paint(lessonTitle);
  } catch (error) {
    texture.dispose();
    throw error;
  }

  material.map = texture;
  if (oldEmissiveMap) material.emissiveMap = texture;
  material.color.setHex(0xffffff);
  material.needsUpdate = true;

  return Object.freeze({
    setLessonTitle(next) {
      return disposed ? false : paint(next);
    },
    getSnapshot() {
      return Object.freeze({
        active: !disposed,
        title: currentTitle,
        mode
      });
    },
    dispose() {
      if (disposed) return;
      disposed = true;
      material.map = oldMap;
      material.emissiveMap = oldEmissiveMap;
      material.color.copy(oldColor);
      material.needsUpdate = true;
      texture.dispose();
    }
  });
}

export {
  FALLBACK_TITLE,
  normalizeEliteLessonTitle,
  resolveEliteLessonBoardTitle,
  createEliteLessonBoardV1
};
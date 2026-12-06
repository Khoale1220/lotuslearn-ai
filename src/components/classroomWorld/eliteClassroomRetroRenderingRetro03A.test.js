import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

import {
  ELITE_RENDER_LIMITS,
  ELITE_RETRO_RENDER_LIMITS,
  ELITE_RENDER_PROFILES,
  getEliteRenderProfile,
  getElitePreviewRenderSize,
  getEliteRetroRenderSize
} from "./eliteClassroomRenderBudgetE4.js";

test("Retro is the Elite default and HD remains explicit QA mode", () => {
  for (const search of [
    "",
    "?cwElitePreview=1",
    "?cwEliteRender=retro",
    "?cwEliteRender=unknown"
  ]) {
    assert.equal(
      getEliteRenderProfile(search),
      ELITE_RENDER_PROFILES.retro
    );
  }

  assert.equal(
    getEliteRenderProfile("?cwElitePreview=1&cwEliteRender=hd"),
    ELITE_RENDER_PROFILES.hd
  );

  assert.equal(ELITE_RENDER_PROFILES.retro.antialias, false);
  assert.equal(ELITE_RENDER_PROFILES.retro.imageRendering, "pixelated");

  assert.equal(ELITE_RENDER_PROFILES.hd.antialias, true);
  assert.equal(ELITE_RENDER_PROFILES.hd.imageRendering, "auto");

  assert.ok(Object.isFrozen(ELITE_RENDER_PROFILES));
  assert.ok(Object.isFrozen(ELITE_RENDER_PROFILES.retro));
  assert.ok(Object.isFrozen(ELITE_RENDER_PROFILES.hd));
});

test("HD and Retro budgets preserve their respective limits", () => {
  assert.deepEqual(ELITE_RENDER_LIMITS, {
    maxWidth: 1280,
    maxHeight: 720
  });

  assert.deepEqual(ELITE_RETRO_RENDER_LIMITS, {
    maxWidth: 640,
    maxHeight: 360
  });

  assert.deepEqual(
    getElitePreviewRenderSize(1920, 1080),
    { width: 1280, height: 720 }
  );

  assert.deepEqual(
    getEliteRetroRenderSize(1920, 1080),
    { width: 640, height: 360 }
  );

  assert.deepEqual(
    getEliteRetroRenderSize(3840, 2160),
    { width: 640, height: 360 }
  );

  assert.deepEqual(
    getEliteRetroRenderSize(320, 180),
    { width: 320, height: 180 }
  );
});

test("Retro size remains bounded for portrait and ultrawide displays", () => {
  const cases = [
    [800, 600],
    [720, 1280],
    [3440, 1440],
    [2560, 1080],
    [1, 10000],
    [10000, 1],
    [1, 1]
  ];

  for (const [width, height] of cases) {
    const result = getEliteRetroRenderSize(width, height);

    assert.ok(Number.isInteger(result.width));
    assert.ok(Number.isInteger(result.height));

    assert.ok(result.width >= 1 && result.width <= 640);
    assert.ok(result.height >= 1 && result.height <= 360);

    if (result.width > 1 && result.height > 1) {
      const scale = Math.min(1, 640 / width, 360 / height);

      assert.ok(Math.abs(result.width - width * scale) < 1.000001);
      assert.ok(Math.abs(result.height - height * scale) < 1.000001);
    }
  }

  assert.deepEqual(
    getEliteRetroRenderSize(800, 600),
    { width: 480, height: 360 }
  );
});

test("both budgets reject invalid viewport dimensions", () => {
  for (const size of [
    [0, 100],
    [-1, 100],
    [100, 0],
    [NaN, 100],
    [100, Infinity],
    [undefined, 100]
  ]) {
    assert.throws(() => getElitePreviewRenderSize(...size), RangeError);
    assert.throws(() => getEliteRetroRenderSize(...size), RangeError);
  }
});

test("maximum Retro drawing buffer uses 75 percent fewer pixels", () => {
  const hd = getElitePreviewRenderSize(1920, 1080);
  const retro = getEliteRetroRenderSize(1920, 1080);

  assert.equal(
    retro.width * retro.height,
    hd.width * hd.height / 4
  );
});

const source = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

test("Elite has one renderer and one direct scene render call", () => {
  assert.equal(
    (source.match(/new THREE\.WebGLRenderer\(/gu) ?? []).length,
    1
  );

  assert.equal(
    (source.match(/renderer\.render\(scene, camera\)/gu) ?? []).length,
    1
  );

  assert.ok(source.includes("renderer.setPixelRatio(1)"));
  assert.ok(source.includes("antialias: renderProfile.antialias"));
  assert.ok(source.includes("imageRendering: renderProfile.imageRendering"));
  assert.ok(source.includes("dataset.eliteRenderProfile = renderProfile.id"));
  assert.ok(source.includes("getEliteRenderProfile(window.location.search)"));

  assert.ok(!source.includes("renderer.setSize ="));
  assert.ok(!source.includes("new THREE.WebGLRenderTarget("));
});

test("actual Elite resize callback uses the selected profile without changing CSS size", () => {
  const match = source.match(
    /const resize = \(\) => \{[\s\S]*?\n      \};/u
  );

  assert.ok(match, "Actual resize callback required");

  for (const [profile, width, height, expectedWidth, expectedHeight] of [
    ["retro", 1920, 1080, 640, 360],
    ["hd", 1920, 1080, 1280, 720],
    ["retro", 800, 600, 480, 360],
    ["retro", 720, 1280, 202, 360],
    ["retro", 320, 180, 320, 180]
  ]) {
    const calls = [];
    let projectionUpdates = 0;

    const camera = {
      aspect: 1,
      updateProjectionMatrix() {
        projectionUpdates++;
      }
    };

    const renderer = {
      setSize(...args) {
        calls.push(args);
      }
    };

    runInNewContext(
      match[0] + "\nresize();",
      {
        host: {
          clientWidth: width,
          clientHeight: height
        },
        camera,
        renderer,
        renderProfile: ELITE_RENDER_PROFILES[profile],
        getElitePreviewRenderSize,
        getEliteRetroRenderSize
      },
      { timeout: 1000 }
    );

    assert.deepEqual(calls, [
      [expectedWidth, expectedHeight, false]
    ]);

    assert.equal(camera.aspect, width / height);
    assert.equal(projectionUpdates, 1);
  }
});

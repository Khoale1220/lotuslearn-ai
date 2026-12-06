import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

import {
  getEliteRenderProfile,
  getElitePreviewRenderSize,
  getEliteRetroRenderSize
} from "./eliteClassroomRenderBudgetE4.js";

const world = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

test("Elite HD renders small viewports natively", () => {
  assert.deepEqual(
    getElitePreviewRenderSize(960, 540),
    { width: 960, height: 540 }
  );

  assert.deepEqual(
    getElitePreviewRenderSize(320, 180),
    { width: 320, height: 180 }
  );
});

test("Elite HD caps full HD at 720p", () => {
  assert.deepEqual(
    getElitePreviewRenderSize(1920, 1080),
    { width: 1280, height: 720 }
  );
});

test("HD preserves aspect across viewport orientations", () => {
  for (const [w, h, expected] of [
    [1920, 1440, { width: 960, height: 720 }],
    [1080, 1920, { width: 405, height: 720 }],
    [2560, 1080, { width: 1280, height: 540 }]
  ]) {
    const result = getElitePreviewRenderSize(w, h);

    assert.deepEqual(result, expected);

    assert.ok(
      Math.abs(result.width / result.height - w / h) < 0.001
    );
  }
});

test("Both profiles reject invalid viewport dimensions", () => {
  for (const fn of [
    getElitePreviewRenderSize,
    getEliteRetroRenderSize
  ]) {
    for (const bad of [0, -2, NaN, Infinity, -Infinity]) {
      assert.throws(() => fn(bad, 720), RangeError);
      assert.throws(() => fn(1280, bad), RangeError);
    }
  }
});

test("Retro uses its current bounded pixelated profile", () => {
  const retro = getEliteRenderProfile("");

  assert.equal(retro.id, "retro");
  assert.equal(retro.antialias, false);
  assert.equal(retro.imageRendering, "pixelated");

  assert.deepEqual(
    getEliteRetroRenderSize(1920, 1080),
    { width: 640, height: 360 }
  );

  assert.deepEqual(
    getEliteRetroRenderSize(800, 600),
    { width: 480, height: 360 }
  );
});

test("Presentation mode cannot replace movement authority", () => {
  const hd = getEliteRenderProfile("?cwEliteRender=hd");

  assert.equal(hd.id, "hd");
  assert.equal(hd.antialias, true);
  assert.equal(hd.imageRendering, "auto");

  assert.match(world, /antialias: renderProfile\.antialias/);
  assert.match(world, /imageRendering: renderProfile\.imageRendering/);

  let previous = -1;

  for (const token of [
    "createThreeCameraMovementInput(keys)",
    "stepPlayerLocomotion({",
    "resolvePlayerCollision({",
    "resolveVelocityAfterCollision({"
  ]) {
    const current = world.indexOf(token, previous + 1);

    assert.ok(current > previous, token);

    previous = current;
  }
});

test("Actual viewport resize preserves render budget and camera aspect", () => {
  const actual = world.match(
    /const resize = \(\) => \{[\s\S]*?\n      \};/
  );

  assert.ok(actual);

  for (const [mode, w, h, expected] of [
    ["hd", 1200, 900, [960, 720, false]],
    ["hd", 1080, 1920, [405, 720, false]],
    ["hd", 1920, 1080, [1280, 720, false]],
    ["retro", 1920, 1080, [640, 360, false]],
    ["retro", 800, 600, [480, 360, false]]
  ]) {
    const calls = [];
    let updates = 0;

    const camera = {
      aspect: 1,
      updateProjectionMatrix() { updates++; }
    };

    runInNewContext(
      actual[0] + "\nresize();",
      {
        host: { clientWidth: w, clientHeight: h },
        renderer: {
          setSize(...args) { calls.push(args); }
        },
        camera,
        renderProfile: getEliteRenderProfile(
          "?cwEliteRender=" + mode
        ),
        getElitePreviewRenderSize,
        getEliteRetroRenderSize
      },
      { timeout: 1000 }
    );

    assert.deepEqual(calls, [expected]);
    assert.equal(camera.aspect, w / h);
    assert.equal(updates, 1);
  }
});

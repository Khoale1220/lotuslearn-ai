import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

import {
  createEliteClassroomVisualDetailsE5
} from "./eliteClassroomVisualDetailsE5.js";

const expectedColors = {
  "wall": 15783586,
  "lowerWall": 8426610,
  "floor": 12032630,
  "deskTop": 12024386,
  "chair": 6915947,
  "board": 2115381
};

const expectedHD = {
  "id": "hd",
  "colors": {
    "wall": 16053231,
    "lowerWall": 11055280,
    "floor": 13946819,
    "ceiling": 15855335,
    "deskTop": 15527143,
    "furnitureMetal": 9016471,
    "chair": 10931128,
    "board": 3435860,
    "noticeboard": 14071147,
    "door": 12104872,
    "windowTrim": 10594728,
    "windowHardware": 9345948,
    "shade": 15066074,
    "lightFrame": 9017239,
    "lightLens": 16775145,
    "lightEmissive": 16774110,
    "aircon": 14869988,
    "vent": 8622737
  },
  "lighting": {
    "sky": 15332607,
    "ground": 9669507,
    "hemisphereIntensity": 1.6,
    "sunColor": 16773849,
    "sunIntensity": 2,
    "exposure": 1
  }
};

test("polished retro colors preserve HD palette and exposure", () => {
  const retro = getEliteClassroomPalette("retro");
  const hd = getEliteClassroomPalette("hd");

  for (const [role, value] of Object.entries(expectedColors)) {
    assert.equal(retro.colors[role], value);
  }

  assert.deepEqual(
    JSON.parse(JSON.stringify(hd)),
    expectedHD
  );

  assert.equal(
    retro.lighting.exposure,
    0.96
  );

  assert.equal(
    retro.lighting.hemisphereIntensity,
    1.05
  );

  assert.equal(
    retro.lighting.sunIntensity,
    2.4
  );
});

function setup(mode = "retro") {
  return createEliteClassroomVisualDetailsE5({
    scene: new THREE.Scene(),
    palette: getEliteClassroomPalette(mode)
  });
}

function advance(owner, frames = 45) {
  for (let i = 0; i < frames; i++) {
    owner.updateShades(1 / 60);
  }
}

test("HUD phase code changes only when a phase changes", () => {
  const owner = setup();

  try {
    assert.equal(owner.getShadePhaseCode(), 0);

    owner.requestShadeToggle(0);

    assert.equal(owner.getShadePhaseCode(), 3);

    for (let i = 0; i < 20; i++) {
      owner.updateShades(1 / 60);
      assert.equal(owner.getShadePhaseCode(), 3);
    }

    advance(owner);

    assert.equal(owner.getShadePhaseCode(), 2);

    owner.requestShadeToggle(0);

    assert.equal(owner.getShadePhaseCode(), 1);

    advance(owner);

    assert.equal(owner.getShadePhaseCode(), 0);

    owner.setShadeOpenness(0, 0.5);

    assert.equal(owner.getShadePhaseCode(), 4);
  } finally {
    owner.dispose();
  }
});

test("HUD distinguishes simultaneous window phases", () => {
  const owner = setup();

  try {
    owner.setShadeOpenness(0, 0);
    owner.requestShadeToggle(1);

    assert.equal(
      owner.getShadePhaseCode(),
      2 + 3 * 5
    );

    owner.requestShadeToggle(2);

    assert.equal(
      owner.getShadePhaseCode(),
      2 + 3 * 5 + 3 * 25
    );

    advance(owner);

    assert.equal(
      owner.getShadePhaseCode(),
      2 + 2 * 5 + 2 * 25
    );
  } finally {
    owner.dispose();
  }
});

for (const mode of ["retro", "hd"]) {
  test(mode + ": reduced motion preserves shade geometry", () => {
    const owner = setup(mode);

    try {
      assert.equal(
        owner.requestShadeToggle(1, { reducedMotion: true }),
        0
      );

      assert.deepEqual(
        owner.getSnapshot().shadesOpen,
        [1, 0, 1]
      );

      assert.equal(owner.getShadePhaseCode(), 10);
      assert.equal(owner.updateShades(0.05), false);

      owner.requestShadeToggle(1, { reducedMotion: true });

      assert.deepEqual(
        owner.getSnapshot().shadesOpen,
        [1, 1, 1]
      );

      assert.equal(owner.getShadePhaseCode(), 0);
    } finally {
      owner.dispose();
    }
  });
}

test("reduced motion cancels an active transition", () => {
  const owner = setup();

  try {
    owner.requestShadeToggle(0);

    advance(owner, 10);

    assert.equal(
      owner.getShadeAnimationSnapshot()[0].active,
      true
    );

    owner.requestShadeToggle(0, { reducedMotion: true });

    assert.equal(owner.getSnapshot().shadesOpen[0], 1);
    assert.equal(owner.getShadePhaseCode(), 0);
    assert.equal(owner.updateShades(0.05), false);
  } finally {
    owner.dispose();
  }
});

test("production wiring preserves HUD and rendering authorities", () => {
  const source = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  assert.ok(source.includes("CLASSROOM WORLD"));
  assert.ok(!source.includes("ELITE CLASSROOM / GEOMETRY QA"));

  assert.ok(source.includes("{rosterStatus}"));
  assert.ok(source.includes("{shadeStatus}"));

  assert.ok(
    source.includes("prefers-reduced-motion: reduce")
  );

  assert.ok(
    source.includes("if (next !== lastShadePhaseCode)")
  );

  assert.equal(
    source.split("details?.updateShades(dt);").length - 1,
    1
  );

  assert.equal(
    source.split("wallClock?.update();").length - 1,
    1
  );

  assert.equal(
    source.split("requestAnimationFrame(tick)").length - 1,
    1
  );

  assert.ok(
    source.includes("renderer.outputColorSpace = THREE.SRGBColorSpace")
  );

  assert.ok(
    source.includes("createEliteCameraRelativeVelocity")
  );
});

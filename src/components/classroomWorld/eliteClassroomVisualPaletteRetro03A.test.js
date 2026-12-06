import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  ELITE_VISUAL_PALETTES,
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

import {
  createEliteClassroomRuntimePreview
} from "./eliteClassroomRuntimePreview.js";

import {
  createEliteClassroomVisualDetailsE5
} from "./eliteClassroomVisualDetailsE5.js";

test("both immutable palettes expose the same semantic roles", () => {
  const hd = getEliteClassroomPalette("hd");
  const retro = getEliteClassroomPalette("retro");

  assert.equal(getEliteClassroomPalette(), hd);
  assert.notEqual(hd, retro);

  assert.deepEqual(
    Object.keys(hd.colors).sort(),
    Object.keys(retro.colors).sort()
  );

  for (const profile of [hd, retro]) {
    assert.ok(Object.isFrozen(profile));
    assert.ok(Object.isFrozen(profile.colors));
    assert.ok(Object.isFrozen(profile.lighting));

    for (const color of Object.values(profile.colors)) {
      assert.ok(Number.isInteger(color));
      assert.ok(color >= 0 && color <= 0xffffff);
    }
  }

  assert.ok(Object.isFrozen(ELITE_VISUAL_PALETTES));
  assert.throws(() => getEliteClassroomPalette("unknown"), RangeError);
});

function setup(mode) {
  const scene = new THREE.Scene();

  const palette = getEliteClassroomPalette(mode);

  const runtime = createEliteClassroomRuntimePreview({
    scene,
    palette
  });

  const details = createEliteClassroomVisualDetailsE5({
    scene,
    palette
  });

  return {
    scene,
    palette,
    runtime,
    details,

    dispose() {
      details.dispose();
      runtime.dispose();
    }
  };
}

const roles = {
  "elite-floor": "floor",
  "elite-ceiling": "ceiling",
  "elite-blackboard": "board",
  "elite-noticeboard-1": "noticeboard",
  "elite-corridor-door-closed": "door",

  "elite-desktops": "deskTop",
  "elite-desk-legs": "furnitureMetal",
  "elite-chair-seats": "chair",
  "elite-chair-backs": "chair",
  "elite-chair-legs": "furnitureMetal",
  "elite-teacher-desk-top": "deskTop",

  "elite-lower-wall-paint": "lowerWall",
  "elite-window-mullions": "windowHardware",
  "elite-roller-shade-housings": "windowHardware",
  "elite-shade-0": "shade",

  "elite-ceiling-led-frames": "lightFrame",
  "elite-ceiling-led-lenses": "lightLens",
  "elite-wall-airconditioner": "aircon",
  "elite-wall-airconditioner-vent": "vent"
};

test("actual Elite materials use the selected semantic palette", () => {
  for (const mode of ["hd", "retro"]) {
    const s = setup(mode);

    try {
      for (const [name, role] of Object.entries(roles)) {
        const mesh = s.scene.getObjectByName(name);

        assert.ok(mesh?.isMesh, "Missing mesh: " + name);

        assert.equal(
          mesh.material.color.getHex(),
          s.palette.colors[role],
          mode + ": " + name
        );
      }

      const wall = s.scene.getObjectByName("elite-wall-front-0");

      assert.equal(
        wall.material.color.getHex(),
        s.palette.colors.wall
      );

      const led = s.scene.getObjectByName(
        "elite-ceiling-led-lenses"
      );

      assert.equal(
        led.material.emissive.getHex(),
        s.palette.colors.lightEmissive
      );
    } finally {
      s.dispose();
    }
  }
});

test("HD preserves the original material color and lighting constants", () => {
  const hd = getEliteClassroomPalette("hd");

  assert.equal(hd.colors.wall, 0xf4f3ef);
  assert.equal(hd.colors.floor, 0xd4cfc3);
  assert.equal(hd.colors.deskTop, 0xecece7);
  assert.equal(hd.colors.chair, 0xa6cbb8);
  assert.equal(hd.colors.board, 0x346d54);

  assert.deepEqual(hd.lighting, {
    sky: 0xe9f4ff,
    ground: 0x938b83,
    hemisphereIntensity: 1.6,
    sunColor: 0xfff2d9,
    sunIntensity: 2,
    exposure: 1
  });

  const scene = new THREE.Scene();
  const runtime = createEliteClassroomRuntimePreview({ scene });

  try {
    assert.equal(
      scene.getObjectByName("elite-floor").material.color.getHex(),
      hd.colors.floor
    );
  } finally {
    runtime.dispose();
  }
});

function spatialSignature(scene) {
  scene.updateMatrixWorld(true);

  const signature = [];

  scene.traverse(mesh => {
    if (!mesh.isMesh) return;
    if (mesh.userData.visualOnly === true) {
      assert.equal(mesh.userData.interactionExcluded, true);
      return;
    }

    signature.push({
      name: mesh.name,
      visible: mesh.visible,
      matrixWorld: [...mesh.matrixWorld.elements],

      positions: Array.from(
        mesh.geometry.attributes.position.array
      ),

      indices: mesh.geometry.index
        ? Array.from(mesh.geometry.index.array)
        : null,

      instances: mesh.isInstancedMesh
        ? Array.from(mesh.instanceMatrix.array)
        : null,

      castShadow: mesh.castShadow,
      receiveShadow: mesh.receiveShadow,

      excluded: mesh.userData.interactionExcluded,

      materialType: mesh.material.type,
      roughness: mesh.material.roughness,
      metalness: mesh.material.metalness,

      transparent: mesh.material.transparent,
      opacity: mesh.material.opacity,
      depthWrite: mesh.material.depthWrite,
      side: mesh.material.side
    });
  });

  return signature;
}

test("Retro and HD have identical spatial and material-behavior contracts", () => {
  const hd = setup("hd");
  const retro = setup("retro");

  try {
    const hdOnlyDetails = hd.scene.getObjectByName(
      "elite-furniture-hd-joints-and-rails"
    );
    assert.ok(hdOnlyDetails?.isInstancedMesh);
    assert.equal(hdOnlyDetails.userData.visualOnly, true);
    assert.equal(hdOnlyDetails.userData.interactionExcluded, true);
    assert.deepEqual(
      spatialSignature(retro.scene),
      spatialSignature(hd.scene)
    );

    assert.equal(retro.runtime.getSnapshot().deskCount, 15);
    assert.equal(retro.runtime.getSnapshot().chairCount, 30);

    const glass = retro.scene.getObjectByName("elite-glass-0");

    assert.equal(glass.material.transparent, true);
    assert.equal(glass.material.opacity, 0.13);
    assert.equal(glass.material.depthWrite, false);

    const countMaterials = scene => {
      const materials = new Set();

      scene.traverse(mesh => {
        if (mesh.isMesh && mesh.userData.visualOnly !== true) {
          materials.add(mesh.material);
        }
      });

      return materials.size;
    };

    assert.equal(
      countMaterials(retro.scene),
      countMaterials(hd.scene)
    );
  } finally {
    retro.dispose();
    hd.dispose();
  }

  assert.equal(hd.scene.children.length, 0);
  assert.equal(retro.scene.children.length, 0);
});

test("Retro shades retain all existing openness controls", () => {
  const s = setup("retro");

  try {
    for (let index = 0; index < 3; index++) {
      const shade = s.scene.getObjectByName(
        "elite-shade-" + index
      );

      s.details.setShadeOpenness(index, 0);
      assert.equal(shade.visible, true);

      s.details.setShadeOpenness(index, 1);
      assert.equal(shade.visible, false);
    }
  } finally {
    s.dispose();
  }
});

test("Elite preview selects one palette before scene construction", () => {
  const source = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  assert.ok(source.includes(
    "const palette = getEliteClassroomPalette(renderProfile.id);"
  ));

  assert.ok(source.includes(
    "createEliteClassroomRuntimePreview({ scene, palette })"
  ));

  assert.ok(source.includes(
    "createEliteClassroomVisualDetailsE5({ scene, palette })"
  ));

  assert.ok(source.includes(
    "renderer.toneMappingExposure = palette.lighting.exposure;"
  ));

  assert.ok(source.includes("palette.lighting.hemisphereIntensity"));
  assert.ok(source.includes("palette.lighting.sunIntensity"));
  assert.ok(source.includes("sun.position.set(-6, 10, 4)"));

  assert.equal(
    (source.match(/new THREE\.WebGLRenderer\(/gu) ?? []).length,
    1
  );

  assert.equal(
    (source.match(/renderer\.render\(scene, camera\)/gu) ?? []).length,
    1
  );
});

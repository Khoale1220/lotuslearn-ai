import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import { getEliteClassroomPalette } from "./eliteClassroomVisualPalette.js";
import { createEliteClassroomVisualDetailsE5 } from "./eliteClassroomVisualDetailsE5.js";
import { createEliteClassroomRuntimePreview } from "./eliteClassroomRuntimePreview.js";
import { createEliteClassroomDoorInteraction } from "./eliteClassroomDoorInteraction.js";

const frameName = "elite-hd-window-door-microtrim";
const seamName = "elite-hd-shade-housing-seams";

function fixture(mode) {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette(mode);
  const details = createEliteClassroomVisualDetailsE5({
    scene, palette
  });

  return { scene, palette, details };
}

function near(actual, expected, tolerance = 1e-6) {
  assert.ok(
    Math.abs(actual - expected) <= tolerance,
    `${actual} differs from ${expected}`
  );
}

test("HF05B retro preserves existing architectural profile", () => {
  const { scene, details } = fixture("retro");

  try {
    assert.equal(details.getSnapshot().glassCount, 3);
    assert.equal(details.getSnapshot().shadeCount, 3);

    assert.equal(
      details.root.getObjectByName(frameName),
      undefined
    );

    assert.equal(
      details.root.getObjectByName(seamName),
      undefined
    );

    const shade = details.root.getObjectByName("elite-shade-0");

    assert.equal(shade.material.normalMap, null);
    assert.equal(scene.children.includes(details.root), true);
  } finally {
    details.dispose();
  }

  assert.equal(scene.children.length, 0);
});

test("HF05B HD adds two non-pickable detail layers", () => {
  const { details } = fixture("hd");

  try {
    const frame = details.root.getObjectByName(frameName);
    const seam = details.root.getObjectByName(seamName);

    assert.equal(frame?.isInstancedMesh, true);
    assert.equal(seam?.isInstancedMesh, true);

    assert.equal(frame.count, 15);
    assert.equal(seam.count, 6);

    const originalFrame = details.root.getObjectByName(
      "elite-window-mullions"
    );

    assert.equal(frame.material, originalFrame.material);

    for (const mesh of [frame, seam]) {
      assert.equal(mesh.userData.visualOnly, true);
      assert.equal(mesh.userData.interactionExcluded, true);
      assert.equal(mesh.castShadow, false);
      assert.equal(mesh.receiveShadow, false);

      const hits = [];
      mesh.raycast(new THREE.Raycaster(), hits);
      assert.deepEqual(hits, []);
    }
  } finally {
    details.dispose();
  }
});

test("HF05B HD fabric normal is deterministic", () => {
  const first = fixture("hd");
  const second = fixture("hd");

  try {
    const mapA = first.details.root
      .getObjectByName("elite-shade-0").material.normalMap;

    const mapB = second.details.root
      .getObjectByName("elite-shade-0").material.normalMap;

    assert.equal(mapA?.isDataTexture, true);
    assert.equal(mapA.image.width, 64);
    assert.equal(mapA.image.height, 64);
    assert.equal(mapA.repeat.x, 6);
    assert.equal(mapA.repeat.y, 10);
    assert.equal(mapA.wrapS, THREE.RepeatWrapping);
    assert.equal(mapA.wrapT, THREE.RepeatWrapping);
    assert.equal(mapA.colorSpace, THREE.NoColorSpace);

    assert.deepEqual(mapA.image.data, mapB.image.data);
    assert.notEqual(mapA, mapB);

    const pixels = mapA.image.data;
    let varyingPixels = 0;

    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] !== 128 || pixels[i + 1] !== 128) {
        varyingPixels++;
      }
      assert.equal(pixels[i + 3], 255);
    }

    assert.ok(varyingPixels > 100);
  } finally {
    first.details.dispose();
    second.details.dispose();
  }
});

test("HF05B canonical window and shade geometry remains stable", () => {
  const retro = fixture("retro");
  const hd = fixture("hd");

  try {
    for (const name of [
      "elite-glass-0",
      "elite-glass-1",
      "elite-glass-2",
      "elite-shade-0",
      "elite-shade-1",
      "elite-shade-2",
      "elite-window-mullions",
      "elite-roller-shade-housings"
    ]) {
      const before = retro.details.root.getObjectByName(name);
      const after = hd.details.root.getObjectByName(name);

      assert.ok(before && after, name);

      assert.deepEqual(
        before.position.toArray(), after.position.toArray()
      );

      assert.deepEqual(
        before.scale.toArray(), after.scale.toArray()
      );

      assert.deepEqual(
        before.geometry.parameters, after.geometry.parameters
      );

      if (before.isInstancedMesh) {
        assert.deepEqual(
          Array.from(before.instanceMatrix.array),
          Array.from(after.instanceMatrix.array)
        );
      }
    }
  } finally {
    retro.details.dispose();
    hd.details.dispose();
  }
});

test("HF05B shade animation timing and delta cap remain stable", () => {
  const { details } = fixture("hd");

  try {
    assert.deepEqual(
      details.getSnapshot().shadesOpen, [1, 1, 1]
    );

    assert.equal(details.requestShadeToggle(0), 0);

    for (let i = 0; i < 15; i++) {
      details.updateShades(0.05);
    }

    near(
      details.getShadeAnimationSnapshot()[0].current,
      0
    );

    assert.equal(
      details.getShadeAnimationSnapshot()[0].phase,
      "closed"
    );

    assert.equal(details.requestShadeToggle(0), 1);

    details.updateShades(1);

    const current = details.getShadeAnimationSnapshot()[0].current;

    assert.ok(current > 0 && current < 0.1);

    assert.throws(() => details.updateShades(-1), RangeError);
    assert.throws(() => details.updateShades(NaN), RangeError);
  } finally {
    details.dispose();
  }
});

test("HF05B HD door interaction remains unchanged", () => {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette("hd");

  const runtime = createEliteClassroomRuntimePreview({
    scene, palette
  });

  let door = null;
  let details = null;

  try {
    door = createEliteClassroomDoorInteraction({
      scene, palette
    });

    const leaf = scene.getObjectByName(
      "elite-corridor-door-closed"
    );

    assert.ok(leaf?.isMesh);

    const camera = new THREE.PerspectiveCamera(
      56, 1, 0.1, 100
    );

    camera.position.set(2.5, 1.5, 2.7);
    camera.lookAt(3.55, 1.5, 2.7);
    camera.updateMatrixWorld(true);

    const before = door.canInteract(camera);

    details = createEliteClassroomVisualDetailsE5({
      scene, palette
    });

    assert.equal(door.canInteract(camera), before);
    assert.equal(door.update(0.05), null);

    assert.equal(
      scene.getObjectByName("elite-corridor-door-closed"),
      leaf
    );
  } finally {
    door?.dispose();
    details?.dispose();
    runtime.dispose();
  }
});

test("HF05B owned resources dispose exactly once", () => {
  const { scene, details } = fixture("hd");

  const frame = details.root.getObjectByName(frameName);
  const shade = details.root.getObjectByName("elite-shade-0");

  const normal = shade.material.normalMap;

  const counts = {
    geometry: 0,
    material: 0,
    normal: 0
  };

  frame.geometry.addEventListener("dispose", () => {
    counts.geometry++;
  });

  frame.material.addEventListener("dispose", () => {
    counts.material++;
  });

  normal.addEventListener("dispose", () => {
    counts.normal++;
  });

  details.dispose();
  details.dispose();

  assert.deepEqual(counts, {
    geometry: 1,
    material: 1,
    normal: 1
  });

  assert.equal(scene.children.length, 0);
  assert.equal(details.getSnapshot().disposed, true);
});
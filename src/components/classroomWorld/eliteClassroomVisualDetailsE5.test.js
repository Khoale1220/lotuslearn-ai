import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  createEliteClassroomVisualDetailsE5
} from "./eliteClassroomVisualDetailsE5.js";

import {
  createEliteClassroomWallShell
} from "./eliteClassroomWallShell.js";

import {
  createEliteClassroomRuntimePreview
} from "./eliteClassroomRuntimePreview.js";

test("E5 creates glass, shades and ceiling lights", () => {
  const scene = new THREE.Scene();
  const details = createEliteClassroomVisualDetailsE5({ scene });

  try {
    const snapshot = details.getSnapshot();

    assert.equal(snapshot.glassCount, 3);
    assert.equal(snapshot.shadeCount, 3);
    assert.equal(snapshot.ceilingLights, 6);
    assert.ok(snapshot.wallBandSegments > 0);
    assert.deepEqual(snapshot.shadesOpen, [1, 1, 1]);

    const lights = details.root.getObjectByName(
      "elite-ceiling-led-lenses"
    );
    assert.equal(lights.count, 6);

    const glass = details.root.getObjectByName("elite-glass-1");
    assert.equal(glass.material.transparent, true);
    assert.equal(glass.material.depthWrite, false);
    assert.ok(glass.material.opacity < 0.2);
  } finally {
    details.dispose();
  }
});

test("Window shades block view only when closed", () => {
  const scene = new THREE.Scene();
  const walls = createEliteClassroomWallShell({ scene });
  const details = createEliteClassroomVisualDetailsE5({ scene });

  try {
    const shade = details.root.getObjectByName("elite-shade-1");

    function rays() {
      scene.updateMatrixWorld(true);

      const activeShades = [0, 1, 2]
        .map(i => details.root.getObjectByName(`elite-shade-${i}`))
        .filter(object => object.visible);

      return new THREE.Raycaster(
        new THREE.Vector3(0, 1.8, 0),
        new THREE.Vector3(-1, 0, 0),
        0,
        10
      ).intersectObjects(
        [...walls.root.children, ...activeShades],
        false
      );
    }

    assert.equal(shade.visible, false);
    assert.equal(rays().length, 0);

    assert.equal(details.toggleShade(1), 0);
    assert.equal(shade.visible, true);
    assert.equal(rays()[0].object, shade);

    assert.equal(details.toggleShade(1), 1);
    assert.equal(shade.visible, false);
    assert.equal(rays().length, 0);

    assert.throws(() => details.toggleShade(3), RangeError);
    assert.throws(
      () => details.setShadeOpenness(0, 2),
      RangeError
    );
  } finally {
    details.dispose();
    walls.dispose();
  }
});

test("Lower wall paint does not cover corridor doorway", () => {
  const scene = new THREE.Scene();
  const details = createEliteClassroomVisualDetailsE5({ scene });

  try {
    scene.updateMatrixWorld(true);

    const paint = details.root.getObjectByName(
      "elite-lower-wall-paint"
    );

    const ray = new THREE.Raycaster(
      new THREE.Vector3(0, 0.7, 2.7),
      new THREE.Vector3(1, 0, 0),
      0,
      8
    );

    assert.equal(
      ray.intersectObject(paint, false).length,
      0
    );
  } finally {
    details.dispose();
  }
});

test("Owned GPU resources dispose only once", () => {
  const scene = new THREE.Scene();
  const details = createEliteClassroomVisualDetailsE5({ scene });
  const glass = details.root.getObjectByName("elite-glass-0");

  let geometryDisposals = 0;
  let materialDisposals = 0;

  glass.geometry.addEventListener(
    "dispose",
    () => geometryDisposals++
  );

  glass.material.addEventListener(
    "dispose",
    () => materialDisposals++
  );

  details.dispose();
  details.dispose();

  assert.equal(geometryDisposals, 1);
  assert.equal(materialDisposals, 1);
  assert.equal(scene.children.length, 0);
  assert.equal(details.getSnapshot().disposed, true);
});

test("E5 respects the E4 static mesh budget", () => {
  const scene = new THREE.Scene();
  const preview = createEliteClassroomRuntimePreview({ scene });
  const details = createEliteClassroomVisualDetailsE5({ scene });

  try {
    let meshes = 0;

    scene.traverse(object => {
      if (object.isMesh) meshes++;
    });

    assert.ok(
      meshes <= 70,
      `Too many renderable meshes: ${meshes}`
    );
  } finally {
    details.dispose();
    preview.dispose();
  }
});

test("Invalid scene is rejected", () => {
  assert.throws(
    () => createEliteClassroomVisualDetailsE5({
      scene: null
    }),
    TypeError
  );
});
import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  createEliteClassroomRuntimePreview
} from "./eliteClassroomRuntimePreview.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

import {
  ELITE_CLASSROOM_GEOMETRY as room
} from "./eliteClassroomGeometry.js";

function close(a, b) {
  assert.ok(Math.abs(a - b) < 1e-6, a + " vs " + b);
}

test("Elite ceiling fully covers the room in both profiles", t => {
  const results = [];

  for (const mode of ["retro", "hd"]) {
    const scene = new THREE.Scene();

    const runtime = createEliteClassroomRuntimePreview({
      scene,
      palette: getEliteClassroomPalette(mode)
    });

    t.after(() => runtime.dispose());

    const mesh = scene.getObjectByName("elite-ceiling");

    assert.ok(mesh?.isMesh);

    const bounds = new THREE.Box3().setFromObject(mesh);

    close(bounds.min.x, -room.width / 2);
    close(bounds.max.x, room.width / 2);
    close(bounds.min.z, -room.depth / 2);
    close(bounds.max.z, room.depth / 2);
    close(bounds.min.y, room.height);
    close(bounds.max.y, room.height + 0.09);

    assert.equal(mesh.userData.interactionExcluded, true);
    assert.equal(mesh.receiveShadow, true);
    assert.equal(mesh.castShadow, true);

    // Upward rays across the ceiling footprint.
    const ray = new THREE.Raycaster();

    for (const x of [-3, -1.5, 0, 1.5, 3]) {
      for (const z of [-4, -2, 0, 2, 4]) {
        ray.set(
          new THREE.Vector3(x, room.height - 0.2, z),
          new THREE.Vector3(0, 1, 0)
        );

        const hits = ray.intersectObject(mesh, false);

        assert.ok(hits.length > 0, x + ":" + z);
        close(hits[0].point.y, room.height);
      }
    }

    results.push({
      position: mesh.position.toArray(),
      geometry: { ...mesh.geometry.parameters }
    });
  }

  assert.deepEqual(results[0], results[1]);
});

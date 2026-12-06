import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

import {
  createEliteClassroomRuntimePreview
} from "./eliteClassroomRuntimePreview.js";

import {
  ELITE_CLASSROOM_GEOMETRY as room,
  getWallSegments,
  isWallSolidAt
} from "./eliteClassroomGeometry.js";

test("Both Elite palettes contain deterministic valid RGB roles", () => {
  for (const mode of ["retro", "hd"]) {
    const a = getEliteClassroomPalette(mode);
    const b = getEliteClassroomPalette(mode);

    assert.equal(a.id, mode);
    assert.deepEqual(a.colors, b.colors);

    const colors = Object.values(a.colors);

    assert.ok(colors.length >= 10);

    for (const color of colors) {
      assert.ok(Number.isInteger(color));
      assert.ok(color >= 0 && color <= 0xffffff);
    }
  }
});

test("Canonical room surfaces use owned physical materials", t => {
  for (const mode of ["retro", "hd"]) {
    const scene = new THREE.Scene();

    const palette = getEliteClassroomPalette(mode);

    const runtime = createEliteClassroomRuntimePreview({
      scene, palette
    });

    t.after(() => runtime.dispose());

    const walls = runtime.wallShell.root.children;

    assert.ok(walls.length > 4);

    for (const wall of walls) {
      assert.equal(wall.material.isMeshStandardMaterial, true);
      assert.equal(wall.material, walls[0].material);
      assert.equal(wall.material.color.getHex(), palette.colors.wall);
      assert.equal(wall.material.roughness, 0.94);
      assert.equal(wall.material.metalness, 0);
    }

    const names = [
      "elite-floor",
      "elite-ceiling",
      "elite-blackboard"
    ];

    const materials = names.map(name => {
      const mesh = scene.getObjectByName(name);

      assert.ok(mesh?.isMesh);
      assert.equal(mesh.material.isMeshStandardMaterial, true);
      assert.equal(mesh.material.roughness, 0.87);
      assert.equal(mesh.material.metalness, 0);

      return mesh.material;
    });

    materials.push(walls[0].material);

    assert.equal(new Set(materials).size, 4);

    const disposed = new Map(
      materials.map(material => [material, 0])
    );

    for (const material of materials) {
      material.addEventListener("dispose", () => {
        disposed.set(material, disposed.get(material) + 1);
      });
    }

    runtime.dispose();
    runtime.dispose();

    for (const count of disposed.values()) {
      assert.equal(count, 1);
    }

    assert.equal(scene.children.length, 0);
  }
});

test("Three non-overlapping windows preserve solid wall boundaries", () => {
  const windows = room.openings
    .filter(x => x.kind === "window")
    .sort((a, b) => a.center - b.center);

  assert.equal(windows.length, 3);
  assert.equal(new Set(windows.map(x => x.id)).size, 3);

  for (let i = 0; i < windows.length; i++) {
    const w = windows[i];

    assert.equal(w.wall, "left");
    assert.equal(w.view, "ocean");
    assert.equal(w.width, 1.45);
    assert.equal(w.height, 1.55);

    assert.ok(w.center - w.width / 2 > -room.depth / 2);
    assert.ok(w.center + w.width / 2 < room.depth / 2);

    if (i > 0) {
      const previous = windows[i - 1];

      assert.ok(
        previous.center + previous.width / 2 <
        w.center - w.width / 2
      );
    }

    const centerY = w.sill + w.height / 2;

    assert.equal(isWallSolidAt("left", w.center, centerY), false);
    assert.equal(isWallSolidAt("left", w.center, w.sill / 2), true);

    assert.equal(
      isWallSolidAt(
        "left",
        w.center,
        (w.sill + w.height + room.height) / 2
      ),
      true
    );

    const segments = getWallSegments("left");

    for (const segment of segments) {
      const z0 = segment.position.z - segment.size.z / 2;
      const z1 = segment.position.z + segment.size.z / 2;
      const y0 = segment.position.y - segment.size.y / 2;
      const y1 = segment.position.y + segment.size.y / 2;

      const zOverlap = Math.min(
        z1, w.center + w.width / 2
      ) - Math.max(
        z0, w.center - w.width / 2
      );

      const yOverlap = Math.min(
        y1, w.sill + w.height
      ) - Math.max(y0, w.sill);

      assert.ok(zOverlap <= 1e-8 || yOverlap <= 1e-8);
    }
  }
});

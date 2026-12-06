import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  createEliteClassroomRuntimePreview
} from "./eliteClassroomRuntimePreview.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

function fixture(t, mode = "hd") {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette(mode);

  const runtime = createEliteClassroomRuntimePreview({
    scene, palette
  });

  t.after(() => runtime.dispose());

  const floor = scene.getObjectByName("elite-floor");

  assert.ok(floor?.isMesh);
  if (mode === "hd") {
    assert.equal(floor.material.map, null);
  } else {
    assert.equal(mode, "retro");
    assert.ok(floor.material.map?.isTexture);
  }

  return {
    scene, palette, runtime,
    floor,
    material: floor.material,
    texture: floor.material.map
  };
}

test("Elite HD and Retro retain distinct canonical floor palettes", t => {
  const hd = fixture(t, "hd");
  const retro = fixture(t, "retro");

  assert.equal(hd.material.color.getHex(), 0xd4cfc3);
  assert.equal(retro.material.color.getHex(), 0xb79a76);

  for (const s of [hd, retro]) {
    assert.equal(
      s.material.color.getHex(),
      s.palette.colors.floor
    );

    assert.equal(s.material.roughness, 0.87);
    assert.equal(s.material.metalness, 0);

    assert.equal(s.floor.receiveShadow, true);
    assert.equal(s.floor.castShadow, false);

    assert.equal(s.floor.userData.interactionExcluded, true);
    if (s.palette.id === "hd") {
      assert.equal(s.texture, null);
    } else {
      assert.ok(s.texture?.isTexture);
    }
  }
});

test("Floor resources are independently owned and disposed once", t => {
  const a = fixture(t, "retro");
  const b = fixture(t, "retro");

  const resources = [
    a.floor.geometry,
    a.material,
    a.texture
  ];

  const counts = new Map();

  for (const resource of resources) {
    counts.set(resource, 0);

    resource.addEventListener("dispose", () => {
      counts.set(resource, counts.get(resource) + 1);
    });
  }

  assert.notEqual(a.floor.geometry, b.floor.geometry);
  assert.notEqual(a.material, b.material);
  assert.notEqual(a.texture, b.texture);

  a.runtime.dispose();
  a.runtime.dispose();

  for (const count of counts.values()) {
    assert.equal(count, 1);
  }

  assert.equal(a.scene.children.length, 0);

  assert.equal(
    b.scene.getObjectByName("elite-floor"),
    b.floor
  );

  assert.equal(b.material.map, b.texture);

  const hd = fixture(t, "hd");
  const hdOther = fixture(t, "hd");

  assert.equal(hd.texture, null);
  assert.equal(hdOther.texture, null);

  assert.notEqual(
    hd.floor.geometry,
    hdOther.floor.geometry
  );

  assert.notEqual(
    hd.material,
    hdOther.material
  );

  let hdGeometryDisposals = 0;
  let hdMaterialDisposals = 0;
  let otherMaterialDisposals = 0;

  hd.floor.geometry.addEventListener("dispose", () => {
    hdGeometryDisposals++;
  });

  hd.material.addEventListener("dispose", () => {
    hdMaterialDisposals++;
  });

  hdOther.material.addEventListener("dispose", () => {
    otherMaterialDisposals++;
  });

  hd.runtime.dispose();
  hd.runtime.dispose();

  assert.equal(hdGeometryDisposals, 1);
  assert.equal(hdMaterialDisposals, 1);
  assert.equal(otherMaterialDisposals, 0);

  assert.equal(hd.scene.children.length, 0);

  assert.equal(
    hdOther.scene.getObjectByName("elite-floor"),
    hdOther.floor
  );
});

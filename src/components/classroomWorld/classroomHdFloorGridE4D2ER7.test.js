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

test("Elite HD floor preserves canonical dimensions and UV coverage", t => {
  const hd = fixture(t, "hd");
  const retro = fixture(t, "retro");

  for (const s of [hd, retro]) {
    const p = s.floor.geometry.parameters;

    assert.deepEqual(
      [p.width, p.height, p.depth],
      [7.2, 0.10, 8.8]
    );

    assert.deepEqual(
      s.floor.position.toArray(),
      [0, -0.055, 0]
    );

    const uv = s.floor.geometry.getAttribute("uv");

    assert.ok(uv);
    assert.equal(
      uv.count,
      s.floor.geometry.getAttribute("position").count
    );

    const u = [];
    const v = [];

    for (let i = 0; i < uv.count; i++) {
      u.push(uv.getX(i));
      v.push(uv.getY(i));
    }

    assert.equal(Math.min(...u), 0);
    assert.equal(Math.max(...u), 1);
    assert.equal(Math.min(...v), 0);
    assert.equal(Math.max(...v), 1);

    if (s.palette.id === "hd") {
      assert.equal(s.texture, null);
    } else {
      assert.ok(
        s.texture.repeat.toArray().every(
          x => Number.isFinite(x) && x > 0
        )
      );
    }
  }
});

test("Retro floor texture has deterministic nonuniform pixel data", t => {
  const a = fixture(t, "retro");
  const b = fixture(t, "retro");

  const first = a.texture.image;
  const second = b.texture.image;

  assert.ok(first && second);

  assert.ok(Number.isInteger(first.width) && first.width > 0);
  assert.ok(Number.isInteger(first.height) && first.height > 0);

  assert.equal(first.width, second.width);
  assert.equal(first.height, second.height);

  assert.ok(
    ArrayBuffer.isView(first.data),
    "Readable texture pixel data required for this contract"
  );

  assert.ok(ArrayBuffer.isView(second.data));

  assert.notEqual(a.texture, b.texture);
  assert.notEqual(first.data, second.data);

  assert.deepEqual(first.data, second.data);

  const stride = first.data.length / (first.width * first.height);

  assert.ok(Number.isInteger(stride) && stride > 0);

  let different = false;

  for (let i = stride; i < first.data.length; i++) {
    if (first.data[i] !== first.data[i % stride]) {
      different = true;
      break;
    }
  }

  assert.equal(different, true, "Floor texture must not be uniform");

  for (const key of [
    "wrapS", "wrapT", "minFilter", "magFilter",
    "generateMipmaps", "colorSpace"
  ]) {
    assert.equal(a.texture[key], b.texture[key], key);
  }

  assert.deepEqual(
    a.texture.repeat.toArray(),
    b.texture.repeat.toArray()
  );
});

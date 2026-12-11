import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  createEliteLessonBoardV1,
  normalizeEliteLessonTitle,
  isEliteLessonBoardEnabled
} from "./eliteClassroomLessonBoardV1.js";

function makeFixture(mode) {
  const scene = new THREE.Scene();
  const oldMap = new THREE.Texture();
  const oldEmissiveMap = new THREE.Texture();

  const material = new THREE.MeshStandardMaterial({
    color: 0x356b49,
    map: oldMap,
    emissiveMap: oldEmissiveMap
  });

  const geometry = new THREE.BoxGeometry(3, 1, 0.05);
  const mesh = new THREE.Mesh(geometry, material);
  mesh.name = "elite-blackboard";
  scene.add(mesh);

  const drawn = [];

  const canvasFactory = () => ({
    width: 0,
    height: 0,
    getContext: kind => {
      assert.equal(kind, "2d");
      return {
        fillRect() {},
        fillText(value) { drawn.push(value); },
        measureText(value) {
          return { width: [...value].length * 14 };
        }
      };
    }
  });

  return {
    scene,
    material,
    geometry,
    oldMap,
    oldEmissiveMap,
    drawn,
    canvasFactory,
    mode
  };
}

test("dynamic title updates reuse texture in Retro and HD", () => {
  for (const mode of ["retro", "hd"]) {
    const f = makeFixture(mode);

    const board = createEliteLessonBoardV1({
      scene: f.scene,
      mode,
      lessonTitle: "Unit 1",
      canvasFactory: f.canvasFactory
    });

    const texture = f.material.map;
    assert.equal(texture.isCanvasTexture, true);
    assert.equal(board.getSnapshot().title, "Unit 1");

    const v0 = texture.version;

    assert.equal(board.setLessonTitle(" Unit   2 "), true);
    assert.equal(board.getSnapshot().title, "Unit 2");
    assert.equal(f.material.map, texture);
    assert.equal(texture.version, v0 + 1);

    assert.equal(board.setLessonTitle("Unit 2"), false);
    assert.equal(texture.version, v0 + 1);

    assert.equal(board.setLessonTitle(null), true);
    assert.equal(board.getSnapshot().title, "CLASSROOM WORLD");
    assert.equal(f.drawn.at(-1), "CLASSROOM WORLD");

    const reused = f.material.map;

    for (let i = 0; i < 40; i++) {
      assert.equal(board.setLessonTitle("Lesson " + i), true);
      assert.equal(f.material.map, reused);
    }

    assert.equal(board.getSnapshot().title, "Lesson 39");

    let disposeCount = 0;
    texture.addEventListener("dispose", () => {
      disposeCount++;
    });

    board.dispose();
    board.dispose();

    assert.equal(disposeCount, 1);
    assert.equal(f.material.map, f.oldMap);
    assert.equal(f.material.emissiveMap, f.oldEmissiveMap);
    assert.equal(f.material.color.getHex(), 0x356b49);
    assert.equal(board.getSnapshot().active, false);
    assert.equal(board.setLessonTitle("Late update"), false);
    assert.equal(f.material.map, f.oldMap);

    f.geometry.dispose();
    f.material.dispose();
    f.oldMap.dispose();
    f.oldEmissiveMap.dispose();
  }
});

test("normalization avoids unsafe control characters", () => {
  assert.equal(
    normalizeEliteLessonTitle("  Grade 10   English  "),
    "Grade 10 English"
  );

  assert.equal(
    normalizeEliteLessonTitle("A\u202EB"),
    "AB"
  );

  assert.equal(
    normalizeEliteLessonTitle({ title: "private" }),
    "CLASSROOM WORLD"
  );

  assert.equal(
    [...normalizeEliteLessonTitle("Z".repeat(100))].length,
    72
  );
});

test("React source wiring tracks lessonTitle changes", () => {
  const app = readFileSync(
    new URL("../../App.jsx", import.meta.url),
    "utf8"
  );

  const world = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  assert.ok(
    app.includes(
      "lessonTitle={activeAnalysis?.context?.lessonTitle ?? null}"
    ),
    "App must pass the current analysis lesson title"
  );

  assert.match(
    world,
    /lessonBoardRef\.current\s*=\s*createEliteLessonBoardV1/
  );

  assert.match(
    world,
    /useEffect\(\(\)\s*=>\s*\{\s*lessonBoardRef\.current\?\.setLessonTitle\(\s*resolveEliteLessonBoardTitle\(\{\s*lessonTitle,\s*lessonBoardTitle\s*\}\)\s*\);\s*\},\s*\[lessonTitle,\s*lessonBoardTitle\]\);/
  );

  assert.match(
    world,
    /lessonBoardRef\.current\?\.dispose\(\)/
  );

  assert.match(
    world,
    /cwLessonBoardV1/
  );
});

test("E8F default activation enables board without a flag", () => {
  for (const search of ["", "?cwElitePreview=1", "?cwEliteRender=hd"]) {
    const flag = new URLSearchParams(search).get("cwLessonBoardV1");
    assert.equal(isEliteLessonBoardEnabled(flag), true);
  }
});

test("E8F default activation preserves explicit compatibility controls", () => {
  assert.equal(isEliteLessonBoardEnabled("1"), true);
  assert.equal(isEliteLessonBoardEnabled("0"), false);

  for (const invalid of ["", "true", "false", "2", "01", " 1 "]) {
    assert.equal(isEliteLessonBoardEnabled(invalid), false);
  }
});

test("E8F default activation is wired to the real classroom mount", () => {
  const world = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  assert.match(
    world,
    /const lessonBoardFlag\s*=\s*new URLSearchParams\(window\.location\.search\)\s*\.get\("cwLessonBoardV1"\);/
  );

  assert.match(
    world,
    /if\s*\(isEliteLessonBoardEnabled\(lessonBoardFlag\)\)\s*\{\s*lessonBoardRef\.current\s*=\s*createEliteLessonBoardV1/
  );
});

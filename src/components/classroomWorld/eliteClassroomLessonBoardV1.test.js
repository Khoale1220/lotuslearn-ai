import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";
import {
  normalizeEliteLessonTitle,
  createEliteLessonBoardV1
} from "./eliteClassroomLessonBoardV1.js";

test("lesson title normalization and fallback", () => {
  assert.equal(normalizeEliteLessonTitle(null), "CLASSROOM WORLD");
  assert.equal(normalizeEliteLessonTitle("   "), "CLASSROOM WORLD");
  assert.equal(
    normalizeEliteLessonTitle("  Unit  2\nGrammar  "),
    "Unit 2 Grammar"
  );
  assert.equal(normalizeEliteLessonTitle("a".repeat(100)).length, 72);
});

test("board content updates and restores in retro and HD", () => {
  for (const mode of ["retro", "hd"]) {
    const scene = new THREE.Scene();
    const oldMap = new THREE.Texture();
    const oldEmissiveMap = mode === "retro"
      ? new THREE.Texture() : null;

    const material = new THREE.MeshStandardMaterial({
      color: 0x346d54,
      map: oldMap,
      emissiveMap: oldEmissiveMap
    });
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(3.25, 1.17, 0.055),
      material
    );
    mesh.name = "elite-blackboard";
    scene.add(mesh);

    const drawn = [];
    const canvasFactory = () => ({
      getContext: () => ({
        fillRect() {},
        fillText(text) { drawn.push(text); },
        measureText(text) {
          return { width: text.length * 13 };
        }
      })
    });

    const display = createEliteLessonBoardV1({
      scene,
      mode,
      lessonTitle: "Grade 10 English",
      canvasFactory
    });

    const texture = material.map;
    assert.equal(texture.isCanvasTexture, true);
    assert.equal(drawn.at(-1), "Grade 10 English");
    assert.equal(display.getSnapshot().title, "Grade 10 English");

    const version = texture.version;
    assert.equal(display.setLessonTitle(" Unit 2 "), true);
    assert.ok(texture.version > version);
    assert.equal(display.setLessonTitle("Unit 2"), false);

    display.dispose();
    display.dispose();

    assert.equal(material.map, oldMap);
    assert.equal(material.emissiveMap, oldEmissiveMap);
    assert.equal(material.color.getHex(), 0x346d54);
    assert.equal(display.getSnapshot().active, false);
    assert.equal(scene.children.length, 1);

    mesh.geometry.dispose();
    material.dispose();
    oldMap.dispose();
    oldEmissiveMap?.dispose();
  }
});
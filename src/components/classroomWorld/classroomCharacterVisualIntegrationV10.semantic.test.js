import test from "node:test";
import assert from "node:assert/strict";
import * as THREE from "three";

import {
  createEliteStudentRosterController
} from "./eliteClassroomRuntimePreview.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

function store(keys) {
  return {
    keys: () => [...keys],
    requireStudent: studentKey => ({
      studentKey,
      displayLabel: "QA " + studentKey,
      rawScore: 99,
      email: "synthetic@example.invalid"
    })
  };
}

function fixture(t, mode) {
  const scene = new THREE.Scene();
  const interactiveMeshes = [];

  const controller = createEliteStudentRosterController({
    scene,
    interactiveMeshes,
    palette: getEliteClassroomPalette(mode)
  });

  t.after(() => controller.dispose());

  return { scene, controller, interactiveMeshes, mode };
}

function assertPopulation(s, keys) {
  const expected = [...keys].sort();

  assert.equal(s.interactiveMeshes.length, keys.length);

  assert.deepEqual(
    s.interactiveMeshes.map(
      mesh => mesh.userData.studentKey
    ).sort(),
    expected
  );

  const avatars = [];
  let spriteCount = 0;

  s.scene.traverse(object => {
    if (object.name === "elite-seated-student") {
      avatars.push(object);
    }

    if (object.isSprite) spriteCount++;
  });

  assert.equal(avatars.length, keys.length);
  assert.equal(spriteCount, 0);

  assert.equal(
    new Set(avatars.map(x => x.uuid)).size,
    keys.length
  );

  assert.equal(
    new Set(avatars.map(
      x => x.position.toArray().join(",")
    )).size,
    keys.length
  );

  for (const avatar of avatars) {
    assert.ok(s.interactiveMeshes.includes(avatar));
    assert.equal(avatar.isMesh, true);

    assert.deepEqual(
      Object.keys(avatar.userData).sort(),
      ["displayLabel", "studentKey"]
    );

    assert.equal(Object.isFrozen(avatar.userData), true);

    assert.ok(avatar.geometry?.isBufferGeometry);

    assert.equal(
      avatar.material,
      avatars[0].material
    );
  }

  const unique = new Set(avatars.map(avatar => avatar.geometry));
  assert.equal(unique.size, s.mode === "retro"
    ? (keys.length ? 1 : 0)
    : Math.min(keys.length, 8));
}

test("Elite maps N store identities to exactly N canonical avatars in both profiles", t => {
  for (const mode of ["retro", "hd"]) {
    const s = fixture(t, mode);

    for (const count of [1, 3, 30]) {
      const keys = Array.from(
        { length: count },
        (_, i) => "student-" + i
      );

      const result = s.controller.syncStore(store(keys));

      assert.equal(result.state, "ready");
      assert.equal(result.capacity, 30);
      assert.equal(result.totalCount, count);
      assert.equal(result.visibleCount, count);

      assertPopulation(s, keys);
    }
  }
});

test("Elite starts empty and repeated hydration never duplicates avatars", t => {
  for (const mode of ["retro", "hd"]) {
    const s = fixture(t, mode);

    assert.equal(
      s.controller.syncStore(null).state,
      "empty"
    );

    assertPopulation(s, []);

    const keys = [
      "student-alpha",
      "student-bravo",
      "student-charlie"
    ];

    const data = store(keys);

    assert.equal(
      s.controller.syncStore(data).visibleCount,
      3
    );

    assertPopulation(s, keys);

    const original = new Map(
      s.interactiveMeshes.map(
        mesh => [mesh.userData.studentKey, mesh]
      )
    );

    for (let i = 0; i < 3; i++) {
      assert.equal(
        s.controller.syncStore(data).visibleCount,
        3
      );

      assertPopulation(s, keys);

      for (const mesh of s.interactiveMeshes) {
        assert.equal(
          mesh,
          original.get(mesh.userData.studentKey)
        );
      }
    }

    assert.equal(
      s.controller.syncStore(null).state,
      "empty"
    );

    assertPopulation(s, []);

    for (const mesh of original.values()) {
      assert.equal(mesh.parent, null);
    }
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  createEliteStudentRosterController,
  pickEliteStudent
} from "./eliteClassroomRuntimePreview.js";

import {
  getEliteStudentAnchorPosition
} from "./eliteClassroomSeating.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

import {
  createEliteDeskObstacles,
  createEliteChairObstacles
} from "./eliteClassroomDeskObstacles.js";

const world = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
);

const ids = (count, prefix = "synthetic") =>
  Array.from(
    { length: count },
    (_, i) => `${prefix}-${String(i).padStart(2, "0")}`
  );

function makeStore(keys) {
  const stable = Object.freeze([...keys]);

  return Object.freeze({
    keys: () => stable,
    requireStudent: studentKey => Object.freeze({
      studentKey,
      displayLabel: studentKey,
      rawSubmission: "SYNTHETIC_PRIVATE_SENTINEL",
      email: "SYNTHETIC_PRIVATE_SENTINEL"
    })
  });
}

function withRoster(run, mode = "retro") {
  const scene = new THREE.Scene();
  const interactiveMeshes = [];

  const controller = createEliteStudentRosterController({
    scene,
    interactiveMeshes,
    palette: getEliteClassroomPalette(mode)
  });

  try {
    run({ scene, interactiveMeshes, controller });
  } finally {
    controller.dispose();
  }
}

function verifySnapshot(snapshot, state, total, visible) {
  assert.equal(snapshot.state, state);
  assert.equal(snapshot.capacity, 30);
  assert.equal(snapshot.totalCount, total);
  assert.equal(snapshot.visibleCount, visible);
}

function verifyMeshes(s, keys) {
  assert.equal(s.interactiveMeshes.length, keys.length);

  const byKey = new Map(
    s.interactiveMeshes.map(
      mesh => [mesh.userData.studentKey, mesh]
    )
  );

  assert.equal(byKey.size, keys.length);

  for (const [i, key] of keys.entries()) {
    const mesh = byKey.get(key);
    assert.ok(mesh?.isMesh, key);

    const a = getEliteStudentAnchorPosition(i);

    assert.deepEqual(
      mesh.position.toArray(),
      [a.x, a.y, a.z]
    );

    assert.equal(
      s.scene.getObjectById(mesh.id),
      mesh
    );
  }
}

test("No analysis data creates no fabricated avatars", () => {
  withRoster(s => {
    verifySnapshot(
      s.controller.syncStore(null),
      "empty", 0, 0
    );

    verifyMeshes(s, []);

    verifySnapshot(
      s.controller.syncStore(makeStore([])),
      "empty", 0, 0
    );
  });
});

test("One student occupies one canonical Elite anchor", () => {
  withRoster(s => {
    const keys = ids(1);

    verifySnapshot(
      s.controller.syncStore(makeStore(keys)),
      "ready", 1, 1
    );

    verifyMeshes(s, keys);
  });
});

test("All thirty students map to unique canonical anchors", () => {
  for (const mode of ["retro", "hd"]) {
    withRoster(s => {
      const keys = ids(30);

      verifySnapshot(
        s.controller.syncStore(makeStore(keys)),
        "ready", 30, 30
      );

      verifyMeshes(s, keys);

      const positions = new Set(
        s.interactiveMeshes.map(
          mesh => mesh.position.toArray().join(",")
        )
      );

      assert.equal(positions.size, 30);
    }, mode);
  }
});

test("Repeated synchronization does not duplicate avatars", () => {
  withRoster(s => {
    const keys = ids(30);
    const store = makeStore(keys);

    for (let i = 0; i < 5; i++) {
      verifySnapshot(
        s.controller.syncStore(store),
        "ready", 30, 30
      );

      verifyMeshes(s, keys);
    }
  });
});

test("Roster replacement removes obsolete interaction targets", () => {
  withRoster(s => {
    s.controller.syncStore(makeStore(ids(30)));

    const old = [...s.interactiveMeshes];
    const next = ids(1, "replacement");

    verifySnapshot(
      s.controller.syncStore(makeStore(next)),
      "ready", 1, 1
    );

    verifyMeshes(s, next);

    const removed = old.filter(
      mesh => !s.interactiveMeshes.includes(mesh)
    );

    for (const mesh of removed) {
      assert.equal(
        s.scene.getObjectById(mesh.id),
        undefined
      );
    }

    s.controller.syncStore(null);
    verifyMeshes(s, []);
  });
});

test("Thirty-one students fail closed without truncating source data", () => {
  withRoster(s => {
    s.controller.syncStore(makeStore(ids(30)));

    const keys = ids(31);
    const store = makeStore(keys);

    verifySnapshot(
      s.controller.syncStore(store),
      "overflow", 31, 0
    );

    verifyMeshes(s, []);
    assert.deepEqual(store.keys(), keys);

    verifySnapshot(
      s.controller.syncStore(makeStore(ids(30))),
      "ready", 30, 30
    );
  });
});

test("Malformed and duplicate roster identities fail closed", () => {
  withRoster(s => {
    const malformed = [
      {},
      makeStore(["duplicate", "duplicate"]),
      {
        keys: () => ["expected"],
        requireStudent: () => ({
          studentKey: "incorrect"
        })
      }
    ];

    for (const store of malformed) {
      s.controller.syncStore(makeStore(ids(2)));

      verifySnapshot(
        s.controller.syncStore(store),
        "invalid", null, 0
      );

      verifyMeshes(s, []);
    }
  });
});

test("Avatar resources remain shared and geometry is nondegenerate", () => {
  withRoster(s => {
    s.controller.syncStore(makeStore(ids(30)));

    assert.equal(
      new Set(
        s.interactiveMeshes.map(mesh => mesh.geometry)
      ).size,
      1
    );

    assert.equal(
      new Set(
        s.interactiveMeshes.map(mesh => mesh.material)
      ).size,
      1
    );

    const geometry = s.interactiveMeshes[0].geometry;

    geometry.computeBoundingBox();

    const size = geometry.boundingBox.getSize(
      new THREE.Vector3()
    );

    for (const n of size.toArray()) {
      assert.ok(Number.isFinite(n) && n > 0);
    }

    assert.ok(
      geometry.getAttribute("position").count > 0
    );
  });
});

test("Actual Elite student geometry supports bounded camera picking", () => {
  withRoster(s => {
    const keys = ids(1);

    s.controller.syncStore(makeStore(keys));

    const a = getEliteStudentAnchorPosition(0);

    const camera = new THREE.PerspectiveCamera(
      60, 1, 0.1, 100
    );

    camera.position.set(a.x, 0.98, a.z + 1.5);
    camera.lookAt(a.x, 0.98, a.z - 0.015);

    assert.equal(
      pickEliteStudent({
        scene: s.scene,
        camera,
        interactiveMeshes: s.interactiveMeshes
      }),
      keys[0]
    );

    camera.position.set(a.x, 0.98, a.z + 4);
    camera.lookAt(a.x, 0.98, a.z - 0.015);

    assert.equal(
      pickEliteStudent({
        scene: s.scene,
        camera,
        interactiveMeshes: s.interactiveMeshes
      }),
      null
    );
  });
});

test("Shared geometry and material dispose exactly once", () => {
  withRoster(s => {
    s.controller.syncStore(makeStore(ids(30)));

    const mesh = s.interactiveMeshes[0];
    let geometriesDisposed = 0;
    let materialsDisposed = 0;

    mesh.geometry.addEventListener("dispose", () => {
      geometriesDisposed++;
    });

    mesh.material.addEventListener("dispose", () => {
      materialsDisposed++;
    });

    s.controller.syncStore(makeStore(ids(1)));
    s.controller.syncStore(null);

    assert.equal(geometriesDisposed, 0);
    assert.equal(materialsDisposed, 0);

    s.controller.dispose();
    s.controller.dispose();

    assert.equal(geometriesDisposed, 1);
    assert.equal(materialsDisposed, 1);
    assert.equal(s.interactiveMeshes.length, 0);
  });
});

test("Physical furniture does not disappear with student data", () => {
  const empty = createEliteDeskObstacles([]);

  const full = createEliteDeskObstacles(
    ids(30).map((studentKey, seatIndex) => ({
      studentKey,
      seatIndex
    }))
  );

  assert.equal(empty.length, 15);
  assert.equal(createEliteChairObstacles().length, 30);
  assert.deepEqual(empty, full);
});

test("Raw private data does not reach scene mesh metadata", () => {
  withRoster(s => {
    s.controller.syncStore(makeStore(ids(1)));

    for (const mesh of s.interactiveMeshes) {
      assert.doesNotMatch(
        JSON.stringify(mesh.userData),
        /SYNTHETIC_PRIVATE_SENTINEL|rawSubmission|email/
      );
    }
  });

  assert.doesNotMatch(
    world,
    /\b(?:rawSubmission|rawSubmissions|studentName|email|rawAnalysis)\b/
  );
});

test("Production component owns roster synchronization and teardown", () => {
  assert.match(
    world,
    /studentRoster = createEliteStudentRosterController\(\{/
  );

  assert.match(
    world,
    /rosterControllerRef\.current = studentRoster/
  );

  assert.match(
    world,
    /controller\.syncStore\(intelligenceStore\)/
  );

  assert.match(
    world,
    /controller\.syncStore\(null\)/
  );

  assert.match(
    world,
    /\},\s*\[intelligenceStore\]\)/
  );

  assert.ok(
    world.indexOf("studentRoster?.dispose();") >= 0
  );

  assert.ok(
    world.indexOf("studentRoster?.dispose();") <
    world.indexOf("preview?.dispose();")
  );
});

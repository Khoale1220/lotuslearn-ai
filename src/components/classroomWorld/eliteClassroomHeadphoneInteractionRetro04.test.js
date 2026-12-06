import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";
import * as THREE from "three";

import {
  createEliteClassroomHeadphoneInteraction
} from "./eliteClassroomHeadphoneInteraction.js";

import {
  createEliteClassroomDoorInteraction
} from "./eliteClassroomDoorInteraction.js";

import {
  createEliteClassroomRuntimePreview
} from "./eliteClassroomRuntimePreview.js";

import {
  createEliteClassroomVisualDetailsE5
} from "./eliteClassroomVisualDetailsE5.js";

import {
  createEliteClassroomInteriorFidelity
} from "./eliteClassroomInteriorFidelity.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

function setup(mode = "retro") {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette(mode);

  const runtime = createEliteClassroomRuntimePreview({
    scene, palette
  });

  const details = createEliteClassroomVisualDetailsE5({
    scene, palette
  });

  const fidelity = createEliteClassroomInteriorFidelity({
    scene, palette
  });

  const door = createEliteClassroomDoorInteraction({
    scene, palette
  });

  const headphones = createEliteClassroomHeadphoneInteraction({
    scene, palette
  });

  const camera = new THREE.PerspectiveCamera(
    60, 16 / 9, 0.1, 250
  );

  const desk = scene.getObjectByName(
    "elite-teacher-desk-top"
  );

  const metal = scene.getObjectByName(
    "elite-retro-detail-metal"
  );

  const dark = scene.getObjectByName(
    "elite-retro-detail-dark"
  );

  scene.updateMatrixWorld(true);

  function aimAtHeadphones() {
    const index = metal.userData.partIds.indexOf(
      "headphone-cup--1"
    );

    assert.ok(index >= 0);

    const matrix = new THREE.Matrix4();

    metal.getMatrixAt(index, matrix);

    const target = new THREE.Vector3()
      .setFromMatrixPosition(matrix)
      .applyMatrix4(metal.matrixWorld);

    camera.position.set(1.025, 1.65, target.z);
    camera.lookAt(target);

    return target;
  }

  function aimAtDesk() {
    const bounds = new THREE.Box3().setFromObject(desk);
    const target = bounds.getCenter(new THREE.Vector3());

    target.y = bounds.max.y;

    camera.position.set(1.025, 1.65, target.z);
    camera.lookAt(target);
  }

  return {
    scene, palette, runtime, details, fidelity,
    door, headphones, desk, metal, dark, camera,
    aimAtHeadphones, aimAtDesk,

    dispose() {
      headphones.dispose();
      door.dispose();
      fidelity.dispose();
      details.dispose();
      runtime.dispose();
    }
  };
}

test("Retro headphones begin on desk and borrow existing GPU resources", () => {
  const s = setup();

  try {
    assert.deepEqual(s.headphones.getSnapshot(), {
      state: "on-desk",
      visibleParts: 9
    });

    assert.equal(s.metal.count, 4);
    assert.equal(s.dark.count, 8);

    assert.equal(s.fidelity.getSnapshot().instanceCount, 42);
  } finally {
    s.dispose();
  }
});

test("Picking up and returning headphones changes active instance counts only", () => {
  const s = setup();

  try {
    const metalTransforms =
      Array.from(s.metal.instanceMatrix.array);

    const darkTransforms =
      Array.from(s.dark.instanceMatrix.array);

    const geometries = [s.metal.geometry, s.dark.geometry];
    const materials = [s.metal.material, s.dark.material];

    s.aimAtHeadphones();

    assert.equal(
      s.headphones.toggleFromCamera(s.camera),
      "carried"
    );

    assert.equal(s.metal.count, 2);
    assert.equal(s.dark.count, 1);
    assert.equal(s.fidelity.getSnapshot().instanceCount, 33);

    assert.deepEqual(s.headphones.getSnapshot(), {
      state: "carried",
      visibleParts: 0
    });

    assert.deepEqual(
      Array.from(s.metal.instanceMatrix.array),
      metalTransforms
    );

    assert.deepEqual(
      Array.from(s.dark.instanceMatrix.array),
      darkTransforms
    );

    s.aimAtDesk();

    assert.equal(
      s.headphones.toggleFromCamera(s.camera),
      "on-desk"
    );

    assert.equal(s.metal.count, 4);
    assert.equal(s.dark.count, 8);
    assert.equal(s.fidelity.getSnapshot().instanceCount, 42);

    assert.deepEqual(
      [s.metal.geometry, s.dark.geometry],
      geometries
    );

    assert.deepEqual(
      [s.metal.material, s.dark.material],
      materials
    );

    assert.deepEqual(
      Array.from(s.metal.instanceMatrix.array),
      metalTransforms
    );

    assert.deepEqual(
      Array.from(s.dark.instanceMatrix.array),
      darkTransforms
    );
  } finally {
    s.dispose();
  }
});

test("Headphone interaction rejects incorrect aim and excessive range", () => {
  const s = setup();

  try {
    const target = s.aimAtHeadphones();

    s.camera.position.set(-2, 1.65, target.z);
    s.camera.lookAt(target);

    assert.equal(
      s.headphones.toggleFromCamera(s.camera),
      null
    );

    s.aimAtHeadphones();
    s.camera.lookAt(-2, 1.65, target.z);

    assert.equal(
      s.headphones.toggleFromCamera(s.camera),
      null
    );

    assert.equal(
      s.headphones.getSnapshot().state,
      "on-desk"
    );
  } finally {
    s.dispose();
  }
});

test("Opaque geometry blocks pickup and hidden geometry does not", () => {
  const s = setup();
  const target = s.aimAtHeadphones();

  const blocker = new THREE.Mesh(
    new THREE.BoxGeometry(0.25, 0.4, 0.4),
    new THREE.MeshBasicMaterial()
  );

  blocker.position.copy(s.camera.position)
    .lerp(target, 0.45);

  s.scene.add(blocker);

  try {
    assert.equal(
      s.headphones.toggleFromCamera(s.camera),
      null
    );

    blocker.visible = false;

    assert.equal(
      s.headphones.toggleFromCamera(s.camera),
      "carried"
    );
  } finally {
    blocker.removeFromParent();
    blocker.geometry.dispose();
    blocker.material.dispose();
    s.dispose();
  }
});

test("Door hardware remains functional while headphones are carried", () => {
  const s = setup();

  try {
    s.aimAtHeadphones();

    assert.equal(
      s.headphones.toggleFromCamera(s.camera),
      "carried"
    );

    s.camera.position.set(3.02, 1.65, 2.7);
    s.camera.lookAt(4.5, 1.65, 2.7);

    assert.equal(s.door.toggleFromCamera(s.camera), "opening");

    for (let i = 0; i < 12; i++) {
      s.door.update(0.05);
    }

    assert.equal(s.door.getSnapshot().state, "open");

    assert.equal(s.metal.count, 2);

    assert.equal(
      s.headphones.toggleFromCamera(s.camera),
      null
    );

    s.aimAtDesk();

    assert.equal(
      s.headphones.toggleFromCamera(s.camera),
      "on-desk"
    );

    assert.equal(s.metal.count, 4);
    assert.equal(s.door.getSnapshot().state, "open");
  } finally {
    s.dispose();
  }
});

test("Headphone disposal restores borrowed instance counts without GPU disposal", () => {
  const s = setup();

  let geometryDisposals = 0;
  let materialDisposals = 0;

  s.metal.geometry.addEventListener("dispose", () => {
    geometryDisposals++;
  });

  s.metal.material.addEventListener("dispose", () => {
    materialDisposals++;
  });

  try {
    s.aimAtHeadphones();

    assert.equal(
      s.headphones.toggleFromCamera(s.camera),
      "carried"
    );

    s.headphones.dispose();
    s.headphones.dispose();

    assert.equal(s.metal.count, 4);
    assert.equal(s.dark.count, 8);

    assert.equal(geometryDisposals, 0);
    assert.equal(materialDisposals, 0);

    assert.equal(
      s.headphones.toggleFromCamera(s.camera),
      null
    );
  } finally {
    s.dispose();
  }

  assert.equal(geometryDisposals, 1);
  assert.equal(materialDisposals, 1);
  assert.equal(s.scene.children.length, 0);
});

test("HD has no headphone allocations or interaction side effects", () => {
  const s = setup("hd");

  try {
    assert.deepEqual(s.headphones.getSnapshot(), {
      state: "unavailable",
      visibleParts: 0
    });

    s.aimAtDesk();

    assert.equal(
      s.headphones.toggleFromCamera(s.camera),
      null
    );
  } finally {
    s.dispose();
  }
});

test("Invalid headphone instance layout fails before mutation", () => {
  const s = setup();

  try {
    const original = s.metal.userData.partIds;
    const ids = original.slice();

    [ids[0], ids[ids.length - 1]] = [
      ids[ids.length - 1],
      ids[0]
    ];

    s.metal.userData.partIds = ids;

    try {
      assert.throws(
        () => createEliteClassroomHeadphoneInteraction({
          scene: s.scene,
          palette: s.palette
        }),
        /contiguous suffix/
      );

      assert.equal(s.metal.count, 4);
      assert.equal(s.dark.count, 8);
    } finally {
      s.metal.userData.partIds = original;
    }
  } finally {
    s.dispose();
  }
});

test("Actual key handler prioritizes door, headphones and student in order", () => {
  const source = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  ).replace(/\r\n/g, "\n");

  const start = source.indexOf(
    "    const onKeyDown = (e) => {"
  );

  const end = source.indexOf("\n    };", start);

  assert.ok(start >= 0 && end > start);

  const handler = source.slice(start, end + 7);

  for (const scenario of [
    {
      locked: true, repeat: false, selected: null,
      door: "opening", headphones: null,
      expected: ["door", "door-status"]
    },
    {
      locked: true, repeat: false, selected: null,
      door: null, headphones: "carried",
      expected: ["door", "headphones", "headphone-status"]
    },
    {
      locked: true, repeat: false, selected: null,
      door: null, headphones: null,
      expected: ["door", "headphones", "student"]
    },
    {
      locked: true, repeat: true, selected: null,
      door: null, headphones: null,
      expected: []
    },
    {
      locked: false, repeat: false, selected: null,
      door: null, headphones: null,
      expected: []
    },
    {
      locked: true, repeat: false, selected: "s0",
      door: null, headphones: null,
      expected: []
    }
  ]) {
    const calls = [];

    runVmWithInactiveDiagnostics(runInNewContext,
      handler + "\nonKeyDown(event);",
      {
        event: {
          code: "KeyE",
          repeat: scenario.repeat,
          preventDefault() {}
        },

        controls: { isLocked: scenario.locked },
        selectedKeyRef: { current: scenario.selected },
        intelligenceStoreRef: { current: null },

        camera: {},
        scene: {},
        interactiveMeshes: [],
        keys: new Set(),

        doorInteraction: {
          toggleFromCamera() {
            calls.push("door");
            return scenario.door;
          }
        },

        headphoneInteraction: {
          toggleFromCamera() {
            calls.push("headphones");
            return scenario.headphones;
          }
        },

        setDoorStatus() {
          calls.push("door-status");
        },

        setHeadphoneStatus() {
          calls.push("headphone-status");
        },

        pickEliteStudent() {
          calls.push("student");
          return null;
        }
      },
      { timeout: 1000 }
    );

    assert.deepEqual(calls, scenario.expected);
  }
});

test("Preview owns one headphone controller and cleans up before interior resources", () => {
  const source = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  assert.equal(
    source.split("createEliteClassroomHeadphoneInteraction(").length - 1,
    1
  );

  assert.ok(
    source.indexOf("headphoneInteraction?.dispose();") <
    source.indexOf("interiorFidelity?.dispose();")
  );

  assert.ok(
    source.includes("Headphones: CARRIED.")
  );

  assert.ok(
    source.includes("Headphones: ON DESK.")
  );

  assert.equal(
    (source.match(/renderer\.render\(scene, camera\)/gu) ?? []).length,
    1
  );
});

// Supply the disabled diagnostics binding required by the
// production handler executed inside this specific VM harness.
function runVmWithInactiveDiagnostics(runVm, script, sandbox, ...options) {
  if (!sandbox || typeof sandbox !== "object" ||
      "runtimeDiagnostics" in sandbox) {
    throw new Error("Unexpected VM sandbox contract");
  }

  sandbox.runtimeDiagnostics = null;
  return runVm(script, sandbox, ...options);
}

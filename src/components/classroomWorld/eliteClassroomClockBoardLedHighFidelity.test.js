import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  clockAngles,
  createEliteClassroomWallClock
} from "./eliteClassroomWallClock.js";

import { getEliteClassroomPalette } from "./eliteClassroomVisualPalette.js";
import { createEliteClassroomVisualDetailsE5 } from "./eliteClassroomVisualDetailsE5.js";

const fixedTime = 1785592500000;

function clockFixture(mode) {
  const scene = new THREE.Scene();
  const anchors = [];

  function anchor(name, size, position) {
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(...size),
      new THREE.MeshBasicMaterial()
    );
    mesh.name = name;
    mesh.position.set(...position);
    scene.add(mesh);
    anchors.push(mesh);
  }

  anchor("elite-blackboard", [3.25, 1.17, 0.055], [0, 1.93, -4]);
  anchor("elite-ceiling", [6.5, 0.10, 8], [0, 3.55, 0]);
  anchor("elite-wall-front-0", [6.5, 3.6, 0.2], [0, 1.8, -4.15]);
  anchor("elite-wall-rear-0", [6.5, 3.6, 0.2], [0, 1.8, 4.15]);

  const args = {
    scene,
    now: () => fixedTime
  };

  if (mode !== undefined) args.mode = mode;

  const clock = createEliteClassroomWallClock(args);

  return {
    scene, clock,
    dispose() {
      clock.dispose();
      for (const mesh of anchors) {
        mesh.removeFromParent();
        mesh.geometry.dispose();
        mesh.material.dispose();
      }
    }
  };
}

function detailFixture(mode) {
  const scene = new THREE.Scene();
  const palette = getEliteClassroomPalette(mode);
  const details = createEliteClassroomVisualDetailsE5({
    scene, palette
  });
  return { scene, details };
}

test("HF05C default clock retains retro mesh contract", () => {
  const original = clockFixture();
  const explicit = clockFixture("retro");

  try {
    assert.equal(original.clock.getSnapshot().meshCount, 4);
    assert.equal(explicit.clock.getSnapshot().meshCount, 4);

    const names = [
      "elite-clock-static",
      "elite-clock-hour",
      "elite-clock-minute",
      "elite-clock-second"
    ];

    assert.deepEqual(
      original.clock.root.children.map(mesh => mesh.name),
      names
    );

    const first = original.clock.root.getObjectByName(
      "elite-clock-static"
    );
    const second = explicit.clock.root.getObjectByName(
      "elite-clock-static"
    );

    assert.deepEqual(
      Array.from(first.geometry.getAttribute("position").array),
      Array.from(second.geometry.getAttribute("position").array)
    );
  } finally {
    original.dispose();
    explicit.dispose();
  }
});

test("HF05C HD clock adds detail without additional meshes", () => {
  const retro = clockFixture("retro");
  const hd = clockFixture("hd");

  try {
    assert.equal(hd.clock.getSnapshot().meshCount, 4);
    assert.deepEqual(
      hd.clock.getSnapshot().placement,
      retro.clock.getSnapshot().placement
    );

    const original = retro.clock.root.getObjectByName(
      "elite-clock-static"
    );
    const refined = hd.clock.root.getObjectByName(
      "elite-clock-static"
    );

    assert.ok(
      refined.geometry.getAttribute("position").count >
      original.geometry.getAttribute("position").count
    );

    for (const name of [
      "elite-clock-hour",
      "elite-clock-minute",
      "elite-clock-second"
    ]) {
      const a = retro.clock.root.getObjectByName(name);
      const b = hd.clock.root.getObjectByName(name);

      assert.deepEqual(
        Array.from(a.geometry.getAttribute("position").array),
        Array.from(b.geometry.getAttribute("position").array)
      );
    }

    const bounds = refined.geometry.boundingBox;
    assert.ok(bounds.min.x >= -0.241);
    assert.ok(bounds.max.x <= 0.241);
    assert.ok(bounds.min.y >= -0.241);
    assert.ok(bounds.max.y <= 0.241);
  } finally {
    retro.dispose();
    hd.dispose();
  }
});

test("HF05C clock time and disposal contracts remain stable", () => {
  const fixture = clockFixture("hd");
  const { clock } = fixture;

  try {
    assert.deepEqual(
      clock.getSnapshot().angles,
      clockAngles(fixedTime)
    );

    assert.equal(clock.update(fixedTime), false);
    assert.equal(clock.update(fixedTime + 1000), true);

    assert.deepEqual(
      clock.getSnapshot().angles,
      clockAngles(fixedTime + 1000)
    );

    assert.throws(() => clock.update(NaN), TypeError);
  } finally {
    fixture.dispose();
  }
});

test("HF05C rejects unsupported clock presentation modes", () => {
  assert.throws(
    () => createEliteClassroomWallClock({
      scene: new THREE.Scene(),
      mode: "invalid"
    }),
    RangeError
  );
});

test("HF05C retro adds no board or LED microdetails", () => {
  const { scene, details } = detailFixture("retro");

  try {
    assert.equal(
      details.root.getObjectByName("elite-hd-board-inset-trim"),
      undefined
    );
    assert.equal(
      details.root.getObjectByName("elite-hd-led-bezel-seams"),
      undefined
    );
    assert.equal(details.getSnapshot().ceilingLights, 6);
  } finally {
    details.dispose();
  }

  assert.equal(scene.children.length, 0);
});

test("HF05C HD shares existing frame materials", () => {
  const { details } = detailFixture("hd");

  try {
    const board = details.root.getObjectByName(
      "elite-hd-board-inset-trim"
    );
    const led = details.root.getObjectByName(
      "elite-hd-led-bezel-seams"
    );

    assert.equal(board?.isInstancedMesh, true);
    assert.equal(led?.isInstancedMesh, true);
    assert.equal(board.count, 4);
    assert.equal(led.count, 24);

    const canonicalFrame = details.root.getObjectByName(
      "elite-window-mullions"
    );
    const canonicalLight = details.root.getObjectByName(
      "elite-ceiling-led-frames"
    );

    assert.equal(board.material, canonicalFrame.material);
    assert.equal(led.material, canonicalLight.material);

    for (const mesh of [board, led]) {
      assert.equal(mesh.userData.visualOnly, true);
      assert.equal(mesh.userData.interactionExcluded, true);
      assert.equal(mesh.castShadow, false);
      assert.equal(mesh.receiveShadow, false);

      const hits = [];
      mesh.raycast(new THREE.Raycaster(), hits);
      assert.deepEqual(hits, []);
    }
  } finally {
    details.dispose();
  }
});

test("HF05C canonical LED and shade transforms remain stable", () => {
  const retro = detailFixture("retro");
  const hd = detailFixture("hd");

  try {
    for (const name of [
      "elite-ceiling-led-frames",
      "elite-ceiling-led-lenses",
      "elite-window-mullions",
      "elite-roller-shade-housings"
    ]) {
      const a = retro.details.root.getObjectByName(name);
      const b = hd.details.root.getObjectByName(name);

      assert.deepEqual(
        Array.from(a.instanceMatrix.array),
        Array.from(b.instanceMatrix.array),
        name
      );
      assert.equal(a.count, b.count);
    }

    const lens = hd.details.root.getObjectByName(
      "elite-ceiling-led-lenses"
    );
    assert.equal(lens.material.emissiveIntensity, 0.6);
    assert.equal(hd.details.getSnapshot().ceilingLights, 6);
  } finally {
    retro.details.dispose();
    hd.details.dispose();
  }
});

test("HF05C resource lifecycle remains idempotent", () => {
  const f = clockFixture("hd");
  const d = detailFixture("hd");

  const clockMesh = f.clock.root.getObjectByName(
    "elite-clock-static"
  );
  const boardMesh = d.details.root.getObjectByName(
    "elite-hd-board-inset-trim"
  );

  const counters = { clock: 0, board: 0, material: 0 };

  clockMesh.geometry.addEventListener("dispose", () => {
    counters.clock++;
  });
  boardMesh.geometry.addEventListener("dispose", () => {
    counters.board++;
  });
  boardMesh.material.addEventListener("dispose", () => {
    counters.material++;
  });

  f.clock.dispose();
  f.clock.dispose();
  d.details.dispose();
  d.details.dispose();

  assert.deepEqual(counters, {
    clock: 1,
    board: 1,
    material: 1
  });

  f.dispose();
});

test("HF05C live preview passes palette mode to clock", () => {
  const source = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  assert.match(
    source,
    /wallClock\s*=\s*createEliteClassroomWallClock\(\{\s*scene,\s*mode:\s*palette\.id,/u
  );
});
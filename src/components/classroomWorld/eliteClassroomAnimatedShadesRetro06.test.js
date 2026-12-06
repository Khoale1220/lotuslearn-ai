import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  createEliteClassroomVisualDetailsE5
} from "./eliteClassroomVisualDetailsE5.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

import {
  ELITE_CLASSROOM_GEOMETRY as room
} from "./eliteClassroomGeometry.js";

const near = (a, b, eps = 1e-6) =>
  assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

const windows = room.openings.filter(
  x => x.kind === "window" && x.wall === "left"
);

function setup(mode = "retro") {
  const scene = new THREE.Scene();

  const owner = createEliteClassroomVisualDetailsE5({
    scene,
    palette: getEliteClassroomPalette(mode)
  });

  return { scene, owner };
}

function advance(owner, seconds, hz = 60) {
  const frames = Math.max(1, Math.round(seconds * hz));

  for (let i = 0; i < frames; i++) {
    owner.updateShades(seconds / frames);
  }
}

const values = owner =>
  owner.getSnapshot().shadesOpen;

const states = owner =>
  owner.getShadeAnimationSnapshot();

function verifyGeometry(scene, owner, index) {
  const opening = windows[index];
  const shade = scene.getObjectByName(`elite-shade-${index}`);
  const openness = values(owner)[index];

  assert.ok(shade?.isMesh);
  assert.ok(Number.isFinite(openness));
  assert.ok(openness >= 0 && openness <= 1);

  const extent = (1 - openness) * opening.height;

  near(shade.scale.y, Math.max(0.001, extent));

  near(
    shade.position.y,
    opening.sill + opening.height - extent / 2
  );

  assert.equal(shade.visible, extent > 0.015);

  if (shade.visible) {
    shade.updateWorldMatrix(true, false);

    const bounds = new THREE.Box3()
      .setFromObject(shade);

    near(bounds.max.y, opening.sill + opening.height);

    assert.ok(bounds.min.y >= opening.sill - 1e-6);

    assert.ok(
      bounds.min.z >= opening.center - opening.width / 2 - 1e-6
    );

    assert.ok(
      bounds.max.z <= opening.center + opening.width / 2 + 1e-6
    );
  }
}

for (const mode of ["retro", "hd"]) {
  test(`${mode}: initial shade geometry matches open state`, () => {
    const { scene, owner } = setup(mode);

    try {
      assert.deepEqual(values(owner), [1, 1, 1]);

      for (let i = 0; i < 3; i++) {
        verifyGeometry(scene, owner, i);

        const state = states(owner)[i];

        assert.equal(state.current, 1);
        assert.equal(state.target, 1);
        assert.equal(state.active, false);
        assert.equal(state.phase, "open");
      }

      assert.equal(owner.updateShades(1 / 60), false);
    } finally {
      owner.dispose();
    }
  });
  test(`${mode}: exact endpoints and fixed top edge`, () => {
    const { scene, owner } = setup(mode);

    try {
      assert.deepEqual(values(owner), [1, 1, 1]);

      assert.equal(owner.requestShadeToggle(0), 0);
      assert.equal(values(owner)[0], 1);
      assert.equal(states(owner)[0].phase, "closing");

      advance(owner, 0.375);
      near(values(owner)[0], 0.5);
      verifyGeometry(scene, owner, 0);

      advance(owner, 0.375);
      assert.deepEqual(values(owner), [0, 1, 1]);
      verifyGeometry(scene, owner, 0);

      owner.requestShadeToggle(0);
      advance(owner, 0.75);

      assert.deepEqual(values(owner), [1, 1, 1]);
      assert.equal(states(owner)[0].phase, "open");
      verifyGeometry(scene, owner, 0);
    } finally {
      owner.dispose();
    }
  });
}

test("three shades animate independently", () => {
  const { owner } = setup();

  try {
    owner.requestShadeToggle(0);
    advance(owner, 0.2);

    owner.requestShadeToggle(1);
    advance(owner, 0.1);

    owner.requestShadeToggle(2);

    const v = values(owner);

    assert.ok(v[0] < v[1] && v[1] < v[2]);
    assert.ok(states(owner).every(x => x.active));

    advance(owner, 0.75);

    assert.deepEqual(values(owner), [0, 0, 0]);
  } finally {
    owner.dispose();
  }
});

test("early, middle and late reversal in both directions", () => {
  for (const start of [0, 1]) {
    for (const seconds of [0.1, 0.375, 0.65]) {
      const { scene, owner } = setup();

      try {
        owner.setShadeOpenness(0, start);
        owner.requestShadeToggle(0);

        advance(owner, seconds);

        const before = values(owner)[0];

        owner.requestShadeToggle(0);

        assert.equal(values(owner)[0], before);
        assert.equal(states(owner)[0].target, start);

        owner.updateShades(1 / 60);

        const after = values(owner)[0];

        assert.ok(start === 1 ? after >= before : after <= before);

        verifyGeometry(scene, owner, 0);

        advance(owner, 0.75);

        assert.equal(values(owner)[0], start);
      } finally {
        owner.dispose();
      }
    }
  }
});

test("equivalent elapsed motion at 30, 60 and 144 Hz", () => {
  for (const hz of [30, 60, 144]) {
    const { owner } = setup();

    try {
      owner.requestShadeToggle(0);

      advance(owner, 0.375, hz);
      near(values(owner)[0], 0.5, 1e-9);

      advance(owner, 0.375, hz);
      assert.equal(values(owner)[0], 0);
    } finally {
      owner.dispose();
    }
  }
});

test("immediate APIs cancel active animation", () => {
  const { owner } = setup();

  try {
    owner.requestShadeToggle(0);
    advance(owner, 0.2);

    assert.equal(owner.setShadeOpenness(0, 0.25), 0.25);

    assert.equal(states(owner)[0].active, false);

    advance(owner, 1);

    assert.equal(values(owner)[0], 0.25);
    assert.equal(owner.toggleShade(0), 1);
    assert.equal(values(owner)[0], 1);
  } finally {
    owner.dispose();
  }
});

test("invalid commands and large deltas are bounded", () => {
  const { owner } = setup();

  try {
    for (const i of [-1, 3, NaN, 0.5]) {
      assert.throws(() => owner.requestShadeToggle(i));
    }

    owner.requestShadeToggle(0);

    for (const dt of [-1, NaN, Infinity]) {
      assert.throws(() => owner.updateShades(dt));
    }

    assert.equal(owner.updateShades(0), false);
    assert.equal(values(owner)[0], 1);

    owner.updateShades(1000);

    const t = 0.05 / 0.75;

    near(values(owner)[0], 1 - t * t * (3 - 2 * t));
  } finally {
    owner.dispose();
  }
});

test("actual geometry raycast follows covered window area", () => {
  const { scene, owner } = setup();

  try {
    const opening = windows[0];
    const shade = scene.getObjectByName("elite-shade-0");

    function hit(fraction) {
      scene.updateMatrixWorld(true);

      const ray = new THREE.Raycaster(
        new THREE.Vector3(
          shade.position.x + 0.5,
          opening.sill + opening.height * fraction,
          opening.center
        ),
        new THREE.Vector3(-1, 0, 0)
      );

      return ray.intersectObjects(
        shade.visible ? [shade] : [],
        false
      ).length > 0;
    }

    assert.equal(hit(0.75), false);
    assert.equal(hit(0.25), false);

    owner.requestShadeToggle(0);
    advance(owner, 0.375);

    assert.equal(hit(0.75), true);
    assert.equal(hit(0.25), false);

    advance(owner, 0.375);

    assert.equal(hit(0.75), true);
    assert.equal(hit(0.25), true);

    owner.requestShadeToggle(0);
    advance(owner, 0.75);

    assert.equal(hit(0.75), false);
    assert.equal(hit(0.25), false);
  } finally {
    owner.dispose();
  }
});

test("100 rapid commands preserve all mesh resources", () => {
  const { scene, owner } = setup();

  const resources = [];

  owner.root.traverse(object => {
    if (object.isMesh) {
      resources.push({
        object,
        geometry: object.geometry,
        material: object.material
      });
    }
  });

  try {
    for (let i = 0; i < 100; i++) {
      owner.requestShadeToggle(i % 3);

      advance(owner, ((i % 7) + 1) / 60);

      for (let j = 0; j < 3; j++) {
        verifyGeometry(scene, owner, j);
      }
    }

    advance(owner, 0.8);

    assert.ok(states(owner).every(x => !x.active));

    const after = [];

    owner.root.traverse(object => {
      if (object.isMesh) after.push(object);
    });

    assert.equal(after.length, resources.length);

    resources.forEach((resource, i) => {
      assert.equal(after[i], resource.object);
      assert.equal(after[i].geometry, resource.geometry);
      assert.equal(after[i].material, resource.material);
    });
  } finally {
    owner.dispose();
  }
});

test("dispose stops animation and remount resets shades", () => {
  const { scene, owner } = setup();

  owner.requestShadeToggle(0);
  advance(owner, 0.2);

  owner.dispose();
  owner.dispose();

  assert.equal(owner.root.parent, null);
  assert.equal(owner.updateShades(0.05), false);
  assert.ok(states(owner).every(x => !x.active));

  assert.throws(() => owner.requestShadeToggle(0));

  const replacement = createEliteClassroomVisualDetailsE5({
    scene,
    palette: getEliteClassroomPalette("retro")
  });

  try {
    assert.deepEqual(values(replacement), [1, 1, 1]);
  } finally {
    replacement.dispose();
  }
});

test("production wiring preserves one RAF and rejects key repeat", () => {
  const source = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  assert.match(
    source,
    /if\s*\(!e\.repeat\)\s*\{\s*details\?\.requestShadeToggle/
  );

  assert.equal(
    source.split("details?.updateShades(dt);").length - 1,
    1
  );

  assert.equal(
    source.split("requestAnimationFrame(tick)").length - 1,
    1
  );

  assert.ok(source.includes("wallClock?.update();"));
  assert.ok(source.includes("createEliteCameraRelativeVelocity"));
});

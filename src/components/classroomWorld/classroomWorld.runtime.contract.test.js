import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { Timer } from "three";

const source = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
);

test("Runtime routes movement through bounded velocity locomotion", () => {
  assert.match(
    source,
    /const dt = Math\.min\(frameTimer\.getDelta\(\), 0\.05\)/
  );

  assert.match(source, /const moved = stepPlayerLocomotion\(\{/);
  assert.match(source, /velocity: cameraRelativeVelocity\.prepare\(/);
  assert.match(source, /deltaSeconds: dt/);
  assert.doesNotMatch(source, /stepPlayerMovement\(\{/);
});

test("Collision receives the actual proposed position and obstacle set", () => {
  assert.match(
    source,
    /resolvePlayerCollision\(\{\s*previousPosition,\s*proposedPosition: moved\.position,\s*bounds,\s*obstacles\s*\}\)/
  );
});

test("Camera receives collision-resolved coordinates at eye height", () => {
  assert.match(
    source,
    /camera\.position\.set\(\s*resolvedPosition\.x,\s*1\.65,\s*resolvedPosition\.z\s*\)/
  );
});

test("Pointer controls do not own translation", () => {
  assert.doesNotMatch(
    source,
    /controls\.move(?:Forward|Right)\s*\(/
  );
});

test("Pointer controls retain orientation and explicit lock authority", () => {
  assert.match(source, /new PointerLockControls\(/);
  assert.match(source, /controls\.getDirection\(direction\)/);

  assert.match(
    source,
    /if \(!selectedKeyRef\.current\) controlsRef\.current\?\.lock\(\)/
  );
});

test("Locomotion precedes collision and velocity feedback", () => {
  const parts = [
    "stepPlayerLocomotion({",
    "resolvePlayerCollision({",
    "resolveVelocityAfterCollision({",
    "camera.position.set(\n"
  ];

  let index = -1;
  const normalized = source.replace(/\r\n/g, "\n");

  for (const part of parts) {
    const next = normalized.indexOf(part, index + 1);

    assert.ok(next > index, part);
    index = next;
  }
});

test("Unlock clears keys and velocity before publishing unlocked state", () => {
  assert.match(
    source,
    /const onUnlock = \(\) => \{\s*keys\.clear\(\);\s*velocity = \{ x: 0, z: 0 \};\s*cameraRelativeVelocity\.reset\(\);\s*setLocked\(false\);/
  );
});

test("Blur and hidden document reset motion with paired listeners", () => {
  assert.match(
    source,
    /const onBlur = \(\) => \{\s*keys\.clear\(\);\s*velocity = \{ x: 0, z: 0 \};\s*cameraRelativeVelocity\.reset\(\);/
  );

  assert.match(
    source,
    /if \(document\.hidden\) onBlur\(\)/
  );

  for (const [host, event, handler] of [
    ["window", "blur", "onBlur"],
    ["document", "visibilitychange", "onVisibilityChange"]
  ]) {
    assert.ok(
      source.includes(
        `${host}.addEventListener("${event}", ${handler})`
      )
    );

    assert.ok(
      source.includes(
        `${host}.removeEventListener("${event}", ${handler})`
      )
    );
  }
});


test("Elite owns one Timer with bounded update and cleanup order", () => {
  const normalized = source.replace(/\r\n/g, "\n");

  for (const token of [
    "const frameTimer = new THREE.Timer();",
    "frameTimer.connect(document);",
    "frameTimer.reset();",
    "frameTimer.update();",
    "frameTimer.dispose();",
    "renderer.shadowMap.type = THREE.PCFShadowMap;"
  ]) {
    assert.equal(normalized.split(token).length - 1, 1);
  }

  assert.doesNotMatch(
    normalized,
    /new THREE\.Clock\(|THREE\.PCFSoftShadowMap/
  );

  function ordered(...tokens) {
    let previous = -1;

    for (const token of tokens) {
      const next = normalized.indexOf(token, previous + 1);

      assert.ok(next > previous, token);

      previous = next;
    }
  }

  ordered(
    "requestAnimationFrame(tick);",
    "frameTimer.update();",
    "const dt = Math.min(frameTimer.getDelta(), 0.05);",
    "stepPlayerLocomotion({",
    "ocean?.update(dt);",
    "renderer.render(scene, camera);",
    "runtimeDiagnostics?.observeFrame();"
  );

  ordered(
    "frameTimer.connect(document);",
    "frameTimer.reset();",
    "tick();"
  );

  ordered(
    "cancelAnimationFrame(frame);",
    "frameTimer.dispose();",
    "renderer?.dispose();"
  );

  assert.match(
    normalized,
    /sun\.shadow\.mapSize\.set\(1024, 1024\)/
  );
});

test("Installed Timer returns stable seconds within a simulation step", () => {
  const timer = new Timer();

  try {
    const start = performance.now();

    timer.update(start);

    const elapsed = timer.getElapsed();

    timer.update(start + 16);

    const delta = timer.getDelta();

    assert.ok(Math.abs(delta - 0.016) < 1e-9);

    assert.equal(timer.getDelta(), delta);
    assert.equal(timer.getDelta(), delta);

    assert.ok(
      Math.abs(timer.getElapsed() - elapsed - 0.016) < 1e-9
    );

    timer.update(start + 816);

    assert.ok(Math.abs(timer.getDelta() - 0.8) < 1e-9);

    assert.equal(Math.min(timer.getDelta(), 0.05), 0.05);

  } finally {
    timer.dispose();
  }
});

test("Installed Timer pauses hidden time and releases its visibility listener", () => {
  const timer = new Timer();

  const listeners = new Set();

  let added = 0;
  let removed = 0;

  const fakeDocument = {
    hidden: false,

    addEventListener(type, handler, capture) {
      assert.equal(type, "visibilitychange");
      assert.equal(capture, false);

      listeners.add(handler);
      added++;
    },

    removeEventListener(type, handler, capture = false) {
      assert.equal(type, "visibilitychange");
      assert.equal(capture, false);

      assert.equal(listeners.delete(handler), true);

      removed++;
    }
  };

  try {
    timer.connect(fakeDocument);

    assert.equal(added, 1);
    assert.equal(listeners.size, 1);

    const start = performance.now();

    timer.update(start);
    timer.update(start + 20);

    const elapsed = timer.getElapsed();

    fakeDocument.hidden = true;

    timer.update(start + 20000);

    assert.equal(timer.getDelta(), 0);
    assert.equal(timer.getElapsed(), elapsed);

    fakeDocument.hidden = false;

    const earliest = performance.now();

    for (const handler of listeners) handler();

    const latest = performance.now();

    timer.update(latest + 16);

    const delta = timer.getDelta();

    assert.ok(delta >= 0.016 - 1e-9);

    assert.ok(
      delta <= (latest - earliest + 16) / 1000 + 1e-9
    );

    timer.dispose();
    timer.dispose();

    assert.equal(removed, 1);
    assert.equal(listeners.size, 0);

  } finally {
    timer.dispose();
  }
});

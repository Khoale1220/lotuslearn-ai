import assert from "node:assert/strict";
import test from "node:test";

import {
  createEliteClassroomStartup,
  prepareEliteClassroomShaders
} from "./eliteClassroomStartupRetro07.js";

const flush = () => new Promise(
  resolve => setImmediate(resolve)
);

function deferred() {
  let resolve;
  let reject;

  const promise = new Promise((yes, no) => {
    resolve = yes;
    reject = no;
  });

  return { promise, resolve, reject };
}

function harness(prepare, activate = () => {}) {
  let scheduledFrame = null;
  let scheduledTimeout = null;
  let preparationCount = 0;
  let activationCount = 0;

  const errors = [];

  const controller = createEliteClassroomStartup({
    requestFrame(callback) {
      scheduledFrame = callback;
      return 0;
    },

    cancelFrame(id) {
      assert.equal(id, 0);
      scheduledFrame = null;
    },

    setTimer(callback) {
      scheduledTimeout = callback;
      return 0;
    },

    clearTimer(id) {
      assert.equal(id, 0);
      scheduledTimeout = null;
    },

    prepare() {
      preparationCount++;
      return prepare();
    },

    activate() {
      activationCount++;
      activate();
    },

    onError(error) {
      errors.push(error);
    }
  });

  return {
    controller,
    errors,

    frame() {
      const callback = scheduledFrame;
      scheduledFrame = null;
      callback?.();
    },

    timeout() {
      const callback = scheduledTimeout;
      scheduledTimeout = null;
      callback?.();
    },

    preparationCount: () => preparationCount,
    activationCount: () => activationCount,
    pendingFrame: () => scheduledFrame !== null,
    pendingTimeout: () => scheduledTimeout !== null
  };
}

test("Supported renderer prepares the actual scene and camera", async () => {
  const scene = {};
  const camera = {};
  const preparation = Promise.resolve(scene);

  const renderer = {
    extensions: {
      has(name) {
        assert.equal(name, "KHR_parallel_shader_compile");
        return true;
      }
    },

    compileAsync(actualScene, actualCamera) {
      assert.equal(this, renderer);
      assert.equal(actualScene, scene);
      assert.equal(actualCamera, camera);
      return preparation;
    }
  };

  assert.equal(
    prepareEliteClassroomShaders(renderer, scene, camera),
    preparation
  );

  assert.equal(await preparation, scene);
});

test("Unsupported extension uses deferred normal rendering", async () => {
  const renderer = {
    extensions: { has: () => false },

    compileAsync() {
      assert.fail("Unsupported compile path must not run");
    }
  };

  const h = harness(() =>
    prepareEliteClassroomShaders(renderer, {}, {})
  );

  h.controller.start();
  assert.equal(h.activationCount(), 0);

  h.frame();
  await flush();

  assert.equal(h.activationCount(), 1);
  assert.equal(h.controller.getPhase(), "ready");
  assert.equal(h.pendingTimeout(), false);
});

test("Startup waits for shader readiness and activates only once", async () => {
  const work = deferred();
  const h = harness(() => work.promise);

  assert.equal(h.controller.start(), true);
  assert.equal(h.controller.start(), false);
  assert.equal(h.preparationCount(), 0);

  h.frame();
  await flush();

  assert.equal(h.preparationCount(), 1);
  assert.equal(h.activationCount(), 0);
  assert.equal(h.pendingTimeout(), true);

  work.resolve();
  await flush();

  assert.equal(h.activationCount(), 1);
  assert.equal(h.controller.getPhase(), "ready");
  assert.equal(h.controller.start(), false);
  assert.equal(h.pendingTimeout(), false);
});

test("Unmount before the scheduled frame cancels preparation", async () => {
  const h = harness(() => undefined);

  h.controller.start();
  h.controller.cancel();
  h.controller.cancel();

  assert.equal(h.pendingFrame(), false);

  h.frame();
  await flush();

  assert.equal(h.preparationCount(), 0);
  assert.equal(h.activationCount(), 0);
  assert.equal(h.controller.getPhase(), "disposed");
});

test("Unmount during compilation suppresses late activation", async () => {
  const work = deferred();
  const h = harness(() => work.promise);

  h.controller.start();
  h.frame();
  await flush();

  assert.equal(h.preparationCount(), 1);

  h.controller.cancel();

  work.resolve();
  await flush();

  assert.equal(h.activationCount(), 0);
  assert.equal(h.pendingTimeout(), false);
  assert.equal(h.errors.length, 0);
});

test("Compilation rejection is reported without activation", async () => {
  const error = new Error("compile rejected");

  const h = harness(() => Promise.reject(error));

  h.controller.start();
  h.frame();
  await flush();

  assert.deepEqual(h.errors, [error]);
  assert.equal(h.activationCount(), 0);
  assert.equal(h.controller.getPhase(), "failed");
  assert.equal(h.pendingTimeout(), false);
});

test("Synchronous preparation failure is also contained", async () => {
  const error = new Error("compile threw");

  const h = harness(() => { throw error; });

  h.controller.start();
  h.frame();
  await flush();

  assert.deepEqual(h.errors, [error]);
  assert.equal(h.activationCount(), 0);
  assert.equal(h.controller.getPhase(), "failed");
});

test("Watchdog prevents activation after a preparation timeout", async () => {
  const work = deferred();
  const h = harness(() => work.promise);

  h.controller.start();
  h.frame();
  await flush();

  h.timeout();

  assert.equal(h.errors.length, 1);
  assert.match(h.errors[0].message, /timed out/);

  work.resolve();
  await flush();

  assert.equal(h.activationCount(), 0);
  assert.equal(h.controller.getPhase(), "failed");
});

test("First render failure cannot publish successful startup", async () => {
  const error = new Error("first render failed");

  const h = harness(
    () => undefined,
    () => { throw error; }
  );

  h.controller.start();
  h.frame();
  await flush();

  assert.deepEqual(h.errors, [error]);
  assert.equal(h.controller.getPhase(), "failed");
  assert.equal(h.pendingTimeout(), false);
});

test("Disposal after successful startup is idempotent", async () => {
  const h = harness(() => undefined);

  h.controller.start();
  h.frame();
  await flush();

  assert.equal(h.activationCount(), 1);

  h.controller.cancel();
  h.controller.cancel();

  assert.equal(h.controller.getPhase(), "disposed");
  assert.equal(h.controller.start(), false);
  assert.equal(h.pendingFrame(), false);
  assert.equal(h.pendingTimeout(), false);
  assert.equal(h.errors.length, 0);
});

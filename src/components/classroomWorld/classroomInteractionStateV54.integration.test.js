import assert from "node:assert/strict";

import fs from "node:fs";

import {
  describe,
  it
} from "node:test";


const world =
  fs.readFileSync(
    new URL(
      "./EliteClassroomPreviewWorld.jsx",
      import.meta.url
    ),
    "utf8"
  );

const model =
  fs.readFileSync(
    new URL(
      "./classroomInteractionStateV54.js",
      import.meta.url
    ),
    "utf8"
  );



import { runInNewContext } from "node:vm";

function harness(selected = null) {
  const calls = [];

  const sandbox = {
    selectedKeyRef: { current: selected },
    keys: new Set(["KeyW"]),
    velocity: { x: 1, z: 2 },

    controls: {
      isLocked: true,
      unlock() {
        this.isLocked = false;
        calls.push(["unlock"]);
      }
    },

    scene: {},
    camera: {},
    interactiveMeshes: [],

    doorInteraction: null,
    headphoneInteraction: null,
    details: null,

    intelligenceStoreRef: {
      current: { has: key => key === "valid-student" }
    },

    pickEliteStudent: () => "valid-student",

    setSelectedStudentKey(value) {
      calls.push(["selection", value]);
    },

    setFeedbackTarget(value) {
      calls.push(["feedback", value]);
    },

    setInterventionError(value) {
      calls.push(["error", value]);
    },

    setLocked(value) {
      calls.push(["locked", value]);
    },

    cameraRelativeVelocity: {
      reset() { calls.push(["velocity-reset"]); }
    },

    runtimeDiagnostics: {
      recordTransition(event) {
        calls.push(["trace", event]);
      }
    }
  };

  function handler(name) {
    const normalized = world.replace(/\r\n/g, "\n");

    const start = normalized.indexOf("const " + name + " = ");
    const end = normalized.indexOf("\n    };", start);

    assert.ok(start >= 0 && end > start, name);

    const actual = normalized.slice(start, end) + "\n};";

    return runInNewContext(
      actual + "\n" + name + ";",
      sandbox,
      { timeout: 1000 }
    );
  }

  function press(code) {
    handler("onKeyDown")({
      code,
      repeat: false,
      preventDefault() {}
    });
  }

  return { sandbox, calls, handler, press };
}

describe("Elite interaction state and protected V54 purity", () => {
    it("retains singular lock and selection state authority", () => {
      assert.equal(
        world.split("const [locked, setLocked] = useState(false);").length - 1,
        1
      );

      assert.equal(
        world.split("const [selectedStudentKey, setSelectedStudentKey] = useState(null);").length - 1,
        1
      );

      const active = harness();

      active.handler("onLock")();

      assert.deepEqual(active.calls, [
        ["locked", true],
        ["trace", "lock-notified"]
      ]);

      const inspecting = harness("valid-student");

      inspecting.handler("onLock")();

      assert.deepEqual(inspecting.calls, [["unlock"]]);
    });

    it("actual viewport click cannot reacquire lock during inspection", () => {
      const actual = world.match(
        /onClick=\{\(\) => \{\s*(if \(!selectedKeyRef\.current\) controlsRef\.current\?\.lock\(\);)\s*\}\}/
      );

      assert.ok(actual);

      let locks = 0;

      const sandbox = {
        selectedKeyRef: { current: "valid-student" },
        controlsRef: {
          current: { lock() { locks++; } }
        }
      };

      runInNewContext(actual[1], sandbox);
      assert.equal(locks, 0);

      sandbox.selectedKeyRef.current = null;

      runInNewContext(actual[1], sandbox);
      assert.equal(locks, 1);
    });

    it("Escape clears selection and correlated feedback without submitting", () => {
      const h = harness("valid-student");

      h.press("Escape");

      assert.equal(h.sandbox.selectedKeyRef.current, null);
      assert.equal(h.sandbox.keys.size, 0);

      assert.deepEqual(h.calls, [
        ["selection", null],
        ["feedback", null],
        ["error", ""],
        ["trace", "inspection-dismissed"]
      ]);
    });

    it("valid inspection clears stale feedback and rejects missing students", () => {
      const h = harness();

      h.press("KeyE");

      assert.equal(
        h.sandbox.selectedKeyRef.current,
        "valid-student"
      );

      assert.deepEqual(h.calls, [
        ["selection", "valid-student"],
        ["feedback", null],
        ["error", ""],
        ["velocity-reset"],
        ["trace", "student-inspect"],
        ["unlock"]
      ]);

      assert.equal(h.sandbox.keys.size, 0);

      const missing = harness();

      missing.sandbox.pickEliteStudent = () => "missing-student";

      missing.press("KeyE");

      assert.equal(missing.sandbox.selectedKeyRef.current, null);
      assert.deepEqual(missing.calls, [["trace", "interaction-miss"]]);
    });

    it("unlock clears held movement input and resets velocity", () => {
      const h = harness();

      h.handler("onUnlock")();

      assert.equal(h.sandbox.keys.size, 0);
      assert.equal(h.sandbox.velocity.x, 0);
      assert.equal(h.sandbox.velocity.z, 0);

      assert.deepEqual(h.calls, [
        ["velocity-reset"],
        ["locked", false],
        ["trace", "unlock-notified"]
      ]);
    });

    it("diagnostics derives active lock and inspection state from runtime refs", () => {
      const actual = world.match(
        /readInteractionState:\s*(\(\) => \(\{[\s\S]*?\}\))/
      );

      assert.ok(actual);

      for (const locked of [false, true]) {
        for (const selected of [null, "valid-student"]) {
          const state = runInNewContext(
            "(" + actual[1] + ")()",
            {
              controls: { isLocked: locked },
              selectedKeyRef: { current: selected }
            }
          );

          assert.equal(state.pointerLocked, locked);
          assert.equal(state.inspecting, Boolean(selected));
        }
      }
    });

    it(
      "keeps V54 pure and authority-free",
      () => {
        for (
          const forbidden
          of [
            "react",
            "three",
            "fetch(",
            "XMLHttpRequest",
            "WebSocket",
            "setTimeout(",
            "setInterval(",
            "requestAnimationFrame",
            "localStorage",
            "sessionStorage"
          ]
        ) {
          assert.equal(
            model.includes(
              forbidden
            ),
            false,
            forbidden
          );
        }
      }
    );
  }
);

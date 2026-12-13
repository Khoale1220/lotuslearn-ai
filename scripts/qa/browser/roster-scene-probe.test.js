import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

// Synthetic regression coverage for the actual scene observers.
// The full browser runner is never imported or executed.

const setup = `
const key = "__llqa87eDSceneProbe";

const pushDesc = () =>
  Object.getOwnPropertyDescriptor(Array.prototype, "push");

const original = pushDesc();
const target = {};

globalThis.window = target;

const own = () =>
  Object.prototype.hasOwnProperty.call(window, key);

const same = (a, b) => Boolean(
  a && b &&
  a.value === b.value &&
  a.writable === b.writable &&
  a.configurable === b.configurable &&
  a.enumerable === b.enumerable
);

const assert = (condition, label) => {
  if (!condition) throw new Error("ASSERT:" + label);
};

const caught = fn => {
  try {
    fn();
  } catch (error) {
    return error;
  }

  throw new Error("EXPECTED_EXCEPTION");
};
`;

const cases = {
  NORMAL_SCENE_AND_STOP_CAPTURE: `
    assert(installRosterSceneProbe() === true, "INSTALL");

    const handle = window[key];
    const installed = pushDesc();

    assert(installed.value !== original.value, "PATCHED");

    assert(same(
      Object.getOwnPropertyDescriptor(window, key),
      {
        value: handle,
        configurable: true,
        writable: false,
        enumerable: false
      }
    ), "WINDOW_DESCRIPTOR");

    const root = {
      isScene: true,

      traverseVisible(cb) {
        cb(board);
        cb(student);
      },

      traverse(cb) {
        cb(this);
        cb(board);
        cb(student);
        cb(hidden);
      }
    };

    const board = {
      name: "elite-blackboard",
      isMesh: true,
      parent: root
    };

    const student = {
      name: "elite-seated-student",
      isMesh: true,
      parent: root,

      userData: {
        studentKey: "synthetic-a",
        displayLabel: "Student A"
      },

      position: { x: 1, y: 2, z: 3 },

      geometry: {
        boundingBox: {
          min: { x: -1, y: 0, z: -2 },
          max: { x: 1, y: 2, z: 2 }
        }
      }
    };

    const hidden = {
      name: "elite-seated-student",
      isMesh: true,
      parent: root,

      userData: {
        studentKey: "synthetic-b",
        displayLabel: "Student B"
      },

      position: { x: 4, y: 5, z: 6 }
    };

    const array = [0];

    assert(
      array.push(board) === 2 && array[1] === board,
      "BOARD_PUSH_RETURN"
    );

    assert(
      array.push(2, 3) === 4 &&
      array[2] === 2 &&
      array[3] === 3,
      "ORDINARY_PUSH"
    );

    const generic = { length: 0 };

    assert(
      Reflect.apply(
        Array.prototype.push, generic, [7]
      ) === 1 && generic[0] === 7,
      "GENERIC_PUSH"
    );

    assert(
      caught(() => Object.freeze([]).push(1))
        instanceof TypeError,
      "ORIGINAL_PUSH_FAILURE"
    );

    const snap = handle.snapshot();

    assert(
      snap.attached &&
      !snap.restored &&
      !snap.ambiguous &&
      snap.observationErrors === 0 &&
      snap.boardCount === 1 &&
      snap.meshes.length === 2,
      "SCENE_OBSERVATION"
    );

    const m = snap.meshes[0];
    const h = snap.meshes[1];

    assert(
      m.studentKey === "synthetic-a" &&
      m.displayLabel === "Student A" &&
      m.visible &&
      m.isMesh &&
      m.parentScene &&
      m.position.z === 3 &&
      m.bounds.min.z === -2 &&
      m.bounds.max.y === 2 &&
      h.studentKey === "synthetic-b" &&
      !h.visible &&
      h.bounds === null,
      "IDENTITY_VISIBILITY_AND_BOUNDS"
    );

    assert(
      caught(() => installRosterSceneProbe()).message ===
        "ROSTER_PROBE_ALREADY_INSTALLED",
      "DUPLICATE_REJECTED"
    );

    assert(
      window[key] === handle &&
      same(pushDesc(), installed),
      "DUPLICATE_PRESERVES_INSTALLATION"
    );

    assert(
      handle.snapshot(true).restored &&
      same(pushDesc(), original),
      "STOP_CAPTURE_RESTORES_DESCRIPTOR"
    );

    assert(
      handle.dispose() === true &&
      !own() &&
      same(pushDesc(), original),
      "DISPOSE"
    );

    assert(
      handle.snapshot().attached === false,
      "BOARD_REFERENCE_CLEARED"
    );

    assert(
      handle.dispose() === true &&
      !own() &&
      same(pushDesc(), original),
      "REPEATED_DISPOSE_WITHOUT_NEW_OWNER"
    );
  `,
  DIRECT_DISPOSE: `
    assert(installRosterSceneProbe() === true, "INSTALL");

    const handle = window[key];

    assert(
      handle.dispose() === true &&
      !own() &&
      same(pushDesc(), original),
      "DIRECT_DISPOSAL"
    );
  `,
  NORMAL_FOREIGN_OWNER: `
    installRosterSceneProbe();

    const handle = window[key];

    const foreign = {
      ...original,
      value: function otherPush() {}
    };

    Object.defineProperty(Array.prototype, "push", foreign);

    assert(
      caught(() => handle.dispose()).message ===
        "PUSH_OBSERVER_OWNERSHIP_CHANGED",
      "OWNERSHIP_CONFLICT"
    );

    assert(
      same(pushDesc(), foreign) &&
      window[key] === handle,
      "FOREIGN_OWNER_PRESERVED"
    );
  `,
  NON_EXTENSIBLE_WINDOW: `
    Object.preventExtensions(window);

    const error = caught(
      () => installRosterSceneProbe()
    );

    assert(
      error instanceof TypeError && !own(),
      "ORIGINAL_INSTALLATION_FAILURE"
    );

    assert(
      same(pushDesc(), original),
      "EXACT_DESCRIPTOR_ROLLBACK"
    );
  `,
  PROPERTY_CREATION_THROWS: `
    const failure = new Error(
      "INJECTED_PROPERTY_CREATION_FAILURE"
    );

    window = new Proxy(target, {
      defineProperty() {
        throw failure;
      }
    });

    assert(
      caught(() => installRosterSceneProbe()) === failure,
      "ORIGINAL_ERROR_IDENTITY"
    );

    assert(
      !own() && same(pushDesc(), original),
      "ROLLBACK"
    );
  `,
  PARTIAL_PUBLICATION: `
    const failure = new Error(
      "INJECTED_PARTIAL_PUBLICATION"
    );

    window = new Proxy(target, {
      defineProperty(t, k, d) {
        Reflect.defineProperty(t, k, d);
        throw failure;
      }
    });

    assert(
      caught(() => installRosterSceneProbe()) === failure,
      "ORIGINAL_ERROR_IDENTITY"
    );

    assert(
      !own() && same(pushDesc(), original),
      "BOTH_RESOURCES_RESTORED"
    );
  `,
  FOREIGN_PUSH_DURING_FAILURE: `
    const failure = new Error("INJECTED_FOREIGN_OWNER");

    const foreign = {
      ...original,
      value: function otherPush() {}
    };

    window = new Proxy(target, {
      defineProperty() {
        Object.defineProperty(
          Array.prototype, "push", foreign
        );

        throw failure;
      }
    });

    const error = caught(
      () => installRosterSceneProbe()
    );

    assert(
      error instanceof AggregateError &&
      error.errors.length === 2 &&
      error.errors[0] === failure &&
      error.errors[1].message ===
        "PUSH_OBSERVER_OWNERSHIP_CHANGED",
      "AGGREGATE_ERROR"
    );

    assert(
      same(pushDesc(), foreign) && !own(),
      "FOREIGN_OWNER_PRESERVED"
    );
  `,
  DESCRIPTOR_FLAGS_CONFLICT: `
    const failure = new Error(
      "INJECTED_DESCRIPTOR_CONFLICT"
    );

    let changed;

    window = new Proxy(target, {
      defineProperty() {
        changed = {
          ...pushDesc(),
          enumerable: !original.enumerable
        };

        Object.defineProperty(
          Array.prototype, "push", changed
        );

        throw failure;
      }
    });

    const error = caught(
      () => installRosterSceneProbe()
    );

    assert(
      error instanceof AggregateError &&
      error.errors[0] === failure &&
      error.errors[1].message ===
        "PUSH_OBSERVER_OWNERSHIP_CHANGED",
      "DESCRIPTOR_CONFLICT_REJECTED"
    );

    assert(
      same(pushDesc(), changed) && !own(),
      "CHANGED_DESCRIPTOR_PRESERVED"
    );
  `,
  RESTORE_API_FAILURE: `
    const failure = new Error("INJECTED_INSTALL_FAILURE");

    const restoreFailure = new Error(
      "INJECTED_RESTORE_FAILURE"
    );

    const define = Object.defineProperty;

    window = new Proxy(target, {
      defineProperty() {
        Object.defineProperty = function(t, k, d) {
          if (
            t === Array.prototype &&
            k === "push" &&
            d.value === original.value
          ) {
            throw restoreFailure;
          }

          return define(t, k, d);
        };

        throw failure;
      }
    });

    const error = caught(
      () => installRosterSceneProbe()
    );

    assert(
      error instanceof AggregateError &&
      error.errors.length === 2 &&
      error.errors[0] === failure &&
      error.errors[1] === restoreFailure,
      "BOTH_ERROR_IDENTITIES_PRESERVED"
    );

    assert(
      pushDesc().value !== original.value && !own(),
      "UNRESTORED_STATE_EXPLICITLY_REPORTED"
    );
  `,
  FOREIGN_WINDOW_PROPERTY: `
    const failure = new Error("INJECTED_WINDOW_OWNER");

    const foreign = Object.freeze({
      owner: "synthetic"
    });

    window = new Proxy(target, {
      defineProperty(t, k) {
        Reflect.defineProperty(t, k, {
          configurable: true,
          value: foreign
        });

        throw failure;
      }
    });

    const error = caught(
      () => installRosterSceneProbe()
    );

    assert(
      error instanceof AggregateError &&
      error.errors[0] === failure &&
      error.errors[1].message ===
        "ROSTER_PROBE_PROPERTY_OWNERSHIP_CHANGED",
      "WINDOW_OWNERSHIP_CONFLICT"
    );

    assert(
      window[key] === foreign &&
      same(pushDesc(), original),
      "FOREIGN_PROPERTY_PRESERVED"
    );
  `,
  PROPERTY_FALSE_SUCCESS: `
    window = new Proxy(target, {
      defineProperty() {
        return true;
      }
    });

    const error = caught(
      () => installRosterSceneProbe()
    );

    assert(
      error.message ===
        "ROSTER_PROBE_PROPERTY_INSTALLATION_NOT_VERIFIED",
      "FALSE_INSTALLATION_SUCCESS_REJECTED"
    );

    assert(
      same(pushDesc(), original) && !own(),
      "ROLLBACK"
    );
  `,
  PROPERTY_DELETE_FAILURE: `
    const failure = new Error(
      "INJECTED_PARTIAL_PUBLICATION"
    );

    window = new Proxy(target, {
      defineProperty(t, k, d) {
        Reflect.defineProperty(t, k, d);
        throw failure;
      },

      deleteProperty() {
        return false;
      }
    });

    const error = caught(
      () => installRosterSceneProbe()
    );

    assert(
      error instanceof AggregateError &&
      error.errors[0] === failure &&
      error.errors[1].message ===
        "ROSTER_PROBE_PROPERTY_ROLLBACK_NOT_VERIFIED",
      "PROPERTY_ROLLBACK_FAILURE_REPORTED"
    );

    assert(
      same(pushDesc(), original) && own(),
      "PROTOTYPE_RESTORED_PROPERTY_FAILURE_VISIBLE"
    );
  `,
  STALE_DISPOSE_AFTER_REINSTALL: `
    installRosterSceneProbe();

    const a = window[key];

    assert(
      a.dispose() === true && !own(),
      "FIRST_DISPOSAL"
    );

    installRosterSceneProbe();

    const b = window[key];
    const bPush = pushDesc();

    assert(
      a !== b && a.dispose() === true,
      "STALE_HANDLE_IDEMPOTENCY"
    );

    assert(
      window[key] === b && same(pushDesc(), bPush),
      "NEW_OWNER_PRESERVED"
    );

    assert(
      b.dispose() === true &&
      !own() &&
      same(pushDesc(), original),
      "NEW_OWNER_DISPOSAL"
    );
  `,
  NORMAL_DISPOSE_FOREIGN_PROPERTY: `
    installRosterSceneProbe();

    const handle = window[key];

    const foreign = Object.freeze({
      owner: "synthetic"
    });

    const foreignDescriptor = {
      configurable: true,
      enumerable: false,
      writable: false,
      value: foreign
    };

    Object.defineProperty(
      window, key, foreignDescriptor
    );

    assert(
      caught(() => handle.dispose()).message ===
        "ROSTER_PROBE_PROPERTY_OWNERSHIP_CHANGED",
      "FOREIGN_PROPERTY_REJECTED"
    );

    assert(
      same(
        Object.getOwnPropertyDescriptor(window, key),
        foreignDescriptor
      ) &&
      same(pushDesc(), original),
      "FOREIGN_PROPERTY_PRESERVED"
    );
  `,
  NORMAL_DISPOSE_DESCRIPTOR_CONFLICT: `
    installRosterSceneProbe();

    const handle = window[key];

    const changed = {
      ...Object.getOwnPropertyDescriptor(window, key),
      enumerable: true
    };

    Object.defineProperty(window, key, changed);

    assert(
      caught(() => handle.dispose()).message ===
        "ROSTER_PROBE_PROPERTY_OWNERSHIP_CHANGED",
      "DESCRIPTOR_CONFLICT_REJECTED"
    );

    assert(
      same(
        Object.getOwnPropertyDescriptor(window, key),
        changed
      ) &&
      same(pushDesc(), original),
      "DESCRIPTOR_PRESERVED"
    );
  `,
  NORMAL_DISPOSE_DELETE_REJECTED_AND_RETRY: `
    let rejectDeletion = true;

    window = new Proxy(target, {
      deleteProperty(t, k) {
        return rejectDeletion
          ? false
          : Reflect.deleteProperty(t, k);
      }
    });

    installRosterSceneProbe();

    const handle = window[key];

    assert(
      caught(() => handle.dispose()).message ===
        "ROSTER_PROBE_PROPERTY_DISPOSAL_NOT_VERIFIED",
      "DELETE_FAILURE_REPORTED"
    );

    assert(
      own() &&
      window[key] === handle &&
      same(pushDesc(), original),
      "FAILED_DELETE_STATE"
    );

    rejectDeletion = false;

    assert(
      handle.dispose() === true &&
      !own() &&
      same(pushDesc(), original),
      "DELETE_RETRY"
    );
  `,
  NORMAL_DISPOSE_FALSE_DELETE_SUCCESS: `
    window = new Proxy(target, {
      deleteProperty() {
        return true;
      }
    });

    installRosterSceneProbe();

    const handle = window[key];

    assert(
      caught(() => handle.dispose()).message ===
        "ROSTER_PROBE_PROPERTY_DISPOSAL_NOT_VERIFIED",
      "FALSE_SUCCESS_REJECTED"
    );

    assert(
      own() &&
      window[key] === handle &&
      same(pushDesc(), original),
      "FAILED_DELETE_STATE"
    );
  `,
  STOP_CAPTURE_FOREIGN_PUSH_PRESERVED: `
    installRosterSceneProbe();

    const handle = window[key];

    assert(
      handle.snapshot(true).restored &&
      same(pushDesc(), original),
      "STOP_CAPTURE"
    );

    const foreign = {
      ...original,
      value: function otherPush() {}
    };

    Object.defineProperty(
      Array.prototype, "push", foreign
    );

    assert(
      handle.dispose() === true &&
      !own() &&
      same(pushDesc(), foreign),
      "LATER_PUSH_OWNER_PRESERVED"
    );
  `
};


// Locate declarations and let the public JavaScript parser
// establish each complete function-expression boundary.
function extractObservers(source) {
  const starts = [...source.matchAll(
    /^[ \t]*function installRosterSceneProbe\(\) \{[ \t]*\r?$/gm
  )];

  assert.equal(
    starts.length, 3,
    "All three observer declarations must remain covered"
  );

  return starts.map((match, i) => {
    const start =
      match.index + match[0].indexOf("function");

    const limit =
      starts[i + 1]?.index ?? source.length;

    const region = source.slice(start, limit);

    for (const endMatch of region.matchAll(
      /^[ \t]*\}[ \t]*\r?$/gm
    )) {
      const end =
        endMatch.index +
        endMatch[0].lastIndexOf("}") + 1;

      const candidate = region.slice(0, end);

      try {
        new vm.Script("(" + candidate + ")");
      } catch {
        continue;
      }

      return candidate;
    }

    throw new Error("OBSERVER_FUNCTION_BOUNDARY_UNRESOLVED");
  });
}

const runnerSource = fs.readFileSync(
  new URL("./lotuslearn-app-smoke.js", import.meta.url),
  "utf8"
);

const declarations = extractObservers(runnerSource);

assert.ok(
  declarations.every(value => value === declarations[0]),
  "Observer implementations must remain equivalent"
);

for (const [index, source] of declarations.entries()) {
  for (const [name, body] of Object.entries(cases)) {
    test("observer " + (index + 1) + " " + name, () => {
      const context = vm.createContext(
        Object.create(null),
        {
          codeGeneration: {
            strings: false,
            wasm: false
          },
          microtaskMode: "afterEvaluate"
        }
      );

      const script = new vm.Script(
        source +
        "\n(() => {\n" +
        setup +
        body +
        "\n})()"
      );

      script.runInContext(context, { timeout: 3000 });
    });
  }
}

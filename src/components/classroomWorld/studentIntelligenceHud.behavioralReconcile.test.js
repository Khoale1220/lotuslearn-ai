import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";
import { transformSync } from "esbuild";

import {
  ALLOWED_FIELDS,
  createStudentIntelligence
} from "./studentIntelligenceContract.js";

import {
  formatStudentHudLabel,
  formatStudentHudValue
} from "./classroomStudentHudPresentation.js";

import {
  captureTeacherInterventionFeedbackTargetV53,
  createClassroomInterventionFeedbackV53
} from "./classroomInterventionFeedbackV53.js";

const world = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
  "utf8"
).replace(/\r\n/g, "\n");

const css = readFileSync(
  new URL("./classroomWorld.css", import.meta.url),
  "utf8"
);

const input = {
  studentKey: "synthetic-a",
  safeLabel: "Synthetic Student A",
  learningState: "needs-review",
  strengths: ["Evidence"],
  misconceptions: ["Units"],
  interventionPriority: "medium",
  recommendedActions: ["Review units"],
  confidence: 0.87,
  provenance: {
    analysisVersion: "test-v1",
    sourceType: "synthetic"
  }
};

const canonical = createStudentIntelligence(input);

const student = Object.freeze({
  ...canonical,
  displayLabel: canonical.safeLabel
});

const matches = [
  ...world.matchAll(
    /^function createStudentHudRows\(student\) \{[\s\S]*?^\}/gm
  )
];

assert.equal(matches.length, 1);

const createRows = compileFunction(
  matches[0][0] + "\nreturn createStudentHudRows;",
  [
    "ALLOWED_FIELDS",
    "formatStudentHudLabel",
    "formatStudentHudValue"
  ]
)(
  ALLOWED_FIELDS,
  formatStudentHudLabel,
  formatStudentHudValue
);

// Compile the actual production JSX return body.
// No browser, WebGL or production network is needed.

const renderStart = world.lastIndexOf(
  "  return (\n    <section"
);

const renderEnd = world.lastIndexOf("\n}");

assert.ok(renderStart >= 0 && renderEnd > renderStart);

const compiled = transformSync(
  "function renderHud() {\n" +
  world.slice(renderStart, renderEnd) +
  "\n}",
  {
    loader: "jsx",
    jsxFactory: "h"
  }
).code;

function render(overrides = {}) {
  const calls = [];

  const context = {
    h(type, props, ...children) {
      return {
        type,
        props: props ?? {},
        children
      };
    },

    mountRef: { current: null },
    selectedKeyRef: { current: null },

    controlsRef: {
      current: {
        lock: () => calls.push("lock")
      }
    },

    rosterStatus: "30 / 30 student seats occupied",
    error: "",
    locked: false,
    startupReady: true,
    shadeStatus: "1 OPEN / 2 OPEN / 3 OPEN",
    doorStatus: "closed",
    headphoneStatus: "on-desk",

    selectedStudentKey: null,
    selectedStudent: null,
    rows: [],

    closeStudentHud: () => calls.push("close"),
    onTeacherIntervention: () => calls.push("unexpected-direct-call"),
    applySelectedIntervention: () => calls.push("apply"),

    pending: false,
    interventionFeedback: null,
    interventionError: "",

    ...overrides
  };

  const tree = compileFunction(
    compiled + "\nreturn renderHud;",
    Object.keys(context)
  )(...Object.values(context))();

  return { tree, calls, context };
}

function nodes(root) {
  if (Array.isArray(root)) {
    return root.flatMap(nodes);
  }

  if (!root || typeof root !== "object") {
    return [];
  }

  return [
    root,
    ...(root.children ?? []).flatMap(nodes)
  ];
}

function text(root) {
  if (Array.isArray(root)) {
    return root.map(text).join(" ");
  }

  if (typeof root === "string" ||
      typeof root === "number") {
    return String(root);
  }

  if (!root || typeof root !== "object") {
    return "";
  }

  return (root.children ?? []).map(text).join(" ");
}

function byClass(root, name) {
  return nodes(root).filter(
    node => node.props.className === name
  );
}

function selected(overrides = {}) {
  return render({
    selectedStudentKey: student.studentKey,
    selectedStudent: student,
    selectedKeyRef: { current: student.studentKey },
    rows: createRows(student),
    ...overrides
  });
}

test("Empty selection produces no fabricated HUD rows", () => {
  assert.deepEqual(createRows(null), []);
  assert.deepEqual(createRows(undefined), []);
});

test("Actual HUD projection follows the canonical allowlist", () => {
  assert.deepEqual(
    createRows(student).map(row => row.field),
    ALLOWED_FIELDS.filter(
      field => field !== "studentKey" &&
        field !== "safeLabel"
    )
  );
});

test("HUD formats labels and confidence using retained helpers", () => {
  const rows = createRows(student);

  assert.equal(
    rows.find(row => row.field === "confidence").value,
    "87%"
  );

  assert.equal(
    rows.find(row => row.field === "learningState").label,
    "LEARNING STATE"
  );
});

test("Contract rejects forbidden fields and nested provenance data", () => {
  for (const field of [
    "rawSubmission",
    "rawSubmissions",
    "studentName",
    "email",
    "rawAnalysis"
  ]) {
    assert.throws(() =>
      createStudentIntelligence({
        ...input,
        [field]: "PRIVATE_SENTINEL"
      })
    );

    assert.throws(() =>
      createStudentIntelligence({
        ...input,
        provenance: {
          ...input.provenance,
          [field]: "PRIVATE_SENTINEL"
        }
      })
    );
  }
});

test("Unexpected top-level fields are not projected into HUD rows", () => {
  const rows = createRows({
    ...student,
    rawSubmission: "PRIVATE_SENTINEL",
    email: "PRIVATE_SENTINEL"
  });

  assert.doesNotMatch(
    JSON.stringify(rows),
    /PRIVATE_SENTINEL|rawSubmission|email/
  );
});

test("Runtime selection remains keyed and raw-data free", () => {
  assert.match(
    world,
    /intelligenceStore\.requireStudent\(selectedStudentKey\)/
  );

  assert.match(
    world,
    /record\?\.studentKey === selectedStudentKey/
  );

  assert.doesNotMatch(
    world,
    /\b(?:rawSubmission|rawSubmissions|studentName|email|rawAnalysis)\b/
  );
});

test("Crosshair is visible only during locked gameplay", () => {
  const crosshairs = root =>
    nodes(root).filter(node =>
      node.type === "span" &&
      node.props["aria-hidden"] === "true" &&
      text(node).trim() === "+"
    );

  assert.equal(
    crosshairs(render().tree).length,
    0
  );

  assert.equal(
    crosshairs(render({ locked: true }).tree).length,
    1
  );

  assert.equal(
    crosshairs(selected({ locked: true }).tree).length,
    0
  );
});

test("Actual viewport click respects student inspection", () => {
  const normal = render();

  byClass(
    normal.tree,
    "cw-world__viewport"
  )[0].props.onClick();

  assert.deepEqual(normal.calls, ["lock"]);

  const inspecting = selected();

  byClass(
    inspecting.tree,
    "cw-world__viewport"
  )[0].props.onClick();

  assert.deepEqual(inspecting.calls, []);
});

test("Actual student dialog renders identity, rows and explicit dismissal", () => {
  const normal = render();

  assert.equal(
    byClass(normal.tree, "cw-world__student-hud").length,
    0
  );

  const s = selected();

  const dialogs = byClass(
    s.tree,
    "cw-world__student-hud"
  );

  assert.equal(dialogs.length, 1);
  assert.equal(dialogs[0].props.role, "dialog");

  assert.equal(
    dialogs[0].props["aria-label"],
    "Student intelligence"
  );

  assert.ok(text(dialogs[0]).includes(student.displayLabel));
  assert.ok(!text(dialogs[0]).includes(student.studentKey));

  assert.equal(
    byClass(
      dialogs[0],
      "cw-world__student-hud-row"
    ).length,
    createRows(student).length
  );

  byClass(
    dialogs[0],
    "cw-world__student-hud-close"
  )[0].props.onClick();

  assert.deepEqual(s.calls, ["close"]);
});

test("Actual intervention UI binds pending, callback and accessible feedback", () => {
  const feedback = createClassroomInterventionFeedbackV53({
    status: { phase: "pending" },
    selectedStudent: student,
    target: captureTeacherInterventionFeedbackTargetV53(student)
  });

  const s = selected({
    pending: true,
    interventionFeedback: feedback
  });

  const buttons = byClass(
    s.tree,
    "classroom-world__teacher-intervention-trigger"
  );

  assert.equal(buttons.length, 1);
  assert.equal(buttons[0].props.disabled, true);
  assert.equal(buttons[0].props["aria-busy"], true);
  assert.equal(text(buttons[0]), "SAVING...");

  const status = byClass(
    s.tree,
    "classroom-world__teacher-intervention-status"
  );

  assert.equal(status.length, 1);
  assert.equal(status[0].props.role, "status");
  assert.equal(status[0].props["aria-live"], "polite");

  assert.equal(
    status[0].props["data-student-key"],
    undefined
  );

  const ready = selected();

  const button = byClass(
    ready.tree,
    "classroom-world__teacher-intervention-trigger"
  )[0];

  assert.equal(button.props.disabled, false);
  assert.equal(text(button), "APPLY INTERVENTION");

  button.props.onClick();

  assert.deepEqual(ready.calls, ["apply"]);
});

test("Intervention control is absent without an authorized callback", () => {
  const s = selected({
    onTeacherIntervention: null
  });

  assert.equal(
    byClass(
      s.tree,
      "classroom-world__teacher-intervention-trigger"
    ).length,
    0
  );
});

test("Retained student HUD preserves pixel styling", () => {
  assert.match(css, /CW05-C2C3B-STUDENT-HUD/);
  assert.match(css, /image-rendering:\s*pixelated/);
  assert.match(css, /cw-world__student-hud-row/);
});


test("Startup keeps viewport inert until successful first render", () => {
  const match = world.match(/^        activate: \(\) => \{[\s\S]*?^        \},/m);

  assert.ok(match);

  const expression = match[0].trim()
    .slice("activate: ".length, -1);

  const controls = { lock() {} };
  const controlsRef = { current: null };
  const calls = [];

  let lost = false;
  let failRender = false;

  const context = {
    controls,
    controlsRef,

    renderer: {
      getContext: () => ({
        isContextLost: () => lost
      })
    },

    document: {},

    frameTimer: {
      connect: () => calls.push("connect"),
      reset: () => calls.push("reset")
    },

    tick() {
      assert.equal(controlsRef.current, null);

      calls.push("render");

      if (failRender) {
        throw new Error("render failure");
      }
    },

    setStartupReady(value) {
      assert.equal(value, true);
      assert.equal(controlsRef.current, controls);

      calls.push("ready");
    }
  };

  const activate = compileFunction(
    "return " + expression + ";",
    Object.keys(context)
  )(...Object.values(context));

  const preparing = render({
    startupReady: false,
    controlsRef: { current: null }
  });

  assert.ok(
    text(preparing.tree).includes(
      "PREPARING CLASSROOM..."
    )
  );

  byClass(
    preparing.tree,
    "cw-world__viewport"
  )[0].props.onClick();

  assert.deepEqual(preparing.calls, []);

  lost = true;

  assert.throws(
    activate,
    /context is unavailable/
  );

  assert.deepEqual(calls, []);
  assert.equal(controlsRef.current, null);

  lost = false;
  failRender = true;

  assert.throws(activate, /render failure/);

  assert.equal(controlsRef.current, null);

  assert.deepEqual(
    calls,
    ["connect", "reset", "render"]
  );

  calls.length = 0;
  failRender = false;

  activate();

  assert.deepEqual(
    calls,
    ["connect", "reset", "render", "ready"]
  );

  const ready = render();

  byClass(
    ready.tree,
    "cw-world__viewport"
  )[0].props.onClick();

  assert.deepEqual(ready.calls, ["lock"]);

  assert.ok(
    text(ready.tree).includes("CLICK ROOM TO WALK")
  );

  assert.equal(
    world.split("controlsRef.current = controls;").length - 1,
    1
  );
});

test("Actual frame cancellation is singular and idempotent even for handle zero", () => {
  const match = world.match(/^    function stopFrame\(\) \{[\s\S]*?^    \}/m);

  assert.ok(match);

  const calls = [];

  const build = compileFunction(
    "let frame = 0;\n" + match[0] +
    "\nreturn { stopFrame, getFrame: () => frame };",
    ["cancelAnimationFrame"]
  );

  const h = build(id => calls.push(id));

  h.stopFrame();
  h.stopFrame();

  assert.deepEqual(calls, [0]);
  assert.equal(h.getFrame(), null);

  assert.equal(
    world.split("cancelAnimationFrame(frame);").length - 1,
    1
  );

  assert.equal(
    world.split("stopFrame();").length - 1,
    2
  );

  assert.match(
    world,
    /onError: caught => \{\s*controlsRef\.current = null;\s*stopFrame\(\);/
  );

  assert.match(
    world,
    /return \(\) => \{\s*startup\?\.cancel\(\);\s*stopFrame\(\);\s*frameTimer\.dispose\(\);/
  );
});

test("Legacy HUD projects sanitized rows without duplicating safeLabel", () => {
  const legacy = readFileSync(
    new URL("./ClassroomWorld.jsx", import.meta.url), "utf8"
  ).replace(/\r\n/g, "\n");

  const match = legacy.match(
    /^function createStudentHudRows\(student\) \{[\s\S]*?^\}/m
  );

  assert.ok(match);

  const createRows = compileFunction(
    match[0] + "\nreturn createStudentHudRows;",
    ["ALLOWED_FIELDS", "formatStudentHudLabel", "formatStudentHudValue"]
  )(ALLOWED_FIELDS, formatStudentHudLabel, formatStudentHudValue);

  assert.deepEqual(
    createRows(student).map(row => row.field),
    ALLOWED_FIELDS.filter(
      field => field !== "studentKey" && field !== "safeLabel"
    )
  );
});
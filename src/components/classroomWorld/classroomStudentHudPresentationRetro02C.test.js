import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { runInNewContext } from "node:vm";

import {
  ALLOWED_FIELDS
} from "./studentIntelligenceContract.js";

import {
  formatStudentHudLabel,
  formatStudentHudValue
} from "./classroomStudentHudPresentation.js";

test("shared HUD label formatter preserves the existing presentation", () => {
  for (const [input, expected] of [
    ["confidence", "CONFIDENCE"],
    ["supportTier", "SUPPORT TIER"],
    ["teacher_decision", "TEACHER DECISION"],
    ["misconception-clusters", "MISCONCEPTION CLUSTERS"],
    ["support_tier-level", "SUPPORT TIER LEVEL"]
  ]) {
    assert.equal(
      formatStudentHudLabel(input),
      expected
    );
  }
});

test("shared HUD preserves missing, boolean, percentage and numeric values", () => {
  for (const [input, expected] of [
    [undefined, "\u2014"],
    [null, "\u2014"],
    ["", "\u2014"],
    [true, "YES"],
    [false, "NO"],
    [0, "0%"],
    [0.125, "13%"],
    [0.5, "50%"],
    [0.999, "100%"],
    [1, "100%"],
    [1.25, "1.25"],
    [-1, "-1"],
    [NaN, "NaN"],
    [Infinity, "Infinity"]
  ]) {
    assert.equal(
      formatStudentHudValue(input),
      expected
    );
  }
});

test("shared HUD preserves existing array and object formatting", () => {
  assert.equal(
    formatStudentHudValue([]),
    "\u2014"
  );

  assert.equal(
    formatStudentHudValue(["a", "b"]),
    "a \u2022 b"
  );

  assert.equal(
    formatStudentHudValue([1, true, null]),
    "1 \u2022 true \u2022 null"
  );

  assert.equal(
    formatStudentHudValue({ synthetic: true }),
    '{"synthetic":true}'
  );

  assert.equal(
    formatStudentHudValue("synthetic"),
    "synthetic"
  );
});

const components = [
  [
    "./EliteClassroomPreviewWorld.jsx",
    "export default function EliteClassroomPreviewWorld("
  ]
];

function sourceFor(file) {
  return readFileSync(
    new URL(file, import.meta.url),
    "utf8"
  ).replace(/\r\n/g, "\n");
}

function getActualRowBuilder(source, endMarker) {
  const start = source.indexOf(
    "function createStudentHudRows(student)"
  );

  const end = source.indexOf(endMarker, start + 1);

  assert.ok(start >= 0 && end > start);

  const code = source.slice(start, end).trim();

  return runInNewContext(
    "(" + code + ")",
    {
      ALLOWED_FIELDS,
      formatStudentHudLabel,
      formatStudentHudValue
    },
    { timeout: 1000 }
  );
}

test("active Elite runtime imports the single shared formatter authority", () => {
  for (const [file] of components) {
    const source = sourceFor(file);

    assert.match(
      source,
      /import\s*\{\s*formatStudentHudLabel,\s*formatStudentHudValue\s*\}\s*from\s*"\.\/classroomStudentHudPresentation\.js"/u
    );

    assert.doesNotMatch(
      source,
      /function\s+formatStudentHud(?:Label|Value)\s*\(/u
    );
  }
});

test("actual Elite HUD row builder displays only allowlisted fields", () => {
  const fields = ALLOWED_FIELDS.filter(
    field =>
      field !== "studentKey" &&
      field !== "safeLabel" &&
      field !== "displayLabel"
  );

  const record = Object.freeze({
    ...Object.fromEntries(
      fields.map(field => [
        field,
        field === "provenance"
          ? Object.freeze({
              sourceType: "classroom-world",
              analysisVersion: "test-v1"
            })
          : 0.5
      ])
    ),

    studentKey: "synthetic-id",
    displayLabel: "Synthetic Student",
    safeLabel: "Synthetic Student",
    unapprovedField: "DO_NOT_RENDER_THIS_VALUE"
  });

  const expected = fields.map(field => ({
    field,
    label: formatStudentHudLabel(field),
    value: formatStudentHudValue(record[field], field)
  }));

  for (const [file, endMarker] of components) {
    const buildRows = getActualRowBuilder(
      sourceFor(file),
      endMarker
    );

    // Convert cross-realm results to plain local objects.

    const rows = JSON.parse(
      JSON.stringify(buildRows(record))
    );

    assert.deepEqual(rows, expected);

    const provenanceRow = rows.find(row => row.field === "provenance");
    assert.ok(provenanceRow);
    assert.ok(provenanceRow.value.startsWith("SOURCE: Classroom World"));
    assert.ok(provenanceRow.value.includes("VERSION: test-v1"));
    assert.ok(!provenanceRow.value.includes("sourceType"));

    assert.ok(
      !JSON.stringify(rows).includes(
        "DO_NOT_RENDER_THIS_VALUE"
      )
    );

    assert.ok(
      !rows.some(row =>
        row.field === "studentKey" ||
        row.field === "safeLabel" ||
        row.field === "displayLabel"
      )
    );

    assert.equal(buildRows(null).length, 0);
  }
});

import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";
import { persistTeacherInterventionViaPython } from "../../../server/services/teacherInterventionBridge.js";

const base = Object.freeze({
  interventionKey: "bfa426ba-74df-438b-8df4-0cf4f3a3bf77",
  studentKey: "synthetic-student",
  actionType: "probe_understanding",
  analysisKey: null,
  createdAt: "2026-11-29T00:00:00.123456Z",
  provenance: {
    source: "classroom-world",
    nested: { a: 1, b: 2 },
  },
});

function spawnWith(reply) {
  return () => {
    const child = new EventEmitter();

    child.stdout = new PassThrough();
    child.stderr = new PassThrough();

    child.stdin = new Writable({
      write(_chunk, _encoding, next) {
        next();
      },
    });

    child.kill = () => true;

    queueMicrotask(() => {
      child.stdout.end(`${JSON.stringify(reply)}\n`);
      child.stderr.end();
      child.emit("close", 0);
    });

    return child;
  };
}

function request(command, acknowledged) {
  return persistTeacherInterventionViaPython(command, {
    env: {
      LOTUSLEARN_DATABASE_URL: "synthetic",
      LOTUSLEARN_PYTHON_BIN: "synthetic-python",
    },
    spawnImpl: spawnWith({
      ok: true,
      created: true,
      intervention: acknowledged,
    }),
    timeoutMs: 2000,
  });
}

for (const [name, acknowledged] of [
  ["exact", base],
  [
    "equivalent timezone",
    {
      ...base,
      createdAt: "2026-11-29T07:00:00.123456+07:00",
    },
  ],
  [
    "trimmed strings",
    {
      ...base,
      studentKey: " synthetic-student ",
      actionType: "probe_understanding  ",
    },
  ],
  [
    "reordered provenance",
    {
      ...base,
      provenance: {
        nested: { b: 2, a: 1 },
        source: "classroom-world",
      },
    },
  ],
  [
    "UUID uppercase",
    {
      ...base,
      interventionKey: base.interventionKey.toUpperCase(),
    },
  ],
]) {
  test(`accepts ${name} canonical acknowledgement`, async () => {
    assert.deepEqual(await request(base, acknowledged), {
      created: true,
      intervention: acknowledged,
    });
  });
}

for (const [name, acknowledged] of [
  [
    "other intervention",
    {
      ...base,
      interventionKey:
        "11f426ba-74df-438b-8df4-0cf4f3a3bf77",
    },
  ],
  [
    "other student",
    { ...base, studentKey: "other-student" },
  ],
  [
    "other action",
    { ...base, actionType: "provide_hint" },
  ],
  [
    "other analysis key",
    { ...base, analysisKey: "another-analysis" },
  ],
  [
    "other timestamp",
    {
      ...base,
      createdAt: "2026-11-29T00:00:00.123457Z",
    },
  ],
  [
    "microsecond mismatch",
    {
      ...base,
      createdAt: "2026-11-29T00:00:00.123455Z",
    },
  ],
  [
    "other provenance",
    {
      ...base,
      provenance: { source: "changed" },
    },
  ],
  [
    "missing provenance",
    Object.fromEntries(
      Object.entries(base).filter(
        ([key]) => key !== "provenance"
      )
    ),
  ],
  [
    "missing analysis key",
    Object.fromEntries(
      Object.entries(base).filter(
        ([key]) => key !== "analysisKey"
      )
    ),
  ],
  [
    "extra field",
    { ...base, unexpectedField: 1 },
  ],
  [
    "invalid timestamp",
    { ...base, createdAt: "yesterday" },
  ],
]) {
  test(`rejects ${name} acknowledgement`, async () => {
    await assert.rejects(
      request(base, acknowledged),
      {
        code: "PYTHON_BRIDGE_ACK_MISMATCH",
      }
    );
  });
}

test(
  "accepts omitted analysis key in command but canonical null in acknowledgement",
  async () => {
    const command = { ...base };
    delete command.analysisKey;

    assert.equal(
      (await request(command, base)).created,
      true,
    );
  }
);

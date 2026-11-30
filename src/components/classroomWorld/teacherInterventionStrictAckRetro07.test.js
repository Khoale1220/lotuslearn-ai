import assert from "node:assert/strict";
import test from "node:test";
import { EventEmitter } from "node:events";
import { PassThrough, Writable } from "node:stream";

import {
  persistTeacherInterventionViaPython,
} from "../../../server/services/teacherInterventionBridge.js";

const intervention = Object.freeze({
  interventionKey: "bfa426ba-74df-438b-8df4-0cf4f3a3bf77",
  studentKey: "synthetic-student",
  actionType: "probe_understanding",
  analysisKey: null,
  createdAt: "2026-11-29T00:00:00Z",
  provenance: { source: "classroom-world" },
});

const mockEnv = Object.freeze({
  LOTUSLEARN_DATABASE_URL: "synthetic-no-connection",
  LOTUSLEARN_PYTHON_BIN: "synthetic-python",
});

function fakeSpawn(result, exitCode = 0) {
  return () => {
    const child = new EventEmitter();

    child.stdout = new PassThrough();
    child.stderr = new PassThrough();

    child.stdin = new Writable({
      write(_chunk, _encoding, callback) {
        callback();
      },
    });

    child.kill = () => true;

    queueMicrotask(() => {
      const stdout = typeof result === "string"
        ? result
        : `${JSON.stringify(result)}\n`;

      child.stdout.end(stdout);
      child.stderr.end();
      child.emit("close", exitCode);
    });

    return child;
  };
}

async function persistWith(response, exitCode = 0) {
  return persistTeacherInterventionViaPython(intervention, {
    env: mockEnv,
    spawnImpl: fakeSpawn(response, exitCode),
    timeoutMs: 2000,
  });
}

for (const created of [true, false]) {
  test(`accepts explicit boolean created=${created}`, async () => {
    const result = await persistWith({
      ok: true,
      created,
      intervention,
    });

    assert.deepEqual(result, {
      created,
      intervention,
    });
  });
}

for (const [label, created] of [
  ["null", null],
  ["zero", 0],
  ["one", 1],
  ["string true", "true"],
  ["string false", "false"],
  ["object", {}],
  ["array", []],
  ["missing", undefined],
]) {
  test(`rejects malformed created: ${label}`, async () => {
    await assert.rejects(
      persistWith({
        ok: true,
        created,
        intervention,
      }),
      { code: "PYTHON_BRIDGE_INVALID_RESPONSE" },
    );
  });
}

for (const [label, record] of [
  ["null", null],
  ["number", 2],
  ["string", "intervention"],
  ["array", []],
  ["missing", undefined],
]) {
  test(`rejects malformed intervention: ${label}`, async () => {
    await assert.rejects(
      persistWith({
        ok: true,
        created: true,
        intervention: record,
      }),
      { code: "PYTHON_BRIDGE_INVALID_RESPONSE" },
    );
  });
}

test("never accepts success on nonzero child exit", async () => {
  await assert.rejects(
    persistWith({
      ok: true,
      created: true,
      intervention,
    }, 70),
    { code: "PYTHON_BRIDGE_FAILED" },
  );
});

test("rejects invalid JSON", async () => {
  await assert.rejects(
    persistWith("not json\n"),
    { code: "PYTHON_BRIDGE_INVALID_RESPONSE" },
  );
});
import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { compileFunction } from "node:vm";
import { randomUUID } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import express from "express";

import {
  createTeacherInterventionController
} from "../../../server/controllers/teacherInterventionController.js";

import {
  validateTeacherInterventionPayload
} from "../../../server/validation/teacherInterventionValidation.js";

import {
  persistTeacherInterventionViaPython
} from "../../../server/services/teacherInterventionBridge.js";

import {
  createTeacherInterventionCommand,
  materializeTeacherIntervention
} from "./teacherInterventionCommand.js";

import {
  persistTeacherInterventionCommand,
  TEACHER_INTERVENTION_ENDPOINT
} from "./teacherInterventionClient.js";

import {
  createPendingTeacherInterventionStatus,
  createSuccessTeacherInterventionStatus,
  createFailureTeacherInterventionStatus
} from "./teacherInterventionStatus.js";

const intent = Object.freeze({
  studentKey: "student-synthetic-retro07",
  actionType: "probe_understanding"
});

function command(overrides = {}) {
  return {
    interventionKey: randomUUID(),
    studentKey: intent.studentKey,
    actionType: intent.actionType,
    createdAt: new Date().toISOString(),
    provenance: {
      source: "classroom-world"
    },
    ...overrides
  };
}

function codedError(code, message) {
  return Object.assign(
    new Error(message),
    { code }
  );
}

async function fixture(t) {
  const state = {
    requests: [],
    statuses: [],
    rows: new Map(),
    calls: 0,
    writes: 0,
    failure: null,
    override: null
  };

  const handler =
    createTeacherInterventionController({
      persistIntervention: async payload => {
        state.calls++;

        if (state.failure) {
          throw state.failure;
        }

        const previous =
          state.rows.get(payload.interventionKey);

        if (previous) {
          if (!isDeepStrictEqual(previous, payload)) {
            throw codedError(
              "INTERVENTION_CONFLICT",
              "conflicting replay"
            );
          }

          return {
            created: false,
            intervention: previous
          };
        }

        const row = structuredClone(payload);

        state.rows.set(
          payload.interventionKey,
          row
        );

        state.writes++;

        return {
          created: true,
          intervention: row
        };
      }
    });

  const app = express();

  app.use(express.json({ limit: "64kb" }));

  app.post(
    TEACHER_INTERVENTION_ENDPOINT,
    (req, res, next) => {
      state.requests.push(
        structuredClone(req.body)
      );

      if (state.override) {
        return state.override(req, res);
      }

      Promise.resolve(handler(req, res)).catch(next);
    }
  );

  const server = await new Promise((resolve, reject) => {
    const listener = app.listen(
      0,
      "127.0.0.1",
      () => resolve(listener)
    );

    listener.once("error", reject);
  });

  t.after(async () => {
    await new Promise((resolve, reject) => {
      server.close(error => {
        if (error) reject(error);
        else resolve();
      });

      server.closeAllConnections();
    });
  });

  const origin =
    "http://127.0.0.1:" + server.address().port;

  function persist(payload) {
    return persistTeacherInterventionCommand(
      payload,
      {
        fetchImpl: async (url, options) => {
          assert.equal(
            url,
            TEACHER_INTERVENTION_ENDPOINT
          );

          assert.equal(options.method, "POST");

          const response = await fetch(
            origin + url,
            {
              ...options,
              signal: AbortSignal.timeout(5000)
            }
          );

          state.statuses.push(response.status);

          return response;
        }
      }
    );
  }

  return {
    state,
    persist
  };
}

// Execute the exact App handler rather than
// writing a replacement orchestration function.

function appHarness(persist) {
  const source = readFileSync(
    new URL("../../App.jsx", import.meta.url),
    "utf8"
  );

  const matches = [...source.matchAll(
    /const\s+handleTeacherIntervention\s*=\s*\(input\)\s*=>\s*\{[\s\S]*?return intervention;\s*\};/g
  )];

  assert.equal(matches.length, 1);

  const inFlight = { current: null };
  const retryRef = { current: new Map() };
  const statuses = [];

  let last = null;
  let resolveSettled;

  const settled = new Promise(resolve => {
    resolveSettled = resolve;
  });

  const dependencies = {
    teacherInterventionInFlightRef: inFlight,
    teacherInterventionRetryRef: retryRef,
    createTeacherInterventionCommand,
    materializeTeacherIntervention,
    createPendingTeacherInterventionStatus,
    createSuccessTeacherInterventionStatus,
    createFailureTeacherInterventionStatus,

    persistTeacherInterventionCommand: persist,

    setLastTeacherIntervention(value) {
      last = value;
    },

    setTeacherInterventionStatus(value) {
      statuses.push(value);

      if (value.phase !== "pending") {
        resolveSettled(value);
      }
    }
  };

  const factory = compileFunction(
    matches[0][0] +
    "\nreturn handleTeacherIntervention;",
    Object.keys(dependencies)
  );

  return {
    submit: factory(...Object.values(dependencies)),
    statuses,
    settled,
    inFlight,
    last: () => last
  };
}

test(
  "Actual App command reaches HTTP 201 and remains single flight",
  { timeout: 15000 },
  async t => {
    const { state, persist } = await fixture(t);
    const app = appHarness(persist);

    const sent = app.submit(intent);

    assert.equal(
      app.statuses[0].phase,
      "pending"
    );

    assert.throws(
      () => app.submit(intent),
      /already being saved/
    );

    assert.match(
      sent.interventionKey,
      /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
    );

    assert.doesNotThrow(() =>
      validateTeacherInterventionPayload(sent)
    );

    const final = await app.settled;

    assert.equal(final.phase, "success");
    assert.equal(app.inFlight.current, null);
    assert.equal(app.last(), sent);

    assert.deepEqual(
      app.statuses.map(s => s.phase),
      ["pending", "success"]
    );

    assert.deepEqual(state.statuses, [201]);
    assert.equal(state.requests.length, 1);
    assert.equal(state.calls, 1);
    assert.equal(state.writes, 1);

    assert.deepEqual(
      state.requests[0],
      sent
    );

    assert.equal(
      state.rows.get(sent.interventionKey).studentKey,
      intent.studentKey
    );
  }
);

test(
  "Exact HTTP replay returns 200 without a second write",
  { timeout: 15000 },
  async t => {
    const { state, persist } = await fixture(t);

    const input = command();

    const first = await persist(input);
    const replay = await persist(input);

    assert.equal(first.ok, true);
    assert.equal(first.created, true);

    assert.equal(replay.ok, true);
    assert.equal(replay.created, false);

    assert.deepEqual(
      replay.intervention,
      first.intervention
    );

    assert.deepEqual(state.statuses, [201, 200]);
    assert.equal(state.calls, 2);
    assert.equal(state.writes, 1);
    assert.equal(state.rows.size, 1);
  }
);

test(
  "Conflicting HTTP replay returns 409",
  { timeout: 15000 },
  async t => {
    const { state, persist } = await fixture(t);
    const input = command();

    await persist(input);

    await assert.rejects(
      () => persist({
        ...input,
        actionType: "provide_hint"
      }),
      error =>
        error.status === 409 &&
        error.code === "INTERVENTION_CONFLICT"
    );

    assert.deepEqual(state.statuses, [201, 409]);
    assert.equal(state.writes, 1);

    assert.equal(
      state.rows.get(input.interventionKey).actionType,
      input.actionType
    );
  }
);

test(
  "Invalid UUID and privacy-bearing payload fail before persistence",
  { timeout: 15000 },
  async t => {
    const { state, persist } = await fixture(t);

    const invalid = [
      command({
        interventionKey:
          "intervention-" + randomUUID()
      }),

      command({
        provenance: {
          source: "classroom-world",
          nested: {
            student_name: "synthetic-forbidden-value"
          }
        }
      }),

      command({
        unexpectedField: true
      })
    ];

    for (const input of invalid) {
      await assert.rejects(
        () => persist(input),
        error =>
          error.status === 400 &&
          error.code ===
            "TEACHER_INTERVENTION_VALIDATION_ERROR"
      );
    }

    assert.deepEqual(
      state.statuses,
      [400, 400, 400]
    );

    assert.equal(state.calls, 0);
    assert.equal(state.writes, 0);
  }
);

test(
  "HTTP 503 becomes sanitized App error status",
  { timeout: 15000 },
  async t => {
    const { state, persist } = await fixture(t);

    state.failure = codedError(
      "PERSISTENCE_ERROR",
      "synthetic-private-infrastructure-detail"
    );

    const app = appHarness(persist);

    app.submit(intent);

    const final = await app.settled;

    assert.equal(final.phase, "error");
    assert.equal(final.message, "INTERVENTION FAILED");

    assert.doesNotMatch(
      JSON.stringify(final),
      /synthetic-private-infrastructure-detail/
    );

    assert.equal(app.inFlight.current, null);
    assert.deepEqual(state.statuses, [503]);
    assert.equal(state.writes, 0);
  }
);

test(
  "HTTP 409 becomes App conflict status",
  { timeout: 15000 },
  async t => {
    const { state, persist } = await fixture(t);

    state.failure = codedError(
      "INTERVENTION_CONFLICT",
      "synthetic conflict"
    );

    const app = appHarness(persist);

    app.submit(intent);

    const final = await app.settled;

    assert.equal(final.phase, "conflict");

    assert.equal(
      final.message,
      "INTERVENTION CONFLICT"
    );

    assert.equal(app.inFlight.current, null);
    assert.deepEqual(state.statuses, [409]);
    assert.equal(state.writes, 0);
  }
);

test(
  "Malformed or contradictory HTTP success envelopes fail closed",
  { timeout: 15000 },
  async t => {
    const { state, persist } = await fixture(t);

    const input = command();

    const cases = [
      res => res.status(200).json(null),

      res => res.status(200).json({
        ok: false,
        created: false,
        intervention: input
      }),

      res => res.status(201).json({
        ok: true,
        created: true
      }),

      res => res.status(200).json({
        ok: true,
        created: true,
        intervention: input
      }),

      res => res.status(201).json({
        ok: true,
        created: true,
        intervention: []
      }),

      res => res.status(200)
        .type("application/json")
        .send("invalid-json")
    ];

    for (const respond of cases) {
      state.override = (_req, res) => respond(res);

      await assert.rejects(
        () => persist(input),
        error => error.code === "INVALID_RESPONSE"
      );
    }

    assert.equal(state.requests.length, cases.length);
    assert.equal(state.calls, 0);
    assert.equal(state.writes, 0);
  }
);

test(
  "Invalid 2xx acknowledgement never becomes App success",
  { timeout: 15000 },
  async t => {
    const { state, persist } = await fixture(t);

    state.override = (_req, res) =>
      res.status(200).json({});

    const app = appHarness(persist);

    app.submit(intent);

    const final = await app.settled;

    assert.equal(final.phase, "error");

    assert.deepEqual(
      app.statuses.map(value => value.phase),
      ["pending", "error"]
    );

    assert.equal(app.inFlight.current, null);
    assert.equal(state.writes, 0);
  }
);

test(
  "Unconfigured Python bridge rejects without spawning a process",
  async () => {
    let spawned = 0;

    await assert.rejects(
      () => persistTeacherInterventionViaPython(
        command(),
        {
          env: {},
          spawnImpl() {
            spawned++;
            throw new Error("Unexpected process spawn");
          }
        }
      ),
      error =>
        error.code === "PERSISTENCE_NOT_CONFIGURED"
    );

    assert.equal(spawned, 0);
  }
);

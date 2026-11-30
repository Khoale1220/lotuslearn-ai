import { spawn } from "node:child_process";
import path from "node:path";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";

const MODULE_DIRECTORY = path.dirname(fileURLToPath(import.meta.url));

const PIPELINE_SOURCE_DIRECTORY =
  path.basename(MODULE_DIRECTORY) === "services" &&
  path.basename(path.dirname(MODULE_DIRECTORY)) === "server"
    ? path.resolve(MODULE_DIRECTORY, "../../pipelines/src")
    : path.basename(MODULE_DIRECTORY) === "dist"
      ? path.resolve(MODULE_DIRECTORY, "../pipelines/src")
      : null;

const DEFAULT_TIMEOUT_MS = 10_000;
const MAX_STDOUT_BYTES = 128 * 1024;
const MAX_STDERR_BYTES = 16 * 1024;

class TeacherInterventionBridgeError extends Error {
  constructor(code, message, options = {}) {
    super(message, options);

    this.name = "TeacherInterventionBridgeError";
    this.code = code;
  }
}

function resolvePythonCommand(env) {
  if (
    typeof env.LOTUSLEARN_PYTHON_BIN === "string" &&
    env.LOTUSLEARN_PYTHON_BIN.trim()
  ) {
    return env.LOTUSLEARN_PYTHON_BIN.trim();
  }

  return process.platform === "win32"
    ? "python"
    : "python3";
}

function createChildEnvironment(env) {
  const existingPythonPath =
    typeof env.PYTHONPATH === "string"
      ? env.PYTHONPATH
      : "";

  return {
    ...env,
    PYTHONPATH: [
      PIPELINE_SOURCE_DIRECTORY,
      existingPythonPath,
    ]
      .filter(Boolean)
      .join(path.delimiter),
    PYTHONUNBUFFERED: "1",
    PYTHONDONTWRITEBYTECODE: "1",
  };
}

function decodeResponse(stdoutText) {
  const lines = stdoutText
    .split(/\r?\n/u)
    .map((line) => line.trim())
    .filter(Boolean);

  if (lines.length === 0) {
    throw new TeacherInterventionBridgeError(
      "PYTHON_BRIDGE_EMPTY_RESPONSE",
      "teacher intervention persistence returned no response",
    );
  }

  try {
    return JSON.parse(lines.at(-1));
  } catch {
    throw new TeacherInterventionBridgeError(
      "PYTHON_BRIDGE_INVALID_RESPONSE",
      "teacher intervention persistence returned invalid JSON",
    );
  }
}


function retro07CanonicalUuid(value) {
  if (typeof value !== "string") return null;

  const hex = value.trim()
    .replace(/^urn:uuid:/iu, "")
    .replace(/^\{|\}$/gu, "")
    .replace(/-/gu, "")
    .toLowerCase();

  if (!/^[0-9a-f]{32}$/u.test(hex)) return null;

  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function retro07TimestampMicros(value) {
  if (typeof value !== "string") return null;

  const match = /^(\d{4})-(\d{2})-(\d{2})[Tt ](\d{2}):(\d{2}):(\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}:\d{2})$/u.exec(value.trim());

  if (!match) return null;

  const base = `${match[1]}-${match[2]}-${match[3]}T${match[4]}:${match[5]}:${match[6]}${match[8]}`;

  const ms = Date.parse(base);

  if (!Number.isFinite(ms)) return null;

  const microseconds = Number(
    (match[7] ?? "").slice(0, 6).padEnd(6, "0")
  );

  return (
    BigInt(ms) * 1000n + BigInt(microseconds)
  ).toString();
}

function retro07StableJson(value) {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean"
  ) {
    return JSON.stringify(value);
  }

  if (typeof value === "number") {
    return Number.isFinite(value)
      ? JSON.stringify(value)
      : null;
  }

  if (Array.isArray(value)) {
    const parts = value.map(retro07StableJson);

    return parts.every((part) => part !== null)
      ? `[${parts.join(",")}]`
      : null;
  }

  if (
    value &&
    typeof value === "object" &&
    Object.getPrototypeOf(value) === Object.prototype
  ) {
    const keys = Object.keys(value).sort();

    const parts = keys.map((key) => {
      const encoded = retro07StableJson(value[key]);

      return encoded === null
        ? null
        : `${JSON.stringify(key)}:${encoded}`;
    });

    return parts.every((part) => part !== null)
      ? `{${parts.join(",")}}`
      : null;
  }

  return null;
}

function retro07InterventionSignature(value, exactKeys) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return null;
  }

  const required = [
    "interventionKey",
    "studentKey",
    "actionType",
    "createdAt",
    "provenance",
  ];

  const allowed = [
    ...required,
    "analysisKey",
  ];

  const keys = Object.keys(value);

  if (
    required.some(
      (key) => !Object.hasOwn(value, key)
    )
  ) {
    return null;
  }

  if (
    keys.some(
      (key) => !allowed.includes(key)
    )
  ) {
    return null;
  }

  if (exactKeys && keys.length !== allowed.length) {
    return null;
  }

  const uuid = retro07CanonicalUuid(
    value.interventionKey
  );

  const student =
    typeof value.studentKey === "string"
      ? value.studentKey.trim()
      : "";

  const action =
    typeof value.actionType === "string"
      ? value.actionType.trim()
      : "";

  const analysis =
    value.analysisKey === null ||
    value.analysisKey === undefined
      ? null
      : typeof value.analysisKey === "string"
        ? value.analysisKey.trim()
        : null;

  const timestamp = retro07TimestampMicros(
    value.createdAt
  );

  const provenance =
    value.provenance &&
    typeof value.provenance === "object" &&
    !Array.isArray(value.provenance)
      ? retro07StableJson(value.provenance)
      : null;

  if (
    !uuid ||
    !student ||
    !action ||
    timestamp === null ||
    provenance === null
  ) {
    return null;
  }

  if (
    value.analysisKey !== null &&
    value.analysisKey !== undefined &&
    !analysis
  ) {
    return null;
  }

  return JSON.stringify([
    uuid,
    student,
    action,
    analysis,
    timestamp,
    provenance,
  ]);
}

function retro07AcknowledgementMatches(command, response) {
  const expected = retro07InterventionSignature(
    command,
    false
  );

  const actual = retro07InterventionSignature(
    response,
    true
  );

  return (
    expected !== null &&
    actual !== null &&
    expected === actual
  );
}

function persistTeacherInterventionViaPython(
  intervention,
  {
    spawnImpl = spawn,
    env = process.env,
    timeoutMs = DEFAULT_TIMEOUT_MS,
  } = {},
) {
  if (!env.LOTUSLEARN_DATABASE_URL) {
    return Promise.reject(
      new TeacherInterventionBridgeError(
        "PERSISTENCE_NOT_CONFIGURED",
        "teacher intervention persistence is unavailable",
      ),
    );
  }

  if (
    !PIPELINE_SOURCE_DIRECTORY ||
    !existsSync(path.join(
      PIPELINE_SOURCE_DIRECTORY,
      "lotuslearn_pipeline",
      "teacher_intervention_cli.py",
    ))
  ) {
    return Promise.reject(
      new TeacherInterventionBridgeError(
        "PERSISTENCE_NOT_CONFIGURED",
        "teacher intervention persistence is unavailable",
      ),
    );
  }

  const pythonCommand =
    resolvePythonCommand(env);

  return new Promise((resolve, reject) => {
    let settled = false;
    let stdoutText = "";
    let stderrText = "";

    const finishReject = (error) => {
      if (settled) {
        return;
      }

      settled = true;
      reject(error);
    };

    const finishResolve = (value) => {
      if (settled) {
        return;
      }

      settled = true;
      resolve(value);
    };

    let child;

    try {
      child = spawnImpl(
        pythonCommand,
        [
          "-m",
          "lotuslearn_pipeline.teacher_intervention_cli",
        ],
        {
          cwd: PIPELINE_SOURCE_DIRECTORY,
          env: createChildEnvironment(env),
          stdio: ["pipe", "pipe", "pipe"],
          windowsHide: true,
        },
      );
    } catch (error) {
      finishReject(
        new TeacherInterventionBridgeError(
          "PYTHON_BRIDGE_SPAWN_FAILED",
          "teacher intervention persistence process could not start",
          { cause: error },
        ),
      );

      return;
    }

    const timer = setTimeout(() => {
      child.kill();

      finishReject(
        new TeacherInterventionBridgeError(
          "PYTHON_BRIDGE_TIMEOUT",
          "teacher intervention persistence timed out",
        ),
      );
    }, timeoutMs);

    const clearTimer = () => {
      clearTimeout(timer);
    };

    child.stdout.setEncoding("utf8");
    child.stderr.setEncoding("utf8");

    child.stdout.on("data", (chunk) => {
      stdoutText += chunk;

      if (
        Buffer.byteLength(stdoutText, "utf8") >
        MAX_STDOUT_BYTES
      ) {
        child.kill();
        clearTimer();

        finishReject(
          new TeacherInterventionBridgeError(
            "PYTHON_BRIDGE_OUTPUT_LIMIT",
            "teacher intervention response exceeded limit",
          ),
        );
      }
    });

    child.stderr.on("data", (chunk) => {
      stderrText += chunk;

      if (
        Buffer.byteLength(stderrText, "utf8") >
        MAX_STDERR_BYTES
      ) {
        child.kill();
        clearTimer();

        finishReject(
          new TeacherInterventionBridgeError(
            "PYTHON_BRIDGE_ERROR_LIMIT",
            "teacher intervention error output exceeded limit",
          ),
        );
      }
    });

    child.on("error", (error) => {
      clearTimer();

      finishReject(
        new TeacherInterventionBridgeError(
          "PYTHON_BRIDGE_SPAWN_FAILED",
          "teacher intervention persistence process failed",
          { cause: error },
        ),
      );
    });

    child.on("close", (exitCode) => {
      clearTimer();

      if (settled) {
        return;
      }

      let payload;

      try {
        payload = decodeResponse(stdoutText);
      } catch (error) {
        finishReject(error);
        return;
      }

      if (
        exitCode !== 0 ||
        payload?.ok !== true
      ) {
        finishReject(
          new TeacherInterventionBridgeError(
            payload?.error?.code ??
              "PYTHON_BRIDGE_FAILED",
            payload?.error?.message ??
              "teacher intervention persistence failed",
          ),
        );

        return;
      }

      if (
        typeof payload.created !== "boolean" ||
        !payload.intervention ||
        typeof payload.intervention !== "object" ||
        Array.isArray(payload.intervention)
      ) {
        finishReject(
          new TeacherInterventionBridgeError(
            "PYTHON_BRIDGE_INVALID_RESPONSE",
            "teacher intervention persistence returned invalid acknowledgement",
          ),
        );
        return;
      }

      if (!retro07AcknowledgementMatches(intervention, payload.intervention)) {
        finishReject(
          new TeacherInterventionBridgeError(
            "PYTHON_BRIDGE_ACK_MISMATCH",
            "teacher intervention persistence returned mismatched acknowledgement",
          ),
        );
        return;
      }

      finishResolve({
        created: payload.created,
        intervention: payload.intervention,
      });
    });

    child.stdin.on("error", (error) => {
      clearTimer();

      finishReject(
        new TeacherInterventionBridgeError(
          "PYTHON_BRIDGE_INPUT_FAILED",
          "teacher intervention persistence input failed",
          { cause: error },
        ),
      );
    });

    child.stdin.end(
      JSON.stringify(intervention),
    );
  });
}

export {
  TeacherInterventionBridgeError,
  persistTeacherInterventionViaPython,
};
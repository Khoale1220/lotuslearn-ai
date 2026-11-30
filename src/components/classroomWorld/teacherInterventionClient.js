const TEACHER_INTERVENTION_ENDPOINT =
  "/api/teacher-interventions";

class TeacherInterventionClientError extends Error {
  constructor(
    code,
    message,
    {
      status = null,
      cause = null,
    } = {},
  ) {
    super(message);

    this.name =
      "TeacherInterventionClientError";

    this.code = code;
    this.status = status;
    this.cause = cause;
  }
}

async function readJsonResponse(response) {
  try {
    return await response.json();
  } catch {
    return null;
  }
}

function isAckRecord(value) {
  if (value === null || typeof value !== "object" || Array.isArray(value)) {
    return false;
  }

  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

function normalizedAckText(value) {
  return typeof value === "string" && value.trim()
    ? value.trim()
    : null;
}

// Preserve microsecond precision while comparing equivalent UTC instants.
function ackInstantMicroseconds(value) {
  if (typeof value !== "string") return null;

  const input = value.trim();
  const pattern =
    /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.(\d{1,6}))?(?:Z|[+-]\d{2}:\d{2})$/;

  const match = pattern.exec(input);
  if (!match) return null;

  const milliseconds = Date.parse(input);
  if (!Number.isFinite(milliseconds)) return null;

  const fraction = (match[1] ?? "").padEnd(6, "0");

  return BigInt(milliseconds) * 1000n +
    BigInt(fraction.slice(3));
}

function matchesTeacherInterventionAcknowledgement(ack, command) {
  if (
    !isAckRecord(ack) ||
    !isAckRecord(command) ||
    !isAckRecord(ack.provenance) ||
    !isAckRecord(command.provenance)
  ) {
    return false;
  }

  const allowedAckFields = new Set([
    "interventionKey",
    "studentKey",
    "actionType",
    "createdAt",
    "provenance",
    "analysisKey"
  ]);

  const allowedProvenanceFields = new Set([
    "source",
    "analysisKey"
  ]);

  if (
    Object.keys(ack).some(key => !allowedAckFields.has(key)) ||
    Object.keys(ack.provenance).some(
      key => !allowedProvenanceFields.has(key)
    )
  ) {
    return false;
  }

  const identityPairs = [
    [ack.interventionKey, command.interventionKey, true],
    [ack.studentKey, command.studentKey, false],
    [ack.actionType, command.actionType, false],
    [ack.provenance.source, command.provenance.source, false]
  ];

  for (const [actualValue, expectedValue, caseInsensitive] of identityPairs) {
    const actual = normalizedAckText(actualValue);
    const expected = normalizedAckText(expectedValue);

    if (
      actual === null ||
      expected === null ||
      (caseInsensitive
        ? actual.toLowerCase() !== expected.toLowerCase()
        : actual !== expected)
    ) {
      return false;
    }
  }

  const expectedTime = ackInstantMicroseconds(command.createdAt);

  if (
    expectedTime === null ||
    expectedTime !== ackInstantMicroseconds(ack.createdAt)
  ) {
    return false;
  }

  const expectedProvenanceAnalysis = command.provenance.analysisKey;
  const actualProvenanceAnalysis = ack.provenance.analysisKey;

  for (const value of [
    expectedProvenanceAnalysis,
    actualProvenanceAnalysis
  ]) {
    if (
      value !== null &&
      value !== undefined &&
      normalizedAckText(value) === null
    ) {
      return false;
    }
  }

  if (
    (normalizedAckText(expectedProvenanceAnalysis) ?? null) !==
    (normalizedAckText(actualProvenanceAnalysis) ?? null)
  ) {
    return false;
  }

  // Some persistence responses also include top-level analysisKey.
  if (Object.hasOwn(ack, "analysisKey")) {
    const expected =
      command.analysisKey ?? command.provenance.analysisKey;

    const actual = ack.analysisKey;

    if (
      actual !== null &&
      actual !== undefined &&
      normalizedAckText(actual) === null
    ) {
      return false;
    }

    if (
      (normalizedAckText(expected) ?? null) !==
      (normalizedAckText(actual) ?? null)
    ) {
      return false;
    }
  }

  return true;
}

async function persistTeacherInterventionCommand(
  command,
  {
    fetchImpl = globalThis.fetch,
  } = {},
) {
  if (typeof fetchImpl !== "function") {
    throw new TeacherInterventionClientError(
      "FETCH_UNAVAILABLE",
      "teacher intervention transport is unavailable",
    );
  }

  let response;

  try {
    response = await fetchImpl(
      TEACHER_INTERVENTION_ENDPOINT,
      {
        method: "POST",

        headers: {
          "Content-Type":
            "application/json",
        },

        body:
          JSON.stringify(command),
      },
    );
  } catch (error) {
    throw new TeacherInterventionClientError(
      "NETWORK_ERROR",
      "teacher intervention request failed",
      {
        cause: error,
      },
    );
  }

  const payload =
    await readJsonResponse(response);

  if (!response.ok) {
    throw new TeacherInterventionClientError(
      payload?.error?.code ??
        `HTTP_${response.status}`,
      payload?.error?.message ??
        "teacher intervention request was rejected",
      {
        status: response.status,
      },
    );
  }

  if (
    payload?.ok !== true ||
    typeof payload.created !== "boolean" ||
    response.status !== (payload.created ? 201 : 200) ||
    !payload.intervention ||
    typeof payload.intervention !== "object" ||
    Array.isArray(payload.intervention) ||
    !matchesTeacherInterventionAcknowledgement(payload.intervention, command)
  ) {
    throw new TeacherInterventionClientError(
      "INVALID_RESPONSE",
      "teacher intervention response was invalid",
      { status: response.status },
    );
  }

  return payload;
}

export {
  TEACHER_INTERVENTION_ENDPOINT,
  TeacherInterventionClientError,
  persistTeacherInterventionCommand,
};
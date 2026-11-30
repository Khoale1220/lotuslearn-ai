import { spawnSync } from "node:child_process";
import { existsSync } from "node:fs";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../", import.meta.url));

function requireCondition(condition, reason) {
  if (!condition) {
    throw new Error(reason);
  }
}

function discoverTests() {
  const result = spawnSync(
    "git",
    ["ls-files", "--cached", "--others",
      "--exclude-standard", "-z"],
    { cwd: root, encoding: "utf8" },
  );

  requireCondition(
    result.status === 0,
    "TEST_DISCOVERY_FAILED: Git checkout required",
  );

  const files = [...new Set(
    result.stdout.split("\0").filter(
      (name) => /\.(test|spec)\.(js|mjs|cjs)$/i.test(name),
    ),
  )].sort();

  requireCondition(files.length > 0, "NO_TEST_FILES");

  for (const name of files) {
    requireCondition(
      existsSync(resolve(root, name)),
      "TEST_FILE_MISSING:" + name,
    );
  }

  return files;
}

function verifyDatabase() {
  const url = process.env.LOTUSLEARN_TEST_DATABASE_URL;

  requireCondition(
    Boolean(url) &&
      process.env.LOTUSLEARN_DATABASE_URL === url,
    "TEST_DATABASE_REQUIRED: both URLs must match",
  );

  let parsed;

  try {
    parsed = new URL(url);
  } catch {
    throw new Error("UNSAFE_TEST_DATABASE");
  }

  requireCondition(
    ["postgres:", "postgresql:"].includes(parsed.protocol) &&
      ["127.0.0.1", "localhost"].includes(parsed.hostname) &&
      ["5432", "55432"].includes(parsed.port || "5432") &&
      parsed.pathname === "/lotuslearn_test",
    "UNSAFE_TEST_DATABASE",
  );

  const python = process.env.LOTUSLEARN_PYTHON_BIN;

  requireCondition(
    Boolean(python) &&
      isAbsolute(python) &&
      existsSync(python),
    "EXPLICIT_PYTHON_EXECUTABLE_REQUIRED",
  );

  const code = `
import os
import psycopg

with psycopg.connect(
    os.environ["LOTUSLEARN_TEST_DATABASE_URL"],
    connect_timeout=5,
) as conn:
    row = conn.execute("""
        SELECT current_database(),
               current_setting('server_version_num')::int,
               to_regclass('public.teacher_interventions')
                   IS NOT NULL
    """).fetchone()

    if (
        row[0] != "lotuslearn_test"
        or not 180000 <= row[1] < 190000
        or not row[2]
    ):
        raise RuntimeError("Test database contract failed")
`;

  const check = spawnSync(
    python, ["-I", "-B", "-c", code],
    { cwd: root, encoding: "utf8", timeout: 20000 },
  );

  requireCondition(
    check.status === 0,
    "POSTGRES_18_TEST_DATABASE_NOT_INITIALIZED",
  );

  console.log("TEST_DATABASE_PREFLIGHT=PASS");

  return python;
}

function main() {
  const args = process.argv.slice(2);
  const files = discoverTests();

  if (args.length === 1 && args[0] === "--list") {
    console.log(JSON.stringify(files));
    return 0;
  }

  requireCondition(
    args.length === 0,
    "UNSUPPORTED_TEST_RUNNER_ARGUMENTS",
  );

  const python = verifyDatabase();

  console.log("NODE_TEST_FILES=" + files.length);

  const result = spawnSync(
    process.execPath,
    [
      "--test",
      "--test-concurrency=1",
      "--test-reporter=tap",
      ...files,
    ],
    {
      cwd: root,
      env: {
        ...process.env,
        LOTUSLEARN_PYTHON_BIN: python,
        LOTUSLEARN_PYTHON_EXECUTABLE: python,
      },
      encoding: "utf8",
      maxBuffer: 64 * 1024 * 1024,
      windowsHide: true,
    },
  );

  const output = result.stdout || "";

  process.stdout.write(output);
  process.stderr.write(result.stderr || "");

  requireCondition(
    !result.error && result.status === 0,
    "NODE_REGRESSION_FAILED",
  );

  function count(key) {
    const matches = [...output.matchAll(
      new RegExp("^# " + key + " ([0-9]+)\\s*$", "gm"),
    )];

    requireCondition(
      matches.length > 0,
      "TAP_SUMMARY_MISSING:" + key,
    );

    return Number(matches.at(-1)[1]);
  }

  const total = count("tests");
  const passed = count("pass");

  requireCondition(
    total > 0 &&
      passed === total &&
      ["fail", "cancelled", "skipped", "todo"]
        .every((key) => count(key) === 0),
    "FULL_NODE_ACCEPTANCE_INCOMPLETE",
  );

  console.log("NODE_TESTS_PASSED=" + passed + "/" + total);
  console.log("FULL_NODE_REGRESSION=PASS");

  return 0;
}

try {
  process.exitCode = main();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}

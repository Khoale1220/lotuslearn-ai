import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { buildSync } from "esbuild";

import {
  persistTeacherInterventionViaPython
} from "../../../server/services/teacherInterventionBridge.js";

const bridgePath = fileURLToPath(
  new URL(
    "../../../server/services/teacherInterventionBridge.js",
    import.meta.url
  )
);

const repositoryRoot = fileURLToPath(
  new URL("../../../", import.meta.url)
);

const expectedSource = path.resolve(
  repositoryRoot, "pipelines/src"
);

const cliFile = path.join(
  expectedSource,
  "lotuslearn_pipeline",
  "teacher_intervention_cli.py"
);

const bundle = buildSync({
  entryPoints: [bridgePath],
  bundle: true,
  platform: "node",
  format: "esm",
  write: false,
  logLevel: "silent"
}).outputFiles[0].contents;

async function fixture(t, layout, installCli = true) {
  const parent = fs.mkdtempSync(
    path.join(os.tmpdir(), "lotuslearn-bridge-qa-")
  );

  t.after(() => {
    fs.rmSync(parent, { recursive: true, force: true });
  });

  const repo = path.join(parent, "repo");
  const directory = path.join(repo, layout);

  fs.mkdirSync(directory, { recursive: true });

  fs.writeFileSync(
    path.join(repo, "package.json"),
    '{"type":"module"}'
  );

  const module = path.join(directory, "server.js");

  fs.writeFileSync(module, bundle);

  const pipeline = path.join(repo, "pipelines", "src");

  function copyCli(target) {
    const destination = path.join(
      target, "lotuslearn_pipeline"
    );

    fs.mkdirSync(destination, { recursive: true });

    fs.copyFileSync(
      cliFile,
      path.join(destination, "teacher_intervention_cli.py")
    );
  }

  if (installCli) copyCli(pipeline);

  // Decoy at the incorrect legacy bundle location.
  copyCli(path.join(parent, "pipelines", "src"));

  const imported = await import(
    pathToFileURL(module).href
  );

  return {
    persist: imported.persistTeacherInterventionViaPython,
    pipeline
  };
}

async function captureSpawn(persist, env = {
  LOTUSLEARN_DATABASE_URL: "synthetic-not-a-real-dsn",
  LOTUSLEARN_PYTHON_BIN: "synthetic-python",
  PYTHONPATH: "existing-synthetic-path"
}) {
  let captured = null;
  let code = null;

  try {
    await persist({}, {
      env,

      spawnImpl(command, args, options) {
        captured = { command, args, options };

        throw new Error("Synthetic spawn interception");
      }
    });

    assert.fail("Expected controlled rejection");

  } catch (error) {
    code = error.code;
  }

  return { captured, code };
}

function verifySpawn(result, expected) {
  assert.equal(result.code, "PYTHON_BRIDGE_SPAWN_FAILED");

  const { command, args, options } = result.captured;

  assert.equal(command, "synthetic-python");

  assert.deepEqual(args, [
    "-m",
    "lotuslearn_pipeline.teacher_intervention_cli"
  ]);

  assert.equal(path.resolve(options.cwd), expected);

  assert.equal(
    options.env.PYTHONPATH.split(path.delimiter)[0],
    expected
  );

  assert.equal(
    options.env.PYTHONPATH.split(path.delimiter)[1],
    "existing-synthetic-path"
  );

  assert.equal(options.env.PYTHONDONTWRITEBYTECODE, "1");
}

test("Source bridge resolves the pipeline independent of cwd", async () => {
  const originalCwd = process.cwd();

  try {
    process.chdir(os.tmpdir());

    verifySpawn(
      await captureSpawn(persistTeacherInterventionViaPython),
      expectedSource
    );
  } finally {
    process.chdir(originalCwd);
  }
});

test("Real esbuild bundle uses its own repository pipeline", async t => {
  const f = await fixture(t, "dist");

  verifySpawn(await captureSpawn(f.persist), f.pipeline);
});

test("Missing bundled pipeline fails closed despite ancestor decoy", async t => {
  const f = await fixture(t, "dist", false);

  const result = await captureSpawn(f.persist);

  assert.equal(result.code, "PERSISTENCE_NOT_CONFIGURED");
  assert.equal(result.captured, null);
});

test("Unsupported deployment layout fails closed", async t => {
  const f = await fixture(t, "unsupported");

  const result = await captureSpawn(f.persist);

  assert.equal(result.code, "PERSISTENCE_NOT_CONFIGURED");
  assert.equal(result.captured, null);
});

test("Missing database configuration never spawns Python", async () => {
  const result = await captureSpawn(
    persistTeacherInterventionViaPython,
    {}
  );

  assert.equal(result.code, "PERSISTENCE_NOT_CONFIGURED");
  assert.equal(result.captured, null);
});

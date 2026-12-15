import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID, createHash } from "node:crypto";
import {
  mkdir,
  mkdtemp,
  copyFile,
  writeFile,
  readFile,
  lstat,
  rm
} from "node:fs/promises";
import { existsSync } from "node:fs";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { setTimeout as sleep } from "node:timers/promises";

import { launchChrome } from "./chrome-lifecycle.js";

const execute = promisify(execFile);

const [
  runtimeId,
  postgresId,
  executable,
  evidenceDir,
  expectedHead,
  expectedBranch,
  manifestPath
] = process.argv.slice(2);

const root = fileURLToPath(
  new URL("../../../", import.meta.url)
);

const imagePattern = /^sha256:[a-f0-9]{64}$/;

assert.match(runtimeId, imagePattern);
assert.match(postgresId, imagePattern);
assert.match(expectedHead, /^[a-f0-9]{40}$/);
assert.ok(expectedBranch);
assert.ok(executable);
assert.ok(evidenceDir);
assert.ok(manifestPath);
const qaMode = process.argv[9] ?? "--smoke";

assert.ok(
  process.argv.length === 9 ||
  (
    process.argv.length === 10 &&
    [
      "--lesson-board-matrix",
      "--dynamic-component-matrix",
      "--session-privacy-matrix",
      "--native-input-matrix",
      "--movement-matrix",
      "--aim-interaction-matrix",
      "--roster-matrix",
      "--hud-isolation-matrix",
      "--intervention-matrix",
    ].includes(qaMode)
  ),
  "UNSUPPORTED_BROWSER_SMOKE_ARGUMENTS"
);

const interventionMode = qaMode === "--intervention-matrix";
const hudIsolationMode = qaMode === "--hud-isolation-matrix";

const sessionMode = qaMode === "--session-privacy-matrix" || hudIsolationMode;
const rosterMode = qaMode === "--roster-matrix" || interventionMode;
const analysisMode = sessionMode || rosterMode;

const requiredModeGates = {
  "--smoke": [],
  "--lesson-board-matrix": [
    "lessonBoardMatrix"
  ],
  "--dynamic-component-matrix": [
    "componentFixtureBuild",
    "componentFixtureProvenance",
    "dynamicComponentMatrix"
  ],
  "--session-privacy-matrix": [
    "loopbackIngress",
    "isolatedAnalysisNetwork",
    "demoSessionMatrix",
    "boardTitleApiPrivacy"
  ],
  "--native-input-matrix": ["nativeInputMatrix"],
  "--movement-matrix": ["movementMatrix"],
  "--aim-interaction-matrix": ["aimInteractionMatrix"],
  "--roster-matrix": ["rosterMatrix","loopbackIngress","isolatedAnalysisNetwork"]
,
  "--intervention-matrix": ["loopbackIngress","isolatedAnalysisNetwork","sameMountLifecycle","rosterMatrix","hudPrivacyDiagnostic","teacherInterventionD1","teacherInterventionD2"],
  "--hud-isolation-matrix": ["loopbackIngress","isolatedAnalysisNetwork","componentFixtureBuild","b2cSessionBoundaryPrivacy","demoSessionMatrix","boardTitleApiPrivacy","componentFixtureProvenance","b2cFixturePrivacy","b2cStorageAudit"]
}[qaMode];

await mkdir(evidenceDir);

const session = "llqa-real-" +
  randomUUID().replaceAll("-", "");

const labelKey = "org.lotuslearn.qa.real-session";
const label = `${labelKey}=${session}`;

const names = {
  setup: `${session}-setup`,
  build: `${session}-build`,
  database: `${session}-postgres`,
  app: `${session}-app`,
  workspace: `${session}-workspace`,
  network: `${session}-network`
};

const password = randomUUID().replaceAll("-", "");

const report = {
  schemaVersion: 1,
  diagnosticOnly: false,
  acceptanceMode: qaMode,
  servingMode: "TEST_STATIC_DIST",
  suite: "actual-lotuslearn-application",
  session,
  verdict: "FAIL",
  startedAtUtc: new Date().toISOString(),
  source: {
    head: expectedHead,
    branch: expectedBranch
  },
  runtimeImageId: runtimeId,
  postgresImageId: postgresId,
  gates: {},
  database: {},
  application: {},
  browser: {},
  cleanup: {},
  failures: [],
  failureEvidenceVersion: 1,
  commandFailures: [],
  stages: {}
};

let stage = null;
let manifest = null;
let browser = null;
let appId = null;
let completed = false;

function redact(value) {
  return String(value ?? "")
    .replaceAll(password, "[REDACTED]")
    .replace(
      /postgres(?:ql)?:\/\/[^\s"']+/gi,
      "[DB_URL_REDACTED]"
    )
    .replace(
      /\b(?:ghp_|github_pat_)[A-Za-z0-9_]+/g,
      "[TOKEN_REDACTED]"
    )
    .replace(
      /\bAIza[A-Za-z0-9_-]{25,}\b/g,
      "[KEY_REDACTED]"
    )
    .replace(
      /Bearer\s+[A-Za-z0-9._~+/-]+=*/gi,
      "Bearer [REDACTED]"
    );
}

function recordError(error) {
  const message = redact(error?.message ?? error);

  report.failures.push(message);

  report.failureDetails ??= [];

  report.failureDetails.push({
    name: redact(error?.name ?? "Error"),
    message,
    stack: redact(error?.stack ?? "")
      .split(/\r?\n/)
      .slice(0, 12)
      .join("\n"),
    actual: typeof error?.actual === "number"
      ? error.actual
      : null,
    expected: typeof error?.expected === "number"
      ? error.expected
      : null
  });
}

async function command(bin, args, timeout = 60000) {
  const maxBuffer = 24 * 1024 * 1024;

  try {
    return await execute(bin, args, {
      cwd: root,
      windowsHide: true,
      timeout,
      maxBuffer
    });
  } catch (error) {
    const maxBufferExceeded =
      error.code === "ERR_CHILD_PROCESS_STDIO_MAXBUFFER";

    const failure = {
      executable: redact(bin),
      operation: redact(args[0] ?? ""),
      exitCode: Number.isInteger(error.code)
        ? error.code
        : null,
      errorCode: typeof error.code === "string"
        ? redact(error.code)
        : null,
      signal: error.signal ?? null,
      killed: error.killed === true,
      configuredTimeoutMs: timeout,
      timeoutState: maxBufferExceeded
        ? "NOT_INDICATED"
        : error.killed
          ? "POSSIBLE_TIMEOUT_OR_TERMINATION"
          : "NOT_INDICATED",
      maxBufferBytes: maxBuffer,
      maxBufferExceeded,
      outputMayBePartial: Boolean(
        maxBufferExceeded || error.killed || error.signal
      ),
      stdout: redact(error.stdout),
      stderr: redact(error.stderr)
    };

    report.commandFailures.push(failure);

    const index = String(
      report.commandFailures.length
    ).padStart(3, "0");

    const wrapped = new Error(
      `${bin.toUpperCase()}_${failure.operation}_FAILED` +
      `: exitCode=${failure.exitCode}` +
      ` errorCode=${failure.errorCode}` +
      ` signal=${failure.signal}`
    );

    wrapped.commandFailure = failure;

    try {
      await writeFile(
        join(evidenceDir, `command-failure-${index}.json`),
        JSON.stringify(failure, null, 2) + "\n",
        { flag: "wx" }
      );
    } catch (evidenceError) {
      recordError(
        new Error(
          "COMMAND_FAILURE_EVIDENCE_WRITE_FAILED: " +
          redact(evidenceError.message)
        )
      );
    }

    throw wrapped;
  }
}

async function docker(args, timeout) {
  const result = await command("docker", args, timeout);
  return result.stdout.trim();
}

async function git(args, timeout) {
  const result = await command("git", args, timeout);
  return result.stdout.trim();
}

async function verifySourceManifest(input) {
  assert.equal(input.schemaVersion, 1);
  assert.equal(input.head, expectedHead);
  assert.equal(input.branch, expectedBranch);
  assert.ok(Array.isArray(input.entries));

  const seen = new Set();

  for (const entry of input.entries) {
    assert.match(
      entry.path,
      /^[A-Za-z0-9_.-]+(?:\/[A-Za-z0-9_.-]+)*$/
    );

    assert.ok(
      entry.path.split("/").every(part =>
        ![".", "..", ".git"].includes(part)
      )
    );

    assert.ok([" M ", "?? "].includes(entry.status));
    assert.ok(!seen.has(entry.path));

    seen.add(entry.path);

    assert.match(entry.sha256, /^[a-f0-9]{64}$/);
    assert.match(entry.blob, /^[a-f0-9]{40}$/);

    let cursor = root;

    for (const part of entry.path.split("/")) {
      cursor = join(cursor, part);

      const item = await lstat(cursor);

      assert.equal(item.isSymbolicLink(), false);
    }

    assert.equal((await lstat(cursor)).isFile(), true);

    const actualSha = createHash("sha256")
      .update(await readFile(cursor))
      .digest("hex");

    assert.equal(
      actualSha, entry.sha256,
      "SOURCE_SHA256_MISMATCH:" + entry.path
    );

    const actualBlob = await git([
      "-c", "core.safecrlf=false",
      "hash-object", "--", entry.path
    ]);

    assert.equal(
      actualBlob, entry.blob,
      "SOURCE_BLOB_MISMATCH:" + entry.path
    );
  }

  assert.equal(await git(["rev-parse", "HEAD"]), expectedHead);

  assert.equal(
    await git(["branch", "--show-current"]),
    expectedBranch
  );

  const state = await command("git", [
    "--no-optional-locks",
    "-c", "core.quotepath=false",
    "status", "--porcelain=v1", "-uall"
  ]);

  const actual = state.stdout
    .split(/\r?\n/)
    .filter(Boolean)
    .sort();

  const expected = input.entries
    .map(item => item.status + item.path)
    .sort();

  assert.deepEqual(actual, expected);

  await git(["diff", "HEAD", "--check"]);
}

async function exportBrowserSnapshot(input) {
  await verifySourceManifest(input);

  await mkdir(join(stage, "new"));
  await mkdir(join(stage, "raw"));

  await writeFile(
    join(stage, "changes.patch"), ""
  );

  await git([
    "-c", "core.safecrlf=false",
    "diff", "HEAD",
    "--binary", "--full-index",
    "--no-ext-diff", "--no-textconv",
    "--no-renames",
    "--output=" + join(stage, "changes.patch"),
    "--"
  ]);

  for (const entry of input.entries) {
    // Git patches certify canonical content, not worktree line endings.
    const destination = join(stage, "raw", entry.path);

    await mkdir(dirname(destination), { recursive: true });
    await copyFile(join(root, entry.path), destination);

    assert.equal(
      createHash("sha256")
        .update(await readFile(destination))
        .digest("hex"),
      entry.sha256
    );

    // Preserve the shared prepare-snapshot.sh untracked-file contract.
    if (entry.status === "?? ") {
      const untracked = join(stage, "new", entry.path);
      await mkdir(dirname(untracked), { recursive: true });
      await copyFile(destination, untracked);
      assert.equal(
        createHash("sha256")
          .update(await readFile(untracked))
          .digest("hex"),
        entry.sha256
      );
    }
  }

  await writeFile(
    join(stage, "expected.status"),
    input.entries
      .map(item => item.status + item.path)
      .join("\n") + "\n"
  );

  await writeFile(
    join(stage, "expected.blobs"),
    input.entries
      .map(item => item.blob + "\t" + item.path)
      .join("\n") + "\n"
  );

  await writeFile(
    join(stage, "expected.sha256"),
    input.entries
      .map(item => item.sha256 + "\t" + item.path)
      .join("\n") + "\n"
  );

  await copyFile(
    join(root, "scripts/qa/prepare-snapshot.sh"),
    join(stage, "prepare-snapshot.sh")
  );

  await copyFile(
    fileURLToPath(
      new URL("./lotuslearn-app-runtime.sh", import.meta.url)
    ),
    join(stage, "runtime.sh")
  );

  await verifySourceManifest(input);

  console.log("BROWSER_SNAPSHOT_EXPORT=PASS");
}

async function inspect(kind, id) {
  const result = JSON.parse(
    await docker(["inspect", "--type", kind, id])
  );

  assert.equal(result.length, 1);

  return result[0];
}

async function ownedContainer(id, name) {
  assert.match(id, /^[a-f0-9]{64}$/);

  const info = await inspect("container", id);

  assert.equal(info.Id, id);
  assert.equal(info.Name, `/${name}`);
  assert.equal(info.Config.Labels[labelKey], session);

  return info;
}

async function runStage(mode, network, runCommand = command) {
  console.log(`CONTAINER_STAGE=${mode}`);

  let result = null;
  let originalFailure = null;
  let evidenceFailure = null;

  try {
    result = await runCommand(
      "docker",
      [
        "run", "--rm", "--pull=never",
        "--name", names[mode],
        "--label", label,
        "--network", network,
        "--mount",
        `type=bind,source=${stage},target=/input,readonly`,
        "--mount",
        `type=volume,source=${names.workspace},target=/qa`,
        "-e", `QA_HEAD=${expectedHead}`,
        "-e", `QA_BRANCH=${expectedBranch}`,
        "--entrypoint", "/bin/bash",
        runtimeId,
        "/input/runtime.sh",
        mode
      ],
      900000
    );
  } catch (error) {
    originalFailure = error;
  }

  const subprocess = originalFailure?.commandFailure;

  const stdout = redact(
    result?.stdout ?? subprocess?.stdout ?? ""
  );

  const stderr = redact(
    result?.stderr ?? subprocess?.stderr ?? ""
  );

  const output = stdout + "\n" + stderr;

  const stageEvidence = {
    mode,
    verdict: originalFailure ? "FAIL" : "PASS",
    exitCode: originalFailure
      ? subprocess?.exitCode ?? null
      : 0,
    errorCode: subprocess?.errorCode ?? null,
    signal: subprocess?.signal ?? null,
    timeoutState: subprocess?.timeoutState ?? "NOT_INDICATED",
    maxBufferExceeded: subprocess?.maxBufferExceeded ?? false,
    outputMayBePartial: subprocess?.outputMayBePartial ?? false,
    failure: originalFailure
      ? redact(originalFailure.message)
      : null,
    stdout,
    stderr
  };

  const logPath = join(evidenceDir, `${mode}.log`);
  const jsonPath = join(evidenceDir, `${mode}.json`);

  report.stages[mode] = {
    verdict: stageEvidence.verdict,
    exitCode: stageEvidence.exitCode,
    evidence: "PENDING",
    logPath,
    jsonPath
  };

  try {
    await writeFile(
      logPath,
      "=== STDOUT ===\n" + stdout +
      "\n=== STDERR ===\n" + stderr,
      { flag: "wx" }
    );

    await writeFile(
      jsonPath,
      JSON.stringify(stageEvidence, null, 2) + "\n",
      { flag: "wx" }
    );

    report.stages[mode].evidence = "PASS";

  } catch (error) {
    evidenceFailure = error;

    report.stages[mode].evidence = "FAIL";

    recordError(
      new Error(
        `STAGE_EVIDENCE_WRITE_FAILED:${mode}: ` +
        redact(error.message)
      )
    );
  }

  console.log(output);

  if (originalFailure) throw originalFailure;
  if (evidenceFailure) throw evidenceFailure;

  return output;
}

async function serverLogs() {
  const result = await command(
    "docker",
    ["logs", appId]
  );

  return redact(
    result.stdout + "\n" + result.stderr
  );
}

async function waitForHealth(origin) {
  const deadline = Date.now() + 180000;

  while (Date.now() < deadline) {
    const info = await ownedContainer(
      appId, names.app
    );

    if (!info.State.Running) {
      throw new Error("LOTUSLEARN_SERVER_EXITED");
    }

    try {
      const response = await fetch(
        `${origin}/health`,
        {
          signal: AbortSignal.timeout(3000),
          redirect: "error"
        }
      );

      if (response.ok) {
        const body = await response.json();

        if (
          body.status === "ok" &&
          body.service === "LotusLearn AI" &&
          body.environment === "test" &&
          body.privacyProvider === "deterministic"
        ) {
          return body;
        }
      }
    } catch {
      // Application may still be starting.
    }

    await sleep(500);
  }

  throw new Error("LOTUSLEARN_HEALTH_TIMEOUT");
}

function installBoardObservation() {
  const key = '__llqa87dBoardObservationV1';
  if (Object.hasOwn(window, key)) throw new Error('OBSERVATION_KEY_COLLISION');
  const records = [];
  const byCanvas = new WeakMap();
  const errors = [];
  const styles = {
    '256x128': ['retro', '#203a2c', '#f0e5c6'],
    '1024x512': ['hd', '#245341', '#e4eee5']
  };
  function observeError(error) {
    if (errors.length < 10) errors.push(String(error?.message ?? error).slice(0, 200));
  }
  function wrap(proto, name, observe) {
    const original = proto[name];
    if (typeof original !== 'function') throw new Error('NATIVE_METHOD_MISSING:' + name);
    const descriptor = Object.getOwnPropertyDescriptor(proto, name);
    Object.defineProperty(proto, name, {
      configurable: true, writable: true, enumerable: descriptor?.enumerable ?? false,
      value: function (...args) {
        const result = Reflect.apply(original, this, args);
        try { observe(this, args); } catch (error) { observeError(error); }
        return result;
      }
    });
  }
  wrap(CanvasRenderingContext2D.prototype, 'fillRect', (ctx, args) => {
    const canvas = ctx.canvas;
    const style = styles[canvas.width + 'x' + canvas.height];
    if (!style || String(ctx.fillStyle).toLowerCase() !== style[1] ||
        args[0] !== 0 || args[1] !== 0 || args[2] !== canvas.width || args[3] !== canvas.height) return;
    let record = byCanvas.get(canvas);
    if (!record) {
      if (records.length >= 32) throw new Error('BOARD_OBSERVATION_LIMIT');
      record = { canvas, ctx, mode: style[0], background: style[1], textColor: style[2], paints: 0, draws: [], uploads: new Map() };
      byCanvas.set(canvas, record);
      records.push(record);
    }
    record.paints++;
    record.draws = [];

    record.paintHistory ??= [];

    if (record.paintHistory.length >= 32) {
      throw new Error("BOARD_PAINT_HISTORY_LIMIT");
    }

    record.paintHistory.push(record.draws);
  });
  wrap(CanvasRenderingContext2D.prototype, 'fillText', (ctx, args) => {
    const record = byCanvas.get(ctx.canvas);
    if (!record) return;
    if (record.draws.length >= 32) throw new Error('BOARD_DRAW_LIMIT');
    const [text, x, y] = args;
    record.draws.push({ text: String(text).slice(0, 512), x, y, color: String(ctx.fillStyle).toLowerCase(), font: ctx.font, width: ctx.measureText(text).width, argumentCount: args.length });
  });
  const protos = [window.WebGLRenderingContext, window.WebGL2RenderingContext].filter(Boolean).map(ctor => ctor.prototype);
  if (!window.WebGL2RenderingContext) throw new Error('WEBGL2_API_UNAVAILABLE');
  for (const proto of protos) {
    for (const method of ['texImage2D', 'texSubImage2D']) {
      wrap(proto, method, (gl, args) => {
        for (const arg of args) {
          const record = byCanvas.get(arg);
          if (record) {
            record.uploads.set(
              gl.canvas,
              (record.uploads.get(gl.canvas) ?? 0) + 1
            );

            record.uploadHistory ??= new Map();

            let history = record.uploadHistory.get(
              gl.canvas
            );

            if (!history) {
              history = [];

              record.uploadHistory.set(
                gl.canvas, history
              );
            }

            if (history.length >= 32) {
              throw new Error("BOARD_UPLOAD_HISTORY_LIMIT");
            }

            history.push({
              paint: record.paints,
              title: record.draws.map(
                draw => draw.text
              ).join(" ")
            });

            if (args[0] === gl.TEXTURE_2D) {
              const texture = gl.getParameter(
                gl.TEXTURE_BINDING_2D
              );

              if (texture) {
                record.textureObjects ??= new Map();

                let textures =
                  record.textureObjects.get(gl.canvas);

                if (!textures) {
                  textures = new Set();

                  record.textureObjects.set(
                    gl.canvas, textures
                  );
                }

                textures.add(texture);
              }
            }
          }
        }
      });
    }
  }
  function snapshot(pixels = false) {
    const worlds = [...document.querySelectorAll('section.cw-world[data-elite-preview="true"]')];
    const renderers = [...document.querySelectorAll('.cw-world__viewport canvas[data-elite-render-profile]')];
    const renderer = renderers[0];
    const status = worlds[0]?.querySelector('[role="status"]')?.innerText ?? '';
    return {
      url: location.href, timeOrigin: performance.timeOrigin,
      worlds: worlds.length, rendererCount: renderers.length,
      ready: status.includes('CLICK ROOM TO WALK'), status: status.slice(0, 350),
      profile: renderer?.dataset.eliteRenderProfile ?? null,
      flag: renderer?.getAttribute('data-elite-lesson-board-v1') ?? null,
      visualV2: renderer?.getAttribute('data-elite-hd-visual-v2') ?? null,
      rendererSize: renderer ? [renderer.width, renderer.height] : null,
      errors: [...errors],
      boards: records.map((r, index) => {
        const info = { id: index + 1, mode: r.mode, width: r.canvas.width, height: r.canvas.height, background: r.background, textColor: r.textColor, paints: r.paints, draws: r.draws, rendererUploadCalls: r.uploads.get(renderer) ?? 0,
          paintHistory: (r.paintHistory ?? []).map(
            draws => draws.map(draw => draw.text).join(" ")
          ),
          rendererUploadHistory:
            r.uploadHistory?.get(renderer) ?? [],
          textureObjectCount:
            r.textureObjects?.get(renderer)?.size ?? 0
        };
        if (pixels) {
          const data = r.ctx.getImageData(0, 0, r.canvas.width, r.canvas.height).data;
          const bg = [...data.slice(0, 4)];
          let ink = 0;
          for (let i = 0; i < data.length; i += 4) {
            if (data[i] !== bg[0] || data[i+1] !== bg[1] || data[i+2] !== bg[2] || data[i+3] !== bg[3]) ink++;
          }
          info.cornerRGBA = bg;
          info.nonBackgroundPixels = ink;
          info.png = r.canvas.toDataURL('image/png');
        }
        return info;
      })
    };
  }
  Object.defineProperty(window, key, { value: Object.freeze({ snapshot }), configurable: false, writable: false });
}

function makeCases() {
  const flags = [null, '1', '0', '', 'true', 'false', '2', '01', ' 1 '];
  const ids = ['missing', 'one', 'zero', 'empty', 'true', 'false', 'two', 'leading-zero', 'spaced-one'];
  const cases = [];
  for (const mode of ['retro','hd']) {
    for (let i = 0; i < flags.length; i++) {
      const flag = flags[i];
      const menu = mode === 'retro' && flag === null;
      const params = new URLSearchParams();
      if (!menu) params.set('cwElitePreview','1');
      if (mode === 'hd') params.set('cwEliteRender','hd');
      if (flag !== null) params.set('cwLessonBoardV1',flag);
      cases.push({ id: mode + '-' + ids[i], mode, flag, enabled: flag === null || flag === '1', menu, visualV2: false, search: params.size ? '?' + params.toString() : '' });
    }
  }
  cases.push({ id:'retro-retired-preview-zero', mode:'retro', flag:null, enabled:true, menu:true, visualV2:false, search:'?cwElitePreview=0' });
  cases.push({ id:'hd-v2-missing', mode:'hd', flag:null, enabled:true, menu:false, visualV2:true, search:'?cwElitePreview=1&cwEliteRender=hd&cwHdVisualV2=1' });
  return cases;
}

async function runLessonBoardMatrix({ request, evaluate, origin, verifySafety }) {
  const cases = makeCases();
  const matrix = report.browser.lessonBoardMatrix = { version:1, scope:'ACTUAL_APP_EMPTY_SESSION_FLAG_MATRIX', observation:'NATIVE_CANVAS_AND_WEBGL_CALLS', expectedCases:cases.length, cases:[], verdict:'FAIL' };
  const registration = await request('Page.addScriptToEvaluateOnNewDocument', { source:'(' + installBoardObservation.toString() + ')()' });
  assert.ok(registration.identifier);
  const probe = pixels => evaluate('window.__llqa87dBoardObservationV1?.snapshot(' + (pixels ? 'true' : 'false') + ') ?? null');
  async function waitFor(label, read, accept, item, budget=180000) {
    const deadline = Date.now() + budget;
    while (Date.now() < deadline) {
      let state;
      try { state = await read(); }
      catch (error) {
        if (!/context.*destroyed|cannot find context|target navigated|execution context was destroyed/i.test(error.message)) throw error;
        await sleep(300);
        continue;
      }
      if (state !== null && state !== undefined) item.lastObserved = state;
      if (accept(state)) return state;
      await sleep(300);
    }
    throw new Error('LESSON_BOARD_TIMEOUT:' + item.id + ':' + label);
  }
  async function clickMenu(label) {
    const matches = await evaluate(`(() => {
      const label = ${JSON.stringify(label)};
      const found = [...document.querySelectorAll('aside[aria-label="Main Navigation"] nav[aria-label="Durable areas"] button')].filter(button => [...button.querySelectorAll('span')].some(span => span.textContent.trim() === label) && button.getClientRects().length > 0);
      if (found.length === 1 && !found[0].disabled) found[0].click();
      return found.length;
    })()`);
    assert.equal(matches,1,'EXACT_NAVIGATION_BUTTON:' + label);
  }
  async function savePng(filename, png, width, height) {
    assert.ok(png.length > 100);
    assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
    assert.equal(png.subarray(12,16).toString('ascii'),'IHDR');
    assert.equal(png.readUInt32BE(16),width);
    assert.equal(png.readUInt32BE(20),height);
    const file = join(evidenceDir,filename);
    await writeFile(file,png,{flag:'wx'});
    const digest = createHash('sha256').update(png).digest('hex');
    assert.equal(createHash('sha256').update(await readFile(file)).digest('hex'),digest);
    return {path:file,width,height,bytes:png.length,sha256:digest};
  }
  let lastTimeOrigin = null;
  try {
    for (const spec of cases) {
      const item = { ...spec, verdict:'FAIL' };
      matrix.cases.push(item);
      console.log('LESSON_BOARD_CASE=' + spec.id);
      try {
        const url = origin + '/' + spec.search;
        if (spec.id === 'retro-missing') {
          await request('Page.reload',{ignoreCache:true});
        } else {
          const nav = await request('Page.navigate',{url});
          assert.ok(!nav.errorText,'CASE_NAVIGATION_FAILED');
          assert.ok(nav.loaderId,'CASE_NOT_NEW_DOCUMENT');
        }
        const documentReady = await waitFor('DOCUMENT', () => probe(false), v => v?.url === url && v.timeOrigin !== lastTimeOrigin, item);
        lastTimeOrigin = documentReady.timeOrigin;
        if (spec.menu) {
          await waitFor('DASHBOARD', () => evaluate(`Array.from(document.querySelectorAll('h1')).some(n => n.innerText.trim() === 'Formative Assessment & Misconception Diagnosis' && n.getClientRects().length > 0)`), Boolean, item);
          const empty = await probe(false);
          assert.equal(empty.worlds,0,'UNEXPECTED_DIRECT_PREVIEW');
          await clickMenu('Classroom World');
        }
        const ready = await waitFor('STARTUP', () => probe(false), v => v?.url === url && v.ready && v.worlds === 1 && v.rendererCount === 1 && (!spec.enabled || v.boards.some(b => b.rendererUploadCalls > 0)), item);
        assert.deepEqual(ready.errors,[],'OBSERVATION_ERRORS');
        assert.equal(ready.profile,spec.mode,'RENDER_PROFILE_MISMATCH');
        assert.equal(ready.visualV2,spec.visualV2 ? '1' : null,'HD_VISUAL_V2_MISMATCH');
        assert.equal(ready.flag,spec.enabled ? '1' : null,'FEATURE_FLAG_MISMATCH');
        assert.ok(ready.rendererSize.every(n => Number.isInteger(n) && n > 0));
        const state = await probe(true);
        // Keep raw pixel bytes out of JSON diagnostics, even on assertion failure.
        const boardPngs = state.boards.map(b => { const png = b.png; delete b.png; return png; });
        item.observed = state;
        delete item.lastObserved;
        assert.deepEqual(state.errors,[]);
        assert.equal(state.worlds,1);
        assert.equal(state.rendererCount,1);
        assert.equal(state.flag,spec.enabled ? '1' : null);
        assert.equal(state.boards.length,spec.enabled ? 1 : 0,'ACTUAL_BOARD_CANVAS_COUNT');
        if (spec.enabled) {
          const board = state.boards[0];
          const [w,h,bg,fg,rgba] = spec.mode === 'retro' ? [256,128,'#203a2c','#f0e5c6',[32,58,44,255]] : [1024,512,'#245341','#e4eee5',[36,83,65,255]];
          assert.equal(board.mode,spec.mode);
          assert.deepEqual([board.width,board.height],[w,h]);
          assert.equal(board.background,bg);
          assert.equal(board.textColor,fg);
          assert.equal(board.paints,1,'FALLBACK_REPAINT_COUNT');
          assert.ok(board.rendererUploadCalls > 0,'NATIVE_TEXTURE_UPLOAD_NOT_OBSERVED');
          assert.ok(board.draws.length >= 1 && board.draws.length <= 2);
          assert.equal(board.draws.map(d=>d.text).join(' '),'CLASSROOM WORLD','ACTUAL_BOARD_TITLE');
          assert.ok(board.draws.every(d=>d.color===fg && d.argumentCount===3 && d.width<=w*0.86+0.01 && d.x===w/2 && d.y>0 && d.y<h));
          assert.deepEqual(board.cornerRGBA,rgba);
          assert.ok(board.nonBackgroundPixels > 0 && board.nonBackgroundPixels < w*h);
          assert.match(boardPngs[0],/^data:image\/png;base64,/);
          item.boardScreenshot = await savePng(spec.id+'-board.png',Buffer.from(boardPngs[0].split(',')[1],'base64'),w,h);
        }
        await verifySafety();
        const screenshot = await request('Page.captureScreenshot',{format:'png',fromSurface:true,captureBeyondViewport:false});
        item.screenshot = await savePng(spec.id+'-classroom.png',Buffer.from(screenshot.data,'base64'),1280,720);
        await clickMenu('Overview');
        await waitFor('UNMOUNT',()=>probe(false),v=>v?.worlds===0&&v.rendererCount===0,item);
        delete item.lastObserved;
        await verifySafety();
        item.unmount = 'PASS';
        item.verdict = 'PASS';
        console.log('LESSON_BOARD_CASE_PASS=' + spec.id);
      } catch (error) {
        item.failure = redact(error?.message ?? error);
        throw error;
      }
    }
    assert.equal(matrix.cases.length,cases.length);
    assert.ok(matrix.cases.every(c=>c.verdict==='PASS'));
    matrix.verdict = 'PASS';
    report.gates.lessonBoardMatrix = 'PASS';
    console.log('LESSON_BOARD_FLAG_MATRIX=' + cases.length + '/' + cases.length + '_PASS');
  } catch (error) {
    matrix.failure = redact(error?.message ?? error);
    throw error;
  } finally {
    try {
      await request('Page.removeScriptToEvaluateOnNewDocument',{identifier:registration.identifier});
    } catch (error) {
      matrix.observationCleanup = 'FAIL';
      if (matrix.failure) recordError(error);
      else throw error;
    }
    if (matrix.observationCleanup !== 'FAIL') matrix.observationCleanup = 'PASS';
  }
}

function assertSessionMountLifecycle(board, expectedTitle) {
  assert.notEqual(
    expectedTitle, "CLASSROOM WORLD",
    "NON_FALLBACK_SESSION_TITLE_REQUIRED"
  );

  assert.equal(
    board.paints, 2,
    "SESSION_MOUNT_EXACT_PAINT_COUNT"
  );

  assert.deepEqual(
    board.paintHistory,
    ["CLASSROOM WORLD", expectedTitle],
    "SESSION_MOUNT_EXACT_PAINT_SEQUENCE"
  );

  assert.equal(
    board.textureObjectCount, 1,
    "SESSION_MOUNT_TEXTURE_OBJECT_COUNT"
  );

  const uploads = board.rendererUploadHistory;

  assert.ok(
    Array.isArray(uploads) && uploads.length > 0,
    "SESSION_MOUNT_NATIVE_UPLOAD_REQUIRED"
  );

  assert.equal(
    uploads.length,
    board.rendererUploadCalls ?? board.uploadCalls,
    "SESSION_MOUNT_UPLOAD_PROVENANCE_COUNT"
  );

  let previousPaint = 0;

  for (const upload of uploads) {
    assert.ok(
      Number.isInteger(upload.paint) &&
      upload.paint >= 1 &&
      upload.paint <= 2 &&
      upload.paint >= previousPaint,
      "SESSION_MOUNT_UPLOAD_ORDER"
    );

    assert.equal(
      upload.title,
      board.paintHistory[upload.paint - 1],
      "SESSION_MOUNT_UPLOADED_TITLE"
    );

    previousPaint = upload.paint;
  }

  assert.equal(
    uploads.at(-1).paint, 2,
    "SESSION_MOUNT_FINAL_PAINT_NOT_UPLOADED"
  );

  assert.equal(
    uploads.at(-1).title, expectedTitle,
    "SESSION_MOUNT_FINAL_TITLE_NOT_UPLOADED"
  );
}

async function runSessionPrivacy({
  request, evaluate, origin, sessionGuard, verifySafety
}) {
  const matrix = report.browser.sessionPrivacyMatrix = {
    scope: "REAL_APPLICATION_CANONICAL_DEMO_RESILIENCE",
    liveInference: "NOT_CERTIFIED",
    requests: sessionGuard.records,
    rejections: sessionGuard.rejections,
    sessions: [],
    cases: [],
    expectedCases: 6,
    verdict: "FAIL"
  };

  const canonicalResponse = await fetch(
    origin + "/api/demo-data",
    {
      signal: AbortSignal.timeout(10000),
      redirect: "error"
    }
  );

  assert.equal(canonicalResponse.status, 200);

  const canonical = await canonicalResponse.json();

  assert.deepEqual(
    Object.keys(canonical).sort(),
    ["context", "submissions"]
  );

  assert.equal(canonical.submissions.length, 12);

  const academicTitle =
    "Diagnostic Assessment: Present Perfect vs. Past Simple";

  const titleA = "Present Perfect vs. Past Simple";
  const titleB = "So s\u00E1nh c\u00E1c th\u00EC";

  assert.equal(canonical.context.lessonTitle, academicTitle);

  assert.equal(
    JSON.stringify(canonical).includes('"lessonBoardTitle"'),
    false
  );

  assert.equal(
    JSON.stringify(canonical).includes(titleB),
    false
  );

  sessionGuard.expected = canonical;

  matrix.canonicalPayloadSha256 = createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex");

  matrix.academicTitle = academicTitle;
  matrix.submissionCount = 12;

  const registration = await request(
    "Page.addScriptToEvaluateOnNewDocument",
    {
      source:
        "(" + installBoardObservation.toString() + ")()"
    }
  );

  assert.ok(registration.identifier);

  const probe = pixels => evaluate(
    "window.__llqa87dBoardObservationV1?.snapshot(" +
      (pixels ? "true" : "false") + ") ?? null"
  );

  async function waitFor(label, read, accept, budget = 180000) {
    const deadline = Date.now() + budget;

    while (Date.now() < deadline) {
      let value;

      try {
        value = await read();
      } catch (error) {
        if (
          !/context.*destroyed|cannot find context|target navigated/i
            .test(error.message)
        ) throw error;

        await sleep(250);
        continue;
      }

      if (accept(value)) return value;

      await sleep(250);
    }

    throw new Error("SESSION_TIMEOUT:" + label);
  }

  async function clickText(selector, label) {
    const count = await evaluate(`(() => {
      const label = ${JSON.stringify(label)};

      const candidates = [...document.querySelectorAll(
        ${JSON.stringify(selector)}
      )].filter(button =>
        !button.disabled &&
        button.getClientRects().length > 0 &&
        (
          button.innerText.trim() === label ||
          [...button.querySelectorAll("span")].some(
            span => span.textContent.trim() === label
          )
        )
      );

      if (candidates.length === 1) {
        candidates[0].click();
      }

      return candidates.length;
    })()`);

    assert.equal(count, 1, "EXACT_UI_CONTROL:" + label);
  }

  const sidebar = 'aside[aria-label="Main Navigation"]';
  const nav = sidebar + ' nav[aria-label="Durable areas"] button';

  async function currentArea(label) {
    return evaluate(`(() => {
      const node = document.querySelector(
        ${JSON.stringify(nav + '[aria-current="page"]')}
      );

      return !!node && [...node.querySelectorAll("span")].some(
        span => span.textContent.trim() ===
          ${JSON.stringify(label)}
      );
    })()`);
  }

  async function overview() {
    await clickText(nav, "Overview");

    await waitFor(
      "OVERVIEW_READY",
      () => currentArea("Overview"),
      Boolean
    );
  }

  async function resultReady() {
    await waitFor(
      "RESULTS_READY",
      () => currentArea("Results"),
      Boolean
    );
  }

  async function readActualSse(record) {
    await waitFor(
      "SSE_NETWORK_COMPLETION",
      () => ({
        finished: record.finished === true,
        failed: record.failed === true,
        status: record.status
      }),
      value => value.finished || value.failed
    );

    assert.equal(record.failed, undefined);
    assert.equal(record.status, 200);

    assert.ok(
      String(record.mimeType).includes("text/event-stream"),
      "SSE_CONTENT_TYPE_REQUIRED"
    );

    let responseBody = null;

    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        responseBody = await request(
          "Network.getResponseBody",
          { requestId: record.networkId }
        );
        break;
      } catch {
        await sleep(200);
      }
    }

    assert.ok(responseBody, "REAL_SSE_BODY_UNAVAILABLE");

    const body = responseBody.base64Encoded
      ? Buffer.from(responseBody.body, "base64").toString("utf8")
      : responseBody.body;

    assert.ok(typeof body === "string");
    assert.ok(body.length < 2 * 1024 * 1024);

    const complete = [];

    let errorEvents = 0;
    let progressEvents = 0;

    for (const block of body.split(/\r?\n\r?\n/)) {
      const event = block.match(/^event:\s*(.+)$/m)?.[1]?.trim();

      const data = block.split(/\r?\n/)
        .filter(line => line.startsWith("data:"))
        .map(line => line.slice(5).trimStart())
        .join("\n");

      if (event === "error") errorEvents++;
      if (event === "progress") progressEvents++;

      if (event === "complete") {
        complete.push(JSON.parse(data));
      }
    }

    assert.equal(errorEvents, 0);
    assert.ok(progressEvents > 0);
    assert.equal(complete.length, 1);

    const result = complete[0];

    assert.match(result.id, /^analysis_demo_\d+$/);

    assert.equal(
      result.context.lessonTitle, academicTitle
    );

    assert.equal(
      result.classSnapshot.totalSubmissions, 12
    );

    assert.equal(result.studentObservations.length, 12);

    assert.equal(
      result.executionMetadata.executionMode,
      "demo_resilience"
    );

    assert.equal(
      result.executionMetadata.fallbackUsed,
      true
    );

    assert.equal(
      result.executionMetadata.runId,
      result.id
    );

    assert.equal(
      result.executionMetadata.primaryModel,
      "demo_fallback_cache"
    );

    assert.equal(
      result.privacyAudit.provider,
      "prevalidated-demo-fixture"
    );

    // Retain only provenance, never the raw analysis body.

    return {
      id: result.id,
      academicTitle,
      submissions: 12,
      executionMode: result.executionMetadata.executionMode,
      fallbackUsed: true,
      progressEvents,
      errorEvents,
      completeEvents: 1,
      responseSha256: createHash("sha256")
        .update(body).digest("hex")
    };
  }

  async function createAnalysis(name, title, action) {
    assert.equal(sessionGuard.armed, false);

    const before = sessionGuard.records.length;

    sessionGuard.armed = true;
    sessionGuard.activeCase = name;

    await action();

    const record = await waitFor(
      name + ":ACTUAL_POST",
      () => sessionGuard.records[before] ?? null,
      Boolean
    );

    assert.equal(sessionGuard.armed, false);

    assert.equal(
      sessionGuard.records.length, before + 1
    );

    assert.equal(record.name, name);
    assert.equal(record.exactCanonicalPayload, true);
    assert.equal(record.boardTitleKeyAbsent, true);

    const result = await readActualSse(record);

    await resultReady();
    await verifySafety();

    const session = {
      name,
      boardTitle: title,
      ...result,
      requestSha256: record.requestSha256
    };

    matrix.sessions.push(session);

    console.log("REAL_ANALYSIS_CREATED=" + name + ":" + result.id);
    console.log("ANALYSIS_EXECUTION_MODE=demo_resilience");

    return session;
  }

  async function savedCount() {
    return evaluate(`(() => {
      const label = "Open session " + ${JSON.stringify(academicTitle)};

      return [...document.querySelectorAll("main button[aria-label]")]
        .filter(button =>
          button.getAttribute("aria-label") === label &&
          button.getClientRects().length > 0
        ).length;
    })()`);
  }

  async function selectSaved(index) {
    await waitFor(
      "TWO_SAVED_SESSIONS",
      savedCount,
      count => count === 2
    );

    const clicked = await evaluate(`(() => {
      const label = "Open session " + ${JSON.stringify(academicTitle)};

      const rows = [...document.querySelectorAll("main button[aria-label]")]
        .filter(button =>
          button.getAttribute("aria-label") === label &&
          button.getClientRects().length > 0
        );

      if (rows.length !== 2 || rows[${index}].disabled) {
        return false;
      }

      rows[${index}].click();

      return true;
    })()`);

    assert.equal(clicked, true);

    await resultReady();
  }

  async function pngFile(filename, bytes, width, height) {
    assert.equal(
      bytes.subarray(0, 8).toString("hex"),
      "89504e470d0a1a0a"
    );

    assert.equal(
      bytes.subarray(12, 16).toString("ascii"),
      "IHDR"
    );

    assert.equal(bytes.readUInt32BE(16), width);
    assert.equal(bytes.readUInt32BE(20), height);

    const file = join(evidenceDir, filename);

    await writeFile(file, bytes, { flag: "wx" });

    const digest = createHash("sha256")
      .update(bytes).digest("hex");

    assert.equal(
      createHash("sha256")
        .update(await readFile(file)).digest("hex"),
      digest
    );

    return {
      path: file,
      width,
      height,
      bytes: bytes.length,
      sha256: digest
    };
  }

  async function boardCase(mode, suffix, session, index) {
    const item = {
      id: mode + "-" + suffix,
      expectedSession: session.name,
      expectedBoardTitle: session.boardTitle,
      expectedAnalysisId: session.id,
      savedRowIndex: index,
      mode,
      verdict: "FAIL"
    };

    matrix.cases.push(item);

    console.log("SESSION_BOARD_CASE=" + item.id);

    try {
      const before = await probe(false);

      assert.equal(before.worlds, 0);

      // Documented render flag only.
      // No page reload or application state mutation.

      const nextUrl = mode === "hd"
        ? "/?cwEliteRender=hd"
        : "/";

      await evaluate(
        "history.replaceState(history.state, '', " +
          JSON.stringify(nextUrl) + ")"
      );

      await selectSaved(index);

      await clickText(nav, "Classroom World");

      const ready = await waitFor(
        item.id + ":RENDERER_READY",
        () => probe(false),
        value =>
          value?.ready &&
          value.rendererCount === 1 &&
          value.worlds === 1 &&
          value.boards.length === before.boards.length + 1 &&
          value.boards.at(-1)?.rendererUploadCalls > 0
      );

      assert.equal(ready.timeOrigin, matrix.timeOrigin);
      assert.equal(ready.profile, mode);
      assert.equal(ready.flag, "1");
      assert.deepEqual(ready.errors, []);

      const state = await probe(true);

      const pngs = state.boards.map(board => {
        const dataUrl = board.png;
        delete board.png;
        return dataUrl;
      });

      const board = state.boards.at(-1);

      const title = board.draws.map(
        draw => draw.text
      ).join(" ");

      item.observed = {
        profile: state.profile,
        timeOrigin: state.timeOrigin,
        boardId: board.id,
        renderedTitle: title,
        paints: board.paints,
        uploadCalls: board.rendererUploadCalls,
        paintHistory: board.paintHistory,
        rendererUploadHistory: board.rendererUploadHistory,
        textureObjectCount: board.textureObjectCount,
        rendererCount: state.rendererCount
      };

      assert.equal(title, session.boardTitle);

      assertSessionMountLifecycle(board, session.boardTitle);
      assert.ok(board.rendererUploadCalls > 0);

      assert.equal(
        state.boards.filter(
          record => record.rendererUploadCalls > 0
        ).length,
        1
      );

      const [w, h, fg, rgba] = mode === "retro"
        ? [256, 128, "#f0e5c6", [32,58,44,255]]
        : [1024, 512, "#e4eee5", [36,83,65,255]];

      assert.deepEqual(
        [board.width, board.height], [w, h]
      );

      assert.deepEqual(board.cornerRGBA, rgba);

      assert.ok(
        board.nonBackgroundPixels > 0 &&
        board.nonBackgroundPixels < w * h
      );

      assert.ok(board.draws.every(draw =>
        draw.color === fg &&
        draw.width <= w * 0.86 + 0.01 &&
        draw.argumentCount === 3
      ));

      assert.match(
        pngs.at(-1), /^data:image\/png;base64,/
      );

      item.boardScreenshot = await pngFile(
        item.id + "-board.png",
        Buffer.from(
          pngs.at(-1).split(",")[1], "base64"
        ),
        w, h
      );

      const screenshot = await request(
        "Page.captureScreenshot",
        {
          format: "png",
          fromSurface: true,
          captureBeyondViewport: false
        }
      );

      item.screenshot = await pngFile(
        item.id + "-classroom.png",
        Buffer.from(screenshot.data, "base64"),
        1280, 720
      );

      await verifySafety();

      await overview();

      await waitFor(
        item.id + ":UNMOUNT",
        () => probe(false),
        value =>
          value?.worlds === 0 &&
          value.rendererCount === 0
      );

      assert.equal(
        await evaluate("performance.timeOrigin"),
        matrix.timeOrigin
      );

      await verifySafety();

      item.unmount = "PASS";
      item.verdict = "PASS";

      console.log("SESSION_BOARD_CASE_PASS=" + item.id);

    } catch (error) {
      item.failure = redact(error.message);
      throw error;
    }
  }

  try {
    await request("Page.reload", { ignoreCache: true });

    const initial = await waitFor(
      "OBSERVED_DOCUMENT",
      () => probe(false),
      value => value?.url === origin + "/"
    );

    matrix.timeOrigin = initial.timeOrigin;

    await waitFor(
      "INITIAL_OVERVIEW",
      () => currentArea("Overview"),
      Boolean
    );

    assert.equal(await savedCount(), 0);

    // Session A: actual quick-demo action.

    const a = await createAnalysis(
      "A",
      titleA,
      () => clickText(
        sidebar + " button", "Load Demo Dataset"
      )
    );

    await overview();

    await waitFor(
      "FIRST_SAVED_SESSION",
      savedCount,
      count => count === 1
    );

    // Session B: public wizard, canonical prefill,
    // modify only the presentation board title.

    await clickText(
      sidebar + " button", "Analyze Student Work"
    );

    await waitFor(
      "WIZARD_STEP_ONE",
      () => evaluate(
        '!!document.querySelector("#field-board-title")'
      ),
      Boolean
    );

    await clickText(
      "main button", "Pre-fill 12 Demo Students"
    );

    await waitFor(
      "WIZARD_PREFILLED",
      () => evaluate(
        '!!document.querySelector("#field-student-text")'
      ),
      Boolean
    );

    await clickText("main button", "Back to Step 1");

    await waitFor(
      "BOARD_TITLE_INPUT",
      () => evaluate(
        '!!document.querySelector("#field-board-title")'
      ),
      Boolean
    );

    const field = await evaluate(`(() => {
      const input = document.querySelector("#field-board-title");

      if (!input || input.disabled) return null;

      const before = input.value;

      input.focus();
      input.select();

      return before;
    })()`);

    assert.equal(field, titleA);

    await request("Input.insertText", { text: titleB });

    await waitFor(
      "TEACHER_BOARD_TITLE_ENTERED",
      () => evaluate(
        'document.querySelector("#field-board-title")?.value'
      ),
      value => value === titleB
    );

    assert.equal(
      await evaluate(
        'document.querySelector("#field-title")?.value'
      ),
      academicTitle
    );

    await clickText(
      "main button", "Continue to Student Work"
    );

    await waitFor(
      "WIZARD_STEP_TWO",
      () => evaluate(
        '!!document.querySelector("#field-student-text")'
      ),
      Boolean
    );

    await clickText(
      "main button", "Review & Prepare Analysis (12)"
    );

    await waitFor(
      "WIZARD_REVIEW",
      () => evaluate(
        'Array.from(document.querySelectorAll("main h2")).some(n => n.innerText.includes("Step 3: Review"))'
      ),
      Boolean
    );

    const b = await createAnalysis(
      "B",
      titleB,
      () => clickText(
        "main button", "Analyze Student Work"
      )
    );

    assert.notEqual(a.id, b.id);
    assert.equal(a.academicTitle, b.academicTitle);
    assert.equal(a.requestSha256, b.requestSha256);

    assert.equal(
      sessionGuard.records.length, 2
    );

    assert.equal(
      sessionGuard.rejections.length, 0
    );

    await overview();

    await waitFor(
      "TWO_COMPLETED_ANALYSIS_SESSIONS",
      savedCount,
      count => count === 2
    );

    // saveAnalysis prepends the newest result.
    // B = row zero; A = row one.
    // The observed texture distinguishes their presentation state.

    for (const mode of ["retro", "hd"]) {
      await boardCase(mode, "a", a, 1);
      await boardCase(mode, "b", b, 0);
      await boardCase(mode, "a-restored", a, 1);
    }

    assert.equal(matrix.cases.length, 6);

    assert.equal(
      new Set(
        matrix.cases.map(item => item.observed.boardId)
      ).size,
      6,
      "DISTINCT_SESSION_BOARD_IDENTITIES"
    );

    for (const offset of [0, 3]) {
      const [first, second, restored] =
        matrix.cases.slice(offset, offset + 3);

      assert.equal(
        first.boardScreenshot.sha256,
        restored.boardScreenshot.sha256,
        "RESTORED_BOARD_PIXEL_IDENTITY"
      );

      assert.notEqual(
        first.boardScreenshot.sha256,
        second.boardScreenshot.sha256,
        "DISTINCT_SESSION_BOARD_PIXELS"
      );
    }
    assert.ok(matrix.cases.every(
      item => item.verdict === "PASS"
    ));

    assert.equal(await savedCount(), 2);

    assert.equal(sessionGuard.records.length, 2);
    assert.equal(sessionGuard.armed, false);

    assert.equal(
      sessionGuard.rejections.length, 0
    );

    matrix.verdict = "PASS";

    report.gates.demoSessionMatrix = "PASS";
    report.gates.boardTitleApiPrivacy = "PASS";

    console.log("REAL_DEMO_ANALYSES=2/2_PASS");
    console.log("ANALYSIS_SESSION_MATRIX=6/6_PASS");
    console.log("BOARD_TITLE_API_PRIVACY=PASS");

  } catch (error) {
    matrix.failure = redact(error.message);
    throw error;

  } finally {
    sessionGuard.armed = false;

    try {
      await request(
        "Page.removeScriptToEvaluateOnNewDocument",
        { identifier: registration.identifier }
      );

      matrix.observationCleanup = "PASS";

    } catch (error) {
      matrix.observationCleanup = "FAIL";

      if (matrix.failure) recordError(error);
      else throw error;
    }
  }
}

const fixtureJsx = "\nimport React, { useState } from \"react\";\nimport { createRoot } from \"react-dom/client\";\n\nimport EliteClassroomPreviewWorld from\n  \"../../src/components/classroomWorld/EliteClassroomPreviewWorld.jsx\";\n\nconst unicode = \"Ti\\u1EBFng Vi\\u1EC7t\";\n\nconst cases = {\n  initial: [null, null],\n  unicode: [\"Academic Assessment A\", unicode.normalize(\"NFD\")],\n  same: [\"Academic Assessment A\", \"  \" + unicode + \"  \"],\n  blank: [\"Past Simple\", \"   \"],\n  invalid: [\"Past Simple\", \"\\u200B\\u202E\"],\n  long: [\"Academic Assessment A\", \"a\\u0301\".repeat(90)],\n  restore: [\"Academic Assessment A\", unicode],\n  empty: [null, null]\n};\n\nfunction Fixture() {\n  const [step, setStep] = useState(\"initial\");\n  const [mounted, setMounted] = useState(true);\n\n  const [lessonTitle, lessonBoardTitle] = cases[step];\n\n  return (\n    <>\n      <div id=\"qa-state\" data-step={step}>\n        {Object.keys(cases).map(id => (\n          <button\n            key={id}\n            id={\"qa-\" + id}\n            onClick={() => setStep(id)}\n          >\n            {id}\n          </button>\n        ))}\n\n        <button\n          id=\"qa-unmount\"\n          onClick={() => setMounted(false)}\n        >\n          Unmount\n        </button>\n      </div>\n\n      <div id=\"qa-frame\">\n        {mounted && (\n          <EliteClassroomPreviewWorld\n            lessonTitle={lessonTitle}\n            lessonBoardTitle={lessonBoardTitle}\n          />\n        )}\n      </div>\n    </>\n  );\n}\n\ncreateRoot(document.getElementById(\"root\"))\n  .render(<Fixture />);\n";
const fixtureHtml = "<!doctype html>\n<html lang=\"en\">\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>LotusLearn QA Dynamic Component</title>\n<style>\nbody { margin: 0; font-family: Arial, sans-serif; }\n#qa-state { padding: 8px; display: flex; gap: 5px; flex-wrap: wrap; }\n#qa-frame { width: 100%; height: 600px; }\n#qa-frame .cw-world { height: 600px; min-height: 0; }\n</style>\n</head>\n<body>\n<div id=\"root\"></div>\n<script type=\"module\" src=\"./entry.jsx\"></script>\n</body>\n</html>";

async function buildC2Fixture() {
  const source = [
    'import assert from "node:assert/strict";',
    'import fs from "node:fs";',
    'import path from "node:path";',
    'import { createHash } from "node:crypto";',
    'import { build } from "vite";',

    'const repo = "/qa/repo";',
    'const input = path.join(repo, "dist", ".llqa-c2-src");',
    'const output = path.join(repo, "dist", "qa-client", "llqa-c2-component");',

    'assert.equal(fs.existsSync(input), false);',
    'assert.equal(fs.existsSync(output), false);',

    'fs.mkdirSync(input);',

    'fs.writeFileSync(path.join(input, "entry.jsx"), ' +
      JSON.stringify(hudIsolationMode ? B2C_FIXTURE_JSX : fixtureJsx) + ', { flag: "wx" });',

    'fs.writeFileSync(path.join(input, "index.html"), ' +
      JSON.stringify(hudIsolationMode ? B2C_FIXTURE_HTML : fixtureHtml) + ', { flag: "wx" });',

    `await build({
      configFile: path.join(repo, "vite.config.js"),
      root: input,
      base: "/llqa-c2-component/",
      publicDir: false,
      mode: "production",
      build: {
        outDir: output,
        emptyOutDir: false,
        assetsDir: "assets",
        rollupOptions: {
          input: path.join(input, "index.html")
        }
      }
    });`,

    `const artifacts = [];

    function walk(dir) {
      for (const name of fs.readdirSync(dir).sort()) {
        const file = path.join(dir, name);
        const stat = fs.lstatSync(file);

        assert.equal(stat.isSymbolicLink(), false);

        if (stat.isDirectory()) {
          walk(file);
          continue;
        }

        assert.equal(stat.isFile(), true);

        const relative = path.relative(output, file);

        assert.match(relative, /^[A-Za-z0-9_.-]+(?:\\/[A-Za-z0-9_.-]+)*$/);

        const bytes = fs.readFileSync(file);

        artifacts.push({
          path: relative,
          bytes: bytes.length,
          sha256: createHash("sha256").update(bytes).digest("hex")
        });
      }
    }

    walk(output);

    assert.ok(artifacts.some(x => x.path === "index.html"));
    assert.ok(artifacts.some(x => x.path.endsWith(".js")));

    console.log(
      "C2_FIXTURE_ARTIFACTS=" + JSON.stringify(artifacts)
    );`
  ].join("\n");

  await writeFile(
    join(evidenceDir, "fixture-build-source.mjs"),
    source,
    { flag: "wx" }
  );

  const encoded = Buffer.from(source, "utf8")
    .toString("base64");

  const output = await docker([
    "run", "--rm", "--pull=never",
    "--name", names.build,
    "--label", label,
    "--network", "none",
    "--mount",
    `type=volume,source=${names.workspace},target=/qa`,
    "--workdir", "/qa/repo",
    "--entrypoint", "/bin/bash",
    runtimeId,
    "-c",
    "set -euo pipefail; printf '%s' '" +
      encoded +
      "' | base64 -d | node --input-type=module -"
  ], 300000);

  await writeFile(
    join(evidenceDir, "fixture-build.log"),
    output,
    { flag: "wx" }
  );

  const matches = output.split(/\r?\n/).filter(
    line => line.startsWith("C2_FIXTURE_ARTIFACTS=")
  );

  assert.equal(matches.length, 1);

  const artifacts = JSON.parse(
    matches[0].slice("C2_FIXTURE_ARTIFACTS=".length)
  );

  report.componentFixture = {
    scope: "DISPOSABLE_QA_WORKSPACE_ONLY",
    networkDuringBuild: "none",
    sourceComponent:
      "src/components/classroomWorld/EliteClassroomPreviewWorld.jsx",
    artifacts
  };

  report.gates.componentFixtureBuild = "PASS";

  console.log("C2_FIXTURE_BUILD=PASS");
}

async function runC2({ request, evaluate, origin, verifySafety }) {
  const fixture = report.componentFixture;

  for (const artifact of fixture.artifacts) {
    const response = await fetch(
      origin + "/llqa-c2-component/" + artifact.path,
      {
        signal: AbortSignal.timeout(15000),
        redirect: "error"
      }
    );

    assert.equal(response.status, 200);

    const bytes = Buffer.from(await response.arrayBuffer());

    assert.equal(bytes.length, artifact.bytes);

    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      artifact.sha256,
      "FIXTURE_HTTP_ARTIFACT_HASH:" + artifact.path
    );
  }

  report.gates.componentFixtureProvenance = "PASS";

  const matrix = report.browser.dynamicComponentMatrix = {
    scope: "REAL_REACT_COMPONENT_PUBLIC_PROPS",
    expectedCases: 16,
    cases: [],
    unmounts: [],
    verdict: "FAIL"
  };

  const unicode = "Ti\u1EBFng Vi\u1EC7t";

  const cases = [
    { id: "initial", title: "CLASSROOM WORLD", paints: 1 },
    { id: "unicode", title: unicode, paints: 2 },
    { id: "same", title: unicode, paints: 2, unchanged: true },
    { id: "blank", title: "Past Simple", paints: 3 },
    { id: "invalid", title: "Past Simple", paints: 3, unchanged: true },
    { id: "long", long: true, paints: 4 },
    { id: "restore", title: unicode, paints: 5 },
    { id: "empty", title: "CLASSROOM WORLD", paints: 6 }
  ];

  const registration = await request(
    "Page.addScriptToEvaluateOnNewDocument",
    {
      source:
        "(" + installBoardObservation.toString() + ")()"
    }
  );

  assert.ok(registration.identifier);

  const probe = pixels => evaluate(
    "window.__llqa87dBoardObservationV1?.snapshot(" +
      (pixels ? "true" : "false") + ") ?? null"
  );

  async function waitFor(label, read, accept, budget = 180000) {
    const deadline = Date.now() + budget;

    while (Date.now() < deadline) {
      let value;

      try {
        value = await read();
      } catch (error) {
        if (
          !/context.*destroyed|cannot find context|target navigated/i
            .test(error.message)
        ) throw error;

        await sleep(250);
        continue;
      }

      if (accept(value)) return value;

      await sleep(200);
    }

    throw new Error("C2_TIMEOUT:" + label);
  }

  async function pngFile(filename, bytes, width, height) {
    assert.equal(
      bytes.subarray(0, 8).toString("hex"),
      "89504e470d0a1a0a"
    );

    assert.equal(
      bytes.subarray(12, 16).toString("ascii"),
      "IHDR"
    );

    assert.equal(bytes.readUInt32BE(16), width);
    assert.equal(bytes.readUInt32BE(20), height);

    const file = join(evidenceDir, filename);

    await writeFile(file, bytes, { flag: "wx" });

    const digest = createHash("sha256")
      .update(bytes).digest("hex");

    assert.equal(
      createHash("sha256")
        .update(await readFile(file)).digest("hex"),
      digest
    );

    return {
      path: file,
      width,
      height,
      bytes: bytes.length,
      sha256: digest
    };
  }

  async function click(id) {
    const ok = await evaluate(`(() => {
      const nodes = document.querySelectorAll(
        ${JSON.stringify("#qa-" + id)}
      );

      if (
        nodes.length !== 1 ||
        nodes[0].disabled ||
        nodes[0].getClientRects().length === 0
      ) return false;

      nodes[0].click();

      return true;
    })()`);

    assert.equal(ok, true, "C2_CONTROL:" + id);
  }

  try {
    for (const mode of ["retro", "hd"]) {
      const url =
        origin +
        "/llqa-c2-component/index.html?cwEliteRender=" +
        mode;

      const nav = await request("Page.navigate", { url });

      assert.ok(!nav.errorText);
      assert.ok(nav.loaderId);

      const initial = await waitFor(
        mode + ":STARTUP",
        () => probe(false),
        value =>
          value?.url === url &&
          value.ready &&
          value.rendererCount === 1 &&
          value.boards.length === 1 &&
          value.boards[0].rendererUploadCalls > 0 &&
          value.boards[0].textureObjectCount === 1
      );

      assert.equal(initial.profile, mode);
      assert.equal(initial.flag, "1");

      const captured = await evaluate(`(() => {
        const canvas = document.querySelector(
          ".cw-world__viewport canvas[data-elite-render-profile]"
        );

        if (!canvas) return false;

        window.__llqaC2Renderer = canvas;
        window.__llqaC2TimeOrigin = performance.timeOrigin;

        return true;
      })()`);

      assert.equal(captured, true);

      let previous = null;

      for (const spec of cases) {
        const item = {
          id: mode + "-" + spec.id,
          mode,
          expected: spec,
          verdict: "FAIL"
        };

        matrix.cases.push(item);

        console.log("C2_CASE=" + item.id);

        try {
          if (spec.id !== "initial") {
            await click(spec.id);
          }

          await waitFor(
            item.id + ":PROP_COMMIT",
            () => evaluate(
              'document.querySelector("#qa-state")?.dataset.step'
            ),
            value => value === spec.id
          );

          await waitFor(
            item.id + ":TEXTURE_UPDATE",
            () => probe(false),
            value => {
              const board = value?.boards?.[0];

              if (
                !value?.ready ||
                value.rendererCount !== 1 ||
                value.boards.length !== 1 ||
                !board ||
                board.paints !== spec.paints ||
                board.textureObjectCount !== 1
              ) return false;

              if (previous && !spec.unchanged) {
                return (
                  board.rendererUploadCalls >
                  previous.rendererUploadCalls
                );
              }

              return board.rendererUploadCalls > 0;
            }
          );

          await sleep(400);

          const state = await probe(true);

          const board = state.boards[0];
          const dataUrl = board.png;

          delete board.png;

          item.observed = state;

          assert.deepEqual(state.errors, []);
          assert.equal(state.worlds, 1);
          assert.equal(state.rendererCount, 1);
          assert.equal(state.profile, mode);
          assert.equal(state.flag, "1");
          assert.equal(state.boards.length, 1);

          const stable = await evaluate(`(() => {
            const canvas = document.querySelector(
              ".cw-world__viewport canvas[data-elite-render-profile]"
            );

            return {
              sameRenderer: canvas === window.__llqaC2Renderer,
              sameDocument:
                performance.timeOrigin === window.__llqaC2TimeOrigin,
              rendererConnected: canvas?.isConnected === true
            };
          })()`);

          assert.deepEqual(stable, {
            sameRenderer: true,
            sameDocument: true,
            rendererConnected: true
          });

          item.identity = stable;

          assert.equal(board.id, 1);
          assert.equal(board.textureObjectCount, 1);
          assert.equal(board.paints, spec.paints);

          const [w, h, foreground, rgba] =
            mode === "retro"
              ? [256, 128, "#f0e5c6", [32,58,44,255]]
              : [1024, 512, "#e4eee5", [36,83,65,255]];

          assert.deepEqual(
            [board.width, board.height], [w, h]
          );

          assert.deepEqual(board.cornerRGBA, rgba);

          assert.ok(
            board.nonBackgroundPixels > 0 &&
            board.nonBackgroundPixels < w * h
          );

          assert.ok(
            board.draws.length >= 1 &&
            board.draws.length <= 2
          );

          assert.ok(board.draws.every(draw =>
            draw.color === foreground &&
            draw.argumentCount === 3 &&
            draw.width <= w * 0.86 + 0.01 &&
            draw.x === w / 2 &&
            draw.y > 0 &&
            draw.y < h
          ));

          const text = board.draws.map(d => d.text)
            .join(spec.long ? "" : " ");

          if (spec.long) {
            const glyphs = [
              ...new Intl.Segmenter(undefined, {
                granularity: "grapheme"
              }).segment(text)
            ].map(x => x.segment);

            assert.ok(text.endsWith("\u2026"));

            assert.ok(
              glyphs.length >= 2 &&
              glyphs.length <= 72
            );

            assert.ok(
              glyphs.slice(0, -1).every(
                glyph => glyph === "\u00E1"
              )
            );
          } else {
            assert.equal(
              text, spec.title,
              "ACTUAL_DYNAMIC_BOARD_TITLE"
            );
          }

          item.renderedTitle = text;

          assert.match(dataUrl, /^data:image\/png;base64,/);

          item.boardScreenshot = await pngFile(
            item.id + "-board.png",
            Buffer.from(dataUrl.split(",")[1], "base64"),
            w, h
          );

          if (spec.unchanged) {
            assert.equal(
              board.rendererUploadCalls,
              previous.rendererUploadCalls,
              "EQUIVALENT_TITLE_REUPLOADED"
            );

            assert.equal(
              item.boardScreenshot.sha256,
              previous.sha256,
              "EQUIVALENT_TITLE_PIXELS_CHANGED"
            );
          }

          const screenshot = await request(
            "Page.captureScreenshot",
            {
              format: "png",
              fromSurface: true,
              captureBeyondViewport: false
            }
          );

          item.screenshot = await pngFile(
            item.id + "-component.png",
            Buffer.from(screenshot.data, "base64"),
            1280, 720
          );

          await verifySafety();

          previous = {
            rendererUploadCalls: board.rendererUploadCalls,
            sha256: item.boardScreenshot.sha256
          };

          item.verdict = "PASS";

          console.log("C2_CASE_PASS=" + item.id);

        } catch (error) {
          item.failure = redact(error.message);
          throw error;
        }
      }

      await click("unmount");

      await waitFor(
        mode + ":UNMOUNT",
        () => probe(false),
        value =>
          value?.worlds === 0 &&
          value.rendererCount === 0
      );

      assert.equal(
        await evaluate(
          "window.__llqaC2Renderer.isConnected"
        ),
        false
      );

      await verifySafety();

      matrix.unmounts.push({
        mode,
        rendererDetached: true,
        verdict: "PASS"
      });
    }

    assert.equal(matrix.cases.length, 16);

    assert.ok(
      matrix.cases.every(item => item.verdict === "PASS")
    );

    assert.equal(matrix.unmounts.length, 2);

    matrix.verdict = "PASS";

    report.gates.dynamicComponentMatrix = "PASS";

    console.log("DYNAMIC_COMPONENT_MATRIX=16/16_PASS");

  } catch (error) {
    matrix.failure = redact(error.message);
    throw error;

  } finally {
    await request(
      "Page.removeScriptToEvaluateOnNewDocument",
      { identifier: registration.identifier }
    );

    matrix.observationCleanup = "PASS";
  }
}

// STEP 87E-A verified native browser acceptance.
async function runQa87ENativeInput(args) {
async function runNativeInputAcceptance({
  request, evaluate, origin, verifySafety
}) {
  const matrix = report.browser.nativeInputMatrix = {
    scope: "REAL_APPLICATION_EMPTY_ROSTER_NATIVE_CDP",
    expectedProfiles: 2,
    profiles: [],
    verdict: "FAIL"
  };

  const requestEvent =
    "lotuslearn:classroom-runtime-acceptance-request";

  const snapshotEvent =
    "lotuslearn:classroom-runtime-acceptance-snapshot";

  const keyCodes = {
    KeyW: ["w", 87],
    KeyS: ["s", 83],
    Digit1: ["1", 49],
    Digit2: ["2", 50],
    Digit3: ["3", 51],
    Escape: ["Escape", 27]
  };

  const pressed = new Set();

  let active = null;
  let point = null;

  async function key(code, down) {
    const entry = keyCodes[code];

    assert.ok(entry, "UNKNOWN_NATIVE_KEY:" + code);

    if (down) pressed.add(code);

    await request("Input.dispatchKeyEvent", {
      type: down ? "rawKeyDown" : "keyUp",
      key: entry[0],
      code,
      windowsVirtualKeyCode: entry[1],
      nativeVirtualKeyCode: entry[1],
      autoRepeat: false
    });

    if (!down) pressed.delete(code);
  }

  async function tap(code) {
    await key(code, true);
    await key(code, false);
  }

  async function readState() {
    return evaluate(`(() => {
      const world = document.querySelector(
        'section.cw-world[data-elite-preview="true"]'
      );

      const renderer = world?.querySelector(
        'canvas[data-elite-render-profile]'
      );

      let detail = null;

      const receive = event => {
        detail = event.detail;
      };

      window.addEventListener(
        ${JSON.stringify(snapshotEvent)},
        receive
      );

      try {
        window.dispatchEvent(new Event(
          ${JSON.stringify(requestEvent)}
        ));
      } finally {
        window.removeEventListener(
          ${JSON.stringify(snapshotEvent)},
          receive
        );
      }

      return {
        url: location.href,
        timeOrigin: performance.timeOrigin,
        world: !!world,
        profile: renderer?.dataset.eliteRenderProfile ?? null,
        mode: world?.dataset.interactionMode ?? null,
        gameplay: world?.dataset.gameplayActive ?? null,
        nativePointerLock: !!document.pointerLockElement,
        diagnosticState: world?.querySelector(
          '[data-elite-diagnostics]'
        )?.dataset.eliteDiagnostics ?? null,
        status: world?.querySelector(
          '[role="status"]'
        )?.innerText ?? "",
        diagnostics: detail
      };
    })()`);
  }

  function trace(state) {
    const value = state?.diagnostics?.runtime?.inputTrace;

    assert.ok(value, "INPUT_TRACE_UNAVAILABLE");

    assert.ok(Array.isArray(value.events));
    assert.ok(value.events.length > 0);

    assert.equal(value.captureErrors, 0);
    assert.equal(value.capacityReached, false);

    return value;
  }

  function lastState(state) {
    const result = trace(state).events.at(-1).state;

    assert.ok(
      result?.camera?.position &&
      result?.camera?.quaternion
    );

    assert.ok(Array.isArray(result.activeKeys));

    for (const value of Object.values(
      result.camera.position
    )) {
      assert.ok(Number.isFinite(value));
    }

    for (const value of Object.values(
      result.camera.quaternion
    )) {
      assert.ok(Number.isFinite(value));
    }

    return result;
  }

  function compact(state) {
    const input = state?.diagnostics?.runtime?.inputTrace;
    const tail = Array.isArray(input?.events)
      ? input.events.slice(-5)
      : [];

    return {
      url: state?.url,
      profile: state?.profile,
      mode: state?.mode,
      gameplay: state?.gameplay,
      nativePointerLock: state?.nativePointerLock,
      diagnosticState: state?.diagnosticState,
      status: state?.status,
      frameCount: state?.diagnostics?.runtime?.frameCount,
      traceCount: input?.eventCount,
      traceCaptureErrors: input?.captureErrors,
      traceTail: tail
    };
  }

  async function waitFor(label, accept, budget = 45000) {
    const deadline = Date.now() + budget;

    while (Date.now() < deadline) {
      let state;

      try {
        state = await readState();
      } catch (error) {
        if (
          !/context.*destroyed|cannot find context|target navigated/i
            .test(error.message)
        ) throw error;

        await sleep(250);
        continue;
      }

      if (active) active.lastObserved = compact(state);

      if (accept(state)) return state;

      await sleep(250);
    }

    throw new Error("NATIVE_INPUT_TIMEOUT:" + label);
  }

  async function screenshot(name) {
    const result = await request(
      "Page.captureScreenshot",
      {
        format: "png",
        fromSurface: true,
        captureBeyondViewport: false
      }
    );

    const bytes = Buffer.from(result.data, "base64");

    assert.equal(
      bytes.subarray(0, 8).toString("hex"),
      "89504e470d0a1a0a"
    );

    assert.equal(bytes.readUInt32BE(16), 1280);
    assert.equal(bytes.readUInt32BE(20), 720);

    const file = join(evidenceDir, name + ".png");

    await writeFile(file, bytes, { flag: "wx" });

    const digest = createHash("sha256")
      .update(bytes).digest("hex");

    assert.equal(
      createHash("sha256")
        .update(await readFile(file)).digest("hex"),
      digest
    );

    return {
      path: file,
      width: 1280,
      height: 720,
      bytes: bytes.length,
      sha256: digest
    };
  }

  async function clickAt(p) {
    assert.ok(Number.isFinite(p.x));
    assert.ok(Number.isFinite(p.y));

    await request("Input.dispatchMouseEvent", {
      type: "mouseMoved",
      x: p.x,
      y: p.y
    });

    await request("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: p.x,
      y: p.y,
      button: "left",
      buttons: 1,
      clickCount: 1
    });

    await request("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: p.x,
      y: p.y,
      button: "left",
      buttons: 0,
      clickCount: 1
    });
  }

  function checkMode(state, locked) {
    assert.equal(state.nativePointerLock, locked);

    assert.equal(
      state.mode,
      locked ? "PLAYING_LOCKED" : "PLAYING_UNLOCKED"
    );

    assert.equal(state.gameplay, String(locked));

    assert.equal(
      state.diagnostics.interaction.pointerLocked,
      locked
    );

    assert.equal(
      state.diagnostics.interaction.gameplayActive,
      locked
    );

    assert.equal(lastState(state).inspecting, false);
  }

  function shades(state) {
    const match = state.status.match(
      /SHADES \(1\/2\/3\): 1 (\w+) \/ 2 (\w+) \/ 3 (\w+)/
    );

    assert.ok(match, "SHADE_STATUS_UNAVAILABLE");

    return match.slice(1);
  }

  function positionDistance(a, b) {
    return Math.hypot(
      a.x - b.x,
      a.y - b.y,
      a.z - b.z
    );
  }

  function quaternionChange(a, b) {
    const aa = Math.hypot(a.x, a.y, a.z, a.w);
    const bb = Math.hypot(b.x, b.y, b.z, b.w);

    assert.ok(aa > 0 && bb > 0);

    const dot = (
      a.x * b.x + a.y * b.y +
      a.z * b.z + a.w * b.w
    ) / (aa * bb);

    return 2 * Math.acos(
      Math.min(1, Math.max(0, Math.abs(dot)))
    );
  }

  async function unlockedGuard(label) {
    const before = await readState();

    checkMode(before, false);

    const initial = lastState(before);
    const initialShades = shades(before);
    const count = trace(before).events.length;

    const startFrame =
      before.diagnostics.runtime.frameCount;

    await key("KeyW", true);

    try {
      await waitFor(
        label + ":UNLOCKED_FRAMES",
        state =>
          state.diagnostics?.runtime?.frameCount >=
            startFrame + 6
      );
    } finally {
      await key("KeyW", false);
    }

    await tap("Digit1");

    const end = await readState();

    checkMode(end, false);

    const final = lastState(end);

    assert.ok(
      positionDistance(
        initial.camera.position,
        final.camera.position
      ) <= 0.0001,
      "MOVEMENT_WHILE_UNLOCKED"
    );

    assert.deepEqual(final.activeKeys, []);
    assert.deepEqual(shades(end), initialShades);

    assert.ok(
      !trace(end).events.slice(count).some(
        event => event.kind === "key-down" ||
          event.kind === "shade-request"
      ),
      "UNLOCKED_INPUT_WAS_ACCEPTED"
    );

    return {
      id: label,
      verdict: "PASS"
    };
  }

  async function move(code, direction) {
    const before = await readState();

    checkMode(before, true);

    const count = trace(before).events.length;
    const initial = lastState(before).camera.position;

    await key(code, true);

    let held;

    try {
      held = await waitFor(
        code + ":ACTUAL_CAMERA_MOVEMENT",
        state => {
          const input =
            state.diagnostics?.runtime?.inputTrace;

          if (!Array.isArray(input?.events)) return false;

          const event = input.events.at(-1);

          const p = event?.state?.camera?.position;

          return !!p &&
            event.state.activeKeys.includes(code) &&
            direction * (p.z - initial.z) >= 0.025;
        }
      );
    } finally {
      await key(code, false);
    }

    const end = await waitFor(
      code + ":KEY_RELEASE",
      state => {
        const events =
          state.diagnostics?.runtime?.inputTrace?.events;

        return Array.isArray(events) &&
          events.slice(count).some(
            event => event.kind === "key-up" &&
              event.code === code
          ) &&
          events.at(-1)?.state?.activeKeys?.length === 0;
      }
    );

    const events = trace(end).events.slice(count);

    const downs = events.filter(
      event => event.kind === "key-down" &&
        event.code === code
    );

    const ups = events.filter(
      event => event.kind === "key-up" &&
        event.code === code
    );

    assert.equal(downs.length, 1);
    assert.equal(ups.length, 1);

    const p0 = downs[0].state.camera.position;
    const p1 = ups[0].state.camera.position;

    assert.ok(
      direction * (p1.z - p0.z) >= 0.025,
      "CAMERA_MOVEMENT_WRONG_DIRECTION:" + code
    );

    assert.ok(
      Math.abs(p1.x - p0.x) <= 0.025,
      "UNEXPECTED_LATERAL_MOVEMENT:" + code
    );

    assert.ok(Math.abs(p1.y - 1.65) <= 0.0001);

    checkMode(end, true);

    return {
      id: code,
      start: p0,
      end: p1,
      deltaZ: p1.z - p0.z,
      heldPosition: lastState(held).camera.position,
      acceptedKeyDowns: downs.length,
      acceptedKeyUps: ups.length,
      verdict: "PASS"
    };
  }

  async function toggleShade(index, expected, otherExpected) {
    const code = "Digit" + (index + 1);

    const before = await readState();
    const count = trace(before).events.length;

    await tap(code);

    const end = await waitFor(
      code + ":" + expected,
      state => state.world &&
        shades(state)[index] === expected
    );

    const values = shades(end);

    for (let i = 0; i < 3; i++) {
      if (i !== index) {
        assert.equal(
          values[i], otherExpected,
          "CROSS_SHADE_STATE_CHANGE"
        );
      }
    }

    const events = trace(end).events.slice(count)
      .filter(event => event.kind === "shade-request");

    assert.equal(events.length, 1);
    assert.equal(events[0].code, code);

    return {
      id: code + "-" + expected.toLowerCase(),
      observed: values,
      verdict: "PASS"
    };
  }

  try {
    for (const profile of ["retro", "hd"]) {
      active = {
        profile,
        checks: [],
        screenshots: [],
        verdict: "FAIL"
      };

      matrix.profiles.push(active);

      console.log("NATIVE_INPUT_PROFILE=" + profile);

      const url = origin +
        "/?cwElitePreview=1&cwEliteRender=" +
        profile + "&cwDiagnostics=1&cwTrace=1";

      const navigation = await request(
        "Page.navigate", { url }
      );

      assert.ok(!navigation.errorText);

      await request("Page.bringToFront");

      const ready = await waitFor(
        profile + ":CLASSROOM_STARTUP",
        state =>
          state.url === url &&
          state.profile === profile &&
          state.diagnosticState === "active" &&
          state.status.includes("CLICK ROOM TO WALK") &&
          Array.isArray(
            state.diagnostics?.runtime?.inputTrace?.events
          ) &&
          state.diagnostics.runtime.inputTrace.events.length > 0,
        180000
      );

      checkMode(ready, false);

      assert.deepEqual(
        shades(ready),
        ["OPEN", "OPEN", "OPEN"]
      );

      assert.ok(
        ready.status.includes("No analysis data loaded.")
      );

      assert.equal(
        ready.diagnostics.runtime.snapshotError,
        false
      );

      active.checks.push({
        id: "initial-state",
        camera: lastState(ready).camera,
        verdict: "PASS"
      });

      active.screenshots.push(
        await screenshot(profile + "-initial")
      );

      active.checks.push(
        await unlockedGuard("initial-unlocked-guard")
      );

      point = await evaluate(`(() => {
        const canvas = document.querySelector(
          '.cw-world__viewport canvas[data-elite-render-profile]'
        );

        if (!canvas) return null;

        const r = canvas.getBoundingClientRect();

        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;

        if (document.elementFromPoint(x, y) !== canvas) {
          return null;
        }

        return {x, y};
      })()`);

      assert.ok(point, "VISIBLE_CANVAS_CLICK_TARGET");

      await clickAt(point);

      const locked = await waitFor(
        profile + ":NATIVE_POINTER_LOCK",
        state =>
          state.nativePointerLock === true &&
          state.mode === "PLAYING_LOCKED" &&
          state.diagnostics?.interaction?.pointerLocked === true
      );

      checkMode(locked, true);

      active.checks.push({
        id: "native-pointer-lock",
        verdict: "PASS"
      });

      active.checks.push(
        await move("KeyW", -1)
      );

      active.checks.push(
        await move("KeyS", 1)
      );

      // Each shade is closed and reopened independently.

      for (let index = 0; index < 3; index++) {
        active.checks.push(
          await toggleShade(index, "CLOSED", "OPEN")
        );

        if (index === 0) {
          active.screenshots.push(
            await screenshot(profile + "-shade-one-closed")
          );
        }

        active.checks.push(
          await toggleShade(index, "OPEN", "OPEN")
        );
      }

      // Mouse look through native CDP, not direct camera mutation.

      const beforeLook = await readState();

      const quaternion =
        lastState(beforeLook).camera.quaternion;

      await request("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: point.x + 70,
        y: point.y + 12,
        buttons: 0
      });

      const afterLook = await waitFor(
        profile + ":NATIVE_MOUSE_LOOK",
        state => {
          if (!state.nativePointerLock) return false;

          const event = state.diagnostics?.runtime
            ?.inputTrace?.events?.at(-1);

          if (!event?.state?.camera?.quaternion) {
            return false;
          }

          return quaternionChange(
            quaternion,
            event.state.camera.quaternion
          ) > 0.01;
        }
      );

      checkMode(afterLook, true);

      active.checks.push({
        id: "native-mouse-look",
        angleChangedRadians: quaternionChange(
          quaternion,
          lastState(afterLook).camera.quaternion
        ),
        verdict: "PASS"
      });

      await tap("Escape");

      const unlocked = await waitFor(
        profile + ":ESCAPE_UNLOCK",
        state =>
          state.nativePointerLock === false &&
          state.mode === "PLAYING_UNLOCKED" &&
          state.diagnostics?.interaction?.pointerLocked === false
      );

      checkMode(unlocked, false);

      active.checks.push({
        id: "escape-unlock",
        verdict: "PASS"
      });

      active.checks.push(
        await unlockedGuard("post-escape-unlocked-guard")
      );

      await verifySafety();

      // Actual navigation button, clicked through native CDP.

      const overview = await evaluate(`(() => {
        const buttons = [...document.querySelectorAll(
          'aside[aria-label="Main Navigation"] nav[aria-label="Durable areas"] button'
        )].filter(button =>
          [...button.querySelectorAll("span")].some(
            span => span.textContent.trim() === "Overview"
          )
        );

        if (buttons.length !== 1) return null;

        const r = buttons[0].getBoundingClientRect();

        if (!r.width || !r.height) return null;

        return {
          x: r.left + r.width / 2,
          y: r.top + r.height / 2
        };
      })()`);

      assert.ok(overview, "OVERVIEW_BUTTON_UNAVAILABLE");

      await clickAt(overview);

      await waitFor(
        profile + ":CLASSROOM_UNMOUNT",
        state =>
          !state.world &&
          !state.nativePointerLock &&
          state.diagnostics === null
      );

      await verifySafety();

      active.checks.push({
        id: "unmount-and-diagnostic-disposal",
        verdict: "PASS"
      });

      assert.equal(active.checks.length, 15);

      assert.ok(active.checks.every(
        item => item.verdict === "PASS"
      ));

      assert.equal(active.screenshots.length, 2);

      delete active.lastObserved;

      active.verdict = "PASS";

      console.log(
        "NATIVE_INPUT_PROFILE_PASS=" + profile
      );
    }

    assert.equal(matrix.profiles.length, 2);

    assert.ok(matrix.profiles.every(
      item => item.verdict === "PASS"
    ));

    matrix.verdict = "PASS";

    report.gates.nativeInputMatrix = "PASS";

    console.log("NATIVE_INPUT_MATRIX=30/30_PASS");

  } catch (error) {
    matrix.failure = redact(error.message);

    if (active) {
      active.failure = matrix.failure;
    }

    throw error;

  } finally {
    for (const code of [...pressed]) {
      try {
        await key(code, false);
      } catch (error) {
        recordError(error);
      }
    }
  }
}

  return await runNativeInputAcceptance(args);
}


// STEP 87E-B verified native browser acceptance.
async function runQa87EMovement(args) {
const movementGeometry = {"room":{"width":7.2,"depth":8.8,"wallThickness":0.16},"radius":0.35,"centerBounds":{"minX":-3.15,"maxX":3.15,"minZ":-3.9500000000000006,"maxZ":3.9500000000000006},"obstacles":[{"id":"desk:elite-desk-1-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":-2.98,"maxZ":-1.52},{"id":"desk:elite-desk-1-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":-2.98,"maxZ":-1.52},{"id":"desk:elite-desk-1-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":-2.98,"maxZ":-1.52},{"id":"desk:elite-desk-2-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":-1.8599999999999999,"maxZ":-0.3999999999999999},{"id":"desk:elite-desk-2-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":-1.8599999999999999,"maxZ":-0.3999999999999999},{"id":"desk:elite-desk-2-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":-1.8599999999999999,"maxZ":-0.3999999999999999},{"id":"desk:elite-desk-3-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":-0.7399999999999998,"maxZ":0.7200000000000002},{"id":"desk:elite-desk-3-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":-0.7399999999999998,"maxZ":0.7200000000000002},{"id":"desk:elite-desk-3-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":-0.7399999999999998,"maxZ":0.7200000000000002},{"id":"desk:elite-desk-4-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":0.38000000000000034,"maxZ":1.8400000000000003},{"id":"desk:elite-desk-4-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":0.38000000000000034,"maxZ":1.8400000000000003},{"id":"desk:elite-desk-4-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":0.38000000000000034,"maxZ":1.8400000000000003},{"id":"desk:elite-desk-5-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":1.5000000000000004,"maxZ":2.9600000000000004},{"id":"desk:elite-desk-5-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":1.5000000000000004,"maxZ":2.9600000000000004},{"id":"desk:elite-desk-5-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":1.5000000000000004,"maxZ":2.9600000000000004},{"id":"chair:elite:0","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:1","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:2","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:3","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:4","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:5","kind":"chair","minX":1.815,"maxX":2.945,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:6","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:7","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:8","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:9","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:10","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:11","kind":"chair","minX":1.815,"maxX":2.945,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:12","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:13","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:14","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:15","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:16","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:17","kind":"chair","minX":1.815,"maxX":2.945,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:18","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:19","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:20","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:21","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:22","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:23","kind":"chair","minX":1.815,"maxX":2.945,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:24","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:25","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:26","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:27","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:28","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:29","kind":"chair","minX":1.815,"maxX":2.945,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"teacher-desk","kind":"teacher-desk","minX":1.1999999999999997,"maxX":3.1,"minZ":-4.165,"maxZ":-2.915}],"authority":[{"file":"src/components/classroomWorld/eliteClassroomGeometry.js","sha256":"ae13734bb1b424b5ffef890629ddb45000dc0366391ab5676e9c5e50b519d186"},{"file":"src/components/classroomWorld/eliteClassroomSeating.js","sha256":"2d2847f89723d1e3539479f022c9ec9d42fccadcb110ddd7546bd83f542c7b75"},{"file":"src/components/classroomWorld/eliteClassroomDeskObstacles.js","sha256":"e44a925aac07ccacbf5e29e04d49ef4b1e163a11df79004a1d78424eac499a1f"},{"file":"src/components/classroomWorld/playerCollision.js","sha256":"d184953b72b5aa9b06f903be4ef9dc9f393e7c755f1fdf8ab61fd196d849cfd2"}]};

async function runMovementAcceptance({
  request, evaluate, origin, verifySafety
}) {
  const G = movementGeometry;
  const B = G.centerBounds;
  const EPS = 0.0001;

  const matrix = report.browser.movementMatrix = {
    scope: "REAL_APPLICATION_NATIVE_CDP_GEOMETRY",
    geometry: {
      room: G.room,
      radius: G.radius,
      bounds: B,
      colliderCount: G.obstacles.length
    },
    profiles: [],
    verdict: "FAIL"
  };

  const keys = {
    KeyW: ["w", 87],
    KeyA: ["a", 65],
    KeyS: ["s", 83],
    KeyD: ["d", 68],
    Escape: ["Escape", 27]
  };

  const directions = {
    KeyW: ["z", -1, "minZ", "front-wall"],
    KeyS: ["z", 1, "maxZ", "rear-wall"],
    KeyA: ["x", -1, "minX", "left-wall"],
    KeyD: ["x", 1, "maxX", "right-wall"]
  };

  const pressed = new Set();

  let active = null;

  async function key(code, down) {
    const spec = keys[code];
    assert.ok(spec);

    if (down) pressed.add(code);

    await request("Input.dispatchKeyEvent", {
      type: down ? "rawKeyDown" : "keyUp",
      key: spec[0],
      code,
      windowsVirtualKeyCode: spec[1],
      nativeVirtualKeyCode: spec[1],
      autoRepeat: false
    });

    if (!down) pressed.delete(code);
  }

  async function tap(code) {
    await key(code, true);
    await key(code, false);
  }

  async function read() {
    return evaluate(`(() => {
      const world = document.querySelector(
        'section.cw-world[data-elite-preview="true"]'
      );

      const canvas = world?.querySelector(
        'canvas[data-elite-render-profile]'
      );

      let snapshot = null;

      const receive = event => {
        snapshot = event.detail;
      };

      const name =
        "lotuslearn:classroom-runtime-acceptance-snapshot";

      window.addEventListener(name, receive);

      try {
        window.dispatchEvent(new Event(
          "lotuslearn:classroom-runtime-acceptance-request"
        ));
      } finally {
        window.removeEventListener(name, receive);
      }

      return {
        url: location.href,
        world: !!world,
        profile: canvas?.dataset.eliteRenderProfile ?? null,
        mode: world?.dataset.interactionMode ?? null,
        gameplay: world?.dataset.gameplayActive ?? null,
        pointerLocked: !!document.pointerLockElement,
        status: world?.querySelector('[role="status"]')
          ?.innerText ?? "",
        diagnostics: snapshot
      };
    })()`);
  }

  function input(s) {
    return s?.diagnostics?.runtime?.inputTrace;
  }

  function events(s) {
    const t = input(s);

    assert.ok(t && Array.isArray(t.events));
    assert.ok(t.events.length > 0);
    assert.equal(t.captureErrors, 0);
    assert.equal(t.capacityReached, false);

    return t.events;
  }

  function last(s) {
    return events(s).at(-1).state;
  }

  function position(s) {
    return last(s).camera.position;
  }

  function frame(s) {
    return s?.diagnostics?.runtime?.frameCount ?? 0;
  }

  function distance(a, b) {
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  function locked(s) {
    return s.pointerLocked === true &&
      s.mode === "PLAYING_LOCKED" &&
      s.gameplay === "true" &&
      s.diagnostics?.interaction?.pointerLocked === true;
  }

  function validatePoint(p) {
    assert.ok([p.x, p.y, p.z].every(Number.isFinite));

    assert.ok(Math.abs(p.y - 1.65) <= EPS,
      "CAMERA_HEIGHT_CHANGED");

    assert.ok(
      p.x >= B.minX - EPS &&
      p.x <= B.maxX + EPS &&
      p.z >= B.minZ - EPS &&
      p.z <= B.maxZ + EPS,
      "CAMERA_OUTSIDE_PLAYABLE_BOUNDS"
    );

    for (const box of G.obstacles) {
      const inside =
        p.x > box.minX + EPS &&
        p.x < box.maxX - EPS &&
        p.z > box.minZ + EPS &&
        p.z < box.maxZ - EPS;

      assert.equal(inside, false,
        "SAMPLED_CAMERA_INSIDE_COLLIDER:" + box.id);
    }
  }

  function validateTrace(s) {
    for (const event of events(s)) {
      validatePoint(event.state.camera.position);
    }
  }

  async function wait(label, predicate, budget = 90000) {
    const deadline = Date.now() + budget;

    while (Date.now() < deadline) {
      let state;

      try {
        state = await read();
      } catch (error) {
        if (
          !/context.*destroyed|cannot find context|target navigated/i
            .test(error.message)
        ) throw error;

        await sleep(200);
        continue;
      }

      if (active) {
        active.lastObserved = {
          profile: state.profile,
          mode: state.mode,
          status: state.status,
          pointerLocked: state.pointerLocked,
          frame: frame(state),
          traceCount: input(state)?.eventCount,
          tail: input(state)?.events?.slice(-3)
        };
      }

      if (predicate(state)) return state;

      await sleep(200);
    }

    throw new Error("MOVEMENT_TIMEOUT:" + label);
  }

  async function click(p) {
    assert.ok(p && Number.isFinite(p.x) && Number.isFinite(p.y));

    await request("Input.dispatchMouseEvent", {
      type: "mouseMoved", x: p.x, y: p.y
    });

    await request("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: p.x, y: p.y,
      button: "left", buttons: 1, clickCount: 1
    });

    await request("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: p.x, y: p.y,
      button: "left", buttons: 0, clickCount: 1
    });
  }

  async function screenshot(name) {
    const result = await request("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false
    });

    const bytes = Buffer.from(result.data, "base64");

    assert.equal(bytes.subarray(0, 8).toString("hex"),
      "89504e470d0a1a0a");

    assert.equal(bytes.readUInt32BE(16), 1280);
    assert.equal(bytes.readUInt32BE(20), 720);

    const file = join(evidenceDir, name + ".png");

    await writeFile(file, bytes, { flag: "wx" });

    const digest = createHash("sha256")
      .update(bytes).digest("hex");

    assert.equal(createHash("sha256")
      .update(await readFile(file)).digest("hex"), digest);

    return {
      path: file,
      width: 1280,
      height: 720,
      bytes: bytes.length,
      sha256: digest
    };
  }

  // Independent axis-ray geometry oracle.
  // It predicts contact from expanded colliders, not from
  // resolvePlayerCollision or runtime movement functions.

  function contact(p, code) {
    validatePoint(p);

    const [axis, sign, bound, wall] = directions[code];
    const orth = axis === "x" ? "z" : "x";

    let target = {
      axis,
      sign,
      coordinate: B[bound],
      distance: sign * (B[bound] - p[axis]),
      kind: "wall",
      id: wall
    };

    const axisName = axis.toUpperCase();
    const orthName = orth.toUpperCase();

    for (const box of G.obstacles) {
      if (
        p[orth] <= box["min" + orthName] + EPS ||
        p[orth] >= box["max" + orthName] - EPS
      ) continue;

      const edge = sign > 0
        ? box["min" + axisName]
        : box["max" + axisName];

      const gap = sign * (edge - p[axis]);

      if (gap >= -EPS && gap < target.distance - EPS) {
        target = {
          axis,
          sign,
          coordinate: edge,
          distance: Math.max(0, gap),
          kind: box.kind,
          id: box.id
        };
      }
    }

    assert.ok(target.distance >= -EPS);

    return target;
  }

  async function start(profile, scenario) {
    active = {
      id: profile + "-" + scenario,
      profile,
      scenario,
      contacts: [],
      verdict: "FAIL"
    };

    matrix.profiles.at(-1).scenarios.push(active);

    console.log("MOVEMENT_SCENARIO=" + active.id);

    const url = origin +
      "/?cwElitePreview=1&cwEliteRender=" + profile +
      "&cwDiagnostics=1&cwTrace=1&qa87eScenario=" + scenario;

    const navigation = await request("Page.navigate", { url });

    assert.ok(!navigation.errorText);

    await request("Page.bringToFront");

    const ready = await wait(
      active.id + ":READY",
      s => s.url === url &&
        s.profile === profile &&
        s.status.includes("CLICK ROOM TO WALK") &&
        Array.isArray(input(s)?.events) &&
        input(s).events.length > 0,
      180000
    );

    assert.equal(ready.pointerLocked, false);
    assert.ok(ready.status.includes("No analysis data loaded."));

    validateTrace(ready);

    active.spawn = position(ready);

    assert.deepEqual(active.spawn, {
      x: 1.025, y: 1.65, z: 3.55
    });

    const point = await evaluate(`(() => {
      const canvas = document.querySelector(
        '.cw-world__viewport canvas[data-elite-render-profile]'
      );

      if (!canvas) return null;

      const r = canvas.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;

      return document.elementFromPoint(x, y) === canvas
        ? { x, y } : null;
    })()`);

    await click(point);

    const state = await wait(
      active.id + ":LOCK",
      s => locked(s) &&
        Array.isArray(input(s)?.events) &&
        input(s).events.at(-1)?.state?.pointerLocked === true
    );

    const q = last(state).camera.quaternion;

    assert.ok(Math.abs(q.y) < 0.001);
    assert.ok(Math.abs(q.z) < 0.001);

    return state;
  }

  async function settle(label) {
    const before = await read();
    const target = frame(before) + 20;

    await sleep(350);

    return wait(label + ":SETTLED", s =>
      locked(s) &&
      frame(s) >= target &&
      Array.isArray(input(s)?.events) &&
      input(s).events.at(-1)?.state?.activeKeys?.length === 0
    );
  }

  async function moveToContact(code, expectedKind, expectedId = null) {
    const begin = await settle(code + ":START");

    const p0 = position(begin);

    const target = contact(p0, code);

    const item = {
      code,
      start: p0,
      predicted: target,
      verdict: "FAIL"
    };

    active.contacts.push(item);

    assert.equal(target.kind, expectedKind,
      "UNEXPECTED_COLLIDER_KIND");

    if (expectedId !== null) {
      assert.equal(target.id, expectedId);
    }

    assert.ok(target.distance > 0.02,
      "CONTACT_ALREADY_REACHED");

    const orth = target.axis === "x" ? "z" : "x";
    const startCount = events(begin).length;

    await key(code, true);

    let atContact;
    let held;

    try {
      atContact = await wait(
        active.id + ":" + target.id + ":CONTACT",
        s => locked(s) &&
          Array.isArray(input(s)?.events) &&
          last(s).activeKeys.includes(code) &&
          Math.abs(
            position(s)[target.axis] - target.coordinate
          ) <= EPS
      );

      validateTrace(atContact);

      const holdUntil = frame(atContact) + 20;

      held = await wait(
        active.id + ":" + target.id + ":HOLD",
        s => locked(s) &&
          frame(s) >= holdUntil &&
          last(s).activeKeys.includes(code)
      );

      validateTrace(held);

      assert.ok(distance(position(held), position(atContact)) <= EPS,
        "MOVEMENT_THROUGH_CONTACT");

      assert.ok(Math.abs(position(held)[orth] - p0[orth]) <= EPS,
        "UNEXPECTED_ORTHOGONAL_DRIFT");

      item.contactPosition = position(atContact);
      item.heldPosition = position(held);
      item.holdFrames = frame(held) - frame(atContact);

    } finally {
      await key(code, false);
    }

    const end = await settle(target.id + ":RELEASE");

    validateTrace(end);

    assert.ok(distance(position(end), item.heldPosition) <= EPS);

    const sequence = events(end).slice(startCount);

    assert.equal(sequence.filter(
      event => event.kind === "key-down" && event.code === code
    ).length, 1);

    assert.equal(sequence.filter(
      event => event.kind === "key-up" && event.code === code
    ).length, 1);

    assert.ok(
      target.sign * (position(end)[target.axis] - p0[target.axis]) > 0.02
    );

    item.end = position(end);
    item.sampledPositionsValidated = events(end).length;
    item.verdict = "PASS";

    console.log(
      "CONTACT_PASS=" + active.id + ":" +
      code + ":" + target.id
    );

    return end;
  }

  // Find a sufficiently wide target band for a specific
  // furniture type using the committed geometry.

  function targetBand(fixedAxis, fixedCoordinate, code, kind) {
    const axis = fixedAxis === "x" ? "z" : "x";
    const suffix = axis.toUpperCase();

    const runs = [];
    let run = null;

    for (
      let value = B["min" + suffix] + 0.02;
      value < B["max" + suffix] - 0.02;
      value += 0.02
    ) {
      const p = { x: 0, y: 1.65, z: 0 };

      p[fixedAxis] = fixedCoordinate;
      p[axis] = value;

      const predicted = contact(p, code);

      const valid =
        predicted.kind === kind &&
        predicted.distance > 0.02 + EPS;

      if (valid) {
        if (run === null) run = { lo: value, hi: value };
        else run.hi = value;
      } else if (run !== null) {
        runs.push(run);
        run = null;
      }
    }

    if (run !== null) runs.push(run);

    runs.sort((a, b) => (b.hi - b.lo) - (a.hi - a.lo));

    assert.ok(runs.length > 0, "NO_FURNITURE_TARGET_BAND:" + kind);

    const best = runs[0];

    assert.ok(best.hi - best.lo >= 0.12,
      "FURNITURE_TARGET_BAND_TOO_NARROW");

    return {
      axis,
      lo: best.lo + 0.03,
      hi: best.hi - 0.03
    };
  }

  // Bounded native key pulses along a clear wall-side aisle.
  // Never teleports the camera or writes application state.

  async function align(band) {
    const target = (band.lo + band.hi) / 2;

    const attempts = [];

    active.alignment = {
      band,
      target,
      attempts
    };

    let state = await settle("ALIGN_START");

    for (let i = 0; i < 60; i++) {
      const current = position(state)[band.axis];

      if (current >= band.lo && current <= band.hi) {
        active.alignment.verdict = "PASS";
        return state;
      }

      const error = target - current;

      const code = band.axis === "x"
        ? (error > 0 ? "KeyD" : "KeyA")
        : (error > 0 ? "KeyS" : "KeyW");

      const predicted = contact(position(state), code);

      assert.equal(predicted.kind, "wall",
        "ALIGNMENT_AISLE_NOT_CLEAR");

      const duration = Math.max(80, Math.min(
        220, Math.round(Math.sqrt(Math.abs(error) / 10) * 900)
      ));

      await key(code, true);

      try {
        await sleep(duration);
      } finally {
        await key(code, false);
      }

      state = await settle("ALIGN_" + i);

      validateTrace(state);

      attempts.push({
        code,
        durationMs: duration,
        before: current,
        after: position(state)[band.axis]
      });
    }

    throw new Error("NATIVE_ALIGNMENT_BUDGET_EXHAUSTED");
  }

  async function diagonal() {
    const begin = await settle("DIAGONAL_START");
    const startCount = events(begin).length;

    await key("KeyA", true);

    let observed;

    try {
      await key("KeyS", true);

      observed = await wait(
        active.id + ":SIMULTANEOUS_DIAGONAL",
        s => {
          if (!locked(s) || !Array.isArray(input(s)?.events)) {
            return false;
          }

          const seq = events(s).slice(startCount);

          const down = seq.find(
            event => event.kind === "key-down" &&
              event.code === "KeyS"
          );

          if (!down) return false;

          const state = last(s);

          if (
            !state.activeKeys.includes("KeyA") ||
            !state.activeKeys.includes("KeyS")
          ) return false;

          const p0 = down.state.camera.position;
          const p1 = state.camera.position;

          return p1.x < p0.x - 0.025 &&
            p1.z > p0.z + 0.025;
        }
      );

      validateTrace(observed);

      const secondDown = events(observed).slice(startCount).find(
        event => event.kind === "key-down" &&
          event.code === "KeyS"
      );

      active.diagonal = {
        keys: ["KeyA", "KeyS"],
        start: secondDown.state.camera.position,
        end: position(observed),
        simultaneousInput: true,
        verdict: "PASS"
      };

    } finally {
      if (pressed.has("KeyS")) await key("KeyS", false);
      if (pressed.has("KeyA")) await key("KeyA", false);
    }

    const end = await settle("DIAGONAL_RELEASE");

    validateTrace(end);

    const seq = events(end).slice(startCount);

    for (const code of ["KeyA", "KeyS"]) {
      for (const kind of ["key-down", "key-up"]) {
        assert.equal(seq.filter(
          event => event.kind === kind && event.code === code
        ).length, 1);
      }
    }

    assert.deepEqual(last(end).activeKeys, []);

    return end;
  }

  async function finish() {
    const state = await read();
    validateTrace(state);

    active.traceSummary = {
      samples: events(state).length,
      captureErrors: input(state).captureErrors,
      capacityReached: input(state).capacityReached
    };

    await verifySafety();

    await tap("Escape");

    await wait(active.id + ":UNLOCK", s =>
      s.pointerLocked === false &&
      s.mode === "PLAYING_UNLOCKED" &&
      s.diagnostics?.interaction?.pointerLocked === false
    );

    const point = await evaluate(`(() => {
      const buttons = [...document.querySelectorAll(
        'aside[aria-label="Main Navigation"] nav[aria-label="Durable areas"] button'
      )].filter(button =>
        [...button.querySelectorAll("span")].some(
          span => span.textContent.trim() === "Overview"
        )
      );

      if (buttons.length !== 1) return null;

      const r = buttons[0].getBoundingClientRect();

      return {
        x: r.left + r.width / 2,
        y: r.top + r.height / 2
      };
    })()`);

    await click(point);

    await wait(active.id + ":UNMOUNT", s =>
      !s.world && !s.pointerLocked && s.diagnostics === null
    );

    await verifySafety();

    active.unmount = "PASS";
    active.verdict = "PASS";

    delete active.lastObserved;

    console.log("MOVEMENT_SCENARIO_PASS=" + active.id);
  }

  try {
    for (const profile of ["retro", "hd"]) {
      const profileResult = {
        profile,
        scenarios: [],
        verdict: "FAIL"
      };

      matrix.profiles.push(profileResult);

      // Scenario 1: four walls and teacher-desk collision.

      await start(profile, "wall-and-teacher-desk");

      await moveToContact("KeyS", "wall", "rear-wall");
      await moveToContact("KeyA", "wall", "left-wall");
      await moveToContact("KeyW", "wall", "front-wall");

      await moveToContact("KeyD", "teacher-desk", "teacher-desk");

      active.screenshot = await screenshot(
        active.id + "-contact"
      );

      await moveToContact("KeyA", "wall", "left-wall");
      await moveToContact("KeyS", "wall", "rear-wall");
      await moveToContact("KeyD", "wall", "right-wall");

      assert.equal(active.contacts.length, 7);

      await finish();

      // Scenario 2: actual simultaneous two-key locomotion.

      await start(profile, "diagonal");

      await diagonal();

      active.screenshot = await screenshot(
        active.id + "-movement"
      );

      await finish();

      // Scenario 3: chair collision from the rear aisle.

      await start(profile, "chair-collision");

      await moveToContact("KeyS", "wall", "rear-wall");

      const chairBand = targetBand(
        "z", B.maxZ, "KeyW", "chair"
      );

      await align(chairBand);

      await moveToContact("KeyW", "chair");

      active.screenshot = await screenshot(
        active.id + "-contact"
      );

      await moveToContact("KeyS", "wall", "rear-wall");

      assert.equal(active.contacts.length, 3);

      await finish();

      // Scenario 4: desk collision from the left-side aisle.

      await start(profile, "desk-collision");

      await moveToContact("KeyS", "wall", "rear-wall");
      await moveToContact("KeyA", "wall", "left-wall");

      const deskBand = targetBand(
        "x", B.minX, "KeyD", "desk"
      );

      await align(deskBand);

      await moveToContact("KeyD", "desk");

      active.screenshot = await screenshot(
        active.id + "-contact"
      );

      await moveToContact("KeyA", "wall", "left-wall");

      assert.equal(active.contacts.length, 4);

      await finish();

      assert.equal(profileResult.scenarios.length, 4);

      assert.ok(profileResult.scenarios.every(
        item => item.verdict === "PASS"
      ));

      profileResult.verdict = "PASS";
    }

    assert.equal(matrix.profiles.length, 2);

    const scenarios = matrix.profiles.flatMap(p => p.scenarios);
    const contacts = scenarios.flatMap(s => s.contacts);

    assert.equal(scenarios.length, 8);
    assert.equal(contacts.length, 28);

    assert.equal(contacts.filter(
      item => item.predicted.kind === "wall"
    ).length, 22);

    assert.equal(contacts.filter(
      item => item.predicted.kind !== "wall"
    ).length, 6);

    assert.ok(contacts.every(item => item.verdict === "PASS"));

    matrix.verdict = "PASS";

    report.gates.movementMatrix = "PASS";

    console.log("MOVEMENT_SCENARIOS=8/8_PASS");
    console.log("GEOMETRIC_CONTACTS=28/28_PASS");

  } catch (error) {
    matrix.failure = redact(error.message);

    if (active) active.failure = matrix.failure;

    throw error;

  } finally {
    for (const code of [...pressed]) {
      try {
        await key(code, false);
      } catch (error) {
        recordError(error);
      }
    }
  }
}

  return await runMovementAcceptance(args);
}


// STEP 87E-C verified native browser acceptance.
async function runQa87EAim(args) {
const movementGeometry = {"room":{"width":7.2,"depth":8.8,"wallThickness":0.16},"radius":0.35,"centerBounds":{"minX":-3.15,"maxX":3.15,"minZ":-3.9500000000000006,"maxZ":3.9500000000000006},"obstacles":[{"id":"desk:elite-desk-1-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":-2.98,"maxZ":-1.52},{"id":"desk:elite-desk-1-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":-2.98,"maxZ":-1.52},{"id":"desk:elite-desk-1-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":-2.98,"maxZ":-1.52},{"id":"desk:elite-desk-2-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":-1.8599999999999999,"maxZ":-0.3999999999999999},{"id":"desk:elite-desk-2-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":-1.8599999999999999,"maxZ":-0.3999999999999999},{"id":"desk:elite-desk-2-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":-1.8599999999999999,"maxZ":-0.3999999999999999},{"id":"desk:elite-desk-3-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":-0.7399999999999998,"maxZ":0.7200000000000002},{"id":"desk:elite-desk-3-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":-0.7399999999999998,"maxZ":0.7200000000000002},{"id":"desk:elite-desk-3-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":-0.7399999999999998,"maxZ":0.7200000000000002},{"id":"desk:elite-desk-4-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":0.38000000000000034,"maxZ":1.8400000000000003},{"id":"desk:elite-desk-4-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":0.38000000000000034,"maxZ":1.8400000000000003},{"id":"desk:elite-desk-4-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":0.38000000000000034,"maxZ":1.8400000000000003},{"id":"desk:elite-desk-5-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":1.5000000000000004,"maxZ":2.9600000000000004},{"id":"desk:elite-desk-5-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":1.5000000000000004,"maxZ":2.9600000000000004},{"id":"desk:elite-desk-5-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":1.5000000000000004,"maxZ":2.9600000000000004},{"id":"chair:elite:0","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:1","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:2","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:3","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:4","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:5","kind":"chair","minX":1.815,"maxX":2.945,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:6","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:7","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:8","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:9","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:10","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:11","kind":"chair","minX":1.815,"maxX":2.945,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:12","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:13","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:14","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:15","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:16","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:17","kind":"chair","minX":1.815,"maxX":2.945,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:18","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:19","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:20","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:21","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:22","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:23","kind":"chair","minX":1.815,"maxX":2.945,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:24","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:25","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:26","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:27","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:28","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:29","kind":"chair","minX":1.815,"maxX":2.945,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"teacher-desk","kind":"teacher-desk","minX":1.1999999999999997,"maxX":3.1,"minZ":-4.165,"maxZ":-2.915}],"authority":[{"file":"src/components/classroomWorld/eliteClassroomGeometry.js","sha256":"ae13734bb1b424b5ffef890629ddb45000dc0366391ab5676e9c5e50b519d186"},{"file":"src/components/classroomWorld/eliteClassroomSeating.js","sha256":"2d2847f89723d1e3539479f022c9ec9d42fccadcb110ddd7546bd83f542c7b75"},{"file":"src/components/classroomWorld/eliteClassroomDeskObstacles.js","sha256":"e44a925aac07ccacbf5e29e04d49ef4b1e163a11df79004a1d78424eac499a1f"},{"file":"src/components/classroomWorld/playerCollision.js","sha256":"d184953b72b5aa9b06f903be4ef9dc9f393e7c755f1fdf8ab61fd196d849cfd2"}]};

const aimContract = {"interactionDistance":2.5,"pointerSpeed":0.7,"radiansPerMousePixel":0.0014,"minPitch":-0.6981317007977318,"maxPitch":0.5235987755982988,"hdHeadphones":"unavailable","door":{"x":3.5425,"y":1.65,"z":2.7,"minY":0,"maxY":2.16,"minZ":2.185,"maxZ":3.2150000000000003},"headphoneTarget":{"x":2.45,"y":0.9575,"z":-3.5},"deskReturnTarget":{"x":2.15,"y":0.7875,"z":-3.54},"authority":[{"file":"src/components/classroomWorld/EliteClassroomPreviewWorld.jsx","sha256":"bf3bdcff2827266272fcd6695a7f2da2c3ca21e67a8e25f2ff0da7e91eddffd3"},{"file":"src/components/classroomWorld/eliteClassroomDoorInteraction.js","sha256":"5e63ef513bb9547312b1470522ebd1a34e8d87e0388512e36d8f49a3c1748e32"},{"file":"src/components/classroomWorld/eliteClassroomHeadphoneInteraction.js","sha256":"cebf51973ceacfbe0c26ddc8222d822a98aefa58acb12f64c0a6ebd222933890"},{"file":"src/components/classroomWorld/eliteClassroomFurnitureV1.js","sha256":"e8af85ef0352c32e38218ae69d1d7b9033885cce4956101551d8fd8a4199bc38"},{"file":"src/components/classroomWorld/eliteClassroomRuntimePreview.js","sha256":"941e8fbd748a1ff4900713773720a72e9a3cdd83d38a8f58cf826e7689400610"},{"file":"src/components/classroomWorld/eliteClassroomInteriorFidelity.js","sha256":"303a43462dda657f5943d3a92dc6d8e5077e38a73de2a88b8fb8de6c845a6c5a"},{"file":"src/components/classroomWorld/classroomWorldContract.js","sha256":"fab6600cb093caf3960706c6b35ae2df581e09fb6234cbb170fad0a69d884575"}]};

async function runMovementAcceptance({
  request, evaluate, origin, verifySafety
}) {
  const G = movementGeometry;
  const B = G.centerBounds;
  const EPS = 0.0001;

  const matrix = report.browser.aimInteractionMatrix = {
    scope: "REAL_APPLICATION_NATIVE_CDP_AIM_INTERACTIONS",
    geometry: {
      room: G.room,
      radius: G.radius,
      bounds: B,
      colliderCount: G.obstacles.length
    },
    profiles: [],
    verdict: "FAIL"
  };

  const keys = {
    KeyW: ["w", 87],
    KeyA: ["a", 65],
    KeyS: ["s", 83],
    KeyD: ["d", 68],
    Escape: ["Escape", 27],
    KeyE: ["e", 69]
  };

  const directions = {
    KeyW: ["z", -1, "minZ", "front-wall"],
    KeyS: ["z", 1, "maxZ", "rear-wall"],
    KeyA: ["x", -1, "minX", "left-wall"],
    KeyD: ["x", 1, "maxX", "right-wall"]
  };

  const pressed = new Set();

  let active = null;

  async function key(code, down) {
    const spec = keys[code];
    assert.ok(spec);

    if (down) pressed.add(code);

    await request("Input.dispatchKeyEvent", {
      type: down ? "rawKeyDown" : "keyUp",
      key: spec[0],
      code,
      windowsVirtualKeyCode: spec[1],
      nativeVirtualKeyCode: spec[1],
      autoRepeat: false
    });

    if (!down) pressed.delete(code);
  }

  async function tap(code) {
    await key(code, true);
    await key(code, false);
  }

  async function read() {
    return evaluate(`(() => {
      const world = document.querySelector(
        'section.cw-world[data-elite-preview="true"]'
      );

      const canvas = world?.querySelector(
        'canvas[data-elite-render-profile]'
      );

      let snapshot = null;

      const receive = event => {
        snapshot = event.detail;
      };

      const name =
        "lotuslearn:classroom-runtime-acceptance-snapshot";

      window.addEventListener(name, receive);

      try {
        window.dispatchEvent(new Event(
          "lotuslearn:classroom-runtime-acceptance-request"
        ));
      } finally {
        window.removeEventListener(name, receive);
      }

      return {
        url: location.href,
        world: !!world,
        profile: canvas?.dataset.eliteRenderProfile ?? null,
        mode: world?.dataset.interactionMode ?? null,
        gameplay: world?.dataset.gameplayActive ?? null,
        pointerLocked: !!document.pointerLockElement,
        status: world?.querySelector('[role="status"]')
          ?.innerText ?? "",
        diagnostics: snapshot
      };
    })()`);
  }

  function input(s) {
    return s?.diagnostics?.runtime?.inputTrace;
  }

  function events(s) {
    const t = input(s);

    assert.ok(t && Array.isArray(t.events));
    assert.ok(t.events.length > 0);
    assert.equal(t.captureErrors, 0);
    assert.equal(t.capacityReached, false);

    return t.events;
  }

  function last(s) {
    return events(s).at(-1).state;
  }

  function position(s) {
    return last(s).camera.position;
  }

  function frame(s) {
    return s?.diagnostics?.runtime?.frameCount ?? 0;
  }

  function distance(a, b) {
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  function locked(s) {
    return s.pointerLocked === true &&
      s.mode === "PLAYING_LOCKED" &&
      s.gameplay === "true" &&
      s.diagnostics?.interaction?.pointerLocked === true;
  }

  function validatePoint(p) {
    assert.ok([p.x, p.y, p.z].every(Number.isFinite));

    assert.ok(Math.abs(p.y - 1.65) <= EPS,
      "CAMERA_HEIGHT_CHANGED");

    assert.ok(
      p.x >= B.minX - EPS &&
      p.x <= B.maxX + EPS &&
      p.z >= B.minZ - EPS &&
      p.z <= B.maxZ + EPS,
      "CAMERA_OUTSIDE_PLAYABLE_BOUNDS"
    );

    for (const box of G.obstacles) {
      const inside =
        p.x > box.minX + EPS &&
        p.x < box.maxX - EPS &&
        p.z > box.minZ + EPS &&
        p.z < box.maxZ - EPS;

      assert.equal(inside, false,
        "SAMPLED_CAMERA_INSIDE_COLLIDER:" + box.id);
    }
  }

  function validateTrace(s) {
    for (const event of events(s)) {
      validatePoint(event.state.camera.position);
    }
  }

  async function wait(label, predicate, budget = 90000) {
    const deadline = Date.now() + budget;

    while (Date.now() < deadline) {
      let state;

      try {
        state = await read();
      } catch (error) {
        if (
          !/context.*destroyed|cannot find context|target navigated/i
            .test(error.message)
        ) throw error;

        await sleep(200);
        continue;
      }

      if (active) {
        active.lastObserved = {
          profile: state.profile,
          mode: state.mode,
          status: state.status,
          pointerLocked: state.pointerLocked,
          frame: frame(state),
          traceCount: input(state)?.eventCount,
          tail: input(state)?.events?.slice(-3)
        };
      }

      if (predicate(state)) return state;

      await sleep(200);
    }

    throw new Error("MOVEMENT_TIMEOUT:" + label);
  }

  async function click(p) {
    assert.ok(p && Number.isFinite(p.x) && Number.isFinite(p.y));

    await request("Input.dispatchMouseEvent", {
      type: "mouseMoved", x: p.x, y: p.y
    });

    await request("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: p.x, y: p.y,
      button: "left", buttons: 1, clickCount: 1
    });

    await request("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: p.x, y: p.y,
      button: "left", buttons: 0, clickCount: 1
    });
  }

  async function screenshot(name) {
    const result = await request("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false
    });

    const bytes = Buffer.from(result.data, "base64");

    assert.equal(bytes.subarray(0, 8).toString("hex"),
      "89504e470d0a1a0a");

    assert.equal(bytes.readUInt32BE(16), 1280);
    assert.equal(bytes.readUInt32BE(20), 720);

    const file = join(evidenceDir, name + ".png");

    await writeFile(file, bytes, { flag: "wx" });

    const digest = createHash("sha256")
      .update(bytes).digest("hex");

    assert.equal(createHash("sha256")
      .update(await readFile(file)).digest("hex"), digest);

    return {
      path: file,
      width: 1280,
      height: 720,
      bytes: bytes.length,
      sha256: digest
    };
  }

  // Independent axis-ray geometry oracle.
  // It predicts contact from expanded colliders, not from
  // resolvePlayerCollision or runtime movement functions.

  function contact(p, code) {
    validatePoint(p);

    const [axis, sign, bound, wall] = directions[code];
    const orth = axis === "x" ? "z" : "x";

    let target = {
      axis,
      sign,
      coordinate: B[bound],
      distance: sign * (B[bound] - p[axis]),
      kind: "wall",
      id: wall
    };

    const axisName = axis.toUpperCase();
    const orthName = orth.toUpperCase();

    for (const box of G.obstacles) {
      if (
        p[orth] <= box["min" + orthName] + EPS ||
        p[orth] >= box["max" + orthName] - EPS
      ) continue;

      const edge = sign > 0
        ? box["min" + axisName]
        : box["max" + axisName];

      const gap = sign * (edge - p[axis]);

      if (gap >= -EPS && gap < target.distance - EPS) {
        target = {
          axis,
          sign,
          coordinate: edge,
          distance: Math.max(0, gap),
          kind: box.kind,
          id: box.id
        };
      }
    }

    assert.ok(target.distance >= -EPS);

    return target;
  }

  async function start(profile, scenario) {
    active = {
      id: profile + "-" + scenario,
      profile,
      scenario,
      contacts: [],
      verdict: "FAIL"
    };

    matrix.profiles.at(-1).scenarios.push(active);

    console.log("MOVEMENT_SCENARIO=" + active.id);

    const url = origin +
      "/?cwElitePreview=1&cwEliteRender=" + profile +
      "&cwDiagnostics=1&cwTrace=1&qa87eScenario=" + scenario;

    const navigation = await request("Page.navigate", { url });

    assert.ok(!navigation.errorText);

    await request("Page.bringToFront");

    const ready = await wait(
      active.id + ":READY",
      s => s.url === url &&
        s.profile === profile &&
        s.status.includes("CLICK ROOM TO WALK") &&
        Array.isArray(input(s)?.events) &&
        input(s).events.length > 0,
      180000
    );

    assert.equal(ready.pointerLocked, false);
    assert.ok(ready.status.includes("No analysis data loaded."));

    validateTrace(ready);

    active.spawn = position(ready);

    assert.deepEqual(active.spawn, {
      x: 1.025, y: 1.65, z: 3.55
    });

    const point = await evaluate(`(() => {
      const canvas = document.querySelector(
        '.cw-world__viewport canvas[data-elite-render-profile]'
      );

      if (!canvas) return null;

      const r = canvas.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;

      return document.elementFromPoint(x, y) === canvas
        ? { x, y } : null;
    })()`);

    await click(point);

    const state = await wait(
      active.id + ":LOCK",
      s => locked(s) &&
        Array.isArray(input(s)?.events) &&
        input(s).events.at(-1)?.state?.pointerLocked === true
    );

    const q = last(state).camera.quaternion;

    assert.ok(Math.abs(q.y) < 0.001);
    assert.ok(Math.abs(q.z) < 0.001);

    return state;
  }

  async function settle(label) {
    const before = await read();
    const target = frame(before) + 20;

    await sleep(350);

    return wait(label + ":SETTLED", s =>
      locked(s) &&
      frame(s) >= target &&
      Array.isArray(input(s)?.events) &&
      input(s).events.at(-1)?.state?.activeKeys?.length === 0
    );
  }

  async function moveToContact(code, expectedKind, expectedId = null) {
    const begin = await settle(code + ":START");

    const p0 = position(begin);

    const target = contact(p0, code);

    const item = {
      code,
      start: p0,
      predicted: target,
      verdict: "FAIL"
    };

    active.contacts.push(item);

    assert.equal(target.kind, expectedKind,
      "UNEXPECTED_COLLIDER_KIND");

    if (expectedId !== null) {
      assert.equal(target.id, expectedId);
    }

    assert.ok(target.distance > 0.02,
      "CONTACT_ALREADY_REACHED");

    const orth = target.axis === "x" ? "z" : "x";
    const startCount = events(begin).length;

    await key(code, true);

    let atContact;
    let held;

    try {
      atContact = await wait(
        active.id + ":" + target.id + ":CONTACT",
        s => locked(s) &&
          Array.isArray(input(s)?.events) &&
          last(s).activeKeys.includes(code) &&
          Math.abs(
            position(s)[target.axis] - target.coordinate
          ) <= EPS
      );

      validateTrace(atContact);

      const holdUntil = frame(atContact) + 20;

      held = await wait(
        active.id + ":" + target.id + ":HOLD",
        s => locked(s) &&
          frame(s) >= holdUntil &&
          last(s).activeKeys.includes(code)
      );

      validateTrace(held);

      assert.ok(distance(position(held), position(atContact)) <= EPS,
        "MOVEMENT_THROUGH_CONTACT");

      assert.ok(Math.abs(position(held)[orth] - p0[orth]) <= EPS,
        "UNEXPECTED_ORTHOGONAL_DRIFT");

      item.contactPosition = position(atContact);
      item.heldPosition = position(held);
      item.holdFrames = frame(held) - frame(atContact);

    } finally {
      await key(code, false);
    }

    const end = await settle(target.id + ":RELEASE");

    validateTrace(end);

    assert.ok(distance(position(end), item.heldPosition) <= EPS);

    const sequence = events(end).slice(startCount);

    assert.equal(sequence.filter(
      event => event.kind === "key-down" && event.code === code
    ).length, 1);

    assert.equal(sequence.filter(
      event => event.kind === "key-up" && event.code === code
    ).length, 1);

    assert.ok(
      target.sign * (position(end)[target.axis] - p0[target.axis]) > 0.02
    );

    item.end = position(end);
    item.sampledPositionsValidated = events(end).length;
    item.verdict = "PASS";

    console.log(
      "CONTACT_PASS=" + active.id + ":" +
      code + ":" + target.id
    );

    return end;
  }

  // Find a sufficiently wide target band for a specific
  // furniture type using the committed geometry.

  function targetBand(fixedAxis, fixedCoordinate, code, kind) {
    const axis = fixedAxis === "x" ? "z" : "x";
    const suffix = axis.toUpperCase();

    const runs = [];
    let run = null;

    for (
      let value = B["min" + suffix] + 0.02;
      value < B["max" + suffix] - 0.02;
      value += 0.02
    ) {
      const p = { x: 0, y: 1.65, z: 0 };

      p[fixedAxis] = fixedCoordinate;
      p[axis] = value;

      const predicted = contact(p, code);

      const valid =
        predicted.kind === kind &&
        predicted.distance > 0.02 + EPS;

      if (valid) {
        if (run === null) run = { lo: value, hi: value };
        else run.hi = value;
      } else if (run !== null) {
        runs.push(run);
        run = null;
      }
    }

    if (run !== null) runs.push(run);

    runs.sort((a, b) => (b.hi - b.lo) - (a.hi - a.lo));

    assert.ok(runs.length > 0, "NO_FURNITURE_TARGET_BAND:" + kind);

    const best = runs[0];

    assert.ok(best.hi - best.lo >= 0.12,
      "FURNITURE_TARGET_BAND_TOO_NARROW");

    return {
      axis,
      lo: best.lo + 0.03,
      hi: best.hi - 0.03
    };
  }

  // Bounded native key pulses along a clear wall-side aisle.
  // Never teleports the camera or writes application state.

  async function align(band) {
    const target = (band.lo + band.hi) / 2;

    const attempts = [];

    active.alignment = {
      band,
      target,
      attempts
    };

    let state = await settle("ALIGN_START");

    for (let i = 0; i < 60; i++) {
      const current = position(state)[band.axis];

      if (current >= band.lo && current <= band.hi) {
        active.alignment.verdict = "PASS";
        return state;
      }

      const error = target - current;

      const code = band.axis === "x"
        ? (error > 0 ? "KeyD" : "KeyA")
        : (error > 0 ? "KeyS" : "KeyW");

      const predicted = contact(position(state), code);

      assert.equal(predicted.kind, "wall",
        "ALIGNMENT_AISLE_NOT_CLEAR");

      const duration = Math.max(80, Math.min(
        220, Math.round(Math.sqrt(Math.abs(error) / 10) * 900)
      ));

      await key(code, true);

      try {
        await sleep(duration);
      } finally {
        await key(code, false);
      }

      state = await settle("ALIGN_" + i);

      validateTrace(state);

      attempts.push({
        code,
        durationMs: duration,
        before: current,
        after: position(state)[band.axis]
      });
    }

    throw new Error("NATIVE_ALIGNMENT_BUDGET_EXHAUSTED");
  }

  async function diagonal() {
    const begin = await settle("DIAGONAL_START");
    const startCount = events(begin).length;

    await key("KeyA", true);

    let observed;

    try {
      await key("KeyS", true);

      observed = await wait(
        active.id + ":SIMULTANEOUS_DIAGONAL",
        s => {
          if (!locked(s) || !Array.isArray(input(s)?.events)) {
            return false;
          }

          const seq = events(s).slice(startCount);

          const down = seq.find(
            event => event.kind === "key-down" &&
              event.code === "KeyS"
          );

          if (!down) return false;

          const state = last(s);

          if (
            !state.activeKeys.includes("KeyA") ||
            !state.activeKeys.includes("KeyS")
          ) return false;

          const p0 = down.state.camera.position;
          const p1 = state.camera.position;

          return p1.x < p0.x - 0.025 &&
            p1.z > p0.z + 0.025;
        }
      );

      validateTrace(observed);

      const secondDown = events(observed).slice(startCount).find(
        event => event.kind === "key-down" &&
          event.code === "KeyS"
      );

      active.diagonal = {
        keys: ["KeyA", "KeyS"],
        start: secondDown.state.camera.position,
        end: position(observed),
        simultaneousInput: true,
        verdict: "PASS"
      };

    } finally {
      if (pressed.has("KeyS")) await key("KeyS", false);
      if (pressed.has("KeyA")) await key("KeyA", false);
    }

    const end = await settle("DIAGONAL_RELEASE");

    validateTrace(end);

    const seq = events(end).slice(startCount);

    for (const code of ["KeyA", "KeyS"]) {
      for (const kind of ["key-down", "key-up"]) {
        assert.equal(seq.filter(
          event => event.kind === kind && event.code === code
        ).length, 1);
      }
    }

    assert.deepEqual(last(end).activeKeys, []);

    return end;
  }

  async function finish() {
    const state = await read();
    validateTrace(state);

    active.traceSummary = {
      samples: events(state).length,
      captureErrors: input(state).captureErrors,
      capacityReached: input(state).capacityReached
    };

    await verifySafety();

    await tap("Escape");

    await wait(active.id + ":UNLOCK", s =>
      s.pointerLocked === false &&
      s.mode === "PLAYING_UNLOCKED" &&
      s.diagnostics?.interaction?.pointerLocked === false
    );

    const point = await evaluate(`(() => {
      const buttons = [...document.querySelectorAll(
        'aside[aria-label="Main Navigation"] nav[aria-label="Durable areas"] button'
      )].filter(button =>
        [...button.querySelectorAll("span")].some(
          span => span.textContent.trim() === "Overview"
        )
      );

      if (buttons.length !== 1) return null;

      const r = buttons[0].getBoundingClientRect();

      return {
        x: r.left + r.width / 2,
        y: r.top + r.height / 2
      };
    })()`);

    await click(point);

    await wait(active.id + ":UNMOUNT", s =>
      !s.world && !s.pointerLocked && s.diagnostics === null
    );

    await verifySafety();

    active.unmount = "PASS";
    active.verdict = "PASS";

    delete active.lastObserved;

    console.log("MOVEMENT_SCENARIO_PASS=" + active.id);
  }

async function runAimScenarios() {
  const C = aimContract;

  const outcomeKinds = new Set([
    "door-interaction",
    "headphone-interaction",
    "interaction-miss",
    "student-inspect"
  ]);

  function statusOf(s) {
    const door = s.status.match(
      /Door: (closed|opening|open|closing)\./
    )?.[1];

    assert.ok(door, "DOOR_STATUS_UNAVAILABLE");

    const headphones =
      s.status.includes("Headphones: CARRIED")
        ? "carried"
        : s.status.includes("Headphones: ON DESK")
          ? "on-desk"
          : "unavailable";

    return { door, headphones };
  }

  function view(s) {
    const q = last(s).camera.quaternion;

    const n = Math.hypot(q.x, q.y, q.z, q.w);

    assert.ok(n > 0);

    const x = q.x / n;
    const y = q.y / n;
    const z = q.z / n;
    const w = q.w / n;

    const forward = {
      x: -2 * (x*z + w*y),
      y: 2 * (w*x - y*z),
      z: -(1 - 2 * (x*x + y*y))
    };

    return {
      forward,
      yaw: Math.atan2(-forward.x, -forward.z),
      pitch: Math.atan2(
        forward.y,
        Math.hypot(forward.x, forward.z)
      )
    };
  }

  function wrap(angle) {
    return Math.atan2(
      Math.sin(angle), Math.cos(angle)
    );
  }

  function aimError(s, target) {
    const p = position(s);

    const dx = target.x - p.x;
    const dy = target.y - p.y;
    const dz = target.z - p.z;

    const desiredYaw = Math.atan2(-dx, -dz);
    const desiredPitch = Math.atan2(dy, Math.hypot(dx, dz));

    const v = view(s);

    return {
      yaw: wrap(desiredYaw - v.yaw),
      pitch: desiredPitch - v.pitch,
      desiredPitch,
      distance: Math.hypot(dx, dy, dz)
    };
  }

  async function canvasPoint() {
    return evaluate(`(() => {
      const canvas = document.querySelector(
        '.cw-world__viewport canvas[data-elite-render-profile]'
      );

      if (!canvas) return null;

      const r = canvas.getBoundingClientRect();

      const x = Math.round(r.left + r.width / 2);
      const y = Math.round(r.top + r.height / 2);

      if (document.elementFromPoint(x, y) !== canvas) {
        return null;
      }

      return {
        x, y,
        maxDx: Math.floor(Math.min(
          x - r.left,
          r.right - x,
          x,
          innerWidth - x
        ) - 12),
        maxDy: Math.floor(Math.min(
          y - r.top,
          r.bottom - y,
          y,
          innerHeight - y
        ) - 12)
      };
    })()`);
  }

  async function unlock() {
    await tap("Escape");

    return wait("AIM_NATIVE_UNLOCK", s =>
      !s.pointerLocked &&
      s.mode === "PLAYING_UNLOCKED" &&
      Array.isArray(input(s)?.events) &&
      last(s).pointerLocked === false
    );
  }

  async function relock() {
    const initial = await read();

    if (initial.pointerLocked) await unlock();

    // Respect Chromium's user-exit cooldown.
    // Wait on the host, not inside application code.

    const observedUnlocked = await read();

    assert.equal(
      observedUnlocked.pointerLocked, false
    );

    assert.equal(
      observedUnlocked.mode, "PLAYING_UNLOCKED"
    );

    assert.equal(
      last(observedUnlocked).pointerLocked, false
    );

    const cooldownStart = performance.now();
    const notBefore = cooldownStart + 3000;

    const relockRecord = {
      requestedCooldownMs: 3000,
      observedUnlocked: true,
      verdict: "PENDING"
    };

    (active.relockEvidence ??= []).push(relockRecord);

    while (performance.now() < notBefore) {
      await sleep(Math.max(
        1, Math.ceil(notBefore - performance.now())
      ));
    }

    const afterCooldown = await read();

    assert.equal(afterCooldown.pointerLocked, false);

    assert.equal(
      afterCooldown.mode, "PLAYING_UNLOCKED"
    );

    relockRecord.elapsedCooldownMs =
      performance.now() - cooldownStart;

    assert.ok(
      relockRecord.elapsedCooldownMs >= 3000,
      "RELOCK_COOLDOWN_TOO_SHORT"
    );

    relockRecord.unlockedBeforeClick = true;

    console.log(
      "RELOCK_COOLDOWN_MS=" +
      Math.floor(relockRecord.elapsedCooldownMs)
    );


    const p = await canvasPoint();

    assert.ok(p, "AIM_CANVAS_TARGET_MISSING");
    assert.ok(p.maxDx >= 100 && p.maxDy >= 60);

    await click(p);

    await wait("AIM_NATIVE_RELOCK", s =>
      locked(s) &&
      Array.isArray(input(s)?.events) &&
      last(s).pointerLocked === true
    );

    relockRecord.nativeRelockObserved = true;
    relockRecord.verdict = "PASS";

    console.log("NATIVE_RELOCK=PASS");

    return p;
  }

  // Bounded feedback-controlled mouse aim.
  // Pointer recentering always uses real Escape/click input.
  // No camera property is written by this test.

  async function aim(label, target) {
    const attempts = [];

    let state = await read();

    assert.ok(locked(state));

    const originalPosition = position(state);

    for (let i = 0; i < 24; i++) {
      const error = aimError(state, target);

      const magnitude = Math.hypot(error.yaw, error.pitch);

      assert.ok(
        error.desiredPitch >= C.minPitch &&
        error.desiredPitch <= C.maxPitch,
        "AIM_TARGET_OUTSIDE_PITCH_LIMIT"
      );

      if (magnitude <= 0.004) {
        validateTrace(state);

        assert.ok(
          distance(position(state), originalPosition) <= EPS
        );

        const result = {
          label,
          target,
          position: position(state),
          forward: view(state).forward,
          distance: error.distance,
          angularError: magnitude,
          attempts,
          verdict: "PASS"
        };

        active.aims.push(result);

        return state;
      }

      const point = await relock();

      state = await read();

      const before = view(state);
      const currentError = aimError(state, target);

      const limitX = Math.min(240, point.maxDx);
      const limitY = Math.min(120, point.maxDy);

      const clamp = (v, limit) =>
        Math.max(-limit, Math.min(limit, v));

      const dx = clamp(
        Math.round(-currentError.yaw / C.radiansPerMousePixel),
        limitX
      );

      const dy = clamp(
        Math.round(-currentError.pitch / C.radiansPerMousePixel),
        limitY
      );

      assert.ok(dx !== 0 || dy !== 0);

      await request("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: point.x + dx,
        y: point.y + dy,
        buttons: 0
      });

      state = await wait(label + ":MOUSE_PROGRESS", s => {
        if (!locked(s) || !Array.isArray(input(s)?.events)) {
          return false;
        }

        const after = view(s);

        return Math.hypot(
          wrap(after.yaw - before.yaw),
          after.pitch - before.pitch
        ) > 0.0003;

      }, 20000);

      const next = aimError(state, target);

      const nextMagnitude = Math.hypot(
        next.yaw, next.pitch
      );

      attempts.push({
        dx, dy,
        before: Math.hypot(
          currentError.yaw, currentError.pitch
        ),
        after: nextMagnitude
      });

      active.lastAimAttempt = attempts.at(-1);

      assert.ok(
        nextMagnitude < magnitude,
        "NATIVE_MOUSE_AIM_DID_NOT_CONVERGE"
      );
    }

    throw new Error("NATIVE_AIM_BUDGET_EXHAUSTED:" + label);
  }

  // Verify the actual observed camera ray intersects
  // the door's source-derived persistent interaction plane.

  function verifyDoorRay(state, expectedRange) {
    const p = position(state);
    const d = view(state).forward;

    assert.ok(d.x > 0.00001);

    const t = (C.door.x - p.x) / d.x;

    const hit = {
      x: C.door.x,
      y: p.y + t * d.y,
      z: p.z + t * d.z
    };

    assert.ok(t > 0);

    assert.ok(
      hit.y > C.door.minY + 0.03 &&
      hit.y < C.door.maxY - 0.03 &&
      hit.z > C.door.minZ + 0.03 &&
      hit.z < C.door.maxZ - 0.03,
      "CENTER_RAY_OUTSIDE_DOOR_TARGET"
    );

    if (expectedRange === "far") {
      assert.ok(t > C.interactionDistance + 0.05);
    } else {
      assert.ok(t < C.interactionDistance - 0.05);
    }

    active.doorRay = {
      hit,
      distance: t,
      expectedRange,
      verdict: "PASS"
    };
  }

  // Real native E press, including an autorepeat event.
  // Require exactly one recorded interaction outcome.
  // For unlocked input, require zero outcomes.

  async function pressE(label, kind, expected, isLocked = true) {
    const initial = await read();

    assert.equal(initial.pointerLocked, isLocked);

    if (isLocked) assert.ok(locked(initial));

    const count = events(initial).length;
    const initialFrame = frame(initial);

    await key("KeyE", true);

    try {
      await request("Input.dispatchKeyEvent", {
        type: "rawKeyDown",
        key: "e",
        code: "KeyE",
        windowsVirtualKeyCode: 69,
        nativeVirtualKeyCode: 69,
        autoRepeat: true
      });
    } finally {
      await key("KeyE", false);
    }

    const final = await wait(label, s => {
      if (
        s.pointerLocked !== isLocked ||
        !Array.isArray(input(s)?.events) ||
        frame(s) < initialFrame + 6
      ) return false;

      const outcomes = events(s).slice(count)
        .filter(event => outcomeKinds.has(event.kind));

      if (kind !== null && outcomes.length === 0) {
        return false;
      }

      if (kind !== null &&
          outcomes.some(event => event.kind !== kind)) {
        throw new Error(
          "UNEXPECTED_INTERACTION_OUTCOME:" +
          outcomes.map(event => event.kind).join(",")
        );
      }

      return statusOf(s).door === expected.door &&
        statusOf(s).headphones === expected.headphones;
    });

    const outcomes = events(final).slice(count)
      .filter(event => outcomeKinds.has(event.kind));

    assert.deepEqual(
      outcomes.map(event => event.kind),
      kind === null ? [] : [kind],
      "INTERACTION_EVENT_COUNT:" + label
    );

    assert.deepEqual(statusOf(final), expected);

    assert.equal(last(final).inspecting, false);
    assert.deepEqual(last(final).activeKeys, []);

    validateTrace(final);

    const result = {
      id: label,
      before: statusOf(initial),
      after: statusOf(final),
      outcomes: outcomes.map(event => event.kind),
      pointerLocked: isLocked,
      nativeAutorepeatTested: true,
      verdict: "PASS"
    };

    active.checks.push(result);

    return final;
  }

  async function begin(profile, scenario) {
    await start(profile, scenario);

    active.aims = [];
    active.checks = [];
    active.screenshots = [];

    assert.deepEqual(
      statusOf(await read()),
      {
        door: "closed",
        headphones: profile === "retro"
          ? "on-desk"
          : "unavailable"
      }
    );
  }

  async function capture(name) {
    active.screenshots.push(
      await screenshot(active.id + "-" + name)
    );
  }

  for (const profile of ["retro", "hd"]) {
    const profileResult = {
      profile,
      scenarios: [],
      verdict: "FAIL"
    };

    matrix.profiles.push(profileResult);

    const headphoneState =
      profile === "retro" ? "on-desk" : "unavailable";

    const closed = {
      door: "closed",
      headphones: headphoneState
    };

    // Scenario 1: input guards and range rejection.

    await begin(profile, "door-guards");

    await unlock();

    await pressE(
      "unlocked-e-guard", null, closed, false
    );

    await relock();

    await pressE(
      "off-target-e-miss", "interaction-miss", closed
    );

    const far = await aim("far-door", C.door);

    verifyDoorRay(far, "far");

    await pressE(
      "out-of-range-door-miss",
      "interaction-miss",
      closed
    );

    await capture("range-guard");

    assert.equal(active.checks.length, 3);

    await finish();

    // Scenario 2: approach using already accepted WASD.

    await begin(profile, "door-open-close");

    await moveToContact("KeyS", "wall", "rear-wall");
    await moveToContact("KeyD", "wall", "right-wall");

    const near = await aim("near-door", C.door);

    verifyDoorRay(near, "near");

    await pressE(
      "door-open",
      "door-interaction",
      {
        door: "open",
        headphones: headphoneState
      }
    );

    await capture("open");

    await pressE(
      "door-close",
      "door-interaction",
      closed
    );

    await capture("closed");

    assert.equal(active.checks.length, 2);

    await finish();

    // Scenario 3: teacher desk and headphone contract.

    await begin(profile, "headphones");

    await moveToContact("KeyS", "wall", "rear-wall");
    await moveToContact("KeyA", "wall", "left-wall");
    await moveToContact("KeyW", "wall", "front-wall");

    await moveToContact(
      "KeyD", "teacher-desk", "teacher-desk"
    );

    const target = await aim(
      "headphone-band", C.headphoneTarget
    );

    assert.ok(
      aimError(target, C.headphoneTarget).distance <
        C.interactionDistance - 0.05
    );

    if (profile === "retro") {
      await pressE(
        "headphone-pickup",
        "headphone-interaction",
        {
          door: "closed",
          headphones: "carried"
        }
      );

      await capture("carried");

      await aim("return-to-desk", C.deskReturnTarget);

      await pressE(
        "headphone-return",
        "headphone-interaction",
        closed
      );

      await capture("returned");

      assert.equal(active.checks.length, 2);

    } else {
      assert.equal(C.hdHeadphones, "unavailable");

      await pressE(
        "hd-headphone-unavailable",
        "interaction-miss",
        closed
      );

      await capture("unavailable");

      assert.equal(active.checks.length, 1);
    }

    await finish();

    assert.equal(profileResult.scenarios.length, 3);

    assert.ok(profileResult.scenarios.every(
      item => item.verdict === "PASS"
    ));

    profileResult.verdict = "PASS";
  }

  const scenarios = matrix.profiles.flatMap(
    profile => profile.scenarios
  );

  assert.equal(scenarios.length, 6);

  assert.equal(scenarios.reduce(
    (sum, scenario) => sum + scenario.checks.length, 0
  ), 13);

  assert.ok(scenarios.every(
    item => item.verdict === "PASS"
  ));
}

  try {
    await runAimScenarios();

    matrix.verdict = "PASS";

    report.gates.aimInteractionMatrix = "PASS";

    console.log("NATIVE_AIM_SCENARIOS=6/6_PASS");
    console.log("NATIVE_E_OUTCOMES=13/13_PASS");

  } catch (error) {
    matrix.failure = redact(error.message);

    if (active) active.failure = matrix.failure;

    throw error;

  } finally {
    for (const code of [...pressed]) {
      try {
        await key(code, false);
      } catch (error) {
        recordError(error);
      }
    }
  }
}

  return await runMovementAcceptance(args);
}


// STEP 87E-D verified native browser acceptance.
async function runQa87ERoster(args) {
const movementGeometry = {"room":{"width":7.2,"depth":8.8,"wallThickness":0.16},"radius":0.35,"centerBounds":{"minX":-3.15,"maxX":3.15,"minZ":-3.9500000000000006,"maxZ":3.9500000000000006},"obstacles":[{"id":"desk:elite-desk-1-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":-2.98,"maxZ":-1.52},{"id":"desk:elite-desk-1-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":-2.98,"maxZ":-1.52},{"id":"desk:elite-desk-1-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":-2.98,"maxZ":-1.52},{"id":"desk:elite-desk-2-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":-1.8599999999999999,"maxZ":-0.3999999999999999},{"id":"desk:elite-desk-2-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":-1.8599999999999999,"maxZ":-0.3999999999999999},{"id":"desk:elite-desk-2-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":-1.8599999999999999,"maxZ":-0.3999999999999999},{"id":"desk:elite-desk-3-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":-0.7399999999999998,"maxZ":0.7200000000000002},{"id":"desk:elite-desk-3-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":-0.7399999999999998,"maxZ":0.7200000000000002},{"id":"desk:elite-desk-3-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":-0.7399999999999998,"maxZ":0.7200000000000002},{"id":"desk:elite-desk-4-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":0.38000000000000034,"maxZ":1.8400000000000003},{"id":"desk:elite-desk-4-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":0.38000000000000034,"maxZ":1.8400000000000003},{"id":"desk:elite-desk-4-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":0.38000000000000034,"maxZ":1.8400000000000003},{"id":"desk:elite-desk-5-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":1.5000000000000004,"maxZ":2.9600000000000004},{"id":"desk:elite-desk-5-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":1.5000000000000004,"maxZ":2.9600000000000004},{"id":"desk:elite-desk-5-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":1.5000000000000004,"maxZ":2.9600000000000004},{"id":"chair:elite:0","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:1","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:2","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:3","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:4","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:5","kind":"chair","minX":1.815,"maxX":2.945,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:6","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:7","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:8","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:9","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:10","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:11","kind":"chair","minX":1.815,"maxX":2.945,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:12","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:13","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:14","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:15","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:16","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:17","kind":"chair","minX":1.815,"maxX":2.945,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:18","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:19","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:20","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:21","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:22","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:23","kind":"chair","minX":1.815,"maxX":2.945,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:24","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:25","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:26","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:27","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:28","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:29","kind":"chair","minX":1.815,"maxX":2.945,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"teacher-desk","kind":"teacher-desk","minX":1.1999999999999997,"maxX":3.1,"minZ":-4.165,"maxZ":-2.915}],"authority":[{"file":"src/components/classroomWorld/eliteClassroomGeometry.js","sha256":"ae13734bb1b424b5ffef890629ddb45000dc0366391ab5676e9c5e50b519d186"},{"file":"src/components/classroomWorld/eliteClassroomSeating.js","sha256":"2d2847f89723d1e3539479f022c9ec9d42fccadcb110ddd7546bd83f542c7b75"},{"file":"src/components/classroomWorld/eliteClassroomDeskObstacles.js","sha256":"e44a925aac07ccacbf5e29e04d49ef4b1e163a11df79004a1d78424eac499a1f"},{"file":"src/components/classroomWorld/playerCollision.js","sha256":"d184953b72b5aa9b06f903be4ef9dc9f393e7c755f1fdf8ab61fd196d849cfd2"}]};

const aimContract = {"interactionDistance":2.5,"pointerSpeed":0.7,"radiansPerMousePixel":0.0014,"minPitch":-0.6981317007977318,"maxPitch":0.5235987755982988,"hdHeadphones":"unavailable","door":{"x":3.5425,"y":1.65,"z":2.7,"minY":0,"maxY":2.16,"minZ":2.185,"maxZ":3.2150000000000003},"headphoneTarget":{"x":2.45,"y":0.9575,"z":-3.5},"deskReturnTarget":{"x":2.15,"y":0.7875,"z":-3.54},"authority":[{"file":"src/components/classroomWorld/EliteClassroomPreviewWorld.jsx","sha256":"bf3bdcff2827266272fcd6695a7f2da2c3ca21e67a8e25f2ff0da7e91eddffd3"},{"file":"src/components/classroomWorld/eliteClassroomDoorInteraction.js","sha256":"5e63ef513bb9547312b1470522ebd1a34e8d87e0388512e36d8f49a3c1748e32"},{"file":"src/components/classroomWorld/eliteClassroomHeadphoneInteraction.js","sha256":"cebf51973ceacfbe0c26ddc8222d822a98aefa58acb12f64c0a6ebd222933890"},{"file":"src/components/classroomWorld/eliteClassroomFurnitureV1.js","sha256":"e8af85ef0352c32e38218ae69d1d7b9033885cce4956101551d8fd8a4199bc38"},{"file":"src/components/classroomWorld/eliteClassroomRuntimePreview.js","sha256":"941e8fbd748a1ff4900713773720a72e9a3cdd83d38a8f58cf826e7689400610"},{"file":"src/components/classroomWorld/eliteClassroomInteriorFidelity.js","sha256":"303a43462dda657f5943d3a92dc6d8e5077e38a73de2a88b8fb8de6c845a6c5a"},{"file":"src/components/classroomWorld/classroomWorldContract.js","sha256":"fab6600cb093caf3960706c6b35ae2df581e09fb6234cbb170fad0a69d884575"}]};

const rosterModules = {
  bridge: new URL("../../../src/components/classroomWorld/studentIntelligenceBridge.js", import.meta.url).href,
  roster: new URL("../../../src/components/classroomWorld/studentRoster.js", import.meta.url).href,
  contract: new URL("../../../src/components/classroomWorld/studentIntelligenceContract.js", import.meta.url).href,
  presentation: new URL("../../../src/components/classroomWorld/classroomStudentHudPresentation.js", import.meta.url).href,
};

const rosterSeatContract = {"rows":5,"seatsPerRow":6,"totalSeats":30,"totalDesks":15,"bounds":{"minX":-3.15,"maxX":3.15,"minZ":-3.9500000000000006,"maxZ":3.9500000000000006},"seats":[{"seatIndex":0,"row":1,"column":1,"deskSeat":{"x":-2.38,"y":0,"z":-2.25},"studentAnchor":{"x":-2.38,"y":0,"z":-1.74}},{"seatIndex":1,"row":1,"column":2,"deskSeat":{"x":-1.7199999999999998,"y":0,"z":-2.25},"studentAnchor":{"x":-1.7199999999999998,"y":0,"z":-1.74}},{"seatIndex":2,"row":1,"column":3,"deskSeat":{"x":-0.33,"y":0,"z":-2.25},"studentAnchor":{"x":-0.33,"y":0,"z":-1.74}},{"seatIndex":3,"row":1,"column":4,"deskSeat":{"x":0.33,"y":0,"z":-2.25},"studentAnchor":{"x":0.33,"y":0,"z":-1.74}},{"seatIndex":4,"row":1,"column":5,"deskSeat":{"x":1.7199999999999998,"y":0,"z":-2.25},"studentAnchor":{"x":1.7199999999999998,"y":0,"z":-1.74}},{"seatIndex":5,"row":1,"column":6,"deskSeat":{"x":2.38,"y":0,"z":-2.25},"studentAnchor":{"x":2.38,"y":0,"z":-1.74}},{"seatIndex":6,"row":2,"column":1,"deskSeat":{"x":-2.38,"y":0,"z":-1.13},"studentAnchor":{"x":-2.38,"y":0,"z":-0.6199999999999999}},{"seatIndex":7,"row":2,"column":2,"deskSeat":{"x":-1.7199999999999998,"y":0,"z":-1.13},"studentAnchor":{"x":-1.7199999999999998,"y":0,"z":-0.6199999999999999}},{"seatIndex":8,"row":2,"column":3,"deskSeat":{"x":-0.33,"y":0,"z":-1.13},"studentAnchor":{"x":-0.33,"y":0,"z":-0.6199999999999999}},{"seatIndex":9,"row":2,"column":4,"deskSeat":{"x":0.33,"y":0,"z":-1.13},"studentAnchor":{"x":0.33,"y":0,"z":-0.6199999999999999}},{"seatIndex":10,"row":2,"column":5,"deskSeat":{"x":1.7199999999999998,"y":0,"z":-1.13},"studentAnchor":{"x":1.7199999999999998,"y":0,"z":-0.6199999999999999}},{"seatIndex":11,"row":2,"column":6,"deskSeat":{"x":2.38,"y":0,"z":-1.13},"studentAnchor":{"x":2.38,"y":0,"z":-0.6199999999999999}},{"seatIndex":12,"row":3,"column":1,"deskSeat":{"x":-2.38,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":-2.38,"y":0,"z":0.5000000000000002}},{"seatIndex":13,"row":3,"column":2,"deskSeat":{"x":-1.7199999999999998,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":-1.7199999999999998,"y":0,"z":0.5000000000000002}},{"seatIndex":14,"row":3,"column":3,"deskSeat":{"x":-0.33,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":-0.33,"y":0,"z":0.5000000000000002}},{"seatIndex":15,"row":3,"column":4,"deskSeat":{"x":0.33,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":0.33,"y":0,"z":0.5000000000000002}},{"seatIndex":16,"row":3,"column":5,"deskSeat":{"x":1.7199999999999998,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":1.7199999999999998,"y":0,"z":0.5000000000000002}},{"seatIndex":17,"row":3,"column":6,"deskSeat":{"x":2.38,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":2.38,"y":0,"z":0.5000000000000002}},{"seatIndex":18,"row":4,"column":1,"deskSeat":{"x":-2.38,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":-2.38,"y":0,"z":1.6200000000000003}},{"seatIndex":19,"row":4,"column":2,"deskSeat":{"x":-1.7199999999999998,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":-1.7199999999999998,"y":0,"z":1.6200000000000003}},{"seatIndex":20,"row":4,"column":3,"deskSeat":{"x":-0.33,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":-0.33,"y":0,"z":1.6200000000000003}},{"seatIndex":21,"row":4,"column":4,"deskSeat":{"x":0.33,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":0.33,"y":0,"z":1.6200000000000003}},{"seatIndex":22,"row":4,"column":5,"deskSeat":{"x":1.7199999999999998,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":1.7199999999999998,"y":0,"z":1.6200000000000003}},{"seatIndex":23,"row":4,"column":6,"deskSeat":{"x":2.38,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":2.38,"y":0,"z":1.6200000000000003}},{"seatIndex":24,"row":5,"column":1,"deskSeat":{"x":-2.38,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":-2.38,"y":0,"z":2.74}},{"seatIndex":25,"row":5,"column":2,"deskSeat":{"x":-1.7199999999999998,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":-1.7199999999999998,"y":0,"z":2.74}},{"seatIndex":26,"row":5,"column":3,"deskSeat":{"x":-0.33,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":-0.33,"y":0,"z":2.74}},{"seatIndex":27,"row":5,"column":4,"deskSeat":{"x":0.33,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":0.33,"y":0,"z":2.74}},{"seatIndex":28,"row":5,"column":5,"deskSeat":{"x":1.7199999999999998,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":1.7199999999999998,"y":0,"z":2.74}},{"seatIndex":29,"row":5,"column":6,"deskSeat":{"x":2.38,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":2.38,"y":0,"z":2.74}}],"desks":[{"id":"elite-desk-1-1","seatIndices":[0,1],"minX":-2.65,"maxX":-1.4499999999999997,"minZ":-2.63,"maxZ":-1.87},{"id":"elite-desk-1-2","seatIndices":[2,3],"minX":-0.6,"maxX":0.6,"minZ":-2.63,"maxZ":-1.87},{"id":"elite-desk-1-3","seatIndices":[4,5],"minX":1.4499999999999997,"maxX":2.65,"minZ":-2.63,"maxZ":-1.87},{"id":"elite-desk-2-1","seatIndices":[6,7],"minX":-2.65,"maxX":-1.4499999999999997,"minZ":-1.5099999999999998,"maxZ":-0.7499999999999999},{"id":"elite-desk-2-2","seatIndices":[8,9],"minX":-0.6,"maxX":0.6,"minZ":-1.5099999999999998,"maxZ":-0.7499999999999999},{"id":"elite-desk-2-3","seatIndices":[10,11],"minX":1.4499999999999997,"maxX":2.65,"minZ":-1.5099999999999998,"maxZ":-0.7499999999999999},{"id":"elite-desk-3-1","seatIndices":[12,13],"minX":-2.65,"maxX":-1.4499999999999997,"minZ":-0.3899999999999998,"maxZ":0.3700000000000002},{"id":"elite-desk-3-2","seatIndices":[14,15],"minX":-0.6,"maxX":0.6,"minZ":-0.3899999999999998,"maxZ":0.3700000000000002},{"id":"elite-desk-3-3","seatIndices":[16,17],"minX":1.4499999999999997,"maxX":2.65,"minZ":-0.3899999999999998,"maxZ":0.3700000000000002},{"id":"elite-desk-4-1","seatIndices":[18,19],"minX":-2.65,"maxX":-1.4499999999999997,"minZ":0.7300000000000003,"maxZ":1.4900000000000002},{"id":"elite-desk-4-2","seatIndices":[20,21],"minX":-0.6,"maxX":0.6,"minZ":0.7300000000000003,"maxZ":1.4900000000000002},{"id":"elite-desk-4-3","seatIndices":[22,23],"minX":1.4499999999999997,"maxX":2.65,"minZ":0.7300000000000003,"maxZ":1.4900000000000002},{"id":"elite-desk-5-1","seatIndices":[24,25],"minX":-2.65,"maxX":-1.4499999999999997,"minZ":1.8500000000000005,"maxZ":2.6100000000000003},{"id":"elite-desk-5-2","seatIndices":[26,27],"minX":-0.6,"maxX":0.6,"minZ":1.8500000000000005,"maxZ":2.6100000000000003},{"id":"elite-desk-5-3","seatIndices":[28,29],"minX":1.4499999999999997,"maxX":2.65,"minZ":1.8500000000000005,"maxZ":2.6100000000000003}]};

function installRosterSceneProbe() {
  "use strict";

  const key = "__llqa87eDSceneProbe";

  if (Object.prototype.hasOwnProperty.call(window, key)) {
    throw new Error("ROSTER_PROBE_ALREADY_INSTALLED");
  }

  const descriptor =
    Object.getOwnPropertyDescriptor(Array.prototype, "push");

  const original = descriptor.value;

  let boardRef = null;
  let ambiguous = false;
  let observationErrors = 0;
  let restored = false;
  let disposed = false;

  function observedPush(...args) {
    const result = Reflect.apply(original, this, args);

    try {
      if (args.length === 1) {
        const object = args[0];

        if (
          object &&
          typeof object === "object" &&
          Object.getOwnPropertyDescriptor(object, "name")
            ?.value === "elite-blackboard" &&
          object.isMesh === true
        ) {
          const previous = boardRef?.deref();

          if (previous && previous !== object) {
            ambiguous = true;
          }

          boardRef = new WeakRef(object);
        }
      }
    } catch {
      observationErrors++;
    }

    return result;
  }

  const observedDescriptor = {
    ...descriptor,
    value: observedPush
  };

  function matchesDescriptor(actual, expected) {
    return Boolean(
      actual &&
      Object.prototype.hasOwnProperty.call(actual, "value") &&
      actual.value === expected.value &&
      actual.writable === expected.writable &&
      actual.enumerable === expected.enumerable &&
      actual.configurable === expected.configurable
    );
  }

  function pushMatches(expected) {
    return matchesDescriptor(
      Object.getOwnPropertyDescriptor(Array.prototype, "push"),
      expected
    );
  }

  function restore() {
    if (restored) return true;

    if (!pushMatches(observedDescriptor)) {
      throw new Error("PUSH_OBSERVER_OWNERSHIP_CHANGED");
    }

    Object.defineProperty(
      Array.prototype, "push", descriptor
    );

    if (!pushMatches(descriptor)) {
      throw new Error("PUSH_OBSERVER_RESTORE_NOT_VERIFIED");
    }

    restored = true;

    return true;
  }

  function snapshot(stopCapture = false) {
    if (stopCapture) restore();

    const board = boardRef?.deref();

    let root = board;

    while (root?.parent) {
      root = root.parent;
    }

    if (!root?.isScene) {
      return {
        attached: false,
        restored,
        ambiguous,
        observationErrors,
        meshes: []
      };
    }

    const visible = new Set();

    root.traverseVisible(object => {
      if (object.name === "elite-seated-student") {
        visible.add(object);
      }
    });

    const meshes = [];

    let boardCount = 0;

    root.traverse(object => {
      if (object.name === "elite-blackboard") {
        boardCount++;
      }

      if (object.name !== "elite-seated-student") return;

      const p = object.position;
      const box = object.geometry?.boundingBox;

      meshes.push({
        studentKey: object.userData?.studentKey ?? null,
        displayLabel: object.userData?.displayLabel ?? null,
        isMesh: object.isMesh === true,
        parentScene: object.parent === root,
        visible: visible.has(object),
        position: {
          x: p.x, y: p.y, z: p.z
        },
        bounds: box ? {
          min: {
            x: box.min.x,
            y: box.min.y,
            z: box.min.z
          },
          max: {
            x: box.max.x,
            y: box.max.y,
            z: box.max.z
          }
        } : null
      });
    });

    meshes.sort((a, b) =>
      String(a.studentKey).localeCompare(String(b.studentKey))
    );

    return {
      attached: true,
      restored,
      ambiguous,
      observationErrors,
      boardCount,
      meshes
    };
  }

  const observer = Object.freeze({
    snapshot,
    dispose() {
      if (disposed) return true;

      const ok = restore();

      boardRef = null;

      const installed = Object.getOwnPropertyDescriptor(window, key);

      if (installed) {
        if (!matchesDescriptor(installed, observerDescriptor)) {
          throw new Error("ROSTER_PROBE_PROPERTY_OWNERSHIP_CHANGED");
        }

        if (!Reflect.deleteProperty(window, key) ||
            Object.getOwnPropertyDescriptor(window, key)) {
          throw new Error("ROSTER_PROBE_PROPERTY_DISPOSAL_NOT_VERIFIED");
        }
      }

      disposed = true;

      return ok;
    }
  });

  const observerDescriptor = {
    configurable: true,
    enumerable: false,
    writable: false,
    value: observer
  };

  try {
    Object.defineProperty(
      Array.prototype, "push", observedDescriptor
    );

    Object.defineProperty(window, key, observerDescriptor);

    if (!pushMatches(observedDescriptor)) {
      throw new Error("PUSH_OBSERVER_INSTALLATION_NOT_VERIFIED");
    }

    if (!matchesDescriptor(
      Object.getOwnPropertyDescriptor(window, key),
      observerDescriptor
    )) {
      throw new Error("ROSTER_PROBE_PROPERTY_INSTALLATION_NOT_VERIFIED");
    }
  } catch (installationError) {
    let rollbackErrors = [];

    try {
      if (!pushMatches(descriptor)) restore();
    } catch (rollbackError) {
      rollbackErrors = [...rollbackErrors, rollbackError];
    }

    boardRef = null;

    try {
      const installed = Object.getOwnPropertyDescriptor(window, key);

      if (installed) {
        if (!matchesDescriptor(installed, observerDescriptor)) {
          throw new Error("ROSTER_PROBE_PROPERTY_OWNERSHIP_CHANGED");
        }

        if (!Reflect.deleteProperty(window, key) ||
            Object.getOwnPropertyDescriptor(window, key)) {
          throw new Error("ROSTER_PROBE_PROPERTY_ROLLBACK_NOT_VERIFIED");
        }
      }
    } catch (rollbackError) {
      rollbackErrors = [...rollbackErrors, rollbackError];
    }

    if (rollbackErrors.length > 0) {
      throw new AggregateError(
        [installationError, ...rollbackErrors],
        "ROSTER_PROBE_INSTALLATION_AND_ROLLBACK_FAILED"
      );
    }

    throw installationError;
  }

  return true;
}

async function deriveExpectedRoster(result) {
  const {
    createStudentIntelligenceBridge
  } = await import(rosterModules.bridge);

  const {
    createDynamicStudentRoster
  } = await import(rosterModules.roster);

  const {
    ALLOWED_FIELDS
  } = await import(rosterModules.contract);

  const {
    formatStudentHudLabel,
    formatStudentHudValue
  } = await import(rosterModules.presentation);

  const store = createStudentIntelligenceBridge({
    observations: result.studentObservations,
    misconceptionClusters: result.misconceptionClusters ?? [],
    interventions: result.interventions ?? [],
    analysisVersion: String(
      result.analysisVersion ??
      result.version ??
      "lotuslearn-analysis"
    ),
    sourceType: String(
      result.sourceType ??
      result.context?.sourceType ??
      "lotuslearn-analysis"
    )
  });

  const roster = createDynamicStudentRoster(store);

  assert.equal(roster.length, 12);

  const expected = roster.map((student, index) => {
    const ordinal = String(index + 1).padStart(2, "0");

    assert.equal(student.studentKey, "student-" + ordinal);
    assert.equal(student.displayLabel, "Student " + ordinal);
    assert.equal(student.seatIndex, index);

    const record = store.requireStudent(student.studentKey);

    const rows = ALLOWED_FIELDS
      .filter(field =>
        field !== "studentKey" &&
        field !== "safeLabel"
      )
      .map(field => ({
        label: formatStudentHudLabel(field),
        value: formatStudentHudValue(record[field], field)
      }));

    assert.equal(rows.length, 7);

    return {
      studentKey: student.studentKey,
      displayLabel: student.displayLabel,
      seatIndex: index,
      position: rosterSeatContract.seats[index].studentAnchor,
      rows
    };
  });

  return expected;
}

async function runMovementAcceptance({
  request, evaluate, origin, verifySafety, sessionGuard
}) {
  const G = movementGeometry;
  const B = G.centerBounds;
  const EPS = 0.0001;

  const matrix = report.browser.rosterMatrix = {
    scope: "REAL_APPLICATION_NATIVE_CDP_ROSTER_SELECTION",
    geometry: {
      room: G.room,
      radius: G.radius,
      bounds: B,
      colliderCount: G.obstacles.length
    },
    profiles: [],
    verdict: "FAIL"
  };

  const keys = {
    KeyW: ["w", 87],
    KeyA: ["a", 65],
    KeyS: ["s", 83],
    KeyD: ["d", 68],
    Escape: ["Escape", 27],
    KeyE: ["e", 69]
  };

  const directions = {
    KeyW: ["z", -1, "minZ", "front-wall"],
    KeyS: ["z", 1, "maxZ", "rear-wall"],
    KeyA: ["x", -1, "minX", "left-wall"],
    KeyD: ["x", 1, "maxX", "right-wall"]
  };

  const pressed = new Set();

  let active = null;

  async function key(code, down) {
    const spec = keys[code];
    assert.ok(spec);

    if (down) pressed.add(code);

    await request("Input.dispatchKeyEvent", {
      type: down ? "rawKeyDown" : "keyUp",
      key: spec[0],
      code,
      windowsVirtualKeyCode: spec[1],
      nativeVirtualKeyCode: spec[1],
      autoRepeat: false
    });

    if (!down) pressed.delete(code);
  }

  async function tap(code) {
    await key(code, true);
    await key(code, false);
  }

  async function read() {
    return evaluate(`(() => {
      const world = document.querySelector(
        'section.cw-world[data-elite-preview="true"]'
      );

      const canvas = world?.querySelector(
        'canvas[data-elite-render-profile]'
      );

      let snapshot = null;

      const receive = event => {
        snapshot = event.detail;
      };

      const name =
        "lotuslearn:classroom-runtime-acceptance-snapshot";

      window.addEventListener(name, receive);

      try {
        window.dispatchEvent(new Event(
          "lotuslearn:classroom-runtime-acceptance-request"
        ));
      } finally {
        window.removeEventListener(name, receive);
      }

      return {
        url: location.href,
        world: !!world,
        profile: canvas?.dataset.eliteRenderProfile ?? null,
        mode: world?.dataset.interactionMode ?? null,
        gameplay: world?.dataset.gameplayActive ?? null,
        pointerLocked: !!document.pointerLockElement,
        status: world?.querySelector('[role="status"]')
          ?.innerText ?? "",
        diagnostics: snapshot
      };
    })()`);
  }

  function input(s) {
    return s?.diagnostics?.runtime?.inputTrace;
  }

  function events(s) {
    const t = input(s);

    assert.ok(t && Array.isArray(t.events));
    assert.ok(t.events.length > 0);
    assert.equal(t.captureErrors, 0);
    assert.equal(t.capacityReached, false);

    return t.events;
  }

  function last(s) {
    return events(s).at(-1).state;
  }

  function position(s) {
    return last(s).camera.position;
  }

  function frame(s) {
    return s?.diagnostics?.runtime?.frameCount ?? 0;
  }

  function distance(a, b) {
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  function locked(s) {
    return s.pointerLocked === true &&
      s.mode === "PLAYING_LOCKED" &&
      s.gameplay === "true" &&
      s.diagnostics?.interaction?.pointerLocked === true;
  }

  function validatePoint(p) {
    assert.ok([p.x, p.y, p.z].every(Number.isFinite));

    assert.ok(Math.abs(p.y - 1.65) <= EPS,
      "CAMERA_HEIGHT_CHANGED");

    assert.ok(
      p.x >= B.minX - EPS &&
      p.x <= B.maxX + EPS &&
      p.z >= B.minZ - EPS &&
      p.z <= B.maxZ + EPS,
      "CAMERA_OUTSIDE_PLAYABLE_BOUNDS"
    );

    for (const box of G.obstacles) {
      const inside =
        p.x > box.minX + EPS &&
        p.x < box.maxX - EPS &&
        p.z > box.minZ + EPS &&
        p.z < box.maxZ - EPS;

      assert.equal(inside, false,
        "SAMPLED_CAMERA_INSIDE_COLLIDER:" + box.id);
    }
  }

  function validateTrace(s) {
    for (const event of events(s)) {
      validatePoint(event.state.camera.position);
    }
  }

  async function wait(label, predicate, budget = 90000) {
    const deadline = Date.now() + budget;

    while (Date.now() < deadline) {
      let state;

      try {
        state = await read();
      } catch (error) {
        if (
          !/context.*destroyed|cannot find context|target navigated/i
            .test(error.message)
        ) throw error;

        await sleep(200);
        continue;
      }

      if (active) {
        active.lastObserved = {
          profile: state.profile,
          mode: state.mode,
          status: state.status,
          pointerLocked: state.pointerLocked,
          frame: frame(state),
          traceCount: input(state)?.eventCount,
          tail: input(state)?.events?.slice(-3)
        };
      }

      if (predicate(state)) return state;

      await sleep(200);
    }

    throw new Error("MOVEMENT_TIMEOUT:" + label);
  }

  async function click(p) {
    assert.ok(p && Number.isFinite(p.x) && Number.isFinite(p.y));

    await request("Input.dispatchMouseEvent", {
      type: "mouseMoved", x: p.x, y: p.y
    });

    await request("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: p.x, y: p.y,
      button: "left", buttons: 1, clickCount: 1
    });

    await request("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: p.x, y: p.y,
      button: "left", buttons: 0, clickCount: 1
    });
  }

  async function screenshot(name) {
    const result = await request("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false
    });

    const bytes = Buffer.from(result.data, "base64");

    assert.equal(bytes.subarray(0, 8).toString("hex"),
      "89504e470d0a1a0a");

    assert.equal(bytes.readUInt32BE(16), 1280);
    assert.equal(bytes.readUInt32BE(20), 720);

    const file = join(evidenceDir, name + ".png");

    await writeFile(file, bytes, { flag: "wx" });

    const digest = createHash("sha256")
      .update(bytes).digest("hex");

    assert.equal(createHash("sha256")
      .update(await readFile(file)).digest("hex"), digest);

    return {
      path: file,
      width: 1280,
      height: 720,
      bytes: bytes.length,
      sha256: digest
    };
  }

  // Independent axis-ray geometry oracle.
  // It predicts contact from expanded colliders, not from
  // resolvePlayerCollision or runtime movement functions.

  function contact(p, code) {
    validatePoint(p);

    const [axis, sign, bound, wall] = directions[code];
    const orth = axis === "x" ? "z" : "x";

    let target = {
      axis,
      sign,
      coordinate: B[bound],
      distance: sign * (B[bound] - p[axis]),
      kind: "wall",
      id: wall
    };

    const axisName = axis.toUpperCase();
    const orthName = orth.toUpperCase();

    for (const box of G.obstacles) {
      if (
        p[orth] <= box["min" + orthName] + EPS ||
        p[orth] >= box["max" + orthName] - EPS
      ) continue;

      const edge = sign > 0
        ? box["min" + axisName]
        : box["max" + axisName];

      const gap = sign * (edge - p[axis]);

      if (gap >= -EPS && gap < target.distance - EPS) {
        target = {
          axis,
          sign,
          coordinate: edge,
          distance: Math.max(0, gap),
          kind: box.kind,
          id: box.id
        };
      }
    }

    assert.ok(target.distance >= -EPS);

    return target;
  }

  async function start(profile, scenario, expectedStatus) {
    active = {
      id: profile + "-" + scenario,
      profile,
      scenario,
      contacts: [],
      verdict: "FAIL"
    };

    matrix.profiles.find(p => p.profile === profile).scenarios.push(active);

    console.log("MOVEMENT_SCENARIO=" + active.id);

    const url = origin +
      "/?cwElitePreview=1&cwEliteRender=" + profile +
      "&cwDiagnostics=1&cwTrace=1&qa87eScenario=" + scenario;

    assert.equal(await evaluate(
      "(" + installRosterSceneProbe.toString() + ")()"
    ), true);

    await evaluate(
      "history.replaceState(history.state, '', " +
      JSON.stringify(url) + ")"
    );

    const navPoint = await evaluate(`(() => {
      const buttons = [...document.querySelectorAll(
        'aside[aria-label="Main Navigation"] nav[aria-label="Durable areas"] button'
      )].filter(button =>
        [...button.querySelectorAll("span")].some(
          span => span.textContent.trim() === "Classroom World"
        )
      );

      if (buttons.length !== 1 || buttons[0].disabled) return null;

      const r = buttons[0].getBoundingClientRect();

      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;

      const hit = document.elementFromPoint(x, y);

      return hit && buttons[0].contains(hit)
        ? { x, y } : null;
    })()`);

    assert.ok(navPoint, "CLASSROOM_NATIVE_NAVIGATION_TARGET");

    await click(navPoint);

    await request("Page.bringToFront");

    const ready = await wait(
      active.id + ":READY",
      s => s.url === url &&
        s.profile === profile &&
        s.status.includes("CLICK ROOM TO WALK") &&
        s.status.includes(expectedStatus) &&
        Array.isArray(input(s)?.events) &&
        input(s).events.length > 0,
      180000
    );

    assert.equal(ready.pointerLocked, false);
    assert.ok(ready.status.includes(expectedStatus));

    active.scene = await evaluate(
      "window.__llqa87eDSceneProbe.snapshot(true)"
    );

    assert.equal(active.scene.restored, true);
    assert.equal(active.scene.attached, true);

    // Respect the prior certified native relock cooldown
    // even when moving between separately mounted scenes.
    await sleep(3000);

    validateTrace(ready);

    active.spawn = position(ready);

    assert.deepEqual(active.spawn, {
      x: 1.025, y: 1.65, z: 3.55
    });

    const point = await evaluate(`(() => {
      const canvas = document.querySelector(
        '.cw-world__viewport canvas[data-elite-render-profile]'
      );

      if (!canvas) return null;

      const r = canvas.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;

      return document.elementFromPoint(x, y) === canvas
        ? { x, y } : null;
    })()`);

    await click(point);

    const state = await wait(
      active.id + ":LOCK",
      s => locked(s) &&
        Array.isArray(input(s)?.events) &&
        input(s).events.at(-1)?.state?.pointerLocked === true
    );

    const q = last(state).camera.quaternion;

    assert.ok(Math.abs(q.y) < 0.001);
    assert.ok(Math.abs(q.z) < 0.001);

    return state;
  }

  async function settle(label) {
    const before = await read();
    const target = frame(before) + 20;

    await sleep(350);

    return wait(label + ":SETTLED", s =>
      locked(s) &&
      frame(s) >= target &&
      Array.isArray(input(s)?.events) &&
      input(s).events.at(-1)?.state?.activeKeys?.length === 0
    );
  }

  async function moveToContact(code, expectedKind, expectedId = null) {
    const begin = await settle(code + ":START");

    const p0 = position(begin);

    const target = contact(p0, code);

    const item = {
      code,
      start: p0,
      predicted: target,
      verdict: "FAIL"
    };

    active.contacts.push(item);

    assert.equal(target.kind, expectedKind,
      "UNEXPECTED_COLLIDER_KIND");

    if (expectedId !== null) {
      assert.equal(target.id, expectedId);
    }

    assert.ok(target.distance > 0.02,
      "CONTACT_ALREADY_REACHED");

    const orth = target.axis === "x" ? "z" : "x";
    const startCount = events(begin).length;

    await key(code, true);

    let atContact;
    let held;

    try {
      atContact = await wait(
        active.id + ":" + target.id + ":CONTACT",
        s => locked(s) &&
          Array.isArray(input(s)?.events) &&
          last(s).activeKeys.includes(code) &&
          Math.abs(
            position(s)[target.axis] - target.coordinate
          ) <= EPS
      );

      validateTrace(atContact);

      const holdUntil = frame(atContact) + 20;

      held = await wait(
        active.id + ":" + target.id + ":HOLD",
        s => locked(s) &&
          frame(s) >= holdUntil &&
          last(s).activeKeys.includes(code)
      );

      validateTrace(held);

      assert.ok(distance(position(held), position(atContact)) <= EPS,
        "MOVEMENT_THROUGH_CONTACT");

      assert.ok(Math.abs(position(held)[orth] - p0[orth]) <= EPS,
        "UNEXPECTED_ORTHOGONAL_DRIFT");

      item.contactPosition = position(atContact);
      item.heldPosition = position(held);
      item.holdFrames = frame(held) - frame(atContact);

    } finally {
      await key(code, false);
    }

    const end = await settle(target.id + ":RELEASE");

    validateTrace(end);

    assert.ok(distance(position(end), item.heldPosition) <= EPS);

    const sequence = events(end).slice(startCount);

    assert.equal(sequence.filter(
      event => event.kind === "key-down" && event.code === code
    ).length, 1);

    assert.equal(sequence.filter(
      event => event.kind === "key-up" && event.code === code
    ).length, 1);

    assert.ok(
      target.sign * (position(end)[target.axis] - p0[target.axis]) > 0.02
    );

    item.end = position(end);
    item.sampledPositionsValidated = events(end).length;
    item.verdict = "PASS";

    console.log(
      "CONTACT_PASS=" + active.id + ":" +
      code + ":" + target.id
    );

    return end;
  }

  // Find a sufficiently wide target band for a specific
  // furniture type using the committed geometry.

  function targetBand(fixedAxis, fixedCoordinate, code, kind) {
    const axis = fixedAxis === "x" ? "z" : "x";
    const suffix = axis.toUpperCase();

    const runs = [];
    let run = null;

    for (
      let value = B["min" + suffix] + 0.02;
      value < B["max" + suffix] - 0.02;
      value += 0.02
    ) {
      const p = { x: 0, y: 1.65, z: 0 };

      p[fixedAxis] = fixedCoordinate;
      p[axis] = value;

      const predicted = contact(p, code);

      const valid =
        predicted.kind === kind &&
        predicted.distance > 0.02 + EPS;

      if (valid) {
        if (run === null) run = { lo: value, hi: value };
        else run.hi = value;
      } else if (run !== null) {
        runs.push(run);
        run = null;
      }
    }

    if (run !== null) runs.push(run);

    runs.sort((a, b) => (b.hi - b.lo) - (a.hi - a.lo));

    assert.ok(runs.length > 0, "NO_FURNITURE_TARGET_BAND:" + kind);

    const best = runs[0];

    assert.ok(best.hi - best.lo >= 0.12,
      "FURNITURE_TARGET_BAND_TOO_NARROW");

    return {
      axis,
      lo: best.lo + 0.03,
      hi: best.hi - 0.03
    };
  }

  // Bounded native key pulses along a clear wall-side aisle.
  // Never teleports the camera or writes application state.

  async function align(band) {
    const target = (band.lo + band.hi) / 2;

    const attempts = [];

    active.alignment = {
      band,
      target,
      attempts
    };

    let state = await settle("ALIGN_START");

    for (let i = 0; i < 60; i++) {
      const current = position(state)[band.axis];

      if (current >= band.lo && current <= band.hi) {
        active.alignment.verdict = "PASS";
        return state;
      }

      const error = target - current;

      const code = band.axis === "x"
        ? (error > 0 ? "KeyD" : "KeyA")
        : (error > 0 ? "KeyS" : "KeyW");

      const predicted = contact(position(state), code);

      assert.equal(predicted.kind, "wall",
        "ALIGNMENT_AISLE_NOT_CLEAR");

      const duration = Math.max(80, Math.min(
        220, Math.round(Math.sqrt(Math.abs(error) / 10) * 900)
      ));

      await key(code, true);

      try {
        await sleep(duration);
      } finally {
        await key(code, false);
      }

      state = await settle("ALIGN_" + i);

      validateTrace(state);

      attempts.push({
        code,
        durationMs: duration,
        before: current,
        after: position(state)[band.axis]
      });
    }

    throw new Error("NATIVE_ALIGNMENT_BUDGET_EXHAUSTED");
  }

  async function diagonal() {
    const begin = await settle("DIAGONAL_START");
    const startCount = events(begin).length;

    await key("KeyA", true);

    let observed;

    try {
      await key("KeyS", true);

      observed = await wait(
        active.id + ":SIMULTANEOUS_DIAGONAL",
        s => {
          if (!locked(s) || !Array.isArray(input(s)?.events)) {
            return false;
          }

          const seq = events(s).slice(startCount);

          const down = seq.find(
            event => event.kind === "key-down" &&
              event.code === "KeyS"
          );

          if (!down) return false;

          const state = last(s);

          if (
            !state.activeKeys.includes("KeyA") ||
            !state.activeKeys.includes("KeyS")
          ) return false;

          const p0 = down.state.camera.position;
          const p1 = state.camera.position;

          return p1.x < p0.x - 0.025 &&
            p1.z > p0.z + 0.025;
        }
      );

      validateTrace(observed);

      const secondDown = events(observed).slice(startCount).find(
        event => event.kind === "key-down" &&
          event.code === "KeyS"
      );

      active.diagonal = {
        keys: ["KeyA", "KeyS"],
        start: secondDown.state.camera.position,
        end: position(observed),
        simultaneousInput: true,
        verdict: "PASS"
      };

    } finally {
      if (pressed.has("KeyS")) await key("KeyS", false);
      if (pressed.has("KeyA")) await key("KeyA", false);
    }

    const end = await settle("DIAGONAL_RELEASE");

    validateTrace(end);

    const seq = events(end).slice(startCount);

    for (const code of ["KeyA", "KeyS"]) {
      for (const kind of ["key-down", "key-up"]) {
        assert.equal(seq.filter(
          event => event.kind === kind && event.code === code
        ).length, 1);
      }
    }

    assert.deepEqual(last(end).activeKeys, []);

    return end;
  }

  async function finish() {
    const state = await read();
    validateTrace(state);

    active.traceSummary = {
      samples: events(state).length,
      captureErrors: input(state).captureErrors,
      capacityReached: input(state).capacityReached
    };

    await verifySafety();

    await tap("Escape");

    await wait(active.id + ":UNLOCK", s =>
      s.pointerLocked === false &&
      s.mode === "PLAYING_UNLOCKED" &&
      s.diagnostics?.interaction?.pointerLocked === false
    );

    const point = await evaluate(`(() => {
      const buttons = [...document.querySelectorAll(
        'aside[aria-label="Main Navigation"] nav[aria-label="Durable areas"] button'
      )].filter(button =>
        [...button.querySelectorAll("span")].some(
          span => span.textContent.trim() === "Overview"
        )
      );

      if (buttons.length !== 1) return null;

      const r = buttons[0].getBoundingClientRect();

      return {
        x: r.left + r.width / 2,
        y: r.top + r.height / 2
      };
    })()`);

    await click(point);

    await wait(active.id + ":UNMOUNT", s =>
      !s.world && !s.pointerLocked && s.diagnostics === null
    );

    await verifySafety();

    const detached = await evaluate(
      "window.__llqa87eDSceneProbe.snapshot(false)"
    );

    assert.equal(detached.meshes.length, 0);

    assert.equal(await evaluate(
      "window.__llqa87eDSceneProbe.dispose()"
    ), true);

    active.sceneUnmount = "PASS";
    active.unmount = "PASS";
    active.verdict = "PASS";

    delete active.lastObserved;

    console.log("MOVEMENT_SCENARIO_PASS=" + active.id);
  }

async function runAimScenarios() {
  const C = aimContract;

  const outcomeKinds = new Set([
    "door-interaction",
    "headphone-interaction",
    "interaction-miss",
    "student-inspect"
  ]);

  function statusOf(s) {
    const door = s.status.match(
      /Door: (closed|opening|open|closing)\./
    )?.[1];

    assert.ok(door, "DOOR_STATUS_UNAVAILABLE");

    const headphones =
      s.status.includes("Headphones: CARRIED")
        ? "carried"
        : s.status.includes("Headphones: ON DESK")
          ? "on-desk"
          : "unavailable";

    return { door, headphones };
  }

  function view(s) {
    const q = last(s).camera.quaternion;

    const n = Math.hypot(q.x, q.y, q.z, q.w);

    assert.ok(n > 0);

    const x = q.x / n;
    const y = q.y / n;
    const z = q.z / n;
    const w = q.w / n;

    const forward = {
      x: -2 * (x*z + w*y),
      y: 2 * (w*x - y*z),
      z: -(1 - 2 * (x*x + y*y))
    };

    return {
      forward,
      yaw: Math.atan2(-forward.x, -forward.z),
      pitch: Math.atan2(
        forward.y,
        Math.hypot(forward.x, forward.z)
      )
    };
  }

  function wrap(angle) {
    return Math.atan2(
      Math.sin(angle), Math.cos(angle)
    );
  }

  function aimError(s, target) {
    const p = position(s);

    const dx = target.x - p.x;
    const dy = target.y - p.y;
    const dz = target.z - p.z;

    const desiredYaw = Math.atan2(-dx, -dz);
    const desiredPitch = Math.atan2(dy, Math.hypot(dx, dz));

    const v = view(s);

    return {
      yaw: wrap(desiredYaw - v.yaw),
      pitch: desiredPitch - v.pitch,
      desiredPitch,
      distance: Math.hypot(dx, dy, dz)
    };
  }

  async function canvasPoint() {
    return evaluate(`(() => {
      const canvas = document.querySelector(
        '.cw-world__viewport canvas[data-elite-render-profile]'
      );

      if (!canvas) return null;

      const r = canvas.getBoundingClientRect();

      const x = Math.round(r.left + r.width / 2);
      const y = Math.round(r.top + r.height / 2);

      if (document.elementFromPoint(x, y) !== canvas) {
        return null;
      }

      return {
        x, y,
        maxDx: Math.floor(Math.min(
          x - r.left,
          r.right - x,
          x,
          innerWidth - x
        ) - 12),
        maxDy: Math.floor(Math.min(
          y - r.top,
          r.bottom - y,
          y,
          innerHeight - y
        ) - 12)
      };
    })()`);
  }

  async function unlock() {
    await tap("Escape");

    return wait("AIM_NATIVE_UNLOCK", s =>
      !s.pointerLocked &&
      s.mode === "PLAYING_UNLOCKED" &&
      Array.isArray(input(s)?.events) &&
      last(s).pointerLocked === false
    );
  }

  async function relock() {
    const initial = await read();

    if (initial.pointerLocked) await unlock();

    // Respect Chromium's user-exit cooldown.
    // Wait on the host, not inside application code.

    const observedUnlocked = await read();

    assert.equal(
      observedUnlocked.pointerLocked, false
    );

    assert.equal(
      observedUnlocked.mode, "PLAYING_UNLOCKED"
    );

    assert.equal(
      last(observedUnlocked).pointerLocked, false
    );

    const cooldownStart = performance.now();
    const notBefore = cooldownStart + 3000;

    const relockRecord = {
      requestedCooldownMs: 3000,
      observedUnlocked: true,
      verdict: "PENDING"
    };

    (active.relockEvidence ??= []).push(relockRecord);

    while (performance.now() < notBefore) {
      await sleep(Math.max(
        1, Math.ceil(notBefore - performance.now())
      ));
    }

    const afterCooldown = await read();

    assert.equal(afterCooldown.pointerLocked, false);

    assert.equal(
      afterCooldown.mode, "PLAYING_UNLOCKED"
    );

    relockRecord.elapsedCooldownMs =
      performance.now() - cooldownStart;

    assert.ok(
      relockRecord.elapsedCooldownMs >= 3000,
      "RELOCK_COOLDOWN_TOO_SHORT"
    );

    relockRecord.unlockedBeforeClick = true;

    console.log(
      "RELOCK_COOLDOWN_MS=" +
      Math.floor(relockRecord.elapsedCooldownMs)
    );


    const p = await canvasPoint();

    assert.ok(p, "AIM_CANVAS_TARGET_MISSING");
    assert.ok(p.maxDx >= 100 && p.maxDy >= 60);

    await click(p);

    await wait("AIM_NATIVE_RELOCK", s =>
      locked(s) &&
      Array.isArray(input(s)?.events) &&
      last(s).pointerLocked === true
    );

    relockRecord.nativeRelockObserved = true;
    relockRecord.verdict = "PASS";

    console.log("NATIVE_RELOCK=PASS");

    return p;
  }

  // Bounded feedback-controlled mouse aim.
  // Pointer recentering always uses real Escape/click input.
  // No camera property is written by this test.

  async function aim(label, target) {
    const attempts = [];

    let state = await read();

    assert.ok(locked(state));

    const originalPosition = position(state);

    for (let i = 0; i < 24; i++) {
      const error = aimError(state, target);

      const magnitude = Math.hypot(error.yaw, error.pitch);

      assert.ok(
        error.desiredPitch >= C.minPitch &&
        error.desiredPitch <= C.maxPitch,
        "AIM_TARGET_OUTSIDE_PITCH_LIMIT"
      );

      if (magnitude <= 0.004) {
        validateTrace(state);

        assert.ok(
          distance(position(state), originalPosition) <= EPS
        );

        const result = {
          label,
          target,
          position: position(state),
          forward: view(state).forward,
          distance: error.distance,
          angularError: magnitude,
          attempts,
          verdict: "PASS"
        };

        active.aims.push(result);

        return state;
      }

      const point = await relock();

      state = await read();

      const before = view(state);
      const currentError = aimError(state, target);

      const limitX = Math.min(240, point.maxDx);
      const limitY = Math.min(120, point.maxDy);

      const clamp = (v, limit) =>
        Math.max(-limit, Math.min(limit, v));

      const dx = clamp(
        Math.round(-currentError.yaw / C.radiansPerMousePixel),
        limitX
      );

      const dy = clamp(
        Math.round(-currentError.pitch / C.radiansPerMousePixel),
        limitY
      );

      assert.ok(dx !== 0 || dy !== 0);

      await request("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: point.x + dx,
        y: point.y + dy,
        buttons: 0
      });

      state = await wait(label + ":MOUSE_PROGRESS", s => {
        if (!locked(s) || !Array.isArray(input(s)?.events)) {
          return false;
        }

        const after = view(s);

        return Math.hypot(
          wrap(after.yaw - before.yaw),
          after.pitch - before.pitch
        ) > 0.0003;

      }, 20000);

      const next = aimError(state, target);

      const nextMagnitude = Math.hypot(
        next.yaw, next.pitch
      );

      attempts.push({
        dx, dy,
        before: Math.hypot(
          currentError.yaw, currentError.pitch
        ),
        after: nextMagnitude
      });

      active.lastAimAttempt = attempts.at(-1);

      assert.ok(
        nextMagnitude < magnitude,
        "NATIVE_MOUSE_AIM_DID_NOT_CONVERGE"
      );
    }

    throw new Error("NATIVE_AIM_BUDGET_EXHAUSTED:" + label);
  }


  matrix.sessions = [];
  const canonicalResponse = await fetch(
    origin + "/api/demo-data",
    {
      signal: AbortSignal.timeout(10000),
      redirect: "error"
    }
  );

  assert.equal(canonicalResponse.status, 200);

  const canonical = await canonicalResponse.json();

  assert.deepEqual(
    Object.keys(canonical).sort(),
    ["context", "submissions"]
  );

  assert.equal(canonical.submissions.length, 12);

  const academicTitle =
    "Diagnostic Assessment: Present Perfect vs. Past Simple";

  const titleA = "Present Perfect vs. Past Simple";
  const titleB = "So s\u00E1nh c\u00E1c th\u00EC";

  assert.equal(canonical.context.lessonTitle, academicTitle);

  assert.equal(
    JSON.stringify(canonical).includes('"lessonBoardTitle"'),
    false
  );

  assert.equal(
    JSON.stringify(canonical).includes(titleB),
    false
  );

  sessionGuard.expected = canonical;

  matrix.canonicalPayloadSha256 = createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex");

  matrix.academicTitle = academicTitle;
  matrix.submissionCount = 12;


  async function waitFor(label, read, accept, budget = 180000) {
    const deadline = Date.now() + budget;

    while (Date.now() < deadline) {
      let value;

      try {
        value = await read();
      } catch (error) {
        if (
          !/context.*destroyed|cannot find context|target navigated/i
            .test(error.message)
        ) throw error;

        await sleep(250);
        continue;
      }

      if (accept(value)) return value;

      await sleep(250);
    }

    throw new Error("SESSION_TIMEOUT:" + label);
  }

  async function clickText(selector, label) {
    const count = await evaluate(`(() => {
      const label = ${JSON.stringify(label)};

      const candidates = [...document.querySelectorAll(
        ${JSON.stringify(selector)}
      )].filter(button =>
        !button.disabled &&
        button.getClientRects().length > 0 &&
        (
          button.innerText.trim() === label ||
          [...button.querySelectorAll("span")].some(
            span => span.textContent.trim() === label
          )
        )
      );

      if (candidates.length === 1) {
        candidates[0].click();
      }

      return candidates.length;
    })()`);

    assert.equal(count, 1, "EXACT_UI_CONTROL:" + label);
  }

  const sidebar = 'aside[aria-label="Main Navigation"]';
  const nav = sidebar + ' nav[aria-label="Durable areas"] button';

  async function currentArea(label) {
    return evaluate(`(() => {
      const node = document.querySelector(
        ${JSON.stringify(nav + '[aria-current="page"]')}
      );

      return !!node && [...node.querySelectorAll("span")].some(
        span => span.textContent.trim() ===
          ${JSON.stringify(label)}
      );
    })()`);
  }

  async function overview() {
    await clickText(nav, "Overview");

    await waitFor(
      "OVERVIEW_READY",
      () => currentArea("Overview"),
      Boolean
    );
  }

  async function resultReady() {
    await waitFor(
      "RESULTS_READY",
      () => currentArea("Results"),
      Boolean
    );
  }

  async function readActualSse(record) {
    await waitFor(
      "SSE_NETWORK_COMPLETION",
      () => ({
        finished: record.finished === true,
        failed: record.failed === true,
        status: record.status
      }),
      value => value.finished || value.failed
    );

    assert.equal(record.failed, undefined);
    assert.equal(record.status, 200);

    assert.ok(
      String(record.mimeType).includes("text/event-stream"),
      "SSE_CONTENT_TYPE_REQUIRED"
    );

    let responseBody = null;

    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        responseBody = await request(
          "Network.getResponseBody",
          { requestId: record.networkId }
        );
        break;
      } catch {
        await sleep(200);
      }
    }

    assert.ok(responseBody, "REAL_SSE_BODY_UNAVAILABLE");

    const body = responseBody.base64Encoded
      ? Buffer.from(responseBody.body, "base64").toString("utf8")
      : responseBody.body;

    assert.ok(typeof body === "string");
    assert.ok(body.length < 2 * 1024 * 1024);

    const complete = [];

    let errorEvents = 0;
    let progressEvents = 0;

    for (const block of body.split(/\r?\n\r?\n/)) {
      const event = block.match(/^event:\s*(.+)$/m)?.[1]?.trim();

      const data = block.split(/\r?\n/)
        .filter(line => line.startsWith("data:"))
        .map(line => line.slice(5).trimStart())
        .join("\n");

      if (event === "error") errorEvents++;
      if (event === "progress") progressEvents++;

      if (event === "complete") {
        complete.push(JSON.parse(data));
      }
    }

    assert.equal(errorEvents, 0);
    assert.ok(progressEvents > 0);
    assert.equal(complete.length, 1);

    const result = complete[0];

    assert.match(result.id, /^analysis_demo_\d+$/);

    assert.equal(
      result.context.lessonTitle, academicTitle
    );

    assert.equal(
      result.classSnapshot.totalSubmissions, 12
    );

    assert.equal(result.studentObservations.length, 12);

    assert.equal(
      result.executionMetadata.executionMode,
      "demo_resilience"
    );

    assert.equal(
      result.executionMetadata.fallbackUsed,
      true
    );

    assert.equal(
      result.executionMetadata.runId,
      result.id
    );

    assert.equal(
      result.executionMetadata.primaryModel,
      "demo_fallback_cache"
    );

    assert.equal(
      result.privacyAudit.provider,
      "prevalidated-demo-fixture"
    );

    // Retain only provenance, never the raw analysis body.

    return {
      expectedRoster: await deriveExpectedRoster(result),
      id: result.id,
      academicTitle,
      submissions: 12,
      executionMode: result.executionMetadata.executionMode,
      fallbackUsed: true,
      progressEvents,
      errorEvents,
      completeEvents: 1,
      responseSha256: createHash("sha256")
        .update(body).digest("hex")
    };
  }

  async function createAnalysis(name, title, action) {
    assert.equal(sessionGuard.armed, false);

    const before = sessionGuard.records.length;

    sessionGuard.armed = true;
    sessionGuard.activeCase = name;

    await action();

    const record = await waitFor(
      name + ":ACTUAL_POST",
      () => sessionGuard.records[before] ?? null,
      Boolean
    );

    assert.equal(sessionGuard.armed, false);

    assert.equal(
      sessionGuard.records.length, before + 1
    );

    assert.equal(record.name, name);
    assert.equal(record.exactCanonicalPayload, true);
    assert.equal(record.boardTitleKeyAbsent, true);

    const result = await readActualSse(record);

    await resultReady();
    await verifySafety();

    const session = {
      name,
      boardTitle: title,
      ...result,
      requestSha256: record.requestSha256
    };

    matrix.sessions.push(session);

    console.log("REAL_ANALYSIS_CREATED=" + name + ":" + result.id);
    console.log("ANALYSIS_EXECUTION_MODE=demo_resilience");

    return session;
  }


async function runRosterCases(createAnalysis, clickText, overview, sidebar) {
  matrix.requests = sessionGuard.records;
  matrix.rejections = sessionGuard.rejections;

  const profiles = ["retro", "hd"].map(profile => ({
    profile,
    scenarios: [],
    verdict: "FAIL"
  }));

  matrix.profiles.push(...profiles);

  const timeOrigin = await evaluate("performance.timeOrigin");

  matrix.timeOrigin = timeOrigin;

  async function hud() {
    return evaluate(`(() => {
      const dialogs = [...document.querySelectorAll(
        '[role="dialog"][aria-label="Student intelligence"]'
      )];

      if (dialogs.length !== 1) {
        return { count: dialogs.length };
      }

      const dialog = dialogs[0];

      return {
        count: 1,
        label: dialog.querySelector(
          '.cw-world__student-hud-header strong'
        )?.textContent.trim() ?? null,
        rows: [...dialog.querySelectorAll(
          '.cw-world__student-hud-row'
        )].map(row => ({
          label: row.querySelector('dt')?.textContent.trim(),
          value: row.querySelector('dd')?.textContent.trim()
        }))
      };
    })()`);
  }

  function verifyScene(snapshot, expected) {
    assert.equal(snapshot.attached, true);
    assert.equal(snapshot.restored, true);
    assert.equal(snapshot.ambiguous, false);
    assert.equal(snapshot.observationErrors, 0);
    assert.equal(snapshot.boardCount, 1);

    assert.equal(snapshot.meshes.length, expected.length);

    assert.equal(
      new Set(snapshot.meshes.map(m => m.studentKey)).size,
      expected.length
    );

    for (let i = 0; i < expected.length; i++) {
      const mesh = snapshot.meshes[i];
      const student = expected[i];

      assert.equal(mesh.studentKey, student.studentKey);
      assert.equal(mesh.displayLabel, student.displayLabel);
      assert.equal(mesh.isMesh, true);
      assert.equal(mesh.parentScene, true);
      assert.equal(mesh.visible, true);

      for (const axis of ["x", "y", "z"]) {
        assert.ok(Number.isFinite(mesh.position[axis]));

        assert.ok(
          Math.abs(
            mesh.position[axis] - student.position[axis]
          ) <= 1e-8,
          "SEAT_POSITION_MISMATCH:" +
            student.studentKey + ":" + axis
        );
      }

      assert.ok(mesh.bounds);

      assert.ok(
        mesh.bounds.max.y > 0.9,
        "AVATAR_BOUNDS_INVALID"
      );
    }

    active.verifiedSeatCount = expected.length;

    active.rosterMapping = "PASS";
  }

  async function begin(profile, id, expected) {
    await start(
      profile,
      id,
      expected.length === 0
        ? "No analysis data loaded."
        : "12 / 30 student seats occupied"
    );

    active.aims = [];
    active.screenshots = [];

    assert.equal(
      await evaluate("performance.timeOrigin"),
      timeOrigin,
      "UNEXPECTED_DOCUMENT_RELOAD"
    );

    verifyScene(active.scene, expected);

    assert.deepEqual(await hud(), { count: 0 });
  }

  async function capture(suffix) {
    active.screenshots.push(
      await screenshot(active.id + "-" + suffix)
    );
  }

  function outcomesSince(state, count) {
    return events(state).slice(count)
      .filter(event =>
        outcomeKinds.has(event.kind)
      ).map(event => event.kind);
  }

  async function finishCase() {
    await finish();

    assert.equal(
      await evaluate("performance.timeOrigin"),
      timeOrigin
    );

    assert.deepEqual(await hud(), { count: 0 });

    assert.equal(
      await evaluate(
        "typeof window.__llqa87eDSceneProbe === 'undefined'"
      ),
      true
    );

    active.observerCleanup = "PASS";
  }

  // Empty roster must be proven on the actual scene,
  // not inferred only from the status text.

  for (const profile of ["retro", "hd"]) {
    await begin(profile, "empty-roster", []);

    const before = await read();
    const count = events(before).length;

    await tap("KeyE");

    const after = await wait(
      "EMPTY_ROSTER_E_MISS",
      s => locked(s) &&
        outcomesSince(s, count).length > 0
    );

    assert.deepEqual(
      outcomesSince(after, count),
      ["interaction-miss"]
    );

    assert.deepEqual(await hud(), { count: 0 });

    active.emptyRoster = "PASS";
    active.emptySelectionGuard = "PASS";

    await capture("empty");

    await finishCase();
  }

  // Exactly one actual UI-triggered canonical demo analysis.
  // No mock result, browser-side store injection or raw data.

  const analysis = await createAnalysis(
    "D1-DEMO",
    "Present Perfect vs. Past Simple",
    () => clickText(
      sidebar + " button",
      "Load Demo Dataset"
    )
  );

  assert.equal(analysis.submissions, 12);
  assert.equal(analysis.executionMode, "demo_resilience");
  assert.equal(analysis.expectedRoster.length, 12);

  assert.equal(sessionGuard.records.length, 1);
  assert.equal(sessionGuard.rejections.length, 0);
  assert.equal(sessionGuard.armed, false);

  await overview();

  const expected = analysis.expectedRoster;

  // Test two different student identities per render profile.
  // Each scenario remounts the real classroom through its menu
  // while retaining the actual active analysis in the same SPA.

  for (const profile of ["retro", "hd"]) {
    for (const seatIndex of [0, 4]) {
      const student = expected[seatIndex];

      await begin(
        profile,
        "select-" + student.studentKey,
        expected
      );

      // Certified obstacle-free route to the front aisle.

      await moveToContact("KeyS", "wall", "rear-wall");
      await moveToContact("KeyA", "wall", "left-wall");
      await moveToContact("KeyW", "wall", "front-wall");

      if (seatIndex === 4) {
        await moveToContact(
          "KeyD", "teacher-desk", "teacher-desk"
        );
      }

      const mesh = active.scene.meshes.find(
        item => item.studentKey === student.studentKey
      );

      assert.ok(mesh);

      const target = {
        x: mesh.position.x,
        y: mesh.position.y + mesh.bounds.max.y - 0.15,
        z: mesh.position.z - 0.015
      };

      const aimed = await aim(
        student.studentKey + "-head", target
      );

      const ray = aimError(aimed, target);

      assert.ok(
        ray.distance < C.interactionDistance - 0.05,
        "STUDENT_TARGET_OUTSIDE_INTERACTION_RANGE"
      );

      assert.ok(Math.hypot(ray.yaw, ray.pitch) <= 0.004);

      const count = events(aimed).length;

      // Native E plus a genuine autorepeat event.
      // A successful selection must produce exactly one
      // student-inspect transition and release pointer lock.

      await key("KeyE", true);

      try {
        await request("Input.dispatchKeyEvent", {
          type: "rawKeyDown",
          key: "e",
          code: "KeyE",
          windowsVirtualKeyCode: 69,
          nativeVirtualKeyCode: 69,
          autoRepeat: true
        });
      } finally {
        await key("KeyE", false);
      }

      const inspecting = await wait(
        student.studentKey + ":INSPECTING",
        s =>
          s.mode === "INSPECTING_STUDENT" &&
          s.gameplay === "false" &&
          s.pointerLocked === false &&
          s.diagnostics?.interaction?.pointerLocked === false &&
          last(s).inspecting === true &&
          last(s).pointerLocked === false
      );

      assert.deepEqual(
        outcomesSince(inspecting, count),
        ["student-inspect"]
      );

      assert.deepEqual(last(inspecting).activeKeys, []);

      const observed = await hud();

      active.selection = {
        expectedStudentKey: student.studentKey,
        expectedLabel: student.displayLabel,
        observedLabel: observed.label ?? null,
        expectedRows: student.rows,
        observedRows: observed.rows ?? [],
        rayDistance: ray.distance,
        outcomes: outcomesSince(inspecting, count),
        verdict: "FAIL"
      };

      assert.deepEqual(observed, {
        count: 1,
        label: student.displayLabel,
        rows: student.rows
      });

      active.selection.verdict = "PASS";

      // Verify that gameplay stays frozen during inspection.

      const positionBefore = position(inspecting);
      const targetFrame = frame(inspecting) + 20;

      await key("KeyW", true);

      let held;

      try {
        held = await wait(
          "HUD_MOVEMENT_GUARD",
          s =>
            s.mode === "INSPECTING_STUDENT" &&
            s.pointerLocked === false &&
            frame(s) >= targetFrame
        );

        assert.ok(
          distance(position(held), positionBefore) <= EPS
        );

        assert.deepEqual(last(held).activeKeys, []);
      } finally {
        await key("KeyW", false);
      }

      assert.deepEqual(await hud(), observed);

      active.movementGuard = "PASS";

      await capture("student-hud");

      // Exercise both public dismissal paths.

      if (seatIndex === 0) {
        const dismissCount = events(await read()).length;

        await tap("Escape");

        const dismissed = await wait(
          "ESCAPE_DISMISSAL",
          s => s.mode === "PLAYING_UNLOCKED" &&
            s.pointerLocked === false &&
            s.gameplay === "false" &&
            last(s).inspecting === false
        );

        assert.equal(
          events(dismissed).slice(dismissCount).filter(
            event => event.kind === "inspection-dismissed"
          ).length,
          1
        );

        active.dismissal = {
          method: "Escape",
          verdict: "PASS"
        };

      } else {
        const point = await evaluate(`(() => {
          const button = document.querySelector(
            'button[aria-label="Close student intelligence"]'
          );

          if (!button || button.disabled) return null;

          const r = button.getBoundingClientRect();

          const x = r.left + r.width / 2;
          const y = r.top + r.height / 2;

          const hit = document.elementFromPoint(x, y);

          return hit && button.contains(hit)
            ? { x, y } : null;
        })()`);

        assert.ok(point);

        await click(point);

        await wait(
          "NATIVE_CLOSE_BUTTON_DISMISSAL",
          s => s.mode === "PLAYING_UNLOCKED" &&
            s.pointerLocked === false &&
            s.gameplay === "false" &&
            last(s).inspecting === false
        );

        active.dismissal = {
          method: "Close button",
          verdict: "PASS"
        };
      }

      assert.deepEqual(await hud(), { count: 0 });

      await capture("dismissed");

      await finishCase();
    }

    const profileResult = matrix.profiles.find(
      item => item.profile === profile
    );

    assert.equal(profileResult.scenarios.length, 3);

    assert.ok(profileResult.scenarios.every(
      item => item.verdict === "PASS"
    ));

    profileResult.verdict = "PASS";
  }

  assert.equal(sessionGuard.records.length, 1);
  assert.equal(sessionGuard.rejections.length, 0);
  assert.equal(sessionGuard.armed, false);

  assert.equal(
    await evaluate("performance.timeOrigin"), timeOrigin
  );
}
  await runRosterCases(createAnalysis, clickText, overview, sidebar);
}

  try {
    await runAimScenarios();

    matrix.verdict = "PASS";

    report.gates.rosterMatrix = "PASS";

    console.log("REAL_ROSTER_SCENARIOS=6/6_PASS");
    console.log("NATIVE_STUDENT_SELECTIONS=4/4_PASS");

  } catch (error) {
    matrix.failure = redact(error.message);

    if (active) active.failure = matrix.failure;

    throw error;

  } finally {
    sessionGuard.armed = false;

    try {
      assert.equal(await evaluate(
        "window.__llqa87eDSceneProbe?.dispose() ?? true"
      ), true);
    } catch (error) {
      recordError(error);
    }

    for (const code of [...pressed]) {
      try {
        await key(code, false);
      } catch (error) {
        recordError(error);
      }
    }
  }
}

  return await runMovementAcceptance(args);
}


async function browserAcceptance(origin) {
  browser = await launchChrome({
    executable,
    evidenceDir
  });

  const cdp = browser.client;

  report.browser.version = browser.browserVersion;

  const { targetId } = await cdp.request(
    "Target.createTarget",
    { url: "about:blank" }
  );

  const { sessionId } = await cdp.request(
    "Target.attachToTarget",
    { targetId, flatten: true }
  );

  const request = (method, params = {}) =>
    cdp.request(
      method,
      params,
      { sessionId, timeoutMs: 30000 }
    );

  const runtimeErrors = [];
  const interceptionErrors = [];
  const pending = new Set();

  let blockedExternal = 0;
  let blockedApi = 0;
  const transport = {
    websocketCount: 0,
    viteRequestCount: 0,
    builtScriptResponses: 0,
    webSockets: [],
    vitePaths: [],
    builtScripts: [],
    blockedExternalOrigins: []
  };

  function endpoint(value) {
    try {
      const url = new URL(value);

      if (!["http:", "https:", "ws:", "wss:"]
        .includes(url.protocol)) {
        return null;
      }

      return {
        origin: url.origin,
        path: redact(url.pathname).slice(0, 250)
      };
    } catch {
      return null;
    }
  }

  const blockedApiDetails = [];
  const runtimeErrorDetails = [];

  const sessionGuard = {
    expected: null,
    armed: false,
    activeCase: null,
    records: [],
    rejections: []
  };

  const allowedApi = new Set([
    "/api/demo-data",
    "/health",
    "/healthz"
  ]);

  function onEvent(event) {
    if (event.sessionId !== sessionId) return;

    if (event.method === "Network.webSocketCreated") {
      transport.websocketCount++;

      const item = endpoint(event.params?.url);

      if (item && transport.webSockets.length < 25) {
        transport.webSockets.push(item);
      }
    }

    if (event.method === "Network.requestWillBeSent") {
      const item = endpoint(event.params?.request?.url);

      if (
        item &&
        item.origin === origin &&
        /^\/(?:@vite\/|@react-refresh|@fs\/|node_modules\/\.vite\/|src\/)/.test(item.path)
      ) {
        transport.viteRequestCount++;

        if (transport.vitePaths.length < 25) {
          transport.vitePaths.push(item.path);
        }
      }
    }

    if (event.method === "Network.responseReceived") {
      const response = event.params?.response;
      const item = endpoint(response?.url);

      if (
        item &&
        item.origin === origin &&
        item.path.startsWith("/assets/") &&
        event.params?.type === "Script" &&
        response.status === 200
      ) {
        transport.builtScriptResponses++;

        if (transport.builtScripts.length < 25) {
          transport.builtScripts.push(item.path);
        }
      }
    }

    if (event.method === "Runtime.exceptionThrown") {
      runtimeErrors.push(
        event.params?.exceptionDetails?.text ??
        "Runtime exception"
      );

      const details = event.params?.exceptionDetails;

      if (runtimeErrorDetails.length < 25) {
        runtimeErrorDetails.push({
          text: redact(details?.text ?? ""),
          className: redact(
            details?.exception?.className ?? ""
          ),
          description: redact(
            details?.exception?.description ?? ""
          ).split(/\r?\n/)[0].slice(0, 500),
          lineNumber: details?.lineNumber ?? null,
          columnNumber: details?.columnNumber ?? null
        });
      }
    }

    if (
      event.method === "Network.responseReceived" ||
      event.method === "Network.loadingFinished" ||
      event.method === "Network.loadingFailed"
    ) {
      const record = sessionGuard.records.find(
        item => item.networkId === event.params?.requestId
      );

      if (record) {
        if (event.method === "Network.responseReceived") {
          record.status = event.params.response.status;
          record.mimeType = event.params.response.mimeType;
        }

        if (event.method === "Network.loadingFinished") {
          record.finished = true;
        }

        if (event.method === "Network.loadingFailed") {
          record.failed = true;
        }
      }
    }

    if (event.method !== "Fetch.requestPaused") {
      return;
    }

    const paused = event.params;

    const operation = (async () => {
      const url = new URL(paused.request.url);
      const method = paused.request.method;

      let block = url.origin !== origin;

      if (block) {
        blockedExternal++;

        if (transport.blockedExternalOrigins.length < 25) {
          transport.blockedExternalOrigins.push(url.origin);
        }
      } else if (
        analysisMode &&
        method === "POST" &&
        url.href === origin + "/api/analyze-stream" &&
        sessionGuard.armed === true &&
        sessionGuard.records.length < (rosterMode ? 1 : 2)
      ) {
        sessionGuard.armed = false;

        try {
          assert.ok(sessionGuard.expected);
          assert.ok(paused.networkId);

          let body = paused.request.postData;

          if (typeof body !== "string") {
            const observed = await request(
              "Network.getRequestPostData",
              { requestId: paused.networkId }
            );

            body = observed.postData;
          }

          assert.equal(typeof body, "string");

          assert.ok(body.length <= 1048576);

          const parsed = JSON.parse(body);

          assert.deepEqual(
            Object.keys(parsed).sort(),
            ["context", "submissions"]
          );

          // This is an exact comparison of the full payload,
          // not merely the server's demo fingerprint.

          assert.deepEqual(parsed, sessionGuard.expected);

          assert.equal(
            JSON.stringify(parsed).includes('"lessonBoardTitle"'),
            false
          );

          sessionGuard.records.push({
            name: sessionGuard.activeCase,
            method: "POST",
            path: "/api/analyze-stream",
            networkId: paused.networkId,
            exactCanonicalPayload: true,
            boardTitleKeyAbsent: true,
            submissionCount: parsed.submissions.length,
            requestSha256: createHash("sha256")
              .update(JSON.stringify(parsed))
              .digest("hex")
          });

        } catch {
          block = true;
          blockedApi++;

          sessionGuard.rejections.push({
            name: sessionGuard.activeCase,
            reason: "CANONICAL_DEMO_PAYLOAD_REJECTED"
          });
        }
      } else if (
        !["GET", "HEAD"].includes(method) ||
        (
          url.pathname.startsWith("/api/") &&
          !allowedApi.has(url.pathname)
        )
      ) {
        block = true;
        blockedApi++;

        if (blockedApiDetails.length < 25) {
          blockedApiDetails.push({
            method,
            path: redact(url.pathname).slice(0, 250)
          });
        }
      }

      if (block) {
        await request("Fetch.failRequest", {
          requestId: paused.requestId,
          errorReason: "BlockedByClient"
        });
      } else {
        await request("Fetch.continueRequest", {
          requestId: paused.requestId
        });
      }
    })().catch((error) => {
      interceptionErrors.push(
        redact(error.message)
      );
    });

    pending.add(operation);

    void operation.then(() => {
      pending.delete(operation);
    });
  }

  cdp.on("event", onEvent);

  try {
    await request("Page.enable");
    await request("Runtime.enable");
    await request("Network.enable", { maxPostDataSize: 1048576 });

    await request("Fetch.enable", {
      patterns: [
        {
          urlPattern: "http://*",
          requestStage: "Request"
        },
        {
          urlPattern: "https://*",
          requestStage: "Request"
        }
      ]
    });

    await request(
      "Emulation.setDeviceMetricsOverride",
      {
        width: 1280,
        height: 720,
        deviceScaleFactor: 1,
        mobile: false
      }
    );

    const navigation = await request(
      "Page.navigate",
      { url: `${origin}/` }
    );

    assert.ok(!navigation.errorText);

    async function evaluate(expression) {
      const result = await request(
        "Runtime.evaluate",
        {
          expression,
          awaitPromise: true,
          returnByValue: true
        }
      );

      if (result.exceptionDetails) {
        throw new Error(
          "APPLICATION_BROWSER_EVALUATION_FAILED"
        );
      }

      return result.result.value;
    }

    let dashboardReady = false;
    const deadline = Date.now() + 90000;

    while (Date.now() < deadline) {
      try {
        dashboardReady = await evaluate(`
          Array.from(document.querySelectorAll("h1"))
            .some((node) =>
              node.innerText.trim() ===
                "Formative Assessment & Misconception Diagnosis" &&
              node.getClientRects().length > 0
            )
        `);

        if (dashboardReady) break;
      } catch (error) {
        if (
          !/context.*destroyed|cannot find context|target navigated/i
            .test(error.message)
        ) {
          throw error;
        }
      }

      await sleep(200);
    }

    assert.equal(dashboardReady, true);

    report.gates.dashboard = "PASS";

    console.log("ACTUAL_DASHBOARD_RENDERED=PASS");

    const result = await evaluate(`
      (async () => {
        const health = await fetch("/health", {
          signal: AbortSignal.timeout(10000)
        });

        const demo = await fetch("/api/demo-data", {
          signal: AbortSignal.timeout(10000)
        });

        const healthBody = await health.json();
        const demoBody = await demo.json();

        return {
          origin: location.origin,
          healthStatus: health.status,
          service: healthBody.service,
          environment: healthBody.environment,
          provider: healthBody.privacyProvider,
          demoStatus: demo.status,
          hasContext: Boolean(demoBody.context),
          submissions: Array.isArray(demoBody.submissions)
            ? demoBody.submissions.length
            : -1
        };
      })()
    `);

    assert.equal(result.origin, origin);
    assert.equal(result.healthStatus, 200);
    assert.equal(result.service, "LotusLearn AI");
    assert.equal(result.environment, "test");
    assert.equal(result.provider, "deterministic");
    assert.equal(result.demoStatus, 200);
    assert.equal(result.hasContext, true);
    assert.equal(result.submissions, 12);

    report.browser.api = result;

    console.log("BROWSER_REAL_HEALTH_API=PASS");
    console.log("BROWSER_REAL_DEMO_API=PASS");
    console.log("DEMO_SUBMISSIONS=12");

    const image = await request(
      "Page.captureScreenshot",
      {
        format: "png",
        fromSurface: true,
        captureBeyondViewport: false
      }
    );

    const png = Buffer.from(image.data, "base64");

    assert.ok(png.length > 1000);

    assert.equal(
      png.subarray(0, 8).toString("hex"),
      "89504e470d0a1a0a"
    );

    assert.equal(
      png.subarray(12, 16).toString("ascii"),
      "IHDR"
    );

    assert.equal(png.readUInt32BE(16), 1280);
    assert.equal(png.readUInt32BE(20), 720);

    const screenshot = join(
      evidenceDir,
      "lotuslearn-dashboard.png"
    );

    await writeFile(screenshot, png, {
      flag: "wx"
    });

    report.browser.screenshot = {
      path: screenshot,
      width: 1280,
      height: 720,
      bytes: png.length,
      sha256: createHash("sha256")
        .update(png)
        .digest("hex")
    };

    if (qaMode === "--native-input-matrix") {
      await runQa87ENativeInput({
        request,
        evaluate,
        origin,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }
  
          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
      assert.equal(report.gates.nativeInputMatrix, "PASS");
    }

    if (qaMode === "--movement-matrix") {
      await runQa87EMovement({
        request,
        evaluate,
        origin,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }
  
          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
      assert.equal(report.gates.movementMatrix, "PASS");
    }

    if (qaMode === "--aim-interaction-matrix") {
      await runQa87EAim({
        request,
        evaluate,
        origin,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }
  
          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
      assert.equal(report.gates.aimInteractionMatrix, "PASS");
    }

    if (qaMode === "--roster-matrix") {
      await runQa87ERoster({
          sessionGuard,
        request,
        evaluate,
        origin,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }
  
          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
      assert.equal(report.gates.rosterMatrix, "PASS");
      assert.equal(report.gates.loopbackIngress, "PASS");
      assert.equal(report.gates.isolatedAnalysisNetwork, "PASS");
      assert.equal(sessionGuard.records.length, 1);
      assert.equal(sessionGuard.rejections.length, 0);
      assert.equal(sessionGuard.armed, false);
    }

    if (sessionMode) {
      await runSessionPrivacy({
        request,
        evaluate,
        origin,
        sessionGuard,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }

          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
    }

    if (qaMode === "--dynamic-component-matrix") {
      await runC2({
        request,
        evaluate,
        origin,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }

          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
    }

    if (qaMode === "--lesson-board-matrix") {
      await runLessonBoardMatrix({ request, evaluate, origin,
        verifySafety: async () => {
          for (let i=0; i<20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }
          assert.equal(pending.size,0,"LESSON_BOARD_PENDING_INTERCEPTIONS");
          assert.equal(runtimeErrors.length,0,"LESSON_BOARD_RUNTIME_ERRORS");
          assert.equal(interceptionErrors.length,0,"LESSON_BOARD_INTERCEPTION_ERRORS");
          assert.equal(blockedApi,0,"LESSON_BOARD_BLOCKED_API");
          assert.equal(transport.websocketCount,0,"LESSON_BOARD_WEBSOCKETS");
          assert.equal(transport.viteRequestCount,0,"LESSON_BOARD_VITE_REQUESTS");
        }
      });
    }

    await Promise.all([...pending]);
    await sleep(200);

    report.browser.assertionSnapshot = {
      runtimeErrorCount: runtimeErrors.length,
      interceptionErrorCount: interceptionErrors.length,
      blockedApiCount: blockedApi,
      pendingInterceptions: pending.size
    };

    assert.equal(
      runtimeErrors.length, 0,
      "BROWSER_RUNTIME_EXCEPTION_COUNT"
    );

    assert.equal(
      interceptionErrors.length, 0,
      "BROWSER_INTERCEPTION_ERROR_COUNT"
    );

    assert.equal(
      blockedApi, 0,
      "BROWSER_BLOCKED_API_REQUEST_COUNT"
    );

    assert.equal(
      transport.websocketCount, 0,
      "UNEXPECTED_BROWSER_WEBSOCKET"
    );

    assert.equal(
      transport.viteRequestCount, 0,
      "UNEXPECTED_VITE_DEV_REQUEST"
    );

    assert.ok(
      transport.builtScriptResponses > 0,
      "BUILT_FRONTEND_SCRIPT_NOT_OBSERVED"
    );

    report.gates.staticBrowserTransport = "PASS";

    await cdp.request(
      "Target.closeTarget",
      { targetId }
    );

    report.browser.runtimeErrors = runtimeErrors;
    report.browser.interceptionErrors = interceptionErrors;
    report.browser.blockedExternalRequests = blockedExternal;
    report.browser.blockedApiRequests = blockedApi;

    report.gates.browserAcceptance = "PASS";

    console.log("REAL_BROWSER_ACCEPTANCE=PASS");
    console.log("BROWSER_RUNTIME_ERRORS=0");
    console.log(`BLOCKED_EXTERNAL_REQUESTS=${blockedExternal}`);

  } finally {
    report.browser.transport = transport;

    report.browser.diagnostics = {
      runtimeErrorCount: runtimeErrors.length,
      interceptionErrorCount: interceptionErrors.length,
      blockedApiCount: blockedApi,
      blockedExternalCount: blockedExternal,
      pendingInterceptions: pending.size,
      runtimeErrors: runtimeErrors.map(redact),
      runtimeErrorDetails,
      interceptionErrors: interceptionErrors.map(redact),
      blockedApiDetails
    };

    cdp.off("event", onEvent);
  }
}

// STEP 87F: isolated permanent acceptance paths.

const c1Guard = {
  armed: false,
  release: false,
  abort: false,
  attempts: 0,
  record: null,
  records: [],
  rejections: [],
  studentKey: null,
  approvedAt: null
};

const c1Proof = {
  scope: "NATIVE_FAILURE_RETRY_OWNED_QA_DATABASE",
  verdict: "FAIL",
  stage: "INITIAL",
  privacy: [],
  selections: [],
  databaseReads: [],
  analysisAssociation: "NOT_CERTIFIED"
};

if (interventionMode) {
  report.teacherInterventionC1 = c1Proof;
}

let c1ReadRows = null;

function c1ValidateWire(payload, approved) {
  assert.deepEqual(
    Object.keys(payload).sort(),
    [
      "actionType", "createdAt", "interventionKey",
      "provenance", "studentKey"
    ]
  );

  assert.equal(payload.studentKey, approved.studentKey);
  assert.equal(payload.actionType, "probe_understanding");

  assert.match(
    payload.interventionKey,
    /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
  );

  assert.equal(
    new Date(payload.createdAt).toISOString(),
    payload.createdAt
  );

  assert.ok(
    Date.parse(payload.createdAt) >= approved.approvedAt - 2000 &&
    Date.parse(payload.createdAt) <= Date.now() + 2000
  );

  assert.equal(typeof approved.analysisKey, "string");
  assert.ok(approved.analysisKey.length > 0);

  assert.deepEqual(
    payload.provenance,
    {
      source: "classroom-world",
      analysisKey: approved.analysisKey
    }
  );
}

function c1MatchRecord(observed, wire) {
  assert.ok(observed && typeof observed === "object");

  assert.equal(observed.interventionKey, wire.interventionKey);
  assert.equal(observed.studentKey, wire.studentKey);
  assert.equal(observed.actionType, wire.actionType);

  assert.equal(
    new Date(observed.createdAt).toISOString(),
    wire.createdAt
  );

  assert.deepEqual(observed.provenance, wire.provenance);

  // The current UI sends no analysisKey.
  assert.equal(
    observed.analysisKey,
    wire.provenance.analysisKey
  );
}

async function run87FInterventionRoster(args) {
  assert.equal(interventionMode, true);
const movementGeometry = {"room":{"width":7.2,"depth":8.8,"wallThickness":0.16},"radius":0.35,"centerBounds":{"minX":-3.15,"maxX":3.15,"minZ":-3.9500000000000006,"maxZ":3.9500000000000006},"obstacles":[{"id":"desk:elite-desk-1-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":-2.98,"maxZ":-1.52},{"id":"desk:elite-desk-1-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":-2.98,"maxZ":-1.52},{"id":"desk:elite-desk-1-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":-2.98,"maxZ":-1.52},{"id":"desk:elite-desk-2-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":-1.8599999999999999,"maxZ":-0.3999999999999999},{"id":"desk:elite-desk-2-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":-1.8599999999999999,"maxZ":-0.3999999999999999},{"id":"desk:elite-desk-2-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":-1.8599999999999999,"maxZ":-0.3999999999999999},{"id":"desk:elite-desk-3-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":-0.7399999999999998,"maxZ":0.7200000000000002},{"id":"desk:elite-desk-3-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":-0.7399999999999998,"maxZ":0.7200000000000002},{"id":"desk:elite-desk-3-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":-0.7399999999999998,"maxZ":0.7200000000000002},{"id":"desk:elite-desk-4-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":0.38000000000000034,"maxZ":1.8400000000000003},{"id":"desk:elite-desk-4-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":0.38000000000000034,"maxZ":1.8400000000000003},{"id":"desk:elite-desk-4-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":0.38000000000000034,"maxZ":1.8400000000000003},{"id":"desk:elite-desk-5-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":1.5000000000000004,"maxZ":2.9600000000000004},{"id":"desk:elite-desk-5-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":1.5000000000000004,"maxZ":2.9600000000000004},{"id":"desk:elite-desk-5-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":1.5000000000000004,"maxZ":2.9600000000000004},{"id":"chair:elite:0","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:1","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:2","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:3","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:4","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:5","kind":"chair","minX":1.815,"maxX":2.945,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:6","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:7","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:8","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:9","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:10","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:11","kind":"chair","minX":1.815,"maxX":2.945,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:12","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:13","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:14","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:15","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:16","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:17","kind":"chair","minX":1.815,"maxX":2.945,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:18","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:19","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:20","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:21","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:22","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:23","kind":"chair","minX":1.815,"maxX":2.945,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:24","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:25","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:26","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:27","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:28","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:29","kind":"chair","minX":1.815,"maxX":2.945,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"teacher-desk","kind":"teacher-desk","minX":1.1999999999999997,"maxX":3.1,"minZ":-4.165,"maxZ":-2.915}],"authority":[{"file":"src/components/classroomWorld/eliteClassroomGeometry.js","sha256":"ae13734bb1b424b5ffef890629ddb45000dc0366391ab5676e9c5e50b519d186"},{"file":"src/components/classroomWorld/eliteClassroomSeating.js","sha256":"2d2847f89723d1e3539479f022c9ec9d42fccadcb110ddd7546bd83f542c7b75"},{"file":"src/components/classroomWorld/eliteClassroomDeskObstacles.js","sha256":"e44a925aac07ccacbf5e29e04d49ef4b1e163a11df79004a1d78424eac499a1f"},{"file":"src/components/classroomWorld/playerCollision.js","sha256":"d184953b72b5aa9b06f903be4ef9dc9f393e7c755f1fdf8ab61fd196d849cfd2"}]};

const aimContract = {"interactionDistance":2.5,"pointerSpeed":0.7,"radiansPerMousePixel":0.0014,"minPitch":-0.6981317007977318,"maxPitch":0.5235987755982988,"hdHeadphones":"unavailable","door":{"x":3.5425,"y":1.65,"z":2.7,"minY":0,"maxY":2.16,"minZ":2.185,"maxZ":3.2150000000000003},"headphoneTarget":{"x":2.45,"y":0.9575,"z":-3.5},"deskReturnTarget":{"x":2.15,"y":0.7875,"z":-3.54},"authority":[{"file":"src/components/classroomWorld/EliteClassroomPreviewWorld.jsx","sha256":"bf3bdcff2827266272fcd6695a7f2da2c3ca21e67a8e25f2ff0da7e91eddffd3"},{"file":"src/components/classroomWorld/eliteClassroomDoorInteraction.js","sha256":"5e63ef513bb9547312b1470522ebd1a34e8d87e0388512e36d8f49a3c1748e32"},{"file":"src/components/classroomWorld/eliteClassroomHeadphoneInteraction.js","sha256":"cebf51973ceacfbe0c26ddc8222d822a98aefa58acb12f64c0a6ebd222933890"},{"file":"src/components/classroomWorld/eliteClassroomFurnitureV1.js","sha256":"e8af85ef0352c32e38218ae69d1d7b9033885cce4956101551d8fd8a4199bc38"},{"file":"src/components/classroomWorld/eliteClassroomRuntimePreview.js","sha256":"941e8fbd748a1ff4900713773720a72e9a3cdd83d38a8f58cf826e7689400610"},{"file":"src/components/classroomWorld/eliteClassroomInteriorFidelity.js","sha256":"303a43462dda657f5943d3a92dc6d8e5077e38a73de2a88b8fb8de6c845a6c5a"},{"file":"src/components/classroomWorld/classroomWorldContract.js","sha256":"fab6600cb093caf3960706c6b35ae2df581e09fb6234cbb170fad0a69d884575"}]};

const rosterModules = {
  bridge: new URL("../../../src/components/classroomWorld/studentIntelligenceBridge.js", import.meta.url).href,
  roster: new URL("../../../src/components/classroomWorld/studentRoster.js", import.meta.url).href,
  contract: new URL("../../../src/components/classroomWorld/studentIntelligenceContract.js", import.meta.url).href,
  presentation: new URL("../../../src/components/classroomWorld/classroomStudentHudPresentation.js", import.meta.url).href,
};

const rosterSeatContract = {"rows":5,"seatsPerRow":6,"totalSeats":30,"totalDesks":15,"bounds":{"minX":-3.15,"maxX":3.15,"minZ":-3.9500000000000006,"maxZ":3.9500000000000006},"seats":[{"seatIndex":0,"row":1,"column":1,"deskSeat":{"x":-2.38,"y":0,"z":-2.25},"studentAnchor":{"x":-2.38,"y":0,"z":-1.74}},{"seatIndex":1,"row":1,"column":2,"deskSeat":{"x":-1.7199999999999998,"y":0,"z":-2.25},"studentAnchor":{"x":-1.7199999999999998,"y":0,"z":-1.74}},{"seatIndex":2,"row":1,"column":3,"deskSeat":{"x":-0.33,"y":0,"z":-2.25},"studentAnchor":{"x":-0.33,"y":0,"z":-1.74}},{"seatIndex":3,"row":1,"column":4,"deskSeat":{"x":0.33,"y":0,"z":-2.25},"studentAnchor":{"x":0.33,"y":0,"z":-1.74}},{"seatIndex":4,"row":1,"column":5,"deskSeat":{"x":1.7199999999999998,"y":0,"z":-2.25},"studentAnchor":{"x":1.7199999999999998,"y":0,"z":-1.74}},{"seatIndex":5,"row":1,"column":6,"deskSeat":{"x":2.38,"y":0,"z":-2.25},"studentAnchor":{"x":2.38,"y":0,"z":-1.74}},{"seatIndex":6,"row":2,"column":1,"deskSeat":{"x":-2.38,"y":0,"z":-1.13},"studentAnchor":{"x":-2.38,"y":0,"z":-0.6199999999999999}},{"seatIndex":7,"row":2,"column":2,"deskSeat":{"x":-1.7199999999999998,"y":0,"z":-1.13},"studentAnchor":{"x":-1.7199999999999998,"y":0,"z":-0.6199999999999999}},{"seatIndex":8,"row":2,"column":3,"deskSeat":{"x":-0.33,"y":0,"z":-1.13},"studentAnchor":{"x":-0.33,"y":0,"z":-0.6199999999999999}},{"seatIndex":9,"row":2,"column":4,"deskSeat":{"x":0.33,"y":0,"z":-1.13},"studentAnchor":{"x":0.33,"y":0,"z":-0.6199999999999999}},{"seatIndex":10,"row":2,"column":5,"deskSeat":{"x":1.7199999999999998,"y":0,"z":-1.13},"studentAnchor":{"x":1.7199999999999998,"y":0,"z":-0.6199999999999999}},{"seatIndex":11,"row":2,"column":6,"deskSeat":{"x":2.38,"y":0,"z":-1.13},"studentAnchor":{"x":2.38,"y":0,"z":-0.6199999999999999}},{"seatIndex":12,"row":3,"column":1,"deskSeat":{"x":-2.38,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":-2.38,"y":0,"z":0.5000000000000002}},{"seatIndex":13,"row":3,"column":2,"deskSeat":{"x":-1.7199999999999998,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":-1.7199999999999998,"y":0,"z":0.5000000000000002}},{"seatIndex":14,"row":3,"column":3,"deskSeat":{"x":-0.33,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":-0.33,"y":0,"z":0.5000000000000002}},{"seatIndex":15,"row":3,"column":4,"deskSeat":{"x":0.33,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":0.33,"y":0,"z":0.5000000000000002}},{"seatIndex":16,"row":3,"column":5,"deskSeat":{"x":1.7199999999999998,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":1.7199999999999998,"y":0,"z":0.5000000000000002}},{"seatIndex":17,"row":3,"column":6,"deskSeat":{"x":2.38,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":2.38,"y":0,"z":0.5000000000000002}},{"seatIndex":18,"row":4,"column":1,"deskSeat":{"x":-2.38,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":-2.38,"y":0,"z":1.6200000000000003}},{"seatIndex":19,"row":4,"column":2,"deskSeat":{"x":-1.7199999999999998,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":-1.7199999999999998,"y":0,"z":1.6200000000000003}},{"seatIndex":20,"row":4,"column":3,"deskSeat":{"x":-0.33,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":-0.33,"y":0,"z":1.6200000000000003}},{"seatIndex":21,"row":4,"column":4,"deskSeat":{"x":0.33,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":0.33,"y":0,"z":1.6200000000000003}},{"seatIndex":22,"row":4,"column":5,"deskSeat":{"x":1.7199999999999998,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":1.7199999999999998,"y":0,"z":1.6200000000000003}},{"seatIndex":23,"row":4,"column":6,"deskSeat":{"x":2.38,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":2.38,"y":0,"z":1.6200000000000003}},{"seatIndex":24,"row":5,"column":1,"deskSeat":{"x":-2.38,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":-2.38,"y":0,"z":2.74}},{"seatIndex":25,"row":5,"column":2,"deskSeat":{"x":-1.7199999999999998,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":-1.7199999999999998,"y":0,"z":2.74}},{"seatIndex":26,"row":5,"column":3,"deskSeat":{"x":-0.33,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":-0.33,"y":0,"z":2.74}},{"seatIndex":27,"row":5,"column":4,"deskSeat":{"x":0.33,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":0.33,"y":0,"z":2.74}},{"seatIndex":28,"row":5,"column":5,"deskSeat":{"x":1.7199999999999998,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":1.7199999999999998,"y":0,"z":2.74}},{"seatIndex":29,"row":5,"column":6,"deskSeat":{"x":2.38,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":2.38,"y":0,"z":2.74}}],"desks":[{"id":"elite-desk-1-1","seatIndices":[0,1],"minX":-2.65,"maxX":-1.4499999999999997,"minZ":-2.63,"maxZ":-1.87},{"id":"elite-desk-1-2","seatIndices":[2,3],"minX":-0.6,"maxX":0.6,"minZ":-2.63,"maxZ":-1.87},{"id":"elite-desk-1-3","seatIndices":[4,5],"minX":1.4499999999999997,"maxX":2.65,"minZ":-2.63,"maxZ":-1.87},{"id":"elite-desk-2-1","seatIndices":[6,7],"minX":-2.65,"maxX":-1.4499999999999997,"minZ":-1.5099999999999998,"maxZ":-0.7499999999999999},{"id":"elite-desk-2-2","seatIndices":[8,9],"minX":-0.6,"maxX":0.6,"minZ":-1.5099999999999998,"maxZ":-0.7499999999999999},{"id":"elite-desk-2-3","seatIndices":[10,11],"minX":1.4499999999999997,"maxX":2.65,"minZ":-1.5099999999999998,"maxZ":-0.7499999999999999},{"id":"elite-desk-3-1","seatIndices":[12,13],"minX":-2.65,"maxX":-1.4499999999999997,"minZ":-0.3899999999999998,"maxZ":0.3700000000000002},{"id":"elite-desk-3-2","seatIndices":[14,15],"minX":-0.6,"maxX":0.6,"minZ":-0.3899999999999998,"maxZ":0.3700000000000002},{"id":"elite-desk-3-3","seatIndices":[16,17],"minX":1.4499999999999997,"maxX":2.65,"minZ":-0.3899999999999998,"maxZ":0.3700000000000002},{"id":"elite-desk-4-1","seatIndices":[18,19],"minX":-2.65,"maxX":-1.4499999999999997,"minZ":0.7300000000000003,"maxZ":1.4900000000000002},{"id":"elite-desk-4-2","seatIndices":[20,21],"minX":-0.6,"maxX":0.6,"minZ":0.7300000000000003,"maxZ":1.4900000000000002},{"id":"elite-desk-4-3","seatIndices":[22,23],"minX":1.4499999999999997,"maxX":2.65,"minZ":0.7300000000000003,"maxZ":1.4900000000000002},{"id":"elite-desk-5-1","seatIndices":[24,25],"minX":-2.65,"maxX":-1.4499999999999997,"minZ":1.8500000000000005,"maxZ":2.6100000000000003},{"id":"elite-desk-5-2","seatIndices":[26,27],"minX":-0.6,"maxX":0.6,"minZ":1.8500000000000005,"maxZ":2.6100000000000003},{"id":"elite-desk-5-3","seatIndices":[28,29],"minX":1.4499999999999997,"maxX":2.65,"minZ":1.8500000000000005,"maxZ":2.6100000000000003}]};

function installRosterSceneProbe() {
  "use strict";

  const key = "__llqa87eDSceneProbe";

  if (Object.prototype.hasOwnProperty.call(window, key)) {
    throw new Error("ROSTER_PROBE_ALREADY_INSTALLED");
  }

  const descriptor =
    Object.getOwnPropertyDescriptor(Array.prototype, "push");

  const original = descriptor.value;

  let boardRef = null;
  let ambiguous = false;
  let observationErrors = 0;
  let restored = false;
  let disposed = false;

  function observedPush(...args) {
    const result = Reflect.apply(original, this, args);

    try {
      if (args.length === 1) {
        const object = args[0];

        if (
          object &&
          typeof object === "object" &&
          Object.getOwnPropertyDescriptor(object, "name")
            ?.value === "elite-blackboard" &&
          object.isMesh === true
        ) {
          const previous = boardRef?.deref();

          if (previous && previous !== object) {
            ambiguous = true;
          }

          boardRef = new WeakRef(object);
        }
      }
    } catch {
      observationErrors++;
    }

    return result;
  }

  const observedDescriptor = {
    ...descriptor,
    value: observedPush
  };

  function matchesDescriptor(actual, expected) {
    return Boolean(
      actual &&
      Object.prototype.hasOwnProperty.call(actual, "value") &&
      actual.value === expected.value &&
      actual.writable === expected.writable &&
      actual.enumerable === expected.enumerable &&
      actual.configurable === expected.configurable
    );
  }

  function pushMatches(expected) {
    return matchesDescriptor(
      Object.getOwnPropertyDescriptor(Array.prototype, "push"),
      expected
    );
  }

  function restore() {
    if (restored) return true;

    if (!pushMatches(observedDescriptor)) {
      throw new Error("PUSH_OBSERVER_OWNERSHIP_CHANGED");
    }

    Object.defineProperty(
      Array.prototype, "push", descriptor
    );

    if (!pushMatches(descriptor)) {
      throw new Error("PUSH_OBSERVER_RESTORE_NOT_VERIFIED");
    }

    restored = true;

    return true;
  }

  function snapshot(stopCapture = false) {
    if (stopCapture) restore();

    const board = boardRef?.deref();

    let root = board;

    while (root?.parent) {
      root = root.parent;
    }

    if (!root?.isScene) {
      return {
        attached: false,
        restored,
        ambiguous,
        observationErrors,
        meshes: []
      };
    }

    const visible = new Set();

    root.traverseVisible(object => {
      if (object.name === "elite-seated-student") {
        visible.add(object);
      }
    });

    const meshes = [];

    let boardCount = 0;

    root.traverse(object => {
      if (object.name === "elite-blackboard") {
        boardCount++;
      }

      if (object.name !== "elite-seated-student") return;

      const p = object.position;
      const box = object.geometry?.boundingBox;

      meshes.push({
        studentKey: object.userData?.studentKey ?? null,
        displayLabel: object.userData?.displayLabel ?? null,
        isMesh: object.isMesh === true,
        parentScene: object.parent === root,
        visible: visible.has(object),
        position: {
          x: p.x, y: p.y, z: p.z
        },
        bounds: box ? {
          min: {
            x: box.min.x,
            y: box.min.y,
            z: box.min.z
          },
          max: {
            x: box.max.x,
            y: box.max.y,
            z: box.max.z
          }
        } : null
      });
    });

    meshes.sort((a, b) =>
      String(a.studentKey).localeCompare(String(b.studentKey))
    );

    return {
      attached: true,
      restored,
      ambiguous,
      observationErrors,
      boardCount,
      meshes
    };
  }

  const observer = Object.freeze({
    snapshot,
    dispose() {
      if (disposed) return true;

      const ok = restore();

      boardRef = null;

      const installed = Object.getOwnPropertyDescriptor(window, key);

      if (installed) {
        if (!matchesDescriptor(installed, observerDescriptor)) {
          throw new Error("ROSTER_PROBE_PROPERTY_OWNERSHIP_CHANGED");
        }

        if (!Reflect.deleteProperty(window, key) ||
            Object.getOwnPropertyDescriptor(window, key)) {
          throw new Error("ROSTER_PROBE_PROPERTY_DISPOSAL_NOT_VERIFIED");
        }
      }

      disposed = true;

      return ok;
    }
  });

  const observerDescriptor = {
    configurable: true,
    enumerable: false,
    writable: false,
    value: observer
  };

  try {
    Object.defineProperty(
      Array.prototype, "push", observedDescriptor
    );

    Object.defineProperty(window, key, observerDescriptor);

    if (!pushMatches(observedDescriptor)) {
      throw new Error("PUSH_OBSERVER_INSTALLATION_NOT_VERIFIED");
    }

    if (!matchesDescriptor(
      Object.getOwnPropertyDescriptor(window, key),
      observerDescriptor
    )) {
      throw new Error("ROSTER_PROBE_PROPERTY_INSTALLATION_NOT_VERIFIED");
    }
  } catch (installationError) {
    let rollbackErrors = [];

    try {
      if (!pushMatches(descriptor)) restore();
    } catch (rollbackError) {
      rollbackErrors = [...rollbackErrors, rollbackError];
    }

    boardRef = null;

    try {
      const installed = Object.getOwnPropertyDescriptor(window, key);

      if (installed) {
        if (!matchesDescriptor(installed, observerDescriptor)) {
          throw new Error("ROSTER_PROBE_PROPERTY_OWNERSHIP_CHANGED");
        }

        if (!Reflect.deleteProperty(window, key) ||
            Object.getOwnPropertyDescriptor(window, key)) {
          throw new Error("ROSTER_PROBE_PROPERTY_ROLLBACK_NOT_VERIFIED");
        }
      }
    } catch (rollbackError) {
      rollbackErrors = [...rollbackErrors, rollbackError];
    }

    if (rollbackErrors.length > 0) {
      throw new AggregateError(
        [installationError, ...rollbackErrors],
        "ROSTER_PROBE_INSTALLATION_AND_ROLLBACK_FAILED"
      );
    }

    throw installationError;
  }

  return true;
}

async function deriveExpectedRoster(result) {
  const {
    createStudentIntelligenceBridge
  } = await import(rosterModules.bridge);

  const {
    createDynamicStudentRoster
  } = await import(rosterModules.roster);

  const {
    ALLOWED_FIELDS
  } = await import(rosterModules.contract);

  const {
    formatStudentHudLabel,
    formatStudentHudValue
  } = await import(rosterModules.presentation);

  const store = createStudentIntelligenceBridge({
    observations: result.studentObservations,
    misconceptionClusters: result.misconceptionClusters ?? [],
    interventions: result.interventions ?? [],
    analysisVersion: String(
      result.analysisVersion ??
      result.version ??
      "lotuslearn-analysis"
    ),
    sourceType: String(
      result.sourceType ??
      result.context?.sourceType ??
      "lotuslearn-analysis"
    )
  });

  const roster = createDynamicStudentRoster(store);

  assert.equal(roster.length, 12);

  const expected = roster.map((student, index) => {
    const ordinal = String(index + 1).padStart(2, "0");

    assert.equal(student.studentKey, "student-" + ordinal);
    assert.equal(student.displayLabel, "Student " + ordinal);
    assert.equal(student.seatIndex, index);

    const record = store.requireStudent(student.studentKey);

    const rows = ALLOWED_FIELDS
      .filter(field =>
        field !== "studentKey" &&
        field !== "safeLabel"
      )
      .map(field => ({
        label: formatStudentHudLabel(field),
        value: formatStudentHudValue(record[field], field)
      }));

    assert.equal(rows.length, 7);

    return {
      studentKey: student.studentKey,
      displayLabel: student.displayLabel,
      seatIndex: index,
      position: rosterSeatContract.seats[index].studentAnchor,
      rows
    };
  });

  return expected;
}

async function runMovementAcceptance({
  request, evaluate, origin, verifySafety, sessionGuard
}) {
  const G = movementGeometry;
  const B = G.centerBounds;
  const EPS = 0.0001;

  const matrix = report.browser.rosterMatrix = {
    scope: "REAL_APPLICATION_NATIVE_CDP_ROSTER_SELECTION",
    geometry: {
      room: G.room,
      radius: G.radius,
      bounds: B,
      colliderCount: G.obstacles.length
    },
    profiles: [],
    verdict: "FAIL"
  };

  const keys = {
    KeyW: ["w", 87],
    KeyA: ["a", 65],
    KeyS: ["s", 83],
    KeyD: ["d", 68],
    Escape: ["Escape", 27],
    KeyE: ["e", 69]
  };

  const directions = {
    KeyW: ["z", -1, "minZ", "front-wall"],
    KeyS: ["z", 1, "maxZ", "rear-wall"],
    KeyA: ["x", -1, "minX", "left-wall"],
    KeyD: ["x", 1, "maxX", "right-wall"]
  };

  const pressed = new Set();

  let active = null;

  async function key(code, down) {
    const spec = keys[code];
    assert.ok(spec);

    if (down) pressed.add(code);

    await request("Input.dispatchKeyEvent", {
      type: down ? "rawKeyDown" : "keyUp",
      key: spec[0],
      code,
      windowsVirtualKeyCode: spec[1],
      nativeVirtualKeyCode: spec[1],
      autoRepeat: false
    });

    if (!down) pressed.delete(code);
  }

  async function tap(code) {
    await key(code, true);
    await key(code, false);
  }

  async function read() {
    return evaluate(`(() => {
      const world = document.querySelector(
        'section.cw-world[data-elite-preview="true"]'
      );

      const canvas = world?.querySelector(
        'canvas[data-elite-render-profile]'
      );

      let snapshot = null;

      const receive = event => {
        snapshot = event.detail;
      };

      const name =
        "lotuslearn:classroom-runtime-acceptance-snapshot";

      window.addEventListener(name, receive);

      try {
        window.dispatchEvent(new Event(
          "lotuslearn:classroom-runtime-acceptance-request"
        ));
      } finally {
        window.removeEventListener(name, receive);
      }

      return {
        url: location.href,
        world: !!world,
        profile: canvas?.dataset.eliteRenderProfile ?? null,
        mode: world?.dataset.interactionMode ?? null,
        gameplay: world?.dataset.gameplayActive ?? null,
        pointerLocked: !!document.pointerLockElement,
        status: world?.querySelector('[role="status"]')
          ?.innerText ?? "",
        diagnostics: snapshot
      };
    })()`);
  }

  function input(s) {
    return s?.diagnostics?.runtime?.inputTrace;
  }

  function events(s) {
    const t = input(s);

    assert.ok(t && Array.isArray(t.events));
    assert.ok(t.events.length > 0);
    assert.equal(t.captureErrors, 0);
    assert.equal(t.capacityReached, false);

    return t.events;
  }

  function last(s) {
    return events(s).at(-1).state;
  }

  function position(s) {
    return last(s).camera.position;
  }

  function frame(s) {
    return s?.diagnostics?.runtime?.frameCount ?? 0;
  }

  function distance(a, b) {
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  function locked(s) {
    return s.pointerLocked === true &&
      s.mode === "PLAYING_LOCKED" &&
      s.gameplay === "true" &&
      s.diagnostics?.interaction?.pointerLocked === true;
  }

  function validatePoint(p) {
    assert.ok([p.x, p.y, p.z].every(Number.isFinite));

    assert.ok(Math.abs(p.y - 1.65) <= EPS,
      "CAMERA_HEIGHT_CHANGED");

    assert.ok(
      p.x >= B.minX - EPS &&
      p.x <= B.maxX + EPS &&
      p.z >= B.minZ - EPS &&
      p.z <= B.maxZ + EPS,
      "CAMERA_OUTSIDE_PLAYABLE_BOUNDS"
    );

    for (const box of G.obstacles) {
      const inside =
        p.x > box.minX + EPS &&
        p.x < box.maxX - EPS &&
        p.z > box.minZ + EPS &&
        p.z < box.maxZ - EPS;

      assert.equal(inside, false,
        "SAMPLED_CAMERA_INSIDE_COLLIDER:" + box.id);
    }
  }

  function validateTrace(s) {
    for (const event of events(s)) {
      validatePoint(event.state.camera.position);
    }
  }

  async function wait(label, predicate, budget = 90000) {
    const deadline = Date.now() + budget;

    while (Date.now() < deadline) {
      let state;

      try {
        state = await read();
      } catch (error) {
        if (
          !/context.*destroyed|cannot find context|target navigated/i
            .test(error.message)
        ) throw error;

        await sleep(200);
        continue;
      }

      if (active) {
        active.lastObserved = {
          profile: state.profile,
          mode: state.mode,
          status: state.status,
          pointerLocked: state.pointerLocked,
          frame: frame(state),
          traceCount: input(state)?.eventCount,
          tail: input(state)?.events?.slice(-3)
        };
      }

      if (predicate(state)) return state;

      await sleep(200);
    }

    throw new Error("MOVEMENT_TIMEOUT:" + label);
  }

  async function click(p) {
    assert.ok(p && Number.isFinite(p.x) && Number.isFinite(p.y));

    await request("Input.dispatchMouseEvent", {
      type: "mouseMoved", x: p.x, y: p.y
    });

    await request("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: p.x, y: p.y,
      button: "left", buttons: 1, clickCount: 1
    });

    await request("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: p.x, y: p.y,
      button: "left", buttons: 0, clickCount: 1
    });
  }

  async function screenshot(name) {
    const result = await request("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false
    });

    const bytes = Buffer.from(result.data, "base64");

    assert.equal(bytes.subarray(0, 8).toString("hex"),
      "89504e470d0a1a0a");

    assert.equal(bytes.readUInt32BE(16), 1280);
    assert.equal(bytes.readUInt32BE(20), 720);

    const file = join(evidenceDir, name + ".png");

    await writeFile(file, bytes, { flag: "wx" });

    const digest = createHash("sha256")
      .update(bytes).digest("hex");

    assert.equal(createHash("sha256")
      .update(await readFile(file)).digest("hex"), digest);

    return {
      path: file,
      width: 1280,
      height: 720,
      bytes: bytes.length,
      sha256: digest
    };
  }

  // Independent axis-ray geometry oracle.
  // It predicts contact from expanded colliders, not from
  // resolvePlayerCollision or runtime movement functions.

  function contact(p, code) {
    validatePoint(p);

    const [axis, sign, bound, wall] = directions[code];
    const orth = axis === "x" ? "z" : "x";

    let target = {
      axis,
      sign,
      coordinate: B[bound],
      distance: sign * (B[bound] - p[axis]),
      kind: "wall",
      id: wall
    };

    const axisName = axis.toUpperCase();
    const orthName = orth.toUpperCase();

    for (const box of G.obstacles) {
      if (
        p[orth] <= box["min" + orthName] + EPS ||
        p[orth] >= box["max" + orthName] - EPS
      ) continue;

      const edge = sign > 0
        ? box["min" + axisName]
        : box["max" + axisName];

      const gap = sign * (edge - p[axis]);

      if (gap >= -EPS && gap < target.distance - EPS) {
        target = {
          axis,
          sign,
          coordinate: edge,
          distance: Math.max(0, gap),
          kind: box.kind,
          id: box.id
        };
      }
    }

    assert.ok(target.distance >= -EPS);

    return target;
  }

  async function start(profile, scenario, expectedStatus) {
    active = {
      id: profile + "-" + scenario,
      profile,
      scenario,
      contacts: [],
      verdict: "FAIL"
    };

    matrix.profiles.find(p => p.profile === profile).scenarios.push(active);

    console.log("MOVEMENT_SCENARIO=" + active.id);

    const url = origin +
      "/?cwElitePreview=1&cwEliteRender=" + profile +
      "&cwDiagnostics=1&cwTrace=1";

    assert.equal(await evaluate(
      "(" + installRosterSceneProbe.toString() + ")()"
    ), true);

    await evaluate(
      "history.replaceState(history.state, '', " +
      JSON.stringify(url) + ")"
    );

    const navPoint = await evaluate(`(() => {
      const buttons = [...document.querySelectorAll(
        'aside[aria-label="Main Navigation"] nav[aria-label="Durable areas"] button'
      )].filter(button =>
        [...button.querySelectorAll("span")].some(
          span => span.textContent.trim() === "Classroom World"
        )
      );

      if (buttons.length !== 1 || buttons[0].disabled) return null;

      const r = buttons[0].getBoundingClientRect();

      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;

      const hit = document.elementFromPoint(x, y);

      return hit && buttons[0].contains(hit)
        ? { x, y } : null;
    })()`);

    assert.ok(navPoint, "CLASSROOM_NATIVE_NAVIGATION_TARGET");

    await click(navPoint);

    await request("Page.bringToFront");

    const ready = await wait(
      active.id + ":READY",
      s => s.url === url &&
        s.profile === profile &&
        s.status.includes("CLICK ROOM TO WALK") &&
        s.status.includes(expectedStatus) &&
        Array.isArray(input(s)?.events) &&
        input(s).events.length > 0,
      180000
    );

    assert.equal(ready.pointerLocked, false);
    assert.ok(ready.status.includes(expectedStatus));

    active.scene = await evaluate(
      "window.__llqa87eDSceneProbe.snapshot(true)"
    );

    assert.equal(active.scene.restored, true);
    assert.equal(active.scene.attached, true);

    // Respect the prior certified native relock cooldown
    // even when moving between separately mounted scenes.
    await sleep(3000);

    validateTrace(ready);

    active.spawn = position(ready);

    assert.deepEqual(active.spawn, {
      x: 1.025, y: 1.65, z: 3.55
    });

    const point = await evaluate(`(() => {
      const canvas = document.querySelector(
        '.cw-world__viewport canvas[data-elite-render-profile]'
      );

      if (!canvas) return null;

      const r = canvas.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;

      return document.elementFromPoint(x, y) === canvas
        ? { x, y } : null;
    })()`);

    await click(point);

    const state = await wait(
      active.id + ":LOCK",
      s => locked(s) &&
        Array.isArray(input(s)?.events) &&
        input(s).events.at(-1)?.state?.pointerLocked === true
    );

    const q = last(state).camera.quaternion;

    assert.ok(Math.abs(q.y) < 0.001);
    assert.ok(Math.abs(q.z) < 0.001);

    return state;
  }

  async function settle(label) {
    const before = await read();
    const target = frame(before) + 20;

    await sleep(350);

    return wait(label + ":SETTLED", s =>
      locked(s) &&
      frame(s) >= target &&
      Array.isArray(input(s)?.events) &&
      input(s).events.at(-1)?.state?.activeKeys?.length === 0
    );
  }

  async function moveToContact(code, expectedKind, expectedId = null) {
    const begin = await settle(code + ":START");

    const p0 = position(begin);

    const target = contact(p0, code);

    const item = {
      code,
      start: p0,
      predicted: target,
      verdict: "FAIL"
    };

    active.contacts.push(item);

    assert.equal(target.kind, expectedKind,
      "UNEXPECTED_COLLIDER_KIND");

    if (expectedId !== null) {
      assert.equal(target.id, expectedId);
    }

    assert.ok(target.distance > 0.02,
      "CONTACT_ALREADY_REACHED");

    const orth = target.axis === "x" ? "z" : "x";
    const startCount = events(begin).length;

    await key(code, true);

    let atContact;
    let held;

    try {
      atContact = await wait(
        active.id + ":" + target.id + ":CONTACT",
        s => locked(s) &&
          Array.isArray(input(s)?.events) &&
          last(s).activeKeys.includes(code) &&
          Math.abs(
            position(s)[target.axis] - target.coordinate
          ) <= EPS
      );

      validateTrace(atContact);

      const holdUntil = frame(atContact) + 20;

      held = await wait(
        active.id + ":" + target.id + ":HOLD",
        s => locked(s) &&
          frame(s) >= holdUntil &&
          last(s).activeKeys.includes(code)
      );

      validateTrace(held);

      assert.ok(distance(position(held), position(atContact)) <= EPS,
        "MOVEMENT_THROUGH_CONTACT");

      assert.ok(Math.abs(position(held)[orth] - p0[orth]) <= EPS,
        "UNEXPECTED_ORTHOGONAL_DRIFT");

      item.contactPosition = position(atContact);
      item.heldPosition = position(held);
      item.holdFrames = frame(held) - frame(atContact);

    } finally {
      await key(code, false);
    }

    const end = await settle(target.id + ":RELEASE");

    validateTrace(end);

    assert.ok(distance(position(end), item.heldPosition) <= EPS);

    const sequence = events(end).slice(startCount);

    assert.equal(sequence.filter(
      event => event.kind === "key-down" && event.code === code
    ).length, 1);

    assert.equal(sequence.filter(
      event => event.kind === "key-up" && event.code === code
    ).length, 1);

    assert.ok(
      target.sign * (position(end)[target.axis] - p0[target.axis]) > 0.02
    );

    item.end = position(end);
    item.sampledPositionsValidated = events(end).length;
    item.verdict = "PASS";

    console.log(
      "CONTACT_PASS=" + active.id + ":" +
      code + ":" + target.id
    );

    return end;
  }

  // Find a sufficiently wide target band for a specific
  // furniture type using the committed geometry.

  function targetBand(fixedAxis, fixedCoordinate, code, kind) {
    const axis = fixedAxis === "x" ? "z" : "x";
    const suffix = axis.toUpperCase();

    const runs = [];
    let run = null;

    for (
      let value = B["min" + suffix] + 0.02;
      value < B["max" + suffix] - 0.02;
      value += 0.02
    ) {
      const p = { x: 0, y: 1.65, z: 0 };

      p[fixedAxis] = fixedCoordinate;
      p[axis] = value;

      const predicted = contact(p, code);

      const valid =
        predicted.kind === kind &&
        predicted.distance > 0.02 + EPS;

      if (valid) {
        if (run === null) run = { lo: value, hi: value };
        else run.hi = value;
      } else if (run !== null) {
        runs.push(run);
        run = null;
      }
    }

    if (run !== null) runs.push(run);

    runs.sort((a, b) => (b.hi - b.lo) - (a.hi - a.lo));

    assert.ok(runs.length > 0, "NO_FURNITURE_TARGET_BAND:" + kind);

    const best = runs[0];

    assert.ok(best.hi - best.lo >= 0.12,
      "FURNITURE_TARGET_BAND_TOO_NARROW");

    return {
      axis,
      lo: best.lo + 0.03,
      hi: best.hi - 0.03
    };
  }

  // Bounded native key pulses along a clear wall-side aisle.
  // Never teleports the camera or writes application state.

  async function align(band) {
    const target = (band.lo + band.hi) / 2;

    const attempts = [];

    active.alignment = {
      band,
      target,
      attempts
    };

    let state = await settle("ALIGN_START");

    for (let i = 0; i < 60; i++) {
      const current = position(state)[band.axis];

      if (current >= band.lo && current <= band.hi) {
        active.alignment.verdict = "PASS";
        return state;
      }

      const error = target - current;

      const code = band.axis === "x"
        ? (error > 0 ? "KeyD" : "KeyA")
        : (error > 0 ? "KeyS" : "KeyW");

      const predicted = contact(position(state), code);

      assert.equal(predicted.kind, "wall",
        "ALIGNMENT_AISLE_NOT_CLEAR");

      const duration = Math.max(80, Math.min(
        220, Math.round(Math.sqrt(Math.abs(error) / 10) * 900)
      ));

      await key(code, true);

      try {
        await sleep(duration);
      } finally {
        await key(code, false);
      }

      state = await settle("ALIGN_" + i);

      validateTrace(state);

      attempts.push({
        code,
        durationMs: duration,
        before: current,
        after: position(state)[band.axis]
      });
    }

    throw new Error("NATIVE_ALIGNMENT_BUDGET_EXHAUSTED");
  }

  async function diagonal() {
    const begin = await settle("DIAGONAL_START");
    const startCount = events(begin).length;

    await key("KeyA", true);

    let observed;

    try {
      await key("KeyS", true);

      observed = await wait(
        active.id + ":SIMULTANEOUS_DIAGONAL",
        s => {
          if (!locked(s) || !Array.isArray(input(s)?.events)) {
            return false;
          }

          const seq = events(s).slice(startCount);

          const down = seq.find(
            event => event.kind === "key-down" &&
              event.code === "KeyS"
          );

          if (!down) return false;

          const state = last(s);

          if (
            !state.activeKeys.includes("KeyA") ||
            !state.activeKeys.includes("KeyS")
          ) return false;

          const p0 = down.state.camera.position;
          const p1 = state.camera.position;

          return p1.x < p0.x - 0.025 &&
            p1.z > p0.z + 0.025;
        }
      );

      validateTrace(observed);

      const secondDown = events(observed).slice(startCount).find(
        event => event.kind === "key-down" &&
          event.code === "KeyS"
      );

      active.diagonal = {
        keys: ["KeyA", "KeyS"],
        start: secondDown.state.camera.position,
        end: position(observed),
        simultaneousInput: true,
        verdict: "PASS"
      };

    } finally {
      if (pressed.has("KeyS")) await key("KeyS", false);
      if (pressed.has("KeyA")) await key("KeyA", false);
    }

    const end = await settle("DIAGONAL_RELEASE");

    validateTrace(end);

    const seq = events(end).slice(startCount);

    for (const code of ["KeyA", "KeyS"]) {
      for (const kind of ["key-down", "key-up"]) {
        assert.equal(seq.filter(
          event => event.kind === kind && event.code === code
        ).length, 1);
      }
    }

    assert.deepEqual(last(end).activeKeys, []);

    return end;
  }

  async function finish() {
    const state = await read();
    validateTrace(state);

    active.traceSummary = {
      samples: events(state).length,
      captureErrors: input(state).captureErrors,
      capacityReached: input(state).capacityReached
    };

    await verifySafety();

    await tap("Escape");

    await wait(active.id + ":UNLOCK", s =>
      s.pointerLocked === false &&
      s.mode === "PLAYING_UNLOCKED" &&
      s.diagnostics?.interaction?.pointerLocked === false
    );

    const point = await evaluate(`(() => {
      const buttons = [...document.querySelectorAll(
        'aside[aria-label="Main Navigation"] nav[aria-label="Durable areas"] button'
      )].filter(button =>
        [...button.querySelectorAll("span")].some(
          span => span.textContent.trim() === "Overview"
        )
      );

      if (buttons.length !== 1) return null;

      const r = buttons[0].getBoundingClientRect();

      return {
        x: r.left + r.width / 2,
        y: r.top + r.height / 2
      };
    })()`);

    await click(point);

    await wait(active.id + ":UNMOUNT", s =>
      !s.world && !s.pointerLocked && s.diagnostics === null
    );

    await verifySafety();

    const detached = await evaluate(
      "window.__llqa87eDSceneProbe.snapshot(false)"
    );

    assert.equal(detached.meshes.length, 0);

    assert.equal(await evaluate(
      "window.__llqa87eDSceneProbe.dispose()"
    ), true);

    active.sceneUnmount = "PASS";
    active.unmount = "PASS";
    active.verdict = "PASS";

    delete active.lastObserved;

    console.log("MOVEMENT_SCENARIO_PASS=" + active.id);
  }

async function runAimScenarios() {
  const C = aimContract;

  const outcomeKinds = new Set([
    "door-interaction",
    "headphone-interaction",
    "interaction-miss",
    "student-inspect"
  ]);

  function statusOf(s) {
    const door = s.status.match(
      /Door: (closed|opening|open|closing)\./
    )?.[1];

    assert.ok(door, "DOOR_STATUS_UNAVAILABLE");

    const headphones =
      s.status.includes("Headphones: CARRIED")
        ? "carried"
        : s.status.includes("Headphones: ON DESK")
          ? "on-desk"
          : "unavailable";

    return { door, headphones };
  }

  function view(s) {
    const q = last(s).camera.quaternion;

    const n = Math.hypot(q.x, q.y, q.z, q.w);

    assert.ok(n > 0);

    const x = q.x / n;
    const y = q.y / n;
    const z = q.z / n;
    const w = q.w / n;

    const forward = {
      x: -2 * (x*z + w*y),
      y: 2 * (w*x - y*z),
      z: -(1 - 2 * (x*x + y*y))
    };

    return {
      forward,
      yaw: Math.atan2(-forward.x, -forward.z),
      pitch: Math.atan2(
        forward.y,
        Math.hypot(forward.x, forward.z)
      )
    };
  }

  function wrap(angle) {
    return Math.atan2(
      Math.sin(angle), Math.cos(angle)
    );
  }

  function aimError(s, target) {
    const p = position(s);

    const dx = target.x - p.x;
    const dy = target.y - p.y;
    const dz = target.z - p.z;

    const desiredYaw = Math.atan2(-dx, -dz);
    const desiredPitch = Math.atan2(dy, Math.hypot(dx, dz));

    const v = view(s);

    return {
      yaw: wrap(desiredYaw - v.yaw),
      pitch: desiredPitch - v.pitch,
      desiredPitch,
      distance: Math.hypot(dx, dy, dz)
    };
  }

  async function canvasPoint() {
    return evaluate(`(() => {
      const canvas = document.querySelector(
        '.cw-world__viewport canvas[data-elite-render-profile]'
      );

      if (!canvas) return null;

      const r = canvas.getBoundingClientRect();

      const x = Math.round(r.left + r.width / 2);
      const y = Math.round(r.top + r.height / 2);

      if (document.elementFromPoint(x, y) !== canvas) {
        return null;
      }

      return {
        x, y,
        maxDx: Math.floor(Math.min(
          x - r.left,
          r.right - x,
          x,
          innerWidth - x
        ) - 12),
        maxDy: Math.floor(Math.min(
          y - r.top,
          r.bottom - y,
          y,
          innerHeight - y
        ) - 12)
      };
    })()`);
  }

  async function unlock() {
    await tap("Escape");

    return wait("AIM_NATIVE_UNLOCK", s =>
      !s.pointerLocked &&
      s.mode === "PLAYING_UNLOCKED" &&
      Array.isArray(input(s)?.events) &&
      last(s).pointerLocked === false
    );
  }

  async function relock() {
    const initial = await read();

    if (initial.pointerLocked) await unlock();

    // Respect Chromium's user-exit cooldown.
    // Wait on the host, not inside application code.

    const observedUnlocked = await read();

    assert.equal(
      observedUnlocked.pointerLocked, false
    );

    assert.equal(
      observedUnlocked.mode, "PLAYING_UNLOCKED"
    );

    assert.equal(
      last(observedUnlocked).pointerLocked, false
    );

    const cooldownStart = performance.now();
    const notBefore = cooldownStart + 3000;

    const relockRecord = {
      requestedCooldownMs: 3000,
      observedUnlocked: true,
      verdict: "PENDING"
    };

    (active.relockEvidence ??= []).push(relockRecord);

    while (performance.now() < notBefore) {
      await sleep(Math.max(
        1, Math.ceil(notBefore - performance.now())
      ));
    }

    const afterCooldown = await read();

    assert.equal(afterCooldown.pointerLocked, false);

    assert.equal(
      afterCooldown.mode, "PLAYING_UNLOCKED"
    );

    relockRecord.elapsedCooldownMs =
      performance.now() - cooldownStart;

    assert.ok(
      relockRecord.elapsedCooldownMs >= 3000,
      "RELOCK_COOLDOWN_TOO_SHORT"
    );

    relockRecord.unlockedBeforeClick = true;

    console.log(
      "RELOCK_COOLDOWN_MS=" +
      Math.floor(relockRecord.elapsedCooldownMs)
    );


    const p = await canvasPoint();

    assert.ok(p, "AIM_CANVAS_TARGET_MISSING");
    assert.ok(p.maxDx >= 100 && p.maxDy >= 60);

    await click(p);

    await wait("AIM_NATIVE_RELOCK", s =>
      locked(s) &&
      Array.isArray(input(s)?.events) &&
      last(s).pointerLocked === true
    );

    relockRecord.nativeRelockObserved = true;
    relockRecord.verdict = "PASS";

    console.log("NATIVE_RELOCK=PASS");

    return p;
  }

  // Bounded feedback-controlled mouse aim.
  // Pointer recentering always uses real Escape/click input.
  // No camera property is written by this test.

  async function aim(label, target) {
    const attempts = [];

    let state = await read();

    assert.ok(locked(state));

    const originalPosition = position(state);

    for (let i = 0; i < 24; i++) {
      const error = aimError(state, target);

      const magnitude = Math.hypot(error.yaw, error.pitch);

      assert.ok(
        error.desiredPitch >= C.minPitch &&
        error.desiredPitch <= C.maxPitch,
        "AIM_TARGET_OUTSIDE_PITCH_LIMIT"
      );

      if (magnitude <= 0.004) {
        validateTrace(state);

        assert.ok(
          distance(position(state), originalPosition) <= EPS
        );

        const result = {
          label,
          target,
          position: position(state),
          forward: view(state).forward,
          distance: error.distance,
          angularError: magnitude,
          attempts,
          verdict: "PASS"
        };

        active.aims.push(result);

        return state;
      }

      const point = await relock();

      state = await read();

      const before = view(state);
      const currentError = aimError(state, target);

      const limitX = Math.min(240, point.maxDx);
      const limitY = Math.min(120, point.maxDy);

      const clamp = (v, limit) =>
        Math.max(-limit, Math.min(limit, v));

      const dx = clamp(
        Math.round(-currentError.yaw / C.radiansPerMousePixel),
        limitX
      );

      const dy = clamp(
        Math.round(-currentError.pitch / C.radiansPerMousePixel),
        limitY
      );

      assert.ok(dx !== 0 || dy !== 0);

      await request("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: point.x + dx,
        y: point.y + dy,
        buttons: 0
      });

      state = await wait(label + ":MOUSE_PROGRESS", s => {
        if (!locked(s) || !Array.isArray(input(s)?.events)) {
          return false;
        }

        const after = view(s);

        return Math.hypot(
          wrap(after.yaw - before.yaw),
          after.pitch - before.pitch
        ) > 0.0003;

      }, 20000);

      const next = aimError(state, target);

      const nextMagnitude = Math.hypot(
        next.yaw, next.pitch
      );

      attempts.push({
        dx, dy,
        before: Math.hypot(
          currentError.yaw, currentError.pitch
        ),
        after: nextMagnitude
      });

      active.lastAimAttempt = attempts.at(-1);

      assert.ok(
        nextMagnitude < magnitude,
        "NATIVE_MOUSE_AIM_DID_NOT_CONVERGE"
      );
    }

    throw new Error("NATIVE_AIM_BUDGET_EXHAUSTED:" + label);
  }


  matrix.sessions = [];
  const canonicalResponse = await fetch(
    origin + "/api/demo-data",
    {
      signal: AbortSignal.timeout(10000),
      redirect: "error"
    }
  );

  assert.equal(canonicalResponse.status, 200);

  const canonical = await canonicalResponse.json();

  assert.deepEqual(
    Object.keys(canonical).sort(),
    ["context", "submissions"]
  );

  assert.equal(canonical.submissions.length, 12);

  const academicTitle =
    "Diagnostic Assessment: Present Perfect vs. Past Simple";

  const titleA = "Present Perfect vs. Past Simple";
  const titleB = "So s\u00E1nh c\u00E1c th\u00EC";

  assert.equal(canonical.context.lessonTitle, academicTitle);

  assert.equal(
    JSON.stringify(canonical).includes('"lessonBoardTitle"'),
    false
  );

  assert.equal(
    JSON.stringify(canonical).includes(titleB),
    false
  );

  sessionGuard.expected = canonical;

  matrix.canonicalPayloadSha256 = createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex");

  matrix.academicTitle = academicTitle;
  matrix.submissionCount = 12;


  async function waitFor(label, read, accept, budget = 180000) {
    const deadline = Date.now() + budget;

    while (Date.now() < deadline) {
      let value;

      try {
        value = await read();
      } catch (error) {
        if (
          !/context.*destroyed|cannot find context|target navigated/i
            .test(error.message)
        ) throw error;

        await sleep(250);
        continue;
      }

      if (accept(value)) return value;

      await sleep(250);
    }

    throw new Error("SESSION_TIMEOUT:" + label);
  }

  async function clickText(selector, label) {
    const count = await evaluate(`(() => {
      const label = ${JSON.stringify(label)};

      const candidates = [...document.querySelectorAll(
        ${JSON.stringify(selector)}
      )].filter(button =>
        !button.disabled &&
        button.getClientRects().length > 0 &&
        (
          button.innerText.trim() === label ||
          [...button.querySelectorAll("span")].some(
            span => span.textContent.trim() === label
          )
        )
      );

      if (candidates.length === 1) {
        candidates[0].click();
      }

      return candidates.length;
    })()`);

    assert.equal(count, 1, "EXACT_UI_CONTROL:" + label);
  }

  const sidebar = 'aside[aria-label="Main Navigation"]';
  const nav = sidebar + ' nav[aria-label="Durable areas"] button';

  async function currentArea(label) {
    return evaluate(`(() => {
      const node = document.querySelector(
        ${JSON.stringify(nav + '[aria-current="page"]')}
      );

      return !!node && [...node.querySelectorAll("span")].some(
        span => span.textContent.trim() ===
          ${JSON.stringify(label)}
      );
    })()`);
  }

  async function overview() {
    await clickText(nav, "Overview");

    await waitFor(
      "OVERVIEW_READY",
      () => currentArea("Overview"),
      Boolean
    );
  }

  async function resultReady() {
    await waitFor(
      "RESULTS_READY",
      () => currentArea("Results"),
      Boolean
    );
  }

  async function readActualSse(record) {
    await waitFor(
      "SSE_NETWORK_COMPLETION",
      () => ({
        finished: record.finished === true,
        failed: record.failed === true,
        status: record.status
      }),
      value => value.finished || value.failed
    );

    assert.equal(record.failed, undefined);
    assert.equal(record.status, 200);

    assert.ok(
      String(record.mimeType).includes("text/event-stream"),
      "SSE_CONTENT_TYPE_REQUIRED"
    );

    let responseBody = null;

    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        responseBody = await request(
          "Network.getResponseBody",
          { requestId: record.networkId }
        );
        break;
      } catch {
        await sleep(200);
      }
    }

    assert.ok(responseBody, "REAL_SSE_BODY_UNAVAILABLE");

    const body = responseBody.base64Encoded
      ? Buffer.from(responseBody.body, "base64").toString("utf8")
      : responseBody.body;

    assert.ok(typeof body === "string");
    assert.ok(body.length < 2 * 1024 * 1024);

    const complete = [];

    let errorEvents = 0;
    let progressEvents = 0;

    for (const block of body.split(/\r?\n\r?\n/)) {
      const event = block.match(/^event:\s*(.+)$/m)?.[1]?.trim();

      const data = block.split(/\r?\n/)
        .filter(line => line.startsWith("data:"))
        .map(line => line.slice(5).trimStart())
        .join("\n");

      if (event === "error") errorEvents++;
      if (event === "progress") progressEvents++;

      if (event === "complete") {
        complete.push(JSON.parse(data));
      }
    }

    assert.equal(errorEvents, 0);
    assert.ok(progressEvents > 0);
    assert.equal(complete.length, 1);

    const result = complete[0];

    assert.match(result.id, /^analysis_demo_\d+$/);

    assert.equal(
      result.context.lessonTitle, academicTitle
    );

    assert.equal(
      result.classSnapshot.totalSubmissions, 12
    );

    assert.equal(result.studentObservations.length, 12);

    assert.equal(
      result.executionMetadata.executionMode,
      "demo_resilience"
    );

    assert.equal(
      result.executionMetadata.fallbackUsed,
      true
    );

    assert.equal(
      result.executionMetadata.runId,
      result.id
    );

    assert.equal(
      result.executionMetadata.primaryModel,
      "demo_fallback_cache"
    );

    assert.equal(
      result.privacyAudit.provider,
      "prevalidated-demo-fixture"
    );

    // Retain only provenance, never the raw analysis body.

    return {
      expectedRoster: await deriveExpectedRoster(result),
      id: result.id,
      academicTitle,
      submissions: 12,
      executionMode: result.executionMetadata.executionMode,
      fallbackUsed: true,
      progressEvents,
      errorEvents,
      completeEvents: 1,
      responseSha256: createHash("sha256")
        .update(body).digest("hex")
    };
  }

  async function createAnalysis(name, title, action) {
    assert.equal(sessionGuard.armed, false);

    const before = sessionGuard.records.length;

    sessionGuard.armed = true;
    sessionGuard.activeCase = name;

    await action();

    const record = await waitFor(
      name + ":ACTUAL_POST",
      () => sessionGuard.records[before] ?? null,
      Boolean
    );

    assert.equal(sessionGuard.armed, false);

    assert.equal(
      sessionGuard.records.length, before + 1
    );

    assert.equal(record.name, name);
    assert.equal(record.exactCanonicalPayload, true);
    assert.equal(record.boardTitleKeyAbsent, true);

    const result = await readActualSse(record);

    await resultReady();
    await verifySafety();

    const session = {
      name,
      boardTitle: title,
      ...result,
      requestSha256: record.requestSha256
    };

    matrix.sessions.push(session);

    console.log("REAL_ANALYSIS_CREATED=" + name + ":" + result.id);
    console.log("ANALYSIS_EXECUTION_MODE=demo_resilience");

    return session;
  }


async function runRosterCases(createAnalysis, clickText, overview, sidebar) {
  matrix.requests = sessionGuard.records;
  matrix.rejections = sessionGuard.rejections;

  const profiles = ["retro", "hd"].map(profile => ({
    profile,
    scenarios: [],
    verdict: "FAIL"
  }));

  matrix.profiles.push(...profiles);

  const timeOrigin = await evaluate("performance.timeOrigin");
const qa87fOriginalEvaluate = evaluate;
const qa87fPrivacy = report.browser.hudPrivacyDiagnostic = {};
const qa87fObserverFactory = function createHudPrivacyObserver(
  evaluate,
  sessionGuard,
  origin,
  output
) {
  const selector =
    '[role="dialog"][aria-label="Student intelligence"]';

  const allowedLabels = [
    "LEARNING STATE",
    "STRENGTHS",
    "MISCONCEPTIONS",
    "INTERVENTION PRIORITY",
    "RECOMMENDED ACTIONS",
    "CONFIDENCE",
    "PROVENANCE"
  ];

  const normalize = value =>
    String(value).trim().replace(/\s+/g, " ")
      .toLowerCase();

  const canonical = sessionGuard.expected;

  assert.ok(canonical);
  assert.ok(Array.isArray(canonical.submissions));
  assert.equal(canonical.submissions.length, 12);

  const identityTokens = new Set();
  const textTokens = new Set();
  const inputShape = new Set();

  function collect(value, key = "", depth = 0) {
    assert.ok(depth <= 15, "DEMO_PAYLOAD_DEPTH");

    if (typeof value === "string") {
      const field = key.replace(/[^a-z]/gi, "")
        .toLowerCase();

      const text = normalize(value);

      if (
        /^(studentid|studentname|studentcode|name|id|email|phone)$/
          .test(field) &&
        text.length >= 3
      ) {
        identityTokens.add(text);
      }

      if (
        /^(text|answer|response|content|submission|submissiontext|rawtext|answertext|studentresponse|studenttext)$/
          .test(field) &&
        text.length >= 12
      ) {
        textTokens.add(text);

        if (text.length >= 40) {
          textTokens.add(text.slice(0, 40));
        }
      }

      return;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        collect(item, key, depth + 1);
      }

      return;
    }

    if (value && typeof value === "object") {
      for (const [childKey, child] of Object.entries(value)) {
        inputShape.add(childKey);
        collect(child, childKey, depth + 1);
      }
    }
  }

  for (const submission of canonical.submissions) {
    collect(submission);
  }

  output.inputContract = {
    submissionCount: 12,
    observedFieldNames: [...inputShape].sort(),
    identityCandidateCount: identityTokens.size,
    textCandidateCount: textTokens.size,
    rawValuesExported: false
  };

  assert.ok(
    identityTokens.size > 0,
    "RAW_IDENTITY_CANARIES_NOT_DISCOVERED"
  );

  assert.ok(
    textTokens.size > 0,
    "RAW_TEXT_CANARIES_NOT_DISCOVERED"
  );

  let tokens = [
    ...identityTokens,
    ...textTokens
  ];

  let urlIdentityTokens = [...identityTokens];

  let context = null;
  let baselinePath = null;

  output.scenarios = [];
  output.samples = 0;
  output.storageSamples = 0;
  output.urlSamples = 0;
  output.urlPolicy = {
    samples: 0,
    emptySamples: 0,
    rosterFlagSamples: 0,
    invalidSamples: 0,
    scenarioParameterSamples: 0,
    studentIdentityHits: 0,
    rawQueryValuesExported: false
  };
  output.hudSamples = 0;
  output.privacyViolations = 0;
  output.verdict = "FAIL";

  function browserRead(input) {
    const normalizeText = value =>
      String(value).trim()
        .replace(/\s+/g, " ")
        .toLowerCase();

    function countHits(value) {
      const text = normalizeText(value);

      return input.tokens.filter(
        token => text.includes(token)
      ).length;
    }

    function inspectStorage(storage, local) {
      let permitted = true;
      let hits = 0;

      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        const value = storage.getItem(key);

        const allowed =
          local &&
          key === "lotuslearn-theme" &&
          ["light", "dark", "system"].includes(value);

        if (!allowed) permitted = false;

        hits += countHits(key);
        hits += countHits(value);
      }

      return {
        count: storage.length,
        permitted,
        hits
      };
    }

    const url = new URL(location.href);

    const allowedQuery = {
      cwElitePreview: ["1"],
      cwEliteRender: ["retro", "hd"],
      cwDiagnostics: ["1"],
      cwTrace: ["1"]
    };

    const queryKeys = [...url.searchParams.keys()];
    const entries = [...url.searchParams.entries()];

    const duplicateQueryKeyCount =
      queryKeys.length - new Set(queryKeys).size;

    const unexpectedQueryKeyCount = entries.filter(
      ([key]) => !Object.hasOwn(allowedQuery, key)
    ).length;

    const unexpectedQueryValueCount = entries.filter(
      ([key, value]) =>
        Object.hasOwn(allowedQuery, key) &&
        !allowedQuery[key].includes(value)
    ).length;

    const allowedQueryValues =
      queryKeys.length === 0 ||
      (
        queryKeys.length === 4 &&
        duplicateQueryKeyCount === 0 &&
        unexpectedQueryKeyCount === 0 &&
        unexpectedQueryValueCount === 0 &&
        Object.keys(allowedQuery).every(
          key => url.searchParams.has(key)
        )
      );

    const queryShape = !allowedQueryValues ? "REJECTED" :
      queryKeys.length === 0 ? "EMPTY" : "ROSTER_FLAGS";

    let decodedUrl;

    try {
      decodedUrl = decodeURIComponent(url.href);
    } catch {
      decodedUrl = url.href;
    }

    const dialogs = [
      ...document.querySelectorAll(input.selector)
    ];

    const dialog = dialogs[0] ?? null;

    const rows = dialog
      ? [...dialog.querySelectorAll("dt")].map(
          element => element.textContent.trim()
        )
      : [];

    const values = dialog
      ? [...dialog.querySelectorAll("dd")]
      : [];

    const label = dialog?.querySelector(
      ".cw-world__student-hud-header strong"
    )?.textContent.trim() ?? null;

    const trigger = dialog?.querySelector(
      ".classroom-world__teacher-intervention-trigger"
    ) ?? null;

    const feedback = dialog?.querySelector(
      ".classroom-world__teacher-intervention-status"
    ) ?? null;

    const labelsExact =
      rows.length === input.allowedLabels.length &&
      rows.every(
        (row, index) =>
          row === input.allowedLabels[index]
      );

    return {
      documentPath: url.pathname,

      url: {
        correctOrigin: url.origin === input.origin,
        noCredentials: !url.username && !url.password,
        noFragment: url.hash === "",
        permittedQuery: allowedQueryValues,
        canaryHits: countHits(decodedUrl),
        queryShape,
        queryKeyCount: queryKeys.length,
        duplicateQueryKeyCount,
        unexpectedQueryKeyCount,
        unexpectedQueryValueCount,
        scenarioParameterPresent: url.searchParams.has("qa87eScenario"),
        studentIdentityHits: input.urlIdentityTokens.filter(
          token => normalizeText(decodedUrl).includes(token)
        ).length
      },

      localStorage: inspectStorage(localStorage, true),

      sessionStorage: inspectStorage(
        sessionStorage, false
      ),

      hud: {
        count: dialogs.length,

        expectedIdentity:
          dialog === null ||
          (
            input.expectedLabel !== null &&
            label === input.expectedLabel
          ),

        rowCount: rows.length,
        valueCount: values.length,

        exactFieldLabels:
          dialog === null || labelsExact,

        rawCanaryHits: dialog
          ? countHits(dialog.outerHTML)
          : 0,

        interventionControlPresent:
          Boolean(trigger),

        interventionBusy:
          trigger?.getAttribute("aria-busy") === "true",

        unexpectedFeedback:
          Boolean(feedback),

        pointerLocked:
          document.pointerLockElement !== null
      }
    };
  }

  async function sample(stage) {
    const result = await evaluate(
      "(" + browserRead.toString() + ")(" +
      JSON.stringify({
        selector,
        allowedLabels,
        origin,
        expectedLabel: context?.label ?? null,
        tokens,
        urlIdentityTokens
      }) + ")"
    );

    assert.ok(result, "PRIVACY_SNAPSHOT_MISSING");

    output.samples++;
    output.storageSamples++;
    output.urlSamples++;
    output.urlPolicy.samples++;
    if (result.url.queryShape === "EMPTY") {
      output.urlPolicy.emptySamples++;
    }
    if (result.url.queryShape === "ROSTER_FLAGS") {
      output.urlPolicy.rosterFlagSamples++;
    }
    if (!result.url.permittedQuery) {
      output.urlPolicy.invalidSamples++;
    }
    output.urlPolicy.scenarioParameterSamples +=
      Number(result.url.scenarioParameterPresent);
    output.urlPolicy.studentIdentityHits +=
      result.url.studentIdentityHits;

    output.lastSample = {
      stage,
      profile: context?.profile ?? null,
      label: context?.label ?? null,
      result
    };

    if (baselinePath === null) {
      baselinePath = result.documentPath;
    }

    const privacyOK =
      result.documentPath === baselinePath &&
      result.url.correctOrigin &&
      result.url.noCredentials &&
      result.url.noFragment &&
      result.url.permittedQuery &&
      result.url.canaryHits === 0 &&
      result.url.studentIdentityHits === 0 &&
      result.url.scenarioParameterPresent === false &&
      result.localStorage.permitted &&
      result.localStorage.hits === 0 &&
      result.sessionStorage.permitted &&
      result.sessionStorage.hits === 0 &&
      result.sessionStorage.count === 0;

    const hudOK =
      result.hud.count <= 1 &&
      result.hud.expectedIdentity &&
      result.hud.exactFieldLabels &&
      result.hud.rawCanaryHits === 0;

    if (!privacyOK || !hudOK) {
      output.privacyViolations++;

      output.lastFailure = {
        stage,
        profile: context?.profile ?? null,
        label: context?.label ?? null,
        privacyOK,
        hudOK,
        result
      };

      throw new Error(
        "HUD_OR_STORAGE_PRIVACY_VIOLATION"
      );
    }

    if (result.hud.count === 1) {
      assert.ok(context, "UNEXPECTED_HUD_OPEN");

      assert.equal(result.hud.rowCount, 7);
      assert.equal(result.hud.valueCount, 7);

      assert.equal(
        result.hud.pointerLocked, false,
        "HUD_POINTER_LOCK_NOT_RELEASED"
      );

      assert.equal(
        result.hud.interventionControlPresent, true,
        "EXPLICIT_INTERVENTION_CONTROL_MISSING"
      );

      assert.equal(
        result.hud.interventionBusy, false,
        "UNAPPROVED_INTERVENTION_PENDING"
      );

      assert.equal(
        result.hud.unexpectedFeedback, false,
        "UNAPPROVED_INTERVENTION_FEEDBACK"
      );

      output.hudSamples++;
      context.openSamples++;
      context.exactFieldLabels = true;
      context.noRawCanaryLeak = true;
      context.noAutomaticInterventionFeedback = true;

    } else if (context && context.openSamples > 0) {
      context.closedAfterOpen = true;
    }

    return result;
  }

  async function configureRoster(expected) {
    assert.equal(expected.length, 12);

    assert.ok(expected.every(student =>
      typeof student.studentKey === "string" &&
      student.studentKey.trim().length > 0 &&
      typeof student.displayLabel === "string" &&
      student.displayLabel.trim().length > 0
    ));

    assert.equal(new Set(expected.map(
      student => normalize(student.studentKey)
    )).size, 12);

    assert.equal(new Set(expected.map(
      student => normalize(student.displayLabel)
    )).size, 12);

    const safe = new Set(
      expected.flatMap(student => [
        normalize(student.studentKey),
        normalize(student.displayLabel)
      ])
    );

    urlIdentityTokens = [...new Set([
      ...identityTokens,
      ...safe
    ])].filter(token => token.length >= 3);

    const distinctIdentities = [...identityTokens]
      .filter(token => !safe.has(token));

    const distinctTexts = [...textTokens]
      .filter(token => !safe.has(token));

    const overlappingIdentities = [...identityTokens]
      .filter(token => safe.has(token));

    assert.equal(
      identityTokens.size,
      canonical.submissions.length,
      "CANONICAL_IDENTITY_COUNT_MISMATCH"
    );

    assert.equal(
      distinctIdentities.length + overlappingIdentities.length,
      identityTokens.size,
      "CANARY_CLASSIFICATION_ACCOUNTING_MISMATCH"
    );

    assert.ok(
      distinctTexts.length > 0,
      "RAW_TEXT_CANARY_COLLISION"
    );

    tokens = [
      ...new Set([
        ...distinctIdentities,
        ...distinctTexts
      ])
    ];

    output.canaries = {
      rawIdentityCandidateCount: identityTokens.size,
      indistinguishableIdentityCount:
        overlappingIdentities.length,
      rawIdentityRuntimeCoverage:
        distinctIdentities.length === 0
          ? "NOT_TESTABLE_WITH_CANONICAL_DEMO"
          : overlappingIdentities.length > 0
            ? "PARTIAL_DISTINCT_CANARIES"
            : "DISTINCT_CANARIES_AVAILABLE",
      distinguishableIdentityCount:
        distinctIdentities.length,
      distinguishableTextCount:
        distinctTexts.length,
      rawValuesExported: false
    };

    await sample("after-analysis");
  }

  async function begin(profile, seatIndex, student) {
    await sample("previous-case-boundary");

    if (context !== null) {
      assert.ok(context.openSamples > 0);
      assert.equal(context.closedAfterOpen, true);
    }

    assert.ok(
      ["retro", "hd"].includes(profile)
    );

    assert.ok(
      [0, 4].includes(seatIndex)
    );

    const expectedLabel =
      seatIndex === 0
        ? "Student 01"
        : "Student 05";

    assert.equal(
      student.displayLabel,
      expectedLabel
    );

    context = {
      profile,
      seatIndex,
      label: expectedLabel,
      openSamples: 0,
      closedAfterOpen: false,
      exactFieldLabels: false,
      noRawCanaryLeak: false,
      noAutomaticInterventionFeedback: false
    };

    output.scenarios.push(context);

    const before = await sample("before-selection");

    assert.equal(
      before.hud.count, 0,
      "STALE_HUD_BEFORE_SELECTION"
    );
  }

  async function finish() {
    const final = await sample("final-boundary");

    assert.equal(final.hud.count, 0);

    assert.equal(output.scenarios.length, 4);

    const expectedPairs = [
      "hd:Student 01",
      "hd:Student 05",
      "retro:Student 01",
      "retro:Student 05"
    ];

    assert.deepEqual(
      output.scenarios.map(
        item => item.profile + ":" + item.label
      ).sort(),
      expectedPairs
    );

    assert.ok(output.scenarios.every(item =>
      item.openSamples > 0 &&
      item.closedAfterOpen &&
      item.exactFieldLabels &&
      item.noRawCanaryLeak &&
      item.noAutomaticInterventionFeedback
    ));

    assert.equal(output.privacyViolations, 0);

    output.verdict = "PASS";
  }

  return {
    sample,
    begin,
    configureRoster,
    finish
  };
};
const qa87fObserver = qa87fObserverFactory(qa87fOriginalEvaluate, sessionGuard, origin, qa87fPrivacy);
await qa87fObserver.sample("before-analysis");
// R2: observe explicit stable HUD reads only.

  matrix.timeOrigin = timeOrigin;

  async function hud() {
    const observedHud = await evaluate(`(() => {
      const dialogs = [...document.querySelectorAll(
        '[role="dialog"][aria-label="Student intelligence"]'
      )];

      if (dialogs.length !== 1) {
        return { count: dialogs.length };
      }

      const dialog = dialogs[0];

      return {
        count: 1,
        label: dialog.querySelector(
          '.cw-world__student-hud-header strong'
        )?.textContent.trim() ?? null,
        rows: [...dialog.querySelectorAll(
          '.cw-world__student-hud-row'
        )].map(row => ({
          label: row.querySelector('dt')?.textContent.trim(),
          value: row.querySelector('dd')?.textContent.trim()
        }))
      };
    })()`);
    await qa87fObserver.sample("native-hud-read");
    return observedHud;
  }

  function verifyScene(snapshot, expected) {
    assert.equal(snapshot.attached, true);
    assert.equal(snapshot.restored, true);
    assert.equal(snapshot.ambiguous, false);
    assert.equal(snapshot.observationErrors, 0);
    assert.equal(snapshot.boardCount, 1);

    assert.equal(snapshot.meshes.length, expected.length);

    assert.equal(
      new Set(snapshot.meshes.map(m => m.studentKey)).size,
      expected.length
    );

    for (let i = 0; i < expected.length; i++) {
      const mesh = snapshot.meshes[i];
      const student = expected[i];

      assert.equal(mesh.studentKey, student.studentKey);
      assert.equal(mesh.displayLabel, student.displayLabel);
      assert.equal(mesh.isMesh, true);
      assert.equal(mesh.parentScene, true);
      assert.equal(mesh.visible, true);

      for (const axis of ["x", "y", "z"]) {
        assert.ok(Number.isFinite(mesh.position[axis]));

        assert.ok(
          Math.abs(
            mesh.position[axis] - student.position[axis]
          ) <= 1e-8,
          "SEAT_POSITION_MISMATCH:" +
            student.studentKey + ":" + axis
        );
      }

      assert.ok(mesh.bounds);

      assert.ok(
        mesh.bounds.max.y > 0.9,
        "AVATAR_BOUNDS_INVALID"
      );
    }

    active.verifiedSeatCount = expected.length;

    active.rosterMapping = "PASS";
  }

  async function begin(profile, id, expected) {
    await start(
      profile,
      id,
      expected.length === 0
        ? "No analysis data loaded."
        : "12 / 30 student seats occupied"
    );

    active.aims = [];
    active.screenshots = [];

    assert.equal(
      await evaluate("performance.timeOrigin"),
      timeOrigin,
      "UNEXPECTED_DOCUMENT_RELOAD"
    );

    verifyScene(active.scene, expected);

    assert.deepEqual(await hud(), { count: 0 });
  }

  async function capture(suffix) {
    active.screenshots.push(
      await screenshot(active.id + "-" + suffix)
    );
  }

  function outcomesSince(state, count) {
    return events(state).slice(count)
      .filter(event =>
        outcomeKinds.has(event.kind)
      ).map(event => event.kind);
  }

  async function finishCase() {
    await finish();

    assert.equal(
      await evaluate("performance.timeOrigin"),
      timeOrigin
    );

    assert.deepEqual(await hud(), { count: 0 });

    assert.equal(
      await evaluate(
        "typeof window.__llqa87eDSceneProbe === 'undefined'"
      ),
      true
    );

    active.observerCleanup = "PASS";
  }

  // Empty roster must be proven on the actual scene,
  // not inferred only from the status text.

  for (const profile of ["retro", "hd"]) {
    await begin(profile, "empty-roster", []);

    const before = await read();
    const count = events(before).length;

    await tap("KeyE");

    const after = await wait(
      "EMPTY_ROSTER_E_MISS",
      s => locked(s) &&
        outcomesSince(s, count).length > 0
    );

    assert.deepEqual(
      outcomesSince(after, count),
      ["interaction-miss"]
    );

    assert.deepEqual(await hud(), { count: 0 });

    active.emptyRoster = "PASS";
    active.emptySelectionGuard = "PASS";

    await capture("empty");

    await finishCase();
  }

  // Exactly one actual UI-triggered canonical demo analysis.
  // No mock result, browser-side store injection or raw data.

  const analysis = await createAnalysis(
    "D1-DEMO",
    "Present Perfect vs. Past Simple",
    () => clickText(
      sidebar + " button",
      "Load Demo Dataset"
    )
  );

  assert.equal(analysis.submissions, 12);
  assert.equal(analysis.executionMode, "demo_resilience");
  assert.equal(analysis.expectedRoster.length, 12);

  assert.equal(sessionGuard.records.length, 1);
  assert.equal(sessionGuard.rejections.length, 0);
  assert.equal(sessionGuard.armed, false);

  await overview();

  const expected = analysis.expectedRoster;
const b2ObserverFactory = function createHudPrivacyObserver(
  evaluate,
  sessionGuard,
  origin,
  output
) {
  const selector =
    '[role="dialog"][aria-label="Student intelligence"]';

  const allowedLabels = [
    "LEARNING STATE",
    "STRENGTHS",
    "MISCONCEPTIONS",
    "INTERVENTION PRIORITY",
    "RECOMMENDED ACTIONS",
    "CONFIDENCE",
    "PROVENANCE"
  ];

  const normalize = value =>
    String(value).trim().replace(/\s+/g, " ")
      .toLowerCase();

  const canonical = sessionGuard.expected;

  assert.ok(canonical);
  assert.ok(Array.isArray(canonical.submissions));
  assert.equal(canonical.submissions.length, 12);

  const identityTokens = new Set();
  const textTokens = new Set();
  const inputShape = new Set();

  function collect(value, key = "", depth = 0) {
    assert.ok(depth <= 15, "DEMO_PAYLOAD_DEPTH");

    if (typeof value === "string") {
      const field = key.replace(/[^a-z]/gi, "")
        .toLowerCase();

      const text = normalize(value);

      if (
        /^(studentid|studentname|studentcode|name|id|email|phone)$/
          .test(field) &&
        text.length >= 3
      ) {
        identityTokens.add(text);
      }

      if (
        /^(text|answer|response|content|submission|submissiontext|rawtext|answertext|studentresponse|studenttext)$/
          .test(field) &&
        text.length >= 12
      ) {
        textTokens.add(text);

        if (text.length >= 40) {
          textTokens.add(text.slice(0, 40));
        }
      }

      return;
    }

    if (Array.isArray(value)) {
      for (const item of value) {
        collect(item, key, depth + 1);
      }

      return;
    }

    if (value && typeof value === "object") {
      for (const [childKey, child] of Object.entries(value)) {
        inputShape.add(childKey);
        collect(child, childKey, depth + 1);
      }
    }
  }

  for (const submission of canonical.submissions) {
    collect(submission);
  }

  output.inputContract = {
    submissionCount: 12,
    observedFieldNames: [...inputShape].sort(),
    identityCandidateCount: identityTokens.size,
    textCandidateCount: textTokens.size,
    rawValuesExported: false
  };

  assert.ok(
    identityTokens.size > 0,
    "RAW_IDENTITY_CANARIES_NOT_DISCOVERED"
  );

  assert.ok(
    textTokens.size > 0,
    "RAW_TEXT_CANARIES_NOT_DISCOVERED"
  );

  let tokens = [
    ...identityTokens,
    ...textTokens
  ];

  let urlIdentityTokens = [...identityTokens];

  let context = null;
  let baselinePath = null;

  output.scenarios = [];
  output.samples = 0;
  output.storageSamples = 0;
  output.urlSamples = 0;
  output.urlPolicy = {
    samples: 0,
    emptySamples: 0,
    rosterFlagSamples: 0,
    invalidSamples: 0,
    scenarioParameterSamples: 0,
    studentIdentityHits: 0,
    rawQueryValuesExported: false
  };
  output.hudSamples = 0;
  output.privacyViolations = 0;
  output.verdict = "FAIL";

  function browserRead(input) {
    const normalizeText = value =>
      String(value).trim()
        .replace(/\s+/g, " ")
        .toLowerCase();

    function countHits(value) {
      const text = normalizeText(value);

      return input.tokens.filter(
        token => text.includes(token)
      ).length;
    }

    function inspectStorage(storage, local) {
      let permitted = true;
      let hits = 0;

      for (let index = 0; index < storage.length; index++) {
        const key = storage.key(index);
        const value = storage.getItem(key);

        const allowed =
          local &&
          key === "lotuslearn-theme" &&
          ["light", "dark", "system"].includes(value);

        if (!allowed) permitted = false;

        hits += countHits(key);
        hits += countHits(value);
      }

      return {
        count: storage.length,
        permitted,
        hits
      };
    }

    const url = new URL(location.href);

    const allowedQuery = {
      cwElitePreview: ["1"],
      cwEliteRender: ["retro", "hd"],
      cwDiagnostics: ["1"],
      cwTrace: ["1"]
    };

    const queryKeys = [...url.searchParams.keys()];
    const entries = [...url.searchParams.entries()];

    const duplicateQueryKeyCount =
      queryKeys.length - new Set(queryKeys).size;

    const unexpectedQueryKeyCount = entries.filter(
      ([key]) => !Object.hasOwn(allowedQuery, key)
    ).length;

    const unexpectedQueryValueCount = entries.filter(
      ([key, value]) =>
        Object.hasOwn(allowedQuery, key) &&
        !allowedQuery[key].includes(value)
    ).length;

    const allowedQueryValues =
      queryKeys.length === 0 ||
      (
        queryKeys.length === 4 &&
        duplicateQueryKeyCount === 0 &&
        unexpectedQueryKeyCount === 0 &&
        unexpectedQueryValueCount === 0 &&
        Object.keys(allowedQuery).every(
          key => url.searchParams.has(key)
        )
      );

    const queryShape = !allowedQueryValues ? "REJECTED" :
      queryKeys.length === 0 ? "EMPTY" : "ROSTER_FLAGS";

    let decodedUrl;

    try {
      decodedUrl = decodeURIComponent(url.href);
    } catch {
      decodedUrl = url.href;
    }

    const dialogs = [
      ...document.querySelectorAll(input.selector)
    ];

    const dialog = dialogs[0] ?? null;

    const rows = dialog
      ? [...dialog.querySelectorAll("dt")].map(
          element => element.textContent.trim()
        )
      : [];

    const values = dialog
      ? [...dialog.querySelectorAll("dd")]
      : [];

    const label = dialog?.querySelector(
      ".cw-world__student-hud-header strong"
    )?.textContent.trim() ?? null;

    const trigger = dialog?.querySelector(
      ".classroom-world__teacher-intervention-trigger"
    ) ?? null;

    const feedback = dialog?.querySelector(
      ".classroom-world__teacher-intervention-status"
    ) ?? null;

    const labelsExact =
      rows.length === input.allowedLabels.length &&
      rows.every(
        (row, index) =>
          row === input.allowedLabels[index]
      );

    return {
      documentPath: url.pathname,

      url: {
        correctOrigin: url.origin === input.origin,
        noCredentials: !url.username && !url.password,
        noFragment: url.hash === "",
        permittedQuery: allowedQueryValues,
        canaryHits: countHits(decodedUrl),
        queryShape,
        queryKeyCount: queryKeys.length,
        duplicateQueryKeyCount,
        unexpectedQueryKeyCount,
        unexpectedQueryValueCount,
        scenarioParameterPresent: url.searchParams.has("qa87eScenario"),
        studentIdentityHits: input.urlIdentityTokens.filter(
          token => normalizeText(decodedUrl).includes(token)
        ).length
      },

      localStorage: inspectStorage(localStorage, true),

      sessionStorage: inspectStorage(
        sessionStorage, false
      ),

      hud: {
        count: dialogs.length,

        expectedIdentity:
          dialog === null ||
          (
            input.expectedLabel !== null &&
            label === input.expectedLabel
          ),

        rowCount: rows.length,
        valueCount: values.length,

        exactFieldLabels:
          dialog === null || labelsExact,

        rawCanaryHits: dialog
          ? countHits(dialog.outerHTML)
          : 0,

        interventionControlPresent:
          Boolean(trigger),

        interventionBusy:
          trigger?.getAttribute("aria-busy") === "true",

        unexpectedFeedback:
          Boolean(feedback),

        pointerLocked:
          document.pointerLockElement !== null
      }
    };
  }

  async function sample(stage) {
    const result = await evaluate(
      "(" + browserRead.toString() + ")(" +
      JSON.stringify({
        selector,
        allowedLabels,
        origin,
        expectedLabel: context?.label ?? null,
        tokens,
        urlIdentityTokens
      }) + ")"
    );

    assert.ok(result, "PRIVACY_SNAPSHOT_MISSING");

    output.samples++;
    output.storageSamples++;
    output.urlSamples++;
    output.urlPolicy.samples++;
    if (result.url.queryShape === "EMPTY") {
      output.urlPolicy.emptySamples++;
    }
    if (result.url.queryShape === "ROSTER_FLAGS") {
      output.urlPolicy.rosterFlagSamples++;
    }
    if (!result.url.permittedQuery) {
      output.urlPolicy.invalidSamples++;
    }
    output.urlPolicy.scenarioParameterSamples +=
      Number(result.url.scenarioParameterPresent);
    output.urlPolicy.studentIdentityHits +=
      result.url.studentIdentityHits;

    output.lastSample = {
      stage,
      profile: context?.profile ?? null,
      label: context?.label ?? null,
      result
    };

    if (baselinePath === null) {
      baselinePath = result.documentPath;
    }

    const privacyOK =
      result.documentPath === baselinePath &&
      result.url.correctOrigin &&
      result.url.noCredentials &&
      result.url.noFragment &&
      result.url.permittedQuery &&
      result.url.canaryHits === 0 &&
      result.url.studentIdentityHits === 0 &&
      result.url.scenarioParameterPresent === false &&
      result.localStorage.permitted &&
      result.localStorage.hits === 0 &&
      result.sessionStorage.permitted &&
      result.sessionStorage.hits === 0 &&
      result.sessionStorage.count === 0;

    const hudOK =
      result.hud.count <= 1 &&
      result.hud.expectedIdentity &&
      result.hud.exactFieldLabels &&
      result.hud.rawCanaryHits === 0;

    if (!privacyOK || !hudOK) {
      output.privacyViolations++;

      output.lastFailure = {
        stage,
        profile: context?.profile ?? null,
        label: context?.label ?? null,
        privacyOK,
        hudOK,
        result
      };

      throw new Error(
        "HUD_OR_STORAGE_PRIVACY_VIOLATION"
      );
    }

    if (result.hud.count === 1) {
      assert.ok(context, "UNEXPECTED_HUD_OPEN");

      assert.equal(result.hud.rowCount, 7);
      assert.equal(result.hud.valueCount, 7);

      assert.equal(
        result.hud.pointerLocked, false,
        "HUD_POINTER_LOCK_NOT_RELEASED"
      );

      assert.equal(
        result.hud.interventionControlPresent, true,
        "EXPLICIT_INTERVENTION_CONTROL_MISSING"
      );

      assert.equal(
        result.hud.interventionBusy, false,
        "UNAPPROVED_INTERVENTION_PENDING"
      );

      assert.equal(
        result.hud.unexpectedFeedback, false,
        "UNAPPROVED_INTERVENTION_FEEDBACK"
      );

      output.hudSamples++;
      context.openSamples++;
      context.exactFieldLabels = true;
      context.noRawCanaryLeak = true;
      context.noAutomaticInterventionFeedback = true;

    } else if (context && context.openSamples > 0) {
      context.closedAfterOpen = true;
    }

    return result;
  }

  async function configureRoster(expected) {
    assert.equal(expected.length, 12);

    assert.ok(expected.every(student =>
      typeof student.studentKey === "string" &&
      student.studentKey.trim().length > 0 &&
      typeof student.displayLabel === "string" &&
      student.displayLabel.trim().length > 0
    ));

    assert.equal(new Set(expected.map(
      student => normalize(student.studentKey)
    )).size, 12);

    assert.equal(new Set(expected.map(
      student => normalize(student.displayLabel)
    )).size, 12);

    const safe = new Set(
      expected.flatMap(student => [
        normalize(student.studentKey),
        normalize(student.displayLabel)
      ])
    );

    urlIdentityTokens = [...new Set([
      ...identityTokens,
      ...safe
    ])].filter(token => token.length >= 3);

    const distinctIdentities = [...identityTokens]
      .filter(token => !safe.has(token));

    const distinctTexts = [...textTokens]
      .filter(token => !safe.has(token));

    const overlappingIdentities = [...identityTokens]
      .filter(token => safe.has(token));

    assert.equal(
      identityTokens.size,
      canonical.submissions.length,
      "CANONICAL_IDENTITY_COUNT_MISMATCH"
    );

    assert.equal(
      distinctIdentities.length + overlappingIdentities.length,
      identityTokens.size,
      "CANARY_CLASSIFICATION_ACCOUNTING_MISMATCH"
    );

    assert.ok(
      distinctTexts.length > 0,
      "RAW_TEXT_CANARY_COLLISION"
    );

    tokens = [
      ...new Set([
        ...distinctIdentities,
        ...distinctTexts
      ])
    ];

    output.canaries = {
      rawIdentityCandidateCount: identityTokens.size,
      indistinguishableIdentityCount:
        overlappingIdentities.length,
      rawIdentityRuntimeCoverage:
        distinctIdentities.length === 0
          ? "NOT_TESTABLE_WITH_CANONICAL_DEMO"
          : overlappingIdentities.length > 0
            ? "PARTIAL_DISTINCT_CANARIES"
            : "DISTINCT_CANARIES_AVAILABLE",
      distinguishableIdentityCount:
        distinctIdentities.length,
      distinguishableTextCount:
        distinctTexts.length,
      rawValuesExported: false
    };

    await sample("after-analysis");
  }

  async function begin(profile, seatIndex, student) {
    await sample("previous-case-boundary");

    if (context !== null) {
      assert.ok(context.openSamples > 0);
      assert.equal(context.closedAfterOpen, true);
    }

    assert.ok(
      ["retro", "hd"].includes(profile)
    );

    assert.ok([4, 3].includes(seatIndex), "B2_INVALID_SEAT_INDEX");

    const expectedLabel = seatIndex === 4 ? "Student 05" : "Student 04";

    assert.equal(student.displayLabel, expectedLabel, "B2_EXPECTED_LABEL_MISMATCH");

    context = {
      profile,
      seatIndex,
      label: expectedLabel,
      openSamples: 0,
      closedAfterOpen: false,
      exactFieldLabels: false,
      noRawCanaryLeak: false,
      noAutomaticInterventionFeedback: false
    };

    output.scenarios.push(context);

    const before = await sample("before-selection");

    assert.equal(
      before.hud.count, 0,
      "STALE_HUD_BEFORE_SELECTION"
    );
  }

  async function finish() {
    const final = await sample("final-boundary");

    assert.equal(final.hud.count, 0);

    assert.equal(output.scenarios.length, 4);

    const expectedPairs = [
      "hd:Student 04",
      "hd:Student 05",
      "retro:Student 04",
      "retro:Student 05"
    ];

    assert.deepEqual(
      output.scenarios.map(
        item => item.profile + ":" + item.label
      ).sort(),
      expectedPairs
    );

    assert.ok(output.scenarios.every(item =>
      item.openSamples > 0 &&
      item.closedAfterOpen &&
      item.exactFieldLabels &&
      item.noRawCanaryLeak &&
      item.noAutomaticInterventionFeedback
    ));

    assert.equal(output.privacyViolations, 0);

    output.verdict = "PASS";
  }

  return {
    sample,
    begin,
    configureRoster,
    finish
  };
};

  const b2RangeMargin = 0.025;
  assert.equal(
    C.interactionDistance, 2.5,
    "B2_INTERACTION_DISTANCE_CONTRACT_CHANGED"
  );

  const b2Matrix = report.browser.sameMountLifecycle = {
    scope: "REAL_CANONICAL_DEMO_NATIVE_SAME_MOUNT",
    rangePolicy: {
      applicationLimit: C.interactionDistance,
      diagnosticMargin: b2RangeMargin,
      diagnosticLimit:
        C.interactionDistance - b2RangeMargin
    },
    verdict: "FAIL",
    cases: [],
    privacy: {},
    documentReloadsPermitted: false,
    applicationStateInjection: false,
    interventionWriteAuthorization: "NONE"
  };

  const b2Observer = b2ObserverFactory(
    evaluate,
    sessionGuard,
    origin,
    b2Matrix.privacy
  );

  await b2Observer.sample("b2-initial");
  await b2Observer.configureRoster(expected);

  async function b2MountIdentity() {
    const result = await request(
      "DOM.getDocument",
      { depth: 0 }
    );

    const world = await request(
      "DOM.querySelector",
      {
        nodeId: result.root.nodeId,
        selector:
          'section.cw-world[data-elite-preview="true"]'
      }
    );

    assert.ok(
      world.nodeId > 0,
      "B2_WORLD_NODE_MISSING"
    );

    const canvas = await request(
      "DOM.querySelector",
      {
        nodeId: world.nodeId,
        selector:
          "canvas[data-elite-render-profile]"
      }
    );

    assert.ok(
      canvas.nodeId > 0,
      "B2_CANVAS_NODE_MISSING"
    );

    const w = await request(
      "DOM.describeNode",
      { nodeId: world.nodeId }
    );

    const c = await request(
      "DOM.describeNode",
      { nodeId: canvas.nodeId }
    );

    const identity = {
      worldBackendNodeId: w.node.backendNodeId,
      canvasBackendNodeId: c.node.backendNodeId,
      timeOrigin: await evaluate("performance.timeOrigin")
    };

    assert.ok(
      Number.isInteger(identity.worldBackendNodeId) &&
      identity.worldBackendNodeId > 0
    );

    assert.ok(
      Number.isInteger(identity.canvasBackendNodeId) &&
      identity.canvasBackendNodeId > 0
    );

    return identity;
  }

  async function b2Hud() {
    return evaluate(`(() => {
      const dialogs = [...document.querySelectorAll(
        '[role="dialog"][aria-label="Student intelligence"]'
      )];

      if (dialogs.length !== 1) {
        return { count: dialogs.length };
      }

      const dialog = dialogs[0];

      return {
        count: 1,

        label: dialog.querySelector(
          '.cw-world__student-hud-header strong'
        )?.textContent.trim() ?? null,

        rows: [...dialog.querySelectorAll(
          '.cw-world__student-hud-row'
        )].map(row => ({
          label: row.querySelector('dt')?.textContent.trim(),
          value: row.querySelector('dd')?.textContent.trim()
        }))
      };
    })()`);
  }

  async function b2AssertMount(item, mount, stage) {
    const actual = await b2MountIdentity();

    assert.deepEqual(
      actual,
      mount,
      "B2_UNEXPECTED_CLASSROOM_REMOUNT"
    );

    assert.equal(
      actual.timeOrigin,
      timeOrigin,
      "B2_UNEXPECTED_DOCUMENT_RELOAD"
    );

    const state = await read();

    assert.equal(
      state.profile,
      item.profile,
      "B2_RENDER_PROFILE_CHANGED"
    );

    assert.equal(state.world, true);

    assert.equal(
      input(state).captureErrors,
      0,
      "B2_TRACE_CAPTURE_ERROR"
    );

    assert.equal(
      input(state).capacityReached,
      false,
      "B2_TRACE_CAPACITY_REACHED"
    );

    const traceCount = events(state).length;

    if (item.mountChecks.length > 0) {
      assert.ok(
        traceCount >= item.mountChecks.at(-1).traceCount,
        "B2_NATIVE_TRACE_RESET"
      );
    }

    item.mountChecks.push({
      stage,
      sameWorld: true,
      sameCanvas: true,
      sameDocument: true,
      traceCount
    });

    return state;
  }

  async function b2Inspect(
    item, mount, student, anchor, stage
  ) {
    item.stage = stage + ":RELOCK";

    await relock();

    const mesh = active.scene.meshes.find(
      entry => entry.studentKey === student.studentKey
    );

    assert.ok(mesh, "B2_STUDENT_MESH_MISSING");

    const target = {
      x: mesh.position.x,
      y: mesh.position.y + mesh.bounds.max.y - 0.15,
      z: mesh.position.z - 0.015
    };

    item.stage = stage + ":AIM";

    const aimed = await aim(
      "b2-" + stage + "-" + student.studentKey,
      target
    );

    const ray = aimError(aimed, target);

    assert.ok(
      ray.distance < C.interactionDistance - b2RangeMargin,
      "B2_TARGET_OUTSIDE_INTERACTION_RANGE"
    );

    assert.ok(
      Math.hypot(ray.yaw, ray.pitch) <= 0.004,
      "B2_AIM_TOLERANCE"
    );

    assert.ok(
      distance(position(aimed), anchor) <= EPS,
      "B2_CAMERA_POSITION_CHANGED"
    );

    const count = events(aimed).length;

    item.stage = stage + ":NATIVE_E";

    await tap("KeyE");

    const inspected = await wait(
      "B2_" + stage + "_INSPECTING",
      state =>
        state.mode === "INSPECTING_STUDENT" &&
        state.gameplay === "false" &&
        state.pointerLocked === false &&
        state.diagnostics?.interaction?.pointerLocked === false &&
        last(state).inspecting === true &&
        last(state).pointerLocked === false
    );

    assert.deepEqual(
      outcomesSince(inspected, count),
      ["student-inspect"],
      "B2_SELECTION_EVENT_COUNT"
    );

    assert.deepEqual(last(inspected).activeKeys, []);

    const observed = await b2Hud();

    assert.deepEqual(
      observed,
      {
        count: 1,
        label: student.displayLabel,
        rows: student.rows
      },
      "B2_HUD_IDENTITY_OR_FIELD_MISMATCH"
    );

    assert.equal(observed.rows.length, 7);

    assert.ok(
      distance(position(inspected), anchor) <= EPS,
      "B2_CAMERA_MOVED_DURING_INSPECTION"
    );

    await b2Observer.sample(
      "b2-" + stage + "-open"
    );

    await b2AssertMount(
      item, mount, stage + "-open"
    );

    item.selections.push({
      stage,
      label: observed.label,
      fieldCount: observed.rows.length,
      exactExpectedFields: true,
      nativeInspectEvents: 1,
      rayDistance: ray.distance,
      angularError: Math.hypot(ray.yaw, ray.pitch)
    });

    await verifySafety();

    return observed;
  }

  async function b2Dismiss(
    item, mount, method, stage
  ) {
    item.stage = stage + ":DISMISS";

    const before = await read();
    const count = events(before).length;

    if (method === "Escape") {
      await tap("Escape");

    } else {
      const point = await evaluate(`(() => {
        const button = document.querySelector(
          'button[aria-label="Close student intelligence"]'
        );

        if (!button || button.disabled) return null;

        const r = button.getBoundingClientRect();

        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;

        const hit = document.elementFromPoint(x, y);

        return hit && button.contains(hit)
          ? { x, y } : null;
      })()`);

      assert.ok(point, "B2_CLOSE_BUTTON_MISSING");

      await click(point);
    }

    const dismissed = await wait(
      "B2_" + stage + "_DISMISSED",
      state =>
        state.mode === "PLAYING_UNLOCKED" &&
        state.pointerLocked === false &&
        state.gameplay === "false" &&
        last(state).inspecting === false
    );

    if (method === "Escape") {
      assert.equal(
        events(dismissed).slice(count).filter(
          event =>
            event.kind === "inspection-dismissed"
        ).length,
        1
      );
    }

    assert.deepEqual(
      await b2Hud(),
      { count: 0 },
      "B2_STALE_HUD_AFTER_DISMISSAL"
    );

    await b2Observer.sample(
      "b2-" + stage + "-closed"
    );

    await b2AssertMount(
      item, mount, stage + "-closed"
    );

    item.dismissals.push({
      stage,
      method,
      hudAbsent: true,
      pointerUnlocked: true
    });

    await verifySafety();
  }

  async function b2RunSameMount(
    profile, student, originalObserved, mount
  ) {
    const alternate = expected[3];

    assert.equal(student.displayLabel, "Student 05");
    assert.equal(alternate.displayLabel, "Student 04");

    assert.notEqual(
      student.studentKey,
      alternate.studentKey
    );

    const item = {
      profile,
      initialLabel: student.displayLabel,
      switchTarget: alternate.displayLabel,
      verdict: "FAIL",
      stage: "ORIGINAL_DISMISSAL",
      mountChecks: [],
      selections: [],
      dismissals: [],
      movementGuard: "NOT_CERTIFIED"
    };

    b2Matrix.cases.push(item);

    console.log(
      "B2_SAME_MOUNT_PROFILE=" + profile
    );

    assert.deepEqual(
      await b2Hud(),
      { count: 0 }
    );

    const initial = await b2AssertMount(
      item, mount, "original-dismissed"
    );

    const anchor = position(initial);

    /*
     * Confirm that the second target is reachable
     * from the existing camera position before
     * attempting the native selection sequence.
     */
    const alternateMesh = active.scene.meshes.find(
      entry => entry.studentKey === alternate.studentKey
    );

    assert.ok(alternateMesh);

    const alternateTarget = {
      x: alternateMesh.position.x,
      y: alternateMesh.position.y +
        alternateMesh.bounds.max.y - 0.15,
      z: alternateMesh.position.z - 0.015
    };

    const alternateDistance = Math.hypot(
      alternateTarget.x - anchor.x,
      alternateTarget.y - anchor.y,
      alternateTarget.z - anchor.z
    );

    item.switchTargetDistance = alternateDistance;
    item.switchTargetClearance =
      C.interactionDistance - alternateDistance;

    assert.ok(
      alternateDistance < C.interactionDistance - b2RangeMargin,
      "B2_ALTERNATE_TARGET_OUT_OF_RANGE"
    );

    await b2Observer.begin(profile, 4, student);

    const reopened = await b2Inspect(
      item,
      mount,
      student,
      anchor,
      "REOPEN"
    );

    assert.deepEqual(
      reopened,
      originalObserved,
      "B2_REOPEN_CHANGED_STUDENT_DATA"
    );

    item.reopenExactOriginal = true;

    await b2Dismiss(
      item, mount, "Escape", "REOPEN"
    );

    await b2Observer.begin(profile, 3, alternate);

    const switched = await b2Inspect(
      item,
      mount,
      alternate,
      anchor,
      "SWITCH"
    );

    assert.notEqual(
      switched.label,
      reopened.label,
      "B2_STALE_IDENTITY_AFTER_SWITCH"
    );

    /*
     * Verify that native movement remains blocked
     * while inspecting the switched student.
     */
    item.stage = "SWITCH_MOVEMENT_GUARD";

    const beforeMove = await read();
    const targetFrame = frame(beforeMove) + 20;

    await key("KeyW", true);

    try {
      const held = await wait(
        "B2_SWITCH_MOVEMENT_GUARD",
        state =>
          state.mode === "INSPECTING_STUDENT" &&
          state.pointerLocked === false &&
          frame(state) >= targetFrame
      );

      assert.ok(
        distance(
          position(held),
          position(beforeMove)
        ) <= EPS,
        "B2_MOVEMENT_WHILE_INSPECTING"
      );

      assert.deepEqual(last(held).activeKeys, []);

    } finally {
      await key("KeyW", false);
    }

    assert.deepEqual(
      await b2Hud(),
      switched
    );

    await b2Observer.sample(
      "b2-switch-movement-guard"
    );

    item.movementGuard = "PASS";

    await b2Dismiss(
      item, mount, "Close button", "SWITCH"
    );

    const final = await b2AssertMount(
      item, mount, "sequence-complete"
    );

    assert.ok(
      distance(position(final), anchor) <= EPS
    );

    assert.ok(
      item.mountChecks.at(-1).traceCount >
        item.mountChecks[0].traceCount,
      "B2_TRACE_DID_NOT_ADVANCE"
    );

    item.samePosition = true;
    item.sameMount = true;
    item.stage = "COMPLETE";
    item.verdict = "PASS";

    console.log(
      "B2_SAME_MOUNT_PROFILE_PASS=" + profile
    );
  }

  async function c1NativeCase(mount, expected) {
  assert.equal(interventionMode, true);
  const proof = c1Proof;

  proof.stage = "PRE_APPROVAL";

  const student = expected[3];

  assert.equal(student.displayLabel, "Student 04");
  assert.equal(student.studentKey, "student-04");
  assert.equal(matrix.sessions.length, 1);

  proof.activeAnalysisId = matrix.sessions[0].id;

  assert.ok(
    typeof proof.activeAnalysisId === "string" &&
    proof.activeAnalysisId.length > 0
  );

  const anchor = position(await read());

  async function poll(label, operation, accept, timeout = 15000) {
    const deadline = Date.now() + timeout;

    while (Date.now() < deadline) {
      const value = await operation();

      if (accept(value)) return value;

      await sleep(50);
    }

    throw new Error("C1_TIMEOUT:" + label);
  }

  async function ui() {
    return evaluate(`(() => {
      const dialog = document.querySelector(
        '[role="dialog"][aria-label="Student intelligence"]'
      );

      const button = dialog?.querySelector(
        '.classroom-world__teacher-intervention-trigger'
      );

      const feedback = dialog?.querySelector(
        '.classroom-world__teacher-intervention-status'
      );

      let point = null;

      if (button) {
        const r = button.getBoundingClientRect();

        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;

        const hit = document.elementFromPoint(x, y);

        if (hit && button.contains(hit)) {
          point = { x, y };
        }
      }

      return {
        label: dialog?.querySelector(
          '.cw-world__student-hud-header strong'
        )?.textContent.trim() ?? null,

        buttonText: button?.textContent.trim() ?? null,
        disabled: button?.disabled ?? null,
        busy: button?.getAttribute("aria-busy") ?? null,
        phase: feedback?.dataset.phase ?? null,
        role: feedback?.getAttribute("role") ?? null,
        live: feedback?.getAttribute("aria-live") ?? null,
        feedback: feedback?.textContent.trim() ?? null,
        errors: dialog?.querySelectorAll('[role="alert"]').length ?? 0,
        point
      };
    })()`);
  }

function c1ScanPrivacy(input, env) {
  const {
    document, location,
    localStorage, sessionStorage
  } = env;

  const hits = (value, tokens) => {
    const text = String(value ?? "").toLowerCase();

    return tokens.filter(token =>
      text.includes(token.toLowerCase())
    ).length;
  };

  const allTokens = [...new Set([
    ...input.tokens,
    ...input.safeKeys,
    ...input.safeLabels
  ])];

  const hudTokens = [...new Set([
    ...input.tokens,
    ...input.safeKeys
  ])];

  const dialogs = [...document.querySelectorAll(
    '[role="dialog"][aria-label="Student intelligence"]'
  )];

  const hud = dialogs[0] ?? null;

  const selector =
    ".cw-world__student-hud-header strong";

  const header = hud?.querySelector(selector);

  const headerOK = input.expectedLabel === null
    ? dialogs.length === 0
    : dialogs.length === 1 &&
      !!header &&
      header.childElementCount === 0 &&
      header.textContent.trim() === input.expectedLabel;

  const legacyHudHits = hits(
    hud?.outerHTML,
    input.tokens
  );

  const headerCanaryHits = hits(
    header?.textContent,
    input.tokens
  );

  // Detached copy only. Never mutate the live HUD.
  const copy = hud?.cloneNode(true);

  const headerMasked =
    !!copy &&
    headerOK &&
    input.expectedLabel !== null;

  if (headerMasked) {
    copy.querySelector(selector).textContent = "";
  }

  const url = new URL(location.href);

  const flags = {
    cwElitePreview: "1",
    cwEliteRender: "retro",
    cwDiagnostics: "1",
    cwTrace: "1"
  };

  const keys = [...url.searchParams.keys()];

  function storageOK(storage, local) {
    for (let i = 0; i < storage.length; i++) {
      const key = storage.key(i);
      const value = storage.getItem(key);

      if (
        !local ||
        key !== "lotuslearn-theme" ||
        !["light", "dark", "system"].includes(value) ||
        hits(key, allTokens) ||
        hits(value, allTokens)
      ) {
        return false;
      }
    }

    return true;
  }

  return {
    originOK: url.origin === input.origin,

    urlOK:
      url.pathname === "/" &&
      !url.hash &&
      !url.username &&
      !url.password &&
      keys.length === 4 &&
      new Set(keys).size === 4 &&
      Object.entries(flags).every(
        ([k, v]) => url.searchParams.get(k) === v
      ),

    urlHits: hits(
      decodeURIComponent(url.href),
      allTokens
    ),

    hudCount: dialogs.length,
    headerOK,
    headerMasked,
    headerCanaryHits,
    legacyHudHits,

    hudHits: hits(copy?.outerHTML, hudTokens),

    localOK: storageOK(localStorage, true),
    sessionOK: storageOK(sessionStorage, false)
  };
}

async function privacy(stage, expectedLabel = null) {
  proof.stage = stage + ":PRIVACY";

  const tokens = sessionGuard.expected.submissions
    .flatMap(item => [item.studentId, item.studentText])
    .filter(x => typeof x === "string" && x.length >= 3);

  tokens.push(proof.activeAnalysisId);

  if (c1Guard.record) {
    tokens.push(c1Guard.record.wire.interventionKey);
  }

  const safeKeys = expected.map(x => x.studentKey);
  const safeLabels = expected.map(x => x.displayLabel);

  assert.equal(safeKeys.length, 12);
  assert.equal(new Set(safeKeys).size, 12);
  assert.equal(new Set(safeLabels).size, 12);

  assert.ok(
    expectedLabel === null ||
    safeLabels.includes(expectedLabel),
    "C1_UNAPPROVED_HEADER_LABEL"
  );

  const input = {
    tokens,
    safeKeys,
    safeLabels,
    expectedLabel,
    origin
  };

  const sample = await evaluate(
    "(" + c1ScanPrivacy.toString() + ")(" +
    JSON.stringify(input) +
    ", { document, location, localStorage, sessionStorage })"
  );

  // Preserve evidence BEFORE assertions.
  proof.privacy.push({ stage, ...sample });

  if (stage === "APPROVAL_TARGET") {
    const reproduced =
      sample.legacyHudHits === 1 &&
      sample.headerCanaryHits === 1 &&
      sample.headerMasked === true &&
      sample.hudHits === 0;

    proof.identityCollisionRecovery = {
      classification: reproduced
        ? "LEGACY_HEADER_FALSE_POSITIVE_REPRODUCED"
        : "PREVIOUS_FAILURE_NOT_CONCLUSIVELY_REPRODUCED",

      legacyHudHits: sample.legacyHudHits,
      headerCanaryHits: sample.headerCanaryHits,
      correctedHudHits: sample.hudHits,
      rawValuesExported: false
    };
  }

  assert.equal(sample.originOK, true, "C1_WRONG_ORIGIN");
  assert.equal(sample.urlOK, true, "C1_URL_POLICY");
  assert.equal(sample.urlHits, 0, "C1_URL_CANARY_HIT");
  assert.equal(sample.headerOK, true, "C1_HEADER_CONTRACT");
  assert.equal(sample.hudHits, 0, "C1_HUD_CANARY_HIT");
  assert.equal(sample.localOK, true, "C1_LOCAL_STORAGE");
  assert.equal(sample.sessionOK, true, "C1_SESSION_STORAGE");
}

  async function open(targetStudent, stage) {
    proof.stage = stage;

    await relock();

    const mesh = active.scene.meshes.find(
      x => x.studentKey === targetStudent.studentKey
    );

    assert.ok(mesh, "C1_STUDENT_MESH_MISSING");

    const target = {
      x: mesh.position.x,
      y: mesh.position.y + mesh.bounds.max.y - 0.15,
      z: mesh.position.z - 0.015
    };

    const aimed = await aim("c1-" + stage, target);
    const ray = aimError(aimed, target);

    assert.ok(
      ray.distance < C.interactionDistance - 0.025
    );

    assert.ok(Math.hypot(ray.yaw, ray.pitch) <= 0.004);

    const count = events(aimed).length;

    await tap("KeyE");

    const inspected = await wait(
      "C1_INSPECT_" + stage,
      s =>
        s.mode === "INSPECTING_STUDENT" &&
        s.pointerLocked === false &&
        s.gameplay === "false" &&
        last(s).inspecting === true
    );

    assert.deepEqual(
      outcomesSince(inspected, count),
      ["student-inspect"]
    );

    assert.deepEqual(
      await b2Hud(),
      {
        count: 1,
        label: targetStudent.displayLabel,
        rows: targetStudent.rows
      }
    );

    assert.deepEqual(await b2MountIdentity(), mount);

    assert.ok(
      distance(position(inspected), anchor) <= EPS
    );

    await privacy(stage, targetStudent.displayLabel);

    proof.selections.push({
      stage,
      label: targetStudent.displayLabel,
      exactFields: 7,
      sameMount: true
    });
  }

  async function close(stage) {
    proof.stage = stage;

    await tap("Escape");

    await wait(
      "C1_CLOSE_" + stage,
      s =>
        s.mode === "PLAYING_UNLOCKED" &&
        s.pointerLocked === false &&
        last(s).inspecting === false
    );

    assert.deepEqual(await b2Hud(), { count: 0 });
    assert.deepEqual(await b2MountIdentity(), mount);

    await privacy(stage);
  }

  try {
    await open(student, "APPROVAL_TARGET");

    const initial = await ui();

    assert.equal(initial.label, "Student 04");
    assert.equal(initial.buttonText, "APPLY INTERVENTION");
    assert.equal(initial.disabled, false);
    assert.equal(initial.busy, "false");
    assert.equal(initial.phase, null);
    assert.equal(initial.errors, 0);
    assert.ok(initial.point);

    assert.ok(student.rows.some(row =>
      row.label === "RECOMMENDED ACTIONS" &&
      row.value.trim().length > 0
    ));

    assert.equal(c1Guard.attempts, 0);
    assert.equal((await c1ReadRows("before-approval")).length, 0);

    proof.noWriteBeforeApproval = true;

    c1Guard.studentKey = student.studentKey;
    c1Guard.analysisKey = proof.activeAnalysisId;
    c1Guard.approvedAt = Date.now();
    c1Guard.armed = true;

    proof.stage = "NATIVE_APPROVAL";

    await click(initial.point);

    proof.nativeApprovalDispatched = true;

    let record = await poll(
      "INTERVENTION_REQUEST",
      () => c1Guard.record,
      Boolean
    );

    assert.equal(c1Guard.armed, false);

    const pendingUI = await poll(
      "PENDING_FEEDBACK",
      ui,
      s =>
        s.phase === "pending" &&
        s.disabled === true &&
        s.busy === "true" &&
        s.buttonText === "SAVING..."
    );

    assert.equal(pendingUI.role, "status");
    assert.equal(pendingUI.live, "polite");
    assert.equal(pendingUI.errors, 0);

    proof.pendingObserved = true;

    await privacy("pending", student.displayLabel);

    assert.equal(
      (await c1ReadRows("request-held")).length,
      0
    );

    proof.zeroRowsWhileRequestHeld = true;

    /*
     * Accidental repeat while actual control is disabled.
     */
    await click(initial.point);
    await sleep(200);

    assert.equal(c1Guard.attempts, 1);
    assert.equal(c1Guard.rejections.length, 0);
    assert.equal((await ui()).disabled, true);

    proof.accidentalPendingRepeatBlocked = true;

    /*
     * Release the original, unchanged request.
     * No mock HTTP response.
     */

    /*
     * Fail the first approved request before forwarding.
     * This is controlled network failure, not server failure.
     */
    proof.stage = "CONTROLLED_NETWORK_FAILURE";

    const firstRecord = record;

    c1Guard.release = true;

    await poll(
      "FIRST_REQUEST_INJECTED_FAILURE",
      () => firstRecord,
      r =>
        r.failed === true &&
        r.injectedFailure === true &&
        r.injectionCompleted === true
    );

    assert.equal(firstRecord.status, undefined);
    assert.equal(firstRecord.finished, undefined);

    const failedUI = await poll(
      "ACTUAL_ERROR_FEEDBACK",
      ui,
      s =>
        s.phase === "error" &&
        s.disabled === false &&
        s.busy === "false" &&
        s.buttonText === "APPLY INTERVENTION"
    );

    assert.equal(failedUI.role, "alert");
    assert.equal(failedUI.live, "assertive");
    assert.equal(failedUI.errors, 1);

    assert.ok(
      failedUI.feedback.includes("INTERVENTION FAILED")
    );

    assert.ok(failedUI.point);

    proof.failureInjection = {
      type: "CDP_FETCH_FAIL_REQUEST",
      stage: "BEFORE_BACKEND_FORWARD",
      injected: true,
      backendHttpResponseObserved: false,
      errorFeedback: "INTERVENTION FAILED",
      accessibleAlert: true,
      firstWireSha256: firstRecord.bodySha256,
      firstInterventionKey: firstRecord.wire.interventionKey
    };

    await privacy("controlled-failure", student.displayLabel);

    assert.equal(
      (await c1ReadRows("after-controlled-failure")).length,
      0
    );

    assert.equal(c1Guard.attempts, 1);
    assert.equal(c1Guard.rejections.length, 0);
    assert.equal(c1Guard.armed, false);

    assert.deepEqual(await b2MountIdentity(), mount);

    /*
     * Explicit retry through the real native control.
     * Do not reset the App retry cache.
     * Do not modify the original request or UUID.
     */
    proof.stage = "NATIVE_RETRY";

    c1Guard.record = null;
    c1Guard.release = false;
    c1Guard.armed = true;

    await click(failedUI.point);

    proof.nativeRetryDispatched = true;

    record = await poll(
      "RETRY_INTERVENTION_REQUEST",
      () => c1Guard.record,
      Boolean
    );

    assert.equal(c1Guard.attempts, 2);
    assert.equal(c1Guard.armed, false);

    assert.notEqual(
      record.networkId,
      firstRecord.networkId
    );

    assert.deepEqual(record.wire, firstRecord.wire);

    assert.equal(
      record.bodySha256,
      firstRecord.bodySha256
    );

    proof.retryIdentity = {
      exactWireBytes: true,
      sameInterventionKey: true,
      sameCreatedAt: true,
      sameStudentKey: true,
      sameAnalysisKey: true,
      firstWireSha256: firstRecord.bodySha256,
      retryWireSha256: record.bodySha256
    };

    const retryPending = await poll(
      "RETRY_PENDING_FEEDBACK",
      ui,
      s =>
        s.phase === "pending" &&
        s.disabled === true &&
        s.busy === "true" &&
        s.buttonText === "SAVING..."
    );

    assert.equal(retryPending.role, "status");
    assert.equal(retryPending.live, "polite");
    assert.equal(retryPending.errors, 0);

    proof.retryPendingObserved = true;

    await privacy("retry-pending", student.displayLabel);

    assert.equal(
      (await c1ReadRows("retry-request-held")).length,
      0
    );

    assert.deepEqual(await b2MountIdentity(), mount);

    // The original success path releases attempt 2.

    proof.stage = "RELEASE_REAL_POST";

    c1Guard.release = true;

    await poll(
      "ACTUAL_HTTP_COMPLETION",
      () => record,
      r => r.finished || r.failed,
      90000
    );

    assert.equal(record.failed, undefined);
    assert.equal(record.status, 201);

    const response = await request(
      "Network.getResponseBody",
      { requestId: record.networkId }
    );

    const body = response.base64Encoded
      ? Buffer.from(response.body, "base64").toString("utf8")
      : response.body;

    const ack = JSON.parse(body);

    assert.equal(ack.ok, true);
    assert.equal(ack.created, true);

    const wire = record.wire;

    c1MatchRecord(ack.intervention, wire);

    proof.httpStatus = record.status;
    proof.created = ack.created;
    proof.realAckMatched = true;
    proof.ackAnalysisKey = ack.intervention.analysisKey;

    proof.request = {
      interventionKey: wire.interventionKey,
      studentKey: wire.studentKey,
      actionType: wire.actionType,
      createdAt: wire.createdAt,
      provenance: wire.provenance,
      analysisKey: wire.provenance.analysisKey
    };

    const savedUI = await poll(
      "SUCCESS_FEEDBACK",
      ui,
      s => s.phase === "success" && s.disabled === false
    );

    assert.equal(savedUI.busy, "false");
    assert.equal(savedUI.role, "status");
    assert.equal(savedUI.live, "polite");
    assert.equal(savedUI.errors, 0);
    assert.ok(savedUI.feedback.includes("INTERVENTION SAVED"));

    proof.successFeedback = true;

    const rows = await c1ReadRows("after-real-ack");

    assert.equal(rows.length, 1);
    c1MatchRecord(rows[0], wire);

    proof.durableRowMatched = true;

    proof.databaseAnalysisKey = rows[0].analysisKey;

    assert.equal(proof.databaseAnalysisKey, proof.activeAnalysisId);
    assert.equal(proof.ackAnalysisKey, proof.activeAnalysisId);
    assert.equal(proof.request.analysisKey, proof.activeAnalysisId);

    proof.analysisAssociation = "LINKED_TO_ACTIVE_ANALYSIS";

    await privacy("success", student.displayLabel);

    await close("POST_APPROVAL_CLOSE");

    await open(student, "REOPEN_AFTER_APPROVAL");

    assert.equal((await ui()).phase, null);
    assert.equal((await ui()).disabled, false);

    proof.noStaleFeedbackOnReopen = true;

    await close("REOPEN_CLOSE");

    await open(expected[4], "SWITCH_AFTER_APPROVAL");

    assert.equal((await ui()).label, "Student 05");
    assert.equal((await ui()).phase, null);

    proof.noStaleFeedbackAfterSwitch = true;

    await close("SWITCH_CLOSE");

    const final = await c1ReadRows("after-reopen-switch");

    assert.equal(final.length, 1);
    c1MatchRecord(final[0], wire);

    assert.equal(c1Guard.attempts, 2);
    assert.equal(c1Guard.rejections.length, 0);
    assert.equal(c1Guard.records.length, 2);

    proof.controlledFailureCount = 1;
    proof.successfulRetryCount = 1;

    await verifySafety();

    proof.stage = "COMPLETE";
    proof.verdict = "PASS";

  } catch (error) {
    proof.failure = {
      stage: proof.stage,
      name: error.name,
      code: error.code ?? null,
      frames: String(error.stack ?? "")
        .split(/\r?\n/)
        .filter(line => /^\s*at\s/.test(line))
        .slice(0, 10)
    };

    throw error;

  } finally {
    c1Guard.armed = false;

    if (!c1Guard.release) c1Guard.abort = true;
  }
}

async function b2Finish() {
    await b2Observer.finish();

    assert.equal(b2Matrix.cases.length, 2);

    assert.deepEqual(
      b2Matrix.cases.map(item => item.profile).sort(),
      ["hd", "retro"]
    );

    assert.ok(b2Matrix.cases.every(item =>
      item.verdict === "PASS" &&
      item.sameMount === true &&
      item.samePosition === true &&
      item.reopenExactOriginal === true &&
      item.movementGuard === "PASS" &&
      item.selections.length === 2 &&
      item.dismissals.length === 2 &&
      item.mountChecks.length === 6
    ));

    assert.equal(b2Matrix.privacy.verdict, "PASS");
    assert.equal(b2Matrix.privacy.scenarios.length, 4);
    assert.equal(b2Matrix.privacy.privacyViolations, 0);

    assert.equal(
      b2Matrix.privacy.urlPolicy.invalidSamples,
      0
    );

    assert.equal(
      b2Matrix.privacy.urlPolicy.studentIdentityHits,
      0
    );

    assert.equal(
      b2Matrix.privacy.urlPolicy.scenarioParameterSamples,
      0
    );

    assert.equal(sessionGuard.records.length, 1);
    assert.equal(sessionGuard.rejections.length, 0);
    assert.equal(sessionGuard.armed, false);

    b2Matrix.verdict = "PASS";

    report.gates.sameMountLifecycle = "PASS";

    console.log("B2_SAME_MOUNT_REOPEN=2/2_PASS");
    console.log("B2_SAME_MOUNT_SWITCH=2/2_PASS");
    console.log("B2_SAME_MOUNT_LIFECYCLE=PASS");
  }

await qa87fObserver.configureRoster(expected);

  // Test two different student identities per render profile.
  // Each scenario remounts the real classroom through its menu
  // while retaining the actual active analysis in the same SPA.

  for (const profile of ["retro", "hd"]) {
    for (const seatIndex of [0, 4]) {
      const student = expected[seatIndex];
await qa87fObserver.begin(profile, seatIndex, student);

      await begin(
        profile,
        "select-" + student.studentKey,
        expected
      );

      const b2Mount = seatIndex === 4
        ? await b2MountIdentity() : null;

      // Certified obstacle-free route to the front aisle.

      await moveToContact("KeyS", "wall", "rear-wall");
      await moveToContact("KeyA", "wall", "left-wall");
      await moveToContact("KeyW", "wall", "front-wall");

      if (seatIndex === 4) {
        await moveToContact(
          "KeyD", "teacher-desk", "teacher-desk"
        );
      }

      const mesh = active.scene.meshes.find(
        item => item.studentKey === student.studentKey
      );

      assert.ok(mesh);

      const target = {
        x: mesh.position.x,
        y: mesh.position.y + mesh.bounds.max.y - 0.15,
        z: mesh.position.z - 0.015
      };

      const aimed = await aim(
        student.studentKey + "-head", target
      );

      const ray = aimError(aimed, target);

      assert.ok(
        ray.distance < C.interactionDistance - 0.05,
        "STUDENT_TARGET_OUTSIDE_INTERACTION_RANGE"
      );

      assert.ok(Math.hypot(ray.yaw, ray.pitch) <= 0.004);

      const count = events(aimed).length;

      // Native E plus a genuine autorepeat event.
      // A successful selection must produce exactly one
      // student-inspect transition and release pointer lock.

      await key("KeyE", true);

      try {
        await request("Input.dispatchKeyEvent", {
          type: "rawKeyDown",
          key: "e",
          code: "KeyE",
          windowsVirtualKeyCode: 69,
          nativeVirtualKeyCode: 69,
          autoRepeat: true
        });
      } finally {
        await key("KeyE", false);
      }

      const inspecting = await wait(
        student.studentKey + ":INSPECTING",
        s =>
          s.mode === "INSPECTING_STUDENT" &&
          s.gameplay === "false" &&
          s.pointerLocked === false &&
          s.diagnostics?.interaction?.pointerLocked === false &&
          last(s).inspecting === true &&
          last(s).pointerLocked === false
      );

      assert.deepEqual(
        outcomesSince(inspecting, count),
        ["student-inspect"]
      );

      assert.deepEqual(last(inspecting).activeKeys, []);

      const observed = await hud();

      active.selection = {
        expectedStudentKey: student.studentKey,
        expectedLabel: student.displayLabel,
        observedLabel: observed.label ?? null,
        expectedRows: student.rows,
        observedRows: observed.rows ?? [],
        rayDistance: ray.distance,
        outcomes: outcomesSince(inspecting, count),
        verdict: "FAIL"
      };

      assert.deepEqual(observed, {
        count: 1,
        label: student.displayLabel,
        rows: student.rows
      });

      active.selection.verdict = "PASS";

      // Verify that gameplay stays frozen during inspection.

      const positionBefore = position(inspecting);
      const targetFrame = frame(inspecting) + 20;

      await key("KeyW", true);

      let held;

      try {
        held = await wait(
          "HUD_MOVEMENT_GUARD",
          s =>
            s.mode === "INSPECTING_STUDENT" &&
            s.pointerLocked === false &&
            frame(s) >= targetFrame
        );

        assert.ok(
          distance(position(held), positionBefore) <= EPS
        );

        assert.deepEqual(last(held).activeKeys, []);
      } finally {
        await key("KeyW", false);
      }

      assert.deepEqual(await hud(), observed);

      active.movementGuard = "PASS";

      await capture("student-hud");

      // Exercise both public dismissal paths.

      if (seatIndex === 0) {
        const dismissCount = events(await read()).length;

        await tap("Escape");

        const dismissed = await wait(
          "ESCAPE_DISMISSAL",
          s => s.mode === "PLAYING_UNLOCKED" &&
            s.pointerLocked === false &&
            s.gameplay === "false" &&
            last(s).inspecting === false
        );

        assert.equal(
          events(dismissed).slice(dismissCount).filter(
            event => event.kind === "inspection-dismissed"
          ).length,
          1
        );

        active.dismissal = {
          method: "Escape",
          verdict: "PASS"
        };

      } else {
        const point = await evaluate(`(() => {
          const button = document.querySelector(
            'button[aria-label="Close student intelligence"]'
          );

          if (!button || button.disabled) return null;

          const r = button.getBoundingClientRect();

          const x = r.left + r.width / 2;
          const y = r.top + r.height / 2;

          const hit = document.elementFromPoint(x, y);

          return hit && button.contains(hit)
            ? { x, y } : null;
        })()`);

        assert.ok(point);

        await click(point);

        await wait(
          "NATIVE_CLOSE_BUTTON_DISMISSAL",
          s => s.mode === "PLAYING_UNLOCKED" &&
            s.pointerLocked === false &&
            s.gameplay === "false" &&
            last(s).inspecting === false
        );

        active.dismissal = {
          method: "Close button",
          verdict: "PASS"
        };
      }

      assert.deepEqual(await hud(), { count: 0 });

      await capture("dismissed");

      if (seatIndex === 4) {
        await b2RunSameMount(
          profile, student, observed, b2Mount
        );
        if (profile === "retro") {
          await c1NativeCase(b2Mount, expected);
        }

      }

      await finishCase();
    }

    const profileResult = matrix.profiles.find(
      item => item.profile === profile
    );

    assert.equal(profileResult.scenarios.length, 3);

    assert.ok(profileResult.scenarios.every(
      item => item.verdict === "PASS"
    ));

    profileResult.verdict = "PASS";
  }

  assert.equal(sessionGuard.records.length, 1);
  assert.equal(sessionGuard.rejections.length, 0);
  assert.equal(sessionGuard.armed, false);

  assert.equal(
    await evaluate("performance.timeOrigin"), timeOrigin
  );
await b2Finish();
  await qa87fObserver.finish();
// R2: original evaluate was never replaced.
}
  await runRosterCases(createAnalysis, clickText, overview, sidebar);
}

  try {
    await runAimScenarios();

    matrix.verdict = "PASS";

    report.gates.rosterMatrix = "PASS";

    console.log("REAL_ROSTER_SCENARIOS=6/6_PASS");
    console.log("NATIVE_STUDENT_SELECTIONS=4/4_PASS");

  } catch (error) {
    matrix.failure = redact(error.message);

    if (active) active.failure = matrix.failure;

    throw error;

  } finally {
    sessionGuard.armed = false;

    try {
      assert.equal(await evaluate(
        "window.__llqa87eDSceneProbe?.dispose() ?? true"
      ), true);
    } catch (error) {
      recordError(error);
    }

    for (const code of [...pressed]) {
      try {
        await key(code, false);
      } catch (error) {
        recordError(error);
      }
    }
  }
}

  return await runMovementAcceptance(args);
}



const B2C_FIXTURE_JSX = "\nimport React, { useState } from \"react\";\nimport { createRoot } from \"react-dom/client\";\n\nimport World from \"../../src/components/classroomWorld/EliteClassroomPreviewWorld.jsx\";\n\nimport {\n  createStudentIntelligenceBridge\n} from \"../../src/components/classroomWorld/studentIntelligenceBridge.js\";\n\nconst input = {\"a\":{\"observations\":[{\"studentId\":\"llqa-b2c-private-A-1\",\"demonstratedUnderstanding\":[\"Identifies the main idea\",\"LLQA_PRIVATE_A_demonstratedUnderstanding_llqa-b2c-private-A-1\"],\"misconceptions\":[\"Confuses supporting detail with main idea\",\"LLQA_PRIVATE_A_misconceptions_llqa-b2c-private-A-1\"],\"supportingEvidence\":[\"Evidence remains outside Classroom World\",\"LLQA_PRIVATE_A_supportingEvidence_llqa-b2c-private-A-1\"],\"rubricAlignment\":[],\"confidence\":0.25,\"evidenceStrength\":\"moderate\",\"recommendedSupportLevel\":\"targeted\"},{\"studentId\":\"llqa-b2c-private-A-2\",\"demonstratedUnderstanding\":[\"Uses context clues\",\"LLQA_PRIVATE_A_demonstratedUnderstanding_llqa-b2c-private-A-2\"],\"misconceptions\":[\"LLQA_PRIVATE_A_misconceptions_llqa-b2c-private-A-2\"],\"supportingEvidence\":[\"LLQA_PRIVATE_A_supportingEvidence_llqa-b2c-private-A-2\"],\"rubricAlignment\":[],\"confidence\":0.25,\"evidenceStrength\":\"strong\",\"recommendedSupportLevel\":\"low\"}],\"misconceptionClusters\":[{\"clusterId\":\"cluster-1\",\"misconceptionTitle\":\"Confuses supporting detail with main idea\",\"explanation\":\"Internal analysis detail\",\"affectedStudentIds\":[\"llqa-b2c-private-A-1\"],\"studentCount\":1,\"percentageAffected\":50,\"evidenceExamples\":[\"Evidence text must not enter Classroom World\"],\"teachingPriority\":\"high\",\"confidence\":0.9,\"evidenceStrength\":\"strong\",\"recommendedInstructionalResponse\":\"Model main-idea versus detail classification\"}],\"interventions\":[{\"interventionId\":\"intervention-1\",\"clusterId\":\"cluster-1\",\"targetMisconceptionTitle\":\"Confuses supporting detail with main idea\",\"title\":\"Main idea sorting mini-lesson\",\"supportTier\":\"targeted\",\"rationale\":\"Internal rationale\",\"suggestedActivity\":\"Sort statements into main ideas and details\",\"teacherScript\":\"Teacher-only script must not enter Classroom World\",\"exampleQuestion\":\"Teacher-only example question\",\"exitTicketQuestion\":\"Teacher-only exit ticket\"}],\"analysisVersion\":\"llqa-b2c-fixture-A\",\"sourceType\":\"lotuslearn-analysis\"},\"b\":{\"observations\":[{\"studentId\":\"llqa-b2c-private-B-1\",\"demonstratedUnderstanding\":[\"Identifies the main idea\",\"LLQA_PRIVATE_B_demonstratedUnderstanding_llqa-b2c-private-B-1\"],\"misconceptions\":[\"Confuses supporting detail with main idea\",\"LLQA_PRIVATE_B_misconceptions_llqa-b2c-private-B-1\"],\"supportingEvidence\":[\"Evidence remains outside Classroom World\",\"LLQA_PRIVATE_B_supportingEvidence_llqa-b2c-private-B-1\"],\"rubricAlignment\":[],\"confidence\":0.85,\"evidenceStrength\":\"moderate\",\"recommendedSupportLevel\":\"targeted\"},{\"studentId\":\"llqa-b2c-private-B-2\",\"demonstratedUnderstanding\":[\"Uses context clues\",\"LLQA_PRIVATE_B_demonstratedUnderstanding_llqa-b2c-private-B-2\"],\"misconceptions\":[\"LLQA_PRIVATE_B_misconceptions_llqa-b2c-private-B-2\"],\"supportingEvidence\":[\"LLQA_PRIVATE_B_supportingEvidence_llqa-b2c-private-B-2\"],\"rubricAlignment\":[],\"confidence\":0.85,\"evidenceStrength\":\"strong\",\"recommendedSupportLevel\":\"low\"}],\"misconceptionClusters\":[{\"clusterId\":\"cluster-1\",\"misconceptionTitle\":\"Confuses supporting detail with main idea\",\"explanation\":\"Internal analysis detail\",\"affectedStudentIds\":[\"llqa-b2c-private-B-1\"],\"studentCount\":1,\"percentageAffected\":50,\"evidenceExamples\":[\"Evidence text must not enter Classroom World\"],\"teachingPriority\":\"high\",\"confidence\":0.9,\"evidenceStrength\":\"strong\",\"recommendedInstructionalResponse\":\"Model main-idea versus detail classification\"}],\"interventions\":[{\"interventionId\":\"intervention-1\",\"clusterId\":\"cluster-1\",\"targetMisconceptionTitle\":\"Confuses supporting detail with main idea\",\"title\":\"Main idea sorting mini-lesson\",\"supportTier\":\"targeted\",\"rationale\":\"Internal rationale\",\"suggestedActivity\":\"Sort statements into main ideas and details\",\"teacherScript\":\"Teacher-only script must not enter Classroom World\",\"exampleQuestion\":\"Teacher-only example question\",\"exitTicketQuestion\":\"Teacher-only exit ticket\"}],\"analysisVersion\":\"llqa-b2c-fixture-B\",\"sourceType\":\"lotuslearn-analysis\"},\"empty\":{\"observations\":[],\"misconceptionClusters\":[],\"interventions\":[],\"analysisVersion\":\"llqa-b2c-empty\",\"sourceType\":\"lotuslearn-analysis\"}};\n\nconst stores = Object.fromEntries(\n  Object.entries(input).map(([key, value]) => [\n    key, createStudentIntelligenceBridge(value)\n  ])\n);\n\nlet negative = \"FAIL\";\n\ntry {\n  createStudentIntelligenceBridge(\n    {\"observations\":[{\"studentId\":\"llqa-b2c-private-A-1\",\"demonstratedUnderstanding\":[\"Identifies the main idea\",\"LLQA_PRIVATE_A_demonstratedUnderstanding_llqa-b2c-private-A-1\"],\"misconceptions\":[\"Confuses supporting detail with main idea\",\"LLQA_PRIVATE_A_misconceptions_llqa-b2c-private-A-1\"],\"supportingEvidence\":[\"Evidence remains outside Classroom World\",\"LLQA_PRIVATE_A_supportingEvidence_llqa-b2c-private-A-1\"],\"rubricAlignment\":[],\"confidence\":0.25,\"evidenceStrength\":\"moderate\",\"recommendedSupportLevel\":\"targeted\",\"rawSubmission\":\"LLQA_NEGATIVE_RAW_SUBMISSION_FIELD\"},{\"studentId\":\"llqa-b2c-private-A-2\",\"demonstratedUnderstanding\":[\"Uses context clues\",\"LLQA_PRIVATE_A_demonstratedUnderstanding_llqa-b2c-private-A-2\"],\"misconceptions\":[\"LLQA_PRIVATE_A_misconceptions_llqa-b2c-private-A-2\"],\"supportingEvidence\":[\"LLQA_PRIVATE_A_supportingEvidence_llqa-b2c-private-A-2\"],\"rubricAlignment\":[],\"confidence\":0.25,\"evidenceStrength\":\"strong\",\"recommendedSupportLevel\":\"low\"}],\"misconceptionClusters\":[{\"clusterId\":\"cluster-1\",\"misconceptionTitle\":\"Confuses supporting detail with main idea\",\"explanation\":\"Internal analysis detail\",\"affectedStudentIds\":[\"llqa-b2c-private-A-1\"],\"studentCount\":1,\"percentageAffected\":50,\"evidenceExamples\":[\"Evidence text must not enter Classroom World\"],\"teachingPriority\":\"high\",\"confidence\":0.9,\"evidenceStrength\":\"strong\",\"recommendedInstructionalResponse\":\"Model main-idea versus detail classification\"}],\"interventions\":[{\"interventionId\":\"intervention-1\",\"clusterId\":\"cluster-1\",\"targetMisconceptionTitle\":\"Confuses supporting detail with main idea\",\"title\":\"Main idea sorting mini-lesson\",\"supportTier\":\"targeted\",\"rationale\":\"Internal rationale\",\"suggestedActivity\":\"Sort statements into main ideas and details\",\"teacherScript\":\"Teacher-only script must not enter Classroom World\",\"exampleQuestion\":\"Teacher-only example question\",\"exitTicketQuestion\":\"Teacher-only exit ticket\"}],\"analysisVersion\":\"llqa-b2c-fixture-A\",\"sourceType\":\"lotuslearn-analysis\"}\n  );\n} catch (error) {\n  if (/forbidden raw-data field: rawSubmission/.test(\n    String(error.message)\n  )) negative = \"PASS\";\n}\n\nfunction Fixture() {\n  const [mode, setMode] = useState(\"off\");\n\n  return (\n    <>\n      <div\n        id=\"fixture-bar\"\n        data-negative={negative}\n        data-mode={mode}\n      >\n        {[\"a\", \"b\", \"empty\", \"off\"].map(key => (\n          <button\n            key={key}\n            id={\"fixture-\" + key}\n            onClick={() => setMode(key)}\n          >\n            {key.toUpperCase()}\n          </button>\n        ))}\n      </div>\n\n      <div id=\"fixture-world\">\n        {mode !== \"off\" && (\n          <World\n            intelligenceStore={stores[mode]}\n            lessonTitle=\"Synthetic QA Fixture\"\n            lessonBoardTitle=\"Synthetic QA Fixture\"\n          />\n        )}\n      </div>\n    </>\n  );\n}\n\ncreateRoot(\n  document.getElementById(\"root\")\n).render(<Fixture />);\n";

const B2C_FIXTURE_HTML = "<!doctype html>\n<html>\n<head>\n<meta charset=\"utf-8\">\n<meta name=\"viewport\" content=\"width=device-width, initial-scale=1\">\n<title>LotusLearn B2C Diagnostic Fixture</title>\n<style>\nhtml,body,#root {\n  width:100%;\n  height:100%;\n  margin:0;\n  overflow:hidden;\n}\n#fixture-bar {\n  height:46px;\n  box-sizing:border-box;\n  display:flex;\n  align-items:center;\n  gap:12px;\n  padding:4px 12px;\n  background:#ececec;\n}\n#fixture-bar button {\n  padding:6px 18px;\n}\n#fixture-world {\n  height:calc(100vh - 46px);\n  width:100%;\n  display:flex;\n  position:relative;\n}\n#fixture-world > section {\n  flex:1;\n  width:100%;\n  height:100%;\n}\n</style>\n</head>\n<body>\n<div id=\"root\"></div>\n<script type=\"module\" src=\"/entry.jsx\"></script>\n</body>\n</html>";

const B2C_EXPECTED = {"a":[{"studentKey":"student-01","displayLabel":"Student 01","seatIndex":0,"position":{"x":-2.38,"y":0,"z":-1.74},"rows":[{"label":"LEARNING STATE","value":"needs-intervention"},{"label":"STRENGTHS","value":"Learning strength 01 • Learning strength 02"},{"label":"MISCONCEPTIONS","value":"Learning gap 01 • Learning gap 02"},{"label":"INTERVENTION PRIORITY","value":"high"},{"label":"RECOMMENDED ACTIONS","value":"Teacher follow-up 01 • Teacher follow-up 02 • Teacher follow-up 03"},{"label":"CONFIDENCE","value":"25%"},{"label":"PROVENANCE","value":"SOURCE: Lotuslearn Analysis • VERSION: llqa-b2c-fixture-A"}]},{"studentKey":"student-02","displayLabel":"Student 02","seatIndex":1,"position":{"x":-1.7199999999999998,"y":0,"z":-1.74},"rows":[{"label":"LEARNING STATE","value":"needs-review"},{"label":"STRENGTHS","value":"Learning strength 01 • Learning strength 02"},{"label":"MISCONCEPTIONS","value":"Learning gap 01"},{"label":"INTERVENTION PRIORITY","value":"medium"},{"label":"RECOMMENDED ACTIONS","value":"—"},{"label":"CONFIDENCE","value":"25%"},{"label":"PROVENANCE","value":"SOURCE: Lotuslearn Analysis • VERSION: llqa-b2c-fixture-A"}]}],"b":[{"studentKey":"student-01","displayLabel":"Student 01","seatIndex":0,"position":{"x":-2.38,"y":0,"z":-1.74},"rows":[{"label":"LEARNING STATE","value":"needs-intervention"},{"label":"STRENGTHS","value":"Learning strength 01 • Learning strength 02"},{"label":"MISCONCEPTIONS","value":"Learning gap 01 • Learning gap 02"},{"label":"INTERVENTION PRIORITY","value":"high"},{"label":"RECOMMENDED ACTIONS","value":"Teacher follow-up 01 • Teacher follow-up 02 • Teacher follow-up 03"},{"label":"CONFIDENCE","value":"85%"},{"label":"PROVENANCE","value":"SOURCE: Lotuslearn Analysis • VERSION: llqa-b2c-fixture-B"}]},{"studentKey":"student-02","displayLabel":"Student 02","seatIndex":1,"position":{"x":-1.7199999999999998,"y":0,"z":-1.74},"rows":[{"label":"LEARNING STATE","value":"needs-review"},{"label":"STRENGTHS","value":"Learning strength 01 • Learning strength 02"},{"label":"MISCONCEPTIONS","value":"Learning gap 01"},{"label":"INTERVENTION PRIORITY","value":"medium"},{"label":"RECOMMENDED ACTIONS","value":"—"},{"label":"CONFIDENCE","value":"85%"},{"label":"PROVENANCE","value":"SOURCE: Lotuslearn Analysis • VERSION: llqa-b2c-fixture-B"}]}],"empty":[]};

const B2C_TOKENS = ["llqa-b2c-private-A-1","llqa-b2c-private-A-2","LLQA_PRIVATE_A_demonstratedUnderstanding_llqa-b2c-private-A-1","LLQA_PRIVATE_A_misconceptions_llqa-b2c-private-A-1","LLQA_PRIVATE_A_supportingEvidence_llqa-b2c-private-A-1","LLQA_PRIVATE_A_demonstratedUnderstanding_llqa-b2c-private-A-2","LLQA_PRIVATE_A_misconceptions_llqa-b2c-private-A-2","LLQA_PRIVATE_A_supportingEvidence_llqa-b2c-private-A-2","llqa-b2c-private-B-1","llqa-b2c-private-B-2","LLQA_PRIVATE_B_demonstratedUnderstanding_llqa-b2c-private-B-1","LLQA_PRIVATE_B_misconceptions_llqa-b2c-private-B-1","LLQA_PRIVATE_B_supportingEvidence_llqa-b2c-private-B-1","LLQA_PRIVATE_B_demonstratedUnderstanding_llqa-b2c-private-B-2","LLQA_PRIVATE_B_misconceptions_llqa-b2c-private-B-2","LLQA_PRIVATE_B_supportingEvidence_llqa-b2c-private-B-2","LLQA_NEGATIVE_RAW_SUBMISSION_FIELD"];

async function b2cAuditSurface(
  evaluate, origin, tokens, profile = null
) {
  return evaluate(`(() => {
    const tokens = ${JSON.stringify(tokens)};
    const profile = ${JSON.stringify(profile)};
    const origin = ${JSON.stringify(origin)};

    const countHits = value => {
      const text = String(value ?? "").toLowerCase();

      return tokens.filter(token =>
        text.includes(token.toLowerCase())
      ).length;
    };

    const url = new URL(location.href);

    let decodedUrl;

    try {
      decodedUrl = decodeURIComponent(url.href);
    } catch {
      decodedUrl = url.href;
    }

    const dialogs = [...document.querySelectorAll(
      '[role="dialog"][aria-label="Student intelligence"]'
    )];

    function inspectStorage(storage, local) {
      let hits = 0;
      let permitted = true;

      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        const value = storage.getItem(key);

        hits += countHits(key) + countHits(value);

        if (
          !local ||
          key !== "lotuslearn-theme" ||
          !["light", "dark", "system"].includes(value)
        ) {
          permitted = false;
        }
      }

      return {
        count: storage.length,
        hits,
        permitted
      };
    }

    let exactFixtureQuery = true;

    if (profile !== null) {
      const allowed = {
        cwElitePreview: "1",
        cwEliteRender: profile,
        cwDiagnostics: "1",
        cwTrace: "1"
      };

      const keys = [...url.searchParams.keys()];

      exactFixtureQuery =
        keys.length === 4 &&
        new Set(keys).size === 4 &&
        Object.entries(allowed).every(
          ([key, value]) =>
            url.searchParams.get(key) === value
        ) &&
        url.pathname ===
          "/llqa-c2-component/index.html";
    }

    return {
      correctOrigin: url.origin === origin,
      noCredentials: !url.username && !url.password,
      noFragment: url.hash === "",
      urlHits: countHits(decodedUrl),
      exactFixtureQuery,
      hudCount: dialogs.length,

      hudHits: dialogs.reduce(
        (sum, dialog) =>
          sum + countHits(dialog.outerHTML),
        0
      ),

      fixtureDomHits: profile === null
        ? null
        : countHits(document.documentElement.outerHTML),

      localStorage: inspectStorage(localStorage, true),
      sessionStorage: inspectStorage(sessionStorage, false)
    };
  })()`);
}

function b2cAssertPrivacy(result) {
  assert.equal(result.correctOrigin, true);
  assert.equal(result.noCredentials, true);
  assert.equal(result.noFragment, true);
  assert.equal(result.urlHits, 0);
  assert.equal(result.exactFixtureQuery, true);
  assert.equal(result.hudHits, 0);

  if (result.fixtureDomHits !== null) {
    assert.equal(result.fixtureDomHits, 0);
  }

  for (const storage of [
    result.localStorage,
    result.sessionStorage
  ]) {
    assert.equal(storage.permitted, true);
    assert.equal(storage.hits, 0);
  }
}

async function verifyB2CArtifacts({ request, evaluate, origin, verifySafety, sessionGuard }) {
  const fixture = report.componentFixture;

  for (const artifact of fixture.artifacts) {
    const response = await fetch(
      origin + "/llqa-c2-component/" + artifact.path,
      {
        signal: AbortSignal.timeout(15000),
        redirect: "error"
      }
    );

    assert.equal(response.status, 200);

    const bytes = Buffer.from(await response.arrayBuffer());

    assert.equal(bytes.length, artifact.bytes);

    assert.equal(
      createHash("sha256").update(bytes).digest("hex"),
      artifact.sha256,
      "FIXTURE_HTTP_ARTIFACT_HASH:" + artifact.path
    );
  }

  report.gates.componentFixtureProvenance = "PASS";
    await runB2CNativeFixture({
      request, evaluate, origin, verifySafety, sessionGuard
    });
  }


async function runB2CNativeFixture(args) {
  assert.equal(hudIsolationMode, true);
const movementGeometry = {"room":{"width":7.2,"depth":8.8,"wallThickness":0.16},"radius":0.35,"centerBounds":{"minX":-3.15,"maxX":3.15,"minZ":-3.9500000000000006,"maxZ":3.9500000000000006},"obstacles":[{"id":"desk:elite-desk-1-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":-2.98,"maxZ":-1.52},{"id":"desk:elite-desk-1-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":-2.98,"maxZ":-1.52},{"id":"desk:elite-desk-1-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":-2.98,"maxZ":-1.52},{"id":"desk:elite-desk-2-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":-1.8599999999999999,"maxZ":-0.3999999999999999},{"id":"desk:elite-desk-2-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":-1.8599999999999999,"maxZ":-0.3999999999999999},{"id":"desk:elite-desk-2-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":-1.8599999999999999,"maxZ":-0.3999999999999999},{"id":"desk:elite-desk-3-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":-0.7399999999999998,"maxZ":0.7200000000000002},{"id":"desk:elite-desk-3-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":-0.7399999999999998,"maxZ":0.7200000000000002},{"id":"desk:elite-desk-3-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":-0.7399999999999998,"maxZ":0.7200000000000002},{"id":"desk:elite-desk-4-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":0.38000000000000034,"maxZ":1.8400000000000003},{"id":"desk:elite-desk-4-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":0.38000000000000034,"maxZ":1.8400000000000003},{"id":"desk:elite-desk-4-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":0.38000000000000034,"maxZ":1.8400000000000003},{"id":"desk:elite-desk-5-1","kind":"desk","minX":-3,"maxX":-1.0999999999999996,"minZ":1.5000000000000004,"maxZ":2.9600000000000004},{"id":"desk:elite-desk-5-2","kind":"desk","minX":-0.95,"maxX":0.95,"minZ":1.5000000000000004,"maxZ":2.9600000000000004},{"id":"desk:elite-desk-5-3","kind":"desk","minX":1.0999999999999996,"maxX":3,"minZ":1.5000000000000004,"maxZ":2.9600000000000004},{"id":"chair:elite:0","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:1","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:2","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:3","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:4","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:5","kind":"chair","minX":1.815,"maxX":2.945,"minZ":-2.285,"maxZ":-1.1825},{"id":"chair:elite:6","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:7","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:8","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:9","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:10","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:11","kind":"chair","minX":1.815,"maxX":2.945,"minZ":-1.165,"maxZ":-0.06249999999999989},{"id":"chair:elite:12","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:13","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:14","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:15","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:16","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:17","kind":"chair","minX":1.815,"maxX":2.945,"minZ":-0.04499999999999976,"maxZ":1.0575},{"id":"chair:elite:18","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:19","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:20","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:21","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:22","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:23","kind":"chair","minX":1.815,"maxX":2.945,"minZ":1.0750000000000002,"maxZ":2.1775},{"id":"chair:elite:24","kind":"chair","minX":-2.945,"maxX":-1.815,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:25","kind":"chair","minX":-2.2849999999999997,"maxX":-1.1549999999999998,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:26","kind":"chair","minX":-0.895,"maxX":0.23499999999999996,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:27","kind":"chair","minX":-0.23499999999999996,"maxX":0.895,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:28","kind":"chair","minX":1.1549999999999998,"maxX":2.2849999999999997,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"chair:elite:29","kind":"chair","minX":1.815,"maxX":2.945,"minZ":2.1950000000000003,"maxZ":3.2975000000000003},{"id":"teacher-desk","kind":"teacher-desk","minX":1.1999999999999997,"maxX":3.1,"minZ":-4.165,"maxZ":-2.915}],"authority":[{"file":"src/components/classroomWorld/eliteClassroomGeometry.js","sha256":"ae13734bb1b424b5ffef890629ddb45000dc0366391ab5676e9c5e50b519d186"},{"file":"src/components/classroomWorld/eliteClassroomSeating.js","sha256":"2d2847f89723d1e3539479f022c9ec9d42fccadcb110ddd7546bd83f542c7b75"},{"file":"src/components/classroomWorld/eliteClassroomDeskObstacles.js","sha256":"e44a925aac07ccacbf5e29e04d49ef4b1e163a11df79004a1d78424eac499a1f"},{"file":"src/components/classroomWorld/playerCollision.js","sha256":"d184953b72b5aa9b06f903be4ef9dc9f393e7c755f1fdf8ab61fd196d849cfd2"}]};

const aimContract = {"interactionDistance":2.5,"pointerSpeed":0.7,"radiansPerMousePixel":0.0014,"minPitch":-0.6981317007977318,"maxPitch":0.5235987755982988,"hdHeadphones":"unavailable","door":{"x":3.5425,"y":1.65,"z":2.7,"minY":0,"maxY":2.16,"minZ":2.185,"maxZ":3.2150000000000003},"headphoneTarget":{"x":2.45,"y":0.9575,"z":-3.5},"deskReturnTarget":{"x":2.15,"y":0.7875,"z":-3.54},"authority":[{"file":"src/components/classroomWorld/EliteClassroomPreviewWorld.jsx","sha256":"bf3bdcff2827266272fcd6695a7f2da2c3ca21e67a8e25f2ff0da7e91eddffd3"},{"file":"src/components/classroomWorld/eliteClassroomDoorInteraction.js","sha256":"5e63ef513bb9547312b1470522ebd1a34e8d87e0388512e36d8f49a3c1748e32"},{"file":"src/components/classroomWorld/eliteClassroomHeadphoneInteraction.js","sha256":"cebf51973ceacfbe0c26ddc8222d822a98aefa58acb12f64c0a6ebd222933890"},{"file":"src/components/classroomWorld/eliteClassroomFurnitureV1.js","sha256":"e8af85ef0352c32e38218ae69d1d7b9033885cce4956101551d8fd8a4199bc38"},{"file":"src/components/classroomWorld/eliteClassroomRuntimePreview.js","sha256":"941e8fbd748a1ff4900713773720a72e9a3cdd83d38a8f58cf826e7689400610"},{"file":"src/components/classroomWorld/eliteClassroomInteriorFidelity.js","sha256":"303a43462dda657f5943d3a92dc6d8e5077e38a73de2a88b8fb8de6c845a6c5a"},{"file":"src/components/classroomWorld/classroomWorldContract.js","sha256":"fab6600cb093caf3960706c6b35ae2df581e09fb6234cbb170fad0a69d884575"}]};

const rosterModules = {
  bridge: new URL("../../../src/components/classroomWorld/studentIntelligenceBridge.js", import.meta.url).href,
  roster: new URL("../../../src/components/classroomWorld/studentRoster.js", import.meta.url).href,
  contract: new URL("../../../src/components/classroomWorld/studentIntelligenceContract.js", import.meta.url).href,
  presentation: new URL("../../../src/components/classroomWorld/classroomStudentHudPresentation.js", import.meta.url).href,
};

const rosterSeatContract = {"rows":5,"seatsPerRow":6,"totalSeats":30,"totalDesks":15,"bounds":{"minX":-3.15,"maxX":3.15,"minZ":-3.9500000000000006,"maxZ":3.9500000000000006},"seats":[{"seatIndex":0,"row":1,"column":1,"deskSeat":{"x":-2.38,"y":0,"z":-2.25},"studentAnchor":{"x":-2.38,"y":0,"z":-1.74}},{"seatIndex":1,"row":1,"column":2,"deskSeat":{"x":-1.7199999999999998,"y":0,"z":-2.25},"studentAnchor":{"x":-1.7199999999999998,"y":0,"z":-1.74}},{"seatIndex":2,"row":1,"column":3,"deskSeat":{"x":-0.33,"y":0,"z":-2.25},"studentAnchor":{"x":-0.33,"y":0,"z":-1.74}},{"seatIndex":3,"row":1,"column":4,"deskSeat":{"x":0.33,"y":0,"z":-2.25},"studentAnchor":{"x":0.33,"y":0,"z":-1.74}},{"seatIndex":4,"row":1,"column":5,"deskSeat":{"x":1.7199999999999998,"y":0,"z":-2.25},"studentAnchor":{"x":1.7199999999999998,"y":0,"z":-1.74}},{"seatIndex":5,"row":1,"column":6,"deskSeat":{"x":2.38,"y":0,"z":-2.25},"studentAnchor":{"x":2.38,"y":0,"z":-1.74}},{"seatIndex":6,"row":2,"column":1,"deskSeat":{"x":-2.38,"y":0,"z":-1.13},"studentAnchor":{"x":-2.38,"y":0,"z":-0.6199999999999999}},{"seatIndex":7,"row":2,"column":2,"deskSeat":{"x":-1.7199999999999998,"y":0,"z":-1.13},"studentAnchor":{"x":-1.7199999999999998,"y":0,"z":-0.6199999999999999}},{"seatIndex":8,"row":2,"column":3,"deskSeat":{"x":-0.33,"y":0,"z":-1.13},"studentAnchor":{"x":-0.33,"y":0,"z":-0.6199999999999999}},{"seatIndex":9,"row":2,"column":4,"deskSeat":{"x":0.33,"y":0,"z":-1.13},"studentAnchor":{"x":0.33,"y":0,"z":-0.6199999999999999}},{"seatIndex":10,"row":2,"column":5,"deskSeat":{"x":1.7199999999999998,"y":0,"z":-1.13},"studentAnchor":{"x":1.7199999999999998,"y":0,"z":-0.6199999999999999}},{"seatIndex":11,"row":2,"column":6,"deskSeat":{"x":2.38,"y":0,"z":-1.13},"studentAnchor":{"x":2.38,"y":0,"z":-0.6199999999999999}},{"seatIndex":12,"row":3,"column":1,"deskSeat":{"x":-2.38,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":-2.38,"y":0,"z":0.5000000000000002}},{"seatIndex":13,"row":3,"column":2,"deskSeat":{"x":-1.7199999999999998,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":-1.7199999999999998,"y":0,"z":0.5000000000000002}},{"seatIndex":14,"row":3,"column":3,"deskSeat":{"x":-0.33,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":-0.33,"y":0,"z":0.5000000000000002}},{"seatIndex":15,"row":3,"column":4,"deskSeat":{"x":0.33,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":0.33,"y":0,"z":0.5000000000000002}},{"seatIndex":16,"row":3,"column":5,"deskSeat":{"x":1.7199999999999998,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":1.7199999999999998,"y":0,"z":0.5000000000000002}},{"seatIndex":17,"row":3,"column":6,"deskSeat":{"x":2.38,"y":0,"z":-0.009999999999999787},"studentAnchor":{"x":2.38,"y":0,"z":0.5000000000000002}},{"seatIndex":18,"row":4,"column":1,"deskSeat":{"x":-2.38,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":-2.38,"y":0,"z":1.6200000000000003}},{"seatIndex":19,"row":4,"column":2,"deskSeat":{"x":-1.7199999999999998,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":-1.7199999999999998,"y":0,"z":1.6200000000000003}},{"seatIndex":20,"row":4,"column":3,"deskSeat":{"x":-0.33,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":-0.33,"y":0,"z":1.6200000000000003}},{"seatIndex":21,"row":4,"column":4,"deskSeat":{"x":0.33,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":0.33,"y":0,"z":1.6200000000000003}},{"seatIndex":22,"row":4,"column":5,"deskSeat":{"x":1.7199999999999998,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":1.7199999999999998,"y":0,"z":1.6200000000000003}},{"seatIndex":23,"row":4,"column":6,"deskSeat":{"x":2.38,"y":0,"z":1.1100000000000003},"studentAnchor":{"x":2.38,"y":0,"z":1.6200000000000003}},{"seatIndex":24,"row":5,"column":1,"deskSeat":{"x":-2.38,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":-2.38,"y":0,"z":2.74}},{"seatIndex":25,"row":5,"column":2,"deskSeat":{"x":-1.7199999999999998,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":-1.7199999999999998,"y":0,"z":2.74}},{"seatIndex":26,"row":5,"column":3,"deskSeat":{"x":-0.33,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":-0.33,"y":0,"z":2.74}},{"seatIndex":27,"row":5,"column":4,"deskSeat":{"x":0.33,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":0.33,"y":0,"z":2.74}},{"seatIndex":28,"row":5,"column":5,"deskSeat":{"x":1.7199999999999998,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":1.7199999999999998,"y":0,"z":2.74}},{"seatIndex":29,"row":5,"column":6,"deskSeat":{"x":2.38,"y":0,"z":2.2300000000000004},"studentAnchor":{"x":2.38,"y":0,"z":2.74}}],"desks":[{"id":"elite-desk-1-1","seatIndices":[0,1],"minX":-2.65,"maxX":-1.4499999999999997,"minZ":-2.63,"maxZ":-1.87},{"id":"elite-desk-1-2","seatIndices":[2,3],"minX":-0.6,"maxX":0.6,"minZ":-2.63,"maxZ":-1.87},{"id":"elite-desk-1-3","seatIndices":[4,5],"minX":1.4499999999999997,"maxX":2.65,"minZ":-2.63,"maxZ":-1.87},{"id":"elite-desk-2-1","seatIndices":[6,7],"minX":-2.65,"maxX":-1.4499999999999997,"minZ":-1.5099999999999998,"maxZ":-0.7499999999999999},{"id":"elite-desk-2-2","seatIndices":[8,9],"minX":-0.6,"maxX":0.6,"minZ":-1.5099999999999998,"maxZ":-0.7499999999999999},{"id":"elite-desk-2-3","seatIndices":[10,11],"minX":1.4499999999999997,"maxX":2.65,"minZ":-1.5099999999999998,"maxZ":-0.7499999999999999},{"id":"elite-desk-3-1","seatIndices":[12,13],"minX":-2.65,"maxX":-1.4499999999999997,"minZ":-0.3899999999999998,"maxZ":0.3700000000000002},{"id":"elite-desk-3-2","seatIndices":[14,15],"minX":-0.6,"maxX":0.6,"minZ":-0.3899999999999998,"maxZ":0.3700000000000002},{"id":"elite-desk-3-3","seatIndices":[16,17],"minX":1.4499999999999997,"maxX":2.65,"minZ":-0.3899999999999998,"maxZ":0.3700000000000002},{"id":"elite-desk-4-1","seatIndices":[18,19],"minX":-2.65,"maxX":-1.4499999999999997,"minZ":0.7300000000000003,"maxZ":1.4900000000000002},{"id":"elite-desk-4-2","seatIndices":[20,21],"minX":-0.6,"maxX":0.6,"minZ":0.7300000000000003,"maxZ":1.4900000000000002},{"id":"elite-desk-4-3","seatIndices":[22,23],"minX":1.4499999999999997,"maxX":2.65,"minZ":0.7300000000000003,"maxZ":1.4900000000000002},{"id":"elite-desk-5-1","seatIndices":[24,25],"minX":-2.65,"maxX":-1.4499999999999997,"minZ":1.8500000000000005,"maxZ":2.6100000000000003},{"id":"elite-desk-5-2","seatIndices":[26,27],"minX":-0.6,"maxX":0.6,"minZ":1.8500000000000005,"maxZ":2.6100000000000003},{"id":"elite-desk-5-3","seatIndices":[28,29],"minX":1.4499999999999997,"maxX":2.65,"minZ":1.8500000000000005,"maxZ":2.6100000000000003}]};

function installRosterSceneProbe() {
  "use strict";

  const key = "__llqa87eDSceneProbe";

  if (Object.prototype.hasOwnProperty.call(window, key)) {
    throw new Error("ROSTER_PROBE_ALREADY_INSTALLED");
  }

  const descriptor =
    Object.getOwnPropertyDescriptor(Array.prototype, "push");

  const original = descriptor.value;

  let boardRef = null;
  let ambiguous = false;
  let observationErrors = 0;
  let restored = false;
  let disposed = false;

  function observedPush(...args) {
    const result = Reflect.apply(original, this, args);

    try {
      if (args.length === 1) {
        const object = args[0];

        if (
          object &&
          typeof object === "object" &&
          Object.getOwnPropertyDescriptor(object, "name")
            ?.value === "elite-blackboard" &&
          object.isMesh === true
        ) {
          const previous = boardRef?.deref();

          if (previous && previous !== object) {
            ambiguous = true;
          }

          boardRef = new WeakRef(object);
        }
      }
    } catch {
      observationErrors++;
    }

    return result;
  }

  const observedDescriptor = {
    ...descriptor,
    value: observedPush
  };

  function matchesDescriptor(actual, expected) {
    return Boolean(
      actual &&
      Object.prototype.hasOwnProperty.call(actual, "value") &&
      actual.value === expected.value &&
      actual.writable === expected.writable &&
      actual.enumerable === expected.enumerable &&
      actual.configurable === expected.configurable
    );
  }

  function pushMatches(expected) {
    return matchesDescriptor(
      Object.getOwnPropertyDescriptor(Array.prototype, "push"),
      expected
    );
  }

  function restore() {
    if (restored) return true;

    if (!pushMatches(observedDescriptor)) {
      throw new Error("PUSH_OBSERVER_OWNERSHIP_CHANGED");
    }

    Object.defineProperty(
      Array.prototype, "push", descriptor
    );

    if (!pushMatches(descriptor)) {
      throw new Error("PUSH_OBSERVER_RESTORE_NOT_VERIFIED");
    }

    restored = true;

    return true;
  }

  function snapshot(stopCapture = false) {
    if (stopCapture) restore();

    const board = boardRef?.deref();

    let root = board;

    while (root?.parent) {
      root = root.parent;
    }

    if (!root?.isScene) {
      return {
        attached: false,
        restored,
        ambiguous,
        observationErrors,
        meshes: []
      };
    }

    const visible = new Set();

    root.traverseVisible(object => {
      if (object.name === "elite-seated-student") {
        visible.add(object);
      }
    });

    const meshes = [];

    let boardCount = 0;

    root.traverse(object => {
      if (object.name === "elite-blackboard") {
        boardCount++;
      }

      if (object.name !== "elite-seated-student") return;

      const p = object.position;
      const box = object.geometry?.boundingBox;

      meshes.push({
        studentKey: object.userData?.studentKey ?? null,
        displayLabel: object.userData?.displayLabel ?? null,
        isMesh: object.isMesh === true,
        parentScene: object.parent === root,
        visible: visible.has(object),
        position: {
          x: p.x, y: p.y, z: p.z
        },
        bounds: box ? {
          min: {
            x: box.min.x,
            y: box.min.y,
            z: box.min.z
          },
          max: {
            x: box.max.x,
            y: box.max.y,
            z: box.max.z
          }
        } : null
      });
    });

    meshes.sort((a, b) =>
      String(a.studentKey).localeCompare(String(b.studentKey))
    );

    return {
      attached: true,
      restored,
      ambiguous,
      observationErrors,
      boardCount,
      meshes
    };
  }

  const observer = Object.freeze({
    snapshot,
    dispose() {
      if (disposed) return true;

      const ok = restore();

      boardRef = null;

      const installed = Object.getOwnPropertyDescriptor(window, key);

      if (installed) {
        if (!matchesDescriptor(installed, observerDescriptor)) {
          throw new Error("ROSTER_PROBE_PROPERTY_OWNERSHIP_CHANGED");
        }

        if (!Reflect.deleteProperty(window, key) ||
            Object.getOwnPropertyDescriptor(window, key)) {
          throw new Error("ROSTER_PROBE_PROPERTY_DISPOSAL_NOT_VERIFIED");
        }
      }

      disposed = true;

      return ok;
    }
  });

  const observerDescriptor = {
    configurable: true,
    enumerable: false,
    writable: false,
    value: observer
  };

  try {
    Object.defineProperty(
      Array.prototype, "push", observedDescriptor
    );

    Object.defineProperty(window, key, observerDescriptor);

    if (!pushMatches(observedDescriptor)) {
      throw new Error("PUSH_OBSERVER_INSTALLATION_NOT_VERIFIED");
    }

    if (!matchesDescriptor(
      Object.getOwnPropertyDescriptor(window, key),
      observerDescriptor
    )) {
      throw new Error("ROSTER_PROBE_PROPERTY_INSTALLATION_NOT_VERIFIED");
    }
  } catch (installationError) {
    let rollbackErrors = [];

    try {
      if (!pushMatches(descriptor)) restore();
    } catch (rollbackError) {
      rollbackErrors = [...rollbackErrors, rollbackError];
    }

    boardRef = null;

    try {
      const installed = Object.getOwnPropertyDescriptor(window, key);

      if (installed) {
        if (!matchesDescriptor(installed, observerDescriptor)) {
          throw new Error("ROSTER_PROBE_PROPERTY_OWNERSHIP_CHANGED");
        }

        if (!Reflect.deleteProperty(window, key) ||
            Object.getOwnPropertyDescriptor(window, key)) {
          throw new Error("ROSTER_PROBE_PROPERTY_ROLLBACK_NOT_VERIFIED");
        }
      }
    } catch (rollbackError) {
      rollbackErrors = [...rollbackErrors, rollbackError];
    }

    if (rollbackErrors.length > 0) {
      throw new AggregateError(
        [installationError, ...rollbackErrors],
        "ROSTER_PROBE_INSTALLATION_AND_ROLLBACK_FAILED"
      );
    }

    throw installationError;
  }

  return true;
}

async function deriveExpectedRoster(result) {
  const {
    createStudentIntelligenceBridge
  } = await import(rosterModules.bridge);

  const {
    createDynamicStudentRoster
  } = await import(rosterModules.roster);

  const {
    ALLOWED_FIELDS
  } = await import(rosterModules.contract);

  const {
    formatStudentHudLabel,
    formatStudentHudValue
  } = await import(rosterModules.presentation);

  const store = createStudentIntelligenceBridge({
    observations: result.studentObservations,
    misconceptionClusters: result.misconceptionClusters ?? [],
    interventions: result.interventions ?? [],
    analysisVersion: String(
      result.analysisVersion ??
      result.version ??
      "lotuslearn-analysis"
    ),
    sourceType: String(
      result.sourceType ??
      result.context?.sourceType ??
      "lotuslearn-analysis"
    )
  });

  const roster = createDynamicStudentRoster(store);

  assert.equal(roster.length, 12);

  const expected = roster.map((student, index) => {
    const ordinal = String(index + 1).padStart(2, "0");

    assert.equal(student.studentKey, "student-" + ordinal);
    assert.equal(student.displayLabel, "Student " + ordinal);
    assert.equal(student.seatIndex, index);

    const record = store.requireStudent(student.studentKey);

    const rows = ALLOWED_FIELDS
      .filter(field =>
        field !== "studentKey" &&
        field !== "safeLabel"
      )
      .map(field => ({
        label: formatStudentHudLabel(field),
        value: formatStudentHudValue(record[field], field)
      }));

    assert.equal(rows.length, 7);

    return {
      studentKey: student.studentKey,
      displayLabel: student.displayLabel,
      seatIndex: index,
      position: rosterSeatContract.seats[index].studentAnchor,
      rows
    };
  });

  return expected;
}

async function runMovementAcceptance({
  request, evaluate, origin, verifySafety, sessionGuard
}) {
  const G = movementGeometry;
  const B = G.centerBounds;
  const EPS = 0.0001;

  const matrix = report.browser.b2cFixtureNative = {
    scope: "REAL_APPLICATION_NATIVE_CDP_ROSTER_SELECTION",
    geometry: {
      room: G.room,
      radius: G.radius,
      bounds: B,
      colliderCount: G.obstacles.length
    },
    profiles: [],
    verdict: "FAIL"
  };

  const keys = {
    KeyW: ["w", 87],
    KeyA: ["a", 65],
    KeyS: ["s", 83],
    KeyD: ["d", 68],
    Escape: ["Escape", 27],
    KeyE: ["e", 69]
  };

  const directions = {
    KeyW: ["z", -1, "minZ", "front-wall"],
    KeyS: ["z", 1, "maxZ", "rear-wall"],
    KeyA: ["x", -1, "minX", "left-wall"],
    KeyD: ["x", 1, "maxX", "right-wall"]
  };

  const pressed = new Set();

  let active = null;

  async function key(code, down) {
    const spec = keys[code];
    assert.ok(spec);

    if (down) pressed.add(code);

    await request("Input.dispatchKeyEvent", {
      type: down ? "rawKeyDown" : "keyUp",
      key: spec[0],
      code,
      windowsVirtualKeyCode: spec[1],
      nativeVirtualKeyCode: spec[1],
      autoRepeat: false
    });

    if (!down) pressed.delete(code);
  }

  async function tap(code) {
    await key(code, true);
    await key(code, false);
  }

  async function read() {
    return evaluate(`(() => {
      const world = document.querySelector(
        'section.cw-world[data-elite-preview="true"]'
      );

      const canvas = world?.querySelector(
        'canvas[data-elite-render-profile]'
      );

      let snapshot = null;

      const receive = event => {
        snapshot = event.detail;
      };

      const name =
        "lotuslearn:classroom-runtime-acceptance-snapshot";

      window.addEventListener(name, receive);

      try {
        window.dispatchEvent(new Event(
          "lotuslearn:classroom-runtime-acceptance-request"
        ));
      } finally {
        window.removeEventListener(name, receive);
      }

      return {
        url: location.href,
        world: !!world,
        profile: canvas?.dataset.eliteRenderProfile ?? null,
        mode: world?.dataset.interactionMode ?? null,
        gameplay: world?.dataset.gameplayActive ?? null,
        pointerLocked: !!document.pointerLockElement,
        status: world?.querySelector('[role="status"]')
          ?.innerText ?? "",
        diagnostics: snapshot
      };
    })()`);
  }

  function input(s) {
    return s?.diagnostics?.runtime?.inputTrace;
  }

  function events(s) {
    const t = input(s);

    assert.ok(t && Array.isArray(t.events));
    assert.ok(t.events.length > 0);
    assert.equal(t.captureErrors, 0);
    assert.equal(t.capacityReached, false);

    return t.events;
  }

  function last(s) {
    return events(s).at(-1).state;
  }

  function position(s) {
    return last(s).camera.position;
  }

  function frame(s) {
    return s?.diagnostics?.runtime?.frameCount ?? 0;
  }

  function distance(a, b) {
    return Math.hypot(a.x - b.x, a.z - b.z);
  }

  function locked(s) {
    return s.pointerLocked === true &&
      s.mode === "PLAYING_LOCKED" &&
      s.gameplay === "true" &&
      s.diagnostics?.interaction?.pointerLocked === true;
  }

  function validatePoint(p) {
    assert.ok([p.x, p.y, p.z].every(Number.isFinite));

    assert.ok(Math.abs(p.y - 1.65) <= EPS,
      "CAMERA_HEIGHT_CHANGED");

    assert.ok(
      p.x >= B.minX - EPS &&
      p.x <= B.maxX + EPS &&
      p.z >= B.minZ - EPS &&
      p.z <= B.maxZ + EPS,
      "CAMERA_OUTSIDE_PLAYABLE_BOUNDS"
    );

    for (const box of G.obstacles) {
      const inside =
        p.x > box.minX + EPS &&
        p.x < box.maxX - EPS &&
        p.z > box.minZ + EPS &&
        p.z < box.maxZ - EPS;

      assert.equal(inside, false,
        "SAMPLED_CAMERA_INSIDE_COLLIDER:" + box.id);
    }
  }

  function validateTrace(s) {
    for (const event of events(s)) {
      validatePoint(event.state.camera.position);
    }
  }

  async function wait(label, predicate, budget = 90000) {
    const deadline = Date.now() + budget;

    while (Date.now() < deadline) {
      let state;

      try {
        state = await read();
      } catch (error) {
        if (
          !/context.*destroyed|cannot find context|target navigated/i
            .test(error.message)
        ) throw error;

        await sleep(200);
        continue;
      }

      if (active) {
        active.lastObserved = {
          profile: state.profile,
          mode: state.mode,
          status: state.status,
          pointerLocked: state.pointerLocked,
          frame: frame(state),
          traceCount: input(state)?.eventCount,
          tail: input(state)?.events?.slice(-3)
        };
      }

      if (predicate(state)) return state;

      await sleep(200);
    }

    throw new Error("MOVEMENT_TIMEOUT:" + label);
  }

  async function click(p) {
    assert.ok(p && Number.isFinite(p.x) && Number.isFinite(p.y));

    await request("Input.dispatchMouseEvent", {
      type: "mouseMoved", x: p.x, y: p.y
    });

    await request("Input.dispatchMouseEvent", {
      type: "mousePressed",
      x: p.x, y: p.y,
      button: "left", buttons: 1, clickCount: 1
    });

    await request("Input.dispatchMouseEvent", {
      type: "mouseReleased",
      x: p.x, y: p.y,
      button: "left", buttons: 0, clickCount: 1
    });
  }

  async function screenshot(name) {
    const result = await request("Page.captureScreenshot", {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false
    });

    const bytes = Buffer.from(result.data, "base64");

    assert.equal(bytes.subarray(0, 8).toString("hex"),
      "89504e470d0a1a0a");

    assert.equal(bytes.readUInt32BE(16), 1280);
    assert.equal(bytes.readUInt32BE(20), 720);

    const file = join(evidenceDir, name + ".png");

    await writeFile(file, bytes, { flag: "wx" });

    const digest = createHash("sha256")
      .update(bytes).digest("hex");

    assert.equal(createHash("sha256")
      .update(await readFile(file)).digest("hex"), digest);

    return {
      path: file,
      width: 1280,
      height: 720,
      bytes: bytes.length,
      sha256: digest
    };
  }

  // Independent axis-ray geometry oracle.
  // It predicts contact from expanded colliders, not from
  // resolvePlayerCollision or runtime movement functions.

  function contact(p, code) {
    validatePoint(p);

    const [axis, sign, bound, wall] = directions[code];
    const orth = axis === "x" ? "z" : "x";

    let target = {
      axis,
      sign,
      coordinate: B[bound],
      distance: sign * (B[bound] - p[axis]),
      kind: "wall",
      id: wall
    };

    const axisName = axis.toUpperCase();
    const orthName = orth.toUpperCase();

    for (const box of G.obstacles) {
      if (
        p[orth] <= box["min" + orthName] + EPS ||
        p[orth] >= box["max" + orthName] - EPS
      ) continue;

      const edge = sign > 0
        ? box["min" + axisName]
        : box["max" + axisName];

      const gap = sign * (edge - p[axis]);

      if (gap >= -EPS && gap < target.distance - EPS) {
        target = {
          axis,
          sign,
          coordinate: edge,
          distance: Math.max(0, gap),
          kind: box.kind,
          id: box.id
        };
      }
    }

    assert.ok(target.distance >= -EPS);

    return target;
  }


  async function settle(label) {
    const before = await read();
    const target = frame(before) + 20;

    await sleep(350);

    return wait(label + ":SETTLED", s =>
      locked(s) &&
      frame(s) >= target &&
      Array.isArray(input(s)?.events) &&
      input(s).events.at(-1)?.state?.activeKeys?.length === 0
    );
  }

  async function moveToContact(code, expectedKind, expectedId = null) {
    const begin = await settle(code + ":START");

    const p0 = position(begin);

    const target = contact(p0, code);

    const item = {
      code,
      start: p0,
      predicted: target,
      verdict: "FAIL"
    };

    active.contacts.push(item);

    assert.equal(target.kind, expectedKind,
      "UNEXPECTED_COLLIDER_KIND");

    if (expectedId !== null) {
      assert.equal(target.id, expectedId);
    }

    assert.ok(target.distance > 0.02,
      "CONTACT_ALREADY_REACHED");

    const orth = target.axis === "x" ? "z" : "x";
    const startCount = events(begin).length;

    await key(code, true);

    let atContact;
    let held;

    try {
      atContact = await wait(
        active.id + ":" + target.id + ":CONTACT",
        s => locked(s) &&
          Array.isArray(input(s)?.events) &&
          last(s).activeKeys.includes(code) &&
          Math.abs(
            position(s)[target.axis] - target.coordinate
          ) <= EPS
      );

      validateTrace(atContact);

      const holdUntil = frame(atContact) + 20;

      held = await wait(
        active.id + ":" + target.id + ":HOLD",
        s => locked(s) &&
          frame(s) >= holdUntil &&
          last(s).activeKeys.includes(code)
      );

      validateTrace(held);

      assert.ok(distance(position(held), position(atContact)) <= EPS,
        "MOVEMENT_THROUGH_CONTACT");

      assert.ok(Math.abs(position(held)[orth] - p0[orth]) <= EPS,
        "UNEXPECTED_ORTHOGONAL_DRIFT");

      item.contactPosition = position(atContact);
      item.heldPosition = position(held);
      item.holdFrames = frame(held) - frame(atContact);

    } finally {
      await key(code, false);
    }

    const end = await settle(target.id + ":RELEASE");

    validateTrace(end);

    assert.ok(distance(position(end), item.heldPosition) <= EPS);

    const sequence = events(end).slice(startCount);

    assert.equal(sequence.filter(
      event => event.kind === "key-down" && event.code === code
    ).length, 1);

    assert.equal(sequence.filter(
      event => event.kind === "key-up" && event.code === code
    ).length, 1);

    assert.ok(
      target.sign * (position(end)[target.axis] - p0[target.axis]) > 0.02
    );

    item.end = position(end);
    item.sampledPositionsValidated = events(end).length;
    item.verdict = "PASS";

    console.log(
      "CONTACT_PASS=" + active.id + ":" +
      code + ":" + target.id
    );

    return end;
  }

  // Find a sufficiently wide target band for a specific
  // furniture type using the committed geometry.


async function runAimScenarios() {
  const C = aimContract;

  const outcomeKinds = new Set([
    "door-interaction",
    "headphone-interaction",
    "interaction-miss",
    "student-inspect"
  ]);

  function statusOf(s) {
    const door = s.status.match(
      /Door: (closed|opening|open|closing)\./
    )?.[1];

    assert.ok(door, "DOOR_STATUS_UNAVAILABLE");

    const headphones =
      s.status.includes("Headphones: CARRIED")
        ? "carried"
        : s.status.includes("Headphones: ON DESK")
          ? "on-desk"
          : "unavailable";

    return { door, headphones };
  }

  function view(s) {
    const q = last(s).camera.quaternion;

    const n = Math.hypot(q.x, q.y, q.z, q.w);

    assert.ok(n > 0);

    const x = q.x / n;
    const y = q.y / n;
    const z = q.z / n;
    const w = q.w / n;

    const forward = {
      x: -2 * (x*z + w*y),
      y: 2 * (w*x - y*z),
      z: -(1 - 2 * (x*x + y*y))
    };

    return {
      forward,
      yaw: Math.atan2(-forward.x, -forward.z),
      pitch: Math.atan2(
        forward.y,
        Math.hypot(forward.x, forward.z)
      )
    };
  }

  function wrap(angle) {
    return Math.atan2(
      Math.sin(angle), Math.cos(angle)
    );
  }

  function aimError(s, target) {
    const p = position(s);

    const dx = target.x - p.x;
    const dy = target.y - p.y;
    const dz = target.z - p.z;

    const desiredYaw = Math.atan2(-dx, -dz);
    const desiredPitch = Math.atan2(dy, Math.hypot(dx, dz));

    const v = view(s);

    return {
      yaw: wrap(desiredYaw - v.yaw),
      pitch: desiredPitch - v.pitch,
      desiredPitch,
      distance: Math.hypot(dx, dy, dz)
    };
  }

  async function canvasPoint() {
    return evaluate(`(() => {
      const canvas = document.querySelector(
        '.cw-world__viewport canvas[data-elite-render-profile]'
      );

      if (!canvas) return null;

      const r = canvas.getBoundingClientRect();

      const x = Math.round(r.left + r.width / 2);
      const y = Math.round(r.top + r.height / 2);

      if (document.elementFromPoint(x, y) !== canvas) {
        return null;
      }

      return {
        x, y,
        maxDx: Math.floor(Math.min(
          x - r.left,
          r.right - x,
          x,
          innerWidth - x
        ) - 12),
        maxDy: Math.floor(Math.min(
          y - r.top,
          r.bottom - y,
          y,
          innerHeight - y
        ) - 12)
      };
    })()`);
  }

  async function unlock() {
    await tap("Escape");

    return wait("AIM_NATIVE_UNLOCK", s =>
      !s.pointerLocked &&
      s.mode === "PLAYING_UNLOCKED" &&
      Array.isArray(input(s)?.events) &&
      last(s).pointerLocked === false
    );
  }

  async function relock() {
    const initial = await read();

    if (initial.pointerLocked) await unlock();

    // Respect Chromium's user-exit cooldown.
    // Wait on the host, not inside application code.

    const observedUnlocked = await read();

    assert.equal(
      observedUnlocked.pointerLocked, false
    );

    assert.equal(
      observedUnlocked.mode, "PLAYING_UNLOCKED"
    );

    assert.equal(
      last(observedUnlocked).pointerLocked, false
    );

    const cooldownStart = performance.now();
    const notBefore = cooldownStart + 3000;

    const relockRecord = {
      requestedCooldownMs: 3000,
      observedUnlocked: true,
      verdict: "PENDING"
    };

    (active.relockEvidence ??= []).push(relockRecord);

    while (performance.now() < notBefore) {
      await sleep(Math.max(
        1, Math.ceil(notBefore - performance.now())
      ));
    }

    const afterCooldown = await read();

    assert.equal(afterCooldown.pointerLocked, false);

    assert.equal(
      afterCooldown.mode, "PLAYING_UNLOCKED"
    );

    relockRecord.elapsedCooldownMs =
      performance.now() - cooldownStart;

    assert.ok(
      relockRecord.elapsedCooldownMs >= 3000,
      "RELOCK_COOLDOWN_TOO_SHORT"
    );

    relockRecord.unlockedBeforeClick = true;

    console.log(
      "RELOCK_COOLDOWN_MS=" +
      Math.floor(relockRecord.elapsedCooldownMs)
    );


    const p = await canvasPoint();

    assert.ok(p, "AIM_CANVAS_TARGET_MISSING");
    assert.ok(p.maxDx >= 100 && p.maxDy >= 60);

    await click(p);

    await wait("AIM_NATIVE_RELOCK", s =>
      locked(s) &&
      Array.isArray(input(s)?.events) &&
      last(s).pointerLocked === true
    );

    relockRecord.nativeRelockObserved = true;
    relockRecord.verdict = "PASS";

    console.log("NATIVE_RELOCK=PASS");

    return p;
  }

  // Bounded feedback-controlled mouse aim.
  // Pointer recentering always uses real Escape/click input.
  // No camera property is written by this test.

  async function aim(label, target) {
    const attempts = [];

    let state = await read();

    assert.ok(locked(state));

    const originalPosition = position(state);

    for (let i = 0; i < 24; i++) {
      const error = aimError(state, target);

      const magnitude = Math.hypot(error.yaw, error.pitch);

      assert.ok(
        error.desiredPitch >= C.minPitch &&
        error.desiredPitch <= C.maxPitch,
        "AIM_TARGET_OUTSIDE_PITCH_LIMIT"
      );

      if (magnitude <= 0.004) {
        validateTrace(state);

        assert.ok(
          distance(position(state), originalPosition) <= EPS
        );

        const result = {
          label,
          target,
          position: position(state),
          forward: view(state).forward,
          distance: error.distance,
          angularError: magnitude,
          attempts,
          verdict: "PASS"
        };

        active.aims.push(result);

        return state;
      }

      const point = await relock();

      state = await read();

      const before = view(state);
      const currentError = aimError(state, target);

      const limitX = Math.min(240, point.maxDx);
      const limitY = Math.min(120, point.maxDy);

      const clamp = (v, limit) =>
        Math.max(-limit, Math.min(limit, v));

      const dx = clamp(
        Math.round(-currentError.yaw / C.radiansPerMousePixel),
        limitX
      );

      const dy = clamp(
        Math.round(-currentError.pitch / C.radiansPerMousePixel),
        limitY
      );

      assert.ok(dx !== 0 || dy !== 0);

      await request("Input.dispatchMouseEvent", {
        type: "mouseMoved",
        x: point.x + dx,
        y: point.y + dy,
        buttons: 0
      });

      state = await wait(label + ":MOUSE_PROGRESS", s => {
        if (!locked(s) || !Array.isArray(input(s)?.events)) {
          return false;
        }

        const after = view(s);

        return Math.hypot(
          wrap(after.yaw - before.yaw),
          after.pitch - before.pitch
        ) > 0.0003;

      }, 20000);

      const next = aimError(state, target);

      const nextMagnitude = Math.hypot(
        next.yaw, next.pitch
      );

      attempts.push({
        dx, dy,
        before: Math.hypot(
          currentError.yaw, currentError.pitch
        ),
        after: nextMagnitude
      });

      active.lastAimAttempt = attempts.at(-1);

      assert.ok(
        nextMagnitude < magnitude,
        "NATIVE_MOUSE_AIM_DID_NOT_CONVERGE"
      );
    }

    throw new Error("NATIVE_AIM_BUDGET_EXHAUSTED:" + label);
  }

  async function hud() {
    return evaluate(`(() => {
      const dialogs = [...document.querySelectorAll(
        '[role="dialog"][aria-label="Student intelligence"]'
      )];

      if (dialogs.length !== 1) {
        return { count: dialogs.length };
      }

      const dialog = dialogs[0];

      return {
        count: 1,
        label: dialog.querySelector(
          '.cw-world__student-hud-header strong'
        )?.textContent.trim() ?? null,
        rows: [...dialog.querySelectorAll(
          '.cw-world__student-hud-row'
        )].map(row => ({
          label: row.querySelector('dt')?.textContent.trim(),
          value: row.querySelector('dd')?.textContent.trim()
        }))
      };
    })()`);
  }

  function verifyScene(snapshot, expected) {
    assert.equal(snapshot.attached, true);
    assert.equal(snapshot.restored, true);
    assert.equal(snapshot.ambiguous, false);
    assert.equal(snapshot.observationErrors, 0);
    assert.equal(snapshot.boardCount, 1);

    assert.equal(snapshot.meshes.length, expected.length);

    assert.equal(
      new Set(snapshot.meshes.map(m => m.studentKey)).size,
      expected.length
    );

    for (let i = 0; i < expected.length; i++) {
      const mesh = snapshot.meshes[i];
      const student = expected[i];

      assert.equal(mesh.studentKey, student.studentKey);
      assert.equal(mesh.displayLabel, student.displayLabel);
      assert.equal(mesh.isMesh, true);
      assert.equal(mesh.parentScene, true);
      assert.equal(mesh.visible, true);

      for (const axis of ["x", "y", "z"]) {
        assert.ok(Number.isFinite(mesh.position[axis]));

        assert.ok(
          Math.abs(
            mesh.position[axis] - student.position[axis]
          ) <= 1e-8,
          "SEAT_POSITION_MISMATCH:" +
            student.studentKey + ":" + axis
        );
      }

      assert.ok(mesh.bounds);

      assert.ok(
        mesh.bounds.max.y > 0.9,
        "AVATAR_BOUNDS_INVALID"
      );
    }

    active.verifiedSeatCount = expected.length;

    active.rosterMapping = "PASS";
  }


  matrix.scope =
    "EXPLICIT_SYNTHETIC_FIXTURE_REAL_PRODUCTION_COMPONENT";

  matrix.profiles = [];
  matrix.privacySamples = 0;
  matrix.hudAssertions = 0;
  matrix.verdict = "FAIL";

  async function control(id) {
    const point = await evaluate(`(() => {
      const button = document.getElementById(
        ${JSON.stringify(id)}
      );

      if (!button || button.disabled) return null;

      const r = button.getBoundingClientRect();
      const x = r.left + r.width / 2;
      const y = r.top + r.height / 2;
      const hit = document.elementFromPoint(x, y);

      return hit && button.contains(hit)
        ? { x, y } : null;
    })()`);

    assert.ok(point, "B2C_FIXTURE_CONTROL_MISSING");

    await click(point);
  }

  async function audit(profile, expectedHudCount) {
    const result = await b2cAuditSurface(
      evaluate, origin, B2C_TOKENS, profile
    );

    b2cAssertPrivacy(result);

    assert.equal(result.hudCount, expectedHudCount);

    matrix.privacySamples++;

    active.privacySamples++;
  }

  async function mountIdentity() {
    const doc = await request(
      "DOM.getDocument", { depth: 0 }
    );

    const world = await request(
      "DOM.querySelector",
      {
        nodeId: doc.root.nodeId,
        selector:
          'section.cw-world[data-elite-preview="true"]'
      }
    );

    assert.ok(world.nodeId > 0);

    const canvas = await request(
      "DOM.querySelector",
      {
        nodeId: world.nodeId,
        selector: "canvas[data-elite-render-profile]"
      }
    );

    assert.ok(canvas.nodeId > 0);

    const w = await request(
      "DOM.describeNode",
      { nodeId: world.nodeId }
    );

    const c = await request(
      "DOM.describeNode",
      { nodeId: canvas.nodeId }
    );

    return {
      world: w.node.backendNodeId,
      canvas: c.node.backendNodeId,
      timeOrigin: await evaluate("performance.timeOrigin")
    };
  }

  async function verifyMount(mount) {
    assert.deepEqual(
      await mountIdentity(),
      mount,
      "B2C_UNEXPECTED_COMPONENT_REMOUNT"
    );

    active.mountChecks++;

    const state = await read();

    assert.equal(input(state).captureErrors, 0);
    assert.equal(input(state).capacityReached, false);

    return state;
  }

  async function inspectStudent(
    profile, expected, mount, stage
  ) {
    active.stage = stage + ":RELOCK";

    const student = expected[0];

    await relock();

    const scene = await evaluate(
      "window.__llqa87eDSceneProbe.snapshot(false)"
    );

    verifyScene(scene, expected);

    const mesh = scene.meshes.find(
      item => item.studentKey === student.studentKey
    );

    assert.ok(mesh);

    const target = {
      x: mesh.position.x,
      y: mesh.position.y + mesh.bounds.max.y - 0.15,
      z: mesh.position.z - 0.015
    };

    active.stage = stage + ":AIM";

    const aimed = await aim(stage + "-head", target);

    const ray = aimError(aimed, target);

    assert.ok(
      ray.distance < C.interactionDistance - 0.025,
      "B2C_TARGET_OUTSIDE_RANGE"
    );

    assert.ok(
      Math.hypot(ray.yaw, ray.pitch) <= 0.004
    );

    const before = events(aimed).length;

    active.stage = stage + ":NATIVE_E";

    await tap("KeyE");

    const inspected = await wait(
      stage + ":INSPECTING",
      state =>
        state.mode === "INSPECTING_STUDENT" &&
        state.gameplay === "false" &&
        state.pointerLocked === false &&
        last(state).inspecting === true &&
        last(state).pointerLocked === false
    );

    assert.deepEqual(
      events(inspected).slice(before)
        .filter(e => outcomeKinds.has(e.kind))
        .map(e => e.kind),
      ["student-inspect"]
    );

    assert.deepEqual(last(inspected).activeKeys, []);

    const observed = await hud();

    assert.deepEqual(
      observed,
      {
        count: 1,
        label: student.displayLabel,
        rows: student.rows
      },
      "B2C_EXACT_HUD_MISMATCH"
    );

    assert.equal(observed.rows.length, 7);

    await audit(profile, 1);
    await verifyMount(mount);
    await verifySafety();

    matrix.hudAssertions += 7;

    active.selections.push({
      stage,
      label: observed.label,
      fieldCount: 7,
      exactExpectedFields: true,
      angularError: Math.hypot(ray.yaw, ray.pitch),
      rayDistance: ray.distance
    });

    return observed;
  }

  async function switchStore(
    profile, mode, expected, mount
  ) {
    active.stage = "SWITCH_STORE_" + mode;

    await control("fixture-" + mode);

    const expectedStatus = expected.length === 0
      ? "No analysis data loaded."
      : expected.length + " / 30 student seats occupied";

    await wait(
      "B2C_STORE_" + mode,
      state =>
        state.world === true &&
        state.mode === "PLAYING_UNLOCKED" &&
        state.pointerLocked === false &&
        state.status.includes(expectedStatus)
    );

    assert.deepEqual(
      await hud(),
      { count: 0 },
      "B2C_STALE_HUD_AFTER_STORE_SWITCH"
    );

    const scene = await evaluate(
      "window.__llqa87eDSceneProbe.snapshot(false)"
    );

    verifyScene(scene, expected);

    await verifyMount(mount);
    await audit(profile, 0);
    await verifySafety();

    active.transitions.push({
      mode,
      rosterCount: expected.length,
      staleHudAbsent: true,
      sameMount: true
    });
  }

  for (const profile of ["retro", "hd"]) {
    active = {
      id: "b2c-" + profile,
      profile,
      verdict: "FAIL",
      stage: "NAVIGATION",
      contacts: [],
      aims: [],
      selections: [],
      transitions: [],
      privacySamples: 0,
      mountChecks: 0
    };

    matrix.profiles.push(active);

    const url =
      origin +
      "/llqa-c2-component/index.html" +
      "?cwElitePreview=1&cwEliteRender=" +
      profile +
      "&cwDiagnostics=1&cwTrace=1";

    const navigation = await request(
      "Page.navigate", { url }
    );

    assert.ok(!navigation.errorText);
    assert.ok(navigation.loaderId);

    const deadline = Date.now() + 90000;

    let ready = false;

    while (Date.now() < deadline) {
      try {
        ready = await evaluate(`(() => {
          return !!document.getElementById("fixture-a") &&
            document.getElementById("fixture-bar")
              ?.dataset.negative === "PASS" &&
            !document.querySelector("section.cw-world");
        })()`);

        if (ready) break;

      } catch {
        // Context may still be changing during navigation.
      }

      await sleep(200);
    }

    assert.equal(ready, true, "B2C_FIXTURE_NOT_READY");

    active.negativeRawFieldRejected = true;

    assert.equal(await evaluate(
      "(" + installRosterSceneProbe.toString() + ")()"
    ), true);

    try {
      active.stage = "MOUNT_A";

      await control("fixture-a");

      const initial = await wait(
        "B2C_INITIAL_WORLD",
        s =>
          s.world === true &&
          s.profile === profile &&
          s.mode === "PLAYING_UNLOCKED" &&
          s.pointerLocked === false &&
          s.status.includes(
            "2 / 30 student seats occupied"
          ) &&
          Array.isArray(input(s)?.events) &&
          input(s).events.length > 0
      );

      active.scene = await evaluate(
        "window.__llqa87eDSceneProbe.snapshot(true)"
      );

      verifyScene(active.scene, B2C_EXPECTED.a);

      const mount = await mountIdentity();

      await audit(profile, 0);

      assert.deepEqual(
        position(initial),
        { x: 1.025, y: 1.65, z: 3.55 }
      );

      /*
       * The same native front-aisle route already
       * certified for Student 01 in 87E and B1/B2.
       */
      await relock();

      await moveToContact("KeyS", "wall", "rear-wall");
      await moveToContact("KeyA", "wall", "left-wall");
      await moveToContact("KeyW", "wall", "front-wall");

      await unlock();

      const a = await inspectStudent(
        profile, B2C_EXPECTED.a, mount, "A"
      );

      /*
       * Change public intelligenceStore props while
       * the actual Student 01 HUD is open.
       */
      await switchStore(
        profile, "b", B2C_EXPECTED.b, mount
      );

      const b = await inspectStudent(
        profile, B2C_EXPECTED.b, mount, "B"
      );

      assert.equal(a.label, b.label);

      assert.notDeepEqual(
        a.rows,
        b.rows,
        "B2C_SESSION_FIELDS_NOT_DISTINGUISHABLE"
      );

      active.distinctStoreValues = true;

      await switchStore(
        profile, "empty", [], mount
      );

      active.emptyRosterAfterSelection = true;

      await relock();

      const emptyBefore = events(await read()).length;

      await tap("KeyE");

      const emptyAfter = await wait(
        "B2C_EMPTY_ROSTER_NATIVE_E",
        state =>
          locked(state) &&
          events(state).slice(emptyBefore)
            .some(e => outcomeKinds.has(e.kind))
      );

      assert.deepEqual(
        events(emptyAfter).slice(emptyBefore)
          .filter(e => outcomeKinds.has(e.kind))
          .map(e => e.kind),
        ["interaction-miss"]
      );

      assert.deepEqual(await hud(), { count: 0 });

      active.emptySelectionGuard = "PASS";

      await unlock();

      await switchStore(
        profile, "a", B2C_EXPECTED.a, mount
      );

      const restored = await inspectStudent(
        profile, B2C_EXPECTED.a, mount, "RESTORE_A"
      );

      assert.deepEqual(
        restored,
        a,
        "B2C_RESTORED_STORE_MISMATCH"
      );

      active.restoredExactA = true;

      active.stage = "UNMOUNT";

      await control("fixture-off");

      await wait(
        "B2C_COMPONENT_UNMOUNT",
        s => s.world === false && s.pointerLocked === false
      );

      assert.deepEqual(await hud(), { count: 0 });

      const detached = await evaluate(
        "window.__llqa87eDSceneProbe.snapshot(false)"
      );

      assert.equal(detached.meshes.length, 0);

      assert.equal(await evaluate(
        "window.__llqa87eDSceneProbe.dispose()"
      ), true);

      await audit(profile, 0);
      await verifySafety();

      active.observerCleanup = "PASS";
      active.componentUnmount = "PASS";
      active.verdict = "PASS";
      active.stage = "COMPLETE";

      delete active.lastObserved;

      console.log("B2C_FIXTURE_PROFILE_PASS=" + profile);

    } finally {
      for (const code of [...pressed]) {
        await key(code, false);
      }

      await evaluate(
        "window.__llqa87eDSceneProbe?.dispose() ?? true"
      );
    }
  }

  assert.equal(matrix.profiles.length, 2);

  assert.ok(matrix.profiles.every(p =>
    p.verdict === "PASS" &&
    p.selections.length === 3 &&
    p.transitions.length === 3 &&
    p.distinctStoreValues === true &&
    p.restoredExactA === true &&
    p.emptyRosterAfterSelection === true &&
    p.emptySelectionGuard === "PASS" &&
    p.observerCleanup === "PASS"
  ));

  assert.equal(matrix.hudAssertions, 42);

  assert.equal(sessionGuard.records.length, 2);
  assert.equal(sessionGuard.rejections.length, 0);
  assert.equal(sessionGuard.armed, false);

  matrix.verdict = "PASS";

  report.gates.b2cFixturePrivacy = "PASS";

  console.log("B2C_NATIVE_HUD_SELECTIONS=6/6_PASS");
  console.log("B2C_HUD_FIELD_ASSERTIONS=42/42_PASS");


}

await runAimScenarios();

}

await runMovementAcceptance(args);

}


async function run87FHudSessionPrivacy({
  request, evaluate, origin, sessionGuard, verifySafety
}) {
  assert.equal(hudIsolationMode, true);
  const matrix = report.browser.sessionPrivacyMatrix = {
    scope: "REAL_APPLICATION_CANONICAL_DEMO_RESILIENCE",
    liveInference: "NOT_CERTIFIED",
    requests: sessionGuard.records,
    rejections: sessionGuard.rejections,
    sessions: [],
    cases: [],
    expectedCases: 6,
    verdict: "FAIL"
  };

  const canonicalResponse = await fetch(
    origin + "/api/demo-data",
    {
      signal: AbortSignal.timeout(10000),
      redirect: "error"
    }
  );

  assert.equal(canonicalResponse.status, 200);

  const canonical = await canonicalResponse.json();

  assert.deepEqual(
    Object.keys(canonical).sort(),
    ["context", "submissions"]
  );

  assert.equal(canonical.submissions.length, 12);

  const academicTitle =
    "Diagnostic Assessment: Present Perfect vs. Past Simple";

  const titleA = "Present Perfect vs. Past Simple";
  const titleB = "So s\u00E1nh c\u00E1c th\u00EC";

  assert.equal(canonical.context.lessonTitle, academicTitle);

  assert.equal(
    JSON.stringify(canonical).includes('"lessonBoardTitle"'),
    false
  );

  assert.equal(
    JSON.stringify(canonical).includes(titleB),
    false
  );


    sessionGuard.expected = canonical;

    matrix.b2cBoundaryPrivacy = {
      samples: 0,
      violations: 0,
      verdict: "FAIL"
    };

    const b2cSessionTokens = canonical.submissions
      .flatMap(item => [
        item.studentId,
        item.studentText
      ])
      .filter(value =>
        typeof value === "string" &&
        value.length >= 3
      );

    const originalSafety = verifySafety;

    verifySafety = async () => {
      await originalSafety();

      const observed = await b2cAuditSurface(
        evaluate, origin, b2cSessionTokens
      );

      try {
        b2cAssertPrivacy(observed);

        assert.equal(
          observed.hudCount,
          0,
          "B2C_UNEXPECTED_SESSION_BOUNDARY_HUD"
        );

        matrix.b2cBoundaryPrivacy.samples++;

      } catch (error) {
        matrix.b2cBoundaryPrivacy.violations++;
        throw error;
      }
    };


  matrix.canonicalPayloadSha256 = createHash("sha256")
    .update(JSON.stringify(canonical))
    .digest("hex");

  matrix.academicTitle = academicTitle;
  matrix.submissionCount = 12;

  const registration = await request(
    "Page.addScriptToEvaluateOnNewDocument",
    {
      source:
        "(" + installBoardObservation.toString() + ")()"
    }
  );

  assert.ok(registration.identifier);

  const probe = pixels => evaluate(
    "window.__llqa87dBoardObservationV1?.snapshot(" +
      (pixels ? "true" : "false") + ") ?? null"
  );

  async function waitFor(label, read, accept, budget = 180000) {
    const deadline = Date.now() + budget;

    while (Date.now() < deadline) {
      let value;

      try {
        value = await read();
      } catch (error) {
        if (
          !/context.*destroyed|cannot find context|target navigated/i
            .test(error.message)
        ) throw error;

        await sleep(250);
        continue;
      }

      if (accept(value)) return value;

      await sleep(250);
    }

    throw new Error("SESSION_TIMEOUT:" + label);
  }

  async function clickText(selector, label) {
    const count = await evaluate(`(() => {
      const label = ${JSON.stringify(label)};

      const candidates = [...document.querySelectorAll(
        ${JSON.stringify(selector)}
      )].filter(button =>
        !button.disabled &&
        button.getClientRects().length > 0 &&
        (
          button.innerText.trim() === label ||
          [...button.querySelectorAll("span")].some(
            span => span.textContent.trim() === label
          )
        )
      );

      if (candidates.length === 1) {
        candidates[0].click();
      }

      return candidates.length;
    })()`);

    assert.equal(count, 1, "EXACT_UI_CONTROL:" + label);
  }

  const sidebar = 'aside[aria-label="Main Navigation"]';
  const nav = sidebar + ' nav[aria-label="Durable areas"] button';

  async function currentArea(label) {
    return evaluate(`(() => {
      const node = document.querySelector(
        ${JSON.stringify(nav + '[aria-current="page"]')}
      );

      return !!node && [...node.querySelectorAll("span")].some(
        span => span.textContent.trim() ===
          ${JSON.stringify(label)}
      );
    })()`);
  }

  async function overview() {
    await clickText(nav, "Overview");

    await waitFor(
      "OVERVIEW_READY",
      () => currentArea("Overview"),
      Boolean
    );
  }

  async function resultReady() {
    await waitFor(
      "RESULTS_READY",
      () => currentArea("Results"),
      Boolean
    );
  }

  async function readActualSse(record) {
    await waitFor(
      "SSE_NETWORK_COMPLETION",
      () => ({
        finished: record.finished === true,
        failed: record.failed === true,
        status: record.status
      }),
      value => value.finished || value.failed
    );

    assert.equal(record.failed, undefined);
    assert.equal(record.status, 200);

    assert.ok(
      String(record.mimeType).includes("text/event-stream"),
      "SSE_CONTENT_TYPE_REQUIRED"
    );

    let responseBody = null;

    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        responseBody = await request(
          "Network.getResponseBody",
          { requestId: record.networkId }
        );
        break;
      } catch {
        await sleep(200);
      }
    }

    assert.ok(responseBody, "REAL_SSE_BODY_UNAVAILABLE");

    const body = responseBody.base64Encoded
      ? Buffer.from(responseBody.body, "base64").toString("utf8")
      : responseBody.body;

    assert.ok(typeof body === "string");
    assert.ok(body.length < 2 * 1024 * 1024);

    const complete = [];

    let errorEvents = 0;
    let progressEvents = 0;

    for (const block of body.split(/\r?\n\r?\n/)) {
      const event = block.match(/^event:\s*(.+)$/m)?.[1]?.trim();

      const data = block.split(/\r?\n/)
        .filter(line => line.startsWith("data:"))
        .map(line => line.slice(5).trimStart())
        .join("\n");

      if (event === "error") errorEvents++;
      if (event === "progress") progressEvents++;

      if (event === "complete") {
        complete.push(JSON.parse(data));
      }
    }

    assert.equal(errorEvents, 0);
    assert.ok(progressEvents > 0);
    assert.equal(complete.length, 1);

    const result = complete[0];

    assert.match(result.id, /^analysis_demo_\d+$/);

    assert.equal(
      result.context.lessonTitle, academicTitle
    );

    assert.equal(
      result.classSnapshot.totalSubmissions, 12
    );

    assert.equal(result.studentObservations.length, 12);

    assert.equal(
      result.executionMetadata.executionMode,
      "demo_resilience"
    );

    assert.equal(
      result.executionMetadata.fallbackUsed,
      true
    );

    assert.equal(
      result.executionMetadata.runId,
      result.id
    );

    assert.equal(
      result.executionMetadata.primaryModel,
      "demo_fallback_cache"
    );

    assert.equal(
      result.privacyAudit.provider,
      "prevalidated-demo-fixture"
    );

    // Retain only provenance, never the raw analysis body.

    return {
      id: result.id,
      academicTitle,
      submissions: 12,
      executionMode: result.executionMetadata.executionMode,
      fallbackUsed: true,
      progressEvents,
      errorEvents,
      completeEvents: 1,
      responseSha256: createHash("sha256")
        .update(body).digest("hex")
    };
  }

  async function createAnalysis(name, title, action) {
    assert.equal(sessionGuard.armed, false);

    const before = sessionGuard.records.length;

    sessionGuard.armed = true;
    sessionGuard.activeCase = name;

    await action();

    const record = await waitFor(
      name + ":ACTUAL_POST",
      () => sessionGuard.records[before] ?? null,
      Boolean
    );

    assert.equal(sessionGuard.armed, false);

    assert.equal(
      sessionGuard.records.length, before + 1
    );

    assert.equal(record.name, name);
    assert.equal(record.exactCanonicalPayload, true);
    assert.equal(record.boardTitleKeyAbsent, true);

    const result = await readActualSse(record);

    await resultReady();
    await verifySafety();

    const session = {
      name,
      boardTitle: title,
      ...result,
      requestSha256: record.requestSha256
    };

    matrix.sessions.push(session);

    console.log("REAL_ANALYSIS_CREATED=" + name + ":" + result.id);
    console.log("ANALYSIS_EXECUTION_MODE=demo_resilience");

    return session;
  }

  async function savedCount() {
    return evaluate(`(() => {
      const label = "Open session " + ${JSON.stringify(academicTitle)};

      return [...document.querySelectorAll("main button[aria-label]")]
        .filter(button =>
          button.getAttribute("aria-label") === label &&
          button.getClientRects().length > 0
        ).length;
    })()`);
  }

  async function selectSaved(index) {
    await waitFor(
      "TWO_SAVED_SESSIONS",
      savedCount,
      count => count === 2
    );

    const clicked = await evaluate(`(() => {
      const label = "Open session " + ${JSON.stringify(academicTitle)};

      const rows = [...document.querySelectorAll("main button[aria-label]")]
        .filter(button =>
          button.getAttribute("aria-label") === label &&
          button.getClientRects().length > 0
        );

      if (rows.length !== 2 || rows[${index}].disabled) {
        return false;
      }

      rows[${index}].click();

      return true;
    })()`);

    assert.equal(clicked, true);

    await resultReady();
  }

  async function pngFile(filename, bytes, width, height) {
    assert.equal(
      bytes.subarray(0, 8).toString("hex"),
      "89504e470d0a1a0a"
    );

    assert.equal(
      bytes.subarray(12, 16).toString("ascii"),
      "IHDR"
    );

    assert.equal(bytes.readUInt32BE(16), width);
    assert.equal(bytes.readUInt32BE(20), height);

    const file = join(evidenceDir, filename);

    await writeFile(file, bytes, { flag: "wx" });

    const digest = createHash("sha256")
      .update(bytes).digest("hex");

    assert.equal(
      createHash("sha256")
        .update(await readFile(file)).digest("hex"),
      digest
    );

    return {
      path: file,
      width,
      height,
      bytes: bytes.length,
      sha256: digest
    };
  }

  async function boardCase(mode, suffix, session, index) {
    const item = {
      id: mode + "-" + suffix,
      expectedSession: session.name,
      expectedBoardTitle: session.boardTitle,
      expectedAnalysisId: session.id,
      savedRowIndex: index,
      mode,
      verdict: "FAIL"
    };

    matrix.cases.push(item);

    console.log("SESSION_BOARD_CASE=" + item.id);

    try {
      const before = await probe(false);

      assert.equal(before.worlds, 0);

      // Documented render flag only.
      // No page reload or application state mutation.

      const nextUrl = mode === "hd"
        ? "/?cwEliteRender=hd"
        : "/";

      await evaluate(
        "history.replaceState(history.state, '', " +
          JSON.stringify(nextUrl) + ")"
      );

      await selectSaved(index);

      await clickText(nav, "Classroom World");

      const ready = await waitFor(
        item.id + ":RENDERER_READY",
        () => probe(false),
        value =>
          value?.ready &&
          value.rendererCount === 1 &&
          value.worlds === 1 &&
          value.boards.length === before.boards.length + 1 &&
          value.boards.at(-1)?.rendererUploadCalls > 0
      );

      assert.equal(ready.timeOrigin, matrix.timeOrigin);
      assert.equal(ready.profile, mode);
      assert.equal(ready.flag, "1");
      assert.deepEqual(ready.errors, []);

      const state = await probe(true);

      const pngs = state.boards.map(board => {
        const dataUrl = board.png;
        delete board.png;
        return dataUrl;
      });

      const board = state.boards.at(-1);

      const title = board.draws.map(
        draw => draw.text
      ).join(" ");

      item.observed = {
        profile: state.profile,
        timeOrigin: state.timeOrigin,
        boardId: board.id,
        renderedTitle: title,
        paints: board.paints,
        uploadCalls: board.rendererUploadCalls,
        paintHistory: board.paintHistory,
        rendererUploadHistory: board.rendererUploadHistory,
        textureObjectCount: board.textureObjectCount,
        rendererCount: state.rendererCount
      };

      assert.equal(title, session.boardTitle);

      assertSessionMountLifecycle(board, session.boardTitle);
      assert.ok(board.rendererUploadCalls > 0);

      assert.equal(
        state.boards.filter(
          record => record.rendererUploadCalls > 0
        ).length,
        1
      );

      const [w, h, fg, rgba] = mode === "retro"
        ? [256, 128, "#f0e5c6", [32,58,44,255]]
        : [1024, 512, "#e4eee5", [36,83,65,255]];

      assert.deepEqual(
        [board.width, board.height], [w, h]
      );

      assert.deepEqual(board.cornerRGBA, rgba);

      assert.ok(
        board.nonBackgroundPixels > 0 &&
        board.nonBackgroundPixels < w * h
      );

      assert.ok(board.draws.every(draw =>
        draw.color === fg &&
        draw.width <= w * 0.86 + 0.01 &&
        draw.argumentCount === 3
      ));

      assert.match(
        pngs.at(-1), /^data:image\/png;base64,/
      );

      item.boardScreenshot = await pngFile(
        item.id + "-board.png",
        Buffer.from(
          pngs.at(-1).split(",")[1], "base64"
        ),
        w, h
      );

      const screenshot = await request(
        "Page.captureScreenshot",
        {
          format: "png",
          fromSurface: true,
          captureBeyondViewport: false
        }
      );

      item.screenshot = await pngFile(
        item.id + "-classroom.png",
        Buffer.from(screenshot.data, "base64"),
        1280, 720
      );

      await verifySafety();

      await overview();

      await waitFor(
        item.id + ":UNMOUNT",
        () => probe(false),
        value =>
          value?.worlds === 0 &&
          value.rendererCount === 0
      );

      assert.equal(
        await evaluate("performance.timeOrigin"),
        matrix.timeOrigin
      );

      await verifySafety();

      item.unmount = "PASS";
      item.verdict = "PASS";

      console.log("SESSION_BOARD_CASE_PASS=" + item.id);

    } catch (error) {
      item.failure = redact(error.message);
      throw error;
    }
  }

  try {
    await request("Page.reload", { ignoreCache: true });

    const initial = await waitFor(
      "OBSERVED_DOCUMENT",
      () => probe(false),
      value => value?.url === origin + "/"
    );

    matrix.timeOrigin = initial.timeOrigin;

    await waitFor(
      "INITIAL_OVERVIEW",
      () => currentArea("Overview"),
      Boolean
    );

    assert.equal(await savedCount(), 0);

    // Session A: actual quick-demo action.

    const a = await createAnalysis(
      "A",
      titleA,
      () => clickText(
        sidebar + " button", "Load Demo Dataset"
      )
    );

    await overview();

    await waitFor(
      "FIRST_SAVED_SESSION",
      savedCount,
      count => count === 1
    );

    // Session B: public wizard, canonical prefill,
    // modify only the presentation board title.

    await clickText(
      sidebar + " button", "Analyze Student Work"
    );

    await waitFor(
      "WIZARD_STEP_ONE",
      () => evaluate(
        '!!document.querySelector("#field-board-title")'
      ),
      Boolean
    );

    await clickText(
      "main button", "Pre-fill 12 Demo Students"
    );

    await waitFor(
      "WIZARD_PREFILLED",
      () => evaluate(
        '!!document.querySelector("#field-student-text")'
      ),
      Boolean
    );

    await clickText("main button", "Back to Step 1");

    await waitFor(
      "BOARD_TITLE_INPUT",
      () => evaluate(
        '!!document.querySelector("#field-board-title")'
      ),
      Boolean
    );

    const field = await evaluate(`(() => {
      const input = document.querySelector("#field-board-title");

      if (!input || input.disabled) return null;

      const before = input.value;

      input.focus();
      input.select();

      return before;
    })()`);

    assert.equal(field, titleA);

    await request("Input.insertText", { text: titleB });

    await waitFor(
      "TEACHER_BOARD_TITLE_ENTERED",
      () => evaluate(
        'document.querySelector("#field-board-title")?.value'
      ),
      value => value === titleB
    );

    assert.equal(
      await evaluate(
        'document.querySelector("#field-title")?.value'
      ),
      academicTitle
    );

    await clickText(
      "main button", "Continue to Student Work"
    );

    await waitFor(
      "WIZARD_STEP_TWO",
      () => evaluate(
        '!!document.querySelector("#field-student-text")'
      ),
      Boolean
    );

    await clickText(
      "main button", "Review & Prepare Analysis (12)"
    );

    await waitFor(
      "WIZARD_REVIEW",
      () => evaluate(
        'Array.from(document.querySelectorAll("main h2")).some(n => n.innerText.includes("Step 3: Review"))'
      ),
      Boolean
    );

    const b = await createAnalysis(
      "B",
      titleB,
      () => clickText(
        "main button", "Analyze Student Work"
      )
    );

    assert.notEqual(a.id, b.id);
    assert.equal(a.academicTitle, b.academicTitle);
    assert.equal(a.requestSha256, b.requestSha256);

    assert.equal(
      sessionGuard.records.length, 2
    );

    assert.equal(
      sessionGuard.rejections.length, 0
    );

    await overview();

    await waitFor(
      "TWO_COMPLETED_ANALYSIS_SESSIONS",
      savedCount,
      count => count === 2
    );

    // saveAnalysis prepends the newest result.
    // B = row zero; A = row one.
    // The observed texture distinguishes their presentation state.

    for (const mode of ["retro", "hd"]) {
      await boardCase(mode, "a", a, 1);
      await boardCase(mode, "b", b, 0);
      await boardCase(mode, "a-restored", a, 1);
    }

    assert.equal(matrix.cases.length, 6);

    assert.equal(
      new Set(
        matrix.cases.map(item => item.observed.boardId)
      ).size,
      6,
      "DISTINCT_SESSION_BOARD_IDENTITIES"
    );

    for (const offset of [0, 3]) {
      const [first, second, restored] =
        matrix.cases.slice(offset, offset + 3);

      assert.equal(
        first.boardScreenshot.sha256,
        restored.boardScreenshot.sha256,
        "RESTORED_BOARD_PIXEL_IDENTITY"
      );

      assert.notEqual(
        first.boardScreenshot.sha256,
        second.boardScreenshot.sha256,
        "DISTINCT_SESSION_BOARD_PIXELS"
      );
    }
    assert.ok(matrix.cases.every(
      item => item.verdict === "PASS"
    ));

    assert.equal(await savedCount(), 2);

    assert.equal(sessionGuard.records.length, 2);
    assert.equal(sessionGuard.armed, false);

    assert.equal(
      sessionGuard.rejections.length, 0
    );

    matrix.verdict = "PASS";


    assert.ok(matrix.b2cBoundaryPrivacy.samples > 0);
    assert.equal(matrix.b2cBoundaryPrivacy.violations, 0);

    matrix.b2cBoundaryPrivacy.verdict = "PASS";

    report.gates.b2cSessionBoundaryPrivacy = "PASS";

    report.gates.demoSessionMatrix = "PASS";

    report.gates.boardTitleApiPrivacy = "PASS";

    console.log("REAL_DEMO_ANALYSES=2/2_PASS");
    console.log("ANALYSIS_SESSION_MATRIX=6/6_PASS");
    console.log("BOARD_TITLE_API_PRIVACY=PASS");

  } catch (error) {
    matrix.failure = redact(error.message);
    throw error;

  } finally {
    sessionGuard.armed = false;

    try {
      await request(
        "Page.removeScriptToEvaluateOnNewDocument",
        { identifier: registration.identifier }
      );

      matrix.observationCleanup = "PASS";

    } catch (error) {
      matrix.observationCleanup = "FAIL";

      if (matrix.failure) recordError(error);
      else throw error;
    }
  }
}

async function browserAcceptanceIntervention(origin) {
  assert.equal(interventionMode, true);
  assert.equal(rosterMode, true);
  assert.equal(analysisMode, true);
  browser = await launchChrome({
    executable,
    evidenceDir
  });

  const cdp = browser.client;

  report.browser.version = browser.browserVersion;

  const { targetId } = await cdp.request(
    "Target.createTarget",
    { url: "about:blank" }
  );

  const { sessionId } = await cdp.request(
    "Target.attachToTarget",
    { targetId, flatten: true }
  );

  const request = (method, params = {}) =>
    cdp.request(
      method,
      params,
      { sessionId, timeoutMs: 30000 }
    );

  const runtimeErrors = [];
  const interceptionErrors = [];
  const pending = new Set();

  let blockedExternal = 0;
  let blockedApi = 0;
  const transport = {
    websocketCount: 0,
    viteRequestCount: 0,
    builtScriptResponses: 0,
    webSockets: [],
    vitePaths: [],
    builtScripts: [],
    blockedExternalOrigins: []
  };

  function endpoint(value) {
    try {
      const url = new URL(value);

      if (!["http:", "https:", "ws:", "wss:"]
        .includes(url.protocol)) {
        return null;
      }

      return {
        origin: url.origin,
        path: redact(url.pathname).slice(0, 250)
      };
    } catch {
      return null;
    }
  }

  const blockedApiDetails = [];
  const runtimeErrorDetails = [];

  const sessionGuard = {
    expected: null,
    armed: false,
    activeCase: null,
    records: [],
    rejections: []
  };

  const allowedApi = new Set([
    "/api/demo-data",
    "/health",
    "/healthz"
  ]);
report.browser.hudStorageAudit = {
  enabled: false,
  eventCount: 0,
  violationCount: 0,
  permittedThemeEvents: 0
};

  function onEvent(event) {
    if (event.sessionId !== sessionId) return;

    if (event.method === "Network.webSocketCreated") {
      transport.websocketCount++;

      const item = endpoint(event.params?.url);

      if (item && transport.webSockets.length < 25) {
        transport.webSockets.push(item);
      }
    }

    if (event.method === "Network.requestWillBeSent") {
      const item = endpoint(event.params?.request?.url);

      if (
        item &&
        item.origin === origin &&
        /^\/(?:@vite\/|@react-refresh|@fs\/|node_modules\/\.vite\/|src\/)/.test(item.path)
      ) {
        transport.viteRequestCount++;

        if (transport.vitePaths.length < 25) {
          transport.vitePaths.push(item.path);
        }
      }
    }

    if (event.method === "Network.responseReceived") {
      const response = event.params?.response;
      const item = endpoint(response?.url);

      if (
        item &&
        item.origin === origin &&
        item.path.startsWith("/assets/") &&
        event.params?.type === "Script" &&
        response.status === 200
      ) {
        transport.builtScriptResponses++;

        if (transport.builtScripts.length < 25) {
          transport.builtScripts.push(item.path);
        }
      }
    }

    if (event.method === "Runtime.exceptionThrown") {
      runtimeErrors.push(
        event.params?.exceptionDetails?.text ??
        "Runtime exception"
      );

      const details = event.params?.exceptionDetails;

      if (runtimeErrorDetails.length < 25) {
        runtimeErrorDetails.push({
          text: redact(details?.text ?? ""),
          className: redact(
            details?.exception?.className ?? ""
          ),
          description: redact(
            details?.exception?.description ?? ""
          ).split(/\r?\n/)[0].slice(0, 500),
          lineNumber: details?.lineNumber ?? null,
          columnNumber: details?.columnNumber ?? null
        });
      }
    }

    if (
      event.method === "Network.responseReceived" ||
      event.method === "Network.loadingFinished" ||
      event.method === "Network.loadingFailed"
    ) {
      const record = [
        ...sessionGuard.records,
        ...c1Guard.records
      ].find(
        item => item.networkId === event.params?.requestId
      );

      if (record) {
        if (event.method === "Network.responseReceived") {
          record.status = event.params.response.status;
          record.mimeType = event.params.response.mimeType;
        }

        if (event.method === "Network.loadingFinished") {
          record.finished = true;
        }

        if (event.method === "Network.loadingFailed") {
          record.failed = true;
        }
      }
    }

    if (event.method.startsWith("DOMStorage.")) {
  const audit = report.browser.hudStorageAudit;
  const p = event.params ?? {};
  audit.eventCount++;
  const permitted =
    p.storageId?.isLocalStorage === true &&
    p.key === "lotuslearn-theme" &&
    (
      event.method === "DOMStorage.domStorageItemRemoved" ||
      ["light","dark","system"].includes(p.newValue)
    );
  if (permitted) audit.permittedThemeEvents++;
  else audit.violationCount++;
  return;
}
if (event.method !== "Fetch.requestPaused") {
      return;
    }

    const paused = event.params;

    const operation = (async () => {
      const url = new URL(paused.request.url);
      const method = paused.request.method;

      let block = url.origin !== origin;

      if (block) {
        blockedExternal++;

        if (transport.blockedExternalOrigins.length < 25) {
          transport.blockedExternalOrigins.push(url.origin);
        }
      } else if (
        analysisMode &&
        method === "POST" &&
        url.href === origin + "/api/analyze-stream" &&
        sessionGuard.armed === true &&
        sessionGuard.records.length < (rosterMode ? 1 : 2)
      ) {
        sessionGuard.armed = false;

        try {
          assert.ok(sessionGuard.expected);
          assert.ok(paused.networkId);

          let body = paused.request.postData;

          if (typeof body !== "string") {
            const observed = await request(
              "Network.getRequestPostData",
              { requestId: paused.networkId }
            );

            body = observed.postData;
          }

          assert.equal(typeof body, "string");

          assert.ok(body.length <= 1048576);

          const parsed = JSON.parse(body);

          assert.deepEqual(
            Object.keys(parsed).sort(),
            ["context", "submissions"]
          );

          // This is an exact comparison of the full payload,
          // not merely the server's demo fingerprint.

          assert.deepEqual(parsed, sessionGuard.expected);

          assert.equal(
            JSON.stringify(parsed).includes('"lessonBoardTitle"'),
            false
          );

          sessionGuard.records.push({
            name: sessionGuard.activeCase,
            method: "POST",
            path: "/api/analyze-stream",
            networkId: paused.networkId,
            exactCanonicalPayload: true,
            boardTitleKeyAbsent: true,
            submissionCount: parsed.submissions.length,
            requestSha256: createHash("sha256")
              .update(JSON.stringify(parsed))
              .digest("hex")
          });

        } catch {
          block = true;
          blockedApi++;

          sessionGuard.rejections.push({
            name: sessionGuard.activeCase,
            reason: "CANONICAL_DEMO_PAYLOAD_REJECTED"
          });
        }

} else if (
        method === "POST" &&
        url.href === origin + "/api/teacher-interventions"
      ) {
        c1Guard.attempts++;

        try {
          assert.equal(rosterMode, true);
          assert.equal(analysisMode, true);
          assert.equal(interventionMode, true);
          assert.equal(c1Guard.armed, true);
          assert.ok([1, 2].includes(c1Guard.attempts));
          assert.equal(
            c1Guard.records.length,
            c1Guard.attempts - 1
          );
          assert.equal(c1Guard.record, null);
          assert.equal(sessionGuard.records.length, 1);
          assert.equal(sessionGuard.armed, false);

          // Consume the single authorization before parsing.
          c1Guard.armed = false;

          assert.ok(paused.networkId);

          const contentType = Object.entries(
            paused.request.headers ?? {}
          ).find(([key]) =>
            key.toLowerCase() === "content-type"
          )?.[1];

          assert.match(
            String(contentType),
            /^application\/json(?:\s*;|$)/i
          );

          let body = paused.request.postData;

          if (typeof body !== "string") {
            body = (await request(
              "Network.getRequestPostData",
              { requestId: paused.networkId }
            )).postData;
          }

          assert.ok(
            typeof body === "string" &&
            Buffer.byteLength(body, "utf8") <= 4096
          );

          const wire = JSON.parse(body);

          c1ValidateWire(wire, c1Guard);

          const bodySha256 = createHash("sha256")
            .update(body, "utf8").digest("hex");

          if (c1Guard.attempts === 2) {
            assert.equal(c1Guard.records[0].failed, true);
            assert.equal(c1Guard.records[0].injectedFailure, true);
            assert.equal(bodySha256, c1Guard.records[0].bodySha256);
            assert.deepEqual(wire, c1Guard.records[0].wire);
          }

          c1Guard.record = {
            networkId: paused.networkId,
            wire,
            bodySha256,
            attempt: c1Guard.attempts
          };

          c1Guard.records.push(c1Guard.record);

          /*
           * Controlled request hold only.
           * Never rewrite or fulfill the HTTP response.
           */
          const deadline = Date.now() + 30000;

          while (
            !c1Guard.release &&
            !c1Guard.abort &&
            Date.now() < deadline
          ) {
            await new Promise(resolve => setTimeout(resolve, 25));
          }

          assert.equal(c1Guard.abort, false);
          assert.equal(c1Guard.release, true);

          if (c1Guard.attempts === 1) {
            c1Guard.record.injectedFailure = true;

            await request("Fetch.failRequest", {
              requestId: paused.requestId,
              errorReason: "Failed"
            });

            c1Guard.record.injectionCompleted = true;

            return;
          }

        } catch (error) {
          c1Guard.armed = false;
          c1Guard.abort = true;
          block = true;
          blockedApi++;

          c1Guard.rejections.push({
            reason: "INTERVENTION_GUARD_REJECTED"
          });
        }
      } else if (
        !["GET", "HEAD"].includes(method) ||
        (
          url.pathname.startsWith("/api/") &&
          !allowedApi.has(url.pathname)
        )
      ) {
        block = true;
        blockedApi++;

        if (blockedApiDetails.length < 25) {
          blockedApiDetails.push({
            method,
            path: redact(url.pathname).slice(0, 250)
          });
        }
      }

      if (block) {
        await request("Fetch.failRequest", {
          requestId: paused.requestId,
          errorReason: "BlockedByClient"
        });
      } else {
        await request("Fetch.continueRequest", {
          requestId: paused.requestId
        });
      }
    })().catch((error) => {
      interceptionErrors.push(
        redact(error.message)
      );
    });

    pending.add(operation);

    void operation.then(() => {
      pending.delete(operation);
    });
  }

  cdp.on("event", onEvent);

  try {
    await request("Page.enable");
    await request("Runtime.enable");
    await request("Network.enable", { maxPostDataSize: 1048576 });
await request("DOMStorage.enable");
report.browser.hudStorageAudit.enabled = true;

    await request("Fetch.enable", {
      patterns: [
        {
          urlPattern: "http://*",
          requestStage: "Request"
        },
        {
          urlPattern: "https://*",
          requestStage: "Request"
        }
      ]
    });

    await request(
      "Emulation.setDeviceMetricsOverride",
      {
        width: 1280,
        height: 720,
        deviceScaleFactor: 1,
        mobile: false
      }
    );

    const navigation = await request(
      "Page.navigate",
      { url: `${origin}/` }
    );

    assert.ok(!navigation.errorText);

    async function evaluate(expression) {
      const result = await request(
        "Runtime.evaluate",
        {
          expression,
          awaitPromise: true,
          returnByValue: true
        }
      );

      if (result.exceptionDetails) {
        throw new Error(
          "APPLICATION_BROWSER_EVALUATION_FAILED"
        );
      }

      return result.result.value;
    }

    let dashboardReady = false;
    const deadline = Date.now() + 90000;

    while (Date.now() < deadline) {
      try {
        dashboardReady = await evaluate(`
          Array.from(document.querySelectorAll("h1"))
            .some((node) =>
              node.innerText.trim() ===
                "Formative Assessment & Misconception Diagnosis" &&
              node.getClientRects().length > 0
            )
        `);

        if (dashboardReady) break;
      } catch (error) {
        if (
          !/context.*destroyed|cannot find context|target navigated/i
            .test(error.message)
        ) {
          throw error;
        }
      }

      await sleep(200);
    }

    assert.equal(dashboardReady, true);

    report.gates.dashboard = "PASS";

    console.log("ACTUAL_DASHBOARD_RENDERED=PASS");

    const result = await evaluate(`
      (async () => {
        const health = await fetch("/health", {
          signal: AbortSignal.timeout(10000)
        });

        const demo = await fetch("/api/demo-data", {
          signal: AbortSignal.timeout(10000)
        });

        const healthBody = await health.json();
        const demoBody = await demo.json();

        return {
          origin: location.origin,
          healthStatus: health.status,
          service: healthBody.service,
          environment: healthBody.environment,
          provider: healthBody.privacyProvider,
          demoStatus: demo.status,
          hasContext: Boolean(demoBody.context),
          submissions: Array.isArray(demoBody.submissions)
            ? demoBody.submissions.length
            : -1
        };
      })()
    `);

    assert.equal(result.origin, origin);
    assert.equal(result.healthStatus, 200);
    assert.equal(result.service, "LotusLearn AI");
    assert.equal(result.environment, "test");
    assert.equal(result.provider, "deterministic");
    assert.equal(result.demoStatus, 200);
    assert.equal(result.hasContext, true);
    assert.equal(result.submissions, 12);

    report.browser.api = result;

    console.log("BROWSER_REAL_HEALTH_API=PASS");
    console.log("BROWSER_REAL_DEMO_API=PASS");
    console.log("DEMO_SUBMISSIONS=12");

    const image = await request(
      "Page.captureScreenshot",
      {
        format: "png",
        fromSurface: true,
        captureBeyondViewport: false
      }
    );

    const png = Buffer.from(image.data, "base64");

    assert.ok(png.length > 1000);

    assert.equal(
      png.subarray(0, 8).toString("hex"),
      "89504e470d0a1a0a"
    );

    assert.equal(
      png.subarray(12, 16).toString("ascii"),
      "IHDR"
    );

    assert.equal(png.readUInt32BE(16), 1280);
    assert.equal(png.readUInt32BE(20), 720);

    const screenshot = join(
      evidenceDir,
      "lotuslearn-dashboard.png"
    );

    await writeFile(screenshot, png, {
      flag: "wx"
    });

    report.browser.screenshot = {
      path: screenshot,
      width: 1280,
      height: 720,
      bytes: png.length,
      sha256: createHash("sha256")
        .update(png)
        .digest("hex")
    };

    if (qaMode === "--native-input-matrix") {
      await runQa87ENativeInput({
        request,
        evaluate,
        origin,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }

          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
      assert.equal(report.gates.nativeInputMatrix, "PASS");
    }

    if (qaMode === "--movement-matrix") {
      await runQa87EMovement({
        request,
        evaluate,
        origin,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }

          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
      assert.equal(report.gates.movementMatrix, "PASS");
    }

    if (qaMode === "--aim-interaction-matrix") {
      await runQa87EAim({
        request,
        evaluate,
        origin,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }

          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
      assert.equal(report.gates.aimInteractionMatrix, "PASS");
    }

    if (interventionMode) {
      await run87FInterventionRoster({
          sessionGuard,
        request,
        evaluate,
        origin,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }

          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
      assert.equal(report.gates.rosterMatrix, "PASS");
      assert.equal(report.gates.loopbackIngress, "PASS");
      assert.equal(report.gates.isolatedAnalysisNetwork, "PASS");
      assert.equal(sessionGuard.records.length, 1);
      assert.equal(sessionGuard.rejections.length, 0);
      assert.equal(sessionGuard.armed, false);
    }

    if (sessionMode) {
      await runSessionPrivacy({
        request,
        evaluate,
        origin,
        sessionGuard,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }

          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
    }

    if (qaMode === "--dynamic-component-matrix") {
      await runC2({
        request,
        evaluate,
        origin,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }

          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
    }

    if (qaMode === "--lesson-board-matrix") {
      await runLessonBoardMatrix({ request, evaluate, origin,
        verifySafety: async () => {
          for (let i=0; i<20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }
          assert.equal(pending.size,0,"LESSON_BOARD_PENDING_INTERCEPTIONS");
          assert.equal(runtimeErrors.length,0,"LESSON_BOARD_RUNTIME_ERRORS");
          assert.equal(interceptionErrors.length,0,"LESSON_BOARD_INTERCEPTION_ERRORS");
          assert.equal(blockedApi,0,"LESSON_BOARD_BLOCKED_API");
          assert.equal(transport.websocketCount,0,"LESSON_BOARD_WEBSOCKETS");
          assert.equal(transport.viteRequestCount,0,"LESSON_BOARD_VITE_REQUESTS");
        }
      });
    }

    await Promise.all([...pending]);
    await sleep(200);

    report.browser.assertionSnapshot = {
      runtimeErrorCount: runtimeErrors.length,
      interceptionErrorCount: interceptionErrors.length,
      blockedApiCount: blockedApi,
      pendingInterceptions: pending.size
    };

    assert.equal(
      runtimeErrors.length, 0,
      "BROWSER_RUNTIME_EXCEPTION_COUNT"
    );

    assert.equal(
      interceptionErrors.length, 0,
      "BROWSER_INTERCEPTION_ERROR_COUNT"
    );

    assert.equal(
      blockedApi, 0,
      "BROWSER_BLOCKED_API_REQUEST_COUNT"
    );

    assert.equal(
      transport.websocketCount, 0,
      "UNEXPECTED_BROWSER_WEBSOCKET"
    );

    assert.equal(
      transport.viteRequestCount, 0,
      "UNEXPECTED_VITE_DEV_REQUEST"
    );

    assert.ok(
      transport.builtScriptResponses > 0,
      "BUILT_FRONTEND_SCRIPT_NOT_OBSERVED"
    );

    report.gates.staticBrowserTransport = "PASS";
assert.equal(report.browser.hudPrivacyDiagnostic?.verdict, "PASS");
assert.equal(report.browser.hudStorageAudit.enabled, true);
assert.equal(report.browser.hudStorageAudit.violationCount, 0);
report.gates.hudPrivacyDiagnostic = "PASS";

    await cdp.request(
      "Target.closeTarget",
      { targetId }
    );

    report.browser.runtimeErrors = runtimeErrors;
    report.browser.interceptionErrors = interceptionErrors;
    report.browser.blockedExternalRequests = blockedExternal;
    report.browser.blockedApiRequests = blockedApi;

    report.gates.browserAcceptance = "PASS";

    console.log("REAL_BROWSER_ACCEPTANCE=PASS");
    console.log("BROWSER_RUNTIME_ERRORS=0");
    console.log(`BLOCKED_EXTERNAL_REQUESTS=${blockedExternal}`);

  } finally {
    report.browser.transport = transport;

    report.browser.diagnostics = {
      runtimeErrorCount: runtimeErrors.length,
      interceptionErrorCount: interceptionErrors.length,
      blockedApiCount: blockedApi,
      blockedExternalCount: blockedExternal,
      pendingInterceptions: pending.size,
      runtimeErrors: runtimeErrors.map(redact),
      runtimeErrorDetails,
      interceptionErrors: interceptionErrors.map(redact),
      blockedApiDetails
    };

    cdp.off("event", onEvent);
  }
}


async function browserAcceptanceHudIsolation(origin) {
  assert.equal(hudIsolationMode, true);
  assert.equal(sessionMode, true);
  assert.equal(analysisMode, true);
  browser = await launchChrome({
    executable,
    evidenceDir
  });

  const cdp = browser.client;

  report.browser.version = browser.browserVersion;

  const { targetId } = await cdp.request(
    "Target.createTarget",
    { url: "about:blank" }
  );

  const { sessionId } = await cdp.request(
    "Target.attachToTarget",
    { targetId, flatten: true }
  );

  const request = (method, params = {}) =>
    cdp.request(
      method,
      params,
      { sessionId, timeoutMs: 30000 }
    );

  const runtimeErrors = [];
  const interceptionErrors = [];
  const pending = new Set();

  let blockedExternal = 0;
  let blockedApi = 0;
  const transport = {
    websocketCount: 0,
    viteRequestCount: 0,
    builtScriptResponses: 0,
    webSockets: [],
    vitePaths: [],
    builtScripts: [],
    blockedExternalOrigins: []
  };

  function endpoint(value) {
    try {
      const url = new URL(value);

      if (!["http:", "https:", "ws:", "wss:"]
        .includes(url.protocol)) {
        return null;
      }

      return {
        origin: url.origin,
        path: redact(url.pathname).slice(0, 250)
      };
    } catch {
      return null;
    }
  }

  const blockedApiDetails = [];
  const runtimeErrorDetails = [];

  const sessionGuard = {
    expected: null,
    armed: false,
    activeCase: null,
    records: [],
    rejections: []
  };


    const b2cStorageAudit =
      report.browser.b2cStorageAudit = {
        events: 0,
        permittedThemeEvents: 0,
        violations: 0
      };

    const allowedApi = new Set([

    "/api/demo-data",
    "/health",
    "/healthz"
  ]);

  function onEvent(event) {
    if (event.sessionId !== sessionId) return;

    if (event.method === "Network.webSocketCreated") {
      transport.websocketCount++;

      const item = endpoint(event.params?.url);

      if (item && transport.webSockets.length < 25) {
        transport.webSockets.push(item);
      }
    }

    if (event.method === "Network.requestWillBeSent") {
      const item = endpoint(event.params?.request?.url);

      if (
        item &&
        item.origin === origin &&
        /^\/(?:@vite\/|@react-refresh|@fs\/|node_modules\/\.vite\/|src\/)/.test(item.path)
      ) {
        transport.viteRequestCount++;

        if (transport.vitePaths.length < 25) {
          transport.vitePaths.push(item.path);
        }
      }
    }

    if (event.method === "Network.responseReceived") {
      const response = event.params?.response;
      const item = endpoint(response?.url);

      if (
        item &&
        item.origin === origin &&
        item.path.startsWith("/assets/") &&
        event.params?.type === "Script" &&
        response.status === 200
      ) {
        transport.builtScriptResponses++;

        if (transport.builtScripts.length < 25) {
          transport.builtScripts.push(item.path);
        }
      }
    }

    if (event.method === "Runtime.exceptionThrown") {
      runtimeErrors.push(
        event.params?.exceptionDetails?.text ??
        "Runtime exception"
      );

      const details = event.params?.exceptionDetails;

      if (runtimeErrorDetails.length < 25) {
        runtimeErrorDetails.push({
          text: redact(details?.text ?? ""),
          className: redact(
            details?.exception?.className ?? ""
          ),
          description: redact(
            details?.exception?.description ?? ""
          ).split(/\r?\n/)[0].slice(0, 500),
          lineNumber: details?.lineNumber ?? null,
          columnNumber: details?.columnNumber ?? null
        });
      }
    }

    if (
      event.method === "Network.responseReceived" ||
      event.method === "Network.loadingFinished" ||
      event.method === "Network.loadingFailed"
    ) {
      const record = sessionGuard.records.find(
        item => item.networkId === event.params?.requestId
      );

      if (record) {
        if (event.method === "Network.responseReceived") {
          record.status = event.params.response.status;
          record.mimeType = event.params.response.mimeType;
        }

        if (event.method === "Network.loadingFinished") {
          record.finished = true;
        }

        if (event.method === "Network.loadingFailed") {
          record.failed = true;
        }
      }
    }


    if (event.method.startsWith("DOMStorage.")) {
      b2cStorageAudit.events++;

      const p = event.params ?? {};

      const permitted =
        p.storageId?.isLocalStorage === true &&
        p.key === "lotuslearn-theme" &&
        (
          event.method === "DOMStorage.domStorageItemRemoved" ||
          ["light", "dark", "system"].includes(p.newValue)
        );

      if (permitted) {
        b2cStorageAudit.permittedThemeEvents++;
      } else {
        b2cStorageAudit.violations++;
      }

      return;
    }

    if (event.method !== "Fetch.requestPaused") {

      return;
    }

    const paused = event.params;

    const operation = (async () => {
      const url = new URL(paused.request.url);
      const method = paused.request.method;

      let block = url.origin !== origin;

      if (block) {
        blockedExternal++;

        if (transport.blockedExternalOrigins.length < 25) {
          transport.blockedExternalOrigins.push(url.origin);
        }
      } else if (
        analysisMode &&
        method === "POST" &&
        url.href === origin + "/api/analyze-stream" &&
        sessionGuard.armed === true &&
        sessionGuard.records.length < (rosterMode ? 1 : 2)
      ) {
        sessionGuard.armed = false;

        try {
          assert.ok(sessionGuard.expected);
          assert.ok(paused.networkId);

          let body = paused.request.postData;

          if (typeof body !== "string") {
            const observed = await request(
              "Network.getRequestPostData",
              { requestId: paused.networkId }
            );

            body = observed.postData;
          }

          assert.equal(typeof body, "string");

          assert.ok(body.length <= 1048576);

          const parsed = JSON.parse(body);

          assert.deepEqual(
            Object.keys(parsed).sort(),
            ["context", "submissions"]
          );

          // This is an exact comparison of the full payload,
          // not merely the server's demo fingerprint.

          assert.deepEqual(parsed, sessionGuard.expected);

          assert.equal(
            JSON.stringify(parsed).includes('"lessonBoardTitle"'),
            false
          );

          sessionGuard.records.push({
            name: sessionGuard.activeCase,
            method: "POST",
            path: "/api/analyze-stream",
            networkId: paused.networkId,
            exactCanonicalPayload: true,
            boardTitleKeyAbsent: true,
            submissionCount: parsed.submissions.length,
            requestSha256: createHash("sha256")
              .update(JSON.stringify(parsed))
              .digest("hex")
          });

        } catch {
          block = true;
          blockedApi++;

          sessionGuard.rejections.push({
            name: sessionGuard.activeCase,
            reason: "CANONICAL_DEMO_PAYLOAD_REJECTED"
          });
        }
      } else if (
        !["GET", "HEAD"].includes(method) ||
        (
          url.pathname.startsWith("/api/") &&
          !allowedApi.has(url.pathname)
        )
      ) {
        block = true;
        blockedApi++;

        if (blockedApiDetails.length < 25) {
          blockedApiDetails.push({
            method,
            path: redact(url.pathname).slice(0, 250)
          });
        }
      }

      if (block) {
        await request("Fetch.failRequest", {
          requestId: paused.requestId,
          errorReason: "BlockedByClient"
        });
      } else {
        await request("Fetch.continueRequest", {
          requestId: paused.requestId
        });
      }
    })().catch((error) => {
      interceptionErrors.push(
        redact(error.message)
      );
    });

    pending.add(operation);

    void operation.then(() => {
      pending.delete(operation);
    });
  }

  cdp.on("event", onEvent);

  try {
    await request("Page.enable");
    await request("Runtime.enable");
    await request("Network.enable", { maxPostDataSize: 1048576 });
    await request("DOMStorage.enable");

    await request("Fetch.enable", {
      patterns: [
        {
          urlPattern: "http://*",
          requestStage: "Request"
        },
        {
          urlPattern: "https://*",
          requestStage: "Request"
        }
      ]
    });

    await request(
      "Emulation.setDeviceMetricsOverride",
      {
        width: 1280,
        height: 720,
        deviceScaleFactor: 1,
        mobile: false
      }
    );

    const navigation = await request(
      "Page.navigate",
      { url: `${origin}/` }
    );

    assert.ok(!navigation.errorText);

    async function evaluate(expression) {
      const result = await request(
        "Runtime.evaluate",
        {
          expression,
          awaitPromise: true,
          returnByValue: true
        }
      );

      if (result.exceptionDetails) {
        throw new Error(
          "APPLICATION_BROWSER_EVALUATION_FAILED"
        );
      }

      return result.result.value;
    }

    let dashboardReady = false;
    const deadline = Date.now() + 90000;

    while (Date.now() < deadline) {
      try {
        dashboardReady = await evaluate(`
          Array.from(document.querySelectorAll("h1"))
            .some((node) =>
              node.innerText.trim() ===
                "Formative Assessment & Misconception Diagnosis" &&
              node.getClientRects().length > 0
            )
        `);

        if (dashboardReady) break;
      } catch (error) {
        if (
          !/context.*destroyed|cannot find context|target navigated/i
            .test(error.message)
        ) {
          throw error;
        }
      }

      await sleep(200);
    }

    assert.equal(dashboardReady, true);

    report.gates.dashboard = "PASS";

    console.log("ACTUAL_DASHBOARD_RENDERED=PASS");

    const result = await evaluate(`
      (async () => {
        const health = await fetch("/health", {
          signal: AbortSignal.timeout(10000)
        });

        const demo = await fetch("/api/demo-data", {
          signal: AbortSignal.timeout(10000)
        });

        const healthBody = await health.json();
        const demoBody = await demo.json();

        return {
          origin: location.origin,
          healthStatus: health.status,
          service: healthBody.service,
          environment: healthBody.environment,
          provider: healthBody.privacyProvider,
          demoStatus: demo.status,
          hasContext: Boolean(demoBody.context),
          submissions: Array.isArray(demoBody.submissions)
            ? demoBody.submissions.length
            : -1
        };
      })()
    `);

    assert.equal(result.origin, origin);
    assert.equal(result.healthStatus, 200);
    assert.equal(result.service, "LotusLearn AI");
    assert.equal(result.environment, "test");
    assert.equal(result.provider, "deterministic");
    assert.equal(result.demoStatus, 200);
    assert.equal(result.hasContext, true);
    assert.equal(result.submissions, 12);

    report.browser.api = result;

    console.log("BROWSER_REAL_HEALTH_API=PASS");
    console.log("BROWSER_REAL_DEMO_API=PASS");
    console.log("DEMO_SUBMISSIONS=12");

    const image = await request(
      "Page.captureScreenshot",
      {
        format: "png",
        fromSurface: true,
        captureBeyondViewport: false
      }
    );

    const png = Buffer.from(image.data, "base64");

    assert.ok(png.length > 1000);

    assert.equal(
      png.subarray(0, 8).toString("hex"),
      "89504e470d0a1a0a"
    );

    assert.equal(
      png.subarray(12, 16).toString("ascii"),
      "IHDR"
    );

    assert.equal(png.readUInt32BE(16), 1280);
    assert.equal(png.readUInt32BE(20), 720);

    const screenshot = join(
      evidenceDir,
      "lotuslearn-dashboard.png"
    );

    await writeFile(screenshot, png, {
      flag: "wx"
    });

    report.browser.screenshot = {
      path: screenshot,
      width: 1280,
      height: 720,
      bytes: png.length,
      sha256: createHash("sha256")
        .update(png)
        .digest("hex")
    };

    if (qaMode === "--native-input-matrix") {
      await runQa87ENativeInput({
        request,
        evaluate,
        origin,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }

          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
      assert.equal(report.gates.nativeInputMatrix, "PASS");
    }

    if (qaMode === "--movement-matrix") {
      await runQa87EMovement({
        request,
        evaluate,
        origin,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }

          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
      assert.equal(report.gates.movementMatrix, "PASS");
    }

    if (qaMode === "--aim-interaction-matrix") {
      await runQa87EAim({
        request,
        evaluate,
        origin,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }

          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
      assert.equal(report.gates.aimInteractionMatrix, "PASS");
    }

    if (qaMode === "--roster-matrix") {
      await runQa87ERoster({
          sessionGuard,
        request,
        evaluate,
        origin,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }

          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
      assert.equal(report.gates.rosterMatrix, "PASS");
      assert.equal(report.gates.loopbackIngress, "PASS");
      assert.equal(report.gates.isolatedAnalysisNetwork, "PASS");
      assert.equal(sessionGuard.records.length, 1);
      assert.equal(sessionGuard.rejections.length, 0);
      assert.equal(sessionGuard.armed, false);
    }

    if (sessionMode) {
      await run87FHudSessionPrivacy({
        request,
        evaluate,
        origin,
        sessionGuard,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }

          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
    }

    if (sessionMode) {
      await verifyB2CArtifacts({
        request,
        evaluate,
        origin,
        sessionGuard,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }

          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
    }

    if (qaMode === "--dynamic-component-matrix") {
      await runC2({
        request,
        evaluate,
        origin,
        verifySafety: async () => {
          for (let i = 0; i < 20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }

          assert.equal(pending.size, 0);
          assert.equal(runtimeErrors.length, 0);
          assert.equal(interceptionErrors.length, 0);
          assert.equal(blockedApi, 0);
          assert.equal(transport.websocketCount, 0);
          assert.equal(transport.viteRequestCount, 0);
        }
      });
    }

    if (qaMode === "--lesson-board-matrix") {
      await runLessonBoardMatrix({ request, evaluate, origin,
        verifySafety: async () => {
          for (let i=0; i<20 && pending.size; i++) {
            await Promise.all([...pending]);
            await sleep(100);
          }
          assert.equal(pending.size,0,"LESSON_BOARD_PENDING_INTERCEPTIONS");
          assert.equal(runtimeErrors.length,0,"LESSON_BOARD_RUNTIME_ERRORS");
          assert.equal(interceptionErrors.length,0,"LESSON_BOARD_INTERCEPTION_ERRORS");
          assert.equal(blockedApi,0,"LESSON_BOARD_BLOCKED_API");
          assert.equal(transport.websocketCount,0,"LESSON_BOARD_WEBSOCKETS");
          assert.equal(transport.viteRequestCount,0,"LESSON_BOARD_VITE_REQUESTS");
        }
      });
    }

    await Promise.all([...pending]);
    await sleep(200);

    report.browser.assertionSnapshot = {
      runtimeErrorCount: runtimeErrors.length,
      interceptionErrorCount: interceptionErrors.length,
      blockedApiCount: blockedApi,
      pendingInterceptions: pending.size
    };

    assert.equal(
      runtimeErrors.length, 0,
      "BROWSER_RUNTIME_EXCEPTION_COUNT"
    );

    assert.equal(
      interceptionErrors.length, 0,
      "BROWSER_INTERCEPTION_ERROR_COUNT"
    );

    assert.equal(
      blockedApi, 0,
      "BROWSER_BLOCKED_API_REQUEST_COUNT"
    );

    assert.equal(
      transport.websocketCount, 0,
      "UNEXPECTED_BROWSER_WEBSOCKET"
    );

    assert.equal(
      transport.viteRequestCount, 0,
      "UNEXPECTED_VITE_DEV_REQUEST"
    );

    assert.ok(
      transport.builtScriptResponses > 0,
      "BUILT_FRONTEND_SCRIPT_NOT_OBSERVED"
    );


    assert.equal(b2cStorageAudit.violations, 0);

    report.gates.b2cStorageAudit = "PASS";

    report.gates.staticBrowserTransport = "PASS";


    await cdp.request(
      "Target.closeTarget",
      { targetId }
    );

    report.browser.runtimeErrors = runtimeErrors;
    report.browser.interceptionErrors = interceptionErrors;
    report.browser.blockedExternalRequests = blockedExternal;
    report.browser.blockedApiRequests = blockedApi;

    report.gates.browserAcceptance = "PASS";

    console.log("REAL_BROWSER_ACCEPTANCE=PASS");
    console.log("BROWSER_RUNTIME_ERRORS=0");
    console.log(`BLOCKED_EXTERNAL_REQUESTS=${blockedExternal}`);

  } finally {
    report.browser.transport = transport;

    report.browser.diagnostics = {
      runtimeErrorCount: runtimeErrors.length,
      interceptionErrorCount: interceptionErrors.length,
      blockedApiCount: blockedApi,
      blockedExternalCount: blockedExternal,
      pendingInterceptions: pending.size,
      runtimeErrors: runtimeErrors.map(redact),
      runtimeErrorDetails,
      interceptionErrors: interceptionErrors.map(redact),
      blockedApiDetails
    };

    cdp.off("event", onEvent);
  }
}


async function dispatch87FAcceptance(origin, interventionRun) {
  if (interventionMode) {
    assert.equal(hudIsolationMode, false);

    return await interventionRun();
  }

  if (hudIsolationMode) {
    return await browserAcceptanceHudIsolation(origin);
  }

  return await browserAcceptance(origin);
}

const ingressNetworkName = names.network + "-ingress";
const relayContainerName = names.app + "-relay";
const relayProgramText = "(function fixedTcpRelay() {\n  const net = require(\"node:net\");\n  const os = require(\"node:os\");\n  const assert = require(\"node:assert/strict\");\n\n  const backend = process.argv[1];\n  const cidr = process.argv[2];\n\n  assert.equal(net.isIP(backend), 4);\n\n  const [network, prefixText] = cidr.split(\"/\");\n  const prefix = Number(prefixText);\n\n  assert.equal(net.isIP(network), 4);\n  assert.ok(Number.isInteger(prefix));\n  assert.ok(prefix > 0 && prefix < 32);\n\n  const subnet = new net.BlockList();\n\n  subnet.addSubnet(network, prefix, \"ipv4\");\n\n  assert.equal(\n    subnet.check(backend, \"ipv4\"),\n    false,\n    \"BACKEND_MUST_NOT_BE_ON_INGRESS_NETWORK\"\n  );\n\n  const addresses = Object.values(\n    os.networkInterfaces()\n  ).flat().filter(Boolean).filter(item =>\n    !item.internal &&\n    (item.family === \"IPv4\" || item.family === 4) &&\n    subnet.check(item.address, \"ipv4\")\n  );\n\n  assert.equal(addresses.length, 1);\n\n  const bindAddress = addresses[0].address;\n\n  const server = net.createServer(client => {\n    const upstream = net.connect({\n      host: backend,\n      port: 3000\n    });\n\n    const destroyBoth = () => {\n      client.destroy();\n      upstream.destroy();\n    };\n\n    client.setNoDelay(true);\n    upstream.setNoDelay(true);\n\n    client.setTimeout(240000, destroyBoth);\n    upstream.setTimeout(240000, destroyBoth);\n\n    client.on(\"error\", destroyBoth);\n    upstream.on(\"error\", destroyBoth);\n\n    client.on(\"close\", () => {\n      upstream.destroy();\n    });\n\n    upstream.on(\"close\", hadError => {\n      if (hadError) client.destroy();\n      else if (!client.writableEnded) client.end();\n    });\n\n    client.pipe(upstream);\n    upstream.pipe(client);\n  });\n\n  server.maxConnections = 64;\n\n  server.on(\"error\", () => {\n    process.exitCode = 1;\n  });\n\n  server.listen(3000, bindAddress, () => {\n    console.log(\"QA_RELAY_READY=\" + bindAddress);\n  });\n})()";

async function startOwnedIngress(dbInfo) {
  assert.equal(
    Object.keys(dbInfo.HostConfig.PortBindings ?? {}).length,
    0,
    "DATABASE_NAMESPACE_HAS_REQUESTED_HOST_PORTS"
  );

  const backendPublished = Object.entries(
    dbInfo.NetworkSettings.Ports ?? {}
  ).filter(([, bindings]) => bindings?.length);

  assert.equal(
    backendPublished.length, 0,
    "DATABASE_NAMESPACE_HAS_PUBLISHED_PORTS"
  );

  assert.deepEqual(
    Object.keys(dbInfo.NetworkSettings.Networks),
    [names.network]
  );

  const backendNetwork = await inspect(
    "network", names.network
  );

  assert.equal(
    backendNetwork.Labels[labelKey], session
  );

  assert.equal(backendNetwork.Internal, true);
  assert.equal(backendNetwork.EnableIPv6, false);

  assert.equal(
    backendNetwork.Options[
      "com.docker.network.bridge.gateway_mode_ipv4"
    ],
    "isolated"
  );

  const backendIp =
    dbInfo.NetworkSettings.Networks[
      names.network
    ].IPAddress;

  assert.match(
    backendIp,
    /^\d{1,3}(?:\.\d{1,3}){3}$/
  );

  // Only this disposable ingress network has a gateway.
  // The application/database remain on the internal network.

  const ingressId = await docker([
    "network", "create",
    "--driver", "bridge",
    "--ipv6=false",
    "--label", label,
    ingressNetworkName
  ]);

  const ingress = await inspect(
    "network", ingressId
  );

  assert.equal(ingress.Id, ingressId);
  assert.equal(ingress.Name, ingressNetworkName);
  assert.equal(ingress.Labels[labelKey], session);
  assert.equal(ingress.Internal, false);
  assert.equal(ingress.EnableIPv6, false);

  const ipv4 = ingress.IPAM.Config.filter(
    entry =>
      typeof entry.Subnet === "string" &&
      !entry.Subnet.includes(":")
  );

  assert.equal(ipv4.length, 1);

  const relayId = await docker([
    "create", "--pull=never",
    "--name", relayContainerName,
    "--label", label,

    "--network",
    `name=${ingressNetworkName},gw-priority=1`,

    "--network",
    `name=${names.network},gw-priority=0`,

    "--publish", "127.0.0.1::3000",

    "--read-only",
    "--user", "65534:65534",
    "--cap-drop", "ALL",
    "--security-opt", "no-new-privileges",
    "--sysctl", "net.ipv4.ip_forward=0",

    "--entrypoint", "node",
    runtimeId,

    "--input-type=commonjs",
    "-e", relayProgramText,
    backendIp,
    ipv4[0].Subnet
  ]);

  await ownedContainer(
    relayId, relayContainerName
  );

  await docker(["start", relayId]);

  const relay = await ownedContainer(
    relayId, relayContainerName
  );

  assert.equal(relay.State.Running, true);

  assert.deepEqual(
    Object.keys(relay.NetworkSettings.Networks).sort(),
    [ingressNetworkName, names.network].sort()
  );

  assert.equal(relay.HostConfig.Privileged, false);
  assert.equal(relay.HostConfig.ReadonlyRootfs, true);

  assert.ok(
    relay.HostConfig.CapDrop.includes("ALL")
  );

  assert.ok(
    relay.HostConfig.SecurityOpt.some(
      option => /^no-new-privileges(?::true|=true)?$/
        .test(option)
    )
  );

  assert.equal(
    relay.Config.User, "65534:65534"
  );

  assert.equal(
    relay.Mounts.length, 0
  );

  const forwarding = await docker([
    "exec", relayId,
    "cat", "/proc/sys/net/ipv4/ip_forward"
  ]);

  assert.equal(forwarding.trim(), "0");

  const published = Object.entries(
    relay.NetworkSettings.Ports ?? {}
  ).filter(([, bindings]) => bindings?.length);

  assert.equal(
    published.length, 1,
    "RELAY_PUBLISHED_PORT_COUNT"
  );

  assert.equal(published[0][0], "3000/tcp");
  assert.equal(published[0][1].length, 1);

  const binding = published[0][1][0];

  assert.equal(
    binding.HostIp, "127.0.0.1"
  );

  const port = Number(binding.HostPort);

  assert.ok(
    Number.isInteger(port) &&
    port > 0 &&
    port <= 65535
  );

  const ingressIp =
    relay.NetworkSettings.Networks[
      ingressNetworkName
    ].IPAddress;

  const readyMarker =
    "QA_RELAY_READY=" + ingressIp;

  let ready = false;

  for (let i = 0; i < 40; i++) {
    const current = await ownedContainer(
      relayId, relayContainerName
    );

    assert.equal(
      current.State.Running, true,
      "INGRESS_RELAY_EXITED"
    );

    const output = await docker([
      "logs", relayId
    ]);

    if (
      output.split(/\r?\n/).includes(readyMarker)
    ) {
      ready = true;
      break;
    }

    await sleep(250);
  }

  assert.equal(
    ready, true,
    "INGRESS_RELAY_STARTUP_TIMEOUT"
  );

  const backendAgain = await ownedContainer(
    dbInfo.Id, names.database
  );

  assert.deepEqual(
    Object.keys(
      backendAgain.NetworkSettings.Networks
    ),
    [names.network]
  );

  assert.equal(
    Object.entries(
      backendAgain.NetworkSettings.Ports ?? {}
    ).filter(([, value]) => value?.length).length,
    0
  );

  report.analysisIngress = {
    mode: "FIXED_DESTINATION_TCP_RELAY",
    relayId,
    ingressNetworkId: ingressId,
    backendNetworkInternal: true,
    backendGatewayMode: "isolated",
    backendPublishedPorts: 0,
    relayPublishedPorts: 1,
    hostBinding: "127.0.0.1",
    hostPort: port,
    targetPort: 3000,
    targetFixed: true,
    ipForwarding: false,
    privileged: false,
    readOnlyRootfs: true,
    mountedVolumes: 0,
    ready: true
  };

  report.gates.loopbackIngress = "PASS";

  console.log("BACKEND_PUBLISHED_PORTS=0");
  console.log("RELAY_PUBLISHED_PORTS=1");
  console.log("RELAY_IP_FORWARDING=0");
  console.log("LOOPBACK_INGRESS_RELAY=PASS");

  return port;
}

async function cleanupDocker() {
  const errors = [];

  const attempt = async (action) => {
    try {
      await action();
    } catch (error) {
      errors.push(error);
    }
  };

  const containerNames = [
    ...(analysisMode ? [relayContainerName] : []),
    names.app,
    names.setup,
    names.build,
    names.database
  ];

  for (const name of containerNames) {
    await attempt(async () => {
      const existing = await docker([
        "ps", "-a", "--no-trunc",
        "--filter", `label=${label}`,
        "--filter", `name=^/${name}$`,
        "--format", "{{.ID}}"
      ]);

      if (!existing) return;

      assert.match(existing, /^[a-f0-9]{64}$/);

      await ownedContainer(existing, name);

      await docker([
        "rm", "--force", "--volumes", existing
      ]);
    });
  }

  await attempt(async () => {
    const volumes = (
      await docker([
        "volume", "ls", "--format", "{{.Name}}"
      ])
    ).split(/\r?\n/);

    if (!volumes.includes(names.workspace)) {
      return;
    }

    const info = await inspect(
      "volume", names.workspace
    );

    assert.equal(info.Name, names.workspace);
    assert.equal(info.Labels[labelKey], session);

    await docker([
      "volume", "rm", names.workspace
    ]);
  });

  for (const networkName of [
    ...(analysisMode ? [ingressNetworkName] : []),
    names.network
  ]) {
    await attempt(async () => {
      const networks = (
        await docker([
          "network", "ls", "--format", "{{.Name}}"
        ])
      ).split(/\r?\n/);

      if (!networks.includes(networkName)) {
        return;
      }

      const info = await inspect(
        "network", networkName
      );

      assert.equal(info.Name, networkName);
      assert.equal(info.Labels[labelKey], session);

      await docker([
        "network", "rm", info.Id
      ]);
    });
  }

  await attempt(async () => {
    assert.equal(
      await docker([
        "ps", "-aq",
        "--filter", `label=${label}`
      ]),
      ""
    );

    assert.equal(
      await docker([
        "volume", "ls", "-q",
        "--filter", `label=${label}`
      ]),
      ""
    );

    assert.equal(
      await docker([
        "network", "ls", "-q",
        "--filter", `label=${label}`
      ]),
      ""
    );
  });

  if (errors.length) {
    for (const error of errors) recordError(error);

    report.cleanup.docker = "FAIL";
  } else {
    report.cleanup.docker = "PASS";
    console.log("OWNED_DOCKER_CLEANUP=PASS");
  }
}

try {
  console.log("=== CERTIFIED APPLICATION SNAPSHOT ===");

  assert.equal(
    await git(["rev-parse", "HEAD"]),
    expectedHead
  );

  assert.equal(
    await git(["branch", "--show-current"]),
    expectedBranch
  );

  const manifestBytes = await readFile(manifestPath);

  manifest = JSON.parse(manifestBytes.toString("utf8"));

  await verifySourceManifest(manifest);

  report.source.manifestSha256 = createHash("sha256")
    .update(manifestBytes)
    .digest("hex");

  report.source.entries = manifest.entries;

  report.gates.sourceManifest = "PASS";

  const recipe = await readFile(
    join(root, "scripts/qa/Dockerfile")
  );

  const expectedRecipeHash = createHash("sha256")
    .update(recipe)
    .digest("hex");

  const image = await inspect("image", runtimeId);

  assert.equal(
    image.Config.Labels[
      "org.lotuslearn.qa.dockerfile-sha256"
    ],
    expectedRecipeHash
  );

  stage = await mkdtemp(
    join(tmpdir(), "llqa-real-snapshot-")
  );

  await git([
    "bundle", "create",
    join(stage, "repo.bundle"),
    `refs/heads/${expectedBranch}`
  ], 180000);

  await exportBrowserSnapshot(manifest);

  await docker([
    "volume", "create",
    "--label", label,
    names.workspace
  ]);

  await docker([
    "network", "create",
    "--driver", "bridge",
    ...(analysisMode ? [
      "--internal",
      "--ipv6=false",
      "--opt",
      "com.docker.network.bridge.gateway_mode_ipv4=isolated"
    ] : []),
    "--label", label,
    names.network
  ]);

  const setup = await runStage("setup", "bridge");

  assert.match(
    setup,
    /^ACTUAL_APP_DEPENDENCIES=PASS$/m
  );

  report.gates.dependencies = "PASS";

  const build = await runStage("build", "none");

  assert.match(
    build,
    /^ACTUAL_APP_PRODUCTION_BUILD=PASS$/m
  );

  report.gates.productionBuild = "PASS";

  console.log("=== ISOLATED POSTGRESQL ===");

  const dbId = await docker([
    "create", "--pull=never",
    "--name", names.database,
    "--label", label,
    "--network", names.network,
    ...(analysisMode ? [] : ["--publish", "127.0.0.1::3000"]),
    "-e", "POSTGRES_USER=postgres",
    "-e", "POSTGRES_DB=lotuslearn_test",
    "-e", `POSTGRES_PASSWORD=${password}`,
    postgresId,
    "postgres",
    "-c", "listen_addresses=127.0.0.1"
  ]);

  await ownedContainer(dbId, names.database);

  await docker(["start", dbId]);

  const dbInfo = await ownedContainer(
    dbId, names.database
  );

  let port;

  if (analysisMode) {
    port = await startOwnedIngress(dbInfo);
  } else {
    const published = Object.entries(
      dbInfo.NetworkSettings.Ports ?? {}
    ).filter(([, bindings]) => bindings?.length);

    assert.equal(published.length, 1);
    assert.equal(published[0][0], "3000/tcp");
    assert.equal(published[0][1].length, 1);

    const binding = published[0][1][0];

    assert.equal(binding.HostIp, "127.0.0.1");

    port = Number(binding.HostPort);

    assert.ok(
      Number.isInteger(port) &&
      port > 0 &&
      port <= 65535
    );
  }

  const origin = `http://127.0.0.1:${port}`;

  report.database = {
    name: "lotuslearn_test",
    containerId: dbId,
    publishedDatabasePorts: 0
  };

  console.log("DATABASE_HOST_PORTS=0");
  console.log(`APPLICATION_HOST_PORT=${port}`);

  console.log("=== ACTUAL APPLICATION STARTUP ===");

  appId = await docker([
    "create", "--pull=never",
    "--name", names.app,
    "--label", label,
    "--network", `container:${dbId}`,
    "--mount",
    `type=bind,source=${stage},target=/input,readonly`,
    "--mount",
    `type=volume,source=${names.workspace},target=/qa`,
    "-e", `QA_HEAD=${expectedHead}`,
    "-e", `QA_BRANCH=${expectedBranch}`,
    "-e", `QA_PASSWORD=${password}`,
    "-e", "NODE_ENV=test",
    "-e", "SDP_PROVIDER=deterministic",
    "-e", "PORT=3000",
    "-e", "DISABLE_HMR=true",
    "-e", `APP_URL=${origin}`,
    "--entrypoint", "/bin/bash",
    runtimeId,
    "/input/runtime.sh",
    "serve"
  ]);

  const appInfo = await ownedContainer(
    appId, names.app
  );

  assert.equal(
    appInfo.HostConfig.NetworkMode,
    `container:${dbId}`
  );

  await docker(["start", appId]);

  const health = await waitForHealth(origin);

  const startup = await serverLogs();

  for (const marker of [
    "FRESH_POSTGRES_18=PASS",
    "MIGRATION_IDEMPOTENCY=PASS",
    "CANONICAL_MIGRATIONS=PASS",
    "TEACHER_INTERVENTIONS_INITIAL_STATE=EMPTY",
    "CLOUD_CREDENTIALS=ABSENT"
  ]) {
    assert.ok(
      startup.includes(marker),
      `MISSING_STARTUP_EVIDENCE: ${marker}`
    );

    console.log(marker);
  }

  report.application = {
    origin,
    port,
    health,
    environment: "test"
  };

  report.gates.migrations = "PASS";
  report.gates.health = "PASS";

  console.log("ACTUAL_APPLICATION_HEALTH=PASS");

  const distIdentity = await docker([
    "exec", appId,
    "sha256sum", "/qa/repo/dist/client/index.html"
  ]);

  const diskSha = distIdentity.split(/\s+/)[0];

  assert.match(diskSha, /^[a-f0-9]{64}$/);

  const documentResponse = await fetch(
    origin + "/",
    {
      signal: AbortSignal.timeout(10000),
      redirect: "error"
    }
  );

  assert.equal(documentResponse.status, 200);

  const documentBytes = Buffer.from(
    await documentResponse.arrayBuffer()
  );

  const httpSha = createHash("sha256")
    .update(documentBytes)
    .digest("hex");

  const html = documentBytes.toString("utf8");

  report.staticServing = {
    diskSha256: diskSha,
    httpSha256: httpSha,
    matched: diskSha === httpSha,
    viteClientInHtml: html.includes("/@vite/client")
  };

  assert.equal(
    httpSha, diskSha,
    "HTTP_DOCUMENT_IS_NOT_BUILT_DIST"
  );

  assert.equal(
    report.staticServing.viteClientInHtml, false,
    "VITE_CLIENT_PRESENT_IN_STATIC_HTML"
  );

  report.gates.staticDocument = "PASS";

  console.log("STATIC_DOCUMENT_SHA256_MATCH=PASS");

  const clientIdentity = await docker([
    "exec", appId,
    "sha256sum", "/qa/repo/dist/qa-client/index.html"
  ]);

  assert.equal(
    clientIdentity.split(/\s+/)[0], diskSha,
    "QA_CLIENT_DOCUMENT_HASH_MISMATCH"
  );

  const deniedPaths = [
    "/server.js",
    "/%73erver.js",
    "/server.js.map",
    "/qa-client/server.js",
    "/@vite/client"
  ];

  report.staticServing.negativeTests = [];

  for (const pathname of deniedPaths) {
    const response = await fetch(
      origin + pathname,
      {
        signal: AbortSignal.timeout(10000),
        redirect: "manual"
      }
    );

    report.staticServing.negativeTests.push({
      path: pathname,
      status: response.status
    });

    await response.arrayBuffer();

    assert.equal(
      response.status, 404,
      "UNEXPECTED_STATIC_RESOURCE_ACCESS:" + pathname
    );
  }

  if (html.includes("/favicon.svg")) {
    const faviconIdentity = await docker([
      "exec", appId,
      "sha256sum", "/qa/repo/dist/qa-client/favicon.svg"
    ]);

    const favicon = await fetch(
      origin + "/favicon.svg",
      {
        signal: AbortSignal.timeout(10000),
        redirect: "error"
      }
    );

    assert.equal(favicon.status, 200);

    const faviconSha = createHash("sha256")
      .update(Buffer.from(await favicon.arrayBuffer()))
      .digest("hex");

    assert.equal(
      faviconSha,
      faviconIdentity.split(/\s+/)[0]
    );

    report.staticServing.faviconSha256 = faviconSha;
  }

  report.gates.staticResourceProtection = "PASS";

  console.log("STATIC_RESOURCE_NEGATIVE_TESTS=5/5_PASS");

  if (analysisMode) {
    const internalNetwork = await inspect(
      "network", names.network
    );

    assert.equal(internalNetwork.Internal, true);
    assert.equal(internalNetwork.EnableIPv6, false);

    const networkMembership = await ownedContainer(
      dbId, names.database
    );

    assert.deepEqual(
      Object.keys(networkMembership.NetworkSettings.Networks),
      [names.network]
    );

    const routeTable = await docker([
      "exec", appId, "cat", "/proc/net/route"
    ]);

    assert.ok(
      !routeTable.split(/\r?\n/).slice(1).some(
        line => line.trim().split(/\s+/)[1] === "00000000"
      ),
      "UNEXPECTED_DEFAULT_IPV4_ROUTE"
    );

    assert.equal(
      report.gates.loopbackIngress, "PASS"
    );

    const relayBeforeBrowser = await ownedContainer(
      report.analysisIngress.relayId,
      relayContainerName
    );

    assert.equal(
      relayBeforeBrowser.State.Running, true
    );

    assert.deepEqual(
      Object.keys(
        relayBeforeBrowser.NetworkSettings.Networks
      ).sort(),
      [ingressNetworkName, names.network].sort()
    );

    assert.equal(
      internalNetwork.Options[
        "com.docker.network.bridge.gateway_mode_ipv4"
      ],
      "isolated"
    );

    report.analysisNetwork = {
      internal: true,
      ipv6Enabled: false,
      defaultIpv4Route: false,
      ownedNetwork: true
    };

    report.gates.isolatedAnalysisNetwork = "PASS";

    console.log("ANALYSIS_INTERNAL_NETWORK=PASS");
  }

  if (qaMode === "--dynamic-component-matrix" || hudIsolationMode) {
    await buildC2Fixture();
  }

  await dispatch87FAcceptance(origin, async () => {
    assert.equal(interventionMode, true);

  c1ReadRows = async stage => {
    assert.equal(report.gates.isolatedAnalysisNetwork, "PASS");
    assert.equal(report.gates.loopbackIngress, "PASS");

    const db = await ownedContainer(dbId, names.database);

    assert.equal(db.Id, dbId);
    assert.equal(db.Image, postgresId);
    assert.equal(db.Config.Labels[labelKey], session);
    assert.equal(db.State.Running, true);

    assert.deepEqual(
      Object.keys(db.NetworkSettings.Networks ?? {}),
      [names.network]
    );

    assert.ok(
      Object.values(db.NetworkSettings.Ports ?? {})
        .every(value => !value?.length)
    );

    const network = await inspect("network", names.network);

    assert.equal(network.Internal, true);
    assert.equal(network.EnableIPv6, false);

    const sql = `
      BEGIN READ ONLY;
      SELECT json_build_object(
        'database', current_database(),
        'version', current_setting('server_version_num')::int,
        'readOnly', current_setting('transaction_read_only'),
        'rows', (
          SELECT COALESCE(json_agg(t), '[]'::json)
          FROM (
            SELECT
              intervention_key::text AS "interventionKey",
              student_key AS "studentKey",
              action_type AS "actionType",
              analysis_key AS "analysisKey",
              created_at AS "createdAt",
              provenance,
              persisted_at AS "persistedAt"
            FROM public.teacher_interventions
            ORDER BY intervention_key
          ) t
        )
      );
      COMMIT;
    `;

    const raw = await docker([
      "exec", dbId,
      "psql", "-X", "-qAt",
      "-v", "ON_ERROR_STOP=1",
      "-U", "postgres",
      "-d", "lotuslearn_test",
      "-c", sql
    ]);

    const data = JSON.parse(raw.trim());

    assert.equal(data.database, "lotuslearn_test");
    assert.equal(Math.floor(data.version / 10000), 18);
    assert.equal(data.readOnly, "on");

    c1Proof.databaseReads.push({
      stage,
      ownedContainerVerified: true,
      isolatedNetworkVerified: true,
      database: data.database,
      postgresMajor: 18,
      readOnly: true,
      rowCount: data.rows.length
    });

    return data.rows;
  };

  assert.equal(
    (await c1ReadRows("initial-before-browser")).length,
    0
  );

  await browserAcceptanceIntervention(origin);

  assert.equal(c1Proof.verdict, "PASS");
  assert.equal(c1Guard.attempts, 2);
  assert.equal(c1Guard.records.length, 2);
  assert.equal(c1Guard.records[0].failed, true);
  assert.equal(c1Guard.records[0].injectionCompleted, true);
  assert.equal(c1Guard.records[1].status, 201);
  assert.equal(c1Guard.rejections.length, 0);
  assert.equal(c1Guard.armed, false);

  const c1FinalRows = await c1ReadRows("final-before-cleanup");

  assert.equal(c1FinalRows.length, 1);
  c1MatchRecord(c1FinalRows[0], c1Guard.record.wire);

  c1Proof.finalRowCount = c1FinalRows.length;
  c1Proof.finalAnalysisKey = c1FinalRows[0].analysisKey;
  assert.equal(c1Proof.finalAnalysisKey, c1Proof.activeAnalysisId);
  c1Proof.totalPostAttempts = c1Guard.attempts;
  c1Proof.rejectedPostAttempts = c1Guard.rejections.length;

  report.gates.teacherInterventionD1 = "PASS";

async function d2BackendCases(originalRows) {
  assert.equal(interventionMode, true);
  const http = await import("node:http");

  const proof = report.teacherInterventionD2 = {
    scope: "REAL_BACKEND_DIAGNOSTIC_HTTP_PROBES",
    verdict: "FAIL",
    stage: "PREFLIGHT",
    requests: [],
    directPostBudget: 2,
    actualDirectPosts: 0,
    rowComparisons: []
  };

  try {
    assert.equal(c1Proof.verdict, "PASS");
    assert.equal(c1Proof.finalRowCount, 1);
    assert.equal(c1Guard.attempts, 2);
    assert.equal(c1Guard.armed, false);
    assert.equal(c1Guard.rejections.length, 0);

    assert.equal(
      report.gates.teacherInterventionD1, "PASS"
    );

    assert.equal(
      report.gates.isolatedAnalysisNetwork, "PASS"
    );

    assert.equal(report.gates.loopbackIngress, "PASS");

    assert.equal(originalRows.length, 1);

    const wire = c1Guard.record.wire;

    c1MatchRecord(originalRows[0], wire);

    assert.ok(originalRows[0].persistedAt);

    assert.equal(
      wire.provenance.analysisKey,
      c1Proof.activeAnalysisId
    );

    const body = JSON.stringify(wire);

    const bodyHash = value =>
      createHash("sha256")
        .update(value, "utf8").digest("hex");

    assert.equal(
      bodyHash(body),
      c1Guard.record.bodySha256,
      "D2_ORIGINAL_WIRE_BYTES_MISMATCH"
    );

    assert.equal(
      bodyHash(body),
      c1Guard.records[0].bodySha256
    );

    const target = new URL(origin);

    assert.equal(target.protocol, "http:");
    assert.equal(target.hostname, "127.0.0.1");
    assert.equal(target.pathname, "/");
    assert.equal(target.search, "");
    assert.equal(target.hash, "");
    assert.equal(target.username, "");
    assert.equal(target.password, "");

    const ingress = report.analysisIngress;

    assert.equal(ingress.hostBinding, "127.0.0.1");
    assert.equal(ingress.targetFixed, true);
    assert.equal(ingress.ready, true);
    assert.equal(ingress.hostPort, Number(target.port));

    /*
     * Revalidate actual owned ingress and application
     * before each diagnostic request.
     */
    async function verifyOwnedEndpoint() {
      const relay = await ownedContainer(
        ingress.relayId, relayContainerName
      );

      assert.equal(relay.Id, ingress.relayId);
      assert.equal(relay.State.Running, true);
      assert.equal(relay.Config.Labels[labelKey], session);

      const ports = relay.NetworkSettings.Ports["3000/tcp"];

      assert.equal(ports.length, 1);
      assert.equal(ports[0].HostIp, "127.0.0.1");
      assert.equal(ports[0].HostPort, target.port);

      const app = await ownedContainer(appId, names.app);

      assert.equal(app.Id, appId);
      assert.equal(app.State.Running, true);
      assert.equal(app.Image, runtimeId);
      assert.equal(app.Config.Labels[labelKey], session);

      const network = await inspect(
        "network", names.network
      );

      assert.equal(network.Internal, true);
      assert.equal(network.EnableIPv6, false);
    }

    /*
     * Exactly two authorized diagnostic POSTs.
     * No redirects, no automatic retries, no mocks.
     */
    async function post(label, payload, expectedPayload) {
      await verifyOwnedEndpoint();

      assert.deepEqual(JSON.parse(payload), expectedPayload);

      assert.deepEqual(
        Object.keys(expectedPayload).sort(),
        Object.keys(wire).sort()
      );

      assert.equal(
        expectedPayload.interventionKey,
        wire.interventionKey
      );

      assert.equal(
        expectedPayload.provenance.analysisKey,
        c1Proof.activeAnalysisId
      );

      assert.ok(proof.actualDirectPosts < 2);

      assert.ok(
        label === "EXACT_REPLAY" ||
        label === "CONFLICTING_STUDENT"
      );

      const entry = {
        label,
        method: "POST",
        path: "/api/teacher-interventions",
        bodySha256: bodyHash(payload),
        ownedEndpointVerified: true
      };

      proof.requests.push(entry);
      proof.actualDirectPosts++;

      const response = await new Promise((resolve, reject) => {
        const req = http.request({
          hostname: "127.0.0.1",
          port: Number(target.port),
          path: "/api/teacher-interventions",
          method: "POST",
          agent: false,
          headers: {
            "Content-Type": "application/json",
            "Content-Length": Buffer.byteLength(payload)
          }
        }, res => {
          const chunks = [];
          let bytes = 0;

          entry.httpStatus = res.statusCode;

          res.on("data", chunk => {
            bytes += chunk.length;

            if (bytes > 65536) {
              req.destroy(new Error("D2_RESPONSE_TOO_LARGE"));
              return;
            }

            chunks.push(chunk);
          });

          res.on("error", reject);

          res.on("end", () => {
            try {
              assert.equal(res.complete, true);

              assert.match(
                String(res.headers["content-type"]),
                /^application\/json(?:\s*;|$)/i
              );

              resolve({
                status: res.statusCode,
                body: JSON.parse(
                  Buffer.concat(chunks).toString("utf8")
                )
              });
            } catch (error) {
              reject(error);
            }
          });
        });

        const timer = setTimeout(() => {
          req.destroy(new Error("D2_HTTP_TIMEOUT"));
        }, 90000);

        req.on("error", reject);
        req.on("close", () => clearTimeout(timer));

        req.end(payload);
      });

      entry.completed = true;

      return response;
    }

    async function unchanged(stage) {
      const rows = await c1ReadRows(stage);

      assert.deepEqual(
        rows,
        originalRows,
        "D2_DATABASE_ROW_CHANGED:" + stage
      );

      proof.rowComparisons.push({
        stage,
        rowCount: rows.length,
        exactRowUnchanged: true,
        persistedAtUnchanged: true
      });
    }

    /*
     * Case 1: exact same wire after transaction commit.
     */
    proof.stage = "EXACT_REPLAY";

    const replay = await post(
      "EXACT_REPLAY", body, wire
    );

    assert.equal(replay.status, 200);
    assert.equal(replay.body.ok, true);
    assert.equal(replay.body.created, false);

    c1MatchRecord(replay.body.intervention, wire);

    proof.exactReplay = {
      verdict: "PASS",
      httpStatus: 200,
      created: false,
      exactOriginalWire: true,
      semanticAckMatched: true
    };

    await unchanged("d2-after-exact-replay");

    /*
     * Case 2: valid schema, existing UUID,
     * different student identity.
     *
     * Student 05 was selected and verified by D1.
     */
    proof.stage = "CONFLICTING_REPLAY";

    assert.ok(c1Proof.selections.some(
      item => item.label === "Student 05"
    ));

    assert.equal(wire.studentKey, "student-04");

    const conflicting = {
      ...wire,
      studentKey: "student-05"
    };

    assert.notDeepEqual(conflicting, wire);

    assert.deepEqual(
      { ...conflicting, studentKey: wire.studentKey },
      wire
    );

    const conflict = await post(
      "CONFLICTING_STUDENT",
      JSON.stringify(conflicting),
      conflicting
    );

    assert.equal(conflict.status, 409);
    assert.equal(conflict.body.ok, false);

    assert.equal(
      conflict.body.error?.code,
      "INTERVENTION_CONFLICT"
    );

    assert.equal(
      Object.hasOwn(conflict.body, "intervention"),
      false
    );

    proof.conflict = {
      verdict: "PASS",
      httpStatus: 409,
      errorCode: conflict.body.error.code,
      sameInterventionKey: true,
      changedField: "studentKey",
      originalStudentPreserved: true
    };

    await unchanged("d2-after-conflict");

    assert.equal(proof.actualDirectPosts, 2);
    assert.equal(proof.requests.length, 2);
    assert.equal(proof.rowComparisons.length, 2);

    assert.equal(c1Guard.attempts, 2);
    assert.equal(c1Guard.armed, false);
    assert.equal(c1Guard.rejections.length, 0);

    proof.stage = "COMPLETE";
    proof.verdict = "PASS";

    report.gates.teacherInterventionD2 = "PASS";

    console.log("REAL_BACKEND_EXACT_REPLAY_HTTP_200=PASS");
    console.log("REAL_BACKEND_CONFLICT_HTTP_409=PASS");
    console.log("DATABASE_ROW_IMMUTABILITY=PASS");

  } catch (error) {
    proof.failure = {
      stage: proof.stage,
      name: error.name,
      code: error.code ?? null,
      frames: String(error.stack ?? "")
        .split(/\r?\n/)
        .filter(line => /^\s*at\s/.test(line))
        .slice(0, 8)
    };

    throw error;
  }
}

await d2BackendCases(c1FinalRows);




  });

  const snapshotStatus = await docker([
    "exec", appId,
    "bash", "/input/runtime.sh", "verify"
  ]);

  assert.match(
    snapshotStatus,
    /^BROWSER_SNAPSHOT_INTEGRITY=PASS$/m
  );

  await verifySourceManifest(manifest);

  report.gates.snapshotIntegrity = "PASS";

  completed = true;

} catch (error) {
  recordError(error);
  console.error(redact(error.message));

} finally {

  if (browser) {
    try {
      const result = await browser.close();

      report.cleanup.browser = result;

      assert.equal(result.graceful, true);
      assert.equal(result.forced, false);
      assert.equal(result.rootExited, true);
      assert.equal(result.profileRemoved, true);

      console.log("BROWSER_CLEANUP=PASS");

    } catch (error) {
      recordError(error);
    }
  }

  if (appId) {
    try {
      await writeFile(
        join(evidenceDir, "application.log"),
        await serverLogs(),
        { flag: "wx" }
      );
    } catch (error) {
      recordError(error);
    }
  }

  await cleanupDocker();

  if (stage) {
    try {
      await rm(stage, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 200
      });

      assert.equal(existsSync(stage), false);

      report.cleanup.snapshot = "PASS";

    } catch (error) {
      report.cleanup.snapshot = "FAIL";
      recordError(error);
    }
  }

  if (manifest) {
    try {
      await verifySourceManifest(manifest);

      report.gates.hostSourceIntegrity = "PASS";

    } catch (error) {
      report.gates.hostSourceIntegrity = "FAIL";

      recordError(error);
    }
  }

  if (
    requiredModeGates.every(gate => report.gates[gate] === "PASS") &&
    report.gates.hostSourceIntegrity === "PASS" &&
    completed &&
    report.failures.length === 0 &&
    report.cleanup.docker === "PASS" &&
    report.cleanup.snapshot === "PASS" &&
    report.cleanup.browser?.profileRemoved === true
  ) {
    report.verdict = "PASS";
  }

  report.finishedAtUtc = new Date().toISOString();

  const reportPath = join(
    evidenceDir, "application-report.json"
  );

  await writeFile(
    reportPath,
    JSON.stringify(report, null, 2) + "\n",
    { flag: "wx" }
  );

  console.log(`APPLICATION_REPORT=${reportPath}`);
  console.log(`ACTUAL_APPLICATION_VERDICT=${report.verdict}`);
}

if (report.verdict !== "PASS") {
  process.exitCode = 1;
}

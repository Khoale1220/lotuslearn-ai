import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";

// Every test uses a private temp root and a separate Node process.
// The executable is never personal Chrome. The startup-exit control
// deliberately launches Node with the existing Chrome-only flags.
const probe = `
import { launchChrome } from ${JSON.stringify(new URL("./chrome-lifecycle.js", import.meta.url).href)};
let browser;
try {
  browser = await launchChrome({
    executable: process.env.LLQA_TEST_EXECUTABLE,
    evidenceDir: process.env.LLQA_TEST_EVIDENCE,
    startupTimeoutMs: 5000
  });
  await browser.close();
  console.log(JSON.stringify({ resolved: true }));
} catch (error) {
  console.log(JSON.stringify({
    resolved: false,
    name: error.name,
    code: error.code ?? null,
    message: error.message,
    aggregate: error instanceof AggregateError
  }));
}
`;

function exercise(kind) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "llqa-chrome-test-"));
  const temp = path.join(root, "profiles");
  const evidence = path.join(root, "evidence");
  fs.mkdirSync(temp);
  fs.mkdirSync(evidence);
  try {
    const executable = kind === "relative" ? "relative-node.exe"
      : kind === "directory" ? evidence
      : kind === "missing" ? path.join(root, "missing-executable.exe")
      : process.execPath;
    if (kind === "stdout-collision") {
      fs.writeFileSync(path.join(evidence, "chrome.stdout.log"), "preserve stdout", { flag: "wx" });
    }
    if (kind === "stderr-collision") {
      fs.writeFileSync(path.join(evidence, "chrome.stderr.log"), "preserve stderr", { flag: "wx" });
    }
    const env = { ...process.env, TMP: temp, TEMP: temp, TMPDIR: temp,
      LLQA_TEST_EXECUTABLE: executable, LLQA_TEST_EVIDENCE: evidence };
    for (const key of Object.keys(env)) {
      if (["NODE_OPTIONS", "NODE_PATH", "NODE_COMPILE_CACHE"].includes(key.toUpperCase())) delete env[key];
    }
    env.NODE_DISABLE_COMPILE_CACHE = "1";
    const result = spawnSync(process.execPath, ["--input-type=module", "--eval", probe], {
      env, cwd: root, encoding: "utf8", windowsHide: true, maxBuffer: 1024 * 1024
    });
    assert.ifError(result.error);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.signal, null);
    const observed = JSON.parse(result.stdout.trim());
    assert.equal(observed.resolved, false);
    assert.equal(observed.aggregate, false, observed.message);
    assert.deepEqual(fs.readdirSync(temp), [], "owned profile root must be empty");
    if (kind === "stdout-collision") {
      assert.equal(fs.readFileSync(path.join(evidence, "chrome.stdout.log"), "utf8"), "preserve stdout");
      assert.equal(fs.existsSync(path.join(evidence, "chrome.stderr.log")), false);
    }
    if (kind === "stderr-collision") {
      assert.equal(fs.readFileSync(path.join(evidence, "chrome.stderr.log"), "utf8"), "preserve stderr");
      assert.equal(fs.readFileSync(path.join(evidence, "chrome.stdout.log"), "utf8"), "");
    }
    if (kind === "early-exit") {
      assert.ok(fs.existsSync(path.join(evidence, "chrome.stdout.log")));
      assert.ok(fs.existsSync(path.join(evidence, "chrome.stderr.log")));
    }
    return observed;
  } finally {
    // Only this test's newly created fixture directory is removed.
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

test("Chrome defensive: relative executable rejected", () => {
  assert.equal(exercise("relative").message, "CHROME_EXECUTABLE_INVALID");
});

test("Chrome defensive: directory executable rejected", () => {
  assert.equal(exercise("directory").message, "CHROME_EXECUTABLE_INVALID");
});

test("Chrome defensive: missing executable rejected by stat", () => {
  assert.equal(exercise("missing").code, "ENOENT");
});

test("Chrome defensive: stdout collision preserves evidence and removes profile", () => {
  assert.equal(exercise("stdout-collision").code, "EEXIST");
});

test("Chrome defensive: partial log setup preserves evidence and removes profile", () => {
  assert.equal(exercise("stderr-collision").code, "EEXIST");
});

test("Chrome defensive: owned non-Chrome process exits during startup", () => {
  assert.equal(exercise("early-exit").message, "CHROME_EXITED_DURING_STARTUP");
});

// Exercise the exact neighbouring implementation with synthetic adapters.
// No personal Chrome, Docker, network, or filesystem deletion is involved.
function cleanupRetryFixture(options = {}) {
  const source = fs.readFileSync(new URL("./chrome-lifecycle.js", import.meta.url), "utf8");
  const start = source.indexOf("async function waitForExit(");
  const marker = "export async function launchChrome(";
  assert.ok(start >= 0);
  assert.equal(source.split(marker).length, 2);
  const code = source.slice(start).replace(marker, "async function launchChrome(");
  let now = 0;
  let present = true;
  const state = { removes: 0, kills: 0, closes: 0 };
  const profile = path.join(os.tmpdir(), "llqa-synthetic-profile");
  const ws = "ws://127.0.0.1:43210/devtools/browser/synthetic";
  const child = {
    pid: 12345, exitCode: null, signalCode: null,
    once() {},
    kill() {
      state.kills++;
      if (options.allowKill !== false) this.exitCode = 1;
    }
  };
  const client = {
    async request(method) {
      if (method === "Browser.getVersion") return { product: "Synthetic" };
      assert.equal(method, "Browser.close");
      state.closes++;
      if (options.graceful !== false) child.exitCode = 0;
    },
    dispose() {}
  };
  const deps = {
    spawn: () => child,
    openSync: () => 1,
    closeSync() {},
    existsSync: p => { assert.equal(p, profile); return present; },
    mkdtemp: async () => profile,
    readFile: async () => "43210\n/devtools/browser/synthetic\n",
    rm: async p => {
      assert.equal(p, profile);
      assert.notEqual(child.exitCode, null, "root must exit before profile removal");
      state.removes++;
      if (state.removes <= (options.removeFailures ?? 0)) throw Error("SYNTHETIC_PROFILE_BUSY");
      present = false;
    },
    stat: async () => ({ isFile: () => true }),
    tmpdir: os.tmpdir, join: path.join, isAbsolute: path.isAbsolute,
    sleep: async ms => { now += ms; }, Date: { now: () => now },
    fetch: async () => ({ ok: true, json: async () => ({ webSocketDebuggerUrl: ws }) }),
    CdpClient: { connect: async url => { assert.equal(url, ws); return client; } }
  };
  const launch = new Function(...Object.keys(deps), code + "\nreturn launchChrome;")(...Object.values(deps));
  return { state, options, launch: () => launch({ executable: process.execPath, evidenceDir: profile }) };
}

test("Chrome retry: transient profile failure preserves graceful evidence and coalesces", async () => {
  const f = cleanupRetryFixture({ removeFailures: 1 }), browser = await f.launch();
  const first = browser.close();
  assert.equal(first, browser.close());
  await assert.rejects(first, /SYNTHETIC_PROFILE_BUSY/);
  const retry = browser.close();
  assert.notEqual(first, retry);
  assert.equal(retry, browser.close());
  assert.deepEqual(await retry, { graceful: true, forced: false, rootExited: true, profileRemoved: true });
  assert.equal(retry, browser.close());
  assert.deepEqual(f.state, { removes: 2, kills: 0, closes: 1 });
});

test("Chrome retry: forced exit remains visible after profile recovery", async () => {
  const f = cleanupRetryFixture({ graceful: false, removeFailures: 1 }), browser = await f.launch();
  await assert.rejects(browser.close(), /SYNTHETIC_PROFILE_BUSY/);
  assert.deepEqual(await browser.close(), { graceful: false, forced: true, rootExited: true, profileRemoved: true });
  assert.deepEqual(f.state, { removes: 2, kills: 1, closes: 1 });
});

test("Chrome retry: persistent profile failure never claims success", async () => {
  const f = cleanupRetryFixture({ removeFailures: 2 }), browser = await f.launch();
  await assert.rejects(browser.close(), /SYNTHETIC_PROFILE_BUSY/);
  await assert.rejects(browser.close(), /SYNTHETIC_PROFILE_BUSY/);
  assert.equal(f.state.removes, 2);
});

test("Chrome retry: no profile removal before verified exit; forced retry remains forced", async () => {
  const f = cleanupRetryFixture({ graceful: false, allowKill: false }), browser = await f.launch();
  await assert.rejects(browser.close(), /CHROME_EXIT_NOT_VERIFIED/);
  assert.equal(f.state.removes, 0);
  f.options.allowKill = true;
  assert.deepEqual(await browser.close(), { graceful: false, forced: true, rootExited: true, profileRemoved: true });
  assert.deepEqual(f.state, { removes: 1, kills: 2, closes: 1 });
});

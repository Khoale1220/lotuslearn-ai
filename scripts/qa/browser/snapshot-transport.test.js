import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, copyFile, rm, readdir } from "node:fs/promises";
import { join, dirname } from "node:path";
import { tmpdir } from "node:os";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const runnerUrl = new URL("./lotuslearn-app-smoke.js", import.meta.url);
const source = await readFile(runnerUrl, "utf8");
const start = source.indexOf("async function exportBrowserSnapshot(");
const end = source.indexOf("\nasync function inspect(", start);
assert.ok(start >= 0 && end > start);
const code = source.slice(start, end).trim().replace(/import\.meta\.url/g, "runnerUrl");
const sha = b => createHash("sha256").update(b).digest("hex");

async function fixture(t, files) {
  const base = await mkdtemp(join(tmpdir(), "llqa-transport-test-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const root = join(base, "repo"), stage = join(base, "stage");
  await mkdir(root);
  await mkdir(stage);
  await mkdir(join(root, "scripts/qa"), { recursive: true });
  await writeFile(join(root, "scripts/qa/prepare-snapshot.sh"), "# fixture\n");
  const entries = [];
  for (const [path, status, b, bad] of files) {
    const f = join(root, path);
    await mkdir(dirname(f), { recursive: true });
    await writeFile(f, b);
    entries.push({path, status, sha256: bad ? "0".repeat(64) : sha(b), blob:"a".repeat(40)});
  }
  const input = { entries };
  let verified = 0;
  // The real runner's runtime sidecar is read-only; fixture copies are isolated.
  const git = async args => {
    assert.ok(args.includes("diff") && args.includes("--binary"));
    assert.ok(args.includes("--output=" + join(stage,"changes.patch")));
  };
  const verifySourceManifest = async m => {
    assert.equal(m, input);
    verified++;
  };
  const deps = { assert, root, stage, join, dirname, mkdir, writeFile, copyFile,
    readFile, createHash, git, verifySourceManifest, fileURLToPath,
    runnerUrl: runnerUrl.href };
  const run = new Function(...Object.keys(deps), "return (" + code + ");")(...Object.values(deps));
  return { stage, run: () => run(input), verified: () => verified };
}

test("snapshot transport preserves tracked CRLF bytes", async t => {
  const b = Buffer.from("first\r\nsecond\r\n");
  const f = await fixture(t, [["docs/a.md", " M ", b]]);
  await f.run();
  assert.deepEqual(await readFile(join(f.stage,"raw/docs/a.md")),b);
  assert.deepEqual(await readdir(join(f.stage,"new")),[]);
  assert.equal(f.verified(),2);
});

test("snapshot transport preserves raw untracked bytes", async t => {
  const b = Buffer.from([0,255,13,10,128]);
  const f = await fixture(t, [["bin/x", "?? ", b]]);
  await f.run();
  assert.deepEqual(await readFile(join(f.stage,"raw/bin/x")),b);
});

test("snapshot transport retains the legacy untracked overlay", async t => {
  const b = Buffer.from("untracked\n");
  const f = await fixture(t, [["a.js", "?? ", b]]);
  await f.run();
  assert.deepEqual(await readFile(join(f.stage,"new/a.js")),b);
  assert.equal(f.verified(),2);
});

test("snapshot transport rejects a tracked raw hash mismatch", async t => {
  const f = await fixture(t, [["a.md"," M ",Buffer.from("a\r\n"),true]]);
  await assert.rejects(f.run(), {code:"ERR_ASSERTION"});
});

test("snapshot transport rejects an untracked raw hash mismatch", async t => {
  const f = await fixture(t, [["a.js","?? ",Buffer.from("a\n"),true]]);
  await assert.rejects(f.run(), {code:"ERR_ASSERTION"});
});

test("snapshot transport carries all approved mixed-status files", async t => {
  const a = Buffer.from("a\r\n"), b = Buffer.from("b\n");
  const f = await fixture(t,[["docs/a.md"," M ",a],["src/b.js","?? ",b]]);
  await f.run();
  assert.deepEqual(await readFile(join(f.stage,"raw/docs/a.md")),a);
  assert.deepEqual(await readFile(join(f.stage,"raw/src/b.js")),b);
  assert.deepEqual(await readdir(join(f.stage,"new")),["src"]);
  assert.deepEqual(await readFile(join(f.stage,"new/src/b.js")),b);
  assert.equal(f.verified(),2);
});

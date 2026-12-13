import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

// Exercise the actual neighbouring module using bounded synthetic adapters.
const source = fs.readFileSync(new URL("./app-lifecycle.js", import.meta.url), "utf8");
const anchor = "const execute = promisify(execFile);\n";
const exp = "export async function launchApplicationContainer(";
assert.equal(source.split(anchor).length, 2);
const body = source.split(anchor)[1];
assert.equal(body.split(exp).length, 2);
const factory = new Function("execute", "randomUUID", "sleep", "fetch", "Date",
  body.replace(exp, "async function launchApplicationContainer(") + "\nreturn launchApplicationContainer;");
const ID = "a".repeat(64), OTHER = "b".repeat(64);
const UUID = "11111111-2222-4333-8444-555555555555";
const SESSION = UUID.replaceAll("-", ""), NAME = "llqa-app-" + SESSION;
const LABEL = "org.lotuslearn.qa.app-session";
const config = { imageId: "sha256:" + "c".repeat(64), entrypoint: "node",
  command: ["-e", "fixture"], containerPort: 8080, readyPath: "/ready",
  readyBody: "nonce", readinessTimeoutMs: 250 };
function fixture(opts = {}) {
  let now = 0;
  const state = { exists: false, calls: [], inspections: 0, fetches: 0, removes: 0, starts: 0 };
  const create = ["create", "--pull=never", "--name", NAME, "--label", LABEL + "=" + SESSION,
    "--network", "bridge", "--publish", "127.0.0.1::8080", "--entrypoint", "node",
    config.imageId, ...config.command];
  const ps = ["ps", "-a", "--no-trunc", "--filter", "label=" + LABEL + "=" + SESSION, "--format", "{{.ID}}"];
  const globalPs = ["ps", "-a", "--no-trunc", "--format", "{{.ID}}|{{.Names}}"];
  const execute = async (exe, args, options) => {
    assert.equal(exe, "docker");
    assert.deepEqual(options, { windowsHide: true, timeout: 60000, maxBuffer: 4*1024*1024 });
    state.calls.push([...args]);
    let stdout = "";
    switch (args[0]) {
      case "create":
        assert.deepEqual(args, create);
        if (opts.createFailure === "before") throw Error("SYNTHETIC_CREATE_FAILURE");
        state.exists = true;
        if (opts.createFailure === "after") throw Error("SYNTHETIC_CREATE_FAILURE");
        stdout = opts.badCreateOutput ? "malformed-id" : ID;
        break;
      case "inspect": {
        assert.deepEqual(args, ["inspect", "--type", "container", ID]);
        state.inspections++;
        assert.equal(state.exists, true);
        const info = { Id: ID, Name: "/" + NAME, Config: { Labels: { [LABEL]: SESSION } },
          State: { Running: !opts.stopped },
          NetworkSettings: { Ports: { "8080/tcp": [{ HostIp: "127.0.0.1", HostPort: "43210" }] } } };
        if (opts.foreign) info.Name = "/foreign";
        if (opts.ports) info.NetworkSettings.Ports = opts.ports;
        stdout = JSON.stringify(opts.badInspectOnce && state.inspections === 1 ? [] : [info]);
        break;
      }
      case "start":
        assert.deepEqual(args, ["start", ID]);
        state.starts++;
        if (opts.startFailure) throw Error("SYNTHETIC_START_FAILURE");
        break;
      case "ps":
        if (args[3] === "--filter") {
          assert.deepEqual(args, ps);
          stdout = !state.exists || opts.hideOwned || (opts.hideAfterRm && state.removes) ? "" :
            opts.listOverride !== undefined ? opts.listOverride : ID;
        } else {
          assert.deepEqual(args, globalPs);
          if (opts.globalFailure) throw Error("SYNTHETIC_INVENTORY_FAILURE");
          const rows = [];
          if (state.exists && !opts.hideGlobal) rows.push(ID + "|" + (opts.conflictingName ? "foreign" : NAME));
          if (opts.duplicateName) rows.push(OTHER + "|" + NAME);
          if (opts.unrelated) rows.push(OTHER + "|unrelated-app");
          stdout = opts.malformedGlobal ? "not-a-valid-row" : rows.join("\n");
        }
        break;
      case "rm":
        assert.deepEqual(args, ["rm", "--force", "--volumes", ID]);
        assert.equal(state.exists, true);
        state.removes++;
        if (opts.rmFailureOnce && state.removes === 1) throw Error("SYNTHETIC_RM_FAILURE");
        if (!opts.rmLeavesContainer) state.exists = false;
        if (opts.rmLostAck && state.removes === 1) throw Error("SYNTHETIC_RM_LOST_ACK");
        break;
      default: throw Error("UNEXPECTED_DOCKER_COMMAND");
    }
    return { stdout };
  };
  const fetch = async (url, options) => {
    state.fetches++;
    assert.equal(url, "http://127.0.0.1:43210/ready");
    assert.equal(options.redirect, "error");
    assert.ok(options.signal instanceof AbortSignal);
    if (opts.fetchThrows) throw Error("SYNTHETIC_FETCH_FAILURE");
    const wrong = opts.wrongBody || state.fetches <= (opts.wrongFirst ?? 0);
    return { status: 200, async text() { return wrong ? "wrong" : "nonce"; } };
  };
  const launch = factory(execute, () => UUID, async ms => { now += ms; }, fetch, { now: () => now });
  return { state, opts, start: (overrides = {}) => launch({ ...config, ...overrides }) };
}
async function rejects(f, messages) {
  let observed;
  await assert.rejects(f.start(), error => {
    observed = error;
    if (Array.isArray(messages)) {
      assert.ok(error instanceof AggregateError);
      assert.deepEqual(error.errors.map(x => x.message), messages);
    } else {
      assert.equal(error.message, messages);
      assert.equal(error.cleanup?.verified, true);
      assert.equal(error.cleanup?.containerRemoved, true);
    }
    return true;
  });
  return observed;
}
const success = { session: SESSION, containerRemoved: true, verified: true };
test("App control: invalid image rejected without Docker", async () => {
  const f = fixture(); await assert.rejects(f.start({ imageId: "latest" }), /APP_IMAGE_ID_INVALID/);
  assert.equal(f.state.calls.length, 0);
});
test("App control: invalid configuration rejected without Docker", async () => {
  for (const overrides of [{ entrypoint: "" }, { command: null }, { command: [1] }, { containerPort: 0 },
    { containerPort: 65536 }, { readyPath: "ready" }, { readyBody: null }, { readinessTimeoutMs: 0 }]) {
    const f = fixture(); await assert.rejects(f.start(overrides), /APP_CONFIGURATION_INVALID/);
    assert.equal(f.state.calls.length, 0);
  }
});
test("App control: successful readiness and idempotent close", async () => {
  const f = fixture(), app = await f.start();
  assert.equal(app.id, ID); assert.equal(app.origin, "http://127.0.0.1:43210");
  assert.equal(app.readinessVerified, true);
  const first = app.close(), second = app.close(); assert.equal(first, second);
  assert.deepEqual(await first, success); assert.equal(f.state.removes, 1); assert.equal(f.state.exists, false);
});
test("App control: create failure before allocation", async () => {
  const f = fixture({ createFailure: "before" }); await rejects(f, "SYNTHETIC_CREATE_FAILURE");
  assert.equal(f.state.removes, 0);
});
test("App control: lost create acknowledgement recovered by ownership", async () => {
  const f = fixture({ createFailure: "after" }); await rejects(f, "SYNTHETIC_CREATE_FAILURE");
  assert.equal(f.state.removes, 1); assert.equal(f.state.exists, false);
});
test("App control: foreign container never started or removed", async () => {
  const f = fixture({ foreign: true }); await rejects(f, ["APP_CONTAINER_OWNERSHIP_MISMATCH", "APP_CONTAINER_OWNERSHIP_MISMATCH"]);
  assert.equal(f.state.starts, 0); assert.equal(f.state.removes, 0);
});
for (const [label, listOverride, code] of [
  ["multiple", ID + "\n" + OTHER, "APP_MULTIPLE_OWNED_CONTAINERS"],
  ["invalid", "short-id", "APP_CONTAINER_ID_INVALID"], ["mismatched", OTHER, "APP_CONTAINER_ID_MISMATCH"]]) {
  test("App control: refuses " + label + " cleanup inventory", async () => {
    const f = fixture({ startFailure: true, listOverride }); await rejects(f, ["SYNTHETIC_START_FAILURE", code]);
    assert.equal(f.state.removes, 0);
  });
}
for (const [label, opts, code] of [
  ["invalid inspect", { badInspectOnce: true }, "APP_INSPECT_RESPONSE_INVALID"],
  ["start failure", { startFailure: true }, "SYNTHETIC_START_FAILURE"],
  ["not running", { stopped: true }, "APP_CONTAINER_NOT_RUNNING"],
  ["extra port", { ports: { "8080/tcp": [{ HostIp: "127.0.0.1", HostPort: "43210" }], "5432/tcp": [{ HostIp: "127.0.0.1", HostPort: "5432" }] } }, "APP_PUBLISHED_PORT_SCOPE_INVALID"],
  ["non-loopback port", { ports: { "8080/tcp": [{ HostIp: "0.0.0.0", HostPort: "43210" }] } }, "APP_LOOPBACK_BINDING_INVALID"],
  ["invalid host port", { ports: { "8080/tcp": [{ HostIp: "127.0.0.1", HostPort: "65536" }] } }, "APP_HOST_PORT_INVALID"],
  ["readiness mismatch", { wrongBody: true }, "APP_READINESS_TIMEOUT"],
  ["readiness fetch failure", { fetchThrows: true }, "APP_READINESS_TIMEOUT"]]) {
  test("App control: " + label + " cleans owned container", async () => {
    const f = fixture(opts), error = await rejects(f, code);
    assert.equal(f.state.removes, 1); assert.equal(f.state.exists, false);
    if (opts.wrongBody) assert.equal(error.readiness.mismatches, 3);
    if (opts.fetchThrows) assert.equal(error.readiness.mismatches, 0);
  });
}
test("App control: readiness retry succeeds after wrong body", async () => {
  const f = fixture({ wrongFirst: 1 }), app = await f.start(); assert.equal(f.state.fetches, 2);
  await app.close(); assert.equal(f.state.exists, false);
});
test("App control: detects removal that leaves container present", async () => {
  const f = fixture({ startFailure: true, rmLeavesContainer: true });
  await rejects(f, ["SYNTHETIC_START_FAILURE", "APP_CONTAINER_CLEANUP_FAILED"]);
  assert.equal(f.state.exists, true); assert.equal(f.state.removes, 1);
});
test("App contract: malformed create acknowledgement recovers verified ownership", async () => {
  const f = fixture({ badCreateOutput: true }); await rejects(f, "APP_CONTAINER_CREATION_INVALID");
  assert.equal(f.state.removes, 1); assert.equal(f.state.exists, false);
});
test("App contract: failed close retries and coalesces concurrent callers", async () => {
  const f = fixture({ rmFailureOnce: true }), app = await f.start();
  const first = app.close(); assert.equal(first, app.close()); await assert.rejects(first, /SYNTHETIC_RM_FAILURE/);
  const next = app.close(); assert.notEqual(first, next); assert.equal(next, app.close());
  assert.deepEqual(await next, success); assert.equal(f.state.removes, 2); assert.equal(f.state.exists, false);
});
for (const [label, key, reason] of [
  ["missing label inventory", "hideOwned", "APP_CLEANUP_INVENTORY_MISMATCH"],
  ["missing global inventory", "hideGlobal", "APP_CLEANUP_INVENTORY_MISMATCH"],
  ["malformed global inventory", "malformedGlobal", "APP_CLEANUP_INVENTORY_INVALID"],
  ["global inventory query error", "globalFailure", "SYNTHETIC_INVENTORY_FAILURE"],
  ["conflicting known ID and name", "conflictingName", "APP_CONTAINER_IDENTITY_CONFLICT"],
  ["duplicate correlated name", "duplicateName", "APP_CONTAINER_IDENTITY_CONFLICT"]]) {
  test("App contract: rejects " + label + " and allows safe retry", async () => {
    const f = fixture({ [key]: true }), app = await f.start();
    await assert.rejects(app.close(), { message: reason });
    assert.equal(f.state.exists, true); assert.equal(f.state.removes, 0);
    f.opts[key] = false;
    assert.deepEqual(await app.close(), success); assert.equal(f.state.removes, 1); assert.equal(f.state.exists, false);
  });
}
test("App contract: detects false removal success hidden by label listing", async () => {
  const f = fixture({ rmLeavesContainer: true, hideAfterRm: true }), app = await f.start();
  await assert.rejects(app.close(), { message: "APP_CLEANUP_INVENTORY_MISMATCH" });
  assert.equal(f.state.exists, true); assert.equal(f.state.removes, 1);
});
test("App contract: lost removal acknowledgement is retryable without duplicate removal", async () => {
  const f = fixture({ rmLostAck: true }), app = await f.start();
  await assert.rejects(app.close(), /SYNTHETIC_RM_LOST_ACK/); assert.equal(f.state.exists, false);
  assert.deepEqual(await app.close(), success); assert.equal(f.state.removes, 1);
});
test("App contract: unrelated containers never selected for removal", async () => {
  const f = fixture({ unrelated: true }), app = await f.start();
  assert.deepEqual(await app.close(), success); assert.equal(f.state.removes, 1);
  assert.equal(f.state.calls.some(x => x[0] === "rm" && x.includes(OTHER)), false);
});
test("App contract: lost create acknowledgement with hidden label cannot claim cleanup", async () => {
  const f = fixture({ createFailure: "after", hideOwned: true });
  await rejects(f, ["SYNTHETIC_CREATE_FAILURE", "APP_CLEANUP_INVENTORY_MISMATCH"]);
  assert.equal(f.state.exists, true); assert.equal(f.state.removes, 0);
});

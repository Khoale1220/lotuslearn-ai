import test from "node:test";
import assert from "node:assert/strict";
import { CdpClient } from "./cdp-client.js";

class FakeSocket extends EventTarget {
  constructor(state = 1) {
    super();
    this.readyState = state;
    this.sent = [];
    this.closeCalls = 0;
    this.sendFailure = null;
  }
  send(data) {
    if (this.sendFailure) throw this.sendFailure;
    this.sent.push(JSON.parse(data));
  }
  raw(data) {
    this.dispatchEvent(new MessageEvent("message", { data }));
  }
  reply(message) {
    this.raw(JSON.stringify(message));
  }
  close() {
    this.closeCalls++;
    this.readyState = 3;
    this.dispatchEvent(new Event("close"));
  }
}

for (const [label, raw, reason] of [
  ["invalid JSON", "{", "CDP_INVALID_JSON"],
  ["null message", "null", "CDP_INVALID_MESSAGE"],
  ["primitive message", "42", "CDP_INVALID_MESSAGE"]
]) {
  test(`CDP defensive: ${label} rejects pending and closes`, async () => {
    const socket = new FakeSocket();
    const client = new CdpClient(socket);
    try {
      const first = assert.rejects(client.request("Page.enable"), new RegExp(reason));
      const second = assert.rejects(client.request("Runtime.enable"), new RegExp(reason));
      socket.raw(raw);
      await Promise.all([first, second]);
      assert.equal(client.pending.size, 0);
      assert.equal(client.closed, true);
      assert.equal(socket.closeCalls, 1);
      await assert.rejects(client.request("Page.enable"), /CDP_CONNECTION_CLOSED/);
    } finally {
      client.dispose();
    }
  });
}

test("CDP defensive: socket error rejects pending and closes", async () => {
  const socket = new FakeSocket();
  const client = new CdpClient(socket);
  try {
    const pending = assert.rejects(client.request("Page.enable"), /CDP_SOCKET_ERROR/);
    socket.dispatchEvent(new Event("error"));
    await pending;
    assert.equal(client.pending.size, 0);
    assert.equal(client.closed, true);
    assert.equal(socket.closeCalls, 1);
  } finally {
    client.dispose();
  }
});

test("CDP defensive: repeated disposal does not close twice", async () => {
  const socket = new FakeSocket();
  const client = new CdpClient(socket);
  const a = assert.rejects(client.request("Page.enable"), /CDP_CLIENT_DISPOSED/);
  const b = assert.rejects(client.request("Runtime.enable"), /CDP_CLIENT_DISPOSED/);
  client.dispose();
  client.dispose();
  await Promise.all([a, b]);
  assert.equal(client.pending.size, 0);
  assert.equal(socket.closeCalls, 1);
  await assert.rejects(client.request("Page.enable"), /CDP_CONNECTION_CLOSED/);
});

test("CDP defensive: non-open sockets do not send requests", async () => {
  for (const state of [0, 2, 3]) {
    const socket = new FakeSocket(state);
    const client = new CdpClient(socket);
    try {
      await assert.rejects(client.request("Page.enable"), /CDP_CONNECTION_CLOSED/);
      assert.equal(socket.sent.length, 0);
      assert.equal(client.pending.size, 0);
    } finally {
      client.dispose();
    }
  }
});

test("CDP defensive: invalid timeout never creates pending request", async () => {
  const socket = new FakeSocket();
  const client = new CdpClient(socket);
  try {
    for (const timeoutMs of [0, -1, NaN, Infinity, "25", null]) {
      await assert.rejects(client.request("Page.enable", {}, { timeoutMs }), /CDP_INVALID_TIMEOUT/);
    }
    assert.equal(client.pending.size, 0);
    assert.equal(socket.sent.length, 0);
    assert.equal(client.nextId, 1);
  } finally {
    client.dispose();
  }
});

test("CDP defensive: send failure releases request and allows recovery", async () => {
  const socket = new FakeSocket();
  const client = new CdpClient(socket);
  try {
    const failure = new Error("SYNTHETIC_SEND_FAILURE");
    socket.sendFailure = failure;
    await assert.rejects(client.request("Page.enable"), error => error === failure);
    assert.equal(client.pending.size, 0);
    assert.equal(client.closed, false);
    socket.sendFailure = null;
    const request = client.request("Page.enable");
    socket.reply({ id: socket.sent[0].id, result: { recovered: true } });
    assert.deepEqual(await request, { recovered: true });
    assert.equal(client.pending.size, 0);
  } finally {
    client.dispose();
  }
});

test("CDP defensive: serialization failure releases pending request", async () => {
  const socket = new FakeSocket();
  const client = new CdpClient(socket);
  try {
    const params = {};
    params.self = params;
    await assert.rejects(client.request("Runtime.evaluate", params), TypeError);
    assert.equal(client.pending.size, 0);
    assert.equal(socket.sent.length, 0);
    const request = client.request("Page.enable");
    socket.reply({ id: socket.sent[0].id, result: {} });
    assert.deepEqual(await request, {});
  } finally {
    client.dispose();
  }
});

test("CDP defensive: unknown and duplicate response IDs do not disturb pending", async () => {
  const socket = new FakeSocket();
  const client = new CdpClient(socket);
  try {
    const first = client.request("Page.enable");
    const second = client.request("Runtime.enable");
    const [a, b] = socket.sent;
    socket.reply({ id: 99999, result: { ignored: true } });
    assert.equal(client.pending.size, 2);
    socket.reply({ id: a.id, result: { first: true } });
    assert.deepEqual(await first, { first: true });
    socket.reply({ id: a.id, error: { message: "late duplicate" } });
    assert.equal(client.pending.size, 1);
    socket.reply({ id: b.id, result: { second: true } });
    assert.deepEqual(await second, { second: true });
    assert.equal(client.pending.size, 0);
  } finally {
    client.dispose();
  }
});

test("CDP defensive: late reply after timeout cannot resolve a new request", async () => {
  const socket = new FakeSocket();
  const client = new CdpClient(socket);
  try {
    await assert.rejects(client.request("Page.enable", {}, { timeoutMs: 15 }), /CDP_REQUEST_TIMEOUT/);
    const expired = socket.sent[0].id;
    assert.equal(client.pending.size, 0);
    const next = client.request("Runtime.enable");
    const current = socket.sent[1].id;
    assert.notEqual(current, expired);
    socket.reply({ id: expired, result: { stale: true } });
    assert.equal(client.pending.size, 1);
    socket.reply({ id: current, result: { current: true } });
    assert.deepEqual(await next, { current: true });
    assert.equal(client.pending.size, 0);
  } finally {
    client.dispose();
  }
});

// Replace WebSocket only inside this test file's isolated test process.
for (const [kind, expected] of [
  ["open", null],
  ["error", "CDP_CONNECTION_FAILED"],
  ["close", "CDP_CONNECTION_CLOSED"],
  ["timeout", "CDP_CONNECT_TIMEOUT"]
]) {
  test(`CDP defensive: synthetic connect ${kind}`, async () => {
    const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket");
    let socket;
    class ConnectSocket extends FakeSocket {
      constructor(url) {
        super(0);
        socket = this;
        assert.equal(url, "ws://127.0.0.1:1/devtools/browser/fixture");
        if (kind !== "timeout") {
          queueMicrotask(() => {
            if (kind === "open") this.readyState = 1;
            if (kind === "close") this.readyState = 3;
            this.dispatchEvent(new Event(kind));
          });
        }
      }
    }
    Object.defineProperty(globalThis, "WebSocket", {
      configurable: true, writable: true, value: ConnectSocket
    });
    let client;
    try {
      const connection = CdpClient.connect("ws://127.0.0.1:1/devtools/browser/fixture", 100);
      if (expected) {
        await assert.rejects(connection, new RegExp(expected));
        assert.equal(socket.readyState, 3);
        assert.equal(socket.closeCalls, kind === "close" ? 0 : 1);
      } else {
        client = await connection;
        assert.equal(client.socket, socket);
        assert.equal(client.closed, false);
        const pending = client.request("Browser.getVersion");
        socket.reply({ id: socket.sent[0].id, result: { product: "fixture" } });
        assert.deepEqual(await pending, { product: "fixture" });
      }
    } finally {
      try { client?.dispose(); }
      finally {
        if (original) Object.defineProperty(globalThis, "WebSocket", original);
        else Reflect.deleteProperty(globalThis, "WebSocket");
      }
    }
  });
}

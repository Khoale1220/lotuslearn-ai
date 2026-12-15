import test from "node:test";
import assert from "node:assert/strict";

import { CdpClient } from "./cdp-client.js";

class FakeSocket extends EventTarget {
  constructor() {
    super();
    this.readyState = 1;
    this.sent = [];
  }

  send(data) {
    this.sent.push(JSON.parse(data));
  }

  reply(message) {
    this.dispatchEvent(
      new MessageEvent("message", {
        data: JSON.stringify(message)
      })
    );
  }

  close() {
    this.readyState = 3;
    this.dispatchEvent(new Event("close"));
  }
}

test("CDP correlates out-of-order responses", async () => {
  const socket = new FakeSocket();
  const client = new CdpClient(socket);

  try {
    const first = client.request("Browser.getVersion");
    const second = client.request(
      "Runtime.evaluate",
      { expression: "1+1" },
      { sessionId: "fixture-session" }
    );

    assert.equal(
      socket.sent[1].sessionId,
      "fixture-session"
    );

    socket.reply({
      id: socket.sent[1].id,
      result: { value: 2 }
    });

    socket.reply({
      id: socket.sent[0].id,
      result: { product: "Chrome" }
    });

    assert.deepEqual(await first, { product: "Chrome" });
    assert.deepEqual(await second, { value: 2 });
    assert.equal(client.pending.size, 0);
  } finally {
    client.dispose();
  }
});

test("CDP propagates protocol errors", async () => {
  const socket = new FakeSocket();
  const client = new CdpClient(socket);

  try {
    const request = client.request("Unknown.command");

    socket.reply({
      id: socket.sent[0].id,
      error: {
        code: -32601,
        message: "Method not found"
      }
    });

    await assert.rejects(request, /CDP_PROTOCOL_ERROR/);
    assert.equal(client.pending.size, 0);
  } finally {
    client.dispose();
  }
});

test("CDP requests fail on timeout", async () => {
  const socket = new FakeSocket();
  const client = new CdpClient(socket);

  try {
    await assert.rejects(
      client.request("Runtime.evaluate", {}, {
        timeoutMs: 25
      }),
      /CDP_REQUEST_TIMEOUT/
    );

    assert.equal(client.pending.size, 0);
  } finally {
    client.dispose();
  }
});

test("CDP disconnect rejects all pending requests", async () => {
  const socket = new FakeSocket();
  const client = new CdpClient(socket);

  const first = client.request("Page.enable");
  const second = client.request("Runtime.enable");

  const a = assert.rejects(first, /CDP_CONNECTION_CLOSED/);
  const b = assert.rejects(second, /CDP_CONNECTION_CLOSED/);

  socket.close();

  await Promise.all([a, b]);

  assert.equal(client.pending.size, 0);

  await assert.rejects(
    client.request("Page.navigate"),
    /CDP_CONNECTION_CLOSED/
  );
});

test("CDP delivers protocol events with session identity", () => {
  const socket = new FakeSocket();
  const client = new CdpClient(socket);

  try {
    const events = [];

    client.on("event", (event) => events.push(event));

    socket.reply({
      method: "Runtime.exceptionThrown",
      sessionId: "fixture-session",
      params: {}
    });

    assert.equal(events.length, 1);
    assert.equal(events[0].method, "Runtime.exceptionThrown");
    assert.equal(events[0].sessionId, "fixture-session");
  } finally {
    client.dispose();
  }
});

import test from "node:test";
import assert from "node:assert/strict";
import { CdpClient } from "./cdp-client.js";

class ContractSocket extends EventTarget {
  readyState = 1;
  sent = [];
  closeCalls = 0;
  send(data) { this.sent.push(JSON.parse(data)); }
  reply(value) {
    this.dispatchEvent(new MessageEvent("message", { data: JSON.stringify(value) }));
  }
  close() {
    this.closeCalls++;
    this.readyState = 3;
    this.dispatchEvent(new Event("close"));
  }
}

for (const [label, makeFrame, sessionId, reason] of [
  ["array", () => [], undefined, "CDP_INVALID_MESSAGE"],
  ["empty object", () => ({}), undefined, "CDP_INVALID_MESSAGE"],
  ["missing result and error", id => ({ id }), undefined, "CDP_INVALID_MESSAGE"],
  ["both result and error", id => ({ id, result: {}, error: { message: "ambiguous" } }), undefined, "CDP_INVALID_MESSAGE"],
  ["null result", id => ({ id, result: null }), undefined, "CDP_INVALID_MESSAGE"],
  ["malformed error", id => ({ id, error: {} }), undefined, "CDP_INVALID_MESSAGE"],
  ["wrong session", id => ({ id, sessionId: "foreign", result: {} }), "expected", "CDP_SESSION_MISMATCH"],
  ["foreign session on root response", id => ({ id, sessionId: "foreign", result: {} }), undefined, "CDP_SESSION_MISMATCH"]
]) {
  test(`CDP contract: rejects ${label} and drains pending`, async () => {
    const socket = new ContractSocket();
    const client = new CdpClient(socket);
    try {
      const first = client.request("Runtime.evaluate", {}, { sessionId, timeoutMs: 40 });
      const second = client.request("Page.enable", {}, { timeoutMs: 40 });
      const outcomes = Promise.allSettled([first, second]);
      socket.reply(makeFrame(socket.sent[0].id));
      const results = await outcomes;
      for (const result of results) {
        assert.equal(result.status, "rejected");
        assert.equal(result.reason.message, reason);
      }
      assert.equal(client.closed, true);
      assert.equal(client.pending.size, 0);
      assert.equal(socket.closeCalls, 1);
    } finally {
      client.dispose();
    }
  });
}

test("CDP contract: disposed client ignores subsequent events", () => {
  const socket = new ContractSocket();
  const client = new CdpClient(socket);
  let events = 0;
  client.on("event", () => events++);
  socket.reply({ method: "Runtime.exceptionThrown", sessionId: "expected" });
  assert.equal(events, 1);
  client.dispose();
  socket.reply({ method: "Runtime.exceptionThrown", sessionId: "expected" });
  assert.equal(events, 1);
  assert.equal(socket.closeCalls, 1);
});

test("CDP contract: matching session and omitted session remain compatible", async () => {
  const socket = new ContractSocket();
  const client = new CdpClient(socket);
  try {
    const first = client.request("Runtime.evaluate", {}, { sessionId: "expected" });
    const second = client.request("Page.enable", {}, { sessionId: "expected" });
    socket.reply({ id: socket.sent[1].id, result: { compatibility: true } });
    socket.reply({ id: socket.sent[0].id, sessionId: "expected", result: { matched: true } });
    assert.deepEqual(await first, { matched: true });
    assert.deepEqual(await second, { compatibility: true });
    assert.equal(client.pending.size, 0);
    assert.equal(client.closed, false);
  } finally {
    client.dispose();
  }
});

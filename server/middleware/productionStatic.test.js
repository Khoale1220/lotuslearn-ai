import test from "node:test";
import assert from "node:assert/strict";
import express from "express";
import http from "node:http";
import os from "node:os";
import path from "node:path";

import {
  mkdtempSync, mkdirSync, writeFileSync, rmSync
} from "node:fs";

import { mountProductionStatic } from "./productionStatic.js";

test("Production static security and SPA boundaries", async t => {
  const root = mkdtempSync(path.join(os.tmpdir(), "llqa-sec-"));
  const client = path.join(root, "client");

  mkdirSync(path.join(client, "assets"), { recursive: true });

  const index = "<!doctype html><title>CLIENT</title>";
  const backend = "PRIVATE_BACKEND_SENTINEL";

  writeFileSync(path.join(client, "index.html"), index);
  writeFileSync(path.join(client, "assets", "main.js"), "CLIENT_JS");
  writeFileSync(path.join(root, "server.js"), backend);

  const app = express();

  app.get("/healthz", (_req, res) => res.json({ status: "ok" }));

  mountProductionStatic(app, client);

  const server = await new Promise(resolve => {
    const s = app.listen(0, "127.0.0.1", () => resolve(s));
  });

  t.after(async () => {
    await new Promise(resolve => server.close(resolve));
    rmSync(root, { recursive: true, force: true });
  });

  function request(url, accept) {
    return new Promise((resolve, reject) => {
      const r = http.request({
        hostname: "127.0.0.1",
        port: server.address().port,
        path: url,
        headers: accept ? { Accept: accept } : {}
      }, response => {
        const chunks = [];
        response.on("data", chunk => chunks.push(chunk));
        response.on("end", () => resolve({
          status: response.statusCode,
          body: Buffer.concat(chunks).toString("utf8")
        }));
      });

      r.on("error", reject);
      r.setTimeout(5000, () => r.destroy(new Error("HTTP_TIMEOUT")));
      r.end();
    });
  }

  const cases = [
    ["/", "text/html", 200, index],
    ["/classroom/lesson", "text/html", 200, index],
    ["/classroom%2Dlesson", "text/html", 200, index],
    ["/assets/main.js", "*/*", 200, "CLIENT_JS"],
    ["/healthz", "application/json", 200, '{"status":"ok"}'],
    ["/server.js", "text/html", 404],
    ["/server.js", "application/javascript", 404],
    ["/server.js.map", "text/html", 404],
    ["/%73erver.js", "text/html", 404],
    ["/server%2Ejs", "text/html", 404],
    ["/dist/server.js", "text/html", 404],
    ["/assets/missing.js", "text/html", 404],
    ["/assets/missing.css", "*/*", 404],
    ["/api/unknown", "text/html", 404],
    ["/classroom", "application/json", 404],
    ["/classroom", "*/*", 404],
    ["/classroom", null, 404],
    ["/classroom", "text/html;q=0,*/*;q=1", 404],
    ["/assets/%2e%2e/server.js", "text/html", 404],
    ["/%2573erver.js", "text/html", 404],
    ["/%ZZ", "text/html", 400]
  ];

  for (const [url, accept, expected, body] of cases) {
    await t.test(`${url} ${accept || "NO_ACCEPT"}`, async () => {
      const actual = await request(url, accept);

      assert.equal(actual.status, expected);
      assert.notEqual(actual.body, backend);

      if (body !== undefined) {
        assert.equal(actual.body, body);
      }

      if (expected >= 400) {
        assert.notEqual(actual.body, index);
      }
    });
  }
});

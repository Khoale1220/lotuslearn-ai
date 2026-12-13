import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { launchChrome } from "./chrome-lifecycle.js";

const [executable, evidenceDir] = process.argv.slice(2);

if (!executable || !evidenceDir) {
  throw new Error("CHROME_AND_EVIDENCE_PATH_REQUIRED");
}

await mkdir(evidenceDir);

const report = {
  schemaVersion: 1,
  suite: "chrome-lifecycle-smoke",
  verdict: "FAIL",
  startedAtUtc: new Date().toISOString(),
  nodeVersion: process.version,
  browserVersion: null,
  chromePid: null,
  debugPort: null,
  profilePath: null,
  webgl: null,
  screenshot: null,
  cleanup: null,
  runtimeErrors: [],
  failure: null
};

let browser = null;

try {
  browser = await launchChrome({
    executable,
    evidenceDir
  });

  report.browserVersion = browser.browserVersion;
  report.chromePid = browser.pid;
  report.debugPort = browser.port;
  report.profilePath = browser.profile;

  console.log("CHROME_CDP_HANDSHAKE=PASS");

  const cdp = browser.client;

  const { targetId } = await cdp.request(
    "Target.createTarget",
    { url: "about:blank" }
  );

  const { sessionId } = await cdp.request(
    "Target.attachToTarget",
    {
      targetId,
      flatten: true
    }
  );

  assert.ok(sessionId);

  const request = (method, params = {}) =>
    cdp.request(method, params, { sessionId });

  cdp.on("event", (event) => {
    if (
      event.sessionId === sessionId &&
      event.method === "Runtime.exceptionThrown"
    ) {
      report.runtimeErrors.push(
        event.params?.exceptionDetails?.text ??
          "Runtime exception"
      );
    }
  });

  await request("Page.enable");
  await request("Runtime.enable");

  await request(
    "Emulation.setDeviceMetricsOverride",
    {
      width: 960,
      height: 540,
      deviceScaleFactor: 1,
      mobile: false
    }
  );

  const html = `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>LotusLearn QA Smoke</title>
<style>
body {
  background: #121c2c;
  color: #ffffff;
  font-family: Arial, sans-serif;
  margin: 48px;
}
canvas {
  border: 2px solid #ffffff;
}
</style>
<h1 id="qa-ready">LOTUSLEARN QA</h1>
<p>Chrome DevTools Protocol - WebGL 2 smoke test</p>
<canvas id="qa-canvas" width="512" height="256"></canvas>
</html>`;

  const navigation = await request(
    "Page.navigate",
    {
      url: `data:text/html,${encodeURIComponent(html)}`
    }
  );

  assert.ok(!navigation.errorText);

  async function evaluate(expression) {
    const response = await request(
      "Runtime.evaluate",
      {
        expression,
        returnByValue: true,
        awaitPromise: true
      }
    );

    if (response.exceptionDetails) {
      throw new Error(
        `BROWSER_EVALUATION_FAILED: ${
          response.exceptionDetails.text
        }`
      );
    }

    return response.result.value;
  }

  let ready = false;
  const deadline = Date.now() + 15000;

  while (Date.now() < deadline) {
    try {
      ready = await evaluate(`
        document.readyState === "complete" &&
        document.getElementById("qa-ready")?.textContent
          === "LOTUSLEARN QA"
      `);
    } catch (error) {
      if (
        !/context.*destroyed|cannot find context|target navigated/i
          .test(error.message)
      ) {
        throw error;
      }
    }

    if (ready) break;
    await sleep(100);
  }

  assert.equal(ready, true);

  console.log("BROWSER_NAVIGATION=PASS");

  report.webgl = await evaluate(`
    (() => {
      const canvas = document.getElementById("qa-canvas");

      const gl = canvas.getContext(
        "webgl2",
        { preserveDrawingBuffer: true }
      );

      if (!gl) {
        throw new Error("WEBGL2_UNAVAILABLE");
      }

      gl.clearColor(0.25, 0.5, 0.75, 1);
      gl.clear(gl.COLOR_BUFFER_BIT);

      const pixel = new Uint8Array(4);

      gl.readPixels(
        0, 0, 1, 1,
        gl.RGBA,
        gl.UNSIGNED_BYTE,
        pixel
      );

      return {
        version: gl.getParameter(gl.VERSION),
        renderer: gl.getParameter(gl.RENDERER),
        pixel: Array.from(pixel),
        error: gl.getError()
      };
    })()
  `);

  assert.match(report.webgl.version, /WebGL 2/i);
  assert.equal(report.webgl.error, 0);

  const expectedPixel = [64, 128, 191, 255];

  report.webgl.pixel.forEach((value, index) => {
    assert.ok(
      Math.abs(value - expectedPixel[index]) <= 1,
      `WEBGL_PIXEL_MISMATCH: ${index}`
    );
  });

  console.log("WEBGL2_CONTEXT=PASS");
  console.log("WEBGL2_PIXEL_READBACK=PASS");

  const screenshot = await request(
    "Page.captureScreenshot",
    {
      format: "png",
      fromSurface: true,
      captureBeyondViewport: false
    }
  );

  const png = Buffer.from(screenshot.data, "base64");

  assert.ok(png.length > 1000);

  assert.equal(
    png.subarray(0, 8).toString("hex"),
    "89504e470d0a1a0a"
  );

  assert.equal(
    png.subarray(12, 16).toString("ascii"),
    "IHDR"
  );

  const width = png.readUInt32BE(16);
  const height = png.readUInt32BE(20);

  assert.equal(width, 960);
  assert.equal(height, 540);

  const screenshotPath = join(
    evidenceDir,
    "browser-smoke.png"
  );

  await writeFile(
    screenshotPath,
    png,
    { flag: "wx" }
  );

  report.screenshot = {
    path: screenshotPath,
    width,
    height,
    bytes: png.length,
    sha256: createHash("sha256")
      .update(png)
      .digest("hex")
  };

  console.log("SCREENSHOT_CAPTURE=PASS");

  await cdp.request(
    "Target.closeTarget",
    { targetId }
  );

  assert.equal(report.runtimeErrors.length, 0);

  console.log("UNCAUGHT_BROWSER_ERRORS=0");

  report.verdict = "PASS";
} catch (error) {
  report.verdict = "FAIL";
  report.failure = String(error.message);

  console.error(report.failure);
} finally {
  if (browser) {
    try {
      report.cleanup = await browser.close();

      if (
        !report.cleanup.graceful ||
        report.cleanup.forced ||
        !report.cleanup.rootExited ||
        !report.cleanup.profileRemoved
      ) {
        throw new Error("GRACEFUL_CLEANUP_NOT_VERIFIED");
      }

      console.log("CHROME_GRACEFUL_SHUTDOWN=PASS");
      console.log("CHROME_PROFILE_CLEANUP=PASS");
    } catch (error) {
      report.verdict = "FAIL";

      report.failure = [
        report.failure,
        String(error.message)
      ].filter(Boolean).join("; ");
    }
  }

  report.finishedAtUtc = new Date().toISOString();

  const reportPath = join(
    evidenceDir,
    "browser-report.json"
  );

  await writeFile(
    reportPath,
    JSON.stringify(report, null, 2) + "\n",
    { flag: "wx" }
  );

  console.log(`BROWSER_REPORT=${reportPath}`);
  console.log(`BROWSER_SMOKE_VERDICT=${report.verdict}`);
}

if (report.verdict !== "PASS") {
  process.exitCode = 1;
}

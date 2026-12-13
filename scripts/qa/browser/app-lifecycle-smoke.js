import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import {
  launchApplicationContainer
} from "./app-lifecycle.js";

import {
  launchChrome
} from "./chrome-lifecycle.js";

const [imageId, executable, evidenceDir] =
  process.argv.slice(2);

if (!imageId || !executable || !evidenceDir) {
  throw new Error("APP_SMOKE_ARGUMENTS_REQUIRED");
}

await mkdir(evidenceDir);

const report = {
  schemaVersion: 1,
  suite: "isolated-application-lifecycle",
  verdict: "FAIL",
  startedAtUtc: new Date().toISOString(),
  imageId,
  positive: {},
  negative: {},
  failure: null
};

const fixture = `
const http = require('node:http');

const nonce = process.argv[1];

const server = http.createServer((req, res) => {
  res.setHeader('Cache-Control', 'no-store');

  if (req.url === '/ready') {
    res.writeHead(200, {
      'Content-Type': 'text/plain'
    });

    res.end(nonce);
    return;
  }

  if (req.url === '/') {
    res.writeHead(200, {
      'Content-Type': 'text/html; charset=utf-8',
      'Content-Security-Policy': "default-src 'self'; object-src 'none'"
    });

    res.end(
      '<!doctype html><html><head>' +
      '<title>LotusLearn QA Application</title>' +
      '</head><body>' +
      '<h1 id="qa-app-ready">LOTUSLEARN QA APP</h1>' +
      '</body></html>'
    );

    return;
  }

  res.writeHead(404);
  res.end();
});

server.listen(8080, '0.0.0.0');
`;

function createConfig(nonce, expected, timeout) {
  return {
    imageId,
    entrypoint: "node",
    command: ["-e", fixture, nonce],
    containerPort: 8080,
    readyPath: "/ready",
    readyBody: expected,
    readinessTimeoutMs: timeout
  };
}

async function positiveTest() {
  const nonce = randomUUID();

  let app = null;
  let browser = null;

  const cleanupErrors = [];

  try {
    app = await launchApplicationContainer(
      createConfig(nonce, nonce, 20000)
    );

    report.positive.application = {
      containerId: app.id,
      origin: app.origin,
      port: app.port,
      readinessVerified: app.readinessVerified
    };

    assert.equal(app.readinessVerified, true);

    console.log("APPLICATION_CONTAINER_STARTUP=PASS");
    console.log("DYNAMIC_LOOPBACK_BINDING=PASS");
    console.log("APPLICATION_READINESS=PASS");

    browser = await launchChrome({
      executable,
      evidenceDir
    });

    const cdp = browser.client;

    const { targetId } = await cdp.request(
      "Target.createTarget",
      { url: "about:blank" }
    );

    const { sessionId } = await cdp.request(
      "Target.attachToTarget",
      { targetId, flatten: true }
    );

    const errors = [];

    cdp.on("event", (event) => {
      if (
        event.sessionId === sessionId &&
        event.method === "Runtime.exceptionThrown"
      ) {
        errors.push(
          event.params?.exceptionDetails?.text ??
          "Runtime exception"
        );
      }
    });

    const request = (method, params = {}) =>
      cdp.request(method, params, { sessionId });

    await request("Page.enable");
    await request("Runtime.enable");

    const navigation = await request(
      "Page.navigate",
      { url: `${app.origin}/` }
    );

    assert.ok(!navigation.errorText);

    const deadline = Date.now() + 15000;

    let result = null;

    while (Date.now() < deadline) {
      try {
        const response = await request(
          "Runtime.evaluate",
          {
            expression: `
              (async () => {
                if (
                  document.readyState !== 'complete' ||
                  !document.getElementById('qa-app-ready')
                ) {
                  return null;
                }

                const ready = await fetch('/ready');

                return {
                  origin: location.origin,
                  title: document.title,
                  heading: document.getElementById(
                    'qa-app-ready'
                  ).textContent,
                  status: ready.status,
                  readinessToken: await ready.text()
                };
              })()
            `,
            awaitPromise: true,
            returnByValue: true
          }
        );

        if (response.exceptionDetails) {
          throw new Error(
            "APP_BROWSER_EVALUATION_FAILED"
          );
        }

        result = response.result.value;

        if (result) break;
      } catch (error) {
        if (
          !/context.*destroyed|cannot find context|target navigated/i
            .test(error.message)
        ) {
          throw error;
        }
      }

      await sleep(100);
    }

    assert.ok(result);
    assert.equal(result.origin, app.origin);
    assert.equal(result.title, "LotusLearn QA Application");
    assert.equal(result.heading, "LOTUSLEARN QA APP");
    assert.equal(result.status, 200);
    assert.equal(result.readinessToken, nonce);

    report.positive.browser = {
      origin: result.origin,
      title: result.title,
      heading: result.heading,
      readinessTokenMatched: true
    };

    await cdp.request(
      "Target.closeTarget",
      { targetId }
    );

    assert.equal(errors.length, 0);

    report.positive.runtimeErrors = errors;

    console.log("CHROME_TO_DOCKER_NAVIGATION=PASS");
    console.log("BROWSER_SAME_ORIGIN_FETCH=PASS");
    console.log("APPLICATION_RUNTIME_ERRORS=0");

  } finally {
    if (browser) {
      try {
        const cleanup = await browser.close();

        report.positive.browserCleanup = cleanup;

        assert.equal(cleanup.graceful, true);
        assert.equal(cleanup.forced, false);
        assert.equal(cleanup.rootExited, true);
        assert.equal(cleanup.profileRemoved, true);

        console.log("APP_BROWSER_CLEANUP=PASS");
      } catch (error) {
        cleanupErrors.push(error);
      }
    }

    if (app) {
      try {
        const cleanup = await app.close();

        report.positive.containerCleanup = cleanup;

        assert.equal(cleanup.verified, true);
        assert.equal(cleanup.containerRemoved, true);

        console.log("APP_CONTAINER_CLEANUP=PASS");
      } catch (error) {
        cleanupErrors.push(error);
      }
    }

    if (cleanupErrors.length) {
      throw new AggregateError(
        cleanupErrors,
        "APP_POSITIVE_TEST_CLEANUP_FAILED"
      );
    }
  }
}

async function negativeTest() {
  const nonce = randomUUID();

  let caught = null;
  let unexpectedApp = null;

  try {
    unexpectedApp = await launchApplicationContainer(
      createConfig(
        nonce,
        "intentional-readiness-mismatch",
        8000
      )
    );
  } catch (error) {
    caught = error;
  } finally {
    if (unexpectedApp) {
      await unexpectedApp.close();
    }
  }

  assert.ok(caught, "EXPECTED_READINESS_FAILURE_MISSING");

  assert.equal(
    caught.message,
    "APP_READINESS_TIMEOUT"
  );

  assert.ok(
    caught.readiness?.mismatches > 0,
    "NO_REAL_READINESS_RESPONSE_OBSERVED"
  );

  assert.equal(caught.cleanup?.verified, true);
  assert.equal(caught.cleanup?.containerRemoved, true);

  report.negative = {
    expectedFailure: "APP_READINESS_TIMEOUT",
    failureObserved: true,
    readinessMismatches: caught.readiness.mismatches,
    cleanup: caught.cleanup
  };

  console.log("INCORRECT_READINESS_REJECTED=PASS");
  console.log("FAILED_STARTUP_CLEANUP=PASS");
}

try {
  await positiveTest();
  await negativeTest();

  report.verdict = "PASS";
} catch (error) {
  report.verdict = "FAIL";
  report.failure = String(error.message);

  console.error(report.failure);
} finally {
  report.finishedAtUtc = new Date().toISOString();

  await writeFile(
    join(evidenceDir, "app-report.json"),
    JSON.stringify(report, null, 2) + "\n",
    { flag: "wx" }
  );

  console.log(`APP_LIFECYCLE_VERDICT=${report.verdict}`);
}

if (report.verdict !== "PASS") {
  process.exitCode = 1;
}

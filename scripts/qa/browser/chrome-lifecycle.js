import { spawn } from "node:child_process";

import {
  openSync,
  closeSync,
  existsSync
} from "node:fs";

import {
  mkdtemp,
  readFile,
  rm,
  stat
} from "node:fs/promises";

import { tmpdir } from "node:os";
import { join, isAbsolute } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

import { CdpClient } from "./cdp-client.js";

async function waitForExit(isExited, timeoutMs) {
  const deadline = Date.now() + timeoutMs;

  while (Date.now() < deadline) {
    if (isExited()) return true;
    await sleep(100);
  }

  return Boolean(isExited());
}

export async function launchChrome({
  executable,
  evidenceDir,
  startupTimeoutMs = 30000
}) {
  if (
    !isAbsolute(executable) ||
    !(await stat(executable)).isFile()
  ) {
    throw new Error("CHROME_EXECUTABLE_INVALID");
  }

  const profile = await mkdtemp(
    join(tmpdir(), "llqa-chrome-profile-")
  );

  let child = null;
  let client = null;
  let spawnError = null;
  let cleanupPromise = null;
  let graceful = false;
  let forced = false;

  const isExited = () =>
    !child ||
    child.exitCode !== null ||
    child.signalCode !== null ||
    Boolean(spawnError && !child.pid);

  function close() {
    if (cleanupPromise) return cleanupPromise;

    const attempt = (async () => {

      try {
        if (child && !isExited() && client && !forced) {
          try {
            await client.request(
              "Browser.close",
              {},
              { timeoutMs: 2000 }
            );
          } catch {
            // Browser.close may disconnect before replying.
          }

          graceful = await waitForExit(isExited, 7000);
        }

        if (child && !isExited()) {
          forced = true;
          child.kill();

          if (!(await waitForExit(isExited, 7000))) {
            throw new Error(
              `CHROME_EXIT_NOT_VERIFIED: ${profile}`
            );
          }
        }

        if (!isExited()) {
          throw new Error("CHROME_STILL_RUNNING");
        }
      } finally {
        client?.dispose();
      }

      await rm(profile, {
        recursive: true,
        force: true,
        maxRetries: 10,
        retryDelay: 200
      });

      if (existsSync(profile)) {
        throw new Error("CHROME_PROFILE_CLEANUP_FAILED");
      }

      return {
        graceful,
        forced,
        rootExited: true,
        profileRemoved: true
      };
    })();

    cleanupPromise = attempt;
    // Retry a failed cleanup without erasing shutdown evidence.
    void attempt.catch(() => {
      if (cleanupPromise === attempt) cleanupPromise = null;
    });
    return attempt;
  }

  try {
    const args = [
      "--headless",
      "--remote-debugging-address=127.0.0.1",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "--no-first-run",
      "--no-default-browser-check",
      "--disable-background-networking",
      "--disable-extensions",
      "--disable-sync",
      "--disable-component-update",
      "--window-size=960,540",
      "--use-gl=angle",
      "--use-angle=swiftshader",
      "--enable-unsafe-swiftshader",
      "about:blank"
    ];

    let stdout;
    let stderr;

    try {
      stdout = openSync(
        join(evidenceDir, "chrome.stdout.log"),
        "wx"
      );

      stderr = openSync(
        join(evidenceDir, "chrome.stderr.log"),
        "wx"
      );

      child = spawn(executable, args, {
        windowsHide: true,
        stdio: ["ignore", stdout, stderr]
      });

      child.once("error", (error) => {
        spawnError = error;
      });
    } finally {
      if (stdout !== undefined) closeSync(stdout);
      if (stderr !== undefined) closeSync(stderr);
    }

    const activePortPath = join(
      profile,
      "DevToolsActivePort"
    );

    const deadline = Date.now() + startupTimeoutMs;

    let port = null;
    let browserPath = null;

    while (Date.now() < deadline) {
      if (spawnError) throw spawnError;

      if (isExited()) {
        throw new Error("CHROME_EXITED_DURING_STARTUP");
      }

      try {
        const text = await readFile(
          activePortPath,
          "utf8"
        );

        const [portText, pathText] =
          text.trim().split(/\r?\n/);

        if (
          /^\d+$/.test(portText) &&
          Number(portText) > 0 &&
          Number(portText) <= 65535 &&
          /^\/devtools\/browser\/[a-zA-Z0-9-]+$/.test(
            pathText ?? ""
          )
        ) {
          port = Number(portText);
          browserPath = pathText;
          break;
        }
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }

      await sleep(100);
    }

    if (!port || !browserPath) {
      throw new Error("DEVTOOLS_ACTIVE_PORT_TIMEOUT");
    }

    const endpoint = `http://127.0.0.1:${port}`;

    const response = await fetch(
      `${endpoint}/json/version`,
      {
        signal: AbortSignal.timeout(5000),
        redirect: "error"
      }
    );

    if (!response.ok) {
      throw new Error("DEVTOOLS_VERSION_QUERY_FAILED");
    }

    const version = await response.json();

    const expectedWs =
      `ws://127.0.0.1:${port}${browserPath}`;

    if (version.webSocketDebuggerUrl !== expectedWs) {
      throw new Error("DEVTOOLS_ENDPOINT_MISMATCH");
    }

    client = await CdpClient.connect(expectedWs);

    const browserVersion = await client.request(
      "Browser.getVersion"
    );

    return {
      client,
      port,
      profile,
      pid: child.pid,
      browserVersion,
      close
    };
  } catch (error) {
    try {
      await close();
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        `CHROME_STARTUP_AND_CLEANUP_FAILED: ${profile}`
      );
    }

    throw error;
  }
}

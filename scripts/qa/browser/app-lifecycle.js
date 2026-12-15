import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { randomUUID } from "node:crypto";
import { setTimeout as sleep } from "node:timers/promises";

const execute = promisify(execFile);
const sessionLabel = "org.lotuslearn.qa.app-session";

async function docker(args) {
  const result = await execute("docker", args, {
    windowsHide: true,
    timeout: 60000,
    maxBuffer: 4 * 1024 * 1024
  });

  return result.stdout.trim();
}

async function inspect(id) {
  const result = JSON.parse(
    await docker(["inspect", "--type", "container", id])
  );

  if (!Array.isArray(result) || result.length !== 1) {
    throw new Error("APP_INSPECT_RESPONSE_INVALID");
  }

  return result[0];
}

export async function launchApplicationContainer({
  imageId,
  entrypoint,
  command,
  containerPort,
  readyPath,
  readyBody,
  readinessTimeoutMs = 20000
}) {
  if (!/^sha256:[a-f0-9]{64}$/.test(imageId)) {
    throw new Error("APP_IMAGE_ID_INVALID");
  }

  if (
    !entrypoint ||
    !Array.isArray(command) ||
    command.some((arg) => typeof arg !== "string") ||
    !Number.isInteger(containerPort) ||
    containerPort < 1 ||
    containerPort > 65535 ||
    !/^\/[a-zA-Z0-9_/-]*$/.test(readyPath) ||
    typeof readyBody !== "string" ||
    !Number.isFinite(readinessTimeoutMs) ||
    readinessTimeoutMs <= 0
  ) {
    throw new Error("APP_CONFIGURATION_INVALID");
  }

  const session = randomUUID().replaceAll("-", "");
  const name = `llqa-app-${session}`;

  const label = `${sessionLabel}=${session}`;
  const portKey = `${containerPort}/tcp`;

  let id = null;
  let cleanupPromise = null;

  async function ownedContainers() {
    const output = await docker([
      "ps", "-a", "--no-trunc",
      "--filter", `label=${label}`,
      "--format", "{{.ID}}"
    ]);

    return output
      ? output.split(/\r?\n/).filter(Boolean)
      : [];
  }

  async function verifyOwnership(containerId) {
    const info = await inspect(containerId);

    if (
      info.Id !== containerId ||
      info.Name !== `/${name}` ||
      info.Config?.Labels?.[sessionLabel] !== session
    ) {
      throw new Error("APP_CONTAINER_OWNERSHIP_MISMATCH");
    }

    return info;
  }

  async function cleanupInventory() {
    const owned = await ownedContainers();

    if (owned.length > 1) {
      throw new Error("APP_MULTIPLE_OWNED_CONTAINERS");
    }

    for (const containerId of owned) {
      if (!/^[a-f0-9]{64}$/.test(containerId)) {
        throw new Error("APP_CONTAINER_ID_INVALID");
      }
      if (id && id !== containerId) {
        throw new Error("APP_CONTAINER_ID_MISMATCH");
      }
    }

    // Independently correlate the exact name and any known full ID.
    // Do not trust an empty label-filtered listing by itself.
    const output = await docker([
      "ps", "-a", "--no-trunc", "--format", "{{.ID}}|{{.Names}}"
    ]);
    const correlated = [];
    for (const line of output ? output.split(/\r?\n/) : []) {
      const fields = line.split("|");
      if (fields.length !== 2 || !/^[a-f0-9]{64}$/.test(fields[0]) || !fields[1]) {
        throw new Error("APP_CLEANUP_INVENTORY_INVALID");
      }
      const [containerId, containerName] = fields;
      if (containerId === id || containerName === name) {
        if (containerName !== name || (id && id !== containerId)) {
          throw new Error("APP_CONTAINER_IDENTITY_CONFLICT");
        }
        correlated.push(containerId);
      }
    }
    if (correlated.length > 1) {
      throw new Error("APP_CONTAINER_IDENTITY_CONFLICT");
    }
    if (owned.length !== correlated.length || owned.some((value, i) => value !== correlated[i])) {
      throw new Error("APP_CLEANUP_INVENTORY_MISMATCH");
    }
    return owned;
  }

  function close() {
    if (cleanupPromise) return cleanupPromise;

    const attempt = (async () => {
      const owned = await cleanupInventory();
      for (const containerId of owned) {
        await verifyOwnership(containerId);
        id = containerId;
        await docker(["rm", "--force", "--volumes", containerId]);
      }

      if ((await cleanupInventory()).length !== 0) {
        throw new Error("APP_CONTAINER_CLEANUP_FAILED");
      }

      return {
        session,
        containerRemoved: true,
        verified: true
      };
    })();

    cleanupPromise = attempt;
    // Coalesce concurrent callers, but do not cache a failed attempt forever.
    void attempt.catch(() => {
      if (cleanupPromise === attempt) cleanupPromise = null;
    });
    return attempt;
  }

  try {
    const createdId = await docker([
      "create",
      "--pull=never",
      "--name", name,
      "--label", label,
      "--network", "bridge",
      "--publish", `127.0.0.1::${containerPort}`,
      "--entrypoint", entrypoint,
      imageId,
      ...command
    ]);

    if (!/^[a-f0-9]{64}$/.test(createdId)) {
      throw new Error("APP_CONTAINER_CREATION_INVALID");
    }
    id = createdId;

    await verifyOwnership(id);

    await docker(["start", id]);

    const info = await verifyOwnership(id);

    if (!info.State?.Running) {
      throw new Error("APP_CONTAINER_NOT_RUNNING");
    }

    const ports = info.NetworkSettings?.Ports ?? {};

    const published = Object.entries(ports)
      .filter(([, value]) => Array.isArray(value) && value.length);

    if (
      published.length !== 1 ||
      published[0][0] !== portKey
    ) {
      throw new Error("APP_PUBLISHED_PORT_SCOPE_INVALID");
    }

    const bindings = ports[portKey];

    if (
      bindings.length !== 1 ||
      bindings[0].HostIp !== "127.0.0.1" ||
      !/^\d+$/.test(bindings[0].HostPort)
    ) {
      throw new Error("APP_LOOPBACK_BINDING_INVALID");
    }

    const port = Number(bindings[0].HostPort);

    if (port < 1 || port > 65535) {
      throw new Error("APP_HOST_PORT_INVALID");
    }

    const origin = `http://127.0.0.1:${port}`;
    const deadline = Date.now() + readinessTimeoutMs;

    let mismatches = 0;

    while (Date.now() < deadline) {
      try {
        const remaining = Math.max(
          1, deadline - Date.now()
        );

        const response = await fetch(
          `${origin}${readyPath}`,
          {
            redirect: "error",
            signal: AbortSignal.timeout(
              Math.min(2000, remaining)
            )
          }
        );

        const body = await response.text();

        if (response.status === 200) {
          if (body === readyBody) {
            return {
              id,
              name,
              session,
              origin,
              port,
              containerPort,
              readinessVerified: true,
              close
            };
          }

          mismatches++;
        }
      } catch {
        // Startup may temporarily reject connections.
      }

      await sleep(100);
    }

    const error = new Error("APP_READINESS_TIMEOUT");

    error.readiness = { mismatches };

    throw error;
  } catch (error) {
    try {
      error.cleanup = await close();
    } catch (cleanupError) {
      throw new AggregateError(
        [error, cleanupError],
        `APP_STARTUP_AND_CLEANUP_FAILED: ${name}`
      );
    }

    throw error;
  }
}

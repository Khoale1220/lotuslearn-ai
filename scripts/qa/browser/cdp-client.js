import { EventEmitter } from "node:events";

export class CdpClient extends EventEmitter {
  constructor(socket) {
    super();

    this.socket = socket;
    this.nextId = 1;
    this.pending = new Map();
    this.closed = false;

    socket.addEventListener("message", (event) => {
      if (this.closed) return;

      let message;

      try {
        message = JSON.parse(event.data);
      } catch {
        this.dispose("CDP_INVALID_JSON");
        return;
      }

      const isRecord = value =>
        value !== null && typeof value === "object" && !Array.isArray(value);

      if (!isRecord(message)) {
        this.dispose("CDP_INVALID_MESSAGE");
        return;
      }

      if (Object.hasOwn(message, "id")) {
        if (!Number.isSafeInteger(message.id) || message.id <= 0) {
          this.dispose("CDP_INVALID_MESSAGE");
          return;
        }

        const pending = this.pending.get(message.id);

        if (!pending) return;

        // Missing sessionId remains compatible with existing transport fixtures.
        // An explicitly conflicting sessionId must never resolve a request.
        if (Object.hasOwn(message, "sessionId") &&
            message.sessionId !== pending.sessionId) {
          this.dispose("CDP_SESSION_MISMATCH");
          return;
        }

        const hasResult = Object.hasOwn(message, "result");
        const hasError = Object.hasOwn(message, "error");

        if (hasResult === hasError ||
            Object.hasOwn(message, "method") ||
            (hasResult && !isRecord(message.result)) ||
            (hasError && (!isRecord(message.error) ||
                          typeof message.error.message !== "string"))) {
          this.dispose("CDP_INVALID_MESSAGE");
          return;
        }

        this.pending.delete(message.id);
        clearTimeout(pending.timer);

        if (message.error) {
          pending.reject(
            new Error(
              `CDP_PROTOCOL_ERROR: ${pending.method}: ${message.error.message}`
            )
          );
        } else {
          pending.resolve(message.result ?? {});
        }

        return;
      }

      if (typeof message.method === "string" && message.method.length > 0 &&
          !Object.hasOwn(message, "result") && !Object.hasOwn(message, "error")) {
        this.emit("event", message);
        return;
      }

      this.dispose("CDP_INVALID_MESSAGE");
    });

    socket.addEventListener("close", () => {
      this.failPending("CDP_CONNECTION_CLOSED");
    });

    socket.addEventListener("error", () => {
      this.dispose("CDP_SOCKET_ERROR");
    });
  }

  static async connect(url, timeoutMs = 10000) {
    const socket = new WebSocket(url);

    try {
      await new Promise((resolve, reject) => {
        const finish = (error) => {
          clearTimeout(timer);

          socket.removeEventListener("open", onOpen);
          socket.removeEventListener("error", onError);
          socket.removeEventListener("close", onClose);

          if (error) reject(error);
          else resolve();
        };

        const onOpen = () => finish();
        const onError = () =>
          finish(new Error("CDP_CONNECTION_FAILED"));

        const onClose = () =>
          finish(new Error("CDP_CONNECTION_CLOSED"));

        const timer = setTimeout(
          () => finish(new Error("CDP_CONNECT_TIMEOUT")),
          timeoutMs
        );

        socket.addEventListener("open", onOpen);
        socket.addEventListener("error", onError);
        socket.addEventListener("close", onClose);
      });

      return new CdpClient(socket);
    } catch (error) {
      if (socket.readyState < 2) socket.close();
      throw error;
    }
  }

  request(
    method,
    params = {},
    { sessionId, timeoutMs = 10000 } = {}
  ) {
    if (this.closed || this.socket.readyState !== 1) {
      return Promise.reject(
        new Error("CDP_CONNECTION_CLOSED")
      );
    }

    if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
      return Promise.reject(
        new Error("CDP_INVALID_TIMEOUT")
      );
    }

    const id = this.nextId++;

    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`CDP_REQUEST_TIMEOUT: ${method}`));
      }, timeoutMs);

      this.pending.set(id, {
        method,
        sessionId: sessionId || undefined,
        resolve,
        reject,
        timer
      });

      const message = { id, method, params };

      if (sessionId) {
        message.sessionId = sessionId;
      }

      try {
        this.socket.send(JSON.stringify(message));
      } catch (error) {
        clearTimeout(timer);
        this.pending.delete(id);
        reject(error);
      }
    });
  }

  failPending(reason) {
    this.closed = true;

    for (const pending of this.pending.values()) {
      clearTimeout(pending.timer);
      pending.reject(new Error(reason));
    }

    this.pending.clear();
  }

  dispose(reason = "CDP_CLIENT_DISPOSED") {
    this.failPending(reason);

    if (this.socket.readyState < 2) {
      this.socket.close();
    }
  }
}

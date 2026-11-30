export function prepareEliteClassroomShaders(renderer, scene, camera) {
  if (
    typeof renderer.compileAsync !== "function" ||
    renderer.extensions?.has?.("KHR_parallel_shader_compile") !== true
  ) return undefined;

  return renderer.compileAsync(scene, camera);
}

export function createEliteClassroomStartup({
  requestFrame, cancelFrame, setTimer, clearTimer,
  prepare, activate, onError, timeoutMs = 15000
}) {
  let phase = "idle";
  let frame = null;
  let timer = null;

  function clearWatchdog() {
    if (timer !== null) clearTimer(timer);
    timer = null;
  }

  function fail(error) {
    if (phase !== "preparing") return;

    phase = "failed";
    clearWatchdog();
    onError(error);
  }

  function start() {
    if (phase !== "idle") return false;

    phase = "preparing";

    frame = requestFrame(() => {
      frame = null;

      if (phase !== "preparing") return;

      timer = setTimer(() => {
        fail(new Error("Classroom shader preparation timed out."));
      }, timeoutMs);

      Promise.resolve()
        .then(() => {
          if (phase === "preparing") return prepare();
          return undefined;
        })
        .then(() => {
          if (phase !== "preparing") return;

          clearWatchdog();
          activate();

          if (phase === "preparing") phase = "ready";
        })
        .catch(fail);
    });

    return true;
  }

  function cancel() {
    if (phase === "disposed") return;

    phase = "disposed";

    if (frame !== null) cancelFrame(frame);

    frame = null;
    clearWatchdog();
  }

  return Object.freeze({
    start,
    cancel,
    getPhase: () => phase
  });
}

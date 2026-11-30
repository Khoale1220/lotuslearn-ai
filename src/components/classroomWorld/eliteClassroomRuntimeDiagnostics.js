import {
  auditSceneGraph,
  snapshotRendererInfo,
  summarizeFrameTimes
} from "./classroomRuntimeObservabilityV7.js";

import {
  createClassroomRuntimeAcceptanceBridgeV56
} from "./classroomRuntimeAcceptanceBridgeV56.js";

import {
  createEliteInputTrace
} from "./eliteClassroomInputTrace.js";

const CAPACITY = 240;

const ALLOWED_TYPES = [
  "student",
  "window-shade",
  "door",
  "headphone"
];

export function isEliteRuntimeDiagnosticsEnabled(location) {
  return [
    "localhost", "127.0.0.1", "[::1]", "::1"
  ].includes(location?.hostname) &&
    new URLSearchParams(location.search)
      .get("cwDiagnostics") === "1";
}

function projectScene(scene) {
  const audit = auditSceneGraph(scene);

  const counts = Object.fromEntries(
    ALLOWED_TYPES.map(type => [
      type,
      audit.interactionTypeCounts[type] ?? 0
    ])
  );

  counts.other = Object.entries(audit.interactionTypeCounts)
    .filter(([type]) => !ALLOWED_TYPES.includes(type))
    .reduce((sum, [, count]) => sum + count, 0);

  return Object.freeze({
    objectCount: audit.objectCount,
    visibleObjectCount: audit.visibleObjectCount,
    meshCount: audit.meshCount,
    interactiveObjectCount: audit.interactiveObjectCount,
    unnamedInteractiveCount: audit.unnamedInteractiveCount,
    invalidTransformCount: audit.invalidTransformCount,
    interactionTypeCounts: Object.freeze(counts)
  });
}

export function createEliteClassroomRuntimeDiagnostics({
  enabled = false,
  target,
  renderer,
  scene,
  readInteractionState,
  traceEnabled = false,
  readTraceState,
  now = () => globalThis.performance.now(),
  createEvent = (name, detail) =>
    new CustomEvent(name, { detail })
} = {}) {
  if (!enabled) return null;

  if (
    !renderer?.info ||
    typeof scene?.traverse !== "function" ||
    typeof readInteractionState !== "function" ||
    typeof now !== "function"
  ) {
    throw new TypeError("Invalid diagnostic dependencies");
  }

  const samples = [];

  const inputTrace = traceEnabled
    ? createEliteInputTrace({ readState: readTraceState })
    : null;

  let previous = null;
  let frameCount = 0;
  let samplingErrors = 0;
  let disposed = false;

  function observeFrame() {
    if (disposed) return;

    frameCount++;

    if (inputTrace && (frameCount === 1 || frameCount % 15 === 0)) {
      inputTrace.record("checkpoint");
    }

    try {
      const timestamp = now();

      if (
        !Number.isFinite(timestamp) ||
        (previous !== null && timestamp <= previous)
      ) {
        samplingErrors++;
        previous = null;
        return;
      }

      if (previous !== null) {
        const interval = timestamp - previous;

        if (Number.isFinite(interval)) {
          samples.push(interval);

          if (samples.length > CAPACITY) {
            samples.shift();
          }
        } else {
          samplingErrors++;
        }
      }

      previous = timestamp;
    } catch {
      samplingErrors++;
      previous = null;
    }
  }

  function readRuntimeSnapshot() {
    if (disposed) return null;

    let rendererEvidence = null;
    let sceneEvidence = null;

    try {
      rendererEvidence = Object.freeze(
        snapshotRendererInfo(renderer)
      );
    } catch {
      // Unavailable evidence stays null.
    }

    try {
      sceneEvidence = projectScene(scene);
    } catch {
      // Unavailable evidence stays null.
    }

    return Object.freeze({
      version: "CW06_ELITE_RUNTIME_DIAGNOSTICS_V1",
      frameCount,

      frameTiming: Object.freeze(
        summarizeFrameTimes(samples)
      ),

      sampleCapacity: CAPACITY,
      samplingErrors,
      renderer: rendererEvidence,
      scene: sceneEvidence,

      snapshotError:
        rendererEvidence === null ||
        sceneEvidence === null,

      timingSource: "post-render-wall-time",
      gpuFrameTimeMeasured: false,
      inputTrace: inputTrace?.snapshot() ?? null
    });
  }

  function readInteractionSnapshot() {
    try {
      const state = readInteractionState();

      const pointerLocked =
        state?.pointerLocked === true;

      const inspecting =
        state?.inspecting === true;

      return {
        mode: inspecting
          ? "INSPECTING_STUDENT"
          : pointerLocked
            ? "PLAYING_LOCKED"
            : "PLAYING_UNLOCKED",

        gameplayActive:
          pointerLocked && !inspecting,

        pointerLocked
      };
    } catch {
      return {
        mode: null,
        gameplayActive: false,
        pointerLocked: false
      };
    }
  }

  const bridge =
    createClassroomRuntimeAcceptanceBridgeV56({
      target,
      readRuntimeSnapshot,
      readInteractionSnapshot,
      createEvent
    });

  function dispose() {
    if (disposed) return;

    disposed = true;
    bridge.dispose();
    inputTrace?.dispose();
    samples.length = 0;
    previous = null;
  }

  return Object.freeze({
    observeFrame,
    readRuntimeSnapshot,

    recordTransition(kind, code = null) {
      return inputTrace?.record(kind, code) ?? false;
    },

    dispose
  });
}

import { useEffect, useRef, useState } from "react";
import {
  createEliteClassroomStartup,
  prepareEliteClassroomShaders
} from "./eliteClassroomStartupRetro07.js";
import * as THREE from "three";
import { createEliteClassroomHeadphoneInteraction } from "./eliteClassroomHeadphoneInteraction.js";
import { createEliteClassroomDoorInteraction } from "./eliteClassroomDoorInteraction.js";
import { createEliteClassroomExteriorLife } from "./eliteClassroomExteriorLife.js";
import { createEliteClassroomInteriorFidelity } from "./eliteClassroomInteriorFidelity.js";
import { getEliteClassroomPalette } from "./eliteClassroomVisualPalette.js";
import { ALLOWED_FIELDS } from "./studentIntelligenceContract.js";
import {
  formatStudentHudLabel,
  formatStudentHudValue
} from "./classroomStudentHudPresentation.js";
import {
  captureTeacherInterventionFeedbackTargetV53,
  createClassroomInterventionFeedbackV53
} from "./classroomInterventionFeedbackV53.js";
import "./classroomWorld.css";
import { PointerLockControls } from "three/addons/controls/PointerLockControls.js";
import {
  createEliteClassroomRuntimePreview,
  createEliteStudentRosterController,
  pickEliteStudent,
  getEliteMovementBounds
} from "./eliteClassroomRuntimePreview.js";
import {
  createEliteDeskObstacles,
  createEliteChairObstacles
} from "./eliteClassroomDeskObstacles.js";
import { ELITE_TEACHER_DESK } from "./eliteClassroomFurnitureV1.js";
import { createThreeCameraMovementInput } from "./threeCameraInputBridge.js";
import { createEliteCameraRelativeVelocity } from "./eliteClassroomCameraRelativeVelocity.js";
import { stepPlayerLocomotion, resolveVelocityAfterCollision } from "./playerLocomotion.js";
import { resolvePlayerCollision } from "./playerCollision.js";
import { createEliteClassroomOceanSurfaceV1 } from "./eliteClassroomOceanSurfaceV1.js";
import { createEliteClassroomSkyEnvironmentV1 } from "./eliteClassroomSkyEnvironmentV1.js";
import {
  getEliteHdVisualV2RenderSize,
  getElitePreviewRenderSize,
  getEliteRetroRenderSize,
  getEliteRenderProfile
} from "./eliteClassroomRenderBudgetE4.js";
import { createEliteClassroomHdVisualV2 } from "./eliteClassroomHdVisualV2.js";
import { createEliteLessonBoardV1, resolveEliteLessonBoardTitle, isEliteLessonBoardEnabled } from "./eliteClassroomLessonBoardV1.js";
import { createEliteClassroomVisualDetailsE5 } from "./eliteClassroomVisualDetailsE5.js";
import { createEliteClassroomWallClock } from "./eliteClassroomWallClock.js";
import {
  createEliteClassroomRuntimeDiagnostics,
  isEliteRuntimeDiagnosticsEnabled
} from "./eliteClassroomRuntimeDiagnostics.js";

// Isolated from the live ClassroomWorld runtime.
function createStudentHudRows(student) {
  if (!student) {
    return [];
  }

  return ALLOWED_FIELDS
    .filter(
      (field) =>
        field !== "studentKey" &&
        field !== "safeLabel"
    )
    .map((field) => ({
      field,
      label: formatStudentHudLabel(field),
      value: formatStudentHudValue(student[field], field)
    }));
}
export default function EliteClassroomPreviewWorld({
  intelligenceStore = null,
  lessonTitle = null,
  lessonBoardTitle = null,
  onTeacherIntervention = null,
  teacherInterventionStatus = null
} = {}) {
  const mountRef = useRef(null);
  const controlsRef = useRef(null);
  const lessonBoardRef = useRef(null);
  const rosterControllerRef = useRef(null);
  const intelligenceStoreRef = useRef(null);
  const selectedKeyRef = useRef(null);
  const submissionRef = useRef(false);
  const [locked, setLocked] = useState(false);
  const [startupReady, setStartupReady] = useState(false);
  const [error, setError] = useState("");
  const [rosterStatus, setRosterStatus] = useState("No analysis data loaded.");
  const [doorStatus, setDoorStatus] = useState("closed");
  const [headphoneStatus, setHeadphoneStatus] = useState("unavailable");
  const [shadePhaseCode, setShadePhaseCode] = useState(0);

  const phaseLabels = [
    "OPEN", "OPENING", "CLOSED", "CLOSING", "PARTIAL"
  ];

  const shadeStatus = [0, 1, 2].map(index =>
    (index + 1) + " " +
    phaseLabels[
      Math.floor(shadePhaseCode / Math.pow(5, index)) % 5
    ]
  ).join(" / ");

  const [selectedStudentKey, setSelectedStudentKey] = useState(null);
  const [feedbackTarget, setFeedbackTarget] = useState(null);
  const [interventionError, setInterventionError] = useState("");

  let selectedStudent = null;

  try {
    if (
      selectedStudentKey &&
      intelligenceStore?.has?.(selectedStudentKey)
    ) {
      const record = intelligenceStore.requireStudent(selectedStudentKey);

      if (record?.studentKey === selectedStudentKey) {
        selectedStudent = record;
      }
    }
  } catch {
    selectedStudent = null;
  }

  const rows = createStudentHudRows(selectedStudent);

  const interventionFeedback = feedbackTarget
    ? createClassroomInterventionFeedbackV53({
        status: teacherInterventionStatus,
        selectedStudent,
        target: feedbackTarget
      })
    : null;

  const pending = teacherInterventionStatus?.phase === "pending";

  useEffect(() => {
    if (teacherInterventionStatus?.phase !== "pending") {
      submissionRef.current = false;
    }
  }, [teacherInterventionStatus]);

  function closeStudentHud() {
    selectedKeyRef.current = null;
    setSelectedStudentKey(null);
    setFeedbackTarget(null);
    setInterventionError("");
  }

  function applySelectedIntervention() {
    if (
      !selectedStudent ||
      pending ||
      submissionRef.current ||
      selectedKeyRef.current !== selectedStudent.studentKey ||
      intelligenceStoreRef.current !== intelligenceStore ||
      typeof onTeacherIntervention !== "function"
    ) {
      return;
    }

    submissionRef.current = true;
    setInterventionError("");

    setFeedbackTarget(
      captureTeacherInterventionFeedbackTargetV53(selectedStudent)
    );

    try {
      onTeacherIntervention(Object.freeze({
        studentKey: selectedStudent.studentKey,
        actionType: "probe_understanding"
      }));
    } catch {
      submissionRef.current = false;
      setFeedbackTarget(null);
      setInterventionError("Intervention could not be submitted.");
    }
  }



  useEffect(() => {
    const host = mountRef.current;
    if (!host) return undefined;

    setStartupReady(false);
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0xa8d0e4);
    scene.fog = new THREE.Fog(0xa8d0e4, 65, 170);

    const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 250);
    camera.position.set(1.025, 1.65, 3.55);
    camera.lookAt(1.025, 1.45, -2);

    const direction = new THREE.Vector3();
    const keys = new Set();
    const interactiveMeshes = [];
    const frameTimer = new THREE.Timer();
    const bounds = getEliteMovementBounds();
    const t = ELITE_TEACHER_DESK;

    const obstacles = [
      ...createEliteDeskObstacles([]),
      ...createEliteChairObstacles(),
      {
        minX: t.x - t.width / 2,
        maxX: t.x + t.width / 2,
        minZ: t.z - t.depth / 2,
        maxZ: t.z + t.depth / 2
      }
    ];

    let renderer, controls, preview, light, ocean, sky, details, observer;
    let studentRoster;
    let interiorFidelity;
    let exteriorLife;
    let doorInteraction;
    let headphoneInteraction;
    let wallClock;
    let hdVisualV2;
    let runtimeDiagnostics = null;
    let lastShadePhaseCode = -1;

    function syncShadePhase() {
      if (!details) return;

      const next = details.getShadePhaseCode();

      if (next !== lastShadePhaseCode) {
        lastShadePhaseCode = next;
        setShadePhaseCode(next);
      }
    }
    let frame = null;
    let startup;
    let velocity = { x: 0, z: 0 };
    const cameraRelativeVelocity = createEliteCameraRelativeVelocity();


    const onKeyDown = (e) => {
      if (e.code === "Escape" && selectedKeyRef.current) {
        selectedKeyRef.current = null;
        setSelectedStudentKey(null);
        setFeedbackTarget(null);
        setInterventionError("");
        keys.clear();
        runtimeDiagnostics?.recordTransition("inspection-dismissed");
        return;
      }

      if (
        e.code === "KeyE" &&
        !e.repeat &&
        controls?.isLocked &&
        !selectedKeyRef.current
      ) {
        e.preventDefault();

        const doorAction = doorInteraction?.toggleFromCamera(camera);
        if (doorAction) {
          setDoorStatus(doorAction);
          runtimeDiagnostics?.recordTransition("door-interaction");
          return;
        }

        const headphoneAction = headphoneInteraction?.toggleFromCamera(camera);
        if (headphoneAction) {
          setHeadphoneStatus(headphoneAction);
          runtimeDiagnostics?.recordTransition("headphone-interaction");
          return;
        }

        const studentKey = pickEliteStudent({
          scene,
          camera,
          interactiveMeshes
        });

        const store = intelligenceStoreRef.current;

        if (studentKey && store?.has?.(studentKey)) {
          selectedKeyRef.current = studentKey;
          setSelectedStudentKey(studentKey);
          setFeedbackTarget(null);
          setInterventionError("");

          keys.clear();
          velocity = { x: 0, z: 0 };
          cameraRelativeVelocity.reset();

          runtimeDiagnostics?.recordTransition("student-inspect");
          controls.unlock();
        } else {
          runtimeDiagnostics?.recordTransition("interaction-miss");
        }

        return;
      }

      if (selectedKeyRef.current) return;
      if (controls?.isLocked && /^Digit[123]$/.test(e.code)) {
        if (!e.repeat) {
          details?.requestShadeToggle(
            Number(e.code.slice(-1)) - 1,
            {
              reducedMotion:
                window.matchMedia?.(
                  "(prefers-reduced-motion: reduce)"
                )?.matches === true
            }
          );
          if (details) {
            runtimeDiagnostics?.recordTransition("shade-request", e.code);
          }
        }
        e.preventDefault();
        return;
      }
      if (controls?.isLocked && /^Key[WASD]$/.test(e.code)) {
        const changed = !keys.has(e.code);
        keys.add(e.code);
        e.preventDefault();

        if (changed) {
          runtimeDiagnostics?.recordTransition("key-down", e.code);
        }
      }
    };

    const onKeyUp = (e) => {
      const changed = keys.delete(e.code);

      if (changed) {
        runtimeDiagnostics?.recordTransition("key-up", e.code);
      }

      return changed;
    };
    const onBlur = () => {
      keys.clear();
      velocity = { x: 0, z: 0 };
      cameraRelativeVelocity.reset();
      runtimeDiagnostics?.recordTransition("input-reset");
    };
    const onVisibilityChange = () => {
      if (document.hidden) onBlur();
    };
    const onLock = () => {
      if (selectedKeyRef.current) {
        controls?.unlock();
        return;
      }
      setLocked(true);
      runtimeDiagnostics?.recordTransition("lock-notified");
    };
    const onUnlock = () => {
      keys.clear();
      velocity = { x: 0, z: 0 };
      cameraRelativeVelocity.reset();
      setLocked(false);
      runtimeDiagnostics?.recordTransition("unlock-notified");
    };

    try {
      const renderProfile = getEliteRenderProfile(window.location.search);
      const palette = getEliteClassroomPalette(renderProfile.id);

      renderer = new THREE.WebGLRenderer({
        antialias: renderProfile.antialias,
        powerPreference: "high-performance"
      });

      renderer.setPixelRatio(1);
      renderer.shadowMap.enabled = true;
      renderer.shadowMap.type = THREE.PCFShadowMap;
      renderer.outputColorSpace = THREE.SRGBColorSpace;
      renderer.toneMapping = THREE.ACESFilmicToneMapping;
      renderer.toneMappingExposure = palette.lighting.exposure;

      Object.assign(renderer.domElement.style, {
        display: "block",
        width: "100%",
        height: "100%",
        imageRendering: renderProfile.imageRendering
      });

      renderer.domElement.dataset.eliteRenderProfile = renderProfile.id;
      if (renderProfile.visualV2) {
        renderer.domElement.dataset.eliteHdVisualV2 = "1";
      }

      host.appendChild(renderer.domElement);

      preview = createEliteClassroomRuntimePreview({ scene, palette });
      sky = createEliteClassroomSkyEnvironmentV1({ scene, mode: palette.id });
      details = createEliteClassroomVisualDetailsE5({ scene, palette });
      interiorFidelity = createEliteClassroomInteriorFidelity({ scene, palette });
      doorInteraction = createEliteClassroomDoorInteraction({ scene, palette });
      headphoneInteraction = createEliteClassroomHeadphoneInteraction({ scene, palette });
      setHeadphoneStatus(headphoneInteraction.getSnapshot().state);

      wallClock = createEliteClassroomWallClock({
        scene,
        mode: palette.id,
        interiorRoots: [
          preview.root,
          preview.furniture?.root,
          details.root,
          interiorFidelity?.root
        ].filter(Boolean)
      });

      light = new THREE.Group();
      light.add(new THREE.HemisphereLight(
        palette.lighting.sky,
        palette.lighting.ground,
        palette.lighting.hemisphereIntensity
      ));

      const sun = new THREE.DirectionalLight(
        palette.lighting.sunColor,
        palette.lighting.sunIntensity
      );
      sun.position.set(-6, 10, 4);
      sun.castShadow = true;
      sun.shadow.mapSize.set(1024, 1024);

      if (palette.id === "retro") {
        sun.shadow.intensity = 0.65;
      }

      Object.assign(sun.shadow.camera, {
        left: -9,
        right: 9,
        top: 9,
        bottom: -9,
        far: 30
      });

      sun.shadow.camera.updateProjectionMatrix();
      light.add(sun);
      scene.add(light);

      // Ocean begins outside the left wall, not inside the room.
      ocean = createEliteClassroomOceanSurfaceV1({ scene, mode: palette.id });
      exteriorLife = createEliteClassroomExteriorLife({ scene, palette, ocean });

      controls = new PointerLockControls(
        camera,
        renderer.domElement
      );

      controls.minPolarAngle = Math.PI / 3;
      controls.maxPolarAngle = 7 * Math.PI / 9;
      controls.pointerSpeed = 0.7;

      controls.addEventListener("lock", onLock);
      controls.addEventListener("unlock", onUnlock);

      window.addEventListener("keydown", onKeyDown);
      window.addEventListener("keyup", onKeyUp);
      window.addEventListener("blur", onBlur);
      document.addEventListener("visibilitychange", onVisibilityChange);

      const resize = () => {
        const w = Math.max(1, host.clientWidth || 1280);
        const h = Math.max(1, host.clientHeight || 720);
        const renderSize = renderProfile.id === "retro"
          ? getEliteRetroRenderSize(w, h)
          : renderProfile.visualV2
            ? getEliteHdVisualV2RenderSize(w, h, {
                devicePixelRatio: window.devicePixelRatio || 1,
                qualityScale: Number(renderer.domElement?.dataset?.eliteQualityScale || 1)
              })
            : getElitePreviewRenderSize(w, h);

        renderer.setSize(
          renderSize.width,
          renderSize.height,
          false
        );

        camera.aspect = w / h;
        camera.updateProjectionMatrix();
      };

      observer = new ResizeObserver(resize);
      observer.observe(host);
      resize();

      studentRoster = createEliteStudentRosterController({
        scene,
        interactiveMeshes,
        palette
      });
      rosterControllerRef.current = studentRoster;

      if (renderProfile.visualV2) {
        studentRoster.setVisualV2(true);
        hdVisualV2 = createEliteClassroomHdVisualV2({
          renderer,
          scene,
          light,
          preview,
          details,
          onAdaptiveResize: resize
        });
      }

      const lessonBoardFlag = new URLSearchParams(window.location.search)
        .get("cwLessonBoardV1");

      if (isEliteLessonBoardEnabled(lessonBoardFlag)) {
        lessonBoardRef.current = createEliteLessonBoardV1({
          scene,
          mode: renderProfile.id,
          lessonTitle: null
        });
        renderer.domElement.dataset.eliteLessonBoardV1 = "1";
      }
      if (isEliteRuntimeDiagnosticsEnabled(window.location)) {
        try {
          runtimeDiagnostics = createEliteClassroomRuntimeDiagnostics({
            enabled: true,
            target: window,
            renderer,
            scene,
            readInteractionState: () => ({
              pointerLocked: controls.isLocked === true,
              inspecting: Boolean(selectedKeyRef.current)
            }),
            traceEnabled:
              new URLSearchParams(window.location.search)
                .get("cwTrace") === "1",
            readTraceState: () => ({
              camera,
              keys,
              pointerLocked: controls.isLocked === true,
              inspecting: Boolean(selectedKeyRef.current)
            })
          });

          host.dataset.eliteDiagnostics = "active";
        } catch {
          runtimeDiagnostics?.dispose();
          runtimeDiagnostics = null;
          host.dataset.eliteDiagnostics = "unavailable";
        }
      }

      const tick = () => {
        frame = requestAnimationFrame(tick);
        frameTimer.update();
        const dt = Math.min(frameTimer.getDelta(), 0.05);

        if (controls.isLocked && !selectedKeyRef.current) {
          const previousPosition = {
            x: camera.position.x,
            z: camera.position.z
          };

          controls.getDirection(direction);
          direction.y = 0;

          if (direction.lengthSq() < 1e-9) {
            direction.set(0, 0, -1);
          }

          direction.normalize();

          const yaw = Math.atan2(-direction.x, -direction.z);

          const movementInput = createThreeCameraMovementInput(keys);
          const moved = stepPlayerLocomotion({
            position: previousPosition,
            velocity: cameraRelativeVelocity.prepare({
              velocity,
              input: movementInput,
              yaw
            }),
            input: movementInput,
            yaw,
            deltaSeconds: dt
          });

          const resolvedPosition = resolvePlayerCollision({
            previousPosition,
            proposedPosition: moved.position,
            bounds,
            obstacles
          });

          velocity = resolveVelocityAfterCollision({
            previousPosition,
            proposedPosition: moved.position,
            resolvedPosition,
            velocity: moved.velocity
          });

          camera.position.set(
            resolvedPosition.x,
            1.65,
            resolvedPosition.z
          );
        } else {
          velocity = { x: 0, z: 0 };
          cameraRelativeVelocity.reset();
        }

        ocean?.update(dt);
        exteriorLife?.update(dt);
        const settledDoorState = doorInteraction?.update(dt);
        if (settledDoorState) setDoorStatus(settledDoorState);
        details?.updateShades(dt);
        syncShadePhase();
        wallClock?.update();
        renderer.render(scene, camera);
        runtimeDiagnostics?.observeFrame();
      };

      startup = createEliteClassroomStartup({
        requestFrame: callback => requestAnimationFrame(callback),
        cancelFrame: id => cancelAnimationFrame(id),
        setTimer: (callback, delay) => setTimeout(callback, delay),
        clearTimer: id => clearTimeout(id),

        prepare: () =>
          prepareEliteClassroomShaders(renderer, scene, camera),

        activate: () => {
          if (renderer.getContext().isContextLost()) {
            throw new Error("Classroom graphics context is unavailable.");
          }

          frameTimer.connect(document);
          frameTimer.reset();
          tick();

          controlsRef.current = controls;
          setStartupReady(true);
        },

        onError: caught => {
          controlsRef.current = null;
          stopFrame();
          frameTimer.disconnect();
          setStartupReady(false);

          setError(
            caught instanceof Error
              ? caught.message
              : "Classroom startup failed"
          );
        }
      });

      startup.start();
    } catch (caught) {
      setError(
        caught instanceof Error
          ? caught.message
          : "Preview initialization failed"
      );
    }

    function stopFrame() {
      if (frame === null) return;
      cancelAnimationFrame(frame);
      frame = null;
    }

    return () => {
      startup?.cancel();
      stopFrame();
      frameTimer.dispose();
      runtimeDiagnostics?.dispose();
      delete host.dataset.eliteDiagnostics;
      observer?.disconnect();

      window.removeEventListener("keydown", onKeyDown);
      window.removeEventListener("keyup", onKeyUp);
      window.removeEventListener("blur", onBlur);
      document.removeEventListener("visibilitychange", onVisibilityChange);

      controls?.removeEventListener("lock", onLock);
      controls?.removeEventListener("unlock", onUnlock);
      controls?.dispose();
      controlsRef.current = null;

      rosterControllerRef.current = null;
      studentRoster?.dispose();
      wallClock?.dispose();
      headphoneInteraction?.dispose();
      doorInteraction?.dispose();
      lessonBoardRef.current?.dispose();
      lessonBoardRef.current = null;
      hdVisualV2?.dispose();
      preview?.dispose();

      exteriorLife?.dispose();
      ocean?.dispose();
      interiorFidelity?.dispose();
      details?.dispose();
      sky?.dispose();

      if (light) {
        light.traverse((object) => {
          if (object.isDirectionalLight) object.shadow.dispose();
        });
        scene.remove(light);
      }

      renderer?.dispose();
      renderer?.domElement.remove();
    };
  }, []);

  useEffect(() => {
    lessonBoardRef.current?.setLessonTitle(resolveEliteLessonBoardTitle({ lessonTitle, lessonBoardTitle }));
  }, [lessonTitle, lessonBoardTitle]);


  useEffect(() => {
    intelligenceStoreRef.current = intelligenceStore;
    selectedKeyRef.current = null;
    setSelectedStudentKey(null);
    setFeedbackTarget(null);
    setInterventionError("");

    const controller = rosterControllerRef.current;

    if (!controller) return;

    try {
      const result = controller.syncStore(intelligenceStore);

      if (result.state === "overflow") {
        setRosterStatus(
          result.totalCount +
          " students exceed " +
          result.capacity +
          " seats. No avatars shown. Analysis data retained."
        );
      } else if (result.state === "invalid") {
        setRosterStatus("Student roster unavailable: validation failed.");
      } else if (result.state === "empty") {
        setRosterStatus("No analysis data loaded.");
      } else {
        setRosterStatus(
          result.visibleCount +
          " / " +
          result.capacity +
          " student seats occupied"
        );
      }
    } catch {
      controller.syncStore(null);
      setRosterStatus("Student roster synchronization failed.");
    }
  }, [intelligenceStore]);

  return (
    <section
      className="cw-world"
      data-elite-preview="true"
      data-interaction-mode={
        selectedStudentKey
          ? "INSPECTING_STUDENT"
          : locked
            ? "PLAYING_LOCKED"
            : "PLAYING_UNLOCKED"
      }
      data-gameplay-active={
        locked && !selectedStudentKey ? "true" : "false"
      }
    >
      <div
        className="cw-world__viewport"
        ref={mountRef}
        onClick={() => {
          if (!selectedKeyRef.current) controlsRef.current?.lock();
        }}
      />
      <div
        role="status"
        style={{
          position: "absolute",
          top: 10,
          left: 10,
          padding: "6px 8px",
          maxWidth: "min(300px, calc(100% - 20px))",
          boxSizing: "border-box",
          borderRadius: 4,
          border: "1px solid rgba(255,255,255,.16)",
          zIndex: 5,
          background: "rgba(12,29,38,.88)",
          color: "#f2f5ef",
          pointerEvents: "none",
          fontSize: 11,
          lineHeight: 1.32,
          fontFamily: "monospace",
          overflowWrap: "anywhere"
        }}
      >
        <strong>CLASSROOM WORLD</strong>
        <div>{rosterStatus}</div>
        <div>
          {error || (!startupReady
            ? "PREPARING CLASSROOM..."
            : (locked
              ? "WASD / MOUSE / E / ESC"
              : "CLICK ROOM TO WALK"))}
        </div>
        <div>SHADES (1/2/3): {shadeStatus}</div>
        <div>Door: {doorStatus}. Aim + E.</div>
        {headphoneStatus !== "unavailable" && (
          <div>
            {headphoneStatus === "carried"
              ? "Headphones: CARRIED. Desk + E to return."
              : "Headphones: ON DESK. Aim + E."}
          </div>
        )}
      </div>
      {locked && !selectedStudentKey && (
      <span
        aria-hidden="true"
        style={{
          position: "absolute",
          top: "50%",
          left: "50%",
          transform: "translate(-50%,-50%)",
          color: "white",
          pointerEvents: "none"
        }}
      >
        +

      </span>
      )}

      {selectedStudent && (
        <aside
          className="cw-world__student-hud"
          role="dialog"
          aria-label="Student intelligence"
        >
          <header className="cw-world__student-hud-header">
            <div>
              <small>LOTUSLEARN // STUDENT INTELLIGENCE</small>
              <strong>{selectedStudent.safeLabel}</strong>
            </div>

            <button
              type="button"
              className="cw-world__student-hud-close"
              aria-label="Close student intelligence"
              onClick={closeStudentHud}
            >
              X
            </button>
          </header>

          <div className="cw-world__student-hud-divider" aria-hidden="true" />

          <dl className="cw-world__student-hud-grid">
            {rows.map(({ field, label, value }) => (
              <div className="cw-world__student-hud-row" key={field}>
                <dt>{label}</dt>
                <dd>{value}</dd>
              </div>
            ))}
          </dl>

          {typeof onTeacherIntervention === "function" && (
            <div className="classroom-world__teacher-intervention">
              <button
                type="button"
                className="classroom-world__teacher-intervention-trigger"
                disabled={pending}
                aria-busy={pending}
                onClick={applySelectedIntervention}
              >
                {pending ? "SAVING..." : "APPLY INTERVENTION"}
              </button>

              {interventionFeedback && (
                <div
                  className="classroom-world__teacher-intervention-status"
                  role={interventionFeedback.role}
                  aria-live={interventionFeedback.ariaLive}
                  aria-atomic="true"
                  data-phase={interventionFeedback.phase}

                >
                  <strong>{interventionFeedback.title}</strong>
                  {interventionFeedback.detail !== interventionFeedback.title && (
                    <div>{interventionFeedback.detail}</div>
                  )}
                </div>
              )}

              {interventionError && (
                <div role="alert">{interventionError}</div>
              )}
            </div>
          )}

          <footer className="cw-world__student-hud-footer">
            <span>[ESC] CLOSE</span>
            <span>CLICK ROOM TO RESUME</span>
          </footer>
        </aside>
      )}
    </section>
  );
}

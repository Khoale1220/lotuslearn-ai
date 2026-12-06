import assert from "node:assert/strict";
import fs from "node:fs";

import {
  describe,
  it
} from "node:test";

import {
  DEFAULT_LOCOMOTION_CONFIG,
  resolveVelocityAfterCollision,
  stepPlayerLocomotion
} from "./playerLocomotion.js";

function approximatelyEqual(
  actual,
  expected,
  epsilon = 1e-8
) {
  assert.ok(
    Math.abs(
      actual - expected
    ) <= epsilon,

    `Expected ${actual} ~= ${expected}`
  );
}

function simulate({
  fps,
  seconds,
  input
}) {
  let state = {
    position: {
      x: 0,
      z: 0
    },

    velocity: {
      x: 0,
      z: 0
    }
  };

  const frameCount =
    Math.round(
      fps * seconds
    );

  for (
    let frame = 0;
    frame < frameCount;
    frame += 1
  ) {
    state =
      stepPlayerLocomotion({
        position:
          state.position,

        velocity:
          state.velocity,

        input,
        yaw: 0,

        deltaSeconds:
          1 / fps
      });
  }

  return state;
}

describe(
  "CW06 Locomotion V2",
  () => {
    it(
      "accelerates instead of snapping",
      () => {
        const state =
          stepPlayerLocomotion({
            position: {
              x: 0,
              z: 0
            },

            velocity: {
              x: 0,
              z: 0
            },

            input: {
              forward: true
            },

            yaw: 0,
            deltaSeconds: 0.05
          });

        approximatelyEqual(
          state.velocity.z,
          -0.5
        );

        approximatelyEqual(
          state.position.z,
          -0.0125
        );

        assert.ok(
          Math.abs(
            state.velocity.z
          ) <
          DEFAULT_LOCOMOTION_CONFIG.maxSpeed
        );
      }
    );

    it(
      "decelerates to zero",
      () => {
        let state = {
          position: {
            x: 0,
            z: 0
          },

          velocity: {
            x: 0,
            z: -3.5
          }
        };

        for (
          let frame = 0;
          frame < 20;
          frame += 1
        ) {
          state =
            stepPlayerLocomotion({
              position:
                state.position,

              velocity:
                state.velocity,

              input: {},
              yaw: 0,
              deltaSeconds: 0.05
            });
        }

        approximatelyEqual(
          state.velocity.x,
          0
        );

        approximatelyEqual(
          state.velocity.z,
          0
        );
      }
    );

    it(
      "normalizes diagonal movement",
      () => {
        const state =
          simulate({
            fps: 60,
            seconds: 1,

            input: {
              forward: true,
              right: true
            }
          });

        approximatelyEqual(
          Math.hypot(
            state.velocity.x,
            state.velocity.z
          ),

          DEFAULT_LOCOMOTION_CONFIG.maxSpeed
        );
      }
    );

    it(
      "matches 30 60 and 120 FPS",
      () => {
        const thirty =
          simulate({
            fps: 30,
            seconds: 1,

            input: {
              forward: true
            }
          });

        const sixty =
          simulate({
            fps: 60,
            seconds: 1,

            input: {
              forward: true
            }
          });

        const oneTwenty =
          simulate({
            fps: 120,
            seconds: 1,

            input: {
              forward: true
            }
          });

        for (
          const candidate
          of [sixty, oneTwenty]
        ) {
          approximatelyEqual(
            candidate.position.z,
            thirty.position.z
          );

          approximatelyEqual(
            candidate.velocity.z,
            thirty.velocity.z
          );
        }
      }
    );

    it(
      "clamps large frame delta",
      () => {
        const state =
          stepPlayerLocomotion({
            position: {
              x: 0,
              z: 0
            },

            velocity: {
              x: 0,
              z: 0
            },

            input: {
              forward: true
            },

            yaw: 0,
            deltaSeconds: 10
          });

        assert.equal(
          state.deltaSeconds,
          DEFAULT_LOCOMOTION_CONFIG.maxDeltaSeconds
        );
      }
    );

    it(
      "preserves sliding-axis velocity",
      () => {
        assert.deepEqual(
          resolveVelocityAfterCollision({
            previousPosition: {
              x: 0,
              z: 0
            },

            proposedPosition: {
              x: 1,
              z: 1
            },

            resolvedPosition: {
              x: 0.4,
              z: 1
            },

            velocity: {
              x: 2,
              z: 2
            }
          }),

          {
            x: 0,
            z: 2
          }
        );
      }
    );

    it(
      "Elite render loop owns bounded timing and lifecycle",
      async () => {
        const { compileFunction } = await import("node:vm");

        const source = fs.readFileSync(
          new URL(
            "./EliteClassroomPreviewWorld.jsx",
            import.meta.url
          ),
          "utf8"
        ).replace(/\r\n/g, "\n");

        const matches = [
          ...source.matchAll(
            /^      const tick = \(\) => \{\n[\s\S]*?^      \};$/gm
          )
        ];

        assert.equal(
          matches.length,
          1,
          "One canonical render tick required"
        );

        assert.equal(
          (source.match(/new THREE\.Timer\(\)/g) ?? []).length,
          1
        );

        assert.equal(
          (source.match(/requestAnimationFrame\(tick\)/g) ?? []).length,
          1
        );

        assert.equal(
          (source.match(/renderer\.render\(scene, camera\)/g) ?? []).length,
          1
        );

        const cancel = source.indexOf(
          "cancelAnimationFrame(frame);"
        );

        const dispose = source.indexOf(
          "renderer?.dispose();"
        );

        assert.ok(cancel >= 0);
        assert.ok(dispose > cancel);

        function executeTick({
          rawDelta,
          locked = true,
          selected = null,
          diagnosticsEnabled = false
        }) {
          const events = [];
          const scheduled = [];

          let timerUpdates = 0;
          let clockReads = 0;
          let movementCalls = 0;
          let renderCalls = 0;
          let resetCalls = 0;

          const animationDeltas = {};
          const movementDeltas = [];

          const scene = {};

          const camera = {
            position: {
              x: 0,
              z: 0,
              set(x, y, z) {
                events.push(["camera", x, y, z]);
                this.x = x;
                this.z = z;
              }
            }
          };

          const direction = {
            x: 0,
            y: 0,
            z: -1,

            lengthSq() {
              return 1;
            },

            normalize() {
              return this;
            },

            set(x, y, z) {
              this.x = x;
              this.y = y;
              this.z = z;
              return this;
            }
          };

          function recordAnimation(name, dt) {
            animationDeltas[name] ??= [];
            animationDeltas[name].push(dt);
            events.push(name);
          }

          const context = {
            frame: 0,
            runtimeDiagnostics: diagnosticsEnabled ? {
              observeFrame() { events.push("diagnostics"); }
            } : null,

            requestAnimationFrame(callback) {
              scheduled.push(callback);
              return 1;
            },

            frameTimer: {
              update() {
                assert.equal(clockReads, 0);
                timerUpdates++;
              },
              getDelta() {
                assert.equal(timerUpdates, 1);
                clockReads++;
                return rawDelta;
              }
            },

            controls: {
              isLocked: locked,
              getDirection() {}
            },

            selectedKeyRef: {
              current: selected
            },

            camera,
            direction,
            scene,
            keys: new Set(["KeyW"]),

            velocity: { x: 1, z: 2 },

            bounds: {},
            obstacles: [],

            createThreeCameraMovementInput() {
              return {};
            },

            cameraRelativeVelocity: {
              prepare({ velocity }) {
                return velocity;
              },

              reset() {
                resetCalls++;
              }
            },

            stepPlayerLocomotion(input) {
              movementCalls++;
              movementDeltas.push(input.deltaSeconds);

              return {
                position: { x: 1, z: 2 },
                velocity: { x: 3, z: 4 }
              };
            },

            resolvePlayerCollision({
              proposedPosition
            }) {
              events.push("collision");
              return proposedPosition;
            },

            resolveVelocityAfterCollision({
              velocity
            }) {
              return velocity;
            },

            ocean: {
              update(dt) {
                recordAnimation("ocean", dt);
              }
            },

            exteriorLife: {
              update(dt) {
                recordAnimation("exterior", dt);
              }
            },

            doorInteraction: {
              update(dt) {
                recordAnimation("door", dt);
                return "closed";
              }
            },

            setDoorStatus(status) {
              events.push(["doorStatus", status]);
            },

            details: {
              updateShades(dt) {
                recordAnimation("shades", dt);
              }
            },

            syncShadePhase() {
              events.push("shadeHud");
            },

            wallClock: {
              update() {
                events.push("wallClock");
              }
            },

            renderer: {
              render(actualScene, actualCamera) {
                assert.equal(actualScene, scene);
                assert.equal(actualCamera, camera);

                renderCalls++;
                events.push("render");
              }
            }
          };

          const factory = compileFunction(
            matches[0][0] + "\nreturn tick;",
            Object.keys(context)
          );

          const tick = factory(
            ...Object.values(context)
          );

          tick();

          const expectedDelta = Math.min(
            rawDelta,
            0.05
          );

          const movementAllowed =
            locked && !selected;

          assert.equal(timerUpdates, 1);
          assert.equal(clockReads, 1);
          assert.equal(renderCalls, 1);
          assert.deepEqual(scheduled, [tick]);

          assert.equal(
            movementCalls,
            movementAllowed ? 1 : 0
          );

          assert.deepEqual(
            movementDeltas,
            movementAllowed ? [expectedDelta] : []
          );

          assert.equal(
            resetCalls,
            movementAllowed ? 0 : 1
          );

          for (const name of [
            "ocean",
            "exterior",
            "door",
            "shades"
          ]) {
            assert.deepEqual(
              animationDeltas[name],
              [expectedDelta],
              name
            );
          }

          assert.ok(
            events.includes("wallClock")
          );

          assert.ok(
            events.includes("shadeHud")
          );

          assert.ok(
            events.some(event =>
              Array.isArray(event) &&
              event[0] === "doorStatus" &&
              event[1] === "closed"
            )
          );

          assert.deepEqual(
            events.slice(diagnosticsEnabled ? -2 : -1),
            diagnosticsEnabled ? ["render", "diagnostics"] : ["render"]
          );

          if (movementAllowed) {
            assert.ok(events.includes("collision"));

            assert.ok(
              events.some(event =>
                Array.isArray(event) &&
                event[0] === "camera"
              )
            );
          } else {
            assert.ok(!events.includes("collision"));
          }
        }

        // Normal frame, long frame and zero delta.

        executeTick({ rawDelta: 1 / 60 });
        executeTick({ rawDelta: 0.8 });
        executeTick({ rawDelta: 0 });
        executeTick({ rawDelta: 1 / 60, diagnosticsEnabled: true });

        // Movement is blocked, animation remains active.

        executeTick({
          rawDelta: 1 / 60,
          locked: false
        });

        executeTick({
          rawDelta: 1 / 60,
          selected: "synthetic-student"
        });
      }
    );
  }
);

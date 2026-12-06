import assert from "node:assert/strict";
import { describe, it } from "node:test";
import * as THREE from "three";
import { getExteriorDepthConfig } from "./classroomExteriorDepthV2.js";
import { scoreDeskTopCandidateV47, selectDeskTopInstancedMeshV47 } from "./classroomDeskSurfacePropsV47.js";

function createProductionLikeFixture() {
  const scene =
    new THREE.Scene();

  const root =
    new THREE.Group();

  root.name =
    "classroom-retro-composition-v4";

  const desk =
    new THREE.InstancedMesh(
      new THREE.BoxGeometry(
        1,
        1,
        1
      ),

      new THREE.MeshBasicMaterial(),

      32
    );

  desk.name =
    "retro-student-desks-v4";

  /*
   * Real production desk begins empty.
   */
  desk.count =
    0;

  desk.userData
    .classroomCanonicalDeskSurface =
      true;

  const board =
    new THREE.Mesh(
      /*
       * Deliberately use geometry that would not
       * satisfy the old heuristic.
       */
      new THREE.BoxGeometry(
        1,
        1,
        1
      ),

      new THREE.MeshBasicMaterial()
    );

  board.name =
    "retro-chalkboard-art-v4";

  board.userData
    .classroomCanonicalBlackboard =
      true;

  root.add(
    desk,
    board
  );

  scene.add(root);

  return {
    scene,
    root,
    desk,
    board
  };
}


function disposeFixture(
  fixture
) {
  fixture.desk.geometry.dispose();
  fixture.desk.material.dispose();

  fixture.board.geometry.dispose();
  fixture.board.material.dispose();

  fixture.scene.clear();
}


describe("Protected original Legacy contracts E3", () => {
    it(
      "defines three deterministic parallax layers",
      () => {
        const config =
          getExteriorDepthConfig();

        assert.equal(
          config.layers.length,
          3
        );

        assert.deepEqual(
          config.layers.map(
            (layer) =>
              layer.name
          ),

          [
            "mountains",
            "campus",
            "foliage"
          ]
        );

        assert.ok(
          config.layers[0]
            .parallax <
          config.layers[1]
            .parallax
        );

        assert.ok(
          config.layers[1]
            .parallax <
          config.layers[2]
            .parallax
        );
      }
    );

    it(
      "discovers the canonical production desk even with unit-cube geometry and zero population",
      () => {
        const fixture =
          createProductionLikeFixture();

        const score =
          scoreDeskTopCandidateV47(
            fixture.desk
          );

        assert.equal(
          Number.isFinite(score),
          true
        );

        const discovery =
          selectDeskTopInstancedMeshV47(
            fixture.scene
          );

        assert.equal(
          discovery.mesh,
          fixture.desk
        );

        assert.equal(
          discovery.candidateCount,
          1
        );

        disposeFixture(
          fixture
        );
      }
    );
});


// PR60_LEGACY_V12_GUARD_V1
// Additive protection for the retained Legacy implementation.
it("Legacy V12 preserves deterministic replay validation", async () => {
  const { readFileSync } = await import("node:fs");

  const v12 = readFileSync(
    new URL("./classroomInteractionReplayAuditV12.js", import.meta.url),
    "utf8"
  );

  const v11 = readFileSync(
    new URL("./classroomInteractionAuthorityV11.js", import.meta.url),
    "utf8"
  );

  assert.doesNotMatch(
    v12,
    /\bDate\.now\b|\bperformance\.now\b|\bnew Date\b|\bMath\.random\b|\brandomUUID\b/u
  );

  for (const token of [
    "previousFingerprint",
    "fnv1a32",
    "stableStringify",
    "DOUBLE_FIRE",
    "NONDETERMINISTIC_RUNTIME_UUID"
  ]) {
    assert.ok(v12.includes(token), token);
  }

  assert.match(v11, /"recordDecision"/u);
  assert.match(v11, /"recordActivation"/u);
  assert.match(v11, /auditFailureCount/u);

  assert.doesNotMatch(v11, /object\?\.uuid\s*\?\?/u);
  assert.match(v11, /if\s*\(!identity\)/u);
});

it("Legacy world preserves V12 to V11 audit wiring and teardown", async () => {
  const { readFileSync } = await import("node:fs");

  const world = readFileSync(
    new URL("./ClassroomWorld.jsx", import.meta.url),
    "utf8"
  );

  const audit = world.indexOf(
    "const classroomInteractionReplayAuditV12 ="
  );

  const authority = world.indexOf(
    "const classroomInteractionAuthorityV11 ="
  );

  assert.ok(audit >= 0 && authority > audit);

  assert.match(
    world,
    /auditObserver:\s*classroomInteractionReplayAuditV12/u
  );

  const authorityDispose = world.indexOf(
    "classroomInteractionAuthorityV11.dispose();"
  );

  const auditDispose = world.indexOf(
    "classroomInteractionReplayAuditV12.dispose();"
  );

  assert.ok(
    authorityDispose >= 0 &&
    auditDispose > authorityDispose
  );
});

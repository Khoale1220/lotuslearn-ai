import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const world = readFileSync(
  new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url), "utf8"
);

function ordered(...seams) {
  let previous = -1;

  for (const seam of seams) {
    assert.equal(world.split(seam).length - 1, 1, seam);

    const next = world.indexOf(seam);

    assert.ok(next > previous, seam);
    previous = next;
  }
}

test("Ocean and sky use the canonical render profile", () => {
  ordered(
    "const camera = new THREE.PerspectiveCamera(",
    "const palette = getEliteClassroomPalette(renderProfile.id);",
    "sky = createEliteClassroomSkyEnvironmentV1({ scene, mode: palette.id });",
    "ocean = createEliteClassroomOceanSurfaceV1({ scene, mode: palette.id });",
    "exteriorLife = createEliteClassroomExteriorLife({ scene, palette, ocean });"
  );
});

test("Ocean and exterior life update once before rendering", () => {
  ordered(
    "ocean?.update(dt);",
    "exteriorLife?.update(dt);",
    "renderer.render(scene, camera);",
    "runtimeDiagnostics?.observeFrame();"
  );
});

test("Exterior life releases its resources before ocean and sky", () => {
  ordered(
    "cancelAnimationFrame(frame);",
    "exteriorLife?.dispose();",
    "ocean?.dispose();",
    "sky?.dispose();",
    "renderer?.dispose();"
  );
});

test("Canonical locomotion and collision remain authoritative", () => {
  assert.match(world, /stepPlayerLocomotion\(\{/);
  assert.match(world, /resolvePlayerCollision\(\{/);
  assert.match(world, /resolveVelocityAfterCollision\(\{/);
});

test("Environment preserves current interaction and diagnostic seams", () => {
  assert.equal(
    (world.match(/window\.addEventListener\("keydown"/g) ?? []).length,
    1
  );

  assert.match(world, /pickEliteStudent\(\{/);
  assert.match(world, /createEliteClassroomRuntimeDiagnostics\(\{/);
  assert.match(world, /recordTransition\("student-inspect"\)/);
  assert.match(world, /get\("cwTrace"\) === "1"/);

  assert.doesNotMatch(
    world,
    /createClassroomOceanSkyWorldV15\(/
  );
});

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

test("Elite environment constructs its dependencies before the first frame", () => {
  ordered(
    "const camera = new THREE.PerspectiveCamera(",
    "preview = createEliteClassroomRuntimePreview(",
    "sky = createEliteClassroomSkyEnvironmentV1(",
    "details = createEliteClassroomVisualDetailsE5(",
    "interiorFidelity = createEliteClassroomInteriorFidelity(",
    "doorInteraction = createEliteClassroomDoorInteraction(",
    "headphoneInteraction = createEliteClassroomHeadphoneInteraction(",
    "wallClock = createEliteClassroomWallClock(",
    "scene.add(light);",
    "ocean = createEliteClassroomOceanSurfaceV1(",
    "exteriorLife = createEliteClassroomExteriorLife(",
    "const tick = () => {"
  );
});

test("Environment updates use the existing bounded frame loop", () => {
  ordered(
    "frameTimer.update();",
    "const dt = Math.min(frameTimer.getDelta(), 0.05)",
    "ocean?.update(dt);",
    "exteriorLife?.update(dt);",
    "doorInteraction?.update(dt)",
    "details?.updateShades(dt);",
    "wallClock?.update();",
    "renderer.render(scene, camera);"
  );

  assert.equal(
    (world.match(/requestAnimationFrame\(tick\)/g) ?? []).length,
    1
  );
});

test("Owned environment resources are disposed before the renderer", () => {
  ordered(
    "cancelAnimationFrame(frame);",
    "studentRoster?.dispose();",
    "wallClock?.dispose();",
    "headphoneInteraction?.dispose();",
    "doorInteraction?.dispose();",
    "preview?.dispose();",
    "exteriorLife?.dispose();",
    "ocean?.dispose();",
    "interiorFidelity?.dispose();",
    "details?.dispose();",
    "sky?.dispose();",
    "renderer?.dispose();"
  );

  assert.ok(world.includes("object.shadow.dispose()"));
  assert.ok(world.includes("scene.remove(light)"));
});

test("Environment does not replace movement or collision authority", () => {
  assert.match(world, /stepPlayerLocomotion\(\{/);
  assert.match(world, /resolvePlayerCollision\(\{/);
  assert.match(world, /resolveVelocityAfterCollision\(\{/);
  assert.doesNotMatch(world, /stepPlayerMovement\(\{/);
});

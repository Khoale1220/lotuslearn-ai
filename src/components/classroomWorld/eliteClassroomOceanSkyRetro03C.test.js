import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import * as THREE from "three";

import {
  createEliteClassroomOceanSurfaceV1
} from "./eliteClassroomOceanSurfaceV1.js";

import {
  createEliteClassroomSkyEnvironmentV1
} from "./eliteClassroomSkyEnvironmentV1.js";

import {
  createEliteClassroomExteriorLife
} from "./eliteClassroomExteriorLife.js";

import {
  getEliteClassroomPalette
} from "./eliteClassroomVisualPalette.js";

function setup(mode) {
  const scene = new THREE.Scene();

  const sky = createEliteClassroomSkyEnvironmentV1({
    scene,
    mode
  });

  const ocean = createEliteClassroomOceanSurfaceV1({
    scene,
    mode
  });

  return {
    scene,
    sky,
    ocean,

    dispose() {
      ocean.dispose();
      sky.dispose();
    }
  };
}

test("Retro ocean reduces geometry by 75 percent", () => {
  const hd = setup("hd");
  const retro = setup("retro");

  try {
    const a = hd.ocean.mesh.geometry;
    const b = retro.ocean.mesh.geometry;

    assert.equal(a.attributes.position.count, 6561);
    assert.equal(b.attributes.position.count, 1681);

    assert.equal(a.index.count / 3, 12800);
    assert.equal(b.index.count / 3, 3200);

    assert.equal(
      b.index.count / a.index.count,
      0.25
    );

    for (const geometry of [a, b]) {
      const positions = geometry.attributes.position;

      for (let i = 0; i < positions.count; i++) {
        assert.ok(
          Math.abs(positions.getZ(i)) <= 0.093001
        );
      }
    }
  } finally {
    hd.dispose();
    retro.dispose();
  }
});

test("Both ocean profiles preserve the original exterior footprint", () => {
  const hd = setup("hd");
  const retro = setup("retro");

  try {
    const a = hd.ocean.mesh;
    const b = retro.ocean.mesh;

    assert.deepEqual(
      a.position.toArray(),
      b.position.toArray()
    );

    assert.deepEqual(
      a.rotation.toArray(),
      b.rotation.toArray()
    );

    assert.equal(
      hd.ocean.getSnapshot().nearEdgeX,
      retro.ocean.getSnapshot().nearEdgeX
    );

    assert.equal(retro.ocean.getSnapshot().size, 320);
    assert.equal(b.position.y, 0.23);

    for (const mesh of [a, b]) {
      mesh.geometry.computeBoundingBox();

      const local = mesh.geometry.boundingBox;

      assert.equal(local.min.x, -160);
      assert.equal(local.max.x, 160);
      assert.equal(local.min.y, -160);
      assert.equal(local.max.y, 160);

      assert.equal(mesh.material.depthTest, true);
      assert.equal(mesh.material.depthWrite, true);
      assert.equal(mesh.material.transparent, false);
      assert.equal(mesh.material.side, THREE.FrontSide);
      assert.equal(mesh.material.fog, true);

      assert.equal(mesh.castShadow, false);
      assert.equal(mesh.receiveShadow, false);
      assert.equal(mesh.userData.interactionExcluded, true);
    }
  } finally {
    hd.dispose();
    retro.dispose();
  }
});

test("Retro material is more diffuse and HD retains original settings", () => {
  const hd = setup("hd");
  const retro = setup("retro");

  try {
    const a = hd.ocean.mesh.material;
    const b = retro.ocean.mesh.material;

    assert.ok(a.isMeshPhysicalMaterial);
    assert.ok(b.isMeshPhysicalMaterial);

    assert.equal(a.color.getHex(), 0x267f9b);
    assert.equal(a.roughness, 0.24);
    assert.equal(a.clearcoat, 0.55);
    assert.equal(a.clearcoatRoughness, 0.17);

    assert.deepEqual(
      a.normalScale.toArray(),
      [0.37, 0.37]
    );

    assert.equal(b.color.getHex(), 0x247caa);
    assert.equal(b.roughness, 0.44);
    assert.equal(b.clearcoat, 0);

    assert.deepEqual(
      b.normalScale.toArray(),
      [0.27, 0.27]
    );

    assert.equal(a.metalness, 0);
    assert.equal(b.metalness, 0);
  } finally {
    hd.dispose();
    retro.dispose();
  }
});

test("Ocean normal maps remain deterministic and retain animation", () => {
  const hd = setup("hd");
  const retro = setup("retro");

  try {
    const a = hd.ocean.normalMap;
    const b = retro.ocean.normalMap;

    assert.notEqual(a, b);

    const fingerprint = data =>
      createHash("sha256").update(data).digest("hex");

    const anotherHd = setup("hd");
    const anotherRetro = setup("retro");

    try {
      assert.equal(a.image.data.length, b.image.data.length);
      assert.notEqual(fingerprint(a.image.data), fingerprint(b.image.data));

      assert.equal(
        fingerprint(a.image.data),
        fingerprint(anotherHd.ocean.normalMap.image.data)
      );

      assert.equal(
        fingerprint(b.image.data),
        fingerprint(anotherRetro.ocean.normalMap.image.data)
      );
    } finally {
      anotherHd.dispose();
      anotherRetro.dispose();
    }

    assert.equal(b.image.width, 128);
    assert.equal(b.image.height, 128);
    assert.equal(b.colorSpace, THREE.NoColorSpace);
    assert.equal(b.magFilter, THREE.LinearFilter);
    assert.equal(b.minFilter, THREE.LinearMipmapLinearFilter);
    assert.equal(b.generateMipmaps, true);

    assert.deepEqual(
      b.repeat.toArray(),
      [40, 40]
    );

    hd.ocean.update(0.05);
    retro.ocean.update(0.05);

    assert.deepEqual(
      a.offset.toArray(),
      b.offset.toArray()
    );

    assert.ok(b.offset.x > 0);
    assert.ok(b.offset.y > 0);
  } finally {
    hd.dispose();
    retro.dispose();
  }
});

test("Retro sky changes color without allocating a second sky texture", () => {
  const hd = setup("hd");
  const retro = setup("retro");
  const another = setup("retro");

  try {
    const a = hd.sky.texture;
    const b = retro.sky.texture;

    assert.equal(b.image.width, 512);
    assert.equal(b.image.height, 256);
    assert.equal(b.colorSpace, THREE.SRGBColorSpace);

    assert.equal(
      b.mapping,
      THREE.EquirectangularReflectionMapping
    );

    assert.notDeepEqual(a.image.data, b.image.data);

    assert.deepEqual(
      b.image.data,
      another.sky.texture.image.data
    );

    assert.equal(retro.scene.background, b);
    assert.equal(retro.scene.environment, b);

    assert.equal(retro.scene.environmentIntensity, 0.85);

    assert.equal(hd.scene.fog.color.getHex(), 0xb9d0df);
    assert.equal(retro.scene.fog.color.getHex(), 0xc3dbe8);

    assert.equal(retro.scene.fog.near, 65);
    assert.equal(retro.scene.fog.far, 165);
  } finally {
    hd.dispose();
    retro.dispose();
    another.dispose();
  }
});

test("Default ocean and sky factories preserve HD behavior", () => {
  const scene = new THREE.Scene();

  const ocean = createEliteClassroomOceanSurfaceV1({ scene });
  const sky = createEliteClassroomSkyEnvironmentV1({ scene });

  const explicit = setup("hd");

  try {
    assert.deepEqual(
      ocean.mesh.geometry.attributes.position.array,
      explicit.ocean.mesh.geometry.attributes.position.array
    );

    assert.deepEqual(
      ocean.mesh.geometry.index.array,
      explicit.ocean.mesh.geometry.index.array
    );

    assert.deepEqual(
      sky.texture.image.data,
      explicit.sky.texture.image.data
    );

    assert.equal(ocean.mesh.material.clearcoat, 0.55);
    assert.equal(scene.fog.color.getHex(), 0xb9d0df);
  } finally {
    ocean.dispose();
    sky.dispose();
    explicit.dispose();
  }
});

test("Three ships and six birds remain compatible with actual Retro ocean", () => {
  const s = setup("retro");

  let life;

  try {
    life = createEliteClassroomExteriorLife({
      scene: s.scene,
      palette: getEliteClassroomPalette("retro"),
      ocean: s.ocean
    });

    assert.equal(life.getSnapshot().ships, 3);
    assert.equal(life.getSnapshot().birds, 6);

    assert.equal(life.getSnapshot().triangleCount, 684);

    assert.equal(
      s.ocean.mesh.geometry.index.count / 3,
      3200
    );

    for (let i = 0; i < 200; i++) {
      life.update(0.05);
      s.ocean.update(0.05);
    }

    const { nearEdgeX } = s.ocean.getSnapshot();

    for (const mesh of life.root.children) {
      assert.ok(mesh.boundingBox.max.x < nearEdgeX);
    }
  } finally {
    life?.dispose();
    s.dispose();
  }
});

test("Unsupported profiles fail before scene mutation", () => {
  const scene = new THREE.Scene();

  const background = new THREE.Color(0x123456);
  const fog = new THREE.Fog(0x111111, 1, 100);

  scene.background = background;
  scene.fog = fog;

  assert.throws(
    () => createEliteClassroomOceanSurfaceV1({
      scene,
      mode: "invalid"
    }),
    RangeError
  );

  assert.throws(
    () => createEliteClassroomSkyEnvironmentV1({
      scene,
      mode: "invalid"
    }),
    RangeError
  );

  assert.equal(scene.children.length, 0);
  assert.equal(scene.background, background);
  assert.equal(scene.fog, fog);
});

test("Retro ocean and sky release owned resources and restore scene state", () => {
  const scene = new THREE.Scene();

  const previousBackground = new THREE.Color(0x123456);
  const previousFog = new THREE.Fog(0x333333, 2, 80);
  const previousEnvironment = new THREE.Texture();

  scene.background = previousBackground;
  scene.fog = previousFog;
  scene.environment = previousEnvironment;
  scene.environmentIntensity = 0.43;

  const sky = createEliteClassroomSkyEnvironmentV1({
    scene,
    mode: "retro"
  });

  const ocean = createEliteClassroomOceanSurfaceV1({
    scene,
    mode: "retro"
  });

  const resources = [
    sky.texture,
    ocean.normalMap,
    ocean.mesh.geometry,
    ocean.mesh.material
  ];

  const counts = new Map();

  for (const resource of resources) {
    counts.set(resource, 0);

    resource.addEventListener("dispose", () => {
      counts.set(resource, counts.get(resource) + 1);
    });
  }

  try {
    ocean.dispose();
    ocean.dispose();

    sky.dispose();
    sky.dispose();

    for (const count of counts.values()) {
      assert.equal(count, 1);
    }

    assert.equal(scene.children.length, 0);
    assert.equal(scene.background, previousBackground);
    assert.equal(scene.fog, previousFog);
    assert.equal(scene.environment, previousEnvironment);
    assert.equal(scene.environmentIntensity, 0.43);
  } finally {
    ocean.dispose();
    sky.dispose();
    previousEnvironment.dispose();
  }
});

test("Preview forwards the canonical profile to both exterior factories", () => {
  const source = readFileSync(
    new URL("./EliteClassroomPreviewWorld.jsx", import.meta.url),
    "utf8"
  );

  assert.ok(source.includes(
    "sky = createEliteClassroomSkyEnvironmentV1({ scene, mode: palette.id });"
  ));

  assert.ok(source.includes(
    "ocean = createEliteClassroomOceanSurfaceV1({ scene, mode: palette.id });"
  ));

  for (const name of [
    "createEliteClassroomOceanSurfaceV1",
    "createEliteClassroomSkyEnvironmentV1"
  ]) {
    assert.equal(
      source.split(name + "(").length - 1,
      1
    );
  }

  assert.ok(source.includes("ocean?.update(dt);"));
  assert.ok(source.includes("exteriorLife?.update(dt);"));

  assert.equal(
    (source.match(/renderer\.render\(scene, camera\)/gu) ?? []).length,
    1
  );
});

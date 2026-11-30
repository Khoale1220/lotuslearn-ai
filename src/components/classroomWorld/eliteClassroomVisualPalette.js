/*
 * Elite Classroom visual authority.
 *
 * Color values are sRGB hexadecimal inputs.
 * Geometry, collision and student identity are independent
 * of the selected visual palette.
 */

const ELITE_VISUAL_PALETTES = Object.freeze({
  hd: Object.freeze({
    id: "hd",

    colors: Object.freeze({
      wall: 0xf4f3ef,
      lowerWall: 0xa8b0b0,
      floor: 0xd4cfc3,
      ceiling: 0xf1eee7,

      deskTop: 0xecece7,
      furnitureMetal: 0x899497,
      chair: 0xa6cbb8,

      board: 0x346d54,
      noticeboard: 0xd6b56b,
      door: 0xb8b4a8,

      windowTrim: 0xa1a9a8,
      windowHardware: 0x8e9b9c,
      shade: 0xe5e3da,

      lightFrame: 0x899797,
      lightLens: 0xfff7e9,
      lightEmissive: 0xfff3de,

      aircon: 0xe2e5e4,
      vent: 0x839291
    }),

    lighting: Object.freeze({
      sky: 0xe9f4ff,
      ground: 0x938b83,
      hemisphereIntensity: 1.6,
      sunColor: 0xfff2d9,
      sunIntensity: 2,
      exposure: 1
    })
  }),

  retro: Object.freeze({
    id: "retro",

    colors: Object.freeze({
      wall: 0xf0d6a2,
      lowerWall: 0x809472,
      floor: 0xb79a76,
      ceiling: 0xf2e6c9,

      deskTop: 0xb77a42,
      furnitureMetal: 0x525e63,
      chair: 0x69876b,

      board: 0x204735,
      noticeboard: 0xc29457,
      door: 0x98734f,

      windowTrim: 0x536a64,
      windowHardware: 0x536a64,
      shade: 0xe6d3a5,

      lightFrame: 0x6a7473,
      lightLens: 0xfff4d6,
      lightEmissive: 0xffe7b8,

      aircon: 0xe3dcc8,
      vent: 0x69766e
    }),

    lighting: Object.freeze({
      sky: 0xf1ecd8,
      ground: 0x74634d,
      hemisphereIntensity: 1.05,
      sunColor: 0xffdfad,
      sunIntensity: 2.4,
      exposure: 0.96
    })
  })
});

function getEliteClassroomPalette(mode = "hd") {
  if (mode === "retro") return ELITE_VISUAL_PALETTES.retro;
  if (mode === "hd") return ELITE_VISUAL_PALETTES.hd;

  throw new RangeError("Unsupported Elite visual palette");
}

export {
  ELITE_VISUAL_PALETTES,
  getEliteClassroomPalette
};

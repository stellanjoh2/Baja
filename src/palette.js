// The one place prop colours are picked. Bright shades are for racing: trucks, drivers,
// tents, arch, barriers, cones. Faded shades are for the world behind them: villas, parked
// cars, boats. The player's truck is YELLOW, so spend yellow sparingly elsewhere.
// The grade in look.js cuts green and lifts saturation, so judge changes on screen.
// scripts/plane_blender.py reads its shades from here: run it again if one of them changes.
// scripts/tv_van_texture.py repeats the shades it paints on the broadcast van.
// index.html repeats YELLOW and MAGENTA as CSS variables.
export const YELLOW = 0xf2ba16 // also painted into start_arch.glb
export const ORANGE = 0xf26522 // also in road_cone.glb
export const RED = 0xff392c // scripts/helicopter_blender.py reads it from here
export const MAGENTA = 0xe21678 // also painted into start_arch.glb
export const TEAL = 0x1c9aab
export const BLUE = 0x3f8fe0
export const GREEN = 0x48b46a

export const YELLOW_FADED = 0xe6ae2e
export const ORANGE_FADED = 0xc46b48
export const RED_FADED = 0x882d27 // the lighthouse's own red
export const TEAL_FADED = 0x73c4bc
export const BLUE_DEEP = 0x055493 // the classic car's own blue

export const CREAM = 0xf4efe2
export const STUCCO = 0xe6ddd0
export const CHARCOAL = 0x2a2a28

export const css = (hex) => `#${hex.toString(16).padStart(6, '0')}`

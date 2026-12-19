import { BLUE_DEEP, ORANGE_FADED, STUCCO, TEAL, TEAL_FADED, YELLOW_FADED } from './palette.js'

// The seaside row by the finish. This file is the plan; villas.js only builds it,
// and track.js levels the ground under it.
//
// One flat terrace, one straight street, five plots of the same depth. Casa azul
// (01) stands in the middle. A beach path runs down each side of it, and a pair of
// plots closes each end, so the row mirrors about azul:
//
//   road
//   ======================= street ========================
//   | 04 | 05 |  path  |   01   |  path  | 02 | 03 |
//   ====================== sea road =======================
//   sea
//
// Each lot is a group named Lot_NN. Its origin is on the pad, in metres.
// +X is east, +Z faces the road. A later model replaces one child and keeps
// that origin:
//   PlaceholderVilla_NN   the house (lot.villa picks the builder)
//   Garden_NN             soil for the beds. Shrubs are instanced in flora.js
//   Pavement_NN           the drive, from drive.toZ out through the gate to the street
//   Wall_NN_front         street wall, open at the drive
//   Wall_NN_sea           low wall on the water side
//   Wall_NN_west / _east  side walls. Neighbours in a pair stand back to back
// The shared road belongs to the neighbourhood: Pavement_Ring around the row and
// Pavement_Beach_N across it.
//
// House, beds, palms and drive are in lot-local metres. w runs along X, d along Z.
// house.z slides the building so every front stands on the same line, FACE_Z.
// drive.toZ is where the drive stops. paint is the stucco, on the house and its
// walls. frame is the window surround. roof tints the clay tiles. service is where the power drop lands on the
// house: x, the eave height, and the z of that wall.

export const WALL_H = 1.9
export const SEA_WALL_H = 1.05
export const WALL_T = 0.4
// Every drive. The walks to the beach are narrower.
export const PATH_W = 3.6
// The ring road. Wider than the drives, so it still reads as a street from the beach loop.
export const STREET_W = 5.2
const WALK_W = 2.2

// Street-facing front of every house, lot-local.
export const FACE_Z = 6.4

const CENTER_X = -14
const ROW_Z = -140
const HALF_DEPTH = 10
const PAD_Y = 8.2
// Open ground either side of azul for the beach paths.
const ALLEY = 4
// Back-to-back walls keep a hair between them so their copings never share a face.
const JOIN = 0.08

// Beds follow one pattern: a strip behind the street wall on each side of the gate,
// a strip along the sea wall, and side beds where the house leaves room (sides).
function beds(hx, drive, sides) {
  const inner = hx - WALL_T - 0.4
  const gate0 = drive.x - drive.w / 2 - 0.6
  const gate1 = drive.x + drive.w / 2 + 0.6
  const strip = (x0, x1, z, d) => ({ x: (x0 + x1) / 2, z, w: x1 - x0, d })
  return [
    strip(-inner, gate0, 8.55, 1.8),
    strip(gate1, inner, 8.55, 1.8),
    strip(-inner, inner, -8.65, 1.7),
    ...sides,
  ]
}

// Street palms stand at the same inset on every plot, so they read as one avenue.
function palms(hx, extra = []) {
  return [
    { x: -(hx - 2.6), z: 8.5 },
    { x: hx - 2.6, z: 8.5 },
    { x: -hx * 0.55, z: -8.6 },
    { x: hx * 0.55, z: -8.6 },
    ...extra,
  ]
}

const PLOTS = [
  {
    id: '04',
    hx: 13,
    villa: 'brisa',
    roof: 0xffe9dc,
    paint: STUCCO,
    frame: BLUE_DEEP,
    house: { z: 2.2 },
    drive: { x: 5.2, w: PATH_W, toZ: FACE_Z },
    sides: [{ x: 10.2, z: 0, w: 2.6, d: 8 }],
    service: { x: 2, y: 6.65, z: FACE_Z },
  },
  {
    id: '05',
    hx: 13,
    villa: 'nube',
    roof: 0xc4b6aa,
    paint: TEAL_FADED,
    frame: 0x2c241c,
    house: { z: -0.6 },
    drive: { x: 0, w: PATH_W, toZ: -2 },
    sides: [{ x: -10.6, z: 0, w: 3, d: 8 }, { x: 10.6, z: 0, w: 3, d: 8 }],
    service: { x: -5.4, y: 6.35, z: 5.1 },
  },
  {
    id: '01',
    hx: 16,
    villa: 'azul',
    roof: 0xffffff,
    paint: STUCCO,
    frame: TEAL,
    house: { z: 0.9 },
    drive: { x: 6.4, w: PATH_W, toZ: FACE_Z },
    sides: [{ x: -14.1, z: 0, w: 2.2, d: 8 }, { x: 14.1, z: 0, w: 2.2, d: 8 }],
    extraPalms: [{ x: 0, z: -8.6 }],
    service: { x: 3, y: 7.15, z: FACE_Z },
  },
  {
    id: '02',
    hx: 13,
    villa: 'palma',
    roof: 0xf0e0c8,
    paint: YELLOW_FADED,
    frame: 0x2c241c,
    house: { z: 1.4 },
    drive: { x: 0, w: PATH_W, toZ: FACE_Z },
    sides: [{ x: -11.75, z: 0, w: 1.4, d: 8 }, { x: 11.75, z: 0, w: 1.4, d: 8 }],
    service: { x: 2, y: 6.65, z: FACE_Z },
  },
  {
    id: '03',
    hx: 13,
    villa: 'sol',
    roof: 0xe8d8b8,
    paint: ORANGE_FADED,
    frame: 0x2c241c,
    house: { z: -1.2 },
    drive: { x: 0, w: PATH_W, toZ: -2 },
    sides: [{ x: -10.6, z: 0, w: 3, d: 8 }, { x: 10.6, z: 0, w: 3, d: 8 }],
    service: { x: -5.4, y: 6.45, z: 4.8 },
  },
]

// West to east. Plots either side of azul leave the alley; the others join.
const AZUL = PLOTS.findIndex((plot) => plot.id === '01')

export const LOTS = (() => {
  const spans = PLOTS.slice(1).map((plot, i) => {
    const gap = i === AZUL || i + 1 === AZUL ? ALLEY : JOIN
    return PLOTS[i].hx + gap + plot.hx
  })
  const west = CENTER_X - spans.slice(0, AZUL).reduce((sum, d) => sum + d, 0)
  let x = west
  return PLOTS.map((plot, i) => {
    if (i) x += spans[i - 1]
    return {
      ...plot,
      x,
      z: ROW_Z,
      y: PAD_Y,
      hz: HALF_DEPTH,
      beds: beds(plot.hx, plot.drive, plot.sides),
      palms: palms(plot.hx, plot.extraPalms),
    }
  })
})()

const ROW = {
  x0: LOTS[0].x - LOTS[0].hx,
  x1: LOTS[LOTS.length - 1].x + LOTS[LOTS.length - 1].hx,
  z0: ROW_Z - HALF_DEPTH,
  z1: ROW_Z + HALF_DEPTH,
}

// A car road circles the row at one distance from the outer walls: the street in front,
// the sea road behind, and a bend at each corner.
const VERGE = 1.5
const LOOP = {
  x0: ROW.x0 - VERGE - STREET_W,
  x1: ROW.x1 + VERGE + STREET_W,
  z0: ROW.z0 - VERGE - STREET_W,
  z1: ROW.z1 + VERGE + STREET_W,
}

// Centre line of the street.
export const STREET = { z: LOOP.z1 - STREET_W / 2 }

// Level ground: the plots, the loop, and a margin past it.
const MARGIN = 2.2
export const TERRACE = {
  x0: LOOP.x0 - MARGIN,
  x1: LOOP.x1 + MARGIN,
  z0: LOOP.z0 - MARGIN,
  z1: LOOP.z1 + MARGIN,
  y: PAD_Y,
}

// Down the middle of each alley, from the sea road (z0) to the street (z1).
export const BEACH_PATHS = [-1, 1].map((side) => {
  const azul = LOTS[AZUL]
  return { x: azul.x + side * (azul.hx + ALLEY / 2), z0: LOOP.z0 + STREET_W, z1: LOOP.z1 - STREET_W }
})

// The ring road is one band, STREET_W wide, between two rounded rectangles that share
// their corner centres, so it keeps its width through the bends. The inner radius still
// clears the wall corners by most of a metre.
const BEND = 3
export const RING = {
  outer: { ...LOOP, r: BEND + STREET_W },
  inner: { x0: LOOP.x0 + STREET_W, x1: LOOP.x1 - STREET_W, z0: LOOP.z0 + STREET_W, z1: LOOP.z1 - STREET_W, r: BEND },
}

// The straight slabs across the ring, as rectangles on the ground.
export const PAVING = BEACH_PATHS.flatMap((p, i) => [
  { name: `Pavement_Beach_${i + 1}`, x0: p.x - WALK_W / 2, x1: p.x + WALK_W / 2, z0: p.z0, z1: p.z1 },
  // Landing from the sea road to the top of the beach steps.
  { name: `Pavement_Landing_${i + 1}`, x0: p.x - 2.24, x1: p.x + 2.24, z0: TERRACE.z0 + 0.4, z1: LOOP.z0 },
])

// The beach below the sea road. beachfront.js builds on it; track.js shapes the sand.
// The boardwalk runs along walkZ, parallel to the villas and centred on azul. spurZ is
// where the walk down from each beach path meets the deck, flush with the sand.
export const BEACHFRONT = {
  midX: CENTER_X,
  x0: CENTER_X - 52,
  x1: CENTER_X + 66,
  walkZ: -184,
  spurZ: -173.56,
  bankFootZ: -166,
  z0: -212,
}

// Height of the sand from the terrace edge out to the water, as [z, y].
export const BEACH_PROFILE = [
  [TERRACE.z0, PAD_Y],
  [TERRACE.z0 - 0.7, PAD_Y],
  [BEACHFRONT.bankFootZ, 3.05],
  [BEACHFRONT.spurZ, 2.3],
  [BEACHFRONT.walkZ, 1.0],
  [BEACHFRONT.walkZ - 8, -0.8],
]

// Shade on the sand, clear of the steps, the fire and the net. World metres.
export const BEACH_PALMS = [
  { x: CENTER_X - 46, z: -169.5 },
  { x: CENTER_X - 27, z: -168.5 },
  { x: CENTER_X - 11, z: -168.6 },
  { x: CENTER_X + 11.5, z: -168.8 },
  { x: CENTER_X + 24, z: -169 },
  { x: CENTER_X + 42, z: -169.5 },
]

export function onBeachfront(x, z, pad = 0) {
  return x > BEACHFRONT.x0 - pad && x < BEACHFRONT.x1 + pad && z > BEACHFRONT.z0 - pad && z < TERRACE.z0 + pad
}

export function onTerrace(x, z, pad = 0) {
  return x > TERRACE.x0 - pad && x < TERRACE.x1 + pad && z > TERRACE.z0 - pad && z < TERRACE.z1 + pad
}

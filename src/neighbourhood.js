// The seaside lots by the finish. 04 and 05 sit west of 01, toward the arch.
// This file is the plan; villas.js only builds it.
// Add a lot by adding a record. Pads, gardens, drives, walls, and the paths
// between gates all come from these records.
//
// Each lot is a group named Lot_NN. Its origin is on the pad, in metres.
// +X is east, +Z faces the road. A later model replaces one child and keeps
// that origin:
//   PlaceholderVilla_NN   the house (lot.villa picks the builder)
//   Garden_NN             soil for the beds listed below. Shrubs are instanced in flora.js
//   Pavement_NN           the drive, from drive.toZ out to the street gate
//   Wall_NN_front         street wall, open at the drive
//   Wall_NN_sea           low wall on the water side; it reaches down the shore
//   Wall_NN_west / _east  side walls
// Where two lots face each other within 3 m, those side walls stop and the
// neighbourhood owns the join:
//   Wall_NN_MM            the higher lot's wall, plus the step up from the lower pad
//   Pavement_NN_MM        footpath out of one gate, along the street, into the next
//
// Beds, palms, and the drive are in lot-local metres. w runs along X, d along Z.
// Palms and shrubs stand in the gardens; flora.js instances them. The drive's toZ is
// the house face it stops at. y is the pad height.
// paint is the stucco, on the house and its walls. frame is the window surround.

export const PAD_BLEND = 14

export const WALL_H = 1.9
export const SEA_WALL_H = 1.05
export const WALL_T = 0.4
export const PATH_W = 2.2

// The ground mesh is a 2 m grid. The street path sits on the next line north
// of the walls, so its slabs ride the graded shelf rather than the pad edge.
export function pathLinkZ(a, b) {
  const front = Math.max(a.z + a.hz, b.z + b.hz)
  const grid = Math.floor(front / 2) * 2 + 2
  return grid + PATH_W / 2 + 0.08
}

export const LOTS = [
  {
    id: '04',
    x: -42,
    z: -144,
    y: 8,
    hx: 12,
    hz: 9,
    villa: 'brisa',
    paint: 0xe39470,
    frame: 0x2c241c,
    drive: { x: 5.2, w: 3.6, toZ: 4.3 },
    beds: [
      { x: 9.8, z: 0, w: 2.2, d: 6 },
      { x: 0.4, z: -7.7, w: 10, d: 1.4 },
      { x: -2.2, z: 6.6, w: 5, d: 2.8 },
    ],
    palms: [
      { x: 10.05, z: -2.2 },
      { x: 9.7, z: 2.45 },
      { x: -4.15, z: 7.2 },
    ],
  },
  {
    id: '05',
    x: -15,
    z: -140,
    y: 8.3,
    hx: 13,
    hz: 10,
    villa: 'nube',
    paint: 0x73c4bc,
    frame: 0x2c241c,
    drive: { x: 0, w: 3.6, toZ: 7.1 },
    beds: [
      { x: -10.6, z: 0, w: 3.2, d: 8 },
      { x: 10.6, z: 0, w: 3.2, d: 8 },
      { x: 0, z: -7.8, w: 12, d: 2.4 },
    ],
    palms: [
      { x: -10.4, z: -3.3 },
      { x: -10.8, z: 2.8 },
      { x: 10.8, z: -2.8 },
      { x: 10.5, z: 3.3 },
      { x: -1.5, z: -7.45 },
    ],
  },
  {
    id: '01',
    x: 16,
    z: -146,
    y: 9.5,
    hx: 16,
    hz: 10,
    villa: 'azul',
    paint: 0xe6ddd0,
    frame: 0x2aa3b0,
    drive: { x: 6.4, w: 3.6, toZ: 5.6 },
    beds: [
      { x: -14.3, z: -1, w: 2.2, d: 7 },
      { x: -1, z: -7.7, w: 16, d: 2.8 },
      { x: 12.6, z: 7.4, w: 5, d: 3.4 },
    ],
    palms: [
      { x: -14.35, z: 1.8 },
      { x: -14.3, z: -3.8 },
      { x: -7.4, z: -7.2 },
      { x: 0.2, z: -8.5 },
      { x: 4.8, z: -7.7 },
    ],
  },
  {
    id: '02',
    x: 46,
    z: -134,
    y: 11.1,
    hx: 13,
    hz: 10,
    villa: 'palma',
    paint: 0xe6ae2e,
    frame: 0x2c241c,
    drive: { x: 0, w: 3.6, toZ: 5.1 },
    beds: [
      { x: -11.7, z: 0, w: 1.4, d: 6.5 },
      { x: 11.7, z: 0, w: 1.4, d: 6.5 },
      { x: 0, z: -7.8, w: 14, d: 2.6 },
    ],
    palms: [
      { x: -8.4, z: 7.15 },
      { x: 8.2, z: 6.9 },
      { x: -5.5, z: -7.6 },
      { x: 5.6, z: -7.85 },
    ],
  },
  {
    id: '03',
    x: 74,
    z: -148,
    y: 12.9,
    hx: 13,
    hz: 10,
    villa: 'sol',
    paint: 0xc46b48,
    frame: 0x2c241c,
    drive: { x: 0, w: 3.6, toZ: 7.7 },
    beds: [
      { x: -10.6, z: 0, w: 3.2, d: 8 },
      { x: 10.6, z: 0, w: 3.2, d: 8 },
      { x: 0, z: -8.1, w: 10, d: 2 },
    ],
    palms: [
      { x: -10.3, z: -3.2 },
      { x: 10.4, z: 3.2 },
      { x: -4.0, z: -8.0 },
      { x: 4.1, z: -8.15 },
    ],
  },
]

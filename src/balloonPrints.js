import * as THREE from 'three/webgpu'
import {
  BLUE, BLUE_DEEP, CHARCOAL, CREAM, GREEN, MAGENTA, ORANGE, RED, RED_FADED, TEAL, TEAL_FADED, YELLOW,
} from './palette.js'

// Balloon prints in the style of the ones over Teotihuacán: every fabric panel is one flat color,
// and the color steps up or down a row from one panel to the next, so bands flow round the envelope
// as pixel stairs. Each print is a tiny image, one pixel per panel.
// The envelope has 10 gores of 3 flat facets, so 30 columns put every panel edge on a real crease.
export const COLS = 30
// Rows up the fabric that keep the panels about square at the widest point.
export const ROWS = 22
// Dark scorch skirt over the burner.
const SKIRT = 2

const mod = (n, m) => ((n % m) + m) % m
// Staircase up and down again, one row per panel. Periods must divide COLS to close the loop.
const zigzag = (c, period) => Math.abs(mod(c, period) - period / 2)
const wave = (c, turns, height) => Math.round(Math.sin((c / COLS) * turns * Math.PI * 2) * height)
const pick = (colors, i) => colors[mod(Math.floor(i), colors.length)]

// Stepped pyramid with a small diamond in the gap between two. 10 columns by 10 rows.
const PYRAMIDS = [
  '....##....',
  '....##....',
  '...####...',
  '..##oo##..',
  '.##oooo##.',
  '##oo..oo##',
  '#oo....oo#',
  'oo..xx..oo',
  'o..xxxx..o',
  '....xx....',
]

const RAINBOW = [RED, ORANGE, YELLOW, GREEN, TEAL, BLUE, BLUE_DEEP, RED_FADED, MAGENTA, ORANGE]
const ROSE = [CREAM, YELLOW, MAGENTA, MAGENTA, RED, RED_FADED]

// (column, row) to color. Row 0 is the mouth. Spirals need a color count that divides COLS.
// Same order as SPOTS in balloons.js. The eighth and ninth are in the opening shot.
const PRINTS = [
  // Rainbow stairs climbing round and round.
  { skirt: BLUE_DEEP, at: (c, r) => pick(RAINBOW, r + c) },
  // Spiral stairs that turn back on themselves at the widest point.
  {
    skirt: RED_FADED,
    at: (c, r) => pick([GREEN, GREEN, YELLOW, ORANGE, RED, RED, RED_FADED, BLUE_DEEP, TEAL, TEAL_FADED], c + Math.abs(r - 12)),
  },
  // Cool stairs that swing back and forth.
  { skirt: BLUE_DEEP, at: (c, r) => pick([BLUE_DEEP, BLUE, TEAL, TEAL_FADED, CREAM, TEAL_FADED, TEAL, BLUE], r + wave(c, 2, 4)) },
  // Pink stairs that turn round halfway.
  { skirt: CHARCOAL, at: (c, r) => pick(ROSE, r + zigzag(c, 30)) },
  // Nested stepped diamonds, like an ojo de dios.
  {
    skirt: CHARCOAL,
    at: (c, r) => pick([YELLOW, ORANGE, RED, MAGENTA, BLUE_DEEP, TEAL, CREAM], zigzag(c, 10) + Math.abs(mod(r - 2, 10) - 5)),
  },
  // Stepped pyramids.
  {
    skirt: RED_FADED,
    at: (c, r) => ({ '#': CREAM, o: ORANGE, x: TEAL, '.': r % 20 < 10 ? MAGENTA : RED_FADED })[PYRAMIDS[9 - mod(r - 2, 10)][mod(c, 10)]],
  },
  // Sarape: fine stripes between broad ones, pulled into points.
  {
    skirt: BLUE_DEEP,
    at: (c, r) => pick([RED, RED, ORANGE, YELLOW, CREAM, TEAL, BLUE_DEEP, BLUE_DEEP, TEAL, CREAM, MAGENTA, MAGENTA], r + zigzag(c, 6)),
  },
  // Broad chevrons, red to blue and back.
  {
    skirt: BLUE_DEEP,
    at: (c, r) => pick([YELLOW, YELLOW, ORANGE, RED, RED, BLUE_DEEP, BLUE_DEEP, BLUE_DEEP, RED, RED, ORANGE], r + zigzag(c, 10)),
  },
  // Rose stairs on a rolling wave that leans as it climbs.
  { skirt: CHARCOAL, at: (c, r) => pick([MAGENTA, RED, ORANGE, YELLOW, CREAM, TEAL], r + c + wave(c + r, 2, 2)) },
]

// All prints stacked in one texture, ROWS pixels each.
export function printAtlas(count) {
  const data = new Uint8Array(COLS * ROWS * count * 4)
  for (let i = 0; i < count; i++) {
    const print = PRINTS[i % PRINTS.length]
    for (let r = 0; r < ROWS; r++) {
      for (let c = 0; c < COLS; c++) {
        const hex = r < SKIRT ? print.skirt : print.at(c, r)
        data.set([hex >> 16, (hex >> 8) & 255, hex & 255, 255], ((i * ROWS + r) * COLS + c) * 4)
      }
    }
  }
  const atlas = new THREE.DataTexture(data, COLS, ROWS * count)
  atlas.colorSpace = THREE.SRGBColorSpace
  atlas.wrapS = THREE.RepeatWrapping
  atlas.magFilter = THREE.LinearFilter
  atlas.minFilter = THREE.LinearFilter
  atlas.needsUpdate = true
  return atlas
}

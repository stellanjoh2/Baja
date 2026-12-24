// Makes the cliffs steeper: right below its brink the ground drops away, and the rubble runs out flatter at the foot.
// It only takes ground away, and none that a triangle touching a truck's reach stands on. terrain.js hands over the
// ground as it was; after that cutAt answers from a grid. src/cliffEdge.js lays a rock edge along the brinks.
import { wallAt } from './cliffWalls.js'
import { byHairpinStep } from './hairpinStep.js'
import { lerp } from './math.js'
import { closest } from './nearest.js'
import { onBeachfront, onTerrace } from '../neighbourhood.js'
import { onMission } from '../missionSite.js'

// Cosine of the angle from which ground can be a cliff: 30 degrees.
const STEEP = 0.87
// Anything smaller is a hump. Square meters, and meters from foot to top.
const AREA = 150
const TALL = 5
const SMALL = { area: 12, tall: 1.5 }

// The corners of the ground mesh's finest cells.
const X0 = -260
const Z0 = -200
const CELL = 2
const COLS = 261
const ROWS = 201
// Only blocks of this many cells whose corners differ by this many meters are looked at closely.
const BLOCK = 4
const RISE = 1.6
// How much steeper: the share of a bank's height left at each share of the way up is raised to this power.
const POWER = 2
// The most taken away, in meters.
const DEEPEST = 4.5
// A ground triangle is this long at most, so what is cut this far past the reach line can't tilt drivable ground.
const CLEAR = CELL * Math.SQRT2
// Meters kept as they are round what is built. The bridges are nearer the road than the reach line.
const BUILT_ROOM = 8
// The big screens, whose feet stand near a brink (SIGNS in billboards.js, which needs this ground first).
const SCREENS = [{ x: -124.7, z: 109.35 }, { x: 31.54, z: 79.89 }]
const SCREEN_ROOM = 5
export const underScreen = (x, z) => SCREENS.some((s) => Math.hypot(x - s.x, z - s.z) < SCREEN_ROOM)

let cuts = null
let banked = null
// The uncut heights already worked out, for the ground mesh to use again.
let uncut = null

// Steep triangles that share a corner make one bank; low humps are dropped.
// near(v): whether a corner is by a bridge, where low and narrow ones count too.
export function findBanks(positions, indices, past, water, near = () => false) {
  const parent = new Int32Array(positions.length / 3).map((_, i) => i)
  const root = (v) => {
    while (parent[v] !== v) v = parent[v] = parent[parent[v]]
    return v
  }
  const steep = []
  for (let t = 0; t < indices.length; t += 3) {
    const [a, b, c] = [indices[t], indices[t + 1], indices[t + 2]]
    const y = (positions[a * 3 + 1] + positions[b * 3 + 1] + positions[c * 3 + 1]) / 3
    if (!(y >= water)) continue
    const e = [0, 1, 2].map((k) => positions[b * 3 + k] - positions[a * 3 + k])
    const f = [0, 1, 2].map((k) => positions[c * 3 + k] - positions[a * 3 + k])
    const up = e[2] * f[0] - e[0] * f[2]
    const size = Math.hypot(e[1] * f[2] - e[2] * f[1], up, e[0] * f[1] - e[1] * f[0])
    if (size === 0 || Math.abs(up) > size * STEEP || Math.min(past(a), past(b), past(c)) < 0) continue
    steep.push({ a, b, c, area: size / 2, low: y, high: y })
    parent[root(b)] = root(a)
    parent[root(c)] = root(a)
  }
  const banks = new Map()
  for (const t of steep) {
    const key = root(t.a)
    const bank = banks.get(key)
    if (!bank) banks.set(key, { ...t })
    else {
      bank.area += t.area
      bank.low = Math.min(bank.low, t.low)
      bank.high = Math.max(bank.high, t.high)
    }
  }
  return steep.filter((t) => {
    const bank = banks.get(root(t.a))
    if (bank.area >= AREA && bank.high - bank.low >= TALL) return true
    return near(t.a) && bank.area >= SMALL.area && bank.high - bank.low >= SMALL.tall
  })
}

function mayCut(x, z, past) {
  if (past < CLEAR || underScreen(x, z) || onTerrace(x, z, BUILT_ROOM) || onBeachfront(x, z, BUILT_ROOM) || onMission(x, z, BUILT_ROOM) || byHairpinStep(x, z, 8)) return 0
  return 1 - wallAt(closest(x, z))
}

// height(x, z), past(x, z): the uncut ground, and meters past the reach line.
export function cutCliffs({ height, past, water }) {
  const count = COLS * ROWS
  const positions = new Float64Array(count * 3).fill(NaN)
  const pastOf = new Float32Array(count)
  const known = new Uint8Array(count)
  const at = (v) => {
    if (known[v]) return positions[v * 3 + 1]
    known[v] = 1
    const x = X0 + (v % COLS) * CELL
    const z = Z0 + Math.floor(v / COLS) * CELL
    positions[v * 3] = x
    positions[v * 3 + 1] = height(x, z)
    positions[v * 3 + 2] = z
    return positions[v * 3 + 1]
  }
  const indices = []
  for (let j = 0; j + BLOCK < ROWS; j += BLOCK) {
    for (let i = 0; i + BLOCK < COLS; i += BLOCK) {
      const v = j * COLS + i
      const corners = [v, v + BLOCK, v + BLOCK * COLS, v + BLOCK * COLS + BLOCK].map(at)
      const top = Math.max(...corners)
      if (top < water || top - Math.min(...corners) < RISE) continue
      for (let jj = 0; jj <= BLOCK; jj++) for (let ii = 0; ii <= BLOCK; ii++) at(v + jj * COLS + ii)
      for (let jj = 0; jj < BLOCK; jj++) {
        for (let ii = 0; ii < BLOCK; ii++) {
          const a = v + jj * COLS + ii
          indices.push(a, a + COLS, a + 1, a + 1, a + COLS, a + COLS + 1)
        }
      }
    }
  }
  const reach = (v) => (pastOf[v] ||= past(positions[v * 3], positions[v * 3 + 2]))
  const bank = new Uint8Array(count)
  for (const t of findBanks(positions, indices, reach, water)) bank[t.a] = bank[t.b] = bank[t.c] = 1

  // From a corner straight up (or down) the bank to where it ends.
  const walk = (v, way) => {
    for (let n = 0; n < 24; n++) {
      let next = v
      let best = 0
      for (const [i, j] of [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]]) {
        const u = v + i + j * COLS
        const rise = (way * (positions[u * 3 + 1] - positions[v * 3 + 1])) / Math.hypot(i, j)
        if (rise > best) {
          best = rise
          next = u
        }
      }
      if (next === v || !bank[next]) return positions[v * 3 + 1]
      v = next
    }
    return positions[v * 3 + 1]
  }
  const raw = new Float32Array(count)
  for (let v = 0; v < count; v++) {
    if (!bank[v]) continue
    const share = mayCut(positions[v * 3], positions[v * 3 + 2], reach(v))
    if (share === 0) continue
    const high = walk(v, 1)
    const low = Math.max(walk(v, -1), water)
    const y = positions[v * 3 + 1]
    if (high - low < 1 || y <= low) continue
    const f = (y - low) / (high - low)
    raw[v] = Math.min(DEEPEST, (f - f ** POWER) * (high - low)) * share
  }
  // Smoothed along the bank, but not across the brink, which has to stay sharp.
  cuts = new Float32Array(count)
  for (let v = 0; v < count; v++) {
    if (raw[v] === 0) continue
    let sum = raw[v] * 2
    let n = 2
    for (const u of [v - 1, v + 1, v - COLS, v + COLS]) {
      if (!bank[u]) continue
      sum += raw[u]
      n++
    }
    cuts[v] = Math.min(sum / n, positions[v * 3 + 1] - water)
    if (cuts[v] < 0.05) cuts[v] = 0
  }
  banked = bank
  uncut = positions
}

// Meters of ground taken away here.
export function cutAt(x, z) {
  if (!cuts) return 0
  const u = (x - X0) / CELL
  const w = (z - Z0) / CELL
  const i = Math.floor(u)
  const j = Math.floor(w)
  if (i < 0 || j < 0 || i >= COLS - 1 || j >= ROWS - 1) return 0
  const v = j * COLS + i
  if (cuts[v] + cuts[v + 1] + cuts[v + COLS] + cuts[v + COLS + 1] === 0) return 0
  return lerp(lerp(cuts[v], cuts[v + 1], u - i), lerp(cuts[v + COLS], cuts[v + COLS + 1], u - i), w - j)
}

// The ground at a corner of the grid if it is known already, else NaN.
export function cornerHeight(x, z) {
  const i = (x - X0) / CELL
  const j = (z - Z0) / CELL
  if (!Number.isInteger(i) || !Number.isInteger(j) || i < 0 || j < 0 || i >= COLS || j >= ROWS) return NaN
  const v = j * COLS + i
  return uncut[v * 3 + 1] - cuts[v]
}

// 1 on the banks, 0 off them, at the corners of the grid: for cliffEdge.js to find the brinks in.
export const bankGrid = () => ({ x0: X0, z0: Z0, cell: CELL, cols: COLS, rows: ROWS, bank: banked })

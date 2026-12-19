// What the ground is made of at a point: tint, distance to water, layer weights.
import { TERRACE } from '../neighbourhood.js'
import { band, clamp, lerp, smoothstep } from './math.js'
import { inBay } from './detours.js'
import { ROAD_CORE, ROAD_HALF, SHOULDER } from './profile.js'
import { bayAlong, coastShore } from './seaRoads.js'
import { BRIDGE_END, bridgeAlong, bridgeOf } from './bridges.js'
import { paddockInside, PAVE_HALF } from './paddockGround.js'
import { laneSand } from './villaGround.js'
import { terrainHeight, WATER_LEVEL } from './terrain.js'

// 1 in the park inside the beach loop, where the ground is soil for the lawn instead of sand.
function parkSoil(q) {
  if (q.lateral >= 0 || !inBay(q.t)) return 0
  return band(bayAlong(q), 0.1, 0.98, 0.08) * smoothstep((q.dist - 6.2) / 2) * (1 - smoothstep((q.dist - 30) / 8))
}

// The same on the sea side, from the bridge to where the beach narrows: soil for a lawn (flora.js
// SEA_LAWNS) down to a strip of sand along the water. h is the ground height.
function seaSoil(q, h) {
  if (q.lateral <= 0 || !inBay(q.t)) return 0
  const along = band(bayAlong(q), 0.01, 0.32, 0.06)
  return along * smoothstep((q.dist - 6.5) / 2) * (1 - smoothstep((q.dist - 36) / 8)) * smoothstep((h - WATER_LEVEL - 0.6) / 1.1)
}

// The terrace is sand. A short feather keeps the cut from ringing it.
function yardSand(x, z) {
  const dx = Math.max(TERRACE.x0 - x, x - TERRACE.x1, 0)
  const dz = Math.max(TERRACE.z0 - z, z - TERRACE.z1, 0)
  return 1 - smoothstep(Math.hypot(dx, dz) / 4)
}

function mixColor(a, b, t) {
  return [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
}

// Multiplies the blended ground textures: large-scale shading and regional tint.
export function groundTint(x, z, h) {
  let col = [1, 1, 1]
  if (h < -5) col = mixColor(col, [1.1, 0.82, 0.72], smoothstep((-5 - h) / 3))
  const shore = smoothstep((4.2 - h) / 3.5) * (1 - smoothstep((-1.5 - h) / 2.5))
  if (shore > 0) col = mixColor(col, [1.12, 0.95, 0.78], shore * 0.5)
  const od = Math.hypot(x, z)
  if (od < 62) col = mixColor(col, [0.82, 0.86, 0.9], smoothstep((62 - od) / 8))
  const shade = clamp(0.86 + h * 0.008, 0.72, 1.08)
  return [col[0] * shade, col[1] * shade, col[2] * shade]
}

// Distance to the nearest water, in meters. One chamfer pass over the terrain,
// so every shoreline — coast and river — can pick up sand without a search per vertex.
const SHORE_STEP = 4
let shoreField = null

function shoreDistance(x, z) {
  if (!shoreField) shoreField = buildShoreField()
  const { dist, cols, rows, x0, z0 } = shoreField
  const u = (x - x0) / SHORE_STEP
  const v = (z - z0) / SHORE_STEP
  if (u < 0 || v < 0 || u > cols - 1 || v > rows - 1) return 0
  const i = Math.floor(u)
  const j = Math.floor(v)
  const tx = u - i
  const ty = v - j
  const at = (ii, jj) => dist[Math.min(jj, rows - 1) * cols + Math.min(ii, cols - 1)]
  const cell =
    at(i, j) * (1 - tx) * (1 - ty) +
    at(i + 1, j) * tx * (1 - ty) +
    at(i, j + 1) * (1 - tx) * ty +
    at(i + 1, j + 1) * tx * ty
  return cell * SHORE_STEP
}

function buildShoreField() {
  const x0 = -272
  const z0 = -212
  const cols = 136
  const rows = 106
  const dist = new Float32Array(cols * rows)
  dist.fill(1e6)
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      if (terrainHeight(x0 + i * SHORE_STEP, z0 + j * SHORE_STEP) < WATER_LEVEL + 0.2) dist[j * cols + i] = 0
    }
  }
  const ortho = 1
  const diag = Math.SQRT2
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const n = j * cols + i
      let d = dist[n]
      if (i > 0) d = Math.min(d, dist[n - 1] + ortho)
      if (j > 0) d = Math.min(d, dist[n - cols] + ortho)
      if (i > 0 && j > 0) d = Math.min(d, dist[n - cols - 1] + diag)
      if (i + 1 < cols && j > 0) d = Math.min(d, dist[n - cols + 1] + diag)
      dist[n] = d
    }
  }
  for (let j = rows - 1; j >= 0; j--) {
    for (let i = cols - 1; i >= 0; i--) {
      const n = j * cols + i
      let d = dist[n]
      if (i + 1 < cols) d = Math.min(d, dist[n + 1] + ortho)
      if (j + 1 < rows) d = Math.min(d, dist[n + cols] + ortho)
      if (i + 1 < cols && j + 1 < rows) d = Math.min(d, dist[n + cols + 1] + diag)
      if (i > 0 && j + 1 < rows) d = Math.min(d, dist[n + cols - 1] + diag)
      dist[n] = d
    }
  }
  return { dist, cols, rows, x0, z0 }
}

// Beach sand where land meets water. A low apron stays sand well inland; a steep
// bank only gets a strip at the water, so the rock above it stays put. Underwater
// the sand stops once the bottom drops out of the shallows.
// shoreDist is meters to the nearest water; rise is meters above the waterline.
// coast (0 to 1) is the ocean drive, where the bluff runs straight into the water: rock and
// scrub reach the waterline and only a thin wet strip stays sand.
export function beachWeight(shoreDist, rise, x, z, coast = 0) {
  const reach = lerp(lerp(36, 14, smoothstep(Math.max(0, rise) / 6)), 1, coast)
  const wobble = Math.sin(x * 0.09 + z * 0.07) * 2.2 + Math.sin(z * 0.16 - x * 0.05) * 1.4
  let cover = 1 - smoothstep((shoreDist - reach + 8 + wobble) / 10)
  if (rise < 0) cover *= 1 - smoothstep((-0.6 - rise) / 2.2)
  return cover
}

function beachCover(x, z, h, q) {
  return beachWeight(shoreDistance(x, z), h - WATER_LEVEL, x, z, coastShore(q))
}

// Texture layer weights (desert, road edge, road center, racing line), in GROUND_LAYERS order.
// Edges wander so the bands do not read as parallel stripes along the centerline.
export function groundLayers(x, z, q, h) {
  const wobble = Math.sin(x * 0.23 + z * 0.11) * 0.9 + Math.sin(z * 0.31 - x * 0.17 + 1.3) * 0.6
  const d = q.dist + wobble
  // The riverbed and banks under the bridge are plain ground, not road.
  const sunk = smoothstep((bridgeOf(q).h - 1 - h) / 2) * (1 - smoothstep((bridgeAlong(q) - BRIDGE_END) / 6))
  // Pure sand holds through the road core, then soft-fades into dirt / desert.
  // Along the ocean drive it is bare rock right up to the shoulder: bluff and sea bank alike.
  const bluff = coastShore(q) * smoothstep((d - (q.lateral > 0 ? 6 : 7.5)) / (q.lateral > 0 ? 1.5 : 3))
  const center = (1 - smoothstep((d - ROAD_CORE) / (ROAD_HALF + 2.5 - ROAD_CORE))) * (1 - sunk) * (1 - bluff)
  const worn = (1 - smoothstep((d - SHOULDER + 1) / 10)) * (1 - sunk) * (1 - bluff)
  const edge = worn * (1 - center)
  // Packed clean sand down the middle, with its own wander so it drifts off-center.
  const drift = Math.sin(x * 0.13 - z * 0.19 + 0.7) * 0.8 + Math.sin(z * 0.27 + x * 0.09 + 2.1) * 0.5
  const line = center * (1 - smoothstep((q.dist + drift - 1.4) / 2.4))
  const desert = 1 - center - edge
  // Beach sand replaces rock and dirt along the water. The shader height-blend
  // frays that seam, so stone still grains through where the two meet.
  // Round the beach loop a worn shoulder of dirt shows through, or the road is lost in the sand.
  const rim = inBay(q.t) && q.lateral > 0 ? band(bayAlong(q), 0.1, 0.95, 0.08) * (1 - smoothstep(Math.abs(d - 8.6) / 2.8)) : 0
  const beach = beachCover(x, z, h, q) * (1 - parkSoil(q)) * (1 - seaSoil(q, h)) * (1 - rim * 0.75)
  const taken = (desert + edge) * beach
  const weights = [desert * (1 - beach), edge * (1 - beach), center - line + taken, line]
  // Fine sand on the pit and the lanes into it. The racing line stays asphalt.
  const reach = paddockInside(x, z)
  if (reach > -2.4) {
    const cover = smoothstep(reach >= 0 ? 1 : 1 + reach / 2.4)
    const offLane = smoothstep((q.dist - PAVE_HALF) / 2)
    const t = cover * offLane
    weights[0] *= 1 - t
    weights[1] *= 1 - t
    weights[2] *= 1 - t
    weights[3] = weights[3] * (1 - t) + t
  }
  // Building pads and the lane down from the road are sand, not the rock desert.
  const sand = Math.max(yardSand(x, z), laneSand(x, z))
  if (sand > 0) {
    const rock = (weights[0] + weights[1]) * sand
    weights[0] *= 1 - sand
    weights[1] *= 1 - sand
    weights[2] += rock
  }
  return weights
}

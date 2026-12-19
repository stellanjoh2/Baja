// The two river crossings cut into the ground.
import { lerp, smoothstep } from './math.js'
import { CROSSING, GORGE } from './detours.js'
import { BRIDGE_END, bridgeOf, bridgePt, BRIDGES, gorgePt, WING_END } from './bridges.js'

const RIVER_BED = -2.8

// River crossing under the bridge: u along the road through its middle, v to the left of the
// bridge, bending with it so the banks meet the abutments. Below the deck the banks climb steeply into the abutments; away from it they ease into
// the country. It fans out to the left into the sea and narrows inland on the right.
export function riverFloor(x, z) {
  const dx = x - bridgePt.x
  const dz = z - bridgePt.z
  const u = dx * bridgePt.fx + dz * bridgePt.fz
  const out = Math.abs(u)
  const bend = Math.min(out, WING_END + 4) ** 2 / (2 * CROSSING.r)
  // The wing walls flare, so past the parapets the ground has to carry on out to them.
  const flare = 5.5 * smoothstep((out - BRIDGE_END + 3) / 7)
  const v = dx * bridgePt.fz - dz * bridgePt.fx - bend - flare
  // Ease off before the footprint edge. A hard stop left single grid vertices
  // standing in the sea, a few meters above the bed.
  const sea = 1 - smoothstep((v - 58) / 24)
  const inlandFade = 1 - smoothstep((-v - 48) / 22)
  const side = 1 - smoothstep((Math.abs(u) - 52) / 24)
  const w = sea * inlandFade * side
  if (w <= 0) return null
  const inland = smoothstep((-v - 10) / 25)
  const meander = Math.sin((v + 10) * 0.07) * 5 * inland
  const half = 12.5 + 8 * smoothstep((v - 6.4) / 4) + Math.max(0, v - 7) * 0.6 - 3 * inland
  const d = Math.abs(u - meander) - half
  // Left of the bridge the ground falls away at its outer wall so the whole span shows;
  // on the right the bank stays up beside the abutments to catch cars that miss the deck.
  const slope = lerp(0.45, 3, 1 - (v > 0 ? smoothstep((v - 5.8) / 1.2) : smoothstep((-v - 7) / 5)))
  const bed = RIVER_BED + Math.sin(x * 0.09 + z * 0.05) * 0.4
  const floor = d < 4.2 ? lerp(bed, 2.2, smoothstep(d / 4.2)) : 2.2 + (d - 4.2) * slope
  return { y: floor + Math.max(0, -v - 55) * 0.6, w }
}

// The river through the gorge, from the lake under the tall bridge to the sea: u along the road
// through the middle of the bridge, v to its left, toward the sea, bending with the road so the
// banks meet the abutments. Returns the floor, how strongly it cuts, and meters past the bed.
const GORGE_BED = { half: 11.5, away: 9 }
const GORGE_SLOPE = { deck: 1.6, away: 0.95 }
// Where bank meets plain the rim is rounded over this many meters of height.
const GORGE_RIM = 2.4

export function gorgeFloor(x, z) {
  const dx = x - gorgePt.x
  const dz = z - gorgePt.z
  const along = dx * gorgePt.fx + dz * gorgePt.fz
  if (Math.abs(along) > 75) return null
  const v = dx * gorgePt.fz - dz * gorgePt.fx + Math.min(Math.abs(along), WING_END + 4) ** 2 / (2 * GORGE.r)
  if (v < -50 || v > 98) return null
  const out = smoothstep((Math.abs(v) - 8) / 14)
  // Straightens toward due south below the bridge, with a slight wander.
  const u = along + 0.2 * Math.max(0, v - 8) - Math.sin(v * 0.085) * 2.6 * out
  // It opens out into the lake and the sea, where the west bank swings away the most.
  const half = lerp(GORGE_BED.half, GORGE_BED.away, out) + Math.max(0, -v - 14) * 0.55 + Math.max(0, v - 40) * (u > 0 ? 0.7 : 0.25)
  const d = Math.abs(u) - half
  const slope = lerp(GORGE_SLOPE.deck, GORGE_SLOPE.away, smoothstep((Math.abs(v) - 9) / 10))
  const bed = RIVER_BED + Math.sin(x * 0.09 + z * 0.05) * 0.4
  const rough = Math.sin(x * 0.31 + z * 0.17) * 0.5 + Math.sin(z * 0.43 - x * 0.21) * 0.35
  const y = d < 4.2 ? lerp(bed, 2.2, smoothstep(d / 4.2)) : 2.2 + (d - 4.2) * slope + rough * out * smoothstep((d - 4.2) / 4)
  const w = (1 - smoothstep((v - 78) / 20)) * (1 - smoothstep((-v - 34) / 16)) * (1 - smoothstep((Math.abs(u) - 50) / 20))
  return w > 0 ? { y, w, d } : null
}

export function gorgeCut(x, z, h, q, fromBridge) {
  const gorge = gorgeFloor(x, z)
  if (!gorge) return h
  // Smooth minimum, so the rim is worn round instead of a knife edge.
  const k = Math.max(GORGE_RIM - Math.abs(h - gorge.y), 0) / GORGE_RIM
  const cut = Math.min(h, gorge.y) - k * k * GORGE_RIM * 0.25
  // Roads that only pass by keep their ground.
  const onSpan = bridgeOf(q) === BRIDGES[1] ? 1 - smoothstep((fromBridge - 26) / 8) : 0
  return lerp(h, cut, gorge.w * Math.max(onSpan, smoothstep((q.dist - 9) / 9)))
}

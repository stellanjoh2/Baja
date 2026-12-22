// Where both stone bridges stand, and how the ground meets their decks.
import { clamp, lerp, smoothstep } from './math.js'
import { arcPoints } from './curves.js'
import { BRIDGE_T, GORGE } from './detours.js'
import { LENGTH, pointAtS, pointAtT } from './centerline.js'
import { closest } from './nearest.js'
import { landform } from './landform.js'

export const bridgePt = pointAtT(BRIDGE_T)
const BRIDGE_H = landform(bridgePt.x, bridgePt.z)
const gorgeMid = arcPoints(GORGE.cx, GORGE.cz, GORGE.r, GORGE.mid, GORGE.mid, 1)[0]
export const gorgePt = pointAtS(closest(gorgeMid.x, gorgeMid.z).s)
// A little over the land, so the jump comes down level and the climb on the far side is shorter.
const GORGE_H = landform(gorgePt.x, gorgePt.z) + 1
// The road eases from a deck to the land over BRIDGE_EASE m, longer either side of the tall one:
// level from the jump's landing, or trucks hop again off the lip of the deck, and up the hill past it.
export const BRIDGE_EASE = 10
export const GORGE_EASE = [26, 32]
// Stone bridges from scripts/bridge_blender.py: decks run ±BRIDGE_END along the road, parapets
// stand inside BRIDGE_HALF, and the paving sits DECK_LIFT above the flattened road, at h. Both
// models bend right; mirrored, one follows a bend to the left. hidden is how far in from the deck's
// end the ground may run under it without showing in the last arch.
export const BRIDGES = [
  { name: 'StoneBridge', url: '/models/stone_bridge.glb', pt: bridgePt, h: BRIDGE_H, mirror: true, hidden: 5.5 },
  { name: 'TallBridge', url: '/models/tall_bridge.glb', pt: gorgePt, h: GORGE_H, mirror: false, hidden: 2.7 },
]
export const BRIDGE_END = 22.5
export const WING_END = 28
export const WING_X = 10.5
export const BRIDGE_INNER = 5.9
export const BRIDGE_HALF = 6.4
export const DECK_LIFT = 0.04
// The ground laps over each deck end like blown sand, so there is no step or slot where they meet.
// It crosses the deck about LAP_IN m from the end, stands LAP_RISE above it at the end, and fills
// the mouth out to LAP_SIDE past the wing walls, so the 2 m grid can't sag at the foot of a post.
// Further in it runs under the deck, inside the solid abutment (BRIDGES.hidden), to keep the
// crossing shallow.
export const LAP_IN = 2.5
const LAP_RISE = 0.05
const LAP_SIDE = 2
// The deck sand that has to hide the crossing, and where tires on the deck start to count as paved.
export const DECK_SAND = 4

// The road-side face of the walls on both bridges, one per side: in along a wing wall, over the
// bridge and out along the far wing, as points about half a meter apart. Same shape as
// roadBarrierFaces, for barrierGlide.js. solid: stone, so nothing ever goes over it. ax, az
// runs down the road, which on a wing is not along the wall.
export function bridgeWallFaces() {
  const STEP = 0.5
  return BRIDGES.flatMap(({ pt, h }) => [-1, 1].map((side) => {
    const at = (along, lateral) => {
      const p = pointAtS(pt.s + along)
      return { x: p.x + p.fz * side * lateral, z: p.z - p.fx * side * lateral, ax: p.fx, az: p.fz }
    }
    const corners = [at(-WING_END, WING_X - 0.25)]
    const n = Math.round((2 * BRIDGE_END) / STEP)
    for (let i = 0; i <= n; i++) corners.push(at(-BRIDGE_END + i * STEP, BRIDGE_INNER))
    corners.push(at(WING_END, WING_X - 0.25))
    // The wings are straight, so they are cut up to match the rest.
    const line = [corners[0]]
    for (let i = 1; i < corners.length; i++) {
      const [a, b] = [corners[i - 1], corners[i]]
      const cuts = Math.max(1, Math.round(Math.hypot(b.x - a.x, b.z - a.z) / STEP))
      for (let k = 1; k <= cuts; k++) line.push({ ...b, x: lerp(a.x, b.x, k / cuts), z: lerp(a.z, b.z, k / cuts) })
    }
    const points = line.map((p, i) => {
      // Read a meter to each side, which rounds the corner where a wing meets the bridge.
      const a = line[Math.max(0, i - 2)]
      const b = line[Math.min(line.length - 1, i + 2)]
      const len = Math.hypot(b.x - a.x, b.z - a.z)
      const tx = (b.x - a.x) / len
      const tz = (b.z - a.z) / len
      return { ...p, y: h + DECK_LIFT, tx, tz, nx: -side * tz, nz: side * tx, wing: tx * p.ax + tz * p.az < 0.98 }
    })
    return { points, solid: true }
  }))
}

// The bridge nearest along the lap.
export function bridgeOf(q) {
  return Math.abs(q.s - gorgePt.s) < Math.abs(q.s - bridgePt.s) ? BRIDGES[1] : BRIDGES[0]
}

// Meters along the lap from the middle of the nearest bridge.
export function bridgeAlong(q) {
  const d = Math.abs(q.s - bridgeOf(q).pt.s)
  return d > LENGTH / 2 ? LENGTH - d : d
}

// Within `pad` meters of either bridge, wing walls included, at s meters into the lap.
export function nearBridge(s, pad = 0) {
  return bridgeAlong({ s: ((s % LENGTH) + LENGTH) % LENGTH }) < WING_END + pad
}

// Ground at the ends of the bridge, lifted to meet the deck. See LAP_IN.
export function bridgeMouth(h, q, along) {
  const bridge = bridgeOf(q)
  if (along < BRIDGE_END - bridge.hidden || along > WING_END + 5) return h
  const side = Math.abs(q.lateral)
  const past = along - BRIDGE_END
  const deckTop = bridge.h + DECK_LIFT
  if (past < -LAP_IN) {
    // Only inside the abutment, where nothing shows.
    if (side > BRIDGE_HALF - 0.3) return h
    return lerp(deckTop - 0.1, deckTop, (past + bridge.hidden) / (bridge.hidden - LAP_IN))
  }
  const top = deckTop + LAP_RISE * Math.min(1, (past + LAP_IN) / LAP_IN)
  const wing = BRIDGE_INNER + 0.25 + (WING_X - BRIDGE_INNER - 0.25) * clamp(past / (WING_END - BRIDGE_END), 0, 1)
  const w = (1 - smoothstep((side - wing - LAP_SIDE) / 4)) * (1 - smoothstep((along - WING_END) / 5))
  return lerp(h, Math.max(h, top), w)
}

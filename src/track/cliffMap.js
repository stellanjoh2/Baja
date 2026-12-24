// Finds the cliffs in the ground mesh: tall steep banks out of a truck's reach. Road cuttings, jumps, dunes and
// the beaches are left out. cliffRock.js paints what is found here and src/cliffs.js stands rocks on it.
import { BRIDGE_END, BRIDGES, bridgeAlong, BRIDGE_HALF, bridgeOf } from './bridges.js'
import { bankBrinks } from './bridgeBanks.js'
import { findBanks } from './cliffCut.js'
import { wallAt, wallFoot } from './cliffWalls.js'
import { hairpinBrink } from './hairpinStep.js'
import { clamp, smoothstep } from './math.js'
import { closest } from './nearest.js'
import { pastReach, reachAt, WATER_LEVEL } from './terrain.js'

// Rock starts past what a truck can touch, and is all there this many meters on.
const VERGE = 2.5
// How far it may spread from the steep ground, in mesh edges of up to 2.7 m: whole for the first ones, then fading.
const SPREAD = 5
const FADE = 0.3
// Round the bridges a truck is up on the deck or behind the wing walls, so rock runs right up to the brinks and on
// under the arches: from this far below the deck, all there after `ease` more.
const UNDER_BRIDGE = { reach: 38, below: 0.5, ease: 1 }
const bridgeBy = (x, z) => BRIDGES.find(({ pt }) => Math.hypot(x - pt.x, z - pt.z) < UNDER_BRIDGE.reach)

// Returns 0..1 for each vertex. road: the mesh's own attribute, whose last two are how far inside the asphalt it is.
export function findCliffs({ positions, indices, road }) {
  const count = positions.length / 3
  const reach = new Float32Array(count).fill(NaN)
  const past = (v) => {
    if (Number.isNaN(reach[v])) {
      const [x, y, z] = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]]
      // The walls are rock from their brinks down.
      reach[v] = pastReach(x, z) + wallAt(closest(x, z)) * VERGE * 0.6
      const bridge = bridgeBy(x, z)
      if (bridge) reach[v] = Math.max(reach[v], ((bridge.h - UNDER_BRIDGE.below - y) / UNDER_BRIDGE.ease) * VERGE)
    }
    return reach[v]
  }
  const mask = new Float32Array(count)
  for (const t of findBanks(positions, indices, past, WATER_LEVEL, (v) => bridgeBy(positions[v * 3], positions[v * 3 + 2]))) mask[t.a] = mask[t.b] = mask[t.c] = 1 + FADE
  for (let ring = 0; ring < SPREAD; ring++) {
    const from = mask.slice()
    for (let t = 0; t < indices.length; t += 3) {
      const most = Math.max(from[indices[t]], from[indices[t + 1]], from[indices[t + 2]]) - FADE
      if (most <= 0) continue
      for (let k = 0; k < 3; k++) mask[indices[t + k]] = Math.max(mask[indices[t + k]], most)
    }
  }
  for (let v = 0; v < count; v++) {
    if (mask[v] === 0) continue
    const paved = road[v * 4 + 2] > 0 && road[v * 4 + 3] > 0
    const q = closest(positions[v * 3], positions[v * 3 + 2])
    mask[v] *= 1 - wallFoot(q, reachAt(q))
    mask[v] = paved ? 0 : clamp(mask[v], 0, 1) * smoothstep(past(v) / VERGE)
  }
  return mask
}

// Round the brinks that were laid by hand every corner of the ground is rock, on top too: the drawn face's own slope
// keeps the level ground sand (rockOver in groundMaterial.js), so the rock starts right at the edge. The same goes for
// the banks under the bridges. Not among the spots for placing pieces: those are in reach of trucks.
const LEDGE = { whole: 4.5, ease: 3 }
const ARCH = { in: 14, side: 16 }
const LAP = 0.15
export function addLedgeRock(mask, { positions, road }) {
  const brinks = [...bankBrinks().flat(), ...hairpinBrink().filter((p, i) => i % 2 === 0 && p.share > 0.1)]
  const box = brinks.reduce((b, p) => [Math.min(b[0], p.x), Math.max(b[1], p.x), Math.min(b[2], p.z), Math.max(b[3], p.z)], [Infinity, -Infinity, Infinity, -Infinity])
  const room = LEDGE.whole + LEDGE.ease
  for (let v = 0; v < mask.length; v++) {
    const [x, y, z] = [positions[v * 3], positions[v * 3 + 1], positions[v * 3 + 2]]
    if (x < box[0] - room || x > box[1] + room || z < box[2] - room || z > box[3] + room) continue
    if (road[v * 4 + 2] > 0 && road[v * 4 + 3] > 0) continue
    let near = Infinity
    for (const p of brinks) near = Math.min(near, Math.hypot(p.x - x, p.z - z))
    mask[v] = Math.max(mask[v], 1 - smoothstep((near - LEDGE.whole) / LEDGE.ease))
    if (!bridgeBy(x, z)) continue
    const q = closest(x, z)
    const along = bridgeAlong(q)
    if (along > BRIDGE_END - ARCH.in && along < BRIDGE_END + 2 && Math.abs(q.lateral) < ARCH.side) mask[v] = Math.max(mask[v], smoothstep(bridgeOf(q).h - UNDER_BRIDGE.below - y))
    // Where the sand laps over a deck's end the ground dives down behind it. A little under zero up there keeps the
    // first meter of the dive sand, which is what shows above the deck.
    if (Math.abs(q.lateral) < BRIDGE_HALF + 0.6 && y > bridgeOf(q).h - UNDER_BRIDGE.below) mask[v] = -LAP
  }
}

// Where the cliffs stand out of the water, for placing things on them: [{ x, z, weight }].
let spots = []
export function keepCliffs(positions, mask) {
  spots = []
  for (let v = 0; v < mask.length; v++) {
    if (mask[v] > 0 && positions[v * 3 + 1] > WATER_LEVEL) spots.push({ x: positions[v * 3], z: positions[v * 3 + 2], weight: mask[v] })
  }
}

export const cliffSpots = () => spots

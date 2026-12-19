// The stretches that replace parts of the base loop: chicane, ocean drive, bridge approach, gorge, beach loop.
import { arcPoints, respline } from './curves.js'

// Center chicane on the desert mesa. The old south-east corner (t CHICANE.from to
// CHICANE.to) is replaced by a detour through the middle of the loop: a tight
// right hairpin, a long climb north, a wide left hairpin over the top, a run
// south, then an S that sweeps back onto the south straight before the jump.
// Points keep monotonic t, spread by arc length, so everything placed by t
// elsewhere on the lap stays where it was.
export const CHICANE = { from: 0.355, to: 0.437 }

export function inChicane(t) {
  return t > CHICANE.from - 0.003 && t < CHICANE.to + 0.003
}

export function spliceChicane(pts) {
  const c0 = pts.findIndex((p) => p.t >= CHICANE.from)
  const c1 = pts.findIndex((p) => p.t > CHICANE.to) - 1
  const a = pts[c0 - 1]
  const b = pts[c1 + 1]
  const guides = [
    pts[c0 - 2],
    a,
    // Bottom hairpin, right-hander from south-west to north, 17 m radius.
    // The center sits so the approach from the east road meets the arc on its tangent.
    ...arcPoints(112, 68, 17, 50, 180, 8),
    // The climb north onto the mesa.
    { x: 95, z: 48 },
    { x: 95.5, z: 25 },
    { x: 95, z: -2 },
    // Top hairpin, left-hander from north to south, 31.5 m radius.
    ...arcPoints(63.5, -8, 31.5, 0, -180, 10),
    // The run south down the middle.
    { x: 32, z: 10 },
    { x: 33, z: 30 },
    { x: 36.5, z: 46 },
    { x: 40.5, z: 58 },
    { x: 46, z: 66.5 },
    // Right-hander back onto the south straight, 16 m radius.
    ...arcPoints(44.5, 87, 16, -40, 80, 6),
    b,
    pts[c1 + 2],
  ]
  respline(pts, guides, a, b, c0, c1)
}

// Ocean drive. Past the second billboard (t COAST.from) the road no longer swings onto
// the south straight: it drops off the hill to the sea, follows the waterline west, turns
// up the bluff and comes back through a left hairpin onto the straight before the jump.
// Same deal as the chicane: t stays monotonic and spread by arc length.
export const COAST = { from: 0.4275, to: 0.4965 }

export function inCoast(t) {
  return t > COAST.from && t < COAST.to
}

export function spliceCoast(pts) {
  const c0 = pts.findIndex((p) => p.t >= COAST.from)
  const c1 = pts.findIndex((p) => p.t > COAST.to) - 1
  const a = pts[c0 - 1]
  const b = pts[c1 + 1]
  const guides = [
    pts[c0 - 2],
    a,
    // Down the hill, bending right toward the water.
    { x: 53.5, z: 78 },
    { x: 58, z: 96 },
    { x: 57.5, z: 116 },
    { x: 52, z: 136 },
    { x: 41, z: 152.5 },
    // Along the sea, easing into the line of the turn at the far end.
    { x: 25, z: 163 },
    { x: 6, z: 167.5 },
    { x: -14, z: 169.3 },
    // Right-hander off the beach and up the bluff, 19 m radius. It starts on its westward
    // tangent, so the waterfront runs straight into it.
    ...arcPoints(-33, 150.5, 19, 90, 270, 8),
    { x: -18, z: 131 },
    // Left hairpin at the top, 12 m radius.
    ...arcPoints(-5, 119, 12, 85, -85, 8),
    b,
    pts[c1 + 2],
  ]
  respline(pts, guides, a, b, c0, c1)
}

// The bridge and the road up to it. It bends gently left, the way the beach loop goes on, so the
// two read as one sweep down to the sand. The radius is the model's (scripts/bridge_blender.py),
// and BRIDGE_T has to land in the middle of the arc.
export const BRIDGE_T = 0.78
export const CROSSING_FROM = 0.724
export const CROSSING = { cx: -275.5, cz: -34.4, r: 131, entry: 17.2, mid: 5 }

export function spliceCrossing(pts) {
  const c0 = pts.findIndex((p) => p.t >= CROSSING_FROM)
  const end = pts.findIndex((p) => p.t >= BAY.from) - 1
  const { cx, cz, r, entry, mid } = CROSSING
  const on = (deg) => arcPoints(cx, cz, r, deg, deg, 1)[0]
  const a = pts[c0 - 1]
  const b = pts[end]
  // t runs evenly along the splice, so where it ends follows from how far in the middle is.
  const start = on(entry)
  const perDeg = (r * Math.PI) / 180
  const half = Math.hypot(start.x - a.x, start.z - a.z) + (entry - mid) * perDeg
  const exit = mid - (half * (b.t - BRIDGE_T)) / (BRIDGE_T - a.t) / perDeg
  Object.assign(b, on(exit))
  const guides = [pts[c0 - 2], a, ...arcPoints(cx, cz, r, entry, exit, 8), on(exit - 3)]
  respline(pts, guides, a, b, c0, end - 1)
}

// River gorge. Past the jump the road runs straight onto a tall bridge over the river between the
// lake and the sea, bending gently right all the way across and on into the climb behind the
// billboard. Same deal as the chicane: t stays monotonic and spread by arc length. The radius is
// the model's (scripts/bridge_blender.py, BRIDGE=gorge); angles are where the bend starts, the
// middle of the bridge and where the road leaves the arc.
export const GORGE = { from: 0.505, to: 0.64, cx: -45.9, cz: -28.1, r: 131, entry: 96.5, mid: 109.25, exit: 122 }

export function spliceGorge(pts) {
  const c0 = pts.findIndex((p) => p.t >= GORGE.from)
  const c1 = pts.findIndex((p) => p.t > GORGE.to) - 1
  const a = pts[c0 - 1]
  const b = pts[c1 + 1]
  const { cx, cz, r, entry, exit } = GORGE
  respline(pts, [pts[c0 - 2], a, ...arcPoints(cx, cz, r, entry, exit, 8), b, pts[c1 + 2]], a, b, c0, c1)
}

// Beach loop. Off the bridge (t BAY.from) the road keeps bending left, runs down to the sand, goes
// round the bay in one long right-hander and climbs back onto the finish straight, with the
// park inside it. Same deal as the chicane: t stays monotonic and spread by arc length.
export const BAY = { from: 0.818, to: 0.918 }

export function inBay(t) {
  return t > BAY.from && t < BAY.to
}

export function spliceBay(pts) {
  const c0 = pts.findIndex((p) => p.t >= BAY.from)
  const c1 = pts.findIndex((p) => p.t > BAY.to) - 1
  const a = pts[c0 - 1]
  const b = pts[c1 + 1]
  const guides = [
    pts[c0 - 2],
    a,
    // Down to the sand, carrying on the bridge's bend.
    { x: -147.9, z: -64 },
    { x: -151.6, z: -78 },
    { x: -156.2, z: -93 },
    // Round the bay, 20.5 m radius.
    ...arcPoints(-142.3, -118.5, 20.5, 162, 355, 9),
    // Up the hill, bending left onto the straight, 20 m radius. It keeps a rock's width away
    // from the villas' road, which is narrower than it looks from here.
    ...arcPoints(-99.5, -110.5, 20, 176, 108, 4),
    { x: -91, z: -88.9 },
    { x: -77, z: -87 },
    b,
    pts[c1 + 2],
  ]
  respline(pts, guides, a, b, c0, c1)
}

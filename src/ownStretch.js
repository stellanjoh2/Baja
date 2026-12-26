// Which stretch of the lap a truck is driving, however close another one runs. The lap folds back on itself: off the
// mesa by the church the nearest road is the start of the lap, and the reset line only knows how far any road is.
// Used by the player (game/simulate.js) and the rivals (ai.js). Tested by scripts/out-of-bounds.test.mjs.
import { BRIDGE_END, BRIDGE_S, GORGE_S, nearestOnTrack, pointAtS, terrainHeight, TRACK_LENGTH } from './track.js'
import { paddockInside } from './track/paddockGround.js'
import { reachAt } from './track/terrain.js'

// The nearest road point moves up to about 36 m in one step from running wide or clipping a corner, and other legs
// start further off than this. Also the most ground a truck may lose or win by leaving the road.
export const OTHER_LEG = 50
// Seconds on another leg, or down a drop beside its own, before the truck counts as lost. Long enough to see it land.
const AWAY_SECONDS = 1
// This far under its own road it can't drive back up (m). The slopes a truck can climb end at 8 m. Beside a bridge the
// banks are steeper, and only the river is down there.
const DROP = 8.5
const BRIDGE_DROP = 4.5
const BRIDGE_SIDE = BRIDGE_END + 15

const wrapS = (s) => ((s % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH

// Signed distance along the lap from a to b.
function gapS(a, b) {
  const d = wrapS(b - a)
  return d > TRACK_LENGTH / 2 ? d - TRACK_LENGTH : d
}

// The road's height every couple of meters, worked out at the first question.
const HEIGHT_STEP = 2
let heights = null
function roadHeight(s) {
  heights ??= Float32Array.from({ length: Math.ceil(TRACK_LENGTH / HEIGHT_STEP) }, (_, i) => {
    const p = pointAtS(i * HEIGHT_STEP)
    return terrainHeight(p.x, p.z)
  })
  return heights[Math.floor(wrapS(s) / HEIGHT_STEP) % heights.length]
}

// The point of the road nearest to x, z, looking only `far` meters up and down the lap from s.
function nearestAround(x, z, s, far, step) {
  let best = Infinity
  let at = s
  for (let d = -far; d <= far; d += step) {
    const p = pointAtS(s + d)
    const away = (x - p.x) ** 2 + (z - p.z) ** 2
    if (away >= best) continue
    best = away
    at = s + d
  }
  return wrapS(at)
}

// The nearest road, but the pit area belongs to the finish straight all over, though its far corner is closer to the mesa.
function roadAt(me) {
  if (Math.abs(gapS(0, me.s)) < 100 || paddockInside(me.x, me.z) < -2 || me.dist <= reachAt(nearestOnTrack(me.x, me.z))) return me.s
  return nearestAround(me.x, me.z, 0, 80, 4)
}

export function createOwnStretch() {
  let away = 0
  const own = {
    // Where on the lap the truck is, by its own stretch. Never jumps to another leg.
    s: 0,
    // Nearer to another leg than to its own right now.
    strayed: false,
    // Has been on another leg or down a drop for long enough: put it back.
    lost: false,
    // Set down on the road at s.
    place(s) {
      own.s = s
      own.strayed = own.lost = false
      away = 0
    },
    // me: from observe() in ai.js. dt: 0 while something else has the truck, like the pits.
    step(me, dt) {
      const s = roadAt(me)
      own.strayed = Math.abs(gapS(own.s, s)) > OTHER_LEG
      own.s = own.strayed ? nearestAround(me.x, me.z, own.s, 4, 1) : s
      const nearBridge = Math.min(Math.abs(gapS(BRIDGE_S, own.s)), Math.abs(gapS(GORGE_S, own.s))) < BRIDGE_SIDE
      const fell = me.y < roadHeight(own.s) - (nearBridge ? BRIDGE_DROP : DROP)
      away = dt > 0 && (own.strayed || fell) ? away + dt : 0
      own.lost = away >= AWAY_SECONDS
    },
  }
  return own
}

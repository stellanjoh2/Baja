import { BRIDGE_END, BRIDGE_S, GORGE_S, JUMP_S, TRACK_HALF, TRACK_LENGTH, isOffLimits, nearestOnTrack, pointAtS, terrainHeight } from './track.js'
import { SMOKE } from './game/damage.js'
import { noteEarned, REWARD } from './nitroEarned.js'
import { createOwnStretch } from './ownStretch.js'
import { createPowerslide } from './game/powerslide.js'
import { AIR, airControl, applyDrag, createNitro, fillNitro, FLOW_ARC, inPowerDrift, NITRO, placeBody, steerLock, stepNitro } from './vehicle.js'
import { BLUE, GREEN, RED } from './palette.js'
import { RUNS as BARRIERS } from './roadBarriers.js'
import { ULTRA_HIGH, ULTRA_LINE, ULTRA_LOW, ULTRA_SPEED } from './ultraLine.js'

const L = TRACK_LENGTH
const N = Math.round(L / 2)
const STEP = L / N
const G = 9.81
const WHEELBASE = 3
// Center-to-center lateral room the AI wants when passing. The collision shell is 2.5 m wide and 5 m long.
const PASS_RIVAL = 3.3
const PASS_PLAYER = 3.9
const CAR_LENGTH = 5.3
export const LAP_COUNT = 3

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v))
}

function wrapS(s) {
  return ((s % L) + L) % L
}

// Signed along-track gap from a to b, in (-L/2, L/2].
function gapS(a, b) {
  let d = wrapS(b - a)
  if (d > L / 2) d -= L
  return d
}

function rotate(q, x, y, z) {
  const tx = 2 * (q.y * z - q.z * y)
  const ty = 2 * (q.z * x - q.x * z)
  const tz = 2 * (q.x * y - q.y * x)
  return {
    x: x + q.w * tx + (q.y * tz - q.z * ty),
    y: y + q.w * ty + (q.z * tx - q.x * tz),
    z: z + q.w * tz + (q.x * ty - q.y * tx),
  }
}

// Track model the drivers plan against: centerline, how far they may stray,
// a minimum-curvature racing line, and the fastest safe speed at each sample.
const cx = new Float64Array(N)
const cz = new Float64Array(N)
const tx = new Float64Array(N)
const tz = new Float64Array(N)
const limit = new Float64Array(N)
let line = new Float64Array(N)
let vmax = new Float64Array(N)
let crestCap = new Float64Array(N)
// 0 where running wide ends in the sea or the gorge, 1 elsewhere.
const forgiving = new Float64Array(N)

// lateral: what the truck can hold in a bend, less a little steering to correct with. It goes
// with TURN in vehicle.js. brake: planned gentler than the truck can stop, so the drivers
// arrive at a bend settled instead of running wide. Retune both when the truck gets faster.
const TUNE = {
  lateral: 7.2,
  brake: 5.8,
  crest: 1.3,
  jump: 23,
  top: 86,
}

// When a driver may light the nitro and when it lets go. The front wheels are up for the first
// half second and cannot steer, so the line has to run straight that far.
const NITRO_PLAN = {
  turn: 0.2, // most the line may swing off the nose while the front is up, rad
  long: 2.5, // a long stretch: this many seconds ahead...
  min: 45, // ...and at least this many meters...
  room: 4, // ...where the plan is this much faster than the truck, m/s
  bend: 1.3, // let go this many seconds before a bend or crest. Less and trucks fly off the drop at s 612.
  steer: 0.4, // or when it takes this much lock to stay on line
}

// Powerslides. The drivers take a bend sideways when it is long and open enough for the player's own rules
// (powerslide.js), and earn the same full tank for it.
const SLIDE = {
  curve: 0.012, // the racing line bends at least this much all the way, 1/m
  turn: 1.05, // and this far in all, rad
  radius: 11, // and nowhere tighter than this, m
  early: 4, // tap the handbrake this many meters before the bend
  tap: 0.22, // for this long, s
  speed: 10, // and only at this speed or more, m/s
  lateral: 11.5, // what the slide can hold, m/s²
  clear: 9, // no truck closer than this many meters behind or alongside...
  gap: 18, // ...or this many ahead, plus a second of closing speed
  reach: 0.9, // let go when a truck ahead is this many seconds away: a slide can't brake
  catch: 0.3, // countersteer this many seconds before the end of the bend...
  straight: 0.1, // ...until the nose is this close to where it goes, rad...
  run: 24, // ...or this many meters past it
  jump: 70, // no slide that ends this close before the jump, m: it needs a straight, fast run-up
  wide: 1.2, // give up this far outside the usable road, m
}
// Temper: what keeps the rivals from driving like a calculator. Scaled by `wild` in DRIVERS. A driver without
// it, such as the player's own truck on auto, drives clean.
const TEMPER = {
  sway: 1.2, // wanders this far off the racing line, m
  hold: [0.9, 2.4], // and changes its mind this often, s
  ease: 1.6, // how quickly it drifts there, 1/s
  late: 0.35, // chance that it also brakes late meanwhile...
  push: 0.09, // ...carrying this much more speed into the bend...
  fast: 19, // ...but not from faster than this: there it ends far off the road, m/s
  shove: 1.1, // leans on a truck beside it for this long, s
  rest: [4, 10], // and leaves everyone alone for this long after, s
  beside: 4.5, // only one at most this far ahead or behind, so nobody is punted from the back, m...
  near: 5.5, // ...and this far to the side, m
  into: 1.6, // aims this far past the other truck's middle, m
  speed: 10, // and only at this speed or more, m/s
  drop: 16, // no tricks where the ground is off limits this close to the middle of the road, m...
  ahead: 60, // ...from this far before it, m
  room: 4, // and where the road leaves this much to each side: never on the bridges or the jump, m
}
// Mistakes: now and then a rival comes into a bend too fast and runs wide into the barrier on the outside. It goes on
// until the engine smokes, so that every rival has to stop at the pits once in a race, as the player does.
const SLIP = {
  early: 0.75, // starts this long before the barrier, s
  long: 2.2, // and gives up after this, s
  push: 1.3, // carries this much more speed into the bend
  wide: 3.5, // and aims this far past the edge of the road, m
  speed: 9, // only at this speed or more, m/s
  chance: 0.55, // at each barrier it comes to, and always once it has to hurry: by the end of lap two it must need the pits
  hurry: 1.4, // laps
  from: 120, // never this soon after the start, m
  late: 0.5, // chance that it drives its first lap clean
  clear: 14, // nobody this close ahead or behind, so it takes no one along, m
  cost: 4, // such a hit costs this much more than the same hit otherwise
}
// Getting around a truck that blocks the road: one that stands across it, or has stopped.
const DETOUR = {
  slow: 3.5, // a truck across the road that drives no faster than this is in the way, m/s
  across: 0.45, // how far across: sine of the angle between its nose and the road
  parked: 1.5, // one that points along the road counts after standing still this long, s
  see: 2.5, // reacts from this many seconds away, plus 10 m...
  keep: 30, // ...and doesn't forget it before it is this far off, m
  room: [0.9, 1.1], // air left beside a rival, and beside the player, m
  shoulder: 1.8, // may use this much of the ground beside the road where nothing stands there, m
  turn: 6.5, // radius it steers around with at a crawl, m
  close: 1.2, // nearer than this without a way past, it backs off, m
  back: 3.2, // for this long at most, s
  slack: 0.8, // near enough to the side it wants to drive on, m
  crawl: 4, // backs off no faster than this, m/s
  stall: 0.7, // and also after standing this long against anything, s
  space: 8, // or until it is this far off, m
  near: 14, // from this close it swings out as sharply as it can...
  swing: 0.8, // ...up to this angle to the road, rad...
  pace: 4.5, // ...and this fast, m/s
  patience: 3, // waits this long in all for rivals ahead or alongside, s
  angle: 0, // points its nose this far toward the free side of the road while backing, rad
  past: 13, // drives by no faster than this, m/s
  give: 14, // and is put back on the road if nothing has worked for this long, s
}
let slideZones = []
// The road ULTRA-PRO uses beside the middle, m, to each side: null on the other levels, which keep within `limit`.
let wide = null

function findSlideZones() {
  const bend = new Float64Array(N)
  for (let i = 0; i < N; i++) {
    const at = (k) => {
      const j = (i + k + N) % N
      return [cx[j] + tz[j] * line[j], cz[j] - tx[j] * line[j]]
    }
    const [ax, az] = at(-3)
    const [bx, bz] = at(0)
    const [dx, dz] = at(3)
    const turn = Math.atan2(dx - bx, dz - bz) - Math.atan2(bx - ax, bz - az)
    bend[i] = Math.atan2(Math.sin(turn), Math.cos(turn)) / (3 * STEP)
  }
  let zone = null
  for (let i = 0; i < N; i++) {
    // Plan heading grows to the left; dir is 1 for a right-hander, as in vehicle.js.
    const dir = Math.abs(bend[i]) < SLIDE.curve ? 0 : -Math.sign(bend[i])
    if (!zone || zone.dir !== dir) {
      zone = { dir, from: i * STEP, to: i * STEP, turn: 0, most: 0 }
      if (dir) slideZones.push(zone)
    }
    zone.to = i * STEP
    zone.turn += Math.abs(bend[i]) * STEP
    zone.most = Math.max(zone.most, Math.abs(bend[i]))
  }
  const fits = slideZones.filter((z) => {
    const runUp = gapS(z.to, JUMP_S)
    return z.turn > SLIDE.turn && z.most < 1 / SLIDE.radius && !(runUp > 0 && runUp < SLIDE.jump)
  })
  slideZones.length = 0
  slideZones.push(...fits)
}

function buildPlan() {
  for (let i = 0; i < N; i++) {
    const p = pointAtS(i * STEP)
    cx[i] = p.x
    cz[i] = p.z
    tx[i] = p.fx
    tz[i] = p.fz
    let room = TRACK_HALF - 1.5
    // The bridge parapets are only 5.9 m off center, with hull bumpers 0.53 m inside them
    // (track.js addBridgeCollider), and a crooked takeoff on the jump lands crooked.
    if ([BRIDGE_S, GORGE_S].some((at) => Math.abs(gapS(at, i * STEP)) < BRIDGE_END + 10)) room = 2.6
    if (Math.abs(gapS(JUMP_S, i * STEP)) < 22) room = 2.2
    limit[i] = room
  }

  smoothLine(limit.map((room) => -room), limit)
  planSpeeds()
}

// The smoothest line between two bounds, in place.
function smoothLine(low, high) {
  // Elastic band, coarse to fine: pulling each point toward the midpoint of its
  // neighbors k samples away straightens the line at that scale within the road.
  const px = (i) => cx[i] + tz[i] * line[i]
  const pz = (i) => cz[i] - tx[i] * line[i]
  for (const k of [16, 10, 6, 4, 2, 1]) {
    for (let iter = 0; iter < 160; iter++) {
      for (let i = 0; i < N; i++) {
        const a = (i - k + N) % N
        const b = (i + k) % N
        const mx = (px(a) + px(b)) / 2
        const mz = (pz(a) + pz(b)) / 2
        const push = (mx - px(i)) * tz[i] - (mz - pz(i)) * tx[i]
        line[i] = clamp(line[i] + push * 0.5, low[i], high[i])
      }
    }
  }
  // The band kinks where it is pinned to the road edge. Descending the summed squared
  // second difference rounds those off without undoing the wide entries and exits.
  for (let iter = 0; iter < 2500; iter++) {
    for (let i = 0; i < N; i++) {
      const m2 = (i - 2 + N) % N
      const m1 = (i - 1 + N) % N
      const p1 = (i + 1) % N
      const p2 = (i + 2) % N
      const gx = px(m2) - 4 * px(m1) + 6 * px(i) - 4 * px(p1) + px(p2)
      const gz = pz(m2) - 4 * pz(m1) + 6 * pz(i) - 4 * pz(p1) + pz(p2)
      const push = gx * tz[i] - gz * tx[i]
      line[i] = clamp(line[i] - push * 0.05, low[i], high[i])
    }
  }
}

// The fastest safe speed along the line.
// speeds: what the player drove there, m/s: a crest or the jump they fly over is no reason to go slower.
function planSpeeds(speeds = null) {
  const px = (i) => cx[i] + tz[i] * line[i]
  const pz = (i) => cz[i] - tx[i] * line[i]

  const mu = TUNE.lateral / G
  const height = new Float64Array(N)
  for (let i = 0; i < N; i++) height[i] = terrainHeight(px(i), pz(i))
  for (let i = 0; i < N; i++) {
    const a = (i - 3 + N) % N
    const b = (i + 3) % N
    const ax = px(a), az = pz(a)
    const bx = px(i), bz = pz(i)
    const qx = px(b), qz = pz(b)
    const ux = bx - ax, uz = bz - az
    const vx = qx - bx, vz = qz - bz
    const cross = ux * vz - uz * vx
    const kappa = Math.abs(2 * cross) / Math.max(Math.hypot(ux, uz) * Math.hypot(vx, vz) * Math.hypot(qx - ax, qz - az), 1e-6)

    // Camber: ground rising toward the inside of the bend tips the truck out of it.
    let bank = 0
    const ix = ax + qx - 2 * bx
    const iz = az + qz - 2 * bz
    const il = Math.hypot(ix, iz)
    if (il > 1e-4) {
      const nx = ix / il
      const nz = iz / il
      bank = (terrainHeight(bx - nx * 1.5, bz - nz * 1.5) - terrainHeight(bx + nx * 1.5, bz + nz * 1.5)) / 3
      bank = clamp(bank, -0.3, 0.3)
    }
    const grip = G * (mu + bank) / Math.max(1 - mu * bank, 0.4)
    let v = kappa > 1e-5 ? Math.sqrt(Math.max(grip, 2) / kappa) : TUNE.top

    // Crests: past v² · curvature = g the wheels leave the ground. A little float is fine.
    const h0 = height[(i - 2 + N) % N]
    const h2 = height[(i + 2) % N]
    const bend = (h0 - 2 * height[i] + h2) / ((2 * STEP) ** 2)
    let crest = TUNE.top
    if (bend < -0.004) crest = Math.sqrt((G * TUNE.crest) / -bend)
    if (Math.abs(gapS(JUMP_S, i * STEP)) < 26) crest = TUNE.jump
    if (speeds) crest = Math.max(crest, speeds[i])
    crestCap[i] = crest
    vmax[i] = Math.min(v, crest, TUNE.top)
  }

  for (let pass = 0; pass < 2; pass++) {
    for (let i = N - 1; i >= 0; i--) {
      const next = vmax[(i + 1) % N]
      vmax[i] = Math.min(vmax[i], Math.sqrt(next * next + 2 * TUNE.brake * STEP))
    }
  }
}

// Every fourth sample is enough: the drivers look much further ahead than that, and each look costs loading time.
function findDrops() {
  forgiving.fill(1)
  for (let i = 0; i < N; i += 4) {
    for (const at of [-TEMPER.drop, TEMPER.drop, -TEMPER.drop + 3, TEMPER.drop - 3]) {
      const x = cx[i] + tz[i] * at
      const z = cz[i] - tx[i] * at
      if (!isOffLimits(x, terrainHeight(x, z) + 0.5, z)) continue
      for (let k = i; k < Math.min(i + 4, N); k++) forgiving[k] = 0
      break
    }
  }
}

buildPlan()
findSlideZones()
findDrops()

// Two plans: the one above, and ULTRA-PRO's, which runs through the room the player uses (ultraLine.js). Everything here
// reads whichever is in use; usePlan() picks it each time a driver is up.
const PLAIN = { line, vmax, crestCap, slideZones, wide }
function usePlan(plan) {
  ({ line, vmax, crestCap, slideZones, wide } = plan)
}
function widePlan(low, high, given, speeds) {
  usePlan({ line: Float64Array.from(given), vmax: new Float64Array(N), crestCap: new Float64Array(N), slideZones: [], wide: { low, high } })
  planSpeeds(speeds)
  findSlideZones()
  const made = { line, vmax, crestCap, slideZones, wide }
  usePlan(PLAIN)
  return made
}
// For scripts/ultra_line.mjs.
export const PLAN = { samples: N, step: STEP, limit, line, cx, cz, tx, tz }
// Made for a lap of this many samples: after a change to the track's length the plain line is safer than a wrong one.
const WIDE = ULTRA_LINE.length === N ? widePlan(ULTRA_LOW, ULTRA_HIGH, ULTRA_LINE, ULTRA_SPEED) : PLAIN
const planOf = (racer) => (racer.level.wide ? WIDE : PLAIN)

function sample(arr, s) {
  const f = wrapS(s) / STEP
  const i = Math.floor(f) % N
  const w = f - Math.floor(f)
  return arr[i] + (arr[(i + 1) % N] - arr[i]) * w
}

function minAhead(arr, s, span) {
  let m = Infinity
  for (let d = 0; d <= span; d += STEP) m = Math.min(m, sample(arr, s + d))
  return m
}

// How far the racing line falls over the next stretch, m.
const STEEP = { from: 6, span: 30, fall: 5 }
function fallAhead(s) {
  const at = (d) => {
    const p = trackPoint(s + d, sample(line, s + d))
    return terrainHeight(p.x, p.z)
  }
  return at(STEEP.from) - at(STEEP.from + STEEP.span)
}

function trackPoint(s, lat) {
  const f = wrapS(s) / STEP
  const i = Math.floor(f) % N
  const j = (i + 1) % N
  const w = f - Math.floor(f)
  const x = cx[i] + (cx[j] - cx[i]) * w
  const z = cz[i] + (cz[j] - cz[i]) * w
  let fx = tx[i] + (tx[j] - tx[i]) * w
  let fz = tz[i] + (tz[j] - tz[i]) * w
  const fl = Math.hypot(fx, fz) || 1
  fx /= fl
  fz /= fl
  return { x: x + fz * lat, z: z - fx * lat, fx, fz, yaw: Math.atan2(fx, fz) }
}

// The most the racing line swings away from the truck's nose within span meters.
function swingAhead(s, span, fwd) {
  const len = Math.hypot(fwd.x, fwd.z) || 1
  let most = 0
  for (let d = 0; d < span; d += 4) {
    const i = Math.floor(wrapS(s + d) / STEP) % N
    const j = (i + 2) % N
    const x = cx[j] + tz[j] * line[j] - cx[i] - tz[i] * line[i]
    const z = cz[j] - tx[j] * line[j] - cz[i] + tx[i] * line[i]
    const sin = (fwd.x * z - fwd.z * x) / (len * (Math.hypot(x, z) || 1))
    most = Math.max(most, Math.abs(Math.asin(clamp(sin, -1, 1))))
  }
  return most
}

export const RACING_LINE = Array.from({ length: N }, (_, i) => ({ ...trackPoint(i * STEP, line[i]), s: i * STEP, vmax: vmax[i] }))

// Snapshot of one truck, player or AI, in world and track coordinates.
export function observe(body, vehicle, out = {}) {
  const t = body.translation()
  const q = body.rotation()
  const v = body.linvel()
  const w = body.angvel()
  const fwd = rotate(q, 0, 0, 1)
  const left = rotate(q, 1, 0, 0)
  const up = rotate(q, 0, 1, 0)
  const hit = nearestOnTrack(t.x, t.z)
  out.x = t.x
  out.y = t.y
  out.z = t.z
  out.vx = v.x
  out.vy = v.y
  out.vz = v.z
  out.fwd = fwd
  out.left = left
  out.up = up
  out.w = w
  out.speed = v.x * fwd.x + v.y * fwd.y + v.z * fwd.z
  out.side = v.x * left.x + v.y * left.y + v.z * left.z
  out.yawRate = w.x * up.x + w.y * up.y + w.z * up.z
  out.s = hit.s
  out.lat = hit.lateral
  out.dist = hit.dist
  out.tfx = hit.fx
  out.tfz = hit.fz
  out.vAlong = v.x * hit.fx + v.z * hit.fz
  out.grounded = vehicle ? vehicle.grounded : 4
  out.braking = vehicle ? vehicle.braking : false
  out.reversing = vehicle ? vehicle.reversing : false
  return out
}

// Laps are counted from the distance driven along the centerline, so a respawn
// or a reverse costs ground instead of confusing a gate counter.
export function createProgress() {
  return { value: 0, lastS: null }
}

// `midLap`: lap 1 is already under way at s, instead of s being just behind the start line.
export function resetProgress(tracker, s, midLap = false) {
  tracker.lastS = s
  tracker.value = !midLap && s > L / 2 ? s - L : s
}

export function advanceProgress(tracker, s) {
  if (tracker.lastS == null) resetProgress(tracker, s)
  tracker.value += gapS(tracker.lastS, s)
  tracker.lastS = s
  return tracker.value
}

export const RACE_DISTANCE = LAP_COUNT * L

export const DRIVERS = [
  { name: 'Vega', color: BLUE, pace: 1.36, nitroChance: 1.0, slideChance: 0.95, bias: 0.4, wild: 0.8 },
  { name: 'Rook', color: GREEN, pace: 1.32, nitroChance: 1.0, slideChance: 0.85, bias: -0.5, wild: 1.3 },
  { name: 'Moss', color: RED, pace: 1.28, nitroChance: 0.88, slideChance: 0.75, bias: 0.0, wild: 1.1 },
]

// What the race's difficulty does to every rival, on top of its own spec. The menu calls easy NOOB, hard PRO and
// ultra ULTRA-PRO. Hard is the drivers as they are above.
export const DIFFICULTY = {
  hard: {
    pace: 1, // share of the driver's own pace through the bends
    top: Infinity, // never tries to go faster than this, m/s
    wild: 1, // share of its temper: wandering off the line and braking late
    shove: true, // leans on trucks beside it
    nitro: 1.6, // how hard its nitro pushes; the player's is 1
    eager: 1, // share of the chances to light the nitro that it takes
  },
  easy: { pace: 0.66, top: 24, wild: 0.6, shove: false, nitro: 1, eager: 0.4 },
  // The engine and tires a person has, no mistakes on purpose, no manners, and they come after whoever is ahead.
  ultra: {
    pace: 1, // more than this only puts them off the road
    brink: 1.12, // no more than this times the planned speed where the road tips steeply downhill, or they fly off it
    top: Infinity,
    wild: 0.8,
    shove: true,
    nitro: 1.6,
    eager: 1,
    engine: 1, // share of a person's extra engine (DRIVER_POWER in vehicle.js)
    keen: 1, // share of a person's extra bite in bends
    lateral: 1.35, // plans on this much more side grip
    even: 0.7, // how far the slower drivers come up to the fastest one's pace
    hold: 0.12, // extra side grip they always have, and the speed through the bends that goes with it
    clean: true, // never runs into a barrier on purpose (SLIP), so it only stops at the pits when it is really hurt
    refill: 1.6, // its nitro comes back this much faster
    claw: 0.25, // and this much, when that is more, while it hunts flat out
    ruthless: true, // see RUTHLESS
    wide: true, // takes the player's own line, out on the sand in the bends (ultraLine.js)
  },
}

// Ultra-pro only: how the rivals go after the people in the race.
const RUTHLESS = {
  rest: [0.3, 1.1], // leaves them alone for this long between shoves, s
  shove: 1.8, // leans on them for this long, s
  beside: 5.5, // from this far ahead or behind, m
  nudge: 1.5, // pushes from behind this much faster than they go when there is no way past, m/s
  block: [4, 24], // moves in front of one this far behind, m...
  share: 0.7, // ...this much of the way over...
  open: 15, // ...where the bends allow this speed, m/s
  hunt: [5, 60], // hunts one this far ahead: not at all at the first, flat out at the second, m
  engine: 1.2, // extra engine then, in shares as in DIFFICULTY.engine
  refill: 1.2, // and nitro back this much faster still
}

function createMood() {
  return { hold: 0, aim: 0, sway: 0, push: 1, victim: null, shove: 0, rest: 6, block: 0, blockLat: 0 }
}

export function createRacer(world, body, vehicle, spec, random = Math.random) {
  const segs = Math.ceil(L / 10)
  const racer = {
    spec,
    level: DIFFICULTY.hard,
    body,
    vehicle,
    world,
    me: {},
    input: { steer: 0, throttle: 0, brake: 0, handbrake: false, nitro: 0, steady: true, drift: false },
    tank: createNitro(0.4 + random() * 0.4),
    nitroOn: false,
    nitroLock: 1.35 + random() * 1.8,
    pace: new Float64Array(segs).fill(1),
    lastSeg: -1,
    calm: 0,
    avoidLat: 0,
    avoidW: 0,
    airTime: 0,
    upsideTime: 0,
    stuckTime: 0,
    reverseTime: 0,
    // The truck in the way, the side it is passing on, and how that goes. standing: how long each other truck has stood.
    detour: null,
    standing: new Map(),
    lostTime: 0,
    wrongTime: 0,
    danger: 0,
    progress: createProgress(),
    stretch: createOwnStretch(),
    finished: false,
    finishTime: null,
    respawns: 0,
    note: '',
    // The bend being slid through, the last one thought about, and seconds left of the handbrake tap.
    slide: null,
    slideSeen: null,
    slideTap: 0,
    slideOut: false,
    slides: 0,
    mood: createMood(),
    // The barrier it is running into, the last one thought about, and from what distance on it makes mistakes.
    slip: null,
    slipSeen: null,
    slipFrom: 0,
    // Given by truckLife.js: its health, and whether it has had its stop.
    health: null,
    mended: false,
    judge: null,
    lastV: null,
    random,
  }
  racer.judge = createPowerslide((good) => {
    if (!good) return
    racer.slides++
    fillNitro(racer.tank, REWARD.powerslide)
    noteEarned(racer, REWARD.powerslide)
  })
  return racer
}

export function placeRacer(racer, pose) {
  placeBody(racer.body, racer.vehicle, pose)
  forget(racer)
  observe(racer.body, racer.vehicle, racer.me)
  racer.stretch.place(racer.me.s)
}

// Everything it was in the middle of.
function forget(racer) {
  racer.water?.reset()
  racer.leftS = null
  racer.airTime = 0
  racer.upsideTime = 0
  racer.stuckTime = 0
  racer.reverseTime = 0
  racer.lostTime = 0
  racer.wrongTime = 0
  racer.avoidW = 0
  racer.detour = null
  racer.standing.clear()
  racer.nitroOn = false
  racer.slide = null
  racer.slideSeen = null
  racer.slip = null
  racer.slipSeen = null
  racer.input.drift = false
  racer.judge.reset()
  racer.mood = createMood()
  racer.lastV = null
}

// Drives on from where the truck is, after another computer in a friend race drove it (net/friendRace.js).
// Its progress has been followed all along. finishTime: null if it is still racing.
export function resumeRacer(racer, finishTime) {
  forget(racer)
  observe(racer.body, racer.vehicle, racer.me)
  racer.progress.lastS = racer.me.s
  racer.stretch.place(racer.me.s)
  racer.finished = finishTime != null
  racer.finishTime = finishTime
  racer.input.steady = true
}

export function startRacer(racer, pose, midLap = false) {
  placeRacer(racer, pose)
  resetProgress(racer.progress, racer.me.s, midLap)
  racer.finished = false
  racer.finishTime = null
  racer.respawns = 0
  racer.mended = false
  racer.slipFrom = SLIP.from + (racer.random() < SLIP.late ? L : 0)
  racer.tank = createNitro(0.4 + racer.random() * 0.4)
  racer.pace.fill(1)
  // driveRacer() keeps these up to date. In a friend race the computers that only follow the truck use them as they are.
  racer.input.engine = racer.level.engine ?? 0
  racer.input.keen = racer.level.keen ?? 0
  racer.input.claw = 0
}

// Somebody a ruthless rival goes after: the player here, or a friend.
const isPrey = (racer, o) => !!racer.level.ruthless && (o.isPlayer || !!o.human)

// How hard it hunts, 0 to 1, by how far ahead the first person is. It never eases off for one behind.
function huntOf(racer, others) {
  let lead = 0
  for (const o of others) if (isPrey(racer, o)) lead = Math.max(lead, o.progress - racer.progress.value)
  const [from, full] = RUTHLESS.hunt
  return clamp((lead - from) / (full - from), 0, 1)
}

// The one right behind to keep from passing, if any.
function toBlock(racer, others) {
  const { me } = racer
  if (!racer.level.ruthless || me.grounded < 4 || racer.danger > 0.1 || racer.slide) return null
  if (minAhead(vmax, me.s, 40) < RUTHLESS.open || minAhead(limit, me.s, 40) <= TEMPER.room || minAhead(forgiving, me.s, TEMPER.ahead) === 0) return null
  return others.find((o) => {
    const back = gapS(o.s, me.s) - CAR_LENGTH
    return isPrey(racer, o) && back > RUTHLESS.block[0] && back < RUTHLESS.block[1] && o.vAlong > me.vAlong - 2 && o.dist < TRACK_HALF
  }) ?? null
}

function lowerPace(racer, s, span, factor) {
  const n = racer.pace.length
  for (let d = 0; d <= span; d += 10) {
    const k = Math.floor(wrapS(s - d) / 10) % n
    racer.pace[k] = Math.max(0.72, racer.pace[k] * factor)
  }
}

// Moves the driver's mood on: where it wanders, whether it brakes late, and whom it is leaning on.
function stepMood(racer, dt, others) {
  const { me, mood, random } = racer
  const wild = (racer.spec.wild ?? 0) * racer.level.wild
  if (!wild) return mood
  const between = ([a, b]) => a + (b - a) * random()
  mood.hold -= dt
  if (mood.hold <= 0) {
    mood.hold = between(TEMPER.hold)
    mood.aim = (random() * 2 - 1) * TEMPER.sway * wild
    mood.push = random() < TEMPER.late * wild ? 1 + TEMPER.push * wild : 1
  }
  const free = minAhead(forgiving, me.s, TEMPER.ahead) > 0
  if (!free || me.speed > TEMPER.fast) mood.push = 1
  mood.sway += ((free ? mood.aim : 0) - mood.sway) * Math.min(1, TEMPER.ease * dt)

  const fits = (o) => Math.abs(gapS(me.s, o.s)) < (isPrey(racer, o) ? RUTHLESS.beside : TEMPER.beside) && Math.abs(o.lat - me.lat) < TEMPER.near
  const able = free && me.speed > TEMPER.speed && me.grounded === 4 && racer.danger < 0.2 && !racer.slide
    && minAhead(limit, me.s, 40) > TEMPER.room && minAhead(crestCap, me.s - 4, 34) >= 15
  mood.rest -= dt
  mood.shove -= dt
  if (mood.victim && (mood.shove <= 0 || !able || !fits(mood.victim))) {
    mood.victim = null
    mood.rest = between(racer.level.ruthless ? RUTHLESS.rest : TEMPER.rest) / wild
  }
  if (!mood.victim && mood.rest <= 0 && able && racer.level.shove) {
    // People first. A ruthless rival leaves the other rivals alone.
    mood.victim = others.find((o) => (!racer.level.ruthless || isPrey(racer, o)) && fits(o)) ?? null
    mood.shove = racer.level.ruthless ? RUTHLESS.shove : TEMPER.shove
  }
  return mood
}

// Starts a mistake at a barrier, and ends it if it comes to nothing. The barrier itself ends it otherwise (slipShare).
function stepSlip(racer, dt, others, v) {
  const { me } = racer
  if (racer.slip) {
    racer.slip.left -= dt
    if (racer.slip.left <= 0 || gapS(racer.slip.wall.s1, me.s) > 0) racer.slip = null
    return racer.slip
  }
  if (!racer.spec.wild || racer.level.clean || !racer.health || racer.mended || racer.health.health < SMOKE || racer.progress.value < racer.slipFrom) return null
  const wall = BARRIERS.find((w) => gapS(me.s, w.s0) < v * SLIP.early && gapS(me.s, w.s1) > 4)
  if (!wall) racer.slipSeen = null
  if (!wall || racer.slipSeen === wall || v < SLIP.speed || me.grounded < 4 || racer.danger > 0.2 || racer.slide || racer.nitroOn) return null
  if (others.some((o) => Math.abs(gapS(me.s, o.s)) < SLIP.clear)) return null
  racer.slipSeen = wall
  const hurry = racer.progress.value > SLIP.hurry * L
  if (hurry || racer.random() < SLIP.chance) racer.slip = { wall, left: SLIP.long }
  return racer.slip
}

// For whoever counts the damage as a truck meets a wall: how much of it this one takes. The mistake ends there.
export function slipShare(racer) {
  if (!racer.slip) return 1
  racer.slip = null
  return SLIP.cost
}

// Decide how to get past whatever is ahead: a lateral target, how much to trust it,
// and a speed cap for when there is no room to pass.
function planTraffic(racer, others, lineLat) {
  const me = racer.me
  let bestW = 0
  let bestLat = lineLat
  let speedCap = Infinity
  let blockedAhead = Infinity
  // Anything overlapping or about to overlap is a wall on its side: never aim closer than the margin.
  let lo = -Infinity
  let hi = Infinity
  // Tight corners and jumpy ground are single file: no lunges, and nobody stays alongside.
  // Two trucks in the air together cannot steer apart and land on each other.
  const tight = minAhead(vmax, me.s, 30) < 9 || minAhead(crestCap, me.s - 4, 34) < 15
  for (const o of others) {
    const ds = gapS(me.s, o.s)
    if (ds < -CAR_LENGTH - 1 || ds > 50) continue
    const dlat = o.lat - me.lat
    const prey = isPrey(racer, o)
    const polite = o.isPlayer && !prey
    const margin = (polite ? PASS_PLAYER : PASS_RIVAL) + (tight && !prey ? 1 : 0)
    if (ds < CAR_LENGTH + 4 && Math.abs(dlat) < margin + 1.5) {
      if (dlat < 0) lo = Math.max(lo, o.lat + margin)
      else hi = Math.min(hi, o.lat - margin)
    }
    if (ds > CAR_LENGTH) {
      const gap = ds - CAR_LENGTH
      const closing = me.vAlong - o.vAlong
      const ttc = closing > 0.2 ? gap / closing : Infinity
      const horizon = polite ? 3.1 : 2.2
      const planned = sample(line, me.s + ds) + racer.spec.bias
      const inPath = Math.abs(o.lat - planned) < margin || Math.abs(dlat) < margin
      if (!inPath) continue
      if (Math.abs(dlat) < margin + 0.5) blockedAhead = Math.min(blockedAhead, gap)
      const threat = Math.max(clamp(1 - ttc / horizon, 0, 1), clamp(1 - gap / 10, 0, 1))
      if (threat <= 0) continue
      const room = sample(limit, me.s + ds)
      const options = [o.lat + margin, o.lat - margin].filter((lat) => {
        if (tight || Math.abs(lat) > room) return false
        // Don't dive into a gap someone else is already in.
        for (const p of others) {
          if (p === o) continue
          const d2 = gapS(me.s, p.s)
          if (d2 > -CAR_LENGTH && d2 < ds + CAR_LENGTH && Math.abs(p.lat - lat) < (p.isPlayer ? PASS_PLAYER : PASS_RIVAL)) return false
        }
        return true
      })
      if (options.length) {
        options.sort((a, b) => Math.abs(a - planned) - Math.abs(b - planned))
        if (threat > bestW) {
          bestW = threat
          bestLat = options[0]
        }
      } else {
        // Boxed in: close up behind it instead of punting it.
        const follow = prey && !tight
          ? o.vAlong + gap * 0.88 + RUTHLESS.nudge
          : o.vAlong + Math.max(gap - 2.7, 0) * 0.88 - (polite ? 1.35 : 0.45)
        speedCap = Math.min(speedCap, Math.max(follow, 0))
      }
    } else if (Math.abs(dlat) < margin) {
      // Side by side: lean away, and if it is half a length ahead, ease off.
      const away = o.lat - Math.sign(dlat || 1) * margin
      const room = sample(limit, me.s)
      const w = clamp(1.2 - Math.abs(dlat) / margin, 0, 1)
      if (Math.abs(away) <= room + 0.8 && w > bestW) {
        bestW = w
        bestLat = clamp(away, -room - 0.8, room + 0.8)
      }
      if (!prey && ds > 0.5 && Math.abs(dlat) < 2.9) speedCap = Math.min(speedCap, o.vAlong - (o.isPlayer ? 1.8 : 0.9))
      // Only the truck behind yields; if both did, a pair alongside would brake each other to a stop.
      if (tight && ds > 0.5) speedCap = Math.min(speedCap, o.vAlong - 2)
    }
  }
  // The road edge is a wall too: making room for a truck must never mean going into the rocks.
  const edge = TRACK_HALF + 0.5
  const squeezed = lo > hi || lo > edge || hi < -edge
  lo = Math.min(lo, edge)
  hi = Math.max(hi, -edge)
  if (squeezed) {
    // Squeezed between two trucks or a truck and the edge: hold the gap and drop back out of it.
    if (lo > hi) {
      const mid = (lo + hi) / 2
      lo = mid
      hi = mid
    }
    for (const o of others) {
      const ds = gapS(me.s, o.s)
      if (ds > 0.5 && ds < CAR_LENGTH + 4) speedCap = Math.min(speedCap, o.vAlong - 2)
    }
  }
  // Yielding drops back, it never parks: whoever is ahead keeps moving, so a crawl always clears.
  if (speedCap < Infinity) speedCap = Math.max(speedCap, Math.min(3, me.vAlong + 1))
  return { w: bestW, lat: bestLat, speedCap, blockedAhead, lo, hi }
}

// How far from the middle of the road it may go on one side to get around something.
function detourRoom(s, side) {
  if (sample(limit, s) < 3) return 4 // between the bridge walls
  if (BARRIERS.some((w) => w.side === side && gapS(w.s0, s) > -4 && gapS(w.s1, s) < 4)) return TRACK_HALF - 1.4
  return sample(forgiving, s) > 0.99 ? TRACK_HALF + DETOUR.shoulder : TRACK_HALF - 0.5
}

// Finds a truck that blocks the road, picks the side to pass it on and keeps to it, and says when to back off first.
// Null when nothing is in the way: then planTraffic() has it, which reckons with trucks that are racing.
function stepDetour(racer, dt, others, v, yaw) {
  const { me, standing } = racer
  let found = null
  for (const o of others) {
    const still = Math.hypot(o.vx, o.vz) < 1
    standing.set(o, still ? (standing.get(o) ?? 0) + dt : 0)
    const flat = Math.hypot(o.fwd.x, o.fwd.z) || 1
    const across = Math.min(1, Math.abs(o.fwd.x * o.tfz - o.fwd.z * o.tfx) / flat)
    const blocks = (across > DETOUR.across && Math.abs(o.speed) < DETOUR.slow) || standing.get(o) > DETOUR.parked
    if (!blocks || o.dist > TRACK_HALF + 4 || me.y - o.y > 4 + Math.abs(gapS(me.s, o.s)) * 0.5) continue
    const along = Math.sqrt(1 - across * across)
    const long = 2.5 * along + 1.25 * across
    const ds = gapS(me.s, o.s)
    const known = racer.detour?.who === o
    if (ds < -long - 2.5 || ds > (known ? DETOUR.keep : 0) + 10 + v * DETOUR.see) continue
    const margin = 1.25 + 1.25 * along + 2.5 * across + DETOUR.room[o.isPlayer ? 1 : 0]
    const inWay = known || Math.abs(o.lat - me.lat) < margin || Math.abs(o.lat - sample(line, o.s) - racer.spec.bias) < margin
    if (inWay && (!found || ds < found.ds)) found = { who: o, ds, margin, gap: ds - long - 2.5 }
  }
  if (!found) {
    racer.detour = null
    return null
  }
  const { who, ds, margin, gap } = found
  if (racer.detour?.who !== who) racer.detour = { who, side: 0, back: 0, tries: 0, stall: 0, time: 0, queue: 0, held: 0, lat: 0, ds: 0, cap: 0, wait: false }
  const d = racer.detour
  // Waiting for others is not failing.
  if (!d.wait) d.time += dt

  const cost = (side) => {
    const lat = who.lat + side * margin
    let sum = Math.max(0, Math.abs(lat) - detourRoom(who.s, Math.sign(lat))) * 6 + Math.abs(lat - me.lat)
    for (const o of others) {
      if (o !== who && Math.abs(gapS(who.s, o.s)) < CAR_LENGTH + 2 && Math.abs(o.lat - lat) < PASS_RIVAL) sum += 5
    }
    return sum
  }
  // Sticks to its side unless the other has become clearly better.
  if (!d.side) d.side = cost(1) < cost(-1) ? 1 : -1
  else if (gap > 6 && d.back <= 0 && !d.tries && cost(-d.side) + 4 < cost(d.side)) d.side = -d.side
  d.lat = clamp(who.lat + d.side * margin, -detourRoom(who.s, -1), detourRoom(who.s, 1))
  d.ds = ds

  // How far it still has to move over, and how much road that takes from a crawl.
  const over = Math.max(0, (d.lat - me.lat) * d.side)
  // What is left of that by the time it gets there, with the nose where it is.
  const short = over - Math.max(gap + 1, 0) * Math.tan(clamp(yaw * d.side, 0, DETOUR.swing))
  const need = Math.sqrt(Math.max(0, 4 * DETOUR.turn * over - over * over)) - 2.5
  const behind = others.some((o) => {
    const x = o.x - me.x
    const z = o.z - me.z
    const back = -(x * me.fwd.x + z * me.fwd.z)
    return back > 2 && back < CAR_LENGTH + 1.5 && Math.abs(x * me.left.x + z * me.left.z) < 2.8
  })
  d.stall = Math.abs(me.speed) < 0.8 && d.back <= 0 && me.grounded > 0 ? d.stall + dt : 0
  if (d.back > 0) {
    d.back -= dt
    if (behind || (gap > Math.min(need, DETOUR.space) && gap > 2.5)) d.back = 0
  } else if (!behind && v < 6 && ((gap < DETOUR.close && ds > 0 && short > DETOUR.slack) || d.stall > DETOUR.stall)) {
    d.back = DETOUR.back
    d.stall = 0
    d.tries++
    // Twice without luck on this side: try the other one, if there is room.
    const other = who.lat - d.side * margin
    if (d.tries % 2 === 0 && Math.abs(other) < detourRoom(who.s, Math.sign(other)) + 0.5) d.side = -d.side
  }
  // Someone is right behind, so there is no backing off yet: wait instead of leaning on the truck ahead.
  d.wait = behind && d.back <= 0 && gap < DETOUR.close && ds > 0 && short > DETOUR.slack && d.stall < 2.5
  // Another rival is finding its way around just ahead: leave it room to back off.
  const queue = others.some((o) => {
    const x = o.x - me.x
    const z = o.z - me.z
    const front = x * me.fwd.x + z * me.fwd.z
    return o.detouring && front > 3 && front < CAR_LENGTH + DETOUR.space && Math.abs(x * me.left.x + z * me.left.z) < 2.8
  })
  if (queue) d.queue += dt
  if (queue && d.queue < DETOUR.patience && d.back <= 0) {
    d.wait = true
    d.stall = 0
    d.cap = 0
    return d
  }
  d.cap = over < DETOUR.slack ? DETOUR.past : clamp(Math.sqrt(6 * Math.max(gap - 1.5, 0)), 2, gap < DETOUR.near - 4 ? DETOUR.pace : DETOUR.past)
  return d
}

// How far a truck is outside the part of the road it plans with, m.
function outside(me) {
  if (!wide) return me.dist - sample(limit, me.s)
  return me.lat > 0 ? me.lat - Math.max(sample(wide.high, me.s), sample(limit, me.s)) : Math.min(sample(wide.low, me.s), -sample(limit, me.s)) - me.lat
}

// Starts a slide at a bend worth one, keeps it on the racing line, and ends it. True while sliding.
function stepSlide(racer, dt, others, v) {
  const me = racer.me
  const into = (z) => gapS(z.from - SLIDE.early, me.s)
  if (!racer.slide) {
    const zone = slideZones.find((z) => into(z) >= 0 && into(z) < 14)
    if (!zone) racer.slideSeen = null
    if (!zone || racer.slideSeen === zone) return false
    if (v < SLIDE.speed || me.grounded < 4 || racer.danger > 0.1 || racer.nitroOn || racer.reverseTime > 0) return false
    racer.slideSeen = zone
    const crowded = others.some((o) => {
      const ds = gapS(me.s, o.s)
      return ds > -SLIDE.clear && ds < SLIDE.gap + Math.max(me.vAlong - o.vAlong, 0)
    })
    if (crowded || racer.random() > (racer.spec.slideChance ?? 0.9)) return false
    racer.slide = zone
    racer.slideTap = SLIDE.tap
    racer.slideOut = false
  }
  racer.slideTap -= dt
  const lost = outside(me) > 1.5 + SLIDE.wide || me.up.y < 0.85 || v < 5 || (me.grounded === 0 && racer.airTime > 0.2)
  const closing = others.some((o) => {
    const gap = gapS(me.s, o.s) - CAR_LENGTH
    return gap > -CAR_LENGTH && gap < 4 + Math.max(me.vAlong - o.vAlong, 0) * SLIDE.reach && Math.abs(o.lat - me.lat) < PASS_PLAYER
  })
  const past = gapS(racer.slide.to, me.s)
  if (past > -v * SLIDE.catch) racer.slideOut = true
  const caught = racer.slideOut && (racer.vehicle.slide < SLIDE.straight || past > SLIDE.run)
  if (lost || closing || caught || (racer.slideTap < -0.2 && racer.vehicle.flow < 0.1)) racer.slide = null
  return !!racer.slide
}

// The same rules as the player's, a knock being a sudden loss of speed.
function judgeSlide(racer, dt) {
  const me = racer.me
  const last = racer.lastV
  const hit = !!last && Math.hypot(me.vx - last.x, me.vz - last.z) > 1.6
  racer.lastV = { x: me.vx, z: me.vz }
  const vehicle = racer.vehicle
  racer.judge.step(dt, {
    sliding: inPowerDrift(vehicle, Math.hypot(me.vx, me.vz)), dir: vehicle.flowDir, angle: vehicle.slide,
    vx: me.vx, vz: me.vz, offRoad: me.dist > TRACK_HALF, hit,
  })
}

function nearestFree(others, s) {
  for (let back = 0; back < 8; back++) {
    const at = s - back * 9
    let free = true
    for (const o of others) {
      if (Math.abs(gapS(at, o.s)) < 9 && Math.abs(o.lat - sample(line, at)) < 3.5) free = false
    }
    if (free) return at
  }
  return s - 72
}

// On the racing line at s, or further back if another truck is there.
export function freePose(others, s) {
  usePlan(PLAIN)
  const at = nearestFree(others, s)
  const p = trackPoint(at, sample(line, at))
  return { x: p.x, y: terrainHeight(p.x, p.z) + 0.05, z: p.z, yaw: p.yaw, s: at }
}

export function respawnRacer(racer, others, reason) {
  // Where it left the track, if it went on from there into the water.
  const pose = freePose(others, (racer.leftS ?? racer.stretch.s) - 4)
  placeRacer(racer, pose)
  lowerPace(racer, pose.s + 30, 60, 0.9)
  racer.respawns++
  racer.note = reason
}

// In a jump: match the nose to the flight path and keep the wheels level.
export function levelInAir(body, me, dt) {
  const vlen = Math.hypot(me.vx, me.vy, me.vz) || 1
  const noseTarget = clamp(me.vy / vlen, -0.5, 0.3) * 0.6
  const noseUpRate = -(me.w.x * me.left.x + me.w.y * me.left.y + me.w.z * me.left.z)
  const pitch = clamp(-((me.fwd.y - noseTarget) * 4 + noseUpRate * 1.2), -1, 1)
  const rollRate = me.w.x * me.fwd.x + me.w.y * me.fwd.y + me.w.z * me.fwd.z
  const roll = clamp(me.left.y * 4 + rollRate * 1.2, -1, 1)
  airControl(body, pitch, roll, dt)
}

// One physics step of thinking and driving. Call before world.step().
export function driveRacer(racer, dt, others, phase) {
  usePlan(planOf(racer))
  const me = observe(racer.body, racer.vehicle, racer.me)
  const input = racer.input
  input.handbrake = false
  input.nitro = 0
  input.pitch = 0

  if (phase !== 'racing') {
    // Handbrake, not the pedal: holding the pedal at a stop is reverse.
    input.steer = 0
    input.throttle = 0
    input.brake = 0
    input.handbrake = true
    racer.vehicle.step(dt, input)
    applyDrag(racer.body, dt)
    racer.body.setGravityScale(1, true)
    stepNitro(racer.tank, false, dt)
    return input
  }

  judgeSlide(racer, dt)
  const v = Math.max(me.speed, 0)
  const { spec, level } = racer
  const bias = spec.bias * clamp(1 - Math.abs(sample(line, me.s)) / 4, 0, 1)

  // Where to aim: the racing line some way ahead, bent around traffic.
  const look = clamp(6.05 + v * 0.46, 7.7, 26)
  // The nose's angle to the road, to the left.
  const yaw = Math.atan2(me.fwd.x * me.tfz - me.fwd.z * me.tfx, me.fwd.x * me.tfx + me.fwd.z * me.tfz)
  const detour = stepDetour(racer, dt, others, v, yaw)
  if (detour) {
    racer.slip = null
    racer.slide = null
    racer.nitroOn = false
    racer.reverseTime = 0
  }
  me.detouring = !!detour
  const hunt = huntOf(racer, others)
  input.engine = (level.engine ?? 0) + RUTHLESS.engine * hunt
  input.keen = level.keen ?? 0
  input.claw = Math.max(level.hold ?? 0, (level.claw ?? 0) * hunt)
  const mood = stepMood(racer, dt, detour ? others.filter((o) => o !== detour.who) : others)
  const blocked = detour ? null : toBlock(racer, others)
  mood.block += ((blocked ? RUTHLESS.share : 0) - mood.block) * Math.min(1, 2 * dt)
  if (blocked) mood.blockLat = blocked.lat
  const freeLat = sample(line, me.s + look) + bias + mood.sway
  const lineLat = freeLat + (mood.blockLat - freeLat) * mood.block
  const victim = detour ? null : mood.victim
  const traffic = planTraffic(racer, victim || detour ? others.filter((o) => o !== victim && o !== detour?.who) : others, lineLat)
  const rise = traffic.w > racer.avoidW ? 5.5 : 1.5
  racer.avoidW += clamp(traffic.w - racer.avoidW, -rise * dt, rise * dt)
  const latRate = 7.7 * dt
  racer.avoidLat += clamp(traffic.lat - racer.avoidLat, -latRate, latRate)
  const room = sample(limit, me.s + look)
  const right = wide ? Math.max(sample(wide.high, me.s + look), room) : room
  const leftmost = wide ? Math.min(sample(wide.low, me.s + look), -room) : -room
  let aimLat = clamp(lineLat + (racer.avoidLat - lineLat) * racer.avoidW, leftmost - 0.8, right + 0.8)
  aimLat = clamp(aimLat, Math.max(traffic.lo, -TRACK_HALF - 4), Math.min(traffic.hi, TRACK_HALF + 4))
  // Leaning on a truck alongside. Others still count as walls, and so does the edge of the road.
  if (victim) {
    const past = victim.lat + Math.sign(victim.lat - me.lat) * TEMPER.into
    aimLat = clamp(clamp(past, -room, room), Math.max(traffic.lo, -TRACK_HALF), Math.min(traffic.hi, TRACK_HALF))
  }
  const slip = detour ? null : stepSlip(racer, dt, others, v)
  if (slip) aimLat = slip.wall.side * (TRACK_HALF + SLIP.wide)
  let aimAhead = look
  if (detour) {
    aimLat = clamp(detour.lat, Math.max(traffic.lo, -TRACK_HALF - 4), Math.min(traffic.hi, TRACK_HALF + 4))
    // Someone is coming by on that side: let it pass first.
    if (Math.abs(aimLat - detour.lat) > 1 && detour.ds < DETOUR.near && detour.ds > 0 && detour.back <= 0) {
      detour.held += dt
      if (detour.held < DETOUR.patience) {
        detour.wait = true
        detour.stall = 0
      }
    }
    // Moves over early, to come by straight.
    aimAhead = clamp(detour.ds * 0.55, 4, look)
  }
  const aim = trackPoint(me.s + aimAhead, aimLat)

  // Pure pursuit to the aim point, then into wheel lock at this speed.
  const dx = aim.x - me.x
  const dz = aim.z - me.z
  const ahead = dx * me.fwd.x + dz * me.fwd.z
  const across = dx * me.left.x + dz * me.left.z
  const alpha = Math.atan2(across, ahead)
  const reach = Math.max(Math.hypot(dx, dz), 4)
  let wheel = Math.atan((2 * WHEELBASE * Math.sin(alpha)) / reach)
  // Steer into a slide before it becomes a spin.
  const beta = v > 4 ? Math.atan2(me.side, Math.max(v, 1)) : 0
  wheel += clamp(beta, -0.6, 0.6) * 0.75
  // Same lock curve as vehicle.js so low-speed pursuit stays inside the rack.
  const lock = steerLock(v)
  let steer = clamp(-wheel / lock, -1, 1)

  if (detour && detour.ds < DETOUR.near && v < 8) {
    // The aim point is too lazy for this: swing out, then straighten up beside the other truck.
    const swing = clamp((aimLat - me.lat) * 0.4, -DETOUR.swing, DETOUR.swing)
    steer = clamp((yaw - swing) * 2.5, -1, 1)
  }

  const sliding = !slip && !detour && stepSlide(racer, dt, others, v)
  input.drift = sliding
  if (sliding) {
    // Steer by where the truck goes, not where it points: the sideways pull that brings that onto the
    // racing line, turned back into the steering that asks vehicle.js for it.
    const dir = racer.slide.dir
    const go = Math.hypot(me.vx, me.vz) || 1
    const swing = (dx * me.vz - dz * me.vx) / (go * reach)
    const pull = -dir * 2 * swing * go * go / reach
    const press = pull > FLOW_ARC.neutral
      ? (pull - FLOW_ARC.neutral) / (FLOW_ARC.into - FLOW_ARC.neutral)
      : (pull - FLOW_ARC.neutral) / (FLOW_ARC.neutral - FLOW_ARC.counter)
    const most = racer.slideOut ? -0.5 : 1
    steer = dir * clamp(racer.slideTap > 0 ? Math.max(press, 0.5) : press, -1, most)
  }

  // Target speed from the plan, read far enough ahead to cover reaction and pedal lag.
  const seg = Math.floor(wrapS(me.s) / 10) % racer.pace.length
  const share = racer.pace[seg] * (spec.pace + (DRIVERS[0].pace - spec.pace) * (level.even ?? 0)) * level.pace * Math.sqrt(1 + input.claw) * (slip ? SLIP.push : mood.push)
  const pace = level.brink && fallAhead(me.s) > STEEP.fall ? Math.min(share, level.brink) : share
  // Short look-ahead: brake later and carry more speed into the corner.
  const reaction = 1.3 + v * 0.3
  let target = Math.min(sample(vmax, me.s + reaction), sample(vmax, me.s + reaction + v * 0.26)) * pace
  // Pace pushes the corners. Crests and the jump stay at the float limit so a faster run still lands.
  target = Math.min(target, minAhead(crestCap, me.s, Math.max(18, v * 0.4)))
  target = Math.min(target, traffic.speedCap, level.top, detour ? detour.cap : Infinity)
  // Can the truck actually bend onto the aim point at this speed? If not, slow until it can.
  const lateral = TUNE.lateral * (level.lateral ?? 1) * (1 + input.claw)
  const needed = Math.abs(2 * Math.sin(alpha)) / reach
  if (needed > 1e-3) target = Math.min(target, Math.max(Math.sqrt((sliding ? SLIDE.lateral : lateral * 1.28) / needed), 5))
  // Knocked off line or pointed across the track: slow enough to turn back before driving on.
  const headingErr = Math.acos(clamp((me.fwd.x * me.tfx + me.fwd.z * me.tfz) / (Math.hypot(me.fwd.x, me.fwd.z) || 1), -1, 1))
  const astray = outside(me) - 1.5
  const wanted = target // off the wide line it creeps back, and must still count as stuck if it gets nowhere
  if (!sliding && (headingErr > 0.55 || astray > 0)) {
    target = Math.min(target, 7 + 10 * clamp(1 - (headingErr - 0.55) / 0.8, 0, 1) - clamp(astray, 0, 6))
  }

  // Rollover watch. Lean relative to the ground, sideways load, and which wheels are down.
  const slopeLeft = (terrainHeight(me.x + me.left.x, me.z + me.left.z) - terrainHeight(me.x - me.left.x, me.z - me.left.z)) / 2
  const lean = me.left.y - slopeLeft / Math.hypot(1, slopeLeft)
  const latAcc = v * me.yawRate
  const contact = (i) => racer.vehicle.wheelIsInContact(i)
  const leftDown = contact(0) || contact(2)
  const rightDown = contact(1) || contact(3)
  const tipping = me.grounded > 0 && v > 6 && leftDown !== rightDown
  const hardLean = Math.abs(lean) > 0.16
  const overload = Math.abs(latAcc) > lateral * 1.25
  const spinning = v > 8 && Math.abs(beta) > 0.55
  const danger = sliding ? Math.abs(lean) > 0.3 : tipping || hardLean || overload || spinning
  racer.danger = danger ? Math.min(racer.danger + dt * 4, 1) : Math.max(racer.danger - dt * 1.5, 0)
  if (danger) {
    racer.calm = 0
    // Only learn from the scary part of the corner, not every wobble.
    if (tipping || spinning) lowerPace(racer, me.s, 40, 1 - 0.35 * dt)
  } else {
    racer.calm += dt
  }
  if (racer.danger > 0.2) {
    // Unwind the lock to take load off the outside wheels and lift instead of braking mid-corner.
    steer *= 1 - 0.35 * racer.danger
    target = Math.min(target, v - 2.5 * racer.danger)
  }
  const rolling = !sliding && me.grounded > 0 && (tipping || hardLean)
  if (rolling) {
    // Steer toward the low side: the turn swings the weight back over the lifted wheels.
    steer = clamp(steer * 0.3 + clamp(lean * 3.5, -0.8, 0.8), -1, 1)
  }
  if (seg !== racer.lastSeg) {
    if (racer.lastSeg >= 0 && racer.calm > 2) {
      racer.pace[racer.lastSeg] = Math.min(1.12, racer.pace[racer.lastSeg] + 0.012)
    }
    racer.lastSeg = seg
  }

  // Pedals. Aggressive: full throttle whenever there is speed to find.
  const err = target - v
  let throttle = 0
  let brake = 0
  if (err > 0) throttle = clamp(0.88 + err * 0.44, 0, 1)
  else if (err > -2.6) throttle = clamp(0.6 + err * 0.22, 0, 0.8)
  else brake = clamp(-err * 0.26, 0.15, 1)
  // Braking hard with lock on unloads the rear and starts a slide.
  brake = Math.min(brake, 0.3 / Math.max(Math.abs(steer), 0.3))
  if (sliding) {
    // Power holds a slide and the brake ends it. Too fast is a lift, never a stab.
    brake = 0
    throttle = err > -1 ? 1 : err > -4 ? 0.6 : 0.35
  }
  // The pedal at a crawl is reverse. To wait, hold the handbrake so a hill cannot roll the truck back.
  if (v < 2.5) brake = 0
  input.handbrake = (sliding && racer.slideTap > 0) || (target < 1 && me.vAlong < 2.5 && racer.reverseTime <= 0)
  if (rolling) {
    // Locking the brakes on two wheels pivots the truck over them. Roll out gently instead.
    brake = 0
    throttle = Math.min(throttle, 0.3)
  }

  // Airborne: wheels straight, level the truck for the landing.
  if (me.grounded === 0) {
    racer.airTime += dt
    steer = 0
    throttle = 0.4
    brake = 0
  } else {
    racer.airTime = 0
  }

  // Nitro. A burn lifts the front wheels, so wheels off the ground must not end it, and neither
  // must a small steering correction: once lit it runs until the tank is dry or a bend is coming.
  racer.nitroLock -= dt
  const spare = (span) => Math.min(minAhead(vmax, me.s, span) * pace, minAhead(crestCap, me.s, span), level.top) - v
  const clear = traffic.blockedAhead > 20 && !sliding && !detour
  if (racer.nitroOn) {
    const bend = spare(Math.max(12, v * NITRO_PLAN.bend)) < 1 || Math.abs(steer) > NITRO_PLAN.steer
    if (bend || traffic.blockedAhead < 10 || racer.danger > 0.2 || racer.airTime > 0.25 || racer.tank.amount <= 0) racer.nitroOn = false
  } else if (clear && racer.tank.amount > 0.4 && Math.abs(steer) < 0.25 && me.grounded === 4 && me.up.y > 0.9 && racer.danger < 0.05
    && swingAhead(me.s, Math.max(14, v * 1.1), me.fwd) < NITRO_PLAN.turn) {
    if (spare(Math.max(NITRO_PLAN.min, v * NITRO_PLAN.long)) > NITRO_PLAN.room) {
      // A long stretch: always go, and empty the tank. An easier rival lets some of them pass.
      if (level.eager === 1 || (racer.nitroLock <= 0 && racer.random() < level.eager)) racer.nitroOn = true
      if (racer.nitroOn || racer.nitroLock <= 0) racer.nitroLock = 3.6
    } else if (racer.nitroLock <= 0 && spare(Math.max(30, v * 2.2)) > 4.5) {
      const behindPlayer = others.some((o) => o.isPlayer && racer.progress.value < o.progress)
      racer.nitroOn = racer.random() < (spec.nitroChance + (behindPlayer ? 0.22 : 0)) * level.eager
      racer.nitroLock = racer.nitroOn ? 3.6 : 2.25
    }
  }
  // On Hard, AI nitro hits harder than the player's, so they keep the lead on straights.
  input.nitro = stepNitro(racer.tank, racer.nitroOn && throttle > 0.5, dt) * level.nitro
  if (input.nitro === 0 && racer.tank.cooldown <= 0) {
    fillNitro(racer.tank, NITRO.refill * 0.61 * (level.refill ?? 1) * (1 + RUTHLESS.refill * hunt) * dt)
  }

  // Stuck against something: back out, steering the other way, then try again.
  if (detour) {
    if (detour.back > 0 || me.speed < -1) {
      // Back off from the truck in the way, turning the nose toward the side it will pass on.
      throttle = detour.back > 0 ? 0 : 1
      brake = detour.back > 0 && me.speed > -DETOUR.crawl ? 1 : 0
      steer = clamp((detour.side * DETOUR.angle - yaw) * 2, -1, 1)
      input.handbrake = false
    } else if (detour.wait) {
      throttle = 0
      brake = v < 2.5 ? 0 : 0.8
      input.handbrake = v < 2.5
    }
    racer.stuckTime = detour.time > DETOUR.give ? 6 : 0
  } else if (racer.reverseTime > 0) {
    racer.reverseTime -= dt
    throttle = 0
    brake = 1
    steer = -steer
    input.nitro = 0
  } else if (v < 1.2 && (target > 4 || (wide && wanted > 4)) && me.grounded > 0) {
    racer.stuckTime += dt
    if (racer.stuckTime > 1.25 && racer.stuckTime < 5) racer.reverseTime = 1.1
  } else {
    racer.stuckTime = Math.max(0, racer.stuckTime - dt * 0.5)
  }

  input.steer = steer
  input.throttle = throttle
  input.brake = brake
  racer.vehicle.step(dt, input)
  applyDrag(racer.body, dt)

  if (me.grounded === 0 && racer.airTime > AIR.delay) {
    levelInAir(racer.body, me, dt)
    racer.body.setGravityScale(AIR.gravity, true)
  } else {
    racer.body.setGravityScale(1, true)
  }
  return input
}

// Where the racer is and how far it has come. All that is left to do for one that the pits have (truckLife.js).
export function trackRacer(racer, raceTime, dt = 0) {
  observe(racer.body, racer.vehicle, racer.me)
  racer.stretch.step(racer.me, dt)
  advanceProgress(racer.progress, racer.stretch.s)
  if (racer.finished || racer.progress.value < RACE_DISTANCE) return
  racer.finished = true
  racer.finishTime = raceTime
}

// Bookkeeping after world.step(): laps, and getting back on track when things go wrong.
export function settleRacer(racer, dt, others, phase, raceTime) {
  const me = racer.me
  if (phase === 'countdown') {
    racer.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    racer.body.setAngvel({ x: 0, y: 0, z: 0 }, true)
  }
  // Past the reset line it may still reach the water, and there it stays until the splash has been seen
  // (game/sinking.js, given by rivals.js). No distance counts meanwhile.
  const off = isOffLimits(racer.body.translation().x, racer.body.translation().y, racer.body.translation().z)
  const water = racer.water && phase === 'racing' ? racer.water.step(dt, off) : null
  if (water) {
    racer.leftS ??= racer.stretch.s
    if (water !== 'wait') respawnRacer(racer, others, water)
    else observe(racer.body, racer.vehicle, me)
    return water === 'wait' ? null : water
  }
  racer.leftS = null
  trackRacer(racer, raceTime, dt)
  if (phase !== 'racing') return null

  racer.upsideTime = me.up.y < 0.35 ? racer.upsideTime + dt : 0
  const heading = me.fwd.x * me.tfx + me.fwd.z * me.tfz
  racer.wrongTime = heading < -0.3 ? racer.wrongTime + dt : 0
  racer.lostTime = me.dist > TRACK_HALF + 7 ? racer.lostTime + dt : 0

  let reason = null
  if (racer.stretch.lost || isOffLimits(me.x, me.y, me.z)) reason = 'Off the track'
  else if (racer.upsideTime > 2) reason = 'Flipped'
  else if (racer.stuckTime > 5) reason = 'Stuck'
  else if (racer.lostTime > 3) reason = 'Lost'
  else if (racer.wrongTime > 4) reason = 'Wrong way'
  if (reason) respawnRacer(racer, others, reason)
  return reason
}

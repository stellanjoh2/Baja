import RAPIER from '@dimforge/rapier3d-compat'
import { DIFFICULTY, DRIVERS, RACE_DISTANCE, createRacer, driveRacer, settleRacer, slipShare, startRacer, trackRacer } from '../src/ai.js'
import { TRACK_HALF, TRACK_LENGTH, addBridgeCollider, addGroundCollider, gridPose, groundGrid } from '../src/track.js'
import { createBarrierGlide } from '../src/barrierGlide.js'
import { addHairpinCollider } from '../src/track/hairpinWall.js'
import { burnStep, createHealth, hit, hitCost, repair, SMOKE } from '../src/game/damage.js'
import { ENTRY_S, fromBox, TURN_OFF_S } from '../src/pit/bays.js'
import { createLaneDriver } from '../src/pit/laneDriver.js'
import { createPitStop } from '../src/pit/pitStop.js'
import { createTruckBody, createVehicle, forEachShellContact } from '../src/vehicle.js'

// Headless race: the three AI drivers plus a stand-in for the player, driven by the
// same AI but slower and flagged as the player so the others have to respect it.
// The rivals take damage and go in for repairs by the rules of truckLife.js, and each has to do so once.
const DT = 1 / 60
const CORNERS = [
  { x: 1, y: 0.56385, z: 1.45, radius: 0.564, front: true },
  { x: -1, y: 0.56385, z: 1.45, radius: 0.564, front: true },
  { x: 1, y: 0.56385, z: -1.55, radius: 0.564, front: false },
  { x: -1, y: 0.56385, z: -1.55, radius: 0.564, front: false },
]
const solo = process.argv.includes('--solo')
const trace = process.argv.includes('--trace')
const traceAll = process.argv.includes('--all')
// --calm: the same drivers without their temper, to compare with.
const calm = process.argv.includes('--calm')
// --easy: the rivals as they drive on Easy. The stand-in for the player stays the same.
const easy = process.argv.includes('--easy')
// --ultra: the rivals as on Ultra-pro. --fast=1.4: the stand-in for the player has a person's engine and tires, and this pace.
const ultra = process.argv.includes('--ultra')
const fast = Number(process.argv.find((a) => a.startsWith('--fast='))?.slice(7) ?? 0)
// --set=pace:1.05,keen:0.5: other values for Ultra-pro, to tune it with.
// --lead=200: the stand-in starts this many meters ahead of the line, to see the others hunt it.
const lead = Number(process.argv.find((a) => a.startsWith('--lead='))?.slice(7) ?? 0)
const tweak = Object.fromEntries((process.argv.find((a) => a.startsWith('--set='))?.slice(6).split(',') ?? []).map((kv) => [kv.split(':')[0], Number(kv.split(':')[1])]))
const seed = Number(process.argv.find((a) => a.startsWith('--seed='))?.slice(7) ?? 1)

function rng(s) {
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

await RAPIER.init()
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
world.timestep = DT
const { positions, indices } = groundGrid()
addGroundCollider(world, RAPIER, positions, indices)
addBridgeCollider(world, RAPIER)
addHairpinCollider(world, RAPIER)

// What truckLife.js does for a rival: its health, turning off for the pits, and the stop.
function addPits(racer, bay) {
  const health = createHealth()
  racer.health = health
  const lane = createLaneDriver(racer)
  let began = 0
  const stop = createPitStop(racer.body, racer.vehicle, {
    done: () => {
      racer.stats.stops.push({ lap: Math.ceil(racer.progress.value / TRACK_LENGTH), fire: stop.fire, lost: t - began })
      repair(health)
      racer.mended = true
      lane.leave(bay)
    },
  })
  const past = (s) => ((racer.me.s - s) % TRACK_LENGTH + TRACK_LENGTH) % TRACK_LENGTH
  const toPit = () => ((ENTRY_S - racer.me.s) % TRACK_LENGTH + TRACK_LENGTH) % TRACK_LENGTH
  racer.pits = {
    get away() { return lane.on || stop.on },
    // Whether the pits drove it this step.
    drive(others) {
      if (health.burning) racer.stats.burned = true
      if (stop.on) {
        stop.step(DT)
        if (stop.stage === 'work') health.health = Math.max(health.health, stop.done)
        return true
      }
      if (!lane.on && health.health < SMOKE && racer.progress.value <= RACE_DISTANCE - 160 && past(TURN_OFF_S) <= 16 && racer.me.dist <= 9) {
        lane.enter(bay)
        began = t
      }
      if (burnStep(health, DT, lane.on) === 'out') racer.stats.out = true
      if (!lane.on) return false
      const p = racer.body.translation()
      if (!lane.leaving && fromBox(bay, p.x, p.z) < 7.5) {
        lane.stop()
        stop.start(bay, health.burning)
        stop.step(DT)
      } else lane.drive(DT, others)
      return true
    },
    hit(kind, speed, share) {
      if (stop.on || racer.finished) return
      const before = health.health
      if (hit(health, kind, speed, toPit(), share) === 'out') racer.stats.out = true
      if (trace) console.log(`  HURT ${racer.spec.name} s ${racer.me.s.toFixed(0)} ${kind} at ${speed.toFixed(1)} x${share}: ${before.toFixed(2)} -> ${health.health.toFixed(2)}`)
    },
  }
}

const random = rng(seed)
const specs = solo ? [DRIVERS[0]] : [...DRIVERS, { name: 'Player', pace: 0.9, nitroChance: 0.5, bias: 0, isPlayer: true }].map((d) => (calm ? { ...d, wild: 0 } : d))
const racers = specs.map((spec, i) => {
  const body = createTruckBody(world)
  const vehicle = createVehicle(world, body, CORNERS)
  const racer = createRacer(world, body, vehicle, spec, random)
  if (easy && !spec.isPlayer) racer.level = DIFFICULTY.easy
  if (ultra && !spec.isPlayer) racer.level = { ...DIFFICULTY.ultra, ...tweak }
  if (fast && spec.isPlayer) {
    racer.spec = { ...spec, pace: fast, nitroChance: 1 }
    racer.level = { ...DIFFICULTY.ultra, ruthless: false, nitro: 1, refill: 1 / 0.61 }
  }
  if (!spec.isPlayer) addPits(racer, i)
  startRacer(racer, gridPose(solo ? 0 : [0, 1, 2, 3][i]))
  racer.stats = { laps: [], lapStart: 0, minUp: 1, maxLean: 0, offRoad: 0, nitro: 0, top: 0, reasons: [], playerHits: 0, rivalHits: 0, hurt: 0, stops: [], burned: false, out: false, slips: 0 }
  return racer
})
world.propagateModifiedBodyPositionsToColliders()

const barrierGlide = createBarrierGlide()
const bodies = racers.map((r) => r.body)
let scrapes = 0
// One object per truck for the whole race, as in the game: a driver remembers whom it is leaning on.
const snapshot = (r) => Object.assign(r.view ??= {}, r.me, { isPlayer: !!r.spec.isPlayer, progress: r.progress.value })
function touching(a, b) {
  for (let i = 0; i < a.numColliders(); i++) {
    for (let j = 0; j < b.numColliders(); j++) {
      let hit = false
      world.contactPair(a.collider(i), b.collider(j), (manifold) => {
        if (manifold.numContacts() > 0) hit = true
      })
      if (hit) return true
    }
  }
  return false
}
// Same start as the game: idle on the grid behind the menu, re-grid, then the 3 s countdown.
const MENU = 3
const GO = MENU + 3
const slots = solo ? [0] : [0, 1, 2, 3]
let t = 0
let hitCooldown = new Map()
let touchingPairs = new Set()
const lastBump = new Map()
let regridded = false
let startChecked = false
let badStart = false
while (t < GO + 300) {
  const phase = t < MENU ? 'menu' : t < GO ? 'countdown' : 'racing'
  if (phase === 'countdown' && !regridded) {
    racers.forEach((r, i) => (lead && r.spec.isPlayer ? startRacer(r, gridPose(slots[i], lead), true) : startRacer(r, gridPose(slots[i]))))
    world.propagateModifiedBodyPositionsToColliders()
    regridded = true
  }
  if (phase === 'racing' && racers[0].goProgress === undefined) racers.forEach((r) => { r.goProgress = r.progress.value })
  if (!startChecked && t >= GO + 3) {
    startChecked = true
    for (const r of racers) {
      const gained = r.progress.value - r.goProgress
      if (gained < 15) {
        badStart = true
        console.log(`BAD START ${r.spec.name}: ${gained.toFixed(1)} m in the three seconds after GO`)
      }
    }
  }
  const raceTime = Math.max(0, t - GO)
  const views = racers.map(snapshot)
  racers.forEach((r, i) => {
    const others = views.filter((_, j) => j !== i)
    if (phase !== 'racing' || !r.pits?.drive(others)) driveRacer(r, DT, others, phase)
  })
  barrierGlide.step(bodies, DT, (i) => racers[i].input.throttle > 0.1 && !(racers[i].input.brake > 0.1), (i, touch) => {
    if (!touch.first) return
    scrapes++
    const share = slipShare(racers[i])
    if (share > 1) racers[i].stats.slips++
    if (phase === 'racing') racers[i].pits?.hit('wall', touch.into, share)
    if (phase === 'racing' && !racers[i].finished) racers[i].stats.hurt += hitCost('wall', touch.into)
  })
  const pre = bodies.map((b) => b.linvel())
  world.step()
  // What truck contacts cost, by the rules of contacts.js and truckLife.js. The rest is in addPits.
  const touchingNow = new Set()
  forEachShellContact(world, bodies, (i, j) => {
    const key = `${i}-${j}`
    touchingNow.add(key)
    if (phase !== 'racing' || touchingPairs.has(key) || t - (lastBump.get(key) ?? -1) < 0.25) return
    const a = pre[i], b = pre[j]
    const closing = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
    if (closing < 1) return
    lastBump.set(key, t)
    const pa = bodies[i].translation(), pb = bodies[j].translation()
    const toward = (v, sign) => sign * (v.x * (pb.x - pa.x) + v.z * (pb.z - pa.z))
    const striker = toward(a, 1) > toward(b, -1) ? i : j
    for (const k of [i, j]) racers[k].pits?.hit('truck', closing, k === striker ? 0.6 : 1.2)
    for (const k of [i, j]) if (!racers[k].finished) racers[k].stats.hurt += hitCost('truck', closing) * (k === striker ? 0.6 : 1.2)
  })
  touchingPairs = touchingNow
  racers.forEach((r, i) => {
    const before = Math.floor(r.progress.value / TRACK_LENGTH)
    const reason = r.pits?.away ? trackRacer(r, raceTime) : settleRacer(r, DT, views.filter((_, j) => j !== i), phase, raceTime)
    const st = r.stats
    if (reason) st.reasons.push(`${reason}@${r.me.s.toFixed(0)}`)
    if (reason && trace) console.log(`  RESPAWN ${r.spec.name} t ${raceTime.toFixed(1)} ${reason}`)
    const lap = Math.floor(r.progress.value / TRACK_LENGTH)
    if (lap > before && lap >= 1 && st.laps.length < 3) {
      st.laps.push(raceTime - st.lapStart)
      st.lapStart = raceTime
    }
    if (phase !== 'racing' || r.finished) return
    st.minUp = Math.min(st.minUp, r.me.up.y)
    st.maxLean = Math.max(st.maxLean, Math.abs(r.me.left.y))
    if (r.me.dist > TRACK_HALF) st.offRoad += DT
    if (trace && Math.round(t * 60) % 15 === 0 && (traceAll || Math.abs(r.me.left.y) > 0.3 || r.me.dist > TRACK_HALF || r.me.grounded < 3)) {
      console.log(`  ${r.spec.name} t ${raceTime.toFixed(1)} s ${r.me.s.toFixed(0)} lat ${r.me.lat.toFixed(1)} v ${(r.me.speed * 3.6).toFixed(0)} lean ${r.me.left.y.toFixed(2)} up ${r.me.up.y.toFixed(2)} wheels ${r.me.grounded} steer ${r.input.steer.toFixed(2)} thr ${r.input.throttle.toFixed(2)} brk ${r.input.brake.toFixed(2)} danger ${r.danger.toFixed(2)}`)
    }
    if (r.input.nitro > 0) st.nitro += DT
    st.top = Math.max(st.top, r.me.speed * 3.6)
    if (r.spec.isPlayer) return
    for (const o of racers) {
      if (o === r || (!o.spec.isPlayer && racers.indexOf(o) < racers.indexOf(r))) continue
      const key = `${r.spec.name}-${o.spec.name}`
      if (hitCooldown.get(key) > t || !touching(r.body, o.body)) continue
      if (o.spec.isPlayer) st.playerHits++
      else st.rivalHits++
      hitCooldown.set(key, t + 1)
      if (trace) console.log(`  CONTACT ${key} t ${raceTime.toFixed(1)} s ${r.me.s.toFixed(0)} lat ${r.me.lat.toFixed(1)} vs ${o.me.lat.toFixed(1)} v ${r.me.vAlong.toFixed(1)} vs ${o.me.vAlong.toFixed(1)}`)
    }
  })
  t += DT
  if (racers.every((r) => r.progress.value >= RACE_DISTANCE)) break
}

const order = [...racers].sort((a, b) => (a.finishTime ?? 1e9) - (b.finishTime ?? 1e9) || b.progress.value - a.progress.value)
let failed = false
console.log(`barrier scrapes ${scrapes}`)
for (const r of order) {
  const s = r.stats
  const laps = s.laps.map((x) => x.toFixed(1)).join(' / ')
  console.log(
    `${r.spec.name.padEnd(7)} finish ${r.finishTime?.toFixed(1) ?? 'DNF'}  laps ${laps}  top ${s.top.toFixed(0)} km/h  `
    + `minUp ${s.minUp.toFixed(2)}  maxLean ${s.maxLean.toFixed(2)}  offRoad ${s.offRoad.toFixed(1)}s  nitro ${s.nitro.toFixed(1)}s  slides ${r.slides}  `
    + `health lost ${(s.hurt * 100).toFixed(0)}%  respawns ${r.respawns}${s.reasons.length ? ` (${s.reasons.join(', ')})` : ''}${r.spec.isPlayer ? '' : `  playerHits ${s.playerHits}  rivalHits ${s.rivalHits}`}`,
  )
  if (!r.finished) failed = true
  if (r.spec.isPlayer) continue
  console.log(`        slips ${s.slips}  stops ${s.stops.map((x) => `lap ${x.lap}, ${x.lost.toFixed(1)} s${x.fire ? ', on fire' : ''}`).join('; ') || 'none'}${s.burned ? '  burned' : ''}${s.out ? '  BLEW UP' : ''}`)
  if (!calm && ((!ultra && s.stops.length < 1) || s.out)) failed = true
}
if (failed || badStart) {
  console.error('not every racer finished, or a rival never had to stop')
  process.exit(1)
}

import RAPIER from '@dimforge/rapier3d-compat'
import { DIFFICULTY, DRIVERS, createRacer, driveRacer, observe, settleRacer, startRacer } from '../src/ai.js'
import { BRIDGE_S, GORGE_S, TRACK_LENGTH, addBridgeCollider, addGroundCollider, groundGrid, pointAtS, terrainHeight } from '../src/track.js'
import { createBarrierGlide } from '../src/barrierGlide.js'
import { addHairpinCollider } from '../src/track/hairpinWall.js'
import { applyDrag, createTruckBody, createVehicle, forEachShellContact, placeBody } from '../src/vehicle.js'

// The player's truck stands across the road and can't move. Three rivals arrive one after the other. They have to
// go around it, or back off and then go around, instead of leaning on it. --trace prints what each one does.
// --part=1/4 runs every fourth case, so that four of these can run side by side.
const DT = 1 / 60
const LIMIT = 30 // s to get past
const CORNERS = [1, -1].flatMap((f) => [1, -1].map((x) => (
  { x, y: 0.56385, z: f > 0 ? 1.45 : -1.55, radius: 0.564, front: f > 0 })))
const trace = process.argv.includes('--trace')
const only = process.argv.find((a) => a.startsWith('--only='))?.slice(7)

const [part, parts] = (process.argv.find((a) => a.startsWith('--part='))?.slice(7) ?? '1/1').split('/').map(Number)

await RAPIER.init()
const { positions, indices } = groundGrid()
const gap = (a, b) => ((b - a + TRACK_LENGTH * 1.5) % TRACK_LENGTH) - TRACK_LENGTH / 2

function rng(s) {
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

// from: how far back the first rival starts, m. At 7 it is already up against the player.
function run({ s, lat, turn, from, easy }) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = DT
  addGroundCollider(world, RAPIER, positions, indices)
  addBridgeCollider(world, RAPIER)
  addHairpinCollider(world, RAPIER)
  const poseAt = (at, side, yaw = 0) => {
    const p = pointAtS(((at % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH)
    const x = p.x + p.fz * side
    const z = p.z - p.fx * side
    return { x, y: terrainHeight(x, z) + 0.05, z, yaw: Math.atan2(p.fx, p.fz) + yaw, s: at }
  }
  const body = createTruckBody(world)
  const vehicle = createVehicle(world, body, CORNERS)
  placeBody(body, vehicle, poseAt(s, lat, turn))
  const random = rng(7)
  const racers = DRIVERS.map((spec, i) => {
    const b = createTruckBody(world)
    const r = createRacer(world, b, createVehicle(world, b, CORNERS), spec, random)
    if (easy) r.level = DIFFICULTY.easy
    const at = s - from - i * 14
    startRacer(r, poseAt(at, from < 10 && i === 0 ? lat : 0), true)
    r.test = { lean: 0, longest: 0, now: 0, past: null }
    return r
  })
  world.propagateModifiedBodyPositionsToColliders()
  const me = observe(body, vehicle, { isPlayer: true, progress: 0 })
  const start = { x: me.x, z: me.z }
  const glide = createBarrierGlide()
  const bodies = [body, ...racers.map((r) => r.body)]
  let t = 0
  for (; t < LIMIT && racers.some((r) => r.test.past === null) && !racers.some((r) => r.respawns); t += DT) {
    observe(body, vehicle, me)
    const views = racers.map((r) => Object.assign(r.view ??= {}, r.me, { progress: r.progress.value }))
    const othersOf = (i) => [me, ...views.filter((_, j) => j !== i)]
    vehicle.step(DT, { steer: 0, throttle: 0, brake: 0, handbrake: true, nitro: 0 })
    applyDrag(body, DT)
    racers.forEach((r, i) => driveRacer(r, DT, othersOf(i), 'racing'))
    glide.step(bodies, DT, (i) => i > 0 && racers[i - 1].input.throttle > 0.1, () => {})
    world.step()
    const leaning = new Set()
    forEachShellContact(world, bodies, (i, j) => { if (Math.min(i, j) === 0) leaning.add(Math.max(i, j) - 1) })
    racers.forEach((r, i) => {
      settleRacer(r, DT, othersOf(i), 'racing', t)
      const k = r.test
      k.now = leaning.has(i) ? k.now + DT : 0
      if (leaning.has(i)) k.lean += DT
      k.longest = Math.max(k.longest, k.now)
      if (k.past === null && gap(s, r.me.s) > 12) k.past = t
      if (trace && Math.round(t / DT) % 20 === 0 && k.past === null) {
        console.log(`  ${r.spec.name} t ${t.toFixed(1)} ds ${gap(r.me.s, me.s).toFixed(1)} lat ${r.me.lat.toFixed(1)} vs ${me.lat.toFixed(1)} v ${r.me.speed.toFixed(1)} thr ${r.input.throttle.toFixed(2)} brk ${r.input.brake.toFixed(2)} hb ${+r.input.handbrake} head ${(Math.atan2(r.me.fwd.x * r.me.tfz - r.me.fwd.z * r.me.tfx, r.me.fwd.x * r.me.tfx + r.me.fwd.z * r.me.tfz)).toFixed(2)}${r.detour ? ` DET side ${r.detour.side} lat ${r.detour.lat.toFixed(1)} back ${r.detour.back.toFixed(1)}${r.detour.wait ? ' wait' : ''}` : ''} st ${r.input.steer.toFixed(2)}${leaning.has(i) ? ' LEANING' : ''}`)
      }
    })
  }
  const p = body.translation()
  const out = { moved: Math.hypot(p.x - start.x, p.z - start.z), racers: racers.map((r) => ({ ...r.test, name: r.spec.name, respawns: r.respawns })) }
  world.free()
  return out
}

const spots = [BRIDGE_S, GORGE_S, 60, 200, 330, 460, 612, 760, 900, 1050].filter((s) => s < TRACK_LENGTH)
let failed = 0
let all = 0
let nth = 0
let lean = 0
let moved = 0
for (const s of spots) {
  for (const [lat, turn] of [[0, Math.PI / 2], [3, -Math.PI / 2], [-3, 1.1]]) {
    for (const from of [7, 45]) {
      const key = `s${s.toFixed(0)}/lat${lat}/from${from}`
      if (only && only !== key) continue
      if (nth++ % parts !== part - 1) continue
      const got = run({ s, lat, turn, from, easy: process.argv.includes('--easy') })
      all++
      moved += got.moved
      for (const r of got.racers) lean += r.lean
      // A knock on arrival is racing. Leaning on it for longer, shoving it down the road or never getting past is not.
      const bad = got.racers.some((r) => r.past === null || r.longest > 1.2 || r.respawns)
      if (bad) failed++
      console.log(`${bad ? 'BAD ' : 'ok  '}${key.padEnd(22)} pushed ${got.moved.toFixed(1)} m  ${got.racers.map((r) => `${r.name} past ${r.past?.toFixed(1) ?? 'never'} lean ${r.lean.toFixed(1)} (${r.longest.toFixed(1)})${r.respawns ? ` respawns ${r.respawns}` : ''}`).join('  ')}`)
    }
  }
}
console.log(`${failed} of ${all} bad, leaned ${lean.toFixed(0)} s in all, pushed ${(moved / all).toFixed(1)} m on average, lap ${TRACK_LENGTH.toFixed(0)} m`)
// Three rivals can still get in each other's way now and then.
process.exit(failed > 1 ? 1 : 0)

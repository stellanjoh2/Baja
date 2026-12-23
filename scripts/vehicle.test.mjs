import RAPIER from '@dimforge/rapier3d-compat'
import { buildClearance, loadTruck, roomAt } from './clearance.mjs'
import { DRIFT_NITRO, SUSPENSION, configureChassis, createDriftNitro, createNitro, createVehicle, stepDriftNitro } from '../src/vehicle.js'

const DT = 1 / 60
const CORNERS = [
  { x: 1, y: 0.56385, z: 1.45, radius: 0.564, front: true },
  { x: -1, y: 0.56385, z: 1.45, radius: 0.564, front: true },
  { x: 1, y: 0.56385, z: -1.55, radius: 0.564, front: false },
  { x: -1, y: 0.56385, z: -1.55, radius: 0.564, front: false },
]

await RAPIER.init()

const failures = []
let lastRotation = []

// The rise limits in vehicle.js against the real truck mesh, between table entries too.
{
  const clearance = buildClearance(await loadTruck())
  const tight = []
  const check = (corner, steer, allowed) => {
    const room = roomAt(clearance, corner, steer, 0.005)
    if (allowed > room) tight.push(`${corner} at steer ${steer.toFixed(3)} may rise ${allowed.toFixed(3)} but has ${room.toFixed(3)}`)
  }
  for (const corner of ['RL', 'RR']) check(corner, 0, SUSPENSION.maxSqueeze)
  for (let steer = -0.75; steer <= 0.751; steer += 0.025) {
    for (const corner of ['FL', 'FR']) check(corner, steer, SUSPENSION.tireRoom(steer))
  }
  if (tight.length) {
    console.error(`body clears the tires FAILED: ${tight.join('; ')}`)
    failures.push('body clears the tires')
  } else console.log('body clears the tires: at every steer angle')
}

await scenario('settles', () => 0, (t) => input(), (s) => {
  expect(s.end.up > 0.98, `up ${s.end.up}`)
  expect(Math.abs(s.end.yaw) < 0.04, `yaw ${s.end.yaw}`)
  expect(s.end.speed < 0.5, `speed ${s.end.speed}`)
  expect(s.end.y > -0.08 && s.end.y < 0.2, `height ${s.end.y}`)
  expect(s.minGrounded >= 4, `grounded ${s.minGrounded}`)
}, 2.5)

await scenario('standstill hold on slope', (x) => x * Math.tan((6 * Math.PI) / 180), () => (
  input({ handbrake: true })
), (s) => {
  const idle = s.samples.filter((sample) => sample.t > 1)
  const maxSpeed = Math.max(...idle.map((sample) => sample.speed))
  const drift = Math.hypot(s.end.x - s.at(1).x, 0)
  expect(s.minGrounded >= 3, `grounded ${s.minGrounded}`)
  expect(maxSpeed < 0.35, `crept ${maxSpeed}`)
  expect(drift < 0.25, `slid ${drift}`)
}, 3.5)

await scenario('straight with a shove', () => 0, (t, body) => {
  if (Math.abs(t - 1.5) < DT * 0.5) {
    const v = body.linvel()
    const w = body.angvel()
    body.setLinvel({ x: v.x + 1.1, y: v.y, z: v.z }, true)
    body.setAngvel({ x: w.x, y: w.y + 0.55, z: w.z }, true)
  }
  return input({ throttle: t > 0.6 ? 1 : 0 })
}, (s) => {
  const kicked = Math.max(...s.samples.filter((sample) => sample.t > 1.5 && sample.t < 2.2).map((sample) => Math.abs(sample.yawRate)))
  const recovered = s.samples.filter((sample) => sample.t > 4)
  const slip = Math.max(...recovered.map((sample) => Math.abs(sample.slip)))
  const yawRate = Math.abs(s.end.yawRate)
  expect(kicked > 0.2, `shove did not register ${kicked}`)
  expect(s.end.speed > 16, `speed ${s.end.speed}`)
  expect(slip < 0.28, `slip after recovery ${slip}`)
  expect(yawRate < 0.12, `yaw rate ${yawRate}`)
  expect(s.minUp > 0.9, `up ${s.minUp}`)
  expect(Math.abs(s.end.x) < 10, `x ${s.end.x}`)
}, 6.5)

await scenario('staggered whoops', (x, z) => (
  0.16 * Math.sin(z * 0.85) + 0.12 * Math.sin(z * 0.5 + x * 1.25)
), (t) => input({ throttle: t > 0.7 ? 1 : 0 }), (s) => {
  const driving = s.samples.filter((sample) => sample.t > 1.2)
  const yaw = Math.max(...driving.map((sample) => Math.abs(sample.yaw)))
  const slip = Math.max(...driving.map((sample) => Math.abs(sample.slip)))
  expect(s.end.speed > 7, `speed ${s.end.speed}`)
  expect(yaw < 0.45, `yaw ${yaw}`)
  expect(slip < 0.4, `slip ${slip}`)
  expect(s.minUp > 0.72, `up ${s.minUp}`)
}, 5.5)

await scenario('side slope', (x) => x * Math.tan((8 * Math.PI) / 180), (t) => (
  input({ throttle: t > 0.8 ? 1 : 0 })
), (s) => {
  const driving = s.samples.filter((sample) => sample.t > 1.5)
  const yaw = Math.max(...driving.map((sample) => Math.abs(sample.yaw)))
  expect(yaw < 0.35, `yaw ${yaw}`)
  expect(s.minUp > 0.84, `up ${s.minUp}`)
  expect(s.end.speed > 10, `speed ${s.end.speed}`)
}, 4.5)

await scenario('steers left', () => 0, (t) => input({
  throttle: 1,
  steer: t > 2.2 ? -1 : 0,
}), (s) => {
  const turned = s.end.yaw - s.at(2.2).yaw
  const driving = s.samples.filter((sample) => sample.t > 2.2)
  const slip = Math.max(...driving.map((sample) => Math.abs(sample.slip)))
  expect(turned > 0.45, `yaw change ${turned}`)
  expect(turned < 2.4, `yaw change ${turned}`)
  expect(slip < 0.65, `slip ${slip}`)
  expect(s.minUp > 0.82, `up ${s.minUp}`)
}, 4)

await scenario('launch squat and brake dive', () => 0, (t) => input({
  throttle: t < 2.2 ? 1 : 0,
  brake: t >= 2.2 ? 1 : 0,
}), (s) => {
  const launch = s.samples.filter((sample) => sample.t > 0.35 && sample.t < 1.6)
  const squat = Math.max(...launch.map((sample) => sample.rearComp - sample.frontComp))
  const planted = launch.every((sample) => sample.grounded === 4)
  const braking = s.samples.filter((sample) => sample.t > 2.45 && sample.t < 3.3)
  const dive = Math.max(...braking.map((sample) => sample.frontComp - sample.rearComp))
  expect(planted, 'a wheel left the ground on launch')
  const wheel = Math.max(
    ...s.samples.filter((sample) => sample.t > 0.35).flatMap((sample) => [
      sample.frontComp, sample.rearComp,
    ]),
  )
  const droop = Math.max(...s.samples.filter((sample) => sample.t > 0.35).flatMap((sample) => [-sample.frontComp, -sample.rearComp]))
  expect(droop < SUSPENSION.maxDroop + 0.005, `wheel hung too far ${droop.toFixed(3)}`)
  expect(squat > 0.1, `launch squat ${squat.toFixed(3)}`)
  expect(dive > 0.08, `brake dive ${dive.toFixed(3)}`)
  expect(wheel < SUSPENSION.maxSqueeze + 0.005, `wheel left the arch ${wheel.toFixed(3)}`)
  expect(s.minGrounded >= 4, `grounded ${s.minGrounded}`)
}, 4)

await scenario('heavier after a jump landing', () => 0, (t, body) => {
  if (t < 0.5) {
    body.setTranslation({ x: 0, y: 3.2, z: 8 }, true)
    body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    body.setAngvel({ x: 0, y: 0, z: 0 }, true)
  }
  return input()
}, (s) => {
  const idle = s.at(0.2).mass
  const touch = s.samples.find((sample) => sample.t > 0.55 && sample.grounded > 0)
  expect(!!touch, 'never landed')
  const planted = s.samples.filter((sample) => (
    sample.t >= touch.t && sample.t < touch.t + 0.3 && sample.grounded > 0
  ))
  expect(planted.length > 5, 'landing was too short')
  expect(planted.every((sample) => sample.mass > idle * 1.15), `landing mass ${planted[0].mass} vs ${idle}`)
  const settled = s.at(touch.t + 0.85)
  expect(Math.abs(settled.mass - idle) < idle * 0.02, `mass stayed ${settled.mass}`)
  expect(s.minUp > 0.9, `up ${s.minUp}`)
}, 2.6)

await scenario('airborne wheels ignore pitch', () => 0, (t, body) => {
  if (t >= 0.7) {
    body.setTranslation({ x: 0, y: 5, z: 6 }, true)
    body.setLinvel({ x: 0, y: 0, z: 0 }, true)
  }
  return input({ throttle: t < 0.7 ? 1 : 0 })
}, (s) => {
  const flying = s.samples.filter((sample) => sample.t > 1.05)
  expect(flying.every((sample) => sample.grounded === 0), 'still on the ground')
  const droop = Math.max(...flying.map((sample) => Math.max(-sample.frontComp, -sample.rearComp)))
  expect(droop < 0.08, `hung ${droop.toFixed(3)}`)
}, 1.4)

await scenario('hard stop locks all four and dips the nose', () => 0, (t) => input({
  throttle: t < 3 ? 1 : 0,
  brake: t >= 3 ? 1 : 0,
}), (s) => {
  const stopping = s.samples.filter((sample) => sample.t > 3.2 && sample.speed > 2 && !sample.reversing)
  expect(stopping.length > 30, 'stop was too short to judge')
  expect(stopping.every((sample) => sample.spin.every((omega) => omega === 0)), 'a wheel kept turning')
  const settled = stopping.filter((sample) => sample.t > 3.4)
  const dip = settled.reduce((sum, sample) => sum - sample.nose, 0) / settled.length
  expect(dip > 0.135 && dip < 0.22, `nose dip ${dip.toFixed(3)}`)
}, 4.6)

await scenario('brakes straight', () => 0, (t) => input({
  throttle: t < 3 ? 1 : 0,
  brake: t >= 3 ? 1 : 0,
}), (s) => {
  const before = s.at(3).speed
  expect(before - s.end.speed > 8, `slowed ${before} -> ${s.end.speed}`)
  expect(Math.abs(s.end.yaw) < 0.25, `yaw ${s.end.yaw}`)
  expect(s.minUp > 0.9, `up ${s.minUp}`)
}, 4.5)

await scenario('reverse climbs a grade', (_x, z) => -z * Math.tan((18 * Math.PI) / 180), (t) => input({
  brake: 1,
  handbrake: t < 0.45,
}), (s) => {
  const backed = s.at(0.5).z - s.end.z
  const climbed = s.end.y - s.at(0.5).y
  expect(s.end.reversing, 'never stayed in reverse')
  expect(backed > 6, `backed up ${backed.toFixed(1)}`)
  expect(climbed > 1.5, `climbed ${climbed.toFixed(2)}`)
  expect(s.minUp > 0.85, `up ${s.minUp}`)
}, 2.6)

await scenario('half pedal backs up a hill from a stop', (_x, z) => -z * Math.tan((15 * Math.PI) / 180), (t, body) => {
  if (t < 1) body.setLinvel({ x: 0, y: body.linvel().y * 0.5, z: 0 }, true)
  return input({ brake: t < 1 ? 0 : 0.5, handbrake: t < 1 })
}, (s) => {
  const backed = s.at(1).z - s.end.z
  const rolled = Math.max(...s.samples.filter((sample) => sample.t > 1).map((sample) => sample.z)) - s.at(1).z
  expect(rolled < 0.06, `rolled back ${rolled.toFixed(2)}`)
  expect(backed > 2.6, `backed up ${backed.toFixed(2)}`)
}, 3)

// Wheelbase is 3 m. Full lock at walking pace has to follow the front wheels, not push wide.
await scenario('tight turn at a crawl', () => 0, (t, body) => {
  const v = body.linvel()
  return input({
    throttle: Math.min(1, Math.max(0, (3 - Math.hypot(v.x, v.z)) * 0.6 + 0.1)),
    steer: t > 2 ? 1 : 0,
  })
}, (s) => {
  const early = Math.abs(s.at(2.5).yaw - s.at(2).yaw)
  const rows = s.samples.filter((sample) => sample.t > 4)
  const mean = (key) => rows.reduce((sum, sample) => sum + Math.abs(sample[key]), 0) / rows.length
  const radius = mean('speed') / mean('yawRate')
  expect(early > 0.12, `turned only ${early.toFixed(3)} in half a second`)
  expect(radius < 4.5, `radius ${radius.toFixed(2)}`)
}, 5)

await scenario('boost lifts the front briefly', () => 0, (t) => input({
  throttle: t > 0.35 && t < 4.6 ? 1 : 0,
  nitro: t > 1.5 && t < 3.9 ? 1 : 0,
}), (s) => {
  const up = s.samples.filter((sample) => sample.t > 0.5 && sample.frontDown === 0)
  const lifted = up.length * DT
  const peak = Math.max(...s.samples.map((sample) => sample.nose))
  const late = s.samples.filter((sample) => sample.t > 2.7 && sample.t < 3.9)
  expect(lifted > 0.35 && lifted < 1, `front was up ${lifted.toFixed(2)} s`)
  expect(up.every((sample) => sample.t > 1.5 && sample.rearDown === 2), 'rear left the ground or lift outside the boost')
  expect(late.every((sample) => sample.grounded === 4), 'front came up again during the burn')
  expect(up.every((sample) => sample.rearComp > -0.1), 'body floated on extended rear springs')
  expect(peak < 0.44, `nose peaked at ${peak.toFixed(3)}`)
  // The tires may move as fast as the front of the body does, but never jump further than that.
  const snap = Math.max(...s.samples.map((sample, i, all) => {
    if (sample.t <= 1.5 || !i) return 0
    const last = all[i - 1]
    // The springs are read before the body moves, so they show the frame before's motion.
    const move = (a, b) => Math.abs(a.y - b.y) + Math.abs(a.nose - b.nose) * 1.45
    const moved = Math.max(move(sample, last), move(last, all[i - 2]))
    return Math.abs(sample.frontComp - last.frontComp) - moved
  }))
  expect(snap < 0.03, `front tires jumped ${(snap * 100).toFixed(1)} cm further than the body moved in one frame`)
  expect(s.minUp > 0.9, `up ${s.minUp}`)
}, 5)

for (const hold of [0.3, 0.4, 0.5]) {
  await scenario(`boost let go mid-climb after ${hold} s`, () => 0, (t) => input({
    throttle: t > 0.35 ? 1 : 0,
    nitro: t > 2.5 && t < 2.5 + hold ? 1 : 0,
  }), (s) => {
    const after = s.samples.filter((sample) => sample.t > 2.5)
    expect(after.every((sample) => sample.rearDown === 2), 'rear hopped off the ground')
    expect(after.some((sample) => sample.frontDown === 0), 'front never lifted')
    const slam = s.vehicle.takeFrontSlam()
    expect(slam > 3 && slam < 9, `front slammed at ${slam.toFixed(1)} m/s`)
    expect(s.vehicle.takeFrontSlam() === 0, 'reading a slam did not clear it')
  }, 5)
}

await scenario('tapping boost cannot hold a wheelie', () => 0, (t) => input({
  throttle: 1,
  nitro: t > 1.5 && (t - 1.5) % 0.4 < 0.3 ? 1 : 0,
}), (s) => {
  const lifted = s.samples.filter((sample) => sample.t > 0.5 && sample.frontDown === 0).length * DT
  expect(lifted < 1, `front was up ${lifted.toFixed(2)} s`)
}, 5)

await scenario('boost in a turn keeps turning', () => 0, (t) => input({
  throttle: 1,
  nitro: t > 2.5 && t < 4.9 ? 1 : 0,
  steer: t > 2 ? 0.6 : 0,
}), (s) => {
  const turned = Math.abs(s.at(4.9).yaw - s.at(2.5).yaw)
  expect(turned > 0.6, `turned ${turned.toFixed(2)}`)
  expect(s.minUp > 0.9, `up ${s.minUp}`)
}, 5.2)

// A tap starts the drift and throttle carries it. It used to either die at once or spin to a stop.
for (const [name, side, held, bumps] of [
  ['tap drift right', 1, 0.15, 0], ['tap drift left', -1, 0.15, 0],
  ['longer pull still drifts', 1, 0.4, 0], ['tap drift over bumps', -1, 0.15, 0.06],
]) {
  await scenario(name, (x, z) => bumps * Math.sin(z * 0.85 + x * 0.6), (t) => input({
    throttle: 1,
    steer: t > 2 ? side : 0,
    handbrake: t > 2.1 && t < 2.1 + held,
  }), (s) => {
    const slide = s.samples.filter((sample) => sample.t > 3.1)
    const angles = slide.map((sample) => sample.slip * side)
    expect(Math.min(...angles) > 0.3, `slide closed to ${Math.min(...angles).toFixed(2)}`)
    expect(Math.max(...angles) < 0.75, `slide opened to ${Math.max(...angles).toFixed(2)}`)
    expect(s.end.speed > s.at(3.1).speed + 0.3, `speed ${s.at(3.1).speed.toFixed(1)} -> ${s.end.speed.toFixed(1)}`)
    expect(s.minUp > 0.9, `up ${s.minUp}`)
  }, 4.4)
}

// One tap has to last a whole long bend, and steering has to choose the line. It used to run wide
// whatever the driver did, so only more handbrake tightened it.
{
  const radius = {}
  for (const [name, steer] of [['full', 1], ['half', 0.5]]) {
    await scenario(`long drift, ${name} steering`, () => 0, (t) => input({
      throttle: 1,
      steer: t > 2 ? (t > 3 ? steer : 1) : 0,
      handbrake: t > 2.1 && t < 2.25,
    }), (s) => {
      const slide = s.samples.filter((sample) => sample.t > 4)
      expect(Math.min(...slide.map((sample) => sample.slip)) > 0.25, 'slide closed')
      expect(s.end.speed > s.at(4).speed - 0.5, `speed ${s.at(4).speed.toFixed(1)} -> ${s.end.speed.toFixed(1)}`)
      expect(s.minUp > 0.9, `up ${s.minUp}`)
      expect(s.end.y > -1, 'left the test ground')
      radius[name] = s.end.speed / Math.abs(s.end.yawRate)
    }, 9)
  }
  if (!(radius.half > radius.full * 1.2)) {
    console.error(`steering picks the drift line FAILED: ${JSON.stringify(radius)}`)
    failures.push('steering picks the drift line')
  } else console.log(`steering picks the drift line: ${radius.full.toFixed(0)} m at full, ${radius.half.toFixed(0)} m at half`)
}

await scenario('short corrections keep the drift', () => 0, (t) => input({
  throttle: t > 3.3 && t < 3.6 ? 0 : 1,
  steer: t < 2 ? 0 : (t > 4.3 && t < 4.7) ? -1 : (t > 5.6 && t < 6.2) ? 0 : 1,
  handbrake: t > 2.1 && t < 2.25,
}), (s) => {
  expect(s.end.slip > 0.35, `slip ${s.end.slip}`)
  expect(s.vehicle.flow > 0.9, `flow ${s.vehicle.flow}`)
  expect(s.end.y > -1, 'left the test ground')
}, 8)

// Nitro for a held drift: a long slide pays more than the same time in short ones, grip driving pays nothing,
// a short correction keeps the run going, and circling stops paying.
{
  const paid = {}
  const on = (from, to, t) => t > from && t < to
  const plans = {
    long: (t) => ({ steer: t > 2 ? 1 : 0, handbrake: on(2.1, 2.25, t) }),
    tapped: (t) => ({ steer: t < 2 || on(3.4, 4.4, t) ? (t < 2 ? 0 : -1) : 1, handbrake: on(2.1, 2.25, t) || on(4.6, 4.75, t) }),
    grip: (t) => ({ steer: t > 2 ? 1 : 0 }),
    corrected: (t) => ({ steer: t < 2 ? 0 : on(4, 4.3, t) ? -1 : 1, handbrake: on(2.1, 2.25, t) }),
    circling: (t) => ({ steer: t > 2 ? 1 : 0, handbrake: on(2.1, 2.25, t) }),
    burning: (t) => ({ steer: t > 2 ? 1 : 0, handbrake: on(2.1, 2.25, t) }),
  }
  for (const [name, plan] of Object.entries(plans)) {
    const tank = createNitro(0)
    tank.active = name === 'burning'
    const run = createDriftNitro()
    let sum = 0
    await scenario(`drift nitro, ${name}`, () => 0, (t, body, vehicle) => {
      const v = body.linvel()
      sum += stepDriftNitro(run, tank, vehicle, Math.hypot(v.x, v.z), DT)
      return input({ throttle: 1, ...plan(t) })
    }, (s) => expect(s.end.y > -1, 'left the test ground'), name === 'circling' ? 11 : 6)
    paid[name] = sum
  }
  const shown = Object.entries(paid).map(([name, sum]) => `${name} ${(sum * 100).toFixed(0)}%`).join(', ')
  const ok = paid.long > 0.25 && paid.long < 0.5 && paid.tapped < paid.long * 0.6 && paid.grip === 0 && paid.burning === 0
    && paid.corrected > paid.long * 0.7 && Math.abs(paid.circling - DRIFT_NITRO.most) < 0.01
  if (ok) console.log(`drift nitro pays: ${shown}`)
  else {
    console.error(`drift nitro pays FAILED: ${shown}`)
    failures.push('drift nitro pays')
  }
}

await scenario('countersteer ends the drift straight', () => 0, (t) => input({
  throttle: 1,
  steer: t > 2 && t < 3 ? 1 : t >= 3 && t < 3.5 ? -1 : 0,
  handbrake: t > 2.1 && t < 2.3,
}), (s) => {
  expect(Math.abs(s.end.slip) < 0.06, `slip ${s.end.slip}`)
  expect(Math.abs(s.end.yawRate) < 0.15, `yaw rate ${s.end.yawRate}`)
}, 4.8)

await scenario('brake lamps then reverse', () => 0, (t) => input({
  throttle: t < 2 ? 1 : t >= 7 ? 1 : 0,
  brake: t >= 2.5 && t < 7 ? 1 : 0,
  handbrake: t >= 2 && t < 2.5,
}), (s) => {
  expect(!s.at(1.5).braking, 'lamps lit under throttle')
  expect(!s.at(2.3).braking, 'handbrake lit the brake lamps')
  expect(s.at(2.7).braking && !s.at(2.7).reversing, 'pedal at speed did not light the brake lamps')
  const rolling = s.samples.find((sample) => sample.t > 2.5 && sample.reversing)
  expect(rolling, 'never shifted into reverse')
  expect(!rolling.braking, 'brake lamps lit while reversing')
  expect(s.at(6.8).reversing, 'dropped out of reverse while backing up')
  expect(!s.at(7.5).reversing && !s.at(7.5).braking, 'lamps stayed on after accelerating')
}, 8)

if (failures.length) {
  console.error(`\n${failures.length} failed`)
  process.exit(1)
}
console.log('\nall vehicle scenarios passed')

function input(over = {}) {
  return { throttle: 0, brake: 0, steer: 0, handbrake: false, ...over }
}

function expect(ok, detail) {
  if (!ok) throw new Error(detail)
}

async function scenario(name, heightAt, script, check, seconds) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = DT
  addGround(world, heightAt)
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic().setCanSleep(false).setCcdEnabled(true),
  )
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(0.72, 0.32, 1.15)
      .setTranslation(0, 0.85, -0.05)
      .setFriction(0.06)
      .setRestitution(0),
    body,
  )
  configureChassis(body)
  const vehicle = createVehicle(world, body, CORNERS)
  body.setTranslation({ x: 0, y: heightAt(0, 6) + 0.12, z: 6 }, true)
  world.propagateModifiedBodyPositionsToColliders()

  const samples = []
  lastRotation = []
  let minUp = 1
  let minGrounded = 4
  const frames = Math.round(seconds / DT)
  try {
    for (let frame = 0; frame < frames; frame++) {
      const t = frame * DT
      vehicle.step(DT, script(t, body, vehicle))
      drag(body)
      world.step()
      const sample = measure(body, vehicle, t)
      samples.push(sample)
      if (t > 0.4) {
        minUp = Math.min(minUp, sample.up)
        minGrounded = Math.min(minGrounded, sample.grounded)
      }
      if (!Number.isFinite(sample.yaw) || !Number.isFinite(sample.speed)) {
        throw new Error('non-finite state')
      }
    }
    const stats = {
      samples,
      vehicle,
      minUp,
      minGrounded,
      end: samples[samples.length - 1],
      at: (time) => samples[Math.min(samples.length - 1, Math.round(time / DT))],
    }
    check(stats)
    const end = stats.end
    console.log(
      `${name}: speed ${end.speed.toFixed(1)}  yaw ${end.yaw.toFixed(3)}  `
      + `rate ${end.yawRate.toFixed(3)}  x ${end.x.toFixed(2)}  y ${end.y.toFixed(3)}  `
      + `up ${end.up.toFixed(3)}  wheels ${end.grounded}`,
    )
  } catch (error) {
    const end = samples[samples.length - 1]
    console.error(`${name} FAILED: ${error.message}`)
    if (end) {
      console.error(
        `  end speed ${end.speed.toFixed(2)} yaw ${end.yaw.toFixed(3)} rate ${end.yawRate.toFixed(3)} `
        + `x ${end.x.toFixed(2)} y ${end.y.toFixed(3)} up ${end.up.toFixed(3)} wheels ${end.grounded}`,
      )
    }
    failures.push(name)
  }
  world.free()
}

function measure(body, vehicle, t) {
  const q = body.rotation()
  const v = body.linvel()
  const w = body.angvel()
  const p = body.translation()
  const yaw = Math.atan2(2 * (q.w * q.y + q.x * q.z), 1 - 2 * (q.y * q.y + q.z * q.z))
  const headingX = Math.sin(yaw)
  const headingZ = Math.cos(yaw)
  const speed = Math.hypot(v.x, v.z)
  let slip = 0
  if (speed > 1) {
    slip = Math.atan2(headingZ * v.x - headingX * v.z, headingX * v.x + headingZ * v.z)
  }
  const up = rotateY(q)
  return {
    t,
    yaw,
    yawRate: w.y,
    slip,
    speed,
    x: p.x,
    y: p.y,
    z: p.z,
    up,
    grounded: vehicle.grounded,
    mass: body.mass(),
    frontComp: compression(vehicle, 0, 1),
    rearComp: compression(vehicle, 2, 3),
    braking: vehicle.braking,
    reversing: vehicle.reversing,
    spin: [0, 1, 2, 3].map((i) => {
      const turned = vehicle.wheelRotation(i) - (lastRotation[i] ?? 0)
      lastRotation[i] = vehicle.wheelRotation(i)
      return turned
    }),
    nose: forwardY(q),
    frontDown: (vehicle.wheelIsInContact(0) ? 1 : 0) + (vehicle.wheelIsInContact(1) ? 1 : 0),
    rearDown: (vehicle.wheelIsInContact(2) ? 1 : 0) + (vehicle.wheelIsInContact(3) ? 1 : 0),
  }
}

function forwardY(q) {
  const z = { x: 0, y: 0, z: 1 }
  const tx = 2 * (q.y * z.z - q.z * z.y)
  const ty = 2 * (q.z * z.x - q.x * z.z)
  const tz = 2 * (q.x * z.y - q.y * z.x)
  return z.y + q.w * ty + (q.z * tx - q.x * tz)
}

function compression(vehicle, a, b) {
  return SUSPENSION.restLength - (vehicle.wheelSuspensionLength(a) + vehicle.wheelSuspensionLength(b)) / 2
}

function rotateY(q) {
  const y = { x: 0, y: 1, z: 0 }
  const tx = 2 * (q.y * y.z - q.z * y.y)
  const ty = 2 * (q.z * y.x - q.x * y.z)
  const tz = 2 * (q.x * y.y - q.y * y.x)
  return y.y + q.w * ty + (q.z * tx - q.x * tz)
}

function drag(body) {
  const v = body.linvel()
  const horiz = Math.hypot(v.x, v.z)
  if (horiz < 0.4) return
  const impulse = 2.6 * horiz * horiz * DT
  body.applyImpulse({ x: (-v.x / horiz) * impulse, y: 0, z: (-v.z / horiz) * impulse }, true)
}

function addGround(world, heightAt) {
  const x0 = -64
  const x1 = 64
  const z0 = -15
  const z1 = 260
  const spacing = 1
  const cols = Math.round((x1 - x0) / spacing)
  const rows = Math.round((z1 - z0) / spacing)
  const stride = cols + 1
  const positions = new Float32Array((rows + 1) * stride * 3)
  let v = 0
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const x = x0 + i * spacing
      const z = z0 + j * spacing
      positions[v * 3] = x
      positions[v * 3 + 1] = heightAt(x, z)
      positions[v * 3 + 2] = z
      v++
    }
  }
  const indices = new Uint32Array(rows * cols * 6)
  let t = 0
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      const a = j * stride + i
      const b = a + 1
      const c = a + stride
      const d = c + 1
      indices[t++] = a
      indices[t++] = c
      indices[t++] = b
      indices[t++] = b
      indices[t++] = c
      indices[t++] = d
    }
  }
  const ground = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  world.createCollider(RAPIER.ColliderDesc.trimesh(positions, indices), ground)
}

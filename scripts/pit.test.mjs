// The pits on the real ground: every bay's stop from several speeds and angles, and rivals driving in, being mended
// and driving back out onto the road by themselves.
import assert from 'node:assert/strict'
import RAPIER from '@dimforge/rapier3d-compat'
import { createRacer, driveRacer, DRIVERS, placeRacer, settleRacer, trackRacer } from '../src/ai.js'
import { addBridgeCollider, addGroundCollider, framePoint, groundGrid, isOffLimits, pointAtS, terrainHeight, TRACK_LENGTH } from '../src/track.js'
import { createTruckBody, createVehicle } from '../src/vehicle.js'
import { BAY_FWD, BAY_LAT, BOX_LAT, boxPose, frameYaw, fromBox, onPitLane, TENT, toFrame, TURN_OFF_S } from '../src/pit/bays.js'
import { PIT_SOLIDS } from '../src/pit/dressing.js'
import { createLaneDriver } from '../src/pit/laneDriver.js'
import { DOUSE } from '../src/pit/crewMoves.js'
import { createPitStop, WORK } from '../src/pit/pitStop.js'
import { GUNS } from '../src/pit/guns.js'
import { wheelClunk, wheelGun } from '../src/wheelGunSound.js'

const DT = 1 / 60
const CORNERS = [[1, 1.45, true], [-1, 1.45, true], [1, -1.55, false], [-1, -1.55, false]]
  .map(([x, z, front]) => ({ x, y: 0.56385, z, radius: 0.564, front }))
const HALF = { x: 1.25, z: 2.5 }

await RAPIER.init()
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
world.timestep = DT
const { positions, indices } = groundGrid()
addGroundCollider(world, RAPIER, positions, indices)
addBridgeCollider(world, RAPIER)
const body = createTruckBody(world)
const vehicle = createVehicle(world, body, CORNERS)
const racer = createRacer(world, body, vehicle, DRIVERS[0], () => 0.5)

// The tent poles, as src/paddock.js places them.
const poles = BAY_FWD.flatMap((f) => [-1, 1].flatMap((a) => [-1, 1].map((b) => ({ f: f + (a * TENT.width) / 2, l: BAY_LAT + (b * TENT.depth) / 2 }))))
for (const { f, l, hf, hl } of PIT_SOLIDS) {
  for (const a of [-1, 1]) for (const b of [-1, 1]) {
    const p = framePoint(f + a * hf, l + b * hl)
    assert.ok(!onPitLane(p.x, p.z, 2.3), `prop in the pit lane at ${f} ${l}`)
  }
}
// How near the truck's outline comes to a pole (m, negative is through it).
function poleRoom() {
  const p = body.translation()
  const q = body.rotation()
  const yaw = Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y))
  let room = Infinity
  for (const pole of poles) {
    const w = framePoint(pole.f, pole.l)
    const dx = w.x - p.x
    const dz = w.z - p.z
    const x = Math.abs(dx * Math.cos(yaw) - dz * Math.sin(yaw)) - HALF.x
    const z = Math.abs(dx * Math.sin(yaw) + dz * Math.cos(yaw)) - HALF.z
    room = Math.min(room, Math.max(x, z))
  }
  return room
}

// How a truck stands in a box when it is simply parked there: the height its springs give it.
const parked = BAY_FWD.map((_, bay) => {
  placeRacer(racer, boxPose(bay))
  for (let t = 0; t < 3; t += DT) {
    vehicle.step(DT, { steer: 0, throttle: 0, brake: 0, pitch: 0, handbrake: true, nitro: 0, steady: true })
    world.step()
  }
  return body.translation().y
})
const yawNow = () => {
  const q = body.rotation()
  return Math.atan2(2 * (q.x * q.z + q.w * q.y), 1 - 2 * (q.x * q.x + q.y * q.y))
}

const noseUp = () => {
  const q = body.rotation()
  return Math.asin(2 * (q.y * q.z - q.w * q.x))
}

let launch = 0
// Times a standing wheel turned back and forth (rad), however little: any of it shows as shaking.
let shakes = 0
let tightest = Infinity
let highest = 0
let slowest = 0
for (let bay = 0; bay < 4; bay++) {
  for (const speed of [4, 11, 20]) {
    for (const [df, l, slant] of [[-5, -21.5, 0], [-3, -22, 0.5], [0, -20.5, 0.9], [2.5, -21.5, 2.2]]) {
      const from = framePoint(BAY_FWD[bay] + df, l)
      const toward = framePoint(BAY_FWD[bay] + df + Math.cos(slant), l - Math.sin(slant))
      const yaw = Math.atan2(toward.x - from.x, toward.z - from.z)
      placeRacer(racer, { ...from, y: terrainHeight(from.x, from.z) + 0.05, yaw })
      body.setLinvel({ x: Math.sin(yaw) * speed, y: 0, z: Math.cos(yaw) * speed }, true)
      assert.ok(fromBox(bay, from.x, from.z) < 9)
      let done = false
      const stop = createPitStop(body, vehicle, { done: () => { done = true } })
      // The middle speed has no fire to put out, and is shorter by that much.
      const fire = speed !== 11
      const work = fire ? WORK : WORK - DOUSE
      stop.start(bay, fire)
      let time = 0
      let standing = 0
      let turned = [0, 0, 0, 0]
      let spun = null
      while (!done && time < WORK + 3) {
        stop.step(DT)
        world.step()
        time += DT
        tightest = Math.min(tightest, poleRoom())
        slowest = Math.max(slowest, time - standing)
        if (stop.stage !== 'work') continue
        standing += DT
        if (standing < 0.4) continue
        // On its own wheels, no higher than a parked truck, in its box and facing the way the race goes.
        const angles = [0, 1, 2, 3].map((i) => vehicle.wheelRotation(i))
        if (spun) {
          const now = angles.map((angle, i) => angle - spun[i])
          now.forEach((d, i) => { if (d * turned[i] < 0 && Math.min(Math.abs(d), Math.abs(turned[i])) > 5e-4) shakes++ })
          turned = now
        }
        spun = angles
        const p = body.translation()
        highest = Math.max(highest, Math.abs(p.y - parked[bay]))
        assert.equal(vehicle.grounded, 4, 'all four wheels on the ground')
        const box = boxPose(bay)
        assert.ok(Math.hypot(p.x - box.x, p.z - box.z) < 0.1, 'in its box')
        const off = yawNow() - frameYaw(1, 0)
        assert.ok(Math.abs(Math.atan2(Math.sin(off), Math.cos(off))) < 0.03, 'along the road')
      }
      assert.ok(done, 'the stop ends')
      assert.ok(Math.abs(standing - work) < 0.1, `worked ${standing.toFixed(2)} s`)
      assert.ok(body.isDynamic())
      // Let go: it rolls on along the lot by itself, upright and in bounds.
      // It gathers speed on its own engine, with no jolt, and squats.
      let last = Math.hypot(body.linvel().x, body.linvel().z)
      const level = noseUp()
      let squat = 0
      let going = 0
      while (stop.on) {
        stop.step(DT)
        world.step()
        going += DT
        const now = Math.hypot(body.linvel().x, body.linvel().z)
        assert.ok(now - last < 0.35, `jolt of ${(now - last).toFixed(2)} m/s`)
        last = now
        squat = Math.max(squat, noseUp() - level)
        tightest = Math.min(tightest, poleRoom())
      }
      launch = Math.max(launch, going)
      assert.ok(last > 7 && going < 1.8, `launched to ${last.toFixed(1)} m/s in ${going.toFixed(2)} s`)
      assert.ok(squat > 0.05, 'the nose comes up')
      for (let t = 0; t < 0.5; t += DT) {
        vehicle.step(DT, { steer: 0, throttle: 0.6, brake: 0, pitch: 0, handbrake: false, nitro: 0 })
        world.step()
      }
      const p = body.translation()
      const at = toFrame(p.x, p.z)
      const q = body.rotation()
      assert.ok(1 - 2 * (q.x * q.x + q.z * q.z) > 0.9, 'upright')
      assert.ok(at.f > BAY_FWD[bay] + 4 && Math.abs(at.l - BOX_LAT) < 1.5, `drove off, ${at.f.toFixed(1)} ${at.l.toFixed(1)}`)
      assert.ok(!isOffLimits(p.x, p.y, p.z))
    }
  }
}
assert.ok(tightest > 0.1, `poles ${tightest.toFixed(2)} m away`)
assert.ok(shakes < 10, `standing wheels shook ${shakes} times`)
assert.ok(highest < 0.05, `stands ${highest.toFixed(3)} m off a parked truck's height`)
console.log(`stops ok, nearest pole ${tightest.toFixed(2)} m, height within ${(highest * 100).toFixed(1)} cm of parked, box reached in ${slowest.toFixed(1)} s at most, launched in ${launch.toFixed(2)} s`)

// The guns finish before the truck goes, and their takes are clean sound.
assert.equal(GUNS.filter((gun) => gun.kind === 'on').length, 4)
assert.ok(GUNS.every((gun) => gun.at + gun.length < WORK))
for (const data of [wheelGun('off', 48000), wheelGun('on', 48000, 1), wheelClunk(44100)]) {
  assert.ok(data.every(Number.isFinite))
  assert.ok(Math.abs(data.at(-1)) < 0.01, 'fades out')
}

for (let bay = 0; bay < 4; bay++) {
  const p = pointAtS(TURN_OFF_S - 60)
  placeRacer(racer, { x: p.x, y: terrainHeight(p.x, p.z) + 0.05, z: p.z, yaw: p.yaw })
  const lane = createLaneDriver(racer)
  let mended = false
  const stop = createPitStop(body, vehicle, { done: () => { mended = true; lane.leave(bay) } })
  let time = 0
  let inAt = 0
  let entered = false
  let speedIn = 0
  while (time < 60) {
    time += DT
    if (stop.on) stop.step(DT)
    else if (lane.on) {
      const t = body.translation()
      if (!lane.leaving && fromBox(bay, t.x, t.z) < 7.5) {
        lane.stop()
        speedIn = racer.me.speed
        inAt = time
        stop.start(bay)
        stop.step(DT)
      } else lane.drive(DT, [])
    } else driveRacer(racer, DT, [], 'racing')
    const away = stop.on || lane.on
    world.step()
    const reason = away ? trackRacer(racer, time) : settleRacer(racer, DT, [], 'racing', time)
    assert.ok(!reason, `bay ${bay}: ${reason}`)
    const past = (racer.me.s - TURN_OFF_S + TRACK_LENGTH) % TRACK_LENGTH
    if (!entered && past < 16) {
      entered = true
      lane.enter(bay)
    }
    if (away && !stop.on) {
      const t = body.translation()
      assert.ok(!isOffLimits(t.x, t.y, t.z), `bay ${bay} off limits at ${JSON.stringify(toFrame(t.x, t.z))}`)
      const room = poleRoom()
      assert.ok(room > 0, `bay ${bay} into a pole`)
    }
    if (mended && !lane.on && racer.me.dist < 4) break
  }
  assert.ok(mended && time < 59, `bay ${bay} came back onto the road`)
  console.log(`bay ${bay}: in at ${(speedIn * 3.6).toFixed(0)} km/h, box reached ${inAt.toFixed(1)} s, on the road again ${(time - inAt).toFixed(1)} s later, ${(racer.me.speed * 3.6).toFixed(0)} km/h`)
}

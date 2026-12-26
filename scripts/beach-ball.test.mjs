// Four trucks go round the lap and boot the beach ball about: it flies, bounces, comes back out of the sea, never sinks
// into the ground, and stays round the road. A real truck drives through it exactly as if it were not there.
//   node scripts/beach-ball.test.mjs [s side]   (tries another place to start from)
import assert from 'node:assert/strict'
import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three/webgpu'
import { BALLS, createBeachBall, createBeachBalls, HOME, RADIUS } from '../src/beachBall.js'
import { addCones } from '../src/cones.js'
import { addFences } from '../src/fences.js'
import { addRoadBarriers } from '../src/roadBarriers.js'
import { addBridgeCollider, addGroundCollider, groundGrid, nearestOnTrack, pointAtS, terrainHeight, TRACK_LENGTH, WATER_LEVEL } from '../src/track.js'
import { createTruckBody, createVehicle, placeBody } from '../src/vehicle.js'

// The models can't load here; only the bodies matter.
process.on('unhandledRejection', () => {})
await RAPIER.init()
if (process.argv[2]) Object.assign(HOME, { s: Number(process.argv[2]), side: Number(process.argv[3] ?? 0) })
const DT = 1 / 60
const { positions, indices } = groundGrid()
const seaAt = () => WATER_LEVEL

function makeWorld() {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = DT
  addGroundCollider(world, RAPIER, positions, indices)
  addBridgeCollider(world, RAPIER)
  return world
}

// A truck on rails round the lap.
function railTruck(s, speed, side) {
  const at = {}
  const turn = new THREE.Quaternion()
  const up = new THREE.Vector3(0, 1, 0)
  return {
    s,
    move(dt) {
      this.s = (this.s + speed * dt) % TRACK_LENGTH
      const p = pointAtS(this.s)
      Object.assign(at, { x: p.x + p.fz * side, z: p.z - p.fx * side, fx: p.fx, fz: p.fz })
      at.y = Math.max(p.y ?? -99, terrainHeight(at.x, at.z))
      turn.setFromAxisAngle(up, p.yaw)
    },
    translation: () => ({ x: at.x, y: at.y, z: at.z }),
    rotation: () => turn,
    linvel: () => ({ x: at.fx * speed, y: 0, z: at.fz * speed }),
    angvel: () => ({ x: 0, y: 0, z: 0 }),
    isEnabled: () => true,
  }
}

{ // Three laps of four trucks.
  const world = makeWorld()
  const scene = new THREE.Scene()
  addCones(world, scene, RAPIER)
  addFences(world, scene, RAPIER)
  addRoadBarriers(world, scene, RAPIER)
  const count = { bounce: 0, splash: 0, kicks: 0 }
  const ball = createBeachBall({ world, scene, seaAt, onBounce: () => count.bounce++, onSplash: () => count.splash++ })
  const trucks = [0, 14, 30, 48].map((back, i) => railTruck((HOME.s - 700 - back + TRACK_LENGTH) % TRACK_LENGTH, 27 + i * 0.6, [-1.5, 0.5, 2, -2.5][i]))
  let top = 0
  let fastest = 0
  let deepest = Infinity
  let far = 0
  let drops = 0
  let last = null
  const passes = []
  let lastKick = -99
  let slowestSpin = Infinity
  let quickestSpin = 0
  for (let t = 0; t < 170; t += DT) {
    for (const truck of trucks) truck.move(DT)
    world.step()
    ball.step(DT, trucks, (who, speed) => {
      count.kicks++
      const w = ball.body.angvel()
      const turning = Math.hypot(w.x, w.y, w.z)
      quickestSpin = Math.max(quickestSpin, turning)
      if (speed > 10) slowestSpin = Math.min(slowestSpin, turning)
      if (t - lastKick > 15) passes.push(`${Math.round(t)}s at s ${Math.round(nearestOnTrack(ball.body.translation().x, ball.body.translation().z).s)}`)
      lastKick = t
    })
    ball.sync()
    const p = ball.body.translation()
    const v = ball.body.linvel()
    assert(Number.isFinite(p.x + p.y + p.z + v.x + v.y + v.z), 'a real place and speed')
    assert(ball.mesh.matrix.elements.every(Number.isFinite), 'drawn somewhere real')
    if (last && Math.hypot(p.x - last.x, p.y - last.y, p.z - last.z) > 3) drops++
    last = p
    const ground = terrainHeight(p.x, p.z)
    top = Math.max(top, p.y - RADIUS - ground)
    fastest = Math.max(fastest, Math.hypot(v.x, v.y, v.z))
    if (ground > WATER_LEVEL) deepest = Math.min(deepest, p.y - ground)
    if (nearestOnTrack(p.x, p.z).dist > 12) far += DT
  }
  console.log(`ball: ${count.kicks} kicks, ${count.bounce} bounces, ${count.splash} splashes, up to ${top.toFixed(1)} m up and ${(fastest * 3.6).toFixed(0)} km/h, lowest ${deepest.toFixed(2)} m over the ground, ${far.toFixed(0)} of 170 s off the road, ${drops} new ones. Met: ${passes.join(', ')}`)
  assert(count.kicks >= 3, 'the trucks meet it')
  assert(count.bounce > 5 && top > 2, 'it flies and bounces')
  console.log(`spin off a hard hit: ${(slowestSpin / Math.PI / 2).toFixed(1)} to ${(quickestSpin / Math.PI / 2).toFixed(1)} turns a second`)
  assert(slowestSpin > 12 && quickestSpin < 26.1, 'a hard hit sets it spinning')
  assert(fastest < 47, 'never too fast')
  assert(top < 26, 'never out of sight')
  assert(deepest > RADIUS * 0.4, 'never inside the ground')
  assert(far < 90, 'mostly on or beside the road')
  ball.reset()
  assert(Math.hypot(ball.body.linvel().x, ball.body.linvel().z) === 0, 'still after a reset')
}

{ // At rest it goes to sleep and stays by the road.
  const world = makeWorld()
  const ball = createBeachBall({ world, scene: new THREE.Scene(), seaAt })
  let slept = null
  for (let t = 0; t < 40 && slept === null; t += DT) {
    world.step()
    ball.step(DT, [])
    if (ball.body.isSleeping()) slept = t
  }
  const p = ball.body.translation()
  const road = nearestOnTrack(p.x, p.z)
  console.log(`left alone: ${slept === null ? 'NEVER RESTS' : `rests after ${slept.toFixed(1)} s`} at s ${road.s.toFixed(0)}, ${road.dist.toFixed(1)} m from the middle of the road`)
  assert(slept !== null, 'it comes to rest')
  assert(road.dist < 6, 'on the road')
}

{ // All three at rest: each where it was put, on the road, clear of the others. Then four trucks scatter them.
  const world = makeWorld()
  const scene = new THREE.Scene()
  addCones(world, scene, RAPIER)
  addFences(world, scene, RAPIER)
  addRoadBarriers(world, scene, RAPIER)
  const all = createBeachBalls({ world, scene, seaAt })
  const homes = all.balls.map((ball) => ({ ...ball.body.translation() }))
  for (let t = 0; t < 15; t += DT) {
    world.step()
    all.step(DT, [])
  }
  all.balls.forEach((ball, i) => {
    const p = ball.body.translation()
    const road = nearestOnTrack(p.x, p.z)
    const rolled = Math.hypot(p.x - homes[i].x, p.z - homes[i].z)
    console.log(`ball ${i}: at s ${road.s.toFixed(0)}, ${road.dist.toFixed(1)} m from the middle, rolled ${rolled.toFixed(1)} m, ${ball.body.isSleeping() ? 'asleep' : 'awake'}`)
    assert(road.dist < 7 && rolled < 6, 'it stays about where it was put')
    all.balls.slice(i + 1).forEach((other) => {
      const q = other.body.translation()
      assert(Math.hypot(p.x - q.x, p.z - q.z) > RADIUS * 4, 'clear of the others')
    })
  })
  const trucks = [0, 14, 30, 48].map((back, i) => railTruck(120 - back, 27 + i * 0.6, [-1.5, 1.5, 2.8, -2.8][i]))
  let kicks = 0
  for (let t = 0; t < 20; t += DT) {
    for (const truck of trucks) truck.move(DT)
    world.step()
    all.step(DT, trucks, () => kicks++)
    all.sync()
    for (const { body, mesh } of all.balls) {
      const p = body.translation()
      assert(mesh.matrix.elements.every(Number.isFinite), 'drawn somewhere real')
      if (terrainHeight(p.x, p.z) > WATER_LEVEL) assert(p.y - terrainHeight(p.x, p.z) > RADIUS * 0.4, 'never inside the ground')
    }
  }
  console.log(`three balls: ${kicks} kicks`)
  assert(kicks >= 3, 'the trucks meet them')
  assert(BALLS.every(({ gores, rings }) => (rings ? rings.length === 7 : 36 % gores.length === 0)), 'panels end on an edge')
}

{ // Two that come to lie against each other: neither sinks into the ground, and both rest.
  const world = makeWorld()
  const { balls, reset, step } = createBeachBalls({ world, scene: new THREE.Scene(), seaAt })
  let lowest = Infinity
  let resting = 0
  let restless = 0
  const tries = 30
  for (let n = 0; n < tries; n++) {
    reset()
    const a = balls[n % 3].body
    const b = balls[(n + 1) % 3].body
    const p = a.translation()
    const turn = n * 2.4
    const gap = RADIUS * 2 + (n % 6) * 0.1
    const x = p.x + Math.cos(turn) * gap
    const z = p.z + Math.sin(turn) * gap
    const speed = (n % 5) * 0.35
    b.setTranslation({ x, y: terrainHeight(x, z) + RADIUS + 0.02, z }, true)
    b.setLinvel({ x: -Math.cos(turn) * speed, y: 0, z: -Math.sin(turn) * speed }, true)
    for (let t = 0; t < 15; t += DT) {
      world.step()
      step(DT, [])
      for (const body of [a, b]) {
        const at = body.translation()
        lowest = Math.min(lowest, at.y - terrainHeight(at.x, at.z))
      }
    }
    const from = a.translation()
    const to = b.translation()
    // The others have rolled apart and may still be on their way.
    if (Math.hypot(from.x - to.x, from.z - to.z) > RADIUS * 2.1) continue
    if (a.isSleeping() && b.isSleeping()) resting++
    else restless++
  }
  console.log(`two leaning on each other: never lower than ${lowest.toFixed(2)} m over the ground, after 15 s ${resting} of ${tries} pairs rest side by side, ${restless} can't`)
  assert(lowest > RADIUS * 0.85, 'neither sinks into the ground')
  assert(resting > 0 && restless === 0, 'and they come to rest')
}

{ // In the sea it floats, then a wave brings it back.
  const world = makeWorld()
  const ball = createBeachBall({ world, scene: new THREE.Scene(), seaAt })
  const p0 = pointAtS(1235)
  ball.dropAt({ x: p0.x + p0.fz * 26, y: WATER_LEVEL, z: p0.z - p0.fx * 26 })
  let back = null
  let low = 0
  for (let t = 0; t < 40 && back === null; t += DT) {
    world.step()
    ball.step(DT, [])
    const p = ball.body.translation()
    low = Math.max(low, WATER_LEVEL - p.y)
    if (nearestOnTrack(p.x, p.z).dist < 7 && p.y > terrainHeight(p.x, p.z) + RADIUS * 0.5) back = t
  }
  console.log(`from the sea: back on the road after ${back?.toFixed(1)} s, never more than ${low.toFixed(1)} m under`)
  assert(back !== null, 'comes back')
}

{ // A real truck through it, and the same drive without it.
  const run = (withBall) => {
    const world = makeWorld()
    const ball = withBall ? createBeachBall({ world, scene: new THREE.Scene(), seaAt }) : null
    const corners = [[1, 1.45], [-1, 1.45], [1, -1.55], [-1, -1.55]].map(([x, z]) => ({ x, y: 0.56385, z, radius: 0.564, front: z > 0 }))
    const body = createTruckBody(world)
    const vehicle = createVehicle(world, body, corners)
    const p = pointAtS(300)
    placeBody(body, vehicle, { x: p.x, y: terrainHeight(p.x, p.z) + 0.05, z: p.z, yaw: p.yaw })
    ball?.dropAt({ x: p.x + p.fx * 9, y: terrainHeight(p.x, p.z) - 7, z: p.z + p.fz * 9 })
    let kicks = 0
    for (let t = 0; t < 5; t += DT) {
      vehicle.step(DT, { steer: 0, throttle: 1, brake: 0, pitch: 0, handbrake: false, nitro: 0 })
      world.step()
      ball?.step(DT, [body], () => kicks++)
    }
    return { at: body.translation(), kicks }
  }
  const a = run(true)
  const b = run(false)
  const off = Math.hypot(a.at.x - b.at.x, a.at.y - b.at.y, a.at.z - b.at.z)
  console.log(`a real truck: ${a.kicks} kicks, off by ${off.toFixed(6)} m`)
  assert(a.kicks > 0, 'it hit the ball')
  assert(off < 1e-6, 'and never felt it')
}
console.log('beach ball ok')

{ // Who hit what, for the drivers to talk about. Once a hit, however many steps it lasts.
  const world = makeWorld()
  const balls = createBeachBalls({ world, scene: new THREE.Scene(), seaAt })
  const [ball] = balls.balls
  const off = { isEnabled: () => false }
  // A truck against the ball for one hit, at this speed. Below 0 it comes from the other side, to meet one it has been sent.
  const strike = (who, speed) => {
    const back = Math.sign(speed) * (2.6 + RADIUS - 0.2)
    const truck = {
      isEnabled: () => true, rotation: () => new THREE.Quaternion(), angvel: () => ({ x: 0, y: 0, z: 0 }),
      translation: () => { const p = ball.body.translation(); return { x: p.x, y: p.y - 1.2, z: p.z - back } }, linvel: () => ({ x: 0, y: 0, z: speed }),
    }
    const run = (trucks, steps) => { for (let i = 0; i < steps; i++) { world.step(); balls.step(DT, trucks) } }
    run([0, 1, 2].map((i) => (i === who ? truck : off)), 3)
    run([off, off, off], 20)
  }
  const { hits } = balls
  strike(0, 20); assert.deepEqual([hits.hard, hits.soft, hits.by.length], [1, 0, 0])
  balls.reset(); strike(0, 3); assert.deepEqual([hits.hard, hits.soft, hits.by.length], [1, 1, 0])
  balls.reset(); strike(1, 20); strike(0, -20)
  assert.equal(hits.by[1], 1, 'sent by truck 1'); assert.equal(hits.by[2], undefined)
  strike(0, 20); assert.equal(hits.by[1], 1, 'their own by now')
  balls.reset(); strike(1, 20); balls.reset(); strike(0, 20); assert.equal(hits.by[1], 1, 'a new race')
}

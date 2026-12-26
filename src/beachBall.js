// The three giant beach balls (BALLS) that lie on the road on the yacht beach, at the foot of the first hill. Trucks boot them about like footballs, and
// they stay where they end up, so each lap they are somewhere else. A ball bounces off the others, the ground, walls, fences, cones and buildings, knocks
// over cacti and people when it is fast, scares the hens, and floats. A crowd it only drops in on bats it back.
// It never pushes a truck: no part of a truck or its wheels meets it in the physics, so it can't change how one drives.
// In a friend race everyone has their own.
// Tested by scripts/beach-ball.test.mjs.
import * as THREE from 'three/webgpu'
import RAPIER from '@dimforge/rapier3d-compat'
import { throwBody, WAVE, waveAt } from './blastWave.js'
import { BLUE_DEEP, CREAM, MAGENTA, ORANGE, ORANGE_FADED, TEAL, TEAL_FADED } from './palette.js'
import { markSoft } from './softProps.js'
import { makeStepBlend } from './stepBlend.js'
import { nearestOnTrack, pointAtS, terrainHeight } from './track.js'

// Half its height, in meters. A truck is 2.5 m wide and 2 m tall.
export const RADIUS = 1.7
// Meters along the lap where the first lies when a race starts, + sideways to the right.
export const HOME = { s: 222, side: 0 }
const MASS = 12
const BOUNCE = 0.8
// Light for its size: it falls slowly, and the air stops it long before the ground does.
const GRAVITY = 0.75
const AIR_DRAG = 0.016
const ROLL_DRAG = 0.3
const TOP_SPEED = 46
// Upward (m/s), about 15 m high. Kicked into a steep bank with a lot of spin it would go out of sight.
const TOP_RISE = 15
// The visible truck's box, as cones.js has it.
const TRUCK_HALF = { x: 1.3, y: 0.65, z: 2.6 }
const TRUCK_CENTER = new THREE.Vector3(0, 1.2, 0)
// A truck's kick: the bounce off it, and on top of that a share of the closing speed outward and up.
const KICK = { bounce: 0.25, out: 0.1, up: 0.24 }
// The spin a hit gives it. roll: against how fast it would turn if it rolled along at its new speed. graze: how much of a
// glancing hit's rub turns into spin. most: rad/s; much faster and the stripes seem to turn backward.
const SPIN = { roll: 1.7, graze: 0.8, most: 26 }
// A cactus or a person is only knocked over by a ball this fast (m/s). A slower one bounces off.
const KNOCK = 9
// How a person bats it back: toward the road and up (m/s).
const BAT = { out: 6, up: 8 }
// The breeze that rolls it back in the trucks' way: from this far off the middle of the road (m), and how hard (m/s2).
const BREEZE = { from: 3.5, push: 2.2 }
// Stuck off the road, on a bank the breeze can't roll it up: slower than this (m/s) for this long (s), a gust tosses it back.
const STUCK = { slow: 3, after: 3 }
// In the sea this long (s), a wave throws it back on the road, if that is no farther than this (m).
const WASHED = 2.5
const WASH_REACH = 45
// Given up on after this long (s) more than this far from the road (m): a new one drops in at HOME.
const LOST = { after: 7, dist: 40, y: -20, drop: 16 }
// A hit this hard (m/s) shows and is heard. How flat it makes the ball: a share for each m/s, and the most.
const LANDING = 2
const SQUASH = 0.016
const SQUASH_MOST = 0.32
const JELLY = 3.6
const JELLY_DAMP = 6
// What the drivers talk about. The player's hit counts as hard from this closing speed (m/s). A ball another truck hit this
// lately (s), still going at least this fast (m/s), was theirs. Kicks closer together than `gap` (s) are one hit.
const TALK = { hard: 8, lately: 5, rolling: 3, gap: 0.25 }

// It meets the world and other loose things as they do (looseWheels.js), never a truck or a wheel's ray.
const GROUPS = (0x8 << 16) | (0x1 | 0x8)
// The plastic road barriers only let the world group touch them (SCENERY_GROUPS), so a second, weightless skin is in
// that group. It meets nothing else, or the wheels would drive on it.
const SKIN_GROUPS = (0x1 << 16) | 0x20

// Where each ball lies and how it is painted, in colors the crowd wears (CLOTH in crowd.js). gores: the panels round it,
// a number that ROUND can be divided by. rings: hoops across it instead, seven from end to end. cap: both ends.
// Look for level spots: on a slope a ball rolls off before the race starts. The test checks.
// The last two share one palette and differ in pattern, as the user wants. No yellow: that is the player's.
export const BALLS = [
  { home: HOME, gores: [CREAM, MAGENTA, CREAM, TEAL, CREAM, ORANGE], cap: CREAM },
  { home: { s: 208, side: -2 }, gores: [BLUE_DEEP, CREAM, TEAL_FADED, ORANGE_FADED, CREAM, TEAL_FADED], cap: BLUE_DEEP },
  { home: { s: 250, side: 2 }, rings: [CREAM, BLUE_DEEP, CREAM, TEAL_FADED, CREAM, BLUE_DEEP, CREAM], cap: ORANGE_FADED },
]
const ROUND = 36
const TALL = 18

function ballGeometry({ gores, rings, cap }) {
  const geometry = new THREE.SphereGeometry(RADIUS, ROUND, TALL).toNonIndexed()
  const { uv, position } = geometry.attributes
  const colors = new Float32Array(position.count * 3)
  const paint = new THREE.Color()
  for (let i = 0; i < position.count; i += 3) {
    const u = (uv.getX(i) + uv.getX(i + 1) + uv.getX(i + 2)) / 3
    const v = (uv.getY(i) + uv.getY(i + 1) + uv.getY(i + 2)) / 3
    // Rows of faces from one end to the other. The two at each end are the cap.
    const row = Math.floor(v * TALL)
    if (row < 2 || row >= TALL - 2) paint.setHex(cap)
    else if (rings) paint.setHex(rings[Math.floor((row - 2) / 2)])
    else paint.setHex(gores[Math.floor((((u % 1) + 1) % 1) * gores.length) % gores.length])
    for (let k = 0; k < 3; k++) paint.toArray(colors, (i + k) * 3)
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.deleteAttribute('uv')
  return geometry
}

// crowd, cacti: strike() of crowd.js and looseCacti.js. seaAt(x, z): the height of the water.
// onBounce(speed, x, z), onSplash(speed, x, z). onPlayerHit(speed, from): see noteKick. look: one of BALLS.
export function createBeachBall({ world, scene, crowd = null, cacti = null, seaAt, onBounce, onSplash, onPlayerHit }, look = BALLS[0]) {
  const start = pointAtS(look.home.s)
  const home = { x: start.x + start.fz * look.home.side, z: start.z - start.fx * look.home.side }
  home.y = terrainHeight(home.x, home.z) + RADIUS + 0.05

  const mesh = new THREE.Mesh(ballGeometry(look), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.42, metalness: 0 }))
  mesh.name = 'BeachBall'
  mesh.castShadow = mesh.receiveShadow = true
  mesh.matrixAutoUpdate = false
  mesh.frustumCulled = false
  scene.add(mesh)

  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setTranslation(home.x, home.y, home.z)
      .setGravityScale(GRAVITY)
      .setAngularDamping(0.3)
      .setCcdEnabled(true),
  )
  markSoft(world.createCollider(
    RAPIER.ColliderDesc.ball(RADIUS)
      .setMass(MASS)
      .setFriction(0.7)
      .setRestitution(BOUNCE)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max)
      .setCollisionGroups(GROUPS),
    body,
  ))
  markSoft(world.createCollider(
    RAPIER.ColliderDesc.ball(RADIUS)
      .setMass(0)
      .setRestitution(BOUNCE)
      .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max)
      .setCollisionGroups(SKIN_GROUPS),
    body,
  ))

  // Which truck hit it last and when, and the player's hit that is going on.
  let clock = 0
  let lastWho = 0
  let lastAt = -Infinity
  let playerHit = null
  const blend = makeStepBlend()
  const one = [body]
  const inv = new THREE.Quaternion()
  const rot = new THREE.Quaternion()
  const center = new THREE.Vector3()
  const local = new THREE.Vector3()
  const near = new THREE.Vector3()
  const normal = new THREE.Vector3()
  const lever = new THREE.Vector3()
  const moving = new THREE.Vector3()
  const vel = new THREE.Vector3()
  const spin = new THREE.Vector3()
  const before = new THREE.Vector3()
  const pos = new THREE.Vector3()
  const quat = new THREE.Quaternion()
  const press = new THREE.Matrix4()
  const turned = new THREE.Matrix4()
  // Which way it is pressed flat, how much, and how fast that is springing back.
  const flat = new THREE.Vector3(0, 1, 0)
  let squash = 0
  let squashV = 0
  let wet = 0
  let away = 0
  let calm = 0
  let stuck = 0

  // As the hens see it: something with a place and a speed, like a truck.
  const asTruck = { model: { position: new THREE.Vector3(), quaternion: new THREE.Quaternion() }, velocity: vel }

  function dent(speed, nx, ny, nz, p) {
    if (speed < LANDING) return
    flat.set(nx, ny, nz).normalize()
    squash = Math.max(squash, Math.min(SQUASH_MOST, speed * SQUASH))
    squashV = 0
    onBounce?.(speed, p.x, p.z)
  }

  // Sends it tumbling the way it now flies, on top of what is already in `spin`.
  function tumble() {
    spin.x += (vel.z / RADIUS) * SPIN.roll
    spin.z -= (vel.x / RADIUS) * SPIN.roll
    body.setAngvel(spin.clampLength(0, SPIN.most), true)
  }

  // Boots it off the truck's bodywork. Only its speed changes, never its place, so it can't be pushed through a wall.
  // Returns how fast the two met, or 0.
  function kick(truck, p) {
    const t = truck.translation()
    if (Math.abs(p.x - t.x) > 6 || Math.abs(p.z - t.z) > 6 || Math.abs(p.y - t.y) > 6) return 0
    rot.copy(truck.rotation())
    inv.copy(rot).invert()
    center.copy(TRUCK_CENTER).applyQuaternion(rot).add(t)
    local.copy(p).sub(center).applyQuaternion(inv)
    near.set(
      Math.max(-TRUCK_HALF.x, Math.min(TRUCK_HALF.x, local.x)),
      Math.max(-TRUCK_HALF.y, Math.min(TRUCK_HALF.y, local.y)),
      Math.max(-TRUCK_HALF.z, Math.min(TRUCK_HALF.z, local.z)),
    )
    normal.copy(local).sub(near)
    const gap = normal.length()
    if (gap >= RADIUS) return 0
    if (gap > 0.01) normal.divideScalar(gap).applyQuaternion(rot)
    else normal.set(0, 1, 0)
    // Under the truck: out to the side, not into the ground.
    if (normal.y < 0) normal.y = 0
    if (normal.lengthSq() < 0.01) normal.set(0, 1, 0)
    normal.normalize()
    const v = truck.linvel()
    const w = truck.angvel()
    lever.copy(near).applyQuaternion(rot).add(center).sub(t)
    moving.copy(w).cross(lever).add(v)
    const closing = moving.sub(vel).dot(normal)
    // At least fast enough to be out of the truck within a few steps.
    const out = Math.max(closing > 0 ? closing * (1 + KICK.bounce) : 0, closing + (RADIUS - gap) * 8)
    if (out > 0) vel.addScaledVector(normal, out)
    if (closing < 1) return 0
    vel.x += normal.x * closing * KICK.out
    vel.z += normal.z * closing * KICK.out
    vel.y += 1 + closing * KICK.up
    // `moving` is how the truck met it. The part along the ball's skin rubs it round.
    moving.addScaledVector(normal, -closing)
    spin.crossVectors(moving, normal).multiplyScalar(SPIN.graze / RADIUS)
    tumble()
    return closing
  }

  // The flat speed that carries it this far in this time against the air.
  const paceFor = (dist, time) => Math.min(30, (Math.exp(AIR_DRAG * dist * 1.4) - 1) / (AIR_DRAG * 1.4 * time))

  function put(x, y, z) {
    body.setTranslation({ x, y, z }, true)
    body.setRotation({ x: 0.38, y: 0, z: 0.25, w: 0.89 }, true)
    body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    body.setAngvel({ x: 0, y: 0, z: 0 }, true)
    vel.set(0, 0, 0)
    before.set(0, 0, 0)
    squash = squashV = wet = away = calm = stuck = 0
    lastWho = 0
    lastAt = -Infinity
    playerHit = null
  }
  const reset = () => put(home.x, home.y, home.z)

  // Tells of the player's hit once it is over. from: which truck sent the ball at them, or 0.
  function noteKick(who, speed, rolling) {
    if (who === 0) {
      const theirs = clock - lastAt < TALK.lately && rolling > TALK.rolling
      playerHit ??= { speed: 0, from: theirs ? lastWho : 0, at: 0 }
      playerHit.speed = Math.max(playerHit.speed, speed)
      playerHit.at = clock
    }
    lastWho = who
    lastAt = clock
  }

  function tellHit(dt) {
    clock += dt
    if (!playerHit || clock - playerHit.at < TALK.gap) return
    onPlayerHit?.(playerHit.speed, playerHit.from)
    playerHit = null
  }

  // Up and over onto the nearest bit of road.
  function tossBack(p, road) {
    const time = 2.4
    const pace = paceFor(road.dist, time) / (road.dist || 1)
    vel.set((road.x - p.x) * pace, GRAVITY * 9.81 * time * 0.62 + 2, (road.z - p.z) * pace)
  }

  function water(p, dt) {
    const sea = seaAt(p.x, p.z)
    const under = sea + RADIUS * 0.55 - p.y
    if (under <= 0 || terrainHeight(p.x, p.z) > sea) {
      if (p.y > sea + RADIUS) wet = 0
      return
    }
    if (wet === 0 && vel.y < -2) onSplash?.(-vel.y, p.x, p.z)
    wet += dt
    // Full of air, so it pops up and bobs.
    vel.y = vel.y * Math.exp(-2.4 * dt) + Math.min(under / RADIUS, 1.4) * 24 * dt
    const keep = Math.exp(-0.9 * dt)
    vel.x *= keep
    vel.z *= keep
    if (wet < WASHED) return
    const road = nearestOnTrack(p.x, p.z)
    if (road.dist > WASH_REACH) return
    tossBack(p, road)
    onSplash?.(9, p.x, p.z)
    wet = 0
  }

  // After world.step(). trucks: their bodies, the player's first. onKick(who, speed) as one hits it.
  function step(dt, trucks, onKick) {
    const p = body.translation()
    const was = body.linvel()
    vel.set(was.x, was.y, was.z)
    if (!body.isSleeping()) {
      // What the ground or a wall did to it in this step, gravity aside.
      const dx = vel.x - before.x
      const dy = vel.y - before.y + GRAVITY * 9.81 * dt
      const dz = vel.z - before.z
      dent(Math.hypot(dx, dy, dz) / (1 + BOUNCE), dx, dy, dz, p)
    }

    tellHit(dt)
    let hit = false
    const rolling = vel.length()
    trucks.forEach((truck, who) => {
      if (!truck.isEnabled()) return
      const speed = kick(truck, p)
      if (speed === 0) return
      hit = true
      dent(speed, normal.x, normal.y, normal.z, p)
      noteKick(who, speed, rolling)
      onKick?.(who, speed)
    })

    if (!body.isSleeping() || hit) {
      // Off a person or a cactus: back the way it came, unless it bowled them over.
      const off = (struck) => {
        if (!struck) return
        if (struck.fell) {
          vel.multiplyScalar(0.9)
          vel.y = Math.max(vel.y, 3)
          return
        }
        const into = vel.x * struck.nx + vel.z * struck.nz
        dent(Math.max(3, -into), struck.nx, 0, struck.nz, p)
        if (struck.bats) {
          const road = nearestOnTrack(p.x, p.z)
          const far = road.dist || 1
          let x = struck.nx + (road.x - p.x) / far
          let z = struck.nz + (road.z - p.z) / far
          const long = Math.hypot(x, z)
          if (long < 0.2) { x = struck.nx; z = struck.nz } else { x /= long; z /= long }
          vel.set(x * BAT.out, BAT.up, z * BAT.out)
          spin.set(0, 0, 0)
          tumble()
        } else if (into < 0) {
          vel.x -= struck.nx * into * (1 + BOUNCE)
          vel.z -= struck.nz * into * (1 + BOUNCE)
        }
      }
      off(crowd?.strike(p, RADIUS, vel, KNOCK))
      off(cacti?.strike(body, RADIUS, vel, KNOCK))

      water(p, dt)
      vel.y = Math.min(vel.y, TOP_RISE)
      const speed = vel.length()
      let drag = AIR_DRAG * speed * speed * dt
      const low = p.y < terrainHeight(p.x, p.z) + RADIUS + 0.3
      if (low) drag += ROLL_DRAG * speed * dt
      if (speed > 0) vel.multiplyScalar(Math.max(0, Math.min(speed - drag, TOP_SPEED) / speed))

      const road = nearestOnTrack(p.x, p.z)
      if (road.dist > BREEZE.from) {
        vel.x += ((road.x - p.x) / road.dist) * BREEZE.push * dt
        vel.z += ((road.z - p.z) / road.dist) * BREEZE.push * dt
      }
      stuck = low && wet === 0 && speed < STUCK.slow && road.dist > BREEZE.from ? stuck + dt : 0
      if (stuck > STUCK.after && road.dist <= WASH_REACH) {
        tossBack(p, road)
        stuck = 0
      }
      away = road.dist > LOST.dist ? away + dt : 0
      calm = low && speed < 0.25 && !hit && wet === 0 && road.dist <= BREEZE.from ? calm + dt : 0
      // Calm for a while, the sand holds it, and it is no longer woken, so the physics puts it to sleep together with
      // whatever leans on it. Never call body.sleep(): asleep beside something awake it sinks into the ground.
      const rest = calm > 0.5
      if (rest) {
        vel.x = vel.z = 0
        body.setAngvel({ x: 0, y: 0, z: 0 }, false)
      }
      body.setLinvel(vel, !rest)
      if (away > LOST.after || p.y < LOST.y) put(home.x, home.y + LOST.drop, home.z)
    }
    before.copy(vel)
    asTruck.model.position.set(p.x, p.y, p.z)

    if (squash === 0 && squashV === 0) return
    // A spring, in small enough steps to be stable at 60 Hz.
    const stiff = (JELLY * Math.PI * 2) ** 2
    squashV = (squashV - squash * stiff * dt) * Math.exp(-JELLY_DAMP * dt)
    squash += squashV * dt
    if (Math.abs(squash) < 1e-3 && Math.abs(squashV) < 0.02) squash = squashV = 0
  }

  // A truck blowing up beside it.
  function blast(at) {
    const wave = waveAt(at, body.translation(), WAVE.ball)
    if (!wave) return
    throwBody(body, wave, 8)
    before.copy(body.linvel())
  }

  // For the VFX tab: lets it fall from above a place.
  function dropAt({ x, y, z }) {
    put(x, y + 9, z)
  }

  const rememberStep = () => blend.remember(one)

  // Every frame. alpha: how far it is between the last two steps in slow motion; null at full speed.
  function sync(alpha = null) {
    blend.frame(alpha)
    blend.pose(body, alpha, pos, quat)
    // Shorter along `flat` and fatter across it, with the pressed side staying where it touches.
    const across = 1 + squash * 0.5
    const k = 1 - squash - across
    const { x, y, z } = flat
    const sink = squash * RADIUS
    press.set(
      across + k * x * x, k * x * y, k * x * z, pos.x - x * sink,
      k * x * y, across + k * y * y, k * y * z, pos.y - y * sink,
      k * x * z, k * y * z, across + k * z * z, pos.z - z * sink,
      0, 0, 0, 1,
    )
    mesh.matrix.multiplyMatrices(press, turned.makeRotationFromQuaternion(quat))
    mesh.matrixWorldNeedsUpdate = true
  }

  reset()
  sync()
  return { step, blast, reset, dropAt, rememberStep, sync, body, mesh, asTruck }
}

// All of BALLS, used as if they were one.
export function createBeachBalls(options) {
  // How often the player has hit one hard, only nudged one, or been hit by one that truck number i sent. It only counts up.
  const hits = { hard: 0, soft: 0, by: [] }
  const onPlayerHit = (speed, from) => {
    hits[speed >= TALK.hard ? 'hard' : 'soft']++
    if (from) hits.by[from] = (hits.by[from] ?? 0) + 1
  }
  const balls = BALLS.map((look) => createBeachBall({ ...options, onPlayerHit }, look))
  let next = 0
  const each = (name) => (...args) => balls.forEach((ball) => ball[name](...args))
  return {
    balls,
    hits,
    asTrucks: balls.map((ball) => ball.asTruck),
    step: each('step'),
    blast: each('blast'),
    reset: each('reset'),
    rememberStep: each('rememberStep'),
    sync: each('sync'),
    // For the VFX tab: a different ball each time.
    dropAt: (at) => balls[next++ % balls.length].dropAt(at),
  }
}

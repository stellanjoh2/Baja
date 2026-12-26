// A friend's truck on this screen, or an AI truck that a friend's computer drives. It runs the full truck physics on their last pedals and steering, so it is
// drawn where it is now and not where it was when the packet left. Each packet is compared with where this copy
// was at that same moment, and the difference is blended in over a few steps.
import * as THREE from 'three/webgpu'
import { levelInAir, observe } from '../ai.js'
import { AIR, airControl, applyDrag, placeBody } from '../vehicle.js'
import { noteEarned, REWARD } from '../nitroEarned.js'
import { STATE } from './room.js'

const BYTES = 1 + 4 + 8 + 13 * 4 + 4 + 1 + 4 + 4 + 1
// How fast a difference is blended away, per second.
const POSITION_RATE = 10
const VELOCITY_RATE = 18
const TURN_RATE = 12
// Further off than this (m) the copy jumps: a reset, or a long gap.
const JUMP = 6
// Without news for this long (ms) the pedals come off, then the truck is held.
const COAST_AFTER = 300
const HOLD_AFTER = 1200
const HISTORY = 90

const HANDBRAKE = 1
const NITRO = 2
// The rest of that byte: how damaged the truck is, 0 for whole to 63 for blown up (game/damage.js).
const DAMAGE_SHIFT = 2
const DAMAGE_FULL = 63
// The last byte: whose truck it is, 0 for the sender's own or the grid slot of an AI truck, whether an AI means to slide,
// and the last nitro reward: which one, and a bit that flips with every new one, so a lost packet loses nothing.
const DRIFT = 128
const PAID = 64
const PRIZE_SHIFT = 4
const PRIZES = [REWARD.overtake, REWARD.stuckIt, REWARD.powerslide]
const SLOT = 15

export function writeState(car, { seq, time, finishTime, bot = 0 }) {
  const view = new DataView(new ArrayBuffer(BYTES))
  let at = 0
  const f32 = (n) => {
    view.setFloat32(at, n)
    at += 4
  }
  view.setUint8(at, STATE)
  view.setUint32(at + 1, seq)
  view.setFloat64(at + 5, time)
  at += 13
  const { body } = car
  const p = body.translation()
  const q = body.rotation()
  const v = body.linvel()
  const w = body.angvel()
  for (const n of [p.x, p.y, p.z, q.x, q.y, q.z, q.w, v.x, v.y, v.z, w.x, w.y, w.z]) f32(n)
  const input = car.input ?? {}
  for (const n of [input.steer, input.throttle, input.brake, input.pitch]) view.setInt8(at++, Math.round((n ?? 0) * 127))
  // Never full before it is over, however little is left.
  const lost = car.health?.out ? DAMAGE_FULL : Math.min(DAMAGE_FULL - 1, Math.round((1 - (car.health?.health ?? 1)) * DAMAGE_FULL))
  view.setUint8(at++, (input.handbrake ? HANDBRAKE : 0) | (car.nitro.active ? NITRO : 0) | (lost << DAMAGE_SHIFT))
  f32(car.progress.value)
  f32(finishTime ?? -1)
  const prize = Math.max(0, PRIZES.indexOf(car.lastReward))
  view.setUint8(at, bot | (input.drift ? DRIFT : 0) | ((car.rewards ?? 0) % 2 ? PAID : 0) | (prize << PRIZE_SHIFT))
  return view.buffer
}

// The grid slot of the AI truck a packet is about, or 0 for the sender's own.
export const botOf = (view) => (view.byteLength === BYTES ? view.getUint8(BYTES - 1) & SLOT : 0)

function readState(view) {
  if (view.byteLength !== BYTES) return null
  let at = 13
  const f32 = () => {
    const n = view.getFloat32(at)
    at += 4
    return n
  }
  const n = Array.from({ length: 13 }, f32)
  const axis = () => view.getInt8(at++) / 127
  const input = { steer: axis(), throttle: axis(), brake: axis(), pitch: axis() }
  const flags = view.getUint8(at++)
  input.handbrake = !!(flags & HANDBRAKE)
  input.nitro = flags & NITRO ? 1 : 0
  const snap = {
    seq: view.getUint32(1),
    time: view.getFloat64(5),
    pos: new THREE.Vector3(n[0], n[1], n[2]),
    quat: new THREE.Quaternion(n[3], n[4], n[5], n[6]),
    vel: new THREE.Vector3(n[7], n[8], n[9]),
    spin: new THREE.Vector3(n[10], n[11], n[12]),
    input,
    health: 1 - (flags >> DAMAGE_SHIFT) / DAMAGE_FULL,
    progress: f32(),
    finishTime: f32(),
  }
  const last = view.getUint8(at)
  input.drift = !!(last & DRIFT)
  snap.paid = !!(last & PAID)
  snap.prize = PRIZES[(last >> PRIZE_SHIFT) & 3] ?? REWARD.stuckIt
  // Rapier stops for good on a NaN, so nothing odd may reach it.
  if (![...n, snap.time, snap.progress, snap.finishTime].every(Number.isFinite) || snap.quat.lengthSq() < 0.5) return null
  snap.quat.normalize()
  return snap
}

const set = (v) => ({ x: v.x, y: v.y, z: v.z })

// ai: an AI truck. It is driven by ai.js's rules: steady tires, a nitro of its own strength, level in the air.
export function createRemoteTruck(rival, { ai = false } = {}) {
  const { body, vehicle, racer } = rival
  const history = []
  const posGap = new THREE.Vector3()
  const velGap = new THREE.Vector3()
  const spinGap = new THREE.Vector3()
  const turnGap = new THREE.Quaternion()
  const pos = new THREE.Vector3()
  const vel = new THREE.Vector3()
  const spin = new THREE.Vector3()
  const quat = new THREE.Quaternion()
  const part = new THREE.Quaternion()
  const still = new THREE.Quaternion()
  let newest = null
  let heardAt = -Infinity
  let airTime = 0
  // How far off the copy was at the last packet (m), for the tests.
  let error = 0

  function read() {
    pos.copy(body.translation())
    vel.copy(body.linvel())
    spin.copy(body.angvel())
    const q = body.rotation()
    quat.set(q.x, q.y, q.z, q.w)
  }

  function clearGaps() {
    posGap.set(0, 0, 0)
    velGap.set(0, 0, 0)
    spinGap.set(0, 0, 0)
    turnGap.identity()
  }

  // The copy at a moment, between the two steps around it.
  function at(time) {
    const last = history[history.length - 1]
    if (!last || time < history[0].time) return null
    if (time >= last.time) {
      return { pos: last.pos.clone().addScaledVector(last.vel, Math.min(time - last.time, 100) / 1000), quat: last.quat, vel: last.vel, spin: last.spin }
    }
    let i = history.length - 1
    while (i > 0 && history[i].time > time) i--
    const a = history[i]
    const b = history[i + 1]
    const u = (time - a.time) / Math.max(b.time - a.time, 1e-3)
    return {
      pos: a.pos.clone().lerp(b.pos, u),
      quat: a.quat.clone().slerp(b.quat, u),
      vel: a.vel.clone().lerp(b.vel, u),
      spin: a.spin.clone().lerp(b.spin, u),
    }
  }

  function jumpTo(snap, time) {
    const ahead = Math.min(Math.max(time - snap.time, 0), 250) / 1000
    vehicle.reset()
    body.setGravityScale(1, true)
    body.setTranslation(set(pos.copy(snap.pos).addScaledVector(snap.vel, ahead)), true)
    body.setRotation({ x: snap.quat.x, y: snap.quat.y, z: snap.quat.z, w: snap.quat.w }, true)
    body.setLinvel(set(snap.vel), true)
    body.setAngvel(set(snap.spin), true)
    // Drawn between two steps, so the one before has to jump too.
    rival.prevPos.copy(pos)
    rival.prevQuat.copy(snap.quat)
    history.length = 0
    clearGaps()
    airTime = 0
  }

  return {
    get error() {
      return error
    },
    get finishTime() {
      return newest && newest.finishTime >= 0 ? newest.finishTime : null
    },
    // Undefined until the first packet of a race.
    get health() {
      return newest?.health
    },
    // The number of the newest packet. Whoever takes over an AI truck counts on from it.
    get seq() {
      return newest?.seq ?? 0
    },
    silentFor: (now) => now - heardAt,
    reset(pose) {
      placeBody(body, vehicle, pose)
      observe(body, vehicle, racer.me)
      newest = null
      heardAt = performance.now()
      history.length = 0
      airTime = 0
      clearGaps()
      Object.assign(racer.input, { steer: 0, throttle: 0, brake: 0, pitch: 0, handbrake: true, nitro: 0, steady: ai, drift: false })
    },
    // now: this computer's clock. time: the same moment on the shared one, which the packets are stamped with.
    receive(view, now, time) {
      const snap = readState(view)
      if (!snap || (newest && snap.seq <= newest.seq)) return
      // Paid over there; here it is only seen (nitroWave.js).
      if (newest && snap.paid !== newest.paid) noteEarned(racer, snap.prize)
      newest = snap
      heardAt = now
      Object.assign(racer.input, snap.input)
      if (ai) racer.input.nitro *= racer.level.nitro
      racer.progress.value = snap.progress
      const then = at(snap.time)
      if (!then) {
        // Nothing to compare with: too old to use, unless this copy has only just started.
        if (!history.length) jumpTo(snap, time)
        return
      }
      posGap.copy(snap.pos).sub(then.pos)
      error = posGap.length()
      if (error > JUMP) {
        jumpTo(snap, time)
        return
      }
      velGap.copy(snap.vel).sub(then.vel)
      spinGap.copy(snap.spin).sub(then.spin)
      turnGap.copy(snap.quat).multiply(part.copy(then.quat).invert())
      // The short way round.
      if (turnGap.w < 0) turnGap.set(-turnGap.x, -turnGap.y, -turnGap.z, -turnGap.w)
    },
    // Before world.step().
    drive(dt, held) {
      const now = performance.now()
      // Nobody sends before GO.
      if (held) heardAt = now
      const quiet = now - heardAt
      const { input } = racer
      if (quiet > COAST_AFTER) {
        input.throttle = 0
        input.nitro = 0
        input.steer = 0
        input.brake = 0
        input.handbrake = quiet > HOLD_AFTER
      }
      if (held) {
        clearGaps()
        vehicle.step(dt, { ...input, steer: 0, throttle: 0, brake: 0, pitch: 0, handbrake: true, nitro: 0 })
        return
      }
      read()
      const kp = 1 - Math.exp(-POSITION_RATE * dt)
      const kv = 1 - Math.exp(-VELOCITY_RATE * dt)
      const kt = 1 - Math.exp(-TURN_RATE * dt)
      // What is blended in now also goes into the past, so the next packet is not corrected for it twice.
      part.copy(still).slerp(turnGap, kt)
      for (const past of history) {
        past.pos.addScaledVector(posGap, kp)
        past.vel.addScaledVector(velGap, kv)
        past.spin.addScaledVector(spinGap, kv)
        past.quat.premultiply(part)
      }
      body.setTranslation(set(pos.addScaledVector(posGap, kp)), true)
      body.setLinvel(set(vel.addScaledVector(velGap, kv)), true)
      body.setAngvel(set(spin.addScaledVector(spinGap, kv)), true)
      quat.premultiply(part).normalize()
      body.setRotation({ x: quat.x, y: quat.y, z: quat.z, w: quat.w }, true)
      posGap.multiplyScalar(1 - kp)
      velGap.multiplyScalar(1 - kv)
      spinGap.multiplyScalar(1 - kv)
      turnGap.slerp(still, kt)

      vehicle.step(dt, input)
      // As the player's own truck (simulate.js).
      airTime = vehicle.grounded === 0 ? airTime + dt : 0
      if (airTime > AIR.delay) {
        if (ai) levelInAir(body, observe(body, vehicle, racer.me), dt)
        else airControl(body, input.pitch, input.steer, dt)
        body.setGravityScale(AIR.gravity, true)
      } else body.setGravityScale(1, true)
      applyDrag(body, dt)
    },
    // After world.step(). time is the shared clock at this step.
    settle(time, held) {
      if (held) {
        body.setLinvel({ x: 0, y: 0, z: 0 }, true)
        body.setAngvel({ x: 0, y: 0, z: 0 }, true)
      }
      observe(body, vehicle, racer.me)
      read()
      history.push({ time, pos: pos.clone(), quat: quat.clone(), vel: vel.clone(), spin: spin.clone() })
      if (history.length > HISTORY) history.shift()
    },
  }
}

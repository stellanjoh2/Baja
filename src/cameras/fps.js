// The driver's view: the eyes in the cab, a head on springs, and in auto-race a gaze that follows the truck ahead.
import * as THREE from 'three/webgpu'
import { HEAD_MAX_RATE, HEAD_OMEGA, pickTruckAhead } from '../gaze.js'
import { game } from '../game/state.js'
import { settings } from '../settings.js'
import { clamp } from '../track/math.js'
import { damp, motionShare, smooth01 } from './spring.js'

// The driver's view in degrees, and how much wider it goes at full nitro.
const FPS_FOV = 60
const FPS_NITRO_FOV = 50

// FPS head bob: how hard a change in truck velocity (m/s) kicks the head spring, and road rumble in meters.
const FPS_BOB_KICK = 0.33
const FPS_RUMBLE = 0.016875
// Rumble speed: 1 is the original rate; lower is a slower, softer shake at the same size.
const FPS_RUMBLE_RATE = 0.5625
// Auto-race fps cut: the driver's eyes follow the truck ahead, picked by gaze.js like the driver
// models' heads. One closer than FPS_TRACK_MIN in a straight line is passed over (it sits at your
// shoulder). Each cut starts looking ahead and eases on; the further the target swings off the
// nose, the faster the head chases it.
const FPS_TRACK_MIN = 8
const FPS_TRACK_RATE = 2.5
const FPS_TRACK_AIM = 7
// The head itself: yaw/pitch in the truck's frame on a spring, with a top turn rate,
// so a big look takes about half a second and eases in and out instead of snapping.
const FPS_HEAD_OMEGA = HEAD_OMEGA
const FPS_HEAD_ZETA = 1
const FPS_HEAD_MAX_RATE = HEAD_MAX_RATE
// Rammed by another truck. The speed they met at, in m/s, runs from a nudge (RAM_LIGHT) to a
// full slam (RAM_HARD). Every hit rattles the view; the deep lurch toward the other truck grows
// with the square, so light taps hardly have one.
const RAM_LIGHT = 1
const RAM_HARD = 6.5
// Biggest lurch at a full slam: meters, then radians.
const RAM_SHIFT = 0.11
const RAM_ROLL = 0.17
const RAM_PITCH = 0.12
const RAM_YAW = 0.09
// The lurch swings back and forth a couple of times before it settles.
const RAM_OMEGA = 10
const RAM_ZETA = 0.28
// Starting speed that makes the spring above peak at 1.
const RAM_KICK = RAM_OMEGA * 1.46
// Rattle: radians at a full slam, and how fast it dies out (1/s).
const RAM_RATTLE = 0.028
const RAM_RATTLE_FADE = 5

export function createFpsCam({ car, racers, camera }) {
  const { model, velocity, forward, driverActor, driverEyes } = car
  const look = new THREE.Vector3()
  const up = new THREE.Vector3()
  const tmpA = new THREE.Vector3()
  const tmpB = new THREE.Vector3()
  const gaze = new THREE.Vector3()
  // FPS head: springs in the truck's frame (m along up / right / forward) kicked by the
  // truck's velocity changes, so the driver's head lags bumps, landings, braking and turns.
  const fpsHead = {
    ready: false, t: 0, vx: 0, vy: 0, vz: 0,
    y: 0, yV: 0, x: 0, xV: 0, z: 0, zV: 0, rumble: 0, rumbleX: 0, lastT: 0, ph1: 0, ph2: 0, ph3: 0, phX: 0, phX2: 0,
  }
  // Degrees the nitro adds right now, on the chase camera's spring.
  const widen = { v: 0, vel: 0 }
  // Lurch along the truck's right and forward, -1..1, and the rattle on top of it.
  const ramHead = { side: 0, sideV: 0, ahead: 0, aheadV: 0, rattle: 0, t: 0 }
  const fpsRight = new THREE.Vector3()
  const fpsUp = new THREE.Vector3()
  // Smoothed point the auto-race fps gaze tracks, and how much of the gaze it has (0..1).
  const fpsTrack = {
    ready: false, w: 0, target: null, at: new THREE.Vector3(), dir: new THREE.Vector3(),
    head: false, yaw: 0, yawV: 0, pitch: 0, pitchV: 0,
  }
  const fpsPick = {}
  // Auto-race fps: turn `look` (the plain forward gaze from the camera) toward the nearest
  // rival ahead, weighted by how far off the nose it is, so the cut follows the battle.
  function trackTruckAhead(dt) {
    const { target: best, off: bestOff, weight: bestWeight } = pickTruckAhead(racers, racers[0], camera.position, forward, FPS_TRACK_MIN, fpsPick)
    const h = Math.min(dt, 0.1)
    if (best) {
      // Aim a little above the hull, at the cab. The aim point keeps up with the truck in a turn;
      // only a change of target slides across.
      tmpB.copy(best.model.position).addScaledVector(up, 1.1)
      const switched = fpsTrack.target !== best
      fpsTrack.target = best
      if (!fpsTrack.ready || fpsTrack.w < 0.02) fpsTrack.at.copy(tmpB)
      else fpsTrack.at.lerp(tmpB, 1 - Math.exp(-(switched ? FPS_TRACK_RATE : FPS_TRACK_AIM) * h))
      fpsTrack.ready = true
    }
    const plain = tmpA.copy(look).sub(camera.position).normalize()
    if (fpsTrack.ready) {
      const rate = FPS_TRACK_RATE * (1 + bestOff * 2.5)
      fpsTrack.w += ((best ? bestWeight : 0) - fpsTrack.w) * (1 - Math.exp(-rate * h))
      if (fpsTrack.w >= 0.001) {
        const at = fpsTrack.dir.copy(fpsTrack.at).sub(camera.position).normalize()
        plain.lerp(at, fpsTrack.w * fpsTrack.w * (3 - 2 * fpsTrack.w)).normalize()
      }
    }
    // `plain` is now where the eyes want to be. The head gets there on a spring, in the
    // truck's frame, so the turn has weight and a top speed.
    const wantYaw = Math.atan2(plain.dot(fpsRight), plain.dot(forward))
    const wantPitch = Math.asin(clamp(plain.dot(up), -1, 1))
    if (!fpsTrack.head) {
      fpsTrack.head = true
      fpsTrack.yaw = wantYaw
      fpsTrack.pitch = wantPitch
      fpsTrack.yawV = fpsTrack.pitchV = 0
    } else if (h > 0) {
      ;[fpsTrack.yaw, fpsTrack.yawV] = damp(fpsTrack.yaw, fpsTrack.yawV, wantYaw, FPS_HEAD_OMEGA, FPS_HEAD_ZETA, h)
      ;[fpsTrack.pitch, fpsTrack.pitchV] = damp(fpsTrack.pitch, fpsTrack.pitchV, wantPitch, FPS_HEAD_OMEGA, FPS_HEAD_ZETA, h)
      fpsTrack.yawV = clamp(fpsTrack.yawV, -FPS_HEAD_MAX_RATE, FPS_HEAD_MAX_RATE)
      fpsTrack.pitchV = clamp(fpsTrack.pitchV, -FPS_HEAD_MAX_RATE * 0.6, FPS_HEAD_MAX_RATE * 0.6)
    }
    const cp = Math.cos(fpsTrack.pitch)
    plain
      .copy(forward).multiplyScalar(Math.cos(fpsTrack.yaw) * cp)
      .addScaledVector(fpsRight, Math.sin(fpsTrack.yaw) * cp)
      .addScaledVector(up, Math.sin(fpsTrack.pitch))
    look.copy(camera.position).addScaledVector(plain, 20)
  }

  // Another truck hit this one at `speed` m/s; (dx, dz) points at it. The truck is shoved away
  // from the hit, so the head is thrown toward it.
  function ram(speed, dx, dz) {
    const hit = clamp((speed - RAM_LIGHT) / (RAM_HARD - RAM_LIGHT), 0, 1)
    const deep = (0.08 + 0.92 * hit * hit) * RAM_KICK
    ramHead.sideV = clamp(ramHead.sideV + (dx * fpsRight.x + dz * fpsRight.z) * deep, -RAM_KICK, RAM_KICK)
    ramHead.aheadV = clamp(ramHead.aheadV + (dx * forward.x + dz * forward.z) * deep, -RAM_KICK, RAM_KICK)
    ramHead.rattle = Math.max(ramHead.rattle, 0.22 + 0.78 * hit)
  }

  // Head shake runs every frame off the truck's motion. The fps cam rides it in full;
  // the heli and drone replay cams borrow its angles, scaled down.
  function shake(dt) {
    // Runs in every view, so switching to this one mid-boost starts at the right width.
    ;[widen.v, widen.vel] = damp(widen.v, widen.vel, FPS_NITRO_FOV * car.nitroVisual, 3.2, 0.8, dt)
    fpsUp.set(0, 1, 0).applyQuaternion(model.quaternion)
    fpsRight.crossVectors(forward, fpsUp).normalize()
    if (!fpsHead.ready) {
      fpsHead.vx = velocity.x
      fpsHead.vy = velocity.y
      fpsHead.vz = velocity.z
      fpsHead.y = fpsHead.yV = fpsHead.x = fpsHead.xV = fpsHead.z = fpsHead.zV = 0
      fpsHead.ready = true
    }
    if (!game.paused && dt > 0) {
      // This frame's change in truck velocity, in the truck's frame. The head is
      // pushed the other way (down on a landing, forward under braking, outward in a turn).
      tmpA.set(velocity.x - fpsHead.vx, velocity.y - fpsHead.vy, velocity.z - fpsHead.vz)
      fpsHead.vx = velocity.x
      fpsHead.vy = velocity.y
      fpsHead.vz = velocity.z
      fpsHead.yV -= clamp(tmpA.dot(fpsUp), -8, 8) * FPS_BOB_KICK
      fpsHead.xV -= clamp(tmpA.dot(fpsRight), -8, 8) * FPS_BOB_KICK * 0.6
      fpsHead.zV -= clamp(tmpA.dot(forward), -8, 8) * FPS_BOB_KICK * 0.5
      const h = Math.min(dt, 1 / 30)
      ;[fpsHead.y, fpsHead.yV] = damp(fpsHead.y, fpsHead.yV, 0, 6.75, 0.45, h)
      ;[fpsHead.x, fpsHead.xV] = damp(fpsHead.x, fpsHead.xV, 0, 5.25, 0.6, h)
      ;[fpsHead.z, fpsHead.zV] = damp(fpsHead.z, fpsHead.zV, 0, 5.25, 0.6, h)
      fpsHead.y = clamp(fpsHead.y, -0.21, 0.15)
      fpsHead.x = clamp(fpsHead.x, -0.12, 0.12)
      fpsHead.z = clamp(fpsHead.z, -0.12, 0.12)
      fpsHead.t += dt
      ;[ramHead.side, ramHead.sideV] = damp(ramHead.side, ramHead.sideV, 0, RAM_OMEGA, RAM_ZETA, h)
      ;[ramHead.ahead, ramHead.aheadV] = damp(ramHead.ahead, ramHead.aheadV, 0, RAM_OMEGA, RAM_ZETA, h)
      ramHead.rattle *= Math.exp(-RAM_RATTLE_FADE * dt)
      ramHead.t += dt
    }
    {
      // Road rumble: small, faster with speed, gone in the air.
      const pace = car.grounded > 0 ? clamp(car.kmh / 121, 0, 1) : 0
      // Phases advance by frequency × time step, so a change of speed bends the wave instead of
      // jumping it. Uneven frequencies keep it from repeating; the fast one is only a trace.
      const step = Math.max(0, fpsHead.t - fpsHead.lastT) * FPS_RUMBLE_RATE
      fpsHead.lastT = fpsHead.t
      fpsHead.ph1 += step * (10.5 + pace * 12)
      fpsHead.ph2 += step * 6.3
      fpsHead.ph3 += step * 23.8
      fpsHead.phX += step * 7
      fpsHead.phX2 += step * 4.1
      fpsHead.rumble = (Math.sin(fpsHead.ph1) * 0.5 + Math.sin(fpsHead.ph2 + 1.9) * 0.35 + Math.sin(fpsHead.ph3 + 1.3) * 0.15) * FPS_RUMBLE * pace
      fpsHead.rumbleX = (Math.sin(fpsHead.phX + 0.7) * 0.65 + Math.sin(fpsHead.phX2 + 2.4) * 0.35) * FPS_RUMBLE * 0.5 * pace
    }
  }

  function resetGaze() {
    fpsTrack.ready = false
    fpsTrack.w = 0
    fpsTrack.target = null
    fpsTrack.head = false
  }

  function update(dt, replayMode) {
    if (driverEyes) {
      driverEyes.updateWorldMatrix(true, false)
      driverEyes.localToWorld(camera.position.set(0, 0.06, 0.14))
    } else {
      camera.position.copy(model.position).addScaledVector(forward, 0.3)
      camera.position.y += 1.7
    }
    up.set(0, 1, 0).applyQuaternion(model.quaternion)
    const motion = motionShare()
    if (driverActor) {
      driverActor.parent.getWorldPosition(tmpB)
      camera.position.addScaledVector(up, tmpA.copy(camera.position).sub(tmpB).dot(up) * 0.05)
    }
    // Camera shake in the settings scales the whole head: bob, rumble and the knocks from hits.
    const k = settings.shake / 100 * motion
    const rumble = fpsHead.rumble * k
    const rumbleX = fpsHead.rumbleX * k
    const hy = fpsHead.y * k
    const hx = fpsHead.x * k
    const hz = fpsHead.z * k
    const side = ramHead.side * k
    const ahead = ramHead.ahead * k
    camera.position
      .addScaledVector(up, hy + rumble)
      .addScaledVector(fpsRight, hx + rumbleX + side * RAM_SHIFT)
      .addScaledVector(forward, hz + ahead * RAM_SHIFT)
    // Reduced camera motion: the head gives back part of the truck's roll and pitch, toward the horizon. It lets
    // go as the truck tips past its side, where level has no clear direction. Not on the auto-race cut.
    camera.up.copy(up)
    gaze.copy(forward)
    const level = replayMode === 'fps' ? 0 : (1 - motion) * smooth01(up.y * 2)
    if (level > 0) {
      camera.up.multiplyScalar(1 - level)
      camera.up.y += level
      camera.up.normalize()
      gaze.y *= 1 - level
      gaze.normalize()
    }
    look.copy(camera.position).addScaledVector(gaze, 12).addScaledVector(camera.up, -1.4)
    if (replayMode === 'fps') trackTruckAhead(dt)
    camera.lookAt(look)
    // The head nods with the fore-aft lag and tilts into the sideways one.
    camera.rotateX(hy * 0.5 - hz * 0.9 + rumble * 1.5)
    camera.rotateZ(-hx * 1.6 + rumbleX * 1.2)
    const rattle = ramHead.rattle * RAM_RATTLE * k
    const t = ramHead.t
    camera.rotateY(-side * RAM_YAW + Math.sin(t * 47 + 0.6) * rattle * 0.5)
    camera.rotateX(-ahead * RAM_PITCH + (Math.sin(t * 58) * 0.6 + Math.sin(t * 37 + 1.1) * 0.4) * rattle)
    camera.rotateZ(-side * RAM_ROLL + Math.sin(t * 43 + 2) * rattle * 0.8)
    // The auto-race cut from the cab is a broadcast shot and keeps its lens.
    camera.fov = FPS_FOV + (replayMode === 'fps' ? 0 : widen.v * motion)
    camera.updateProjectionMatrix()
  }

  return { shake, ram, resetGaze, update }
}

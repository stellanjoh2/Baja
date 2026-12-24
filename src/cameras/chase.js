// The chase camera, high and close: a rig of springs behind the truck, the thump of landings and
// hits, and looking around with the mouse.
import * as THREE from 'three/webgpu'
import { groundFace, terrainHeight } from '../track.js'
import { game, PLAY_CAMS } from '../game/state.js'
import { settings } from '../settings.js'
import { clamp } from '../track/math.js'
import { damp, dampFollow, motionShare, smooth01 } from './spring.js'

// Meters the lens keeps above the ground. Downhill the road behind the truck is higher than the
// truck, and the close camera's low boom would run into it. It eases up to CLEAR and never goes
// under CLEAR_MIN, however sudden the bump.
const CLEAR = 0.8
const CLEAR_MIN = 0.45
// How far from the lens to the truck the ground is checked too, and the room the sight line keeps
// over it. The lens is about to pass there, so this also lifts it ahead of a crest.
const SIGHT = [0.25, 0.5]
const SIGHT_CLEAR = 0.35
// Spring rates: quick up, slow down, so it does not bob over every bump.
const CLEAR_UP = 18
const CLEAR_DOWN = 4

// Nitro is a dolly zoom: the view goes this many degrees wider (high and close camera) while the lens moves in
// by this share of its distance. The truck grows while the world stretches away behind it.
const NITRO_FOV = [37, 39]
const NITRO_CLOSER = 0.74
// Meters it never moves in past (high and close), so nitro from a standstill doesn't put the lens in the truck.
const NITRO_NEAREST = [4, 3.2]
// Share of the look ahead given up meanwhile, or the truck would sink out of the bottom of the picture.
const NITRO_AHEAD = 0.35
// The lens leans this far to the right meanwhile (radians), and eases back upright on release.
const NITRO_LEAN = 8 * Math.PI / 180

// The drawn ground is flat between its corners, so it can stand a little over the smooth height.
function groundAt(x, z) {
  return Math.max(terrainHeight(x, z), groundFace(x, z)?.y ?? -Infinity)
}

export function createChase({ race, car, camera, canvas, freeCam }) {
  // The truck it follows: the player's, or one with the same parts (game/spectate.js).
  let target = car
  // Chase-cam landing thump. y/pitch/roll are angles; velocity is the spring kick.
  const landCam = { y: 0, yV: 0, pitch: 0, pitchV: 0, roll: 0, rollV: 0 }
  const camIdeal = new THREE.Vector3()
  const look = new THREE.Vector3()
  const up = new THREE.Vector3()
  const rig = {
    pace: 0,
    kmh: 0,
    accel: 0,
    dist: 8.8,
    distV: 0,
    pitch: 62 * Math.PI / 180,
    pitchV: 0,
    side: 0.7,
    sideV: 0,
    yaw: 0,
    yawV: 0,
    roll: 0,
    rollV: 0,
    sway: 0,
    swayV: 0,
    tilt: 0,
    tiltV: 0,
    lean: 0,
    leanV: 0,
    ahead: 3.2,
    aheadV: 0,
    fov: 50,
    fovV: 0,
    fwd: 0,
    g: 0,
    surge: 0,
    surgeV: 0,
    orbitYaw: 0,
    orbitPitch: 0,
    orbitYawV: 0,
    orbitPitchV: 0,
    ax: 0,
    ay: 5,
    az: -12,
    // Meters the ground check has raised the lens.
    clear: 0,
    clearV: 0,
    avx: 0,
    avy: 0,
    avz: 0,
  }
  const tmpA = new THREE.Vector3()
  const tmpB = new THREE.Vector3()
  let lookIdle = 1
  let draggingLook = false

  // Chase-cam thump shared by landings and hits. intensity is 0..1.25.
  // gain scales a landing's kick and its cap; hits stay at 1. A later hit
  // does not pull a landing that already exceeded the hit cap back down.
  function kickCam(intensity, rollSign, gain = 1) {
    // The player's own landings and hits.
    if (target !== car) return
    // Camera shake in the settings: 0 keeps the chase cam still on landings and hits.
    intensity *= settings.shake / 100
    if (!(intensity > 0)) return
    const yCap = 3.28125 * gain
    const pitchCap = 1.328125 * gain
    const rollCap = 0.9375 * gain
    const yNext = landCam.yV - intensity * 2.109375 * gain
    landCam.yV = Math.max(-Math.max(yCap, -landCam.yV), yNext)
    const pitchNext = landCam.pitchV + intensity * 0.8125 * gain
    landCam.pitchV = Math.min(Math.max(pitchCap, landCam.pitchV), pitchNext)
    const rollLimit = Math.max(rollCap, Math.abs(landCam.rollV))
    landCam.rollV = clamp(landCam.rollV + rollSign * intensity * 0.5625 * gain, -rollLimit, rollLimit)
  }

  // Back to rest, for a truck that was just put somewhere else.
  function settle() {
    rig.pace = 0
    rig.kmh = 0
    rig.accel = 0
    rig.fwd = 0
    rig.g = 0
    landCam.y = landCam.yV = landCam.pitch = landCam.pitchV = landCam.roll = landCam.rollV = 0
  }

  // Added once photo mode has its own pointer listeners.
  function listen() {
    // The pointer dragging the view, and where it was: a finger has no pointer lock, and some phones leave
    // movementX at 0 for touch, so the drag is measured from its own positions. Other fingers (on the touch
    // controls) don't turn the view.
    let lookId = null
    let lastX = 0
    let lastY = 0
    canvas.addEventListener('pointerdown', (event) => {
      if (game.placeMode || game.photo.on) return
      if (event.button !== 0 || lookId !== null) return
      draggingLook = true
      lookId = event.pointerId
      lastX = event.clientX
      lastY = event.clientY
      canvas.setPointerCapture(event.pointerId)
      if (event.pointerType === 'mouse' && document.pointerLockElement !== canvas) canvas.requestPointerLock()
    })
    const endLook = (event) => {
      if (event.pointerId !== lookId) return
      draggingLook = false
      lookId = null
    }
    window.addEventListener('pointerup', endLook)
    window.addEventListener('pointercancel', endLook)
    window.addEventListener('pointermove', (event) => {
      if (game.placeMode || game.photo.on) return
      const locked = document.pointerLockElement === canvas
      if (!locked && !(draggingLook && event.pointerId === lookId)) return
      const dx = locked ? event.movementX : event.clientX - lastX
      const dy = locked ? event.movementY : event.clientY - lastY
      lastX = event.clientX
      lastY = event.clientY
      if (freeCam.on) {
        freeCam.turn(event)
        return
      }
      lookIdle = 0
      rig.orbitYaw = clamp(rig.orbitYaw - dx * 0.0022, -2.4, 2.4)
      rig.orbitPitch = clamp(rig.orbitPitch - dy * 0.0014, -0.32, 0.4)
    })
  }

  // Raises the lens off the ground behind the truck.
  function clearGround(dt, snap) {
    const { model } = target
    const at = camera.position
    const ground = groundAt(at.x, at.z)
    let need = Math.max(0, ground + CLEAR - at.y)
    const truckY = model.position.y + 1.1
    for (const f of SIGHT) {
      const g = groundAt(at.x + (model.position.x - at.x) * f, at.z + (model.position.z - at.z) * f)
      need = Math.max(need, (g + SIGHT_CLEAR - truckY * f) / (1 - f) - at.y)
    }
    if (snap) {
      rig.clear = need
      rig.clearV = 0
    } else {
      ;[rig.clear, rig.clearV] = damp(rig.clear, rig.clearV, need, need > rig.clear ? CLEAR_UP : CLEAR_DOWN, 1, dt)
    }
    const least = Math.max(0, ground + CLEAR_MIN - at.y)
    if (rig.clear < least) {
      rig.clear = least
      rig.clearV = Math.max(0, rig.clearV)
    }
    at.y += rig.clear
  }

  function update(dt, { counting, cineShot }, targetYaw) {
    // Paused, the truck stands still but keeps its speed. The springs would lead by that speed, drift off ahead and
    // snap back over and over, so they hold until the race goes on.
    if (game.paused) dt = 0
    const { model, body, velocity, forward } = target
    if (game.cameraSnap) {
      rig.pace = target.kmh
      rig.kmh = target.kmh
      rig.accel = 0
      rig.fwd = forward.dot(velocity)
      rig.g = 0
    }
    // Reduced camera motion scales what moves the lens about: sway, bank, dolly, zoom and thumps. The distance
    // and look-ahead that come with speed stay, as they show the road.
    const motion = motionShare()
    const nitro = target.nitroVisual * motion
    rig.pace += (target.kmh - rig.pace) * (1 - Math.exp(-4.2 * dt))
    rig.kmh = target.kmh
    const speed01 = clamp(rig.pace / 119, 0, 1)
    if (!game.autoRace || target !== car) game.cameraHigh = PLAY_CAMS[game.playCam] !== 'close'
    const high = game.cameraHigh
    const gas = game.paused ? 0 : target.input.throttle
    const brakePedal = game.paused ? 0 : target.input.brake
    const fwdNow = forward.dot(velocity)
    const gNow = clamp((fwdNow - rig.fwd) / Math.max(dt, 1 / 120), -18, 18)
    rig.fwd = fwdNow
    // No dolly until the truck is actually moving, so a held pedal at a stop stays still.
    const moving = clamp((Math.abs(fwdNow) - 1.4) / 7, 0, 1)
    if (!game.cameraSnap) rig.g += (gNow * moving - rig.g) * (1 - Math.exp(-5.5 * dt))
    const surgePush = clamp((gas - brakePedal) * 0.35 * moving + rig.g / 10, -1, 1) * motion
    const accelPush = Math.max(surgePush, 0)
    const closer = 1 - NITRO_CLOSER * nitro
    const surgeT = (accelPush * (high ? 4.75 : 2.25) + Math.min(surgePush, 0) * (high ? 1.06 : 0.69)) * closer
    const lift = target.hasLanded && target.grounded === 0 ? motion : 0

    const distBase = Math.max(
      high ? 6.5 : 3.05,
      (high ? 8.8 : 4.2) + speed01 * (high ? 5.5 : 5) + accelPush * (high ? 4.25 : 2.25) + Math.min(surgePush, 0) * (high ? 0.63 : 0.5) + lift * (high ? 0.3 : 0.7),
    )
    const distT = Math.max(distBase * closer, Math.min(distBase, NITRO_NEAREST[high ? 0 : 1]))
    // Acceleration flattens the boom a few degrees and looks further down the road.
    const pitchT = ((high ? 62 : 10) + speed01 * (high ? -4 : 5) + accelPush * -3 + lift * 1.4) * Math.PI / 180
    const hang = clamp(-target.lateral / 9, -1, 1) * ((high ? 0.35 : 0.75) + speed01 * (high ? 0.35 : 1.25)) * motion
    const sideT = (high ? 2.4 : 1.7) + speed01 * (high ? 0.15 : 0.1) + hang
    const aheadT = ((high ? 3.2 : 2) + speed01 * (high ? 6.5 : 5) + accelPush * (high ? 4.5 : 2) + lift * 0.3) * (1 - NITRO_AHEAD * nitro)
    const fovKick = clamp(rig.g * 0.6, -10, 10) * motion
    const fovT = (high ? 50 : 54) + speed01 * (high ? 7 : 12) * motion + accelPush * (high ? 7 : 3.5) + lift * 1.5 + nitro * NITRO_FOV[high ? 0 : 1] + fovKick
    const turnRate = body.angvel().y
    up.set(0, 1, 0).applyQuaternion(model.quaternion)
    const chassisLean = clamp(up.x * Math.cos(rig.yaw) - up.z * Math.sin(rig.yaw), -0.85, 0.85)
    const lean = clamp(
      clamp(turnRate / 1.25, -1, 1) * 0.55
      + clamp(target.lateral / 8.5, -1, 1) * 0.35
      + clamp(target.steerAngle / 0.36, -1, 1) * 0.22,
      -1,
      1,
    )
    const rollT = 0.75 * motion * clamp(lean * (high ? 0.28 : 0.36) + chassisLean * (high ? 0.16 : 0.1), high ? -0.36 : -0.42, high ? 0.36 : 0.42)
    // Outside of the turn, and a bank with it. The wheel leads; yaw rate fills in
    // once the truck actually rotates. Each has its own spring so a held steer
    // eases in and straightening eases back out, instead of sticking to the chassis.
    const steerIn = game.paused ? 0 : target.input.steer
    const yawIn = game.paused ? 0 : clamp(-turnRate / 1.2, -1, 1)
    const steerFeel = clamp(steerIn * 0.78 + yawIn * 0.22, -1, 1)
    const drive = moving * (0.45 + 0.55 * speed01)
    const tiltT = -steerFeel * (high ? 0.12705 : 0.1694) * drive * motion
    // Sway hangs off the bank, like a weight on the end of a boom: the tilt leads,
    // and the camera's mass swings out after it on its own softer spring (below),
    // so the shift trails the roll by a beat and settles with a slight overshoot.
    const swayPerTilt = high ? -3.025 / 0.12705 : -1.8755 / 0.1694
    const swayT = tiltT * swayPerTilt
    const anchorGap = Math.hypot(rig.ax - model.position.x, rig.az - model.position.z)

    const snap = game.cameraSnap || anchorGap > 8
    if (snap) {
      rig.dist = distT
      rig.distV = 0
      rig.pitch = pitchT
      rig.pitchV = 0
      rig.side = sideT
      rig.sideV = 0
      rig.yaw = targetYaw
      rig.yawV = 0
      rig.roll = rollT
      rig.rollV = 0
      rig.sway = swayT
      rig.swayV = 0
      rig.tilt = tiltT
      rig.tiltV = 0
      rig.lean = 0
      rig.leanV = 0
      rig.ahead = aheadT
      rig.aheadV = 0
      rig.fov = fovT
      rig.fovV = 0
      rig.surge = surgeT
      rig.surgeV = 0
      rig.orbitYaw = 0
      rig.orbitPitch = 0
      rig.orbitYawV = 0
      rig.orbitPitchV = 0
      lookIdle = 1
      rig.ax = model.position.x
      rig.ay = model.position.y
      rig.az = model.position.z
      rig.avx = velocity.x
      rig.avy = velocity.y
      rig.avz = velocity.z
      landCam.y = landCam.yV = landCam.pitch = landCam.pitchV = landCam.roll = landCam.rollV = 0
      game.cameraSnap = false
    } else {
      const yawErr = Math.atan2(Math.sin(targetYaw - rig.yaw), Math.cos(targetYaw - rig.yaw))
      ;[rig.dist, rig.distV] = damp(rig.dist, rig.distV, distT, 3.6, 0.78, dt)
      ;[rig.pitch, rig.pitchV] = damp(rig.pitch, rig.pitchV, pitchT, 4.4, 0.78, dt)
      ;[rig.side, rig.sideV] = damp(rig.side, rig.sideV, sideT, 3.8, 0.66, dt)
      // Heading eases onto the truck instead of snapping around with it.
      ;[rig.yaw, rig.yawV] = damp(rig.yaw, rig.yawV, rig.yaw + yawErr, high ? 3.4 : 4.05, 0.78, dt)
      rig.yaw = Math.atan2(Math.sin(rig.yaw), Math.cos(rig.yaw))
      ;[rig.roll, rig.rollV] = damp(rig.roll, rig.rollV, rollT, 6.2, 0.52, dt)
      ;[rig.tilt, rig.tiltV] = damp(rig.tilt, rig.tiltV, tiltT, 4.4, 0.84, dt)
      ;[rig.lean, rig.leanV] = damp(rig.lean, rig.leanV, -NITRO_LEAN * nitro, 3.2, 0.9, dt)
      // Chases the tilt as it is right now, not its target, so it always follows the roll.
      ;[rig.sway, rig.swayV] = damp(rig.sway, rig.swayV, rig.tilt * swayPerTilt, high ? 2.5 : 2.8, 0.7, dt)
      ;[rig.ahead, rig.aheadV] = damp(rig.ahead, rig.aheadV, aheadT, 2.7, 0.76, dt)
      ;[rig.fov, rig.fovV] = damp(rig.fov, rig.fovV, fovT, 3.2, 0.8, dt)
      ;[rig.surge, rig.surgeV] = damp(rig.surge, rig.surgeV, surgeT, 4.0, 0.78, dt)
      // A little of the truck's speed is left out of the lead, so the rig sits a beat behind even in a steady run, then catches when the line settles.
      const tail = high ? 0.86 : 0.9
      ;[rig.ax, rig.avx] = dampFollow(rig.ax, rig.avx, model.position.x, velocity.x * tail, high ? 3.6 : 4.9, high ? 0.74 : 0.76, dt)
      ;[rig.ay, rig.avy] = dampFollow(rig.ay, rig.avy, model.position.y, velocity.y, high ? 3.3 : 4.6, high ? 0.54 : 0.62, dt)
      ;[rig.az, rig.avz] = dampFollow(rig.az, rig.avz, model.position.z, velocity.z * tail, high ? 3.6 : 4.9, high ? 0.74 : 0.76, dt)
      ;[landCam.y, landCam.yV] = damp(landCam.y, landCam.yV, 0, 11.2, 0.36, dt)
      ;[landCam.pitch, landCam.pitchV] = damp(landCam.pitch, landCam.pitchV, 0, 11.2, 0.36, dt)
      ;[landCam.roll, landCam.rollV] = damp(landCam.roll, landCam.rollV, 0, 11.2, 0.36, dt)
    }

    lookIdle = Math.min(2, lookIdle + dt)
    if (lookIdle > 0.4) {
      ;[rig.orbitYaw, rig.orbitYawV] = damp(rig.orbitYaw, rig.orbitYawV, 0, 2.2, 0.95, dt)
      ;[rig.orbitPitch, rig.orbitPitchV] = damp(rig.orbitPitch, rig.orbitPitchV, 0, 2.2, 0.95, dt)
    }
    const orbit = clamp(Math.abs(rig.orbitYaw) / 0.9, 0, 1)
    const yaw = rig.yaw + rig.orbitYaw
    const pitch = clamp(rig.pitch + rig.orbitPitch, 0.18, 1.28)
    const back = Math.cos(pitch) * rig.dist
    const rise = Math.sin(pitch) * rig.dist
    const trail = back + rig.surge * (1 - orbit * 0.65)
    const side = (rig.side + rig.sway) * (1 - orbit * 0.85)
    camIdeal.set(
      rig.ax - Math.sin(yaw) * trail - Math.cos(yaw) * side,
      rig.ay + rise,
      rig.az - Math.cos(yaw) * trail + Math.sin(yaw) * side,
    )
    camera.position.copy(camIdeal)
    // Same angle on both cameras: the rig drops, nods down a little, then springs back up.
    const thump = landCam.y * rig.dist * motion
    camera.position.y += thump
    clearGround(dt, snap)

    const lookAhead = rig.ahead * (1 - orbit)
    const viewRoll = rig.roll + landCam.roll * motion + (rig.tilt + rig.lean) * (1 - orbit)
    look.set(
      model.position.x + Math.sin(rig.yaw) * lookAhead,
      model.position.y + (high ? 0.2 : 1.1) + thump - landCam.pitch * rig.dist * motion,
      model.position.z + Math.cos(rig.yaw) * lookAhead,
    )
    camera.up.set(0, 1, 0)
    tmpA.subVectors(look, camera.position)
    if (tmpA.lengthSq() > 1e-6) {
      tmpA.normalize()
      tmpB.set(0, 1, 0).cross(tmpA)
      if (tmpB.lengthSq() > 1e-6) {
        tmpB.normalize()
        up.crossVectors(tmpA, tmpB).multiplyScalar(Math.cos(viewRoll)).addScaledVector(tmpB, Math.sin(viewRoll))
        camera.up.copy(up)
      }
    }
    camera.lookAt(look)
    camera.fov = rig.fov
    camera.updateProjectionMatrix()

    // Last second only: a short dolly-in that has finished by GO, so the race starts on the real chase cam.
    if (counting && cineShot === 1) {
      const pull = smooth01(clamp(race.countdown, 0, 1))
      if (pull > 0.001) {
        tmpA.subVectors(camera.position, look)
        const len = tmpA.length()
        if (len > 0.25) {
          camera.position.copy(look).addScaledVector(tmpA, 1 + (rig.dist * 0.13 * pull) / len)
          camera.lookAt(look)
          camera.fov = rig.fov + pull * 3.4
          camera.updateProjectionMatrix()
        }
      }
    }
  }

  // next: another truck to follow, or null for the player's.
  function follow(next) {
    target = next ?? car
    settle()
  }

  return { landCam, kick: kickCam, settle, listen, follow, update }
}

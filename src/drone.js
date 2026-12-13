import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { nearStartArch, terrainHeight } from './track.js'

const MODEL_URL = '/models/low_poly_drone.glb'
// Longest axis after the file's own node scale. Much smaller than the 20 m helicopter.
const SPAN = 2.4
// Off to the flank and a little behind the chase cam, then in beside the car.
const AWAY_LEAD = -8
const AWAY_SIDE = 16
const AWAY_ALT = 11
const TRACK_LEAD = 6.2
const TRACK_SIDE = 5.2
const TRACK_ALT = 4
const IN_TIME = 2.5
const OUT_TIME = 2.2
const FIRST_WAIT = 6
const WAIT_MIN = 20
const WAIT_VAR = 16
const TRACK_MIN = 7
const TRACK_VAR = 4
const MIN_ALT = 1.8
// Finish arch crown is 9.1 m and the beam crosses the road. Cruise height is
// under it, so the drone has to be above the crown, rotors included.
const ARCH_CLEAR = 11
// ~11.5 rev/s. Fast enough to read as a buzz, and not a multiple of the
// 3-blade repeat, so the blades don't strobe into looking stopped.
const ROTOR_SPIN = 72

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v))
}

function smooth01(t) {
  const u = clamp(t, 0, 1)
  return u * u * (3 - 2 * u)
}

// Steady car speed is the lead, so the drone holds its slot instead of lagging behind.
function dampFollow(pos, vel, target, lead, omega, zeta, dt) {
  const accel = omega * omega * (target - pos) - 2 * zeta * omega * (vel - lead)
  vel += accel * dt
  return [pos + vel * dt, vel]
}

// The beam is thin, and the climb takes a fraction of a second, so the rise
// starts while the arch is still ahead.
function archAhead(x, z, fx, fz) {
  if (nearStartArch(x, z)) return true
  for (let d = 12; d <= 36; d += 12) {
    if (nearStartArch(x + fx * d, z + fz * d)) return true
  }
  return false
}

export async function createDrone(scene) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const visual = gltf.scene
  // The glTF already scales the mesh by 0.01. Fit the loaded bounds, don't scale the raw vertices.
  visual.updateMatrixWorld(true)
  const fitted = new THREE.Box3().setFromObject(visual)
  const fittedSize = fitted.getSize(new THREE.Vector3())
  const longest = Math.max(fittedSize.x, fittedSize.y, fittedSize.z) || 1
  visual.scale.multiplyScalar(SPAN / longest)
  visual.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(visual)
  visual.position.sub(box.getCenter(new THREE.Vector3()))
  visual.traverse((object) => {
    if (!object.isMesh) return
    object.castShadow = true
    object.receiveShadow = true
    // Sketchfab left a pile of unused UV sets with huge coordinates.
    const geo = object.geometry
    if (!geo) return
    for (const name of Object.keys(geo.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') geo.deleteAttribute(name)
    }
  })

  const root = new THREE.Group()
  root.name = 'RaceDrone'
  root.visible = false
  root.add(visual)
  scene.add(root)

  const rotors = []
  visual.traverse((object) => {
    if (object.name.startsWith('Rotor')) rotors.push(object)
  })

  let phase = 'wait'
  let phaseT = 0
  let phaseDur = FIRST_WAIT
  let side = 1
  let exitSide = -1
  let wasLive = false
  let clock = 0
  let bank = 0
  let nose = 0
  let hfx = 0
  let hfz = 1
  let px = 0
  let py = 30
  let pz = 0
  let pvx = 0
  let pvy = 0
  let pvz = 0

  function awaySlot() {
    return { lead: AWAY_LEAD, side: AWAY_SIDE * side, alt: AWAY_ALT }
  }

  function trackSlot(wobble) {
    const n = wobble ? 1 : 0
    return {
      lead: TRACK_LEAD + Math.sin(clock * 0.9) * 1.6 * n,
      side: (TRACK_SIDE + Math.sin(clock * 1.35 + 0.6) * 1.05 * n) * side,
      alt: TRACK_ALT + Math.sin(clock * 1.1) * 0.4 * n,
    }
  }

  function blendSlot(a, b, e, dip) {
    return {
      lead: a.lead + (b.lead - a.lead) * e,
      side: a.side + (b.side - a.side) * e,
      alt: a.alt + (b.alt - a.alt) * e - dip,
    }
  }

  function desired() {
    const e = smooth01(phaseDur > 0 ? phaseT / phaseDur : 1)
    if (phase === 'wait') return awaySlot()
    if (phase === 'in') return blendSlot(awaySlot(), trackSlot(false), e, Math.sin(e * Math.PI) * 2.2)
    if (phase === 'track') return trackSlot(true)
    return blendSlot(
      trackSlot(false),
      { lead: AWAY_LEAD, side: AWAY_SIDE * exitSide, alt: AWAY_ALT },
      e,
      Math.sin(e * Math.PI) * 1.2,
    )
  }

  function advance() {
    phaseT = 0
    if (phase === 'wait') {
      phase = 'in'
      phaseDur = IN_TIME
      return
    }
    if (phase === 'in') {
      phase = 'track'
      phaseDur = TRACK_MIN + Math.random() * TRACK_VAR
      return
    }
    if (phase === 'track') {
      phase = 'out'
      phaseDur = OUT_TIME
      exitSide = -side
      return
    }
    side = exitSide
    phase = 'wait'
    phaseDur = WAIT_MIN + Math.random() * WAIT_VAR
  }

  // Model +Z is the nose. Yaw matches the truck: forward is (sin yaw, cos yaw).
  function face(fx, fz, pitch, bankAmt) {
    const len = Math.hypot(fx, fz) || 1
    hfx = fx / len
    hfz = fz / len
    const yaw = Math.atan2(hfx, hfz)
    root.rotation.set(pitch, yaw, bankAmt, 'YXZ')
  }

  function snapSlot(slot, sample) {
    const yaw = sample.yaw || 0
    const fx = Math.sin(yaw)
    const fz = Math.cos(yaw)
    px = sample.carX + fx * slot.lead + fz * slot.side
    pz = sample.carZ + fz * slot.lead - fx * slot.side
    py = Math.max(sample.carY + slot.alt, terrainHeight(px, pz) + MIN_ALT)
    pvx = sample.velX || 0
    pvy = sample.velY || 0
    pvz = sample.velZ || 0
    root.position.set(px, py, pz)
    face(fx, fz, 0.05, 0)
  }

  return {
    root,
    reset() {
      phase = 'wait'
      phaseT = 0
      phaseDur = FIRST_WAIT
      side = Math.random() < 0.5 ? 1 : -1
      exitSide = -side
      wasLive = false
      clock = 0
      bank = 0
      nose = 0
      root.visible = false
    },
    update(dt, sample) {
      const live = !!sample.live && Number.isFinite(sample.carX)
      if (!live) {
        wasLive = false
        root.visible = false
        return
      }
      if (!wasLive) {
        wasLive = true
        phase = 'wait'
        phaseT = 0
        phaseDur = FIRST_WAIT
        snapSlot(awaySlot(), sample)
      }
      root.visible = true

      const step = sample.paused ? 0 : clamp(dt, 0, 0.05)
      clock += step
      const spin = clock * ROTOR_SPIN
      for (const rotor of rotors) {
        rotor.rotation.y = rotor.name.startsWith('RotorCCW') ? -spin : spin
      }
      if (!sample.paused) {
        phaseT += step
        if (phaseT >= phaseDur) advance()
      }

      const yaw = sample.yaw || 0
      const fx = Math.sin(yaw)
      const fz = Math.cos(yaw)
      const slot = desired()
      const tx = sample.carX + fx * slot.lead + fz * slot.side
      const tz = sample.carZ + fz * slot.lead - fx * slot.side
      let ty = sample.carY + slot.alt
      const ground = terrainHeight(tx, tz)
      if (ty < ground + MIN_ALT) ty = ground + MIN_ALT
      const clearing = archAhead(tx, tz, fx, fz) || nearStartArch(px, pz)
      if (clearing) ty = Math.max(ty, ground + ARCH_CLEAR)

      if (step > 0) {
        const omega = phase === 'track' ? 8 : 5.5
        const zeta = 0.92
        const vx = sample.velX || 0
        const vy = sample.velY || 0
        const vz = sample.velZ || 0
        // Quicker on the way up so a fast arrival is already over the beam.
        const yOmega = clearing && py < ty - 0.4 ? omega * 1.6 : omega * 0.85
        ;[px, pvx] = dampFollow(px, pvx, tx, vx, omega, zeta, step)
        ;[py, pvy] = dampFollow(py, pvy, ty, vy, yOmega, 1, step)
        ;[pz, pvz] = dampFollow(pz, pvz, tz, vz, omega, zeta, step)
        const floorY = terrainHeight(px, pz) + MIN_ALT
        if (py < floorY) {
          py = floorY
          if (pvy < 0) pvy = 0
        }
        if (nearStartArch(px, pz)) {
          const safe = terrainHeight(px, pz) + ARCH_CLEAR
          if (py < safe) {
            py = safe
            if (pvy < 0) pvy = 0
          }
        }
        const dx = px - sample.carX
        const dz = pz - sample.carZ
        if (dx * dx + dz * dz < 12 && py < sample.carY + 2.4) {
          py = sample.carY + 2.4
          if (pvy < 0) pvy = 0
        }
      }
      root.position.set(px, py, pz)

      const relX = pvx - (sample.velX || 0)
      const relZ = pvz - (sample.velZ || 0)
      const along = Math.hypot(pvx, pvz)
      const aimX = along > 3 ? pvx : fx
      const aimZ = along > 3 ? pvz : fz
      const aimLen = Math.hypot(aimX, aimZ) || 1
      const nfx = aimX / aimLen
      const nfz = aimZ / aimLen
      const sideVel = relX * nfz - relZ * nfx
      const sink = clamp(-(pvy - (sample.velY || 0)), -10, 14)
      const noseT = clamp(0.05 + sink * 0.012, -0.16, 0.32)
      let yawRate = 0
      if (step > 0) {
        const prevYaw = Math.atan2(hfx, hfz)
        // Nose comes around a little slower than the path, so the lean reads first.
        hfx += (nfx - hfx) * (1 - Math.exp(-3.2 * step))
        hfz += (nfz - hfz) * (1 - Math.exp(-3.2 * step))
        const yawNow = Math.atan2(hfx, hfz)
        const yawDelta = Math.atan2(Math.sin(yawNow - prevYaw), Math.cos(yawNow - prevYaw))
        yawRate = clamp(yawDelta / step, -2.2, 2.2)
        nose += (noseT - nose) * (1 - Math.exp(-3.4 * step))
      }
      // Roll into the turn. A little extra from sideways slide, for the swoop in.
      const bankT = clamp(-yawRate * 0.36 - sideVel * 0.03, -0.42, 0.42)
      if (step > 0) bank += (bankT - bank) * (1 - Math.exp(-5.5 * step))
      face(hfx, hfz, nose, bank)
    },
  }
}

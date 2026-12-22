// The whip antenna on the roof. It leans back in the wind, trails behind in turns and lashes about on
// jumps and landings. Looks only, and cheap: two springs a truck, and the four stretches it bends in
// (Whip_1 to Whip_4, each hung on the one below) are bones of the mesh the truck draws anyway.
import * as THREE from 'three/webgpu'

// The slow sway of the whole whip and the quick shiver of its tip: how fast each swings (rad/s), how soon
// it dies down (share of critical damping) and how hard the truck's movement throws it (rad per m).
const SWAY = { rate: 12, damp: 0.2, throw: 3, max: 0.95 }
const SHIVER = { rate: 34, damp: 0.1, throw: 4, max: 0.35 }
// Share of the bend in each stretch, from the foot up. The shiver bends the tip against the middle.
const SWAY_BEND = [0.36, 0.29, 0.21, 0.14]
const SHIVER_BEND = [0.25, -0.35, -0.7, 0.9]
// Lean from the wind, rad per (m/s)².
const WIND = 0.00015
// A knock from below bends it further the way it already leans.
const KNOCK = 1.6
// As in cargo.js: a jolt (m/s in one step) above this is the truck being put back on the road.
const RESET_JOLT = 14
const JOLT_MAX = 5

const quat = new THREE.Quaternion()
const inverse = new THREE.Quaternion()
const spin = new THREE.Vector3()
const speed = new THREE.Vector3()
const jolt = new THREE.Vector3()
const axis = new THREE.Vector3()

const spring = (feel) => ({ feel, x: 0, z: 0, rateX: 0, rateZ: 0 })

function step(s, h, restX, restZ) {
  const { rate, damp, max } = s.feel
  const calm = Math.exp(-2 * damp * rate * h)
  s.rateX = (s.rateX - rate * rate * (s.x - restX) * h) * calm
  s.rateZ = (s.rateZ - rate * rate * (s.z - restZ) * h) * calm
  s.x += s.rateX * h
  s.z += s.rateZ * h
  const lean = Math.hypot(s.x, s.z)
  if (lean > max) {
    s.x *= max / lean
    s.z *= max / lean
    s.rateX *= 0.6
    s.rateZ *= 0.6
  }
}

export function createAntenna(chassis) {
  const parts = [1, 2, 3, 4].map((n) => chassis.getObjectByName(`Whip_${n}`)).filter(Boolean)
  const rest = parts.map((part) => part.quaternion.clone())
  // Halfway up, where the truck's roll and pitch throw it.
  const middle = parts[2] ? chassis.worldToLocal(parts[2].getWorldPosition(new THREE.Vector3())) : new THREE.Vector3()
  // Lean in truck space, in radians towards +x and +z.
  const sway = spring(SWAY)
  const shiver = spring(SHIVER)
  const last = new THREE.Vector3()
  let ready = false

  return {
    parts,
    sway,
    shiver,
    // dt is game time: 0 while paused.
    update(dt, body) {
      if (!(dt > 0) || !parts.length) return
      const v = body.linvel()
      const w = body.angvel()
      const r = body.rotation()
      quat.set(r.x, r.y, r.z, r.w)
      inverse.copy(quat).invert()
      speed.copy(middle).applyQuaternion(quat)
      speed.crossVectors(spin.set(w.x, w.y, w.z), speed)
      speed.x += v.x
      speed.y += v.y
      speed.z += v.z
      jolt.subVectors(speed, last)
      last.copy(speed)
      if (!ready || jolt.length() > RESET_JOLT) {
        ready = true
        for (const s of [sway, shiver]) s.x = s.z = s.rateX = s.rateZ = 0
      } else {
        jolt.applyQuaternion(inverse).clampLength(0, JOLT_MAX)
        for (const s of [sway, shiver]) {
          s.rateX += (s.x * KNOCK * jolt.y) - jolt.x * s.feel.throw
          s.rateZ += (s.z * KNOCK * jolt.y) - jolt.z * s.feel.throw
        }
      }
      speed.applyQuaternion(inverse)
      const wind = -WIND * speed.length()
      const time = Math.min(dt, 0.1)
      const steps = Math.ceil(time * 120)
      for (let i = 0; i < steps; i++) {
        step(sway, time / steps, wind * speed.x, wind * speed.z)
        step(shiver, time / steps, 0, 0)
      }
      parts.forEach((part, i) => {
        const x = sway.x * SWAY_BEND[i] + shiver.x * SHIVER_BEND[i]
        const z = sway.z * SWAY_BEND[i] + shiver.z * SHIVER_BEND[i]
        const angle = Math.hypot(x, z)
        part.quaternion.copy(rest[i])
        if (angle > 1e-5) part.quaternion.premultiply(quat.setFromAxisAngle(axis.set(z / angle, 0, -x / angle), angle))
      })
    },
  }
}

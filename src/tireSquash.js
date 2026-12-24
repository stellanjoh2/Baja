// The rubber of the driving trucks' tires: flat and fat under a landing, leaning under hard braking and in corners,
// wobbling back after. Only drawn, never felt: the physics rolls on the same stiff wheel. The rim stays round, since only
// the tread and the outer sidewall follow the `Tire` bone made here (skinnedPart in truck.js).
// Tested by scripts/tire-squash.test.mjs. Tires that have come off squash on their own, in looseWheels.js.
import * as THREE from 'three/webgpu'

// How flat a tire is, as a share of its radius: for each time its resting load, and the most.
const SAG = 0.022
const MOST = 0.15
// How much longer it may spring out than round, once it is off the ground.
const STRETCH = 0.05
// How far the ground drags the tread along the wheel and across it, as a share of the radius: for a push as big as the
// resting load, and the most.
const LEAN = 0.075
const LEAN_MOST = 0.1
// A turned front tire has hardly any room to the body behind it, so its lean fades out by this steering angle (rad).
const LEAN_STEER = 0.3
// How much wider and longer it gets for being flat.
const WIDER = 0.45
const LONGER = 0.04
// The wobble: turns/s, and how fast it dies.
const JELLY = 7
const JELLY_DAMP = 16
// How fast (1/s) the rubber takes up a push from the ground. It can flip from one step to the next, as when a truck is
// steered into its pit box, and must not make the tires tremble.
const TAKE_UP = 18
const STEP = 1 / 240
// Rubber gives from here to here, as a share of the radius. Inside it the tire sits on the rim.
const GIVES = [0.66, 0.9]

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

// How much a point this far from the axle follows the rubber, 0 to 1.
export const rubberShare = (r, outer) => THREE.MathUtils.smoothstep(r / outer, ...GIVES)

// Moves a point of the tread, in the hub's space: the top stays where it is and the bottom gives most.
export function setSquash(matrix, radius, flat, along, across) {
  const lean = -1 / (2 * radius)
  return matrix.set(
    1 + flat * WIDER, across * radius * lean, 0, (across * radius) / 2,
    0, 1 - flat / 2, 0, (flat * radius) / 2,
    0, along * radius * lean, 1 + flat * LONGER, (along * radius) / 2,
    0, 0, 0, 1,
  )
}

// specs: { hub, wheel, radius, front } per corner. Adds a `bone` to each, for the rubber.
export function createTires(specs) {
  const tires = specs.map((spec) => {
    const { hub, wheel } = spec
    const squash = new THREE.Matrix4()
    const bone = new THREE.Object3D()
    bone.name = 'Tire'
    bone.userData.wheel = wheel.name
    // Always the wheel's own pose first, so it spins, shrinks and hides with it.
    bone.updateMatrix = () => {
      wheel.updateMatrix()
      bone.matrix.multiplyMatrices(squash, wheel.matrix)
      bone.matrixWorldNeedsUpdate = true
    }
    hub.add(bone)
    spec.bone = bone
    // [flat, along, across], how fast each is changing, and where it is heading.
    return { radius: spec.radius, front: spec.front, squash, at: [0, 0, 0], v: [0, 0, 0], to: [0, 0, 0], drop: 0 }
  })
  const stiff = (JELLY * Math.PI * 2) ** 2

  function update(dt, vehicle) {
    if (!(dt > 0)) return
    const steps = Math.min(48, Math.ceil(dt / STEP))
    const h = Math.min(dt / steps, STEP)
    const keep = Math.exp(-JELLY_DAMP * h)
    const soak = 1 - Math.exp(-TAKE_UP * dt)
    tires.forEach((tire, i) => {
      const { at, v, to, radius } = tire
      const { load, along, across, sunk } = vehicle.wheelStrain(i)
      to[0] = Math.min(MOST, Math.max(load * SAG, sunk / radius))
      const free = tire.front ? Math.max(0, 1 - Math.abs(vehicle.steerAngle) / LEAN_STEER) : 1
      to[1] += (free * clamp(along * LEAN, -LEAN_MOST, LEAN_MOST) - to[1]) * soak
      to[2] += (free * clamp(across * LEAN, -LEAN_MOST, LEAN_MOST) - to[2]) * soak
      const low = [load > 0 ? 0 : -STRETCH, -LEAN_MOST, -LEAN_MOST]
      const high = [MOST, LEAN_MOST, LEAN_MOST]
      for (let k = 0; k < 3; k++) {
        for (let n = 0; n < steps; n++) {
          v[k] = (v[k] + (to[k] - at[k]) * stiff * h) * keep
          at[k] += v[k] * h
          if (at[k] < low[k] || at[k] > high[k]) {
            at[k] = clamp(at[k], low[k], high[k])
            v[k] = 0
          }
        }
      }
      setSquash(tire.squash, radius, ...at)
      // The hub comes down as the rubber gives, so the tread stays on the ground. A tire already pushed into the ground
      // comes up out of it first, but never so far that the rubber reaches higher in the arch than a round tire.
      tire.drop = Math.max(0, at[0] * radius - sunk, (at[0] * radius) / 2)
    })
  }

  // drop(i): how far (m) the hub hangs lower for it.
  return { update, drop: (i) => tires[i].drop, tires }
}

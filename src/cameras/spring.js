// Springs and easing for the cameras.
import { settings } from '../settings.js'
import { clamp } from '../track/math.js'

// How much of their movement the driving cameras keep: half with Reduced camera motion on in the settings.
export function motionShare() {
  return settings.reducedMotion ? 0.5 : 1
}

// Underdamped spring. zeta under 1 overshoots once, which is the weight.
export function damp(value, vel, target, omega, zeta, dt) {
  const accel = omega * omega * (target - value) - 2 * zeta * omega * vel
  vel += accel * dt
  return [value + vel * dt, vel]
}

// Same spring, but velocity is measured against a moving target so a steady
// speed has no lag and acceleration is what the camera resists.
export function dampFollow(pos, vel, target, lead, omega, zeta, dt) {
  const accel = omega * omega * (target - pos) - 2 * zeta * omega * (vel - lead)
  vel += accel * dt
  return [pos + vel * dt, vel]
}

export function smooth01(t) {
  const u = clamp(t, 0, 1)
  return u * u * (3 - 2 * u)
}

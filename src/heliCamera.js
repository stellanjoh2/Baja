// The stabilized camera under the helicopter's nose. It turns (GimbalPan) and tilts (GimbalTilt) to keep
// the player's truck in the lens however the ship leans, and the auto-race helicopter shot is filmed from it.
import * as THREE from 'three/webgpu'

// He frames a little ahead of the truck: seconds of its speed, and the least and most meters.
const LEAD_TIME = 0.28
const LEAD_MIN = 2.5
const LEAD_MAX = 14
const LEAD_UP = 1.15
// The target moving further than this in one step is a jump (a reset, a restart). He swings over to it
// at this rate instead of snapping.
const JUMP = 6
const CATCH_UP = 4
// How fast the head can turn, and how far it tilts: nearly straight down, and just above level, where
// the lens would meet the nose.
const TURN_RATE = 7
const TILT_DOWN = 1.52
const TILT_UP = 0.26

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

// `pan` and `tilt` are the two moving nodes, tilt inside pan. At rest the lens looks along -X, like the nose.
export function createHeliCamera(root, pan, tilt, lens) {
  const target = new THREE.Vector3()
  // Where he aims now. It rides with the target, plus what is left of the last jump.
  const aim = new THREE.Vector3()
  const lag = new THREE.Vector3()
  const lensAt = new THREE.Vector3()
  const v = new THREE.Vector3()
  const pivot = tilt.position.clone().add(pan.position)
  const inverse = new THREE.Quaternion()
  let ready = false

  function point(dt) {
    root.updateMatrixWorld()
    // Into the ship's own space, so its lean is taken out again: that is what holds the picture still.
    v.copy(pivot).applyQuaternion(root.quaternion).add(root.position)
    v.subVectors(aim, v).applyQuaternion(inverse.copy(root.quaternion).invert())
    const flat = Math.hypot(v.x, v.z)
    const wantTilt = clamp(Math.atan2(-v.y, flat), -TILT_UP, TILT_DOWN)
    // Straight overhead every heading is right, so he keeps the one he has.
    const wantPan = flat > 0.5 ? Math.atan2(v.z, -v.x) : pan.rotation.y
    const most = dt > 0 ? TURN_RATE * dt : Infinity
    const turn = Math.atan2(Math.sin(wantPan - pan.rotation.y), Math.cos(wantPan - pan.rotation.y))
    pan.rotation.y += clamp(turn, -most, most)
    tilt.rotation.z += clamp(wantTilt - tilt.rotation.z, -most, most)
  }

  return {
    aim,
    // Where the front glass is, in the world.
    get lens() {
      return lens.getWorldPosition(lensAt)
    },
    // Cuts straight to the target the next time he is told where it is.
    cut() {
      ready = false
    },
    // Keep the lens on the truck. `yaw` is its heading, `speed` in m/s.
    track(x, y, z, yaw, speed, dt) {
      const lead = clamp(speed * LEAD_TIME, LEAD_MIN, LEAD_MAX)
      v.set(x + Math.sin(yaw) * lead, y + LEAD_UP, z + Math.cos(yaw) * lead)
      if (!ready) lag.set(0, 0, 0)
      else if (v.distanceTo(target) > JUMP) lag.add(target).sub(v)
      target.copy(v)
      lag.multiplyScalar(Math.exp(-CATCH_UP * dt))
      aim.copy(target).add(lag)
      point(ready ? dt : 0)
      ready = true
    },
    // Point straight at `at`, for a ship that is posed rather than flown.
    look(at) {
      aim.copy(at)
      point(0)
      ready = false
    },
  }
}

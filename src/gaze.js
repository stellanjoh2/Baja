import * as THREE from 'three/webgpu'

// Who a driver is looking at, and the head that does the looking. The auto-race fps camera picks
// its truck with the same rule.

// The target is the next truck up the road by race progress (at most TRACK_RANGE track meters on),
// so it stays the same truck through a hairpin. It counts up to TRACK_CONE radians off the nose,
// fully up to TRACK_FULL.
const TRACK_RANGE = 80
const TRACK_CONE = 1.25
const TRACK_FULL = 0.95
// The fps camera passes over a truck closer than 8 m. A head seen from outside should still
// watch the bumper it is about to hit.
const HEAD_MIN = 5
const HEAD_RATE = 2.5
// Aim above the hull's origin, at the cab.
const AIM_UP = 1.1

// The head turns on a spring, in the truck's frame, with a top turn rate.
export const HEAD_OMEGA = 5.5
export const HEAD_MAX_RATE = 2.6
const HEAD_MAX_PITCH = 0.6
// The neck takes this much of the turn and the head the rest, so the throat doesn't wring.
const NECK_SHARE = 0.35

const { clamp } = THREE.MathUtils
const to = new THREE.Vector3()
const eye = new THREE.Vector3()
const nose = new THREE.Vector3()
const turn = new THREE.Euler(0, 0, 0, 'YXZ')
const turnQ = new THREE.Quaternion()
const neckQ = new THREE.Quaternion()

// racers: [{ model, progress: { value } }]. Returns { target, off, weight }; target is null with nobody to watch.
export function pickTruckAhead(racers, self, origin, forward, min, out = {}) {
  out.target = null
  out.off = 0
  out.weight = 0
  const mine = self.progress.value || 0
  let bestGap = Infinity
  for (const r of racers) {
    if (r === self) continue
    const gap = r.progress.value - mine
    if (!(gap > 0) || gap > TRACK_RANGE || gap >= bestGap) continue
    to.copy(r.model.position).sub(origin)
    const dist = to.length()
    const along = to.dot(forward)
    if (dist < min || along <= 0) continue
    const off = Math.acos(clamp(along / dist, -1, 1))
    if (off > TRACK_CONE) continue
    const cone = 1 - clamp((off - TRACK_FULL) / (TRACK_CONE - TRACK_FULL), 0, 1)
    const near = 1 - clamp((gap - TRACK_RANGE * 0.7) / (TRACK_RANGE * 0.3), 0, 1)
    bestGap = gap
    out.target = r
    out.off = off
    out.weight = cone * near
  }
  return out
}

// Turns the neck and head bones of one posed, seated driver. Call after the pose is set.
export function createHead(driver) {
  const neck = driver.getObjectByName('Neck_05')
  const head = driver.getObjectByName('Head_06')
  driver.updateWorldMatrix(true, true)
  const toDriver = driver.matrixWorld.clone().invert()
  // Rest orientations in the driver's frame. Nothing between the driver and the neck moves.
  const restOf = (bone) => {
    const q = new THREE.Quaternion()
    toDriver.clone().multiply(bone.matrixWorld).decompose(new THREE.Vector3(), q, new THREE.Vector3())
    return q
  }
  const bodyInv = restOf(neck.parent).invert()
  const neckRest = restOf(neck)
  const headRest = restOf(head)
  const eyeRest = new THREE.Vector3().setFromMatrixPosition(toDriver.clone().multiply(head.matrixWorld))

  // The head bone as it sits at rest. The fps camera rides this, so a turning head can't swing it.
  const eyes = new THREE.Object3D()
  eyes.name = 'Eyes'
  toDriver.clone().multiply(head.matrixWorld).decompose(eyes.position, eyes.quaternion, eyes.scale)
  driver.add(eyes)

  const pick = {}
  let target = null
  let w = 0
  let yaw = 0
  let yawV = 0
  let pitch = 0
  let pitchV = 0

  return {
    update(dt, self, racers) {
      if (!(dt > 0)) return
      const h = Math.min(dt, 1 / 30)
      driver.updateWorldMatrix(true, false)
      eye.copy(eyeRest).applyMatrix4(driver.matrixWorld)
      nose.setFromMatrixColumn(driver.matrixWorld, 2).normalize()
      pickTruckAhead(racers, self, eye, nose, HEAD_MIN, pick)
      if (pick.target) target = pick.target
      w += (pick.weight - w) * (1 - Math.exp(-HEAD_RATE * (1 + pick.off * 2.5) * h))

      let wantYaw = 0
      let wantPitch = 0
      if (target) {
        // A truck that just dropped out is still followed while the weight runs down.
        to.copy(target.model.position)
        to.y += AIM_UP
        driver.worldToLocal(to).sub(eyeRest).normalize()
        const ease = w * w * (3 - 2 * w)
        wantYaw = clamp(Math.atan2(to.x, to.z), -TRACK_CONE, TRACK_CONE) * ease
        wantPitch = clamp(Math.asin(clamp(to.y, -1, 1)), -HEAD_MAX_PITCH, HEAD_MAX_PITCH) * ease
      }
      yawV += (HEAD_OMEGA * HEAD_OMEGA * (wantYaw - yaw) - 2 * HEAD_OMEGA * yawV) * h
      pitchV += (HEAD_OMEGA * HEAD_OMEGA * (wantPitch - pitch) - 2 * HEAD_OMEGA * pitchV) * h
      yawV = clamp(yawV, -HEAD_MAX_RATE, HEAD_MAX_RATE)
      pitchV = clamp(pitchV, -HEAD_MAX_RATE * 0.6, HEAD_MAX_RATE * 0.6)
      yaw += yawV * h
      pitch += pitchV * h

      neckQ.setFromEuler(turn.set(-pitch * NECK_SHARE, yaw * NECK_SHARE, 0)).multiply(neckRest)
      neck.quaternion.copy(bodyInv).multiply(neckQ)
      turnQ.setFromEuler(turn.set(-pitch, yaw, 0)).multiply(headRest)
      head.quaternion.copy(neckQ.invert()).multiply(turnQ)
    },
  }
}

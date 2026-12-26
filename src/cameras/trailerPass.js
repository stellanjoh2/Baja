// For the trailer only: with ?trailer in the address, the helicopter comes from behind and flies straight over the
// player's truck in the first driver's-view shot after GO, in auto-race and when driving. Never in normal play.
// Into a hairpin or over a crest he would be out of the windshield at once, so there he waits for the road to open up.
import * as THREE from 'three/webgpu'
import { pointAtS, terrainHeight, TRACK_LENGTH } from '../track.js'

const ON = new URLSearchParams(globalThis.location?.search ?? '').has('trailer')
// Around him, in meters: rotor and tail.
const SIZE = 9
// Once past the truck he is about AHEAD of it and UP over the road there, in meters. He goes if that will be in the
// windshield at these times, in seconds: this far off the nose at most, sideways and up or down, in radians. The truck
// counts as doing at least PACE, in m/s.
const AHEAD = 32
const UP = 8
const TIMES = [2.7, 3.2, 3.7, 4.2]
const OFF_NOSE = 0.6
const OFF_LEVEL = 0.42
const PACE = 10
// At his speed he can't follow a road that turns more than this, in radians, from where the truck is to the end of that.
const TURN = 0.95
const EYE = 1.9

const roadAt = (s) => {
  const p = pointAtS(((s % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH)
  return { x: p.x, z: p.z, fx: p.fx, fz: p.fz, y: terrainHeight(p.x, p.z) }
}

function opensUp(s, speed) {
  const pace = Math.max(PACE, speed)
  const from = roadAt(s)
  for (let at = s; at < s + pace * TIMES.at(-1) + AHEAD; at += 8) {
    const p = roadAt(at)
    if (from.fx * p.fx + from.fz * p.fz < Math.cos(TURN)) return false
  }
  return TIMES.every((t) => {
    const at = s + pace * t
    const p = roadAt(at)
    const him = roadAt(at + AHEAD)
    const x = him.x - p.x
    const z = him.z - p.z
    const flat = Math.hypot(x, z)
    if (x * p.fx + z * p.fz < flat * Math.cos(OFF_NOSE)) return false
    // The truck pitches with the hill, and the driver with it.
    const nose = Math.atan2(roadAt(at + 2).y - roadAt(at - 2).y, 4)
    return Math.abs(Math.atan2(him.y + UP - p.y - EYE, flat) - nose) < OFF_LEVEL
  })
}

export function createTrailerPass({ race, car, camera, heli }, on = ON) {
  const frustum = new THREE.Frustum()
  const view = new THREE.Matrix4()
  const him = new THREE.Sphere(new THREE.Vector3(), SIZE)
  let done = false
  let wasFps = false

  const inPicture = () => {
    camera.updateMatrixWorld()
    frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem)
    him.center.copy(heli.root.position)
    return frustum.intersectsSphere(him)
  }

  // Once a frame, after the driver's view has set the lens. `fps`: this frame is seen from it.
  return function update(fps) {
    if (!on) return
    if (race.phase !== 'racing') done = false
    else if (fps && !done && Number.isFinite(car.view.s)) {
      // On a cut he may jump. In a shot already running, he waits until no one sees him go.
      const speed = Math.hypot(car.velocity.x, car.velocity.z)
      if ((!wasFps || !inPicture()) && opensUp(car.view.s, speed)) {
        const { x, y, z } = car.model.position
        heli.passOver({ carX: x, carY: y, carZ: z, s: car.view.s, speed })
        done = true
      }
    }
    wasFps = fps
  }
}

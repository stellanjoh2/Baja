// Where a label over a truck goes on the screen: a friend's name, and the speech bubble of whoever is talking.
import * as THREE from 'three/webgpu'

// How high over the truck (m), and the distances (m) where the label is full size and smallest.
export const TAG_UP = 3.1
const TAG_NEAR = 14
const TAG_FAR = 90
// Whoever talks out of view gets the bubble at the edge, on this oval (shares of half the window). It keeps out of
// the corners, where the readouts are.
const EDGE_X = 0.86
const EDGE_Y = 0.72
const TALK_LEAST = 0.75
const at = new THREE.Vector3()

const spot = (x, y, size) => ({ x: (x + 1) / 2 * innerWidth, y: (1 - y) / 2 * innerHeight, size })
const sizeAt = (far) => 1 - 0.45 * Math.min(1, Math.max(0, (far - TAG_NEAR) / (TAG_FAR - TAG_NEAR)))

// { x, y, size } in window pixels, or null out of view. The camera's matrices must be up to date.
export function tagSpot(camera, position, up = TAG_UP) {
  const far = camera.position.distanceTo(position)
  at.copy(position)
  at.y += up
  at.project(camera)
  if (at.z > 1 || Math.abs(at.x) > 1.1 || Math.abs(at.y) > 1.1) return null
  return spot(at.x, at.y, sizeAt(far))
}

// The same for someone talking, who always has a place: out of view it is the edge nearest to them.
export function talkSpot(camera, position, up = TAG_UP) {
  const size = Math.max(TALK_LEAST, sizeAt(camera.position.distanceTo(position)))
  at.copy(position)
  at.y += up
  at.applyMatrix4(camera.matrixWorldInverse)
  const behind = at.z > -0.1
  const deep = behind ? 1 : -at.z
  const x = at.x * camera.projectionMatrix.elements[0] / deep
  const y = at.y * camera.projectionMatrix.elements[5] / deep
  const out = Math.hypot(x / EDGE_X, y / EDGE_Y) || 1e-6
  const pull = behind || out > 1 ? 1 / out : 1
  return spot(x * pull, y * pull, size)
}

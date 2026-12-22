// The parts of the truck that hang between two others: arms, shocks, springs, the rear axle and the
// cargo straps. Modelled by scripts/truck_upgrade_blender.py, which writes into each one what its two
// ends are bolted to. Every frame each link is aimed from one end to the other, so nothing comes apart
// however far the wheels travel.
import * as THREE from 'three/webgpu'

const UP = new THREE.Vector3(0, 1, 0)
const from = new THREE.Vector3()
const to = new THREE.Vector3()
const turn = new THREE.Quaternion()

// Everything here is a direct child of the chassis, so its position, turn and scale are in truck space.
function place(end, out) {
  return out.copy(end.point).multiply(end.host.scale).applyQuaternion(end.host.quaternion).add(end.host.position)
}

export function findLinks(chassis) {
  const waiting = []
  for (const object of chassis.children) {
    const { from_on: fromOn, to_on: toOn, len, stretch } = object.userData
    if (!fromOn) continue
    const restQuat = object.quaternion.clone()
    const restDir = UP.clone().applyQuaternion(restQuat)
    const hold = (name, at) => {
      const host = name === 'Chassis' ? null : chassis.children.find((o) => o.name === name)
      if (host === undefined) throw new Error(`${object.name}: no part named ${name}`)
      // The chassis itself is the space all of this is measured in.
      if (!host) return { host: ORIGIN, point: at.clone() }
      return { host, point: at.clone().sub(host.position).applyQuaternion(host.quaternion.clone().invert()) }
    }
    const a = object.position.clone()
    waiting.push({
      object, restQuat, restDir, len, stretch: !!stretch,
      a: hold(fromOn, a),
      b: hold(toOn, a.clone().addScaledVector(restDir, len)),
    })
  }
  // A link bolted to another one has to be aimed after it.
  const links = []
  while (waiting.length) {
    const next = waiting.findIndex(({ a, b }) => !waiting.some(({ object }) => object === a.host || object === b.host))
    if (next < 0) throw new Error('truck links hang on each other in a circle')
    links.push(...waiting.splice(next, 1))
  }
  return links
}

const ORIGIN = { position: new THREE.Vector3(), quaternion: new THREE.Quaternion(), scale: new THREE.Vector3(1, 1, 1) }

export function poseLinks(links) {
  for (const link of links) {
    place(link.a, from)
    place(link.b, to).sub(from)
    const length = to.length()
    if (length < 1e-4) continue
    turn.setFromUnitVectors(link.restDir, to.divideScalar(length))
    link.object.position.copy(from)
    link.object.quaternion.copy(link.restQuat).premultiply(turn)
    if (link.stretch) link.object.scale.y = length / link.len
  }
}

import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { MISSION, MISSION_LOT } from './missionSite.js'
import { framePoint } from './track.js'
import { WORLD_GROUPS } from './vehicle.js'

// Satellite broadcast van, built on the food truck by scripts/tv_van_blender.py.
// Cab toward local +Z, wheels near y = 0, in the food truck's source size.
const MODEL_URL = '/models/tv_van.glb'
// Same as the food truck, so the two read as the same class of vehicle.
const SCALE = 1.25 * 1.15
// Body without the mirrors and roof gear, meters before SCALE: width, height, length.
const BODY = { w: 2.06, h: 2.5, l: 5.61 }
// Where it first stood, in the start line's frame: meters past the line, and meters left of it. nearTvVan keeps
// answering for that place, so the scatter stays as it was.
const SPOT = { fwd: 28, lat: -16 }
const CLEAR = 5.6
// Now it covers the race from the church: in the fourth bay from the west, nose out to the south. The road runs up
// both sides of the lot, so each of its printed sides faces one. Turned a little, as parked by hand.
export const TV_VAN = {
  x: MISSION.x + MISSION_LOT.x0 + ((MISSION_LOT.x1 - MISSION_LOT.x0) / MISSION_LOT.bays) * 3.5,
  // The asphalt of the lot, as mission.js lays it, less a little for the weight on the tires.
  y: MISSION.y + 0.04,
  z: MISSION.z + 33.1,
  yaw: THREE.MathUtils.degToRad(-4),
}

// The pose never changes, and nearTvVan runs for every candidate plant and person.
let pose = null

function poseOf() {
  pose ??= framePoint(SPOT.fwd, SPOT.lat)
  return pose
}

export function nearTvVan(x, z, pad = 0) {
  const s = poseOf()
  return Math.hypot(x - s.x, z - s.z) < CLEAR + pad
}

export async function createTvVan(scene, world, RAPIER) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const model = gltf.scene
  model.scale.setScalar(SCALE)
  // The tyres dip a little under the source's origin.
  model.position.y = -new THREE.Box3().setFromObject(model).min.y
  model.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = true
    o.receiveShadow = true
    if (o.material.map) o.material.map.anisotropy = 8
  })
  const van = new THREE.Group()
  van.name = 'TvVan'
  van.add(model)
  van.position.set(TV_VAN.x, TV_VAN.y, TV_VAN.z)
  van.rotation.y = TV_VAN.yaw
  scene.add(van)

  const q = van.quaternion
  const center = new THREE.Vector3(0, (BODY.h * SCALE) / 2, 0).applyQuaternion(q).add(van.position)
  world.createCollider(
    RAPIER.ColliderDesc.cuboid((BODY.w * SCALE) / 2, (BODY.h * SCALE) / 2, (BODY.l * SCALE) / 2)
      .setCollisionGroups(WORLD_GROUPS)
      .setFriction(0.8)
      .setTranslation(center.x, center.y, center.z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
    world.createRigidBody(RAPIER.RigidBodyDesc.fixed()),
  )
  return van
}

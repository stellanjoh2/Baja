import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { framePoint, terrainHeight } from './track.js'
import { WORLD_GROUPS } from './vehicle.js'

// Satellite broadcast van, built on the food truck by scripts/tv_van_blender.py.
// Cab toward local +Z, wheels near y = 0, in the food truck's source size.
const MODEL_URL = '/models/tv_van.glb'
// Same as the food truck, so the two read as the same class of vehicle.
const SCALE = 1.25 * 1.15
// Body without the mirrors and roof gear, meters before SCALE: width, height, length.
const BODY = { w: 2.06, h: 2.5, l: 5.61 }
// Between the wheels, same units: the ground is read under the tyres, not the bumpers.
const WHEELS = { w: 1.74, l: 3.51 }
// Start-line frame: meters past the line, and meters left of it. On the flat lot where the
// finish stand ends, nose back toward the line and turned a little off the road, so it looks
// parked by hand and shows its side to oncoming cars.
const SPOT = { fwd: 28, lat: -16, turn: THREE.MathUtils.degToRad(10) }
// Where it stands since the pit lane came through that place: past the tents, clear of the trucks that drive off from their boxes. nearTvVan keeps
// answering for the old place, so the scatter stays as it was.
const PARKED = { fwd: 25.4, lat: -28.6 }
const CLEAR = 5.6
// The ground twists about 4 cm across the wheels here; this keeps all four in the dirt.
const SINK = 0.06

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

// Nose aims at cars driving up the road, and the wheels follow the ground.
function plant(obj) {
  const s = framePoint(PARKED.fwd, PARKED.lat)
  const ry = s.yaw + Math.PI + SPOT.turn
  const length = WHEELS.l * SCALE
  const width = WHEELS.w * SCALE
  const sin = Math.sin(ry)
  const cos = Math.cos(ry)
  const cabY = terrainHeight(s.x + (sin * length) / 2, s.z + (cos * length) / 2)
  const tailY = terrainHeight(s.x - (sin * length) / 2, s.z - (cos * length) / 2)
  const rightY = terrainHeight(s.x + (cos * width) / 2, s.z - (sin * width) / 2)
  const leftY = terrainHeight(s.x - (cos * width) / 2, s.z + (sin * width) / 2)
  obj.position.set(s.x, (cabY + tailY) / 2 - SINK, s.z)
  obj.rotation.set(Math.atan2(tailY - cabY, length), ry, Math.atan2(rightY - leftY, width), 'YXZ')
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
  plant(van)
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

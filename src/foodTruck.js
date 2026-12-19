import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { pointAtS, pointAtT, terrainHeight } from './track.js'
import { WORLD_GROUPS } from './vehicle.js'
import { TEAL } from './palette.js'
import { recolor } from './recolor.js'

const MODEL_URL = '/models/stylized_food_truck.glb'
// Source footprint, meters. The loaded graph is already this size before SCALE.
const MODEL = { w: 2.22, l: 5.611 }
// Another 15% on the truck that was already 25% over the source.
const SCALE = 1.25 * 1.15
// Right shoulder just before the finish grandstand, the right shoulder on the
// run-up to the jump, and the inland shoulder across from the swim beach.
// The finish crowd fills 23 m either side of the line.
const PARKS = [
  { along: -30, side: 1 },
  { s: 899, side: -1 },
  { s: 236, side: -1, lateral: 14 },
]
const LATERAL = 8.7
// Half the diagonal of a parked truck, plus a meter so rocks stay off the body.
const CLEAR = 5.6
const SINK = 0.04
// Scaled height, wheels on y = 0. The source mesh is 2.65 m before SCALE.
const ROOF = 3.81
// Two people at the serving window of the north truck, on the road side of the body.
const GUESTS = 2

// Poses never change, and nearFoodTruck/nearParkedCar run for every candidate plant and person.
// Body paint in the model's texture.
const TRUCK_BLUE = 0x3894b5

const poseCache = new Map()

function poseOf(park) {
  let pose = poseCache.get(park)
  if (!pose) {
    pose = computePose(park)
    poseCache.set(park, pose)
  }
  return { ...pose }
}

function computePose(park) {
  const finish = pointAtT(0)
  const p = pointAtS(park.s != null ? park.s : finish.s + park.along)
  const lat = park.side * (park.lateral ?? LATERAL)
  return {
    x: p.x + p.fz * lat,
    z: p.z - p.fx * lat,
    yaw: p.yaw,
    fx: p.fx,
    fz: p.fz,
    side: park.side,
  }
}

// Parked trucks, roof height included, so a flock can sit over each one.
export function foodTruckSpots() {
  return PARKS.map((park) => {
    const s = poseOf(park)
    return { x: s.x, z: s.z, yaw: s.yaw, roof: terrainHeight(s.x, s.z) - SINK + ROOF }
  })
}

export function nearFoodTruck(x, z, pad = 0) {
  for (const park of PARKS) {
    const s = poseCache.get(park) ?? poseOf(park)
    if (Math.hypot(x - s.x, z - s.z) < CLEAR + pad) return true
  }
  return false
}

// People at the north truck's hatch, facing the truck. Fed into the instanced crowd.
export function foodTruckGuests() {
  const park = poseOf(PARKS[1])
  const ry = park.yaw + Math.PI
  const length = MODEL.l * SCALE
  const width = MODEL.w * SCALE
  const rx = Math.cos(ry)
  const rz = -Math.sin(ry)
  const along = Math.sin(ry)
  const across = Math.cos(ry)
  const gap = width / 2 + 1.15
  // At the window, not strung along the side. Far enough that idle arms stay apart.
  const span = 1.5
  const people = []
  for (let i = 0; i < GUESTS; i++) {
    const u = (i - (GUESTS - 1) / 2) * span
    const wobble = ((i * 3) % 5 - 2) * 0.12
    // Local +X points away from the road, so the queue stands on -X.
    const x = park.x + along * u - rx * (gap + wobble)
    const z = park.z + across * u - rz * (gap + wobble)
    people.push({
      x,
      y: terrainHeight(x, z) - 0.04,
      z,
      yaw: Math.atan2(park.x - x, park.z - z) + ((i % 3) - 1) * 0.12,
    })
  }
  return people
}

// Wheels on y = 0, body centered, cab toward local +Z, at SCALE.
function bakedTruck(root) {
  root.scale.setScalar(SCALE)
  root.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(root)
  const center = box.getCenter(new THREE.Vector3())
  const size = box.getSize(new THREE.Vector3())
  root.position.set(-center.x, -box.min.y, -center.z)
  root.updateMatrixWorld(true)
  let src = null
  root.traverse((o) => {
    if (o.isMesh) src = o
  })
  const geometry = src.geometry.clone()
  geometry.applyMatrix4(src.matrixWorld)
  const mats = Array.isArray(src.material) ? src.material : [src.material]
  const painted = mats.map((mat) => {
    if (!mat?.map) return mat
    mat.map.anisotropy = 8
    return recolor(mat, TRUCK_BLUE, TEAL)
  })
  return { geometry, material: Array.isArray(src.material) ? painted : painted[0], size }
}

// Cab (local +Z) aims at cars driving up the road, and the wheels follow the shoulder.
function plant(obj, park, length, width) {
  const s = poseOf(park)
  const ry = s.yaw + Math.PI
  const halfL = length / 2
  const halfW = width / 2
  const cabY = terrainHeight(s.x + Math.sin(ry) * halfL, s.z + Math.cos(ry) * halfL)
  const tailY = terrainHeight(s.x - Math.sin(ry) * halfL, s.z - Math.cos(ry) * halfL)
  const rx = Math.cos(ry)
  const rz = -Math.sin(ry)
  const rightY = terrainHeight(s.x + rx * halfW, s.z + rz * halfW)
  const leftY = terrainHeight(s.x - rx * halfW, s.z - rz * halfW)
  obj.position.set(s.x, (cabY + tailY) / 2 - SINK, s.z)
  obj.quaternion.setFromEuler(new THREE.Euler(0, ry, 0))
  obj.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.atan2(tailY - cabY, length)))
  obj.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.atan2(rightY - leftY, width)))
  obj.scale.set(1, 1, 1)
  obj.updateMatrix()
}

export async function createFoodTruck(scene, world, RAPIER) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const { geometry, material, size } = bakedTruck(gltf.scene)
  const mesh = new THREE.InstancedMesh(geometry, material, PARKS.length)
  mesh.name = 'FoodTrucks'
  mesh.castShadow = true
  mesh.receiveShadow = true
  const dummy = new THREE.Object3D()
  PARKS.forEach((park, i) => {
    plant(dummy, park, size.z, size.x)
    mesh.setMatrixAt(i, dummy.matrix)
    const center = new THREE.Vector3(0, size.y / 2, 0).applyQuaternion(dummy.quaternion).add(dummy.position)
    const q = dummy.quaternion
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(size.x / 2, size.y / 2, size.z / 2)
        .setCollisionGroups(WORLD_GROUPS)
        .setFriction(0.8)
        .setTranslation(center.x, center.y, center.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
      body,
    )
  })
  mesh.instanceMatrix.needsUpdate = true
  mesh.computeBoundingSphere()
  scene.add(mesh)
  return mesh
}

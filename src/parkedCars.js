import * as THREE from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { GLTFLoader } from './loaders.js'
import { framePoint, pointAtS, terrainHeight } from './track.js'
import { WORLD_GROUPS } from './vehicle.js'
import { MISSION_CAR } from './missionSite.js'
import { ORANGE_FADED, STUCCO, TEAL_FADED } from './palette.js'
import { recolor } from './recolor.js'

// Source is already meters. 20% over that, then another 15%. A sedan lands
// near 6.9 × 2.8, beside the 6.8 × 2.55 ice cream truck.
const SCALE = 1.2 * 1.15
// from is the body paint in the model's atlas, to the palette colour it becomes.
const MODELS = [
  { url: '/models/Classic%20Car_9.glb' }, // already BLUE_DEEP
  { url: '/models/Hatchback%20Car_15.glb', from: 0xf8bc00, to: TEAL_FADED },
  { url: '/models/N%20Van_10.glb', from: 0xbb8790, to: STUCCO, near: 0.06, far: 0.1 },
  { url: '/models/Pick%20Up_11.glb', from: 0xb07900, to: ORANGE_FADED },
]
// Nose (local +Z) faces back up the lap. Shoulders sit a few meters past the
// dirt edge. A pair on the early right shoulder, a row of three on the way
// to the finish, measured back from the line. The classic sedan stood in the yellow pit stall, and the scatter still
// keeps clear of that place so nothing else in the world moves. It is drawn at `parked`, past the tents.
const SPOTS = [
  { kind: 0, pit: true, fwd: 13.8, lat: -29, parked: { fwd: 25, lat: -33 } },
  { kind: 1, s: 104, side: 1, lateral: 10.2 },
  { kind: 2, s: 111.1, side: 1, lateral: 10.2 },
  { kind: 1, s: -74.65, side: 1, lateral: 9.8 },
  { kind: 0, s: -67.45, side: 1, lateral: 9.8 },
  { kind: 3, s: -59.15, side: 1, lateral: 9.8 },
  // In the lot at the mission church, which clears its own ground (missionSite.js).
  { kind: 0, at: { ...MISSION_CAR, yaw: Math.PI }, lift: 0.1 },
]
const CLEAR = 5.3
const SINK = 0.04

// Poses never change, and nearFoodTruck/nearParkedCar run for every candidate plant and person.
const poseCache = new Map()

function poseOf(spot) {
  let pose = poseCache.get(spot)
  if (!pose) {
    pose = computePose(spot)
    poseCache.set(spot, pose)
  }
  return { ...pose }
}

function computePose(spot) {
  if (spot.at) return spot.at
  if (spot.pit) {
    const at = framePoint(spot.fwd, spot.lat)
    return { x: at.x, z: at.z, yaw: at.yaw }
  }
  const p = pointAtS(spot.s)
  const lat = spot.side * spot.lateral
  return {
    x: p.x + p.fz * lat,
    z: p.z - p.fx * lat,
    yaw: p.yaw,
  }
}

export function nearParkedCar(x, z, pad = 0) {
  for (const spot of SPOTS) {
    if (spot.at) continue
    const s = poseCache.get(spot) ?? poseOf(spot)
    if (Math.hypot(x - s.x, z - s.z) < CLEAR + pad) return true
  }
  return false
}

// Every model brings the same two pictures along, one per material name. The first of each does for all of them.
const pictures = new Map()

function paint(mat, model) {
  if (!mat || mat.userData.parked) return mat?.userData.parked
  // The atlas omits metallicFactor, so glTF's default of 1 would chrome them.
  mat.metalness = 0
  mat.roughness = mat.name?.includes('Bloom') ? 0.28 : 0.72
  if (mat.map) {
    if (!pictures.has(mat.name)) pictures.set(mat.name, mat.map)
    mat.map = pictures.get(mat.name)
    mat.map.anisotropy = 8
  }
  mat.userData.parked =
    mat.name === 'Color' && model.to !== undefined ? recolor(mat, model.from, model.to, model.near, model.far) : mat
  return mat.userData.parked
}

function slice(geo, start, count) {
  const sliced = new THREE.BufferGeometry()
  for (const name of Object.keys(geo.attributes)) sliced.setAttribute(name, geo.getAttribute(name))
  const src = geo.index.array
  const idx = new src.constructor(count)
  idx.set(src.subarray(start, start + count))
  sliced.setIndex(new THREE.BufferAttribute(idx, 1))
  return sliced
}

// Wheels on y = 0, body centered. Nose stays on local +Z.
function bake(root, model) {
  root.scale.setScalar(SCALE)
  root.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(root)
  const center = box.getCenter(new THREE.Vector3())
  const shift = new THREE.Matrix4().makeTranslation(-center.x, -box.min.y, -center.z)
  const size = box.getSize(new THREE.Vector3())
  const parts = []
  root.traverse((obj) => {
    if (!obj.isMesh) return
    const geo = obj.geometry.clone()
    geo.applyMatrix4(obj.matrixWorld)
    geo.applyMatrix4(shift)
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material]
    const groups = geo.groups.length ? geo.groups : [{ start: 0, count: geo.index.count, materialIndex: 0 }]
    for (const group of groups) {
      const mat = mats[group.materialIndex] ?? mats[0]
      parts.push({ geometry: slice(geo, group.start, group.count), material: paint(mat, model) })
    }
  })
  // Body and wheels share the atlas: one geometry per material, so a model is two draws, not six.
  const byMaterial = new Map()
  for (const part of parts) {
    if (!byMaterial.has(part.material)) byMaterial.set(part.material, [])
    byMaterial.get(part.material).push(part.geometry)
  }
  const merged = [...byMaterial].map(([material, list]) => ({
    material,
    geometry: list.length > 1 ? mergeGeometries(list.map(compact)) : list[0],
  }))
  return { parts: merged, size }
}

// Only the vertices a slice uses, so merging doesn't copy the whole body for each material.
function compact(geo) {
  const index = geo.index.array
  const remap = new Map()
  const order = []
  const next = new Uint32Array(index.length)
  for (let i = 0; i < index.length; i++) {
    let k = remap.get(index[i])
    if (k === undefined) {
      k = order.length
      remap.set(index[i], k)
      order.push(index[i])
    }
    next[i] = k
  }
  const out = new THREE.BufferGeometry()
  for (const [name, attr] of Object.entries(geo.attributes)) {
    // getComponent reads interleaved and normalized glTF data alike.
    const array = new Float32Array(order.length * attr.itemSize)
    order.forEach((v, i) => {
      for (let c = 0; c < attr.itemSize; c++) array[i * attr.itemSize + c] = attr.getComponent(v, c)
    })
    out.setAttribute(name, new THREE.BufferAttribute(array, attr.itemSize))
  }
  out.setIndex(new THREE.BufferAttribute(next, 1))
  return out
}

function plant(obj, spot, length, width) {
  const s = spot.parked ? framePoint(spot.parked.fwd, spot.parked.lat) : poseOf(spot)
  const ry = s.yaw + Math.PI
  const halfL = length / 2
  const halfW = width / 2
  const noseY = terrainHeight(s.x + Math.sin(ry) * halfL, s.z + Math.cos(ry) * halfL)
  const tailY = terrainHeight(s.x - Math.sin(ry) * halfL, s.z - Math.cos(ry) * halfL)
  const rx = Math.cos(ry)
  const rz = -Math.sin(ry)
  const rightY = terrainHeight(s.x + rx * halfW, s.z + rz * halfW)
  const leftY = terrainHeight(s.x - rx * halfW, s.z - rz * halfW)
  obj.position.set(s.x, (noseY + tailY) / 2 - SINK + (spot.lift ?? 0), s.z)
  obj.quaternion.setFromEuler(new THREE.Euler(0, ry, 0))
  obj.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), Math.atan2(tailY - noseY, length)))
  obj.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), Math.atan2(rightY - leftY, width)))
  obj.scale.set(1, 1, 1)
  obj.updateMatrix()
}

export async function createParkedCars(scene, world, RAPIER) {
  const root = new THREE.Group()
  root.name = 'ParkedCars'
  scene.add(root)
  const byKind = new Map()
  SPOTS.forEach((spot) => {
    if (!byKind.has(spot.kind)) byKind.set(spot.kind, [])
    byKind.get(spot.kind).push(spot)
  })
  const dummy = new THREE.Object3D()
  for (const [kind, spots] of byKind) {
    const gltf = await new GLTFLoader().loadAsync(MODELS[kind].url)
    const { parts, size } = bake(gltf.scene, MODELS[kind])
    for (const { geometry, material } of parts) {
      const mesh = new THREE.InstancedMesh(geometry, material, spots.length)
      mesh.castShadow = true
      mesh.receiveShadow = true
      spots.forEach((spot, i) => {
        plant(dummy, spot, size.z, size.x)
        mesh.setMatrixAt(i, dummy.matrix)
      })
      mesh.instanceMatrix.needsUpdate = true
      mesh.computeBoundingSphere()
      root.add(mesh)
    }
    for (const spot of spots) {
      plant(dummy, spot, size.z, size.x)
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
    }
  }
  return root
}

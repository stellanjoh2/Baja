import * as THREE from 'three/webgpu'
import { DRIVERS } from './ai.js'
import { framePoint, terrainHeight } from './track.js'
import { WORLD_GROUPS } from './vehicle.js'
import { YELLOW } from './palette.js'
import { BAY_FWD, BAY_LAT, TENT } from './pit/bays.js'
import { addPitDressing } from './pit/dressing.js'
import { mergeProp } from './mergeProp.js'

// Grid order along the pits: the three rivals, then the player's yellow.
export const TEAM_COLORS = [...DRIVERS.map((driver) => driver.color), YELLOW]
const { width: WIDTH, depth: DEPTH } = TENT
const EAVE = 3.25
const PEAK = 5.15
const SKIRT = 0.62

const clothMat = new THREE.MeshStandardMaterial({
  color: 0x1b1d21,
  roughness: 0.78,
  metalness: 0.02,
  side: THREE.DoubleSide,
})
const skirtMat = new THREE.MeshStandardMaterial({
  color: 0x2c3036,
  roughness: 0.8,
  metalness: 0.02,
  side: THREE.DoubleSide,
})
const hemMat = new THREE.MeshStandardMaterial({
  color: 0xe4e0d8,
  roughness: 0.62,
  metalness: 0.02,
  side: THREE.DoubleSide,
})
const metalMat = new THREE.MeshStandardMaterial({
  color: 0x4a5158,
  roughness: 0.42,
  metalness: 0.72,
})

function stripeMaterial(color) {
  return new THREE.MeshStandardMaterial({
    color,
    roughness: 0.48,
    metalness: 0.06,
  })
}

function quadGeometry(y0, y1, out) {
  const hw = WIDTH / 2
  const hd = DEPTH / 2
  const corners = [
    [hd, -hw],
    [hd, hw],
    [-hd, hw],
    [-hd, -hw],
  ]
  const pos = []
  for (let i = 0; i < 4; i++) {
    const a = corners[i]
    const b = corners[(i + 1) % 4]
    const dx = b[0] - a[0]
    const dz = b[1] - a[1]
    const len = Math.hypot(dx, dz) || 1
    const ox = (dz / len) * out
    const oz = (-dx / len) * out
    pos.push(
      a[0] + ox, y0, a[1] + oz,
      b[0] + ox, y0, b[1] + oz,
      b[0] + ox, y1, b[1] + oz,
      a[0] + ox, y0, a[1] + oz,
      b[0] + ox, y1, b[1] + oz,
      a[0] + ox, y1, a[1] + oz,
    )
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.computeVertexNormals()
  return geo
}

function roofGeometry() {
  const hw = WIDTH / 2 + 0.18
  const hd = DEPTH / 2 + 0.18
  const corners = [
    [hd, -hw],
    [hd, hw],
    [-hd, hw],
    [-hd, -hw],
  ]
  const pos = []
  for (let i = 0; i < 4; i++) {
    const a = corners[i]
    const b = corners[(i + 1) % 4]
    pos.push(0, PEAK, 0, a[0], EAVE, a[1], b[0], EAVE, b[1])
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  geo.computeVertexNormals()
  return geo
}

function tentGroup(roofGeo, skirtGeo, hemGeo, poleGeo, footGeo, stripeGeo, color) {
  const group = new THREE.Group()
  const roof = new THREE.Mesh(roofGeo, clothMat)
  roof.castShadow = true
  roof.receiveShadow = true
  group.add(roof)
  const skirt = new THREE.Mesh(skirtGeo, skirtMat)
  skirt.castShadow = true
  group.add(skirt)
  const hem = new THREE.Mesh(hemGeo, hemMat)
  hem.castShadow = true
  group.add(hem)

  const stripe = new THREE.Mesh(stripeGeo, stripeMaterial(color))
  stripe.position.set(DEPTH / 2 + 0.08, EAVE - 0.16, 0)
  stripe.castShadow = true
  group.add(stripe)

  for (const [x, z] of [
    [DEPTH / 2, -WIDTH / 2],
    [DEPTH / 2, WIDTH / 2],
    [-DEPTH / 2, WIDTH / 2],
    [-DEPTH / 2, -WIDTH / 2],
  ]) {
    const pole = new THREE.Mesh(poleGeo, metalMat)
    pole.position.set(x, 0, z)
    pole.castShadow = true
    pole.userData.pole = true
    group.add(pole)
    const foot = new THREE.Mesh(footGeo, metalMat)
    foot.position.set(x, 0, z)
    foot.castShadow = false
    group.add(foot)
  }
  return group
}

export function addPaddock(world, scene, RAPIER) {
  const roofGeo = roofGeometry()
  const skirtGeo = quadGeometry(EAVE - 0.02, EAVE - SKIRT + 0.1, 0.02)
  const hemGeo = quadGeometry(EAVE - SKIRT + 0.1, EAVE - SKIRT, 0.025)
  const poleGeo = new THREE.CylinderGeometry(0.05, 0.058, EAVE, 7)
  poleGeo.translate(0, EAVE / 2, 0)
  const footGeo = new THREE.BoxGeometry(0.28, 0.035, 0.28)
  footGeo.translate(0, 0.018, 0)
  const stripeGeo = new THREE.BoxGeometry(0.07, 0.16, WIDTH * 0.72)

  const root = new THREE.Group()
  root.name = 'Paddock'
  // The tents are merged together below, so the row moves as one in M mode.
  root.userData.placeable = true
  const placed = []
  TEAM_COLORS.forEach((color, i) => {
    const at = framePoint(BAY_FWD[i], BAY_LAT)
    const tent = tentGroup(roofGeo, skirtGeo, hemGeo, poleGeo, footGeo, stripeGeo, color)
    tent.name = `Tent_${i}`
    tent.position.set(at.x, terrainHeight(at.x, at.z), at.z)
    tent.rotation.y = at.yaw
    root.add(tent)
    placed.push(tent)
  })
  scene.add(root)
  root.updateMatrixWorld(true)

  const wp = new THREE.Vector3()
  for (const tent of placed) {
    tent.traverse((obj) => {
      if (!obj.userData.pole) return
      obj.getWorldPosition(wp)
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.fixed().setTranslation(wp.x, wp.y + EAVE / 2, wp.z),
      )
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(0.07, EAVE / 2, 0.07).setFriction(0.55).setCollisionGroups(WORLD_GROUPS),
        body,
      )
    })
  }
  // All four tents at once: the row is always seen together, so roof, skirt, frame and feet are
  // four draws for the lot instead of four each. Stripe colours are baked into the shared paint.
  mergeProp(root)
  addPitDressing(world, scene, RAPIER, TEAM_COLORS)
}

// Two crew at the front corners of each bay, facing the tent.
export function paddockCrew() {
  const people = []
  for (const fwd of BAY_FWD) {
    const tent = framePoint(fwd, BAY_LAT)
    for (const side of [-1, 1]) {
      const at = framePoint(fwd + side * (WIDTH / 2 + 0.4), BAY_LAT + DEPTH / 2 + 1.15)
      people.push({
        x: at.x,
        y: terrainHeight(at.x, at.z) - 0.04,
        z: at.z,
        yaw: Math.atan2(tent.x - at.x, tent.z - at.z),
      })
    }
  }
  return people
}

// One more in front of each tent, who fetches the extinguisher. They stand by the gap between the tents, near where the
// truck's nose will be and out of the way of the others and the camera.
export function paddockFirefighters() {
  return BAY_FWD.map((fwd) => {
    const at = framePoint(fwd + 5.2, BAY_LAT + 2.75)
    const road = framePoint(fwd, BAY_LAT + 5.6)
    return { x: at.x, y: terrainHeight(at.x, at.z) - 0.04, z: at.z, yaw: Math.atan2(road.x - at.x, road.z - at.z) }
  })
}

// Two mechanics waiting at the back of each tent. They run out to the box in front of it as a truck comes in.
export function paddockMechanics() {
  const people = []
  for (const fwd of BAY_FWD) {
    for (const side of [-1, 1]) {
      const at = framePoint(fwd + side * 2.5, BAY_LAT - 2.1)
      const road = framePoint(fwd + side * 2.5, BAY_LAT + 4)
      people.push({ x: at.x, y: terrainHeight(at.x, at.z) - 0.04, z: at.z, yaw: Math.atan2(road.x - at.x, road.z - at.z) })
    }
  }
  return people
}

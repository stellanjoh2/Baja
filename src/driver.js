import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone as cloneCharacter } from 'three/addons/utils/SkeletonUtils.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { attribute, float, fract, mix, texture, uv } from 'three/tsl'
import { COLOR_GAIN } from './truck.js'
import { CREAM, YELLOW } from './palette.js'
import { createHead } from './gaze.js'

const MODEL_URL = '/models/lowpoly_toon_characters_free_demo_animations.glb'

// paintTruck lifts a truck's hex before the shared brightness gain. The suit uses the same lift.
const PAINT_LIFT = 1.25

// Left seat. Cushion top is ~1.58, floor 1.29, roof skin 2.57, wheel centered on this seat.
// The character is ~1.59 m standing; this scale keeps the cap under the roof and the feet on the floor.
const SEAT_X = 0.4
const SEAT_Y = 1.2
const SEAT_Z = 0.05
const SEAT_SCALE = 0.78

// Palette row 1, columns 12–15. Same gradient the crowd uses for skin.
const SKIN_SLOTS = [29, 28, 30, 31]
// Same as PALETTE_BRIGHTNESS in crowd.js.
const SKIN_BRIGHTNESS = 0.75

// Local degrees off the bind pose. Bone +Y runs to the child; +X pitches, +Z swings the arms forward.
// [bone, pitch, swing]
const POSE = [
  ['LeftUpLeg_019', 46, 0],
  ['RightUpLeg_024', 46, 0],
  ['LeftLeg_020', -24, 0],
  ['RightLeg_025', -24, 0],
  ['LeftFoot_021', -14, 0],
  ['RightFoot_026', -14, 0],
  ['Spine_02', -10, 0],
  ['Spine1_03', -4, 0],
  ['Head_06', 14, 0],
  ['LeftArm_09', 16, 82],
  ['RightArm_014', 16, -82],
  ['LeftForeArm_010', 0, 28],
  ['RightForeArm_015', 0, -28],
  ['LeftHand_011', 10, 8],
  ['RightHand_016', 10, -8],
]

const axisX = new THREE.Vector3(1, 0, 0)
const axisZ = new THREE.Vector3(0, 0, 1)

function partOf(meshName) {
  const n = meshName.toLowerCase()
  if (n.includes('body')) return 'skin'
  if (n.includes('shoe')) return 'boots'
  if (n.includes('sock') && n.includes('secondary')) return 'stripe'
  if (n.includes('cap') && n.includes('secondary')) return 'brim'
  if (n.includes('shirt') || n.includes('shorts') || n.includes('sock') || n.includes('cap')) return 'suit'
  return null
}

// The file leaves a trace of the cap's weight on the spine, which shears it when the head turns.
function pinToHead(mesh) {
  const head = mesh.skeleton.bones.findIndex((bone) => bone.name === 'Head_06')
  const { skinIndex, skinWeight } = mesh.geometry.attributes
  for (let i = 0; i < skinIndex.count; i++) {
    skinIndex.setXYZW(i, head, 0, 0, 0)
    skinWeight.setXYZW(i, 1, 0, 0, 0)
  }
}

function labelParts(gltf) {
  const json = gltf.parser.json
  gltf.scene.traverse((object) => {
    if (!object.isMesh) return
    const assoc = gltf.parser.associations.get(object)
    const meshName = assoc?.meshes !== undefined ? json.meshes[assoc.meshes].name : object.name
    object.userData.part = partOf(meshName)
    if (meshName.toLowerCase().includes('cap')) pinToHead(object)
  })
}

function bend(root, name, pitch, swing) {
  const bone = root.getObjectByName(name)
  const q = new THREE.Quaternion()
  if (swing) q.multiply(new THREE.Quaternion().setFromAxisAngle(axisZ, THREE.MathUtils.degToRad(swing)))
  if (pitch) q.multiply(new THREE.Quaternion().setFromAxisAngle(axisX, THREE.MathUtils.degToRad(pitch)))
  bone.quaternion.multiply(q)
}

// What each part of the outfit is made of. `tint` scales the suit color; the rest have their own.
const CLOTH = {
  suit: { tint: 1, roughness: 0.62, metalness: 0 },
  brim: { tint: 0.38, roughness: 0.62, metalness: 0 },
  boots: { color: 0x1a1c1f, roughness: 0.7, metalness: 0.04 },
  stripe: { color: CREAM, roughness: 0.7, metalness: 0 },
}

// One material dresses everybody: color and finish are stored per vertex.
let cloth = null
function clothMaterial() {
  if (cloth) return cloth
  cloth = new THREE.MeshStandardNodeMaterial()
  cloth.name = 'RiderCloth'
  const finish = attribute('finish', 'vec3')
  // V stays inside a palette cell, so it still shades the suit the way the texture shaded the clothes.
  const shade = mix(float(0.82), float(1.06), fract(uv().y.mul(2))).mul(COLOR_GAIN)
  cloth.colorNode = attribute('paint', 'vec3').mul(mix(float(1), shade, finish.z))
  cloth.roughnessNode = finish.x
  cloth.metalnessNode = finish.y
  return cloth
}

// The clothes are eight skinned meshes on the one set of bones. Bakes them into one, so a character
// is two draws (clothes and skin) instead of nine, and again in the shadow pass.
function mergeCloth(driver, hex, lift) {
  const parts = []
  driver.traverse((object) => {
    if (object.isSkinnedMesh && CLOTH[object.userData.part]) parts.push(object)
  })
  // Each mesh lists its own few bones, so they are renumbered into one shared list.
  const bones = []
  const inverses = []
  const slotOf = (bone, inverse) => {
    const found = bones.findIndex((b, i) => b === bone && inverses[i].equals(inverse))
    if (found >= 0) return found
    inverses.push(inverse)
    return bones.push(bone) - 1
  }
  const baked = parts.map(({ geometry: source, skeleton, userData }) => {
    const { tint, color, roughness, metalness } = CLOTH[userData.part]
    const paint = new THREE.Color(color ?? hex).multiplyScalar(tint ? lift * tint : 1)
    const slots = skeleton.bones.map((bone, i) => slotOf(bone, skeleton.boneInverses[i]))
    const { position, normal, uv: uvs, skinIndex, skinWeight } = source.attributes
    const count = position.count
    const index = new Uint16Array(count * 4)
    const paints = new Float32Array(count * 3)
    const finish = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      for (let c = 0; c < 4; c++) index[i * 4 + c] = slots[skinIndex.getComponent(i, c)]
      paint.toArray(paints, i * 3)
      finish.set([roughness, metalness, tint ? 1 : 0], i * 3)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setIndex(source.index.clone())
    geometry.setAttribute('position', position.clone())
    geometry.setAttribute('normal', normal.clone())
    geometry.setAttribute('uv', uvs.clone())
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4))
    geometry.setAttribute('skinWeight', skinWeight.clone())
    geometry.setAttribute('paint', new THREE.BufferAttribute(paints, 3))
    geometry.setAttribute('finish', new THREE.BufferAttribute(finish, 3))
    return geometry
  })
  const mesh = new THREE.SkinnedMesh(mergeGeometries(baked, false), clothMaterial())
  mesh.name = 'RiderCloth'
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.bind(new THREE.Skeleton(bones, inverses), parts[0].bindMatrix)
  parts[0].parent.add(mesh)
  for (const part of parts) part.removeFromParent()
}

let skin = null

function skinMaterial(source) {
  // The GLB material glows: emissive 0.9 with the palette as its emissive map. The crowd
  // (crowd.js crowdMaterial) rebuilds it as a plain lit palette with a faint emissive, so do the same.
  if (!skin) {
    skin = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0, side: THREE.DoubleSide })
    const color = texture(source.map).rgb.mul(SKIN_BRIGHTNESS)
    skin.colorNode = color
    skin.emissiveNode = color.mul(0.05)
  }
  return skin
}

function paintDriver(driver, hex, lift, skinSlot) {
  const u = ((skinSlot % 16) + 0.5) / 16
  driver.traverse((object) => {
    if (!object.isMesh || object.userData.part !== 'skin') return
    object.castShadow = true
    object.receiveShadow = true
    const geo = object.geometry.clone()
    const uvs = geo.getAttribute('uv')
    for (let i = 0; i < uvs.count; i++) uvs.setX(i, u)
    object.geometry = geo
    object.material = skinMaterial(object.material)
  })
  mergeCloth(driver, hex, lift)
}

function poseDriver(driver) {
  for (const [name, pitch, swing] of POSE) bend(driver, name, pitch, swing)
}

// A posed character parented to something that moves. pose is [bone, pitchDeg, swingDeg].
export async function addRider(parent, { color, lift = 1, skinSlot = 29, pose, x = 0, y = 0, z = 0, yaw = 0, scale = 1 }) {
  const template = await loadTemplate()
  const rider = cloneCharacter(template)
  rider.name = 'Rider'
  for (const [name, pitch, swing] of pose) bend(rider, name, pitch, swing)
  paintDriver(rider, color, lift, skinSlot)
  rider.position.set(x, y, z)
  rider.rotation.y = yaw
  rider.scale.setScalar(scale)
  // The pose never changes, so the bounds three measures from it stay right.
  parent.add(rider)
  return rider
}

let templatePromise = null

function loadTemplate() {
  templatePromise ??= new GLTFLoader().loadAsync(MODEL_URL).then((gltf) => {
    labelParts(gltf)
    return gltf.scene
  })
  return templatePromise
}

// One seated character per truck, parented to the chassis so they take the jumps with it.
// Returns their heads, player first, then the rivals in order.
export async function seatDrivers(playerModel, rivals) {
  const template = await loadTemplate()
  const trucks = [
    { model: playerModel, color: YELLOW, lift: PAINT_LIFT },
    ...rivals.map((rival) => ({ model: rival.model, color: rival.spec.color, lift: PAINT_LIFT })),
  ]
  return trucks.map((truck, i) => {
    const driver = cloneCharacter(template)
    driver.name = 'Driver'
    poseDriver(driver)
    paintDriver(driver, truck.color, truck.lift, SKIN_SLOTS[i % SKIN_SLOTS.length])
    driver.position.set(SEAT_X, SEAT_Y, SEAT_Z)
    driver.scale.setScalar(SEAT_SCALE)
    truck.model.getObjectByName('Chassis').add(driver)
    // Not updateWorldMatrix: only this one refreshes the bind matrices the bounds are measured with.
    truck.model.updateMatrixWorld(true)
    driver.traverse((object) => {
      if (!object.isSkinnedMesh) return
      object.computeBoundingSphere()
      // Room for the head to turn out of the pose.
      object.boundingSphere.radius *= 1.25
    })
    return createHead(driver)
  })
}

import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { clone as cloneCharacter } from 'three/addons/utils/SkeletonUtils.js'
import { float, fract, mix, texture, uv, vec3 } from 'three/tsl'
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

function suitMaterial(hex, lift) {
  const tint = new THREE.Color(hex).multiplyScalar(lift)
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.62, metalness: 0 })
  // V stays inside a palette cell, so it still shades the suit the way the texture shaded the clothes.
  const shade = mix(float(0.82), float(1.06), fract(uv().y.mul(2)))
  mat.colorNode = vec3(tint.r, tint.g, tint.b).mul(shade).mul(COLOR_GAIN)
  return mat
}

let boots = null
let stripe = null
let skin = null

function sharedMaterials(sourceSkin) {
  boots ??= new THREE.MeshStandardNodeMaterial({ color: 0x1a1c1f, roughness: 0.7, metalness: 0.04 })
  stripe ??= new THREE.MeshStandardNodeMaterial({ color: CREAM, roughness: 0.7, metalness: 0 })
  // The GLB material glows: emissive 0.9 with the palette as its emissive map. The crowd
  // (crowd.js crowdMaterial) rebuilds it as a plain lit palette with a faint emissive, so do the same.
  if (!skin) {
    skin = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0, side: THREE.DoubleSide })
    const color = texture(sourceSkin.map).rgb.mul(SKIN_BRIGHTNESS)
    skin.colorNode = color
    skin.emissiveNode = color.mul(0.05)
  }
  return { boots, stripe, skin }
}

function paintDriver(driver, hex, lift, skinSlot) {
  const suit = suitMaterial(hex, lift)
  const brim = suitMaterial(hex, lift * 0.38)
  let skinSource = null
  driver.traverse((object) => {
    if (object.isMesh && object.userData.part === 'skin') skinSource = object.material
  })
  const shared = sharedMaterials(skinSource)
  const u = ((skinSlot % 16) + 0.5) / 16
  driver.traverse((object) => {
    if (!object.isMesh) return
    object.castShadow = true
    object.receiveShadow = true
    object.frustumCulled = false
    const part = object.userData.part
    if (part === 'suit') object.material = suit
    else if (part === 'brim') object.material = brim
    else if (part === 'boots') object.material = shared.boots
    else if (part === 'stripe') object.material = shared.stripe
    else if (part === 'skin') {
      const geo = object.geometry.clone()
      const uvs = geo.getAttribute('uv')
      for (let i = 0; i < uvs.count; i++) uvs.setX(i, u)
      object.geometry = geo
      object.material = shared.skin
    }
  })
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
  // The pose never changes, so the bounds three measures from it stay right. Nine draws each when in view.
  rider.traverse((object) => {
    object.frustumCulled = true
  })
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
    return createHead(driver)
  })
}

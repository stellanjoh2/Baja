import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { clone as cloneCharacter } from 'three/addons/utils/SkeletonUtils.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { attribute, float, fract, mix, texture, uv } from 'three/tsl'
import { COLOR_GAIN } from './truck.js'
import { BLUE, CHARCOAL, CREAM, GREEN, RED, YELLOW } from './palette.js'
import { createHead } from './gaze.js'
import { helmetParts } from './helmet.js'
import { createRaceDriver, loadRaceDrivers, paintRaceDriver } from './raceDriver.js'

const MODEL_URL = '/models/lowpoly_toon_characters_free_demo_animations.glb'

// paintTruck lifts a truck's hex before the shared brightness gain. The suit uses the same lift.
const PAINT_LIFT = 1.25

// Left seat. Cushion top is ~1.58, floor 1.29, roof skin 2.57, wheel centered on this seat.
// The character is ~1.59 m standing; this scale keeps the helmet under the roof and the feet on the floor.
const SEAT_X = 0.4
const SEAT_Y = 1.2
const SEAT_Z = 0.05
const SEAT_SCALE = 0.78

// Skin, from the gradients the crowd uses (palette row 1, columns 12–15). The driver goes with the paint, as in
// ranks.js, and has the skin of their portrait: Nico and Moss are tanned, Vega and Rook lighter.
const FAIR = 28
const TANNED = 29
const SKINS = new Map([[YELLOW, TANNED], [BLUE, FAIR], [GREEN, FAIR], [RED, TANNED]])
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

// The race drivers: true for the modeled ones (raceDriver.js), false for the toon character in a helmet (helmet.js).
// In the dev server ?heads=old shows the second without a change here.
const MODELED = true
const modeled = () => MODELED && !(import.meta.env?.DEV && new URLSearchParams(location.search).get('heads') === 'old')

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
    if (meshName.toLowerCase().includes('cap')) {
      object.userData.cap = true
      pinToHead(object)
    }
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
  // The helmet's.
  shell: { tint: 1, roughness: 0.32, metalness: 0 },
  rubber: { color: CHARCOAL, roughness: 0.75, metalness: 0 },
  steel: { color: 0xa9a29c, roughness: 0.38, metalness: 0.7 },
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
// is two draws (clothes and skin) instead of nine, and again in the shadow pass. A helmet goes on in the cap's place.
function mergeCloth(driver, hex, lift, helmet) {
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
  const bake = (source, cloth, index, skinWeight) => {
    const { tint, color, roughness, metalness } = CLOTH[cloth]
    const paint = new THREE.Color(color ?? hex).multiplyScalar(tint ? lift * tint : 1)
    const { position, normal, uv: uvs } = source.attributes
    const count = position.count
    const paints = new Float32Array(count * 3)
    const finish = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) {
      paint.toArray(paints, i * 3)
      finish.set([roughness, metalness, tint ? 1 : 0], i * 3)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setIndex(source.index.clone())
    geometry.setAttribute('position', position.clone())
    geometry.setAttribute('normal', normal.clone())
    geometry.setAttribute('uv', uvs.clone())
    geometry.setAttribute('skinIndex', new THREE.BufferAttribute(index, 4))
    geometry.setAttribute('skinWeight', skinWeight)
    geometry.setAttribute('paint', new THREE.BufferAttribute(paints, 3))
    geometry.setAttribute('finish', new THREE.BufferAttribute(finish, 3))
    return geometry
  }
  const worn = helmet ? parts.filter((part) => !part.userData.cap) : parts
  const baked = worn.map(({ geometry, skeleton, userData }) => {
    const slots = skeleton.bones.map((bone, i) => slotOf(bone, skeleton.boneInverses[i]))
    const { skinIndex, skinWeight } = geometry.attributes
    const index = new Uint16Array(skinIndex.count * 4)
    for (let i = 0; i < index.length; i++) index[i] = slots[skinIndex.getComponent(i >> 2, i & 3)]
    return bake(geometry, userData.part, index, skinWeight.clone())
  })
  if (helmet) {
    // It rides the head the way the cap does.
    const { bones: capBones, boneInverses } = parts.find((part) => part.userData.cap).skeleton
    const at = capBones.findIndex((bone) => bone.name === 'Head_06')
    const head = slotOf(capBones[at], boneInverses[at])
    for (const { cloth: name, geometry } of helmetParts()) {
      const count = geometry.attributes.position.count
      const weights = new Float32Array(count * 4)
      for (let i = 0; i < count; i++) weights[i * 4] = 1
      baked.push(bake(geometry, name, new Uint16Array(count * 4).fill(head), new THREE.BufferAttribute(weights, 4)))
    }
  }
  const mesh = new THREE.SkinnedMesh(mergeGeometries(baked, false), clothMaterial())
  mesh.name = 'RiderCloth'
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.bind(new THREE.Skeleton(bones, inverses), parts[0].bindMatrix)
  parts[0].parent.add(mesh)
  for (const part of parts) part.removeFromParent()
}

// Changes a truck's driver into the one of another paint, when an online race hands them out.
export function dressDriver(model, hex) {
  const driver = model.getObjectByName('Driver')
  if (driver?.getObjectByName('DriverBody')) {
    paintRaceDriver(driver, hex, PAINT_LIFT)
    return
  }
  const mesh = driver?.getObjectByName('RiderCloth')
  if (!mesh || mesh.userData.hex === hex) return
  mesh.userData.hex = hex
  const color = new THREE.Color(hex).multiplyScalar(PAINT_LIFT)
  const { paint, finish } = mesh.geometry.attributes
  for (let i = 0; i < paint.count; i++) if (finish.getZ(i)) paint.setXYZ(i, color.r, color.g, color.b)
  paint.needsUpdate = true
  driver.traverse((object) => {
    if (object.isMesh && object.userData.part === 'skin') tintSkin(object.geometry, SKINS.get(hex))
  })
}

function tintSkin(geometry, slot = TANNED) {
  const uvs = geometry.getAttribute('uv')
  const u = ((slot % 16) + 0.5) / 16
  for (let i = 0; i < uvs.count; i++) uvs.setX(i, u)
  uvs.needsUpdate = true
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

function paintDriver(driver, hex, lift, skinSlot, helmet = false) {
  driver.traverse((object) => {
    if (!object.isMesh || object.userData.part !== 'skin') return
    object.castShadow = true
    object.receiveShadow = true
    object.geometry = object.geometry.clone()
    tintSkin(object.geometry, skinSlot)
    object.material = skinMaterial(object.material)
  })
  mergeCloth(driver, hex, lift, helmet)
}

function poseDriver(driver) {
  for (const [name, pitch, swing] of POSE) bend(driver, name, pitch, swing)
}

// A character whose pose never changes needs no bones: this moves its skin to where they hold it, once. It leaves two
// plain meshes, where three.js would work out some 45 bones per character every frame.
function bakePose(character) {
  character.updateMatrixWorld(true)
  const still = new THREE.Group()
  const full = new THREE.Matrix4()
  const part = new THREE.Matrix4()
  const turn = new THREE.Matrix3()
  const v = new THREE.Vector3()
  const skins = []
  character.traverse((o) => { if (o.isSkinnedMesh) skins.push(o) })
  for (const skin of skins) {
    const { skeleton, bindMatrix } = skin
    const { position, normal, skinIndex, skinWeight, ...rest } = skin.geometry.attributes
    const held = skeleton.bones.map((bone, i) => new THREE.Matrix4().multiplyMatrices(bone.matrixWorld, skeleton.boneInverses[i]))
    const places = new Float32Array(position.count * 3)
    const normals = new Float32Array(position.count * 3)
    for (let i = 0; i < position.count; i++) {
      const e = full.elements.fill(0)
      for (let k = 0; k < 4; k++) {
        const weight = skinWeight.getComponent(i, k)
        if (!weight) continue
        const from = held[skinIndex.getComponent(i, k)].elements
        for (let j = 0; j < 16; j++) e[j] += from[j] * weight
      }
      part.multiplyMatrices(full, bindMatrix)
      v.fromBufferAttribute(position, i).applyMatrix4(part).toArray(places, i * 3)
      v.fromBufferAttribute(normal, i).applyMatrix3(turn.setFromMatrix4(part)).normalize().toArray(normals, i * 3)
    }
    const geometry = new THREE.BufferGeometry()
    geometry.setIndex(skin.geometry.index)
    geometry.setAttribute('position', new THREE.BufferAttribute(places, 3))
    geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3))
    for (const [name, values] of Object.entries(rest)) geometry.setAttribute(name, values)
    const mesh = new THREE.Mesh(geometry, skin.material)
    mesh.name = skin.name
    mesh.castShadow = skin.castShadow
    mesh.receiveShadow = skin.receiveShadow
    still.add(mesh)
  }
  return still
}

// A posed character parented to something that moves. pose is [bone, pitchDeg, swingDeg].
export async function addRider(parent, { color, lift = 1, skinSlot = 29, pose, x = 0, y = 0, z = 0, yaw = 0, scale = 1 }) {
  const template = await loadTemplate()
  const posed = cloneCharacter(template)
  for (const [name, pitch, swing] of pose) bend(posed, name, pitch, swing)
  paintDriver(posed, color, lift, skinSlot)
  const rider = bakePose(posed)
  rider.name = 'Rider'
  rider.position.set(x, y, z)
  rider.rotation.y = yaw
  rider.scale.setScalar(scale)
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
  const isModeled = modeled()
  if (isModeled) await loadRaceDrivers()
  const template = isModeled ? null : await loadTemplate()
  const trucks = [
    { model: playerModel, color: YELLOW, lift: PAINT_LIFT },
    ...rivals.map((rival) => ({ model: rival.model, color: rival.spec.color, lift: PAINT_LIFT })),
  ]
  if (isModeled) {
    return trucks.map(({ model, color, lift }) => createHead(createRaceDriver(model.getObjectByName('Chassis'), color, lift)))
  }
  return trucks.map((truck) => {
    const driver = cloneCharacter(template)
    driver.name = 'Driver'
    poseDriver(driver)
    paintDriver(driver, truck.color, truck.lift, SKINS.get(truck.color), true)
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

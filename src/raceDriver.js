// The race drivers: one seated body in a racing suit (scripts/driver_body_blender.py) with a head in its collar
// (scripts/driver_head_blender.py). Nothing is skinned: the body never moves, and the head turns on its own joint inside
// the collar, which hides where the two meet. Two draws a driver, and all of them share the meshes and pictures.
//
// The pictures' alpha is not see-through: it marks the paint of the suit and the helmet, which takes the truck's color.
//
// To add a head: give it an entry in HEADS in scripts/driver_head_blender.py, run that, and list it here under the paint
// of the character's truck. A paint without one of its own gets Nico's. Check it with scripts/race-driver.test.mjs.
import * as THREE from 'three/webgpu'
import { float, mix, texture, uniform } from 'three/tsl'
import { GLTFLoader } from './loaders.js'
import { YELLOW } from './palette.js'
import { COLOR_GAIN } from './truck.js'

const BODY = '/models/driver_body.glb'
// scale, up and ahead place it on the neck joint, in the driver's frame. The helmet has about 10 cm of air under the roof (cab.js).
export const HEADS = new Map([
  [YELLOW, { url: '/models/driver_head_nico.glb', scale: 0.69, up: 1.075, ahead: 0 }],
])

// The driver's frame in the chassis, and the joints in it. They are where the toon character's bones were, since the
// driver's-view camera rides on the head joint (createHead in gaze.js): moving these moves that view.
const SEAT = new THREE.Vector3(0.4, 1.2, 0.05)
const SEAT_SCALE = 0.78
const NECK = { at: new THREE.Vector3(0, 0.873875, -0.070388), turn: new THREE.Quaternion(-0.124709, 0, 0, 0.992193) }
const HEAD = { at: new THREE.Vector3(0, 0.977849, -0.096945), turn: new THREE.Quaternion(-0.002861, 0, 0, 0.999996) }
// From the frame the heads are measured in to the seated pose.
const HEAD_REST = new THREE.Vector3(0, -0.012224, -0.096627)

// The scripts store paint as a gray this bright (linear), so it can be shaded both ways.
const PAINT_GRAY = 0.604
const PLAIN_GAIN = 0.8

function material(map, name) {
  const made = new THREE.MeshStandardNodeMaterial({ metalness: 0 })
  made.name = name
  const picture = texture(map)
  // Each driver's own, so everybody can share this material.
  const color = uniform(new THREE.Color()).onObjectUpdate(({ object }) => object.userData.paint)
  const plain = picture.rgb.mul(PLAIN_GAIN)
  const painted = color.mul(picture.r.div(PAINT_GRAY)).mul(COLOR_GAIN)
  made.colorNode = mix(plain, painted, picture.a)
  made.emissiveNode = plain.mul(picture.a.oneMinus()).mul(0.05)
  return made
}

async function loadPart(url, name, shine) {
  const gltf = await new GLTFLoader().loadAsync(url)
  let found = null
  gltf.scene.traverse((object) => { if (object.isMesh) found = object })
  if (!found?.material.map) throw new Error(`${url} has no mesh with a picture`)
  const made = material(found.material.map, name)
  made.roughnessNode = mix(float(0.8), float(shine), texture(found.material.map).a)
  return { geometry: found.geometry, material: made }
}

let loading = null
let parts = null

export function loadRaceDrivers() {
  loading ??= (async () => {
    const urls = [...new Set([...HEADS.values()].map((head) => head.url))]
    const [body, ...heads] = await Promise.all([
      loadPart(BODY, 'DriverBody', 0.6),
      ...urls.map((url) => loadPart(url, 'DriverHead', 0.34)),
    ])
    parts = { body, heads: new Map(urls.map((url, i) => [url, heads[i]])) }
  })()
  return loading
}

function mesh(part, name) {
  const made = new THREE.Mesh(part.geometry, part.material)
  made.name = name
  made.castShadow = true
  made.receiveShadow = true
  made.userData.paint = new THREE.Color()
  return made
}

// A driver for one truck's chassis, wearing this paint. Await loadRaceDrivers() first.
export function createRaceDriver(chassis, hex, lift) {
  const driver = new THREE.Group()
  driver.name = 'Driver'
  driver.position.copy(SEAT)
  driver.scale.setScalar(SEAT_SCALE)
  // gaze.js turns these two by name.
  const neck = new THREE.Object3D()
  neck.name = 'Neck_05'
  neck.position.copy(NECK.at)
  neck.quaternion.copy(NECK.turn)
  const head = new THREE.Object3D()
  head.name = 'Head_06'
  const back = NECK.turn.clone().invert()
  head.position.copy(HEAD.at).sub(NECK.at).applyQuaternion(back)
  head.quaternion.copy(back).multiply(HEAD.turn)
  driver.add(neck)
  neck.add(head)

  // Built in the chassis' own space, so the driver's frame is undone.
  const body = mesh(parts.body, 'DriverBody')
  body.scale.setScalar(1 / SEAT_SCALE)
  body.position.copy(SEAT).multiplyScalar(-1 / SEAT_SCALE)
  driver.add(body)
  head.add(mesh(headFor(hex), 'DriverHead'))
  chassis.add(driver)
  paintRaceDriver(driver, hex, lift)
  return driver
}

const headSpec = (hex) => HEADS.get(hex) ?? HEADS.get(YELLOW)
const headFor = (hex) => parts.heads.get(headSpec(hex).url)

// Makes a driver the character of this paint: suit, helmet and head.
export function paintRaceDriver(driver, hex, lift) {
  const body = driver.getObjectByName('DriverBody')
  const head = driver.getObjectByName('DriverHead')
  for (const part of [body, head]) part.userData.paint.set(hex).multiplyScalar(lift)
  const { geometry, material: look } = headFor(hex)
  head.geometry = geometry
  head.material = look
  const { scale, up, ahead } = headSpec(hex)
  const back = HEAD.turn.clone().invert()
  head.scale.setScalar(scale)
  head.position.set(0, up, ahead).add(HEAD_REST).sub(HEAD.at).applyQuaternion(back)
  head.quaternion.copy(back)
}

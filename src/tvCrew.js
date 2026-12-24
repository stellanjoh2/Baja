// The TV crew beside the broadcast van at the church: a reporter, a sound man with a boom, a producer with a clipboard,
// and a camera operator who swings round to film the player coming up the road. The people are drawn by the crowd;
// this dresses them in the station's uniform and builds what they hold. Two draws for all the gear.
import * as THREE from 'three/webgpu'
import { mergeProp } from './mergeProp.js'
import { BLUE_DEEP, CHARCOAL, CREAM, ORANGE, RED, TEAL } from './palette.js'
import { CREW_SCALE } from './pit/crewMoves.js'
import { BEHIND, LOT_Y, POLE, REST, speedOf, TRIPOD } from './tvCrewMoves.js'
import { TV_VAN } from './tvVan.js'

const STEEL = 0x9a9d9c
// The operator follows the player on the road east of the lot, from this far (m).
const FILM_FROM = 80
// West of this the van is in the way.
const FILM_EAST = TRIPOD.x + 8
const PAN = 4

const UNIFORM = { shirt: BLUE_DEEP, shorts: CHARCOAL, shoes: CHARCOAL, socks: CREAM }
const CAP = { cap: BLUE_DEEP, trim: CREAM }
const PEOPLE = [
  { clip: 'TvFilm', skin: 1, ...UNIFORM, ...CAP },
  // On screen, so dressed for it.
  { clip: 'TvTalk', skin: 3, ...UNIFORM, shirt: CREAM, shorts: BLUE_DEEP },
  { clip: 'TvBoom', skin: 0, ...UNIFORM, ...CAP },
  { clip: 'TvNotes', skin: 2, ...UNIFORM, ...CAP },
]

const paints = new Map()
function paint(color, roughness = 0.5, metalness = 0.05) {
  const key = `${color},${roughness},${metalness}`
  if (!paints.has(key)) paints.set(key, new THREE.MeshStandardMaterial({ color, roughness, metalness }))
  return paints.get(key)
}
function part(group, geometry, color, x, y, z, ...finish) {
  const mesh = new THREE.Mesh(geometry, paint(color, ...finish))
  mesh.position.set(x, y, z)
  mesh.castShadow = mesh.receiveShadow = true
  group.add(mesh)
  return mesh
}
const box = (group, color, x, y, z, w, h, d) => part(group, new THREE.BoxGeometry(w, h, d), color, x, y, z)
const UP = new THREE.Vector3(0, 1, 0)
// A round bar from one point to another.
function bar(group, color, from, to, r, r2 = r, sides = 8) {
  const a = new THREE.Vector3(...from)
  const way = new THREE.Vector3(...to).sub(a)
  const length = way.length()
  const mesh = part(group, new THREE.CylinderGeometry(r2, r, length, sides), color, 0, 0, 0)
  mesh.position.copy(a).addScaledVector(way, 0.5)
  mesh.quaternion.setFromUnitVectors(UP, way.divideScalar(length))
  return mesh
}

// A person's own space, for what they wear and hold.
function bodySpace(parent, { x, y, z, yaw }) {
  const group = new THREE.Group()
  group.position.set(x, y, z)
  group.rotation.y = yaw
  group.scale.setScalar(CREW_SCALE)
  parent.add(group)
  return group
}

// TV in block letters across the back.
function letters(group) {
  const back = -0.33
  box(group, CREAM, 0.11, 0.82, back + 0.015, 0.19, 0.05, 0.05)
  box(group, CREAM, 0.11, 0.7, back, 0.055, 0.22, 0.05)
  for (const side of [-1, 1]) bar(group, CREAM, [-0.11 + side * 0.075, 0.84, back + 0.02], [-0.11, 0.6, back], 0.028, 0.028, 6)
}
function headset(group) {
  const band = part(group, new THREE.TorusGeometry(0.455, 0.022, 6, 20, Math.PI), CHARCOAL, 0, 1.24, 0)
  band.scale.y = 1.05
  for (const side of [-1, 1]) bar(group, CHARCOAL, [side * 0.38, 1.22, 0], [side * 0.48, 1.22, 0], 0.12, 0.11, 14)
  bar(group, CHARCOAL, [0.44, 1.18, 0.04], [0.2, 1.04, 0.46], 0.012)
  part(group, new THREE.SphereGeometry(0.035, 8, 6), CHARCOAL, 0.18, 1.04, 0.47)
}
function pass(group) {
  for (const side of [-1, 1]) bar(group, TEAL, [side * 0.13, 0.96, 0.27], [0, 0.72, 0.365], 0.012)
  box(group, CREAM, 0, 0.65, 0.375, 0.11, 0.15, 0.02)
  box(group, ORANGE, 0, 0.7, 0.38, 0.11, 0.04, 0.02)
}

// The camera, in its operator's space. ahead: the tripod's axis.
function cameraRig(group, ahead) {
  const y = 1.2
  box(group, CHARCOAL, 0, y, ahead, 0.3, 0.34, 0.6)
  for (const side of [-1, 1]) box(group, TEAL, side * 0.152, y - 0.02, ahead - 0.04, 0.012, 0.13, 0.42)
  bar(group, CHARCOAL, [0, y, ahead + 0.28], [0, y, ahead + 0.56], 0.12, 0.13, 16)
  bar(group, STEEL, [0, y, ahead + 0.44], [0, y, ahead + 0.47], 0.137, 0.137, 16)
  bar(group, CHARCOAL, [0, y, ahead + 0.55], [0, y, ahead + 0.7], 0.15, 0.2, 16)
  bar(group, BLUE_DEEP, [0, y, ahead + 0.7], [0, y, ahead + 0.705], 0.15, 0.15, 16)
  // Handle, tally light and viewfinder.
  bar(group, CHARCOAL, [0, y + 0.29, ahead - 0.2], [0, y + 0.29, ahead + 0.2], 0.026)
  for (const z of [-0.18, 0.18]) bar(group, CHARCOAL, [0, y + 0.16, ahead + z], [0, y + 0.29, ahead + z], 0.022)
  box(group, RED, 0, y + 0.2, ahead + 0.27, 0.09, 0.06, 0.05)
  bar(group, CHARCOAL, [0, y + 0.03, ahead - 0.28], [0, y + 0.03, ahead - 0.39], 0.07, 0.085, 12)
  // Pan bars back to the hands.
  for (const side of [-1, 1]) {
    bar(group, STEEL, [side * 0.12, y - 0.19, ahead - 0.05], [side * 0.3, 0.95, 0.5], 0.018)
    bar(group, CHARCOAL, [side * 0.285, 0.96, 0.54], [side * 0.31, 0.93, 0.43], 0.032)
  }
  box(group, CHARCOAL, 0, y - 0.2, ahead, 0.24, 0.07, 0.3)
}

function tripod(group) {
  const top = 0.94 * CREW_SCALE
  bar(group, STEEL, [0, top - 0.3, 0], [0, top + 0.03, 0], 0.05)
  part(group, new THREE.SphereGeometry(0.09, 12, 8), CHARCOAL, 0, top, 0)
  for (let i = 0; i < 3; i++) {
    const a = REST + (i * Math.PI * 2) / 3
    const foot = (r, y) => [Math.sin(a) * r, y, Math.cos(a) * r]
    bar(group, CHARCOAL, foot(0.05, top - 0.04), foot(0.3, 0.45), 0.036)
    bar(group, STEEL, foot(0.28, 0.48), foot(0.5, 0.02), 0.024)
  }
}

function microphone(group) {
  bar(group, CHARCOAL, [-0.15, 0.8, 0.5], [-0.09, 0.98, 0.53], 0.022, 0.03)
  box(group, TEAL, -0.095, 0.965, 0.528, 0.085, 0.07, 0.085)
  part(group, new THREE.SphereGeometry(0.055, 12, 8), CHARCOAL, -0.078, 1.03, 0.535)
}

function boom(group) {
  const [x0, y0, z] = POLE.back
  const slope = (POLE.front[1] - y0) / (POLE.front[0] - x0)
  const at = (x) => [x, y0 + (x - x0) * slope, z]
  bar(group, CHARCOAL, at(-0.42), at(1.9), 0.02, 0.014)
  // A gray fluffy windshield on the end.
  const tip = at(1.9)
  bar(group, CHARCOAL, tip, [tip[0] + 0.02, tip[1] - 0.12, z], 0.014)
  const fluff = part(group, new THREE.CapsuleGeometry(0.085, 0.3, 4, 12), STEEL, tip[0] + 0.02, tip[1] - 0.16, z, 1, 0)
  fluff.rotation.x = Math.PI / 2
  // The recorder on his hip.
  box(group, CHARCOAL, 0.02, 0.56, 0.36, 0.3, 0.17, 0.12)
  box(group, ORANGE, 0.02, 0.6, 0.425, 0.2, 0.04, 0.01)
}

function clipboard(group) {
  const board = new THREE.Group()
  board.position.set(0.04, 0.78, 0.52)
  board.rotation.x = -0.95
  group.add(board)
  box(board, ORANGE, 0, 0, 0, 0.3, 0.38, 0.02)
  box(board, CREAM, 0, -0.01, 0.014, 0.26, 0.32, 0.01)
  box(board, STEEL, 0, 0.17, 0.02, 0.12, 0.04, 0.03)
  bar(group, RED, [-0.11, 0.83, 0.52], [-0.06, 0.93, 0.47], 0.012)
}

// Cases with a monitor on top, between the van and the camera.
function cases(root) {
  const group = new THREE.Group()
  group.position.set(TV_VAN.x + 2.9, LOT_Y, TV_VAN.z - 2.6)
  group.rotation.y = 0.5
  root.add(group)
  const flightCase = (x, y, z, w, h, d) => {
    box(group, CHARCOAL, x, y + h / 2, z, w, h, d)
    for (const at of [0.03, h * 0.62, h - 0.03]) box(group, STEEL, x, y + at, z, w + 0.02, 0.035, d + 0.02)
  }
  flightCase(0, 0, 0, 1, 0.62, 0.6)
  flightCase(-0.1, 0.62, 0.02, 0.7, 0.32, 0.5)
  flightCase(-0.15, 0, -1.05, 0.7, 0.5, 0.6)
  box(group, CHARCOAL, -0.05, 1.23, 0.04, 0.62, 0.42, 0.1)
  box(group, TEAL, -0.05, 1.24, 0.095, 0.54, 0.33, 0.01)
  box(group, CHARCOAL, -0.05, 0.98, 0.04, 0.2, 0.1, 0.16)
}

function cable(root) {
  const y = LOT_Y + 0.02
  const curve = new THREE.CatmullRomCurve3([
    [TV_VAN.x + 1.5, y, TV_VAN.z + 0.9], [TV_VAN.x + 2.6, y, TV_VAN.z + 1.7], [67.9, y, 34], [68.5, y, 32.2], [TRIPOD.x, y, TRIPOD.z],
  ].map((p) => new THREE.Vector3(...p)))
  part(root, new THREE.TubeGeometry(curve, 28, 0.024, 5), CHARCOAL, 0, 0, 0)
}

export function createTvCrew(scene, crowd) {
  const { crew, tvCrew: people } = crowd
  const root = new THREE.Group()
  root.name = 'TvCrew'
  scene.add(root)
  people.forEach((person, i) => {
    const { clip, ...clothes } = PEOPLE[i]
    crew.hire(person)
    crew.dress(person, clothes)
    crew.act(person, clip, speedOf(clip))
  })
  const [operator, reporter, sound, producer] = people

  const still = new THREE.Group()
  still.name = 'TvCrewGear'
  root.add(still)
  const stand = new THREE.Group()
  stand.position.set(TRIPOD.x, LOT_Y, TRIPOD.z)
  still.add(stand)
  tripod(stand)
  const spoken = bodySpace(still, reporter)
  microphone(spoken)
  pass(spoken)
  const heard = bodySpace(still, sound)
  boom(heard)
  headset(heard)
  letters(heard)
  const noted = bodySpace(still, producer)
  clipboard(noted)
  letters(noted)
  cases(still)
  cable(still)
  mergeProp(still)

  // Turns with the operator, round the tripod.
  const pan = new THREE.Group()
  pan.name = 'TvCamera'
  root.add(pan)
  pan.position.set(TRIPOD.x, LOT_Y, TRIPOD.z)
  const worn = bodySpace(pan, { x: 0, y: 0, z: -BEHIND, yaw: 0 })
  cameraRig(worn, BEHIND / CREW_SCALE)
  headset(worn)
  letters(worn)
  mergeProp(pan)

  let yaw = REST
  pan.rotation.y = yaw
  return {
    update(dt, player) {
      if (dt === 0) return
      const dx = player.x - TRIPOD.x
      const dz = player.z - TRIPOD.z
      const films = player.x > FILM_EAST && Math.hypot(dx, dz) < FILM_FROM
      const off = (films ? Math.atan2(dx, dz) : REST) - yaw
      const left = Math.atan2(Math.sin(off), Math.cos(off))
      if (Math.abs(left) < 1e-3) return
      yaw += left * (1 - Math.exp(-PAN * dt))
      pan.rotation.y = yaw
      crew.pose(operator, TRIPOD.x - Math.sin(yaw) * BEHIND, LOT_Y, TRIPOD.z - Math.cos(yaw) * BEHIND, yaw, 0)
    },
  }
}

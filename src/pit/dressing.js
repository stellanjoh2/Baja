// What stands around the pit tents: a workbench at the back of each, and tire stacks, tool chests and machines in the
// gaps between them. Nothing here moves. All of it keeps out of the lane, the boxes and the crew's way to them.
// The tires are the truck's own wheel, all in one draw. The rest is two: paint and wood.
import * as THREE from 'three/webgpu'
import { mergeProp } from '../mergeProp.js'
import { BLUE, BLUE_DEEP, CHARCOAL, CREAM, ORANGE, RED, TEAL } from '../palette.js'
import { framePoint, terrainHeight } from '../track.js'
import { WORLD_GROUPS } from '../vehicle.js'
import { grainUV, woodMaterial } from '../wood.js'
import { BAY_FWD, BAY_LAT, PUMP } from './bays.js'
import { addNitroGlass, GLASS } from './nitro.js'

const STEEL = 0x9a9d9c
// A wheel of the truck (m), as it stands on the truck: radius, and how thick it lies.
const TIRE = 0.564
const THICK = 0.483

// Middles of the gaps between and beside the tents, meters past the finish line. The gaps are 2.8 m wide.
const GAPS = [-18.4, -9.2, 0, 9.2, 18.4]
// Lying stacks: which gap, meters toward the road from the row's middle, meters along the row, how many tires.
const STACKS = [
  [0, 1.1, 0.35, 3],
  [1, 1.2, -0.59, 4], [1, 1.1, 0.59, 3],
  [2, 1.2, -0.59, 3], [2, 1.2, 0.59, 4], [2, 0, -0.1, 2],
  [3, 1.2, -0.59, 4], [3, 1.1, 0.59, 2],
  [4, 1.1, -0.35, 3],
]
// One tire propped against the front of a stack.
const LEANING = [[1, 1.98, 0.5], [3, 1.98, 0.5]]
// How far a propped tire tips back.
const TIP = 0.24

// Everything a truck can bump into: { f, l } in the finish line's frame (bays.js), half sizes along f and l, height.
export const PIT_SOLIDS = []
const solid = (f, x, z, hf, hl, h, round = false) => PIT_SOLIDS.push({ f: f + z, l: BAY_LAT + x, hf, hl, h, round })
for (const [gap, x, z, count] of STACKS) solid(GAPS[gap], x, z, TIRE, TIRE, count * THICK, true)
for (const [gap, x, z] of LEANING) solid(GAPS[gap], x, z, TIRE, 0.36, 1.05)
for (const f of BAY_FWD) {
  solid(f, -2.35, 0, 1.05, 0.38, 1.9)
  solid(f, PUMP.l, PUMP.f, 0.3, 0.3, 1.2, true)
}
const CHESTS = [[1, -0.75, 0.2], [3, -0.75, -0.2], [0, -0.7, -0.3]]
const COMPRESSORS = [[2, -1.6, 0], [4, -0.7, 0.1]]
const DRUMS = [[1, -2.1, -0.4], [1, -2.2, 0.32], [4, -2.1, -0.3]]
const BOTTLES = [[3, -2.2, 0.1], [0, -2.1, 0.3]]
for (const [gap, x, z] of CHESTS) solid(GAPS[gap], x, z, 0.5, 0.3, 1.15)
for (const [gap, x, z] of COMPRESSORS) solid(GAPS[gap], x, z, 0.68, 0.32, 1)
for (const [gap, x, z] of DRUMS) solid(GAPS[gap], x, z, 0.3, 0.3, 0.9, true)
for (const [gap, x, z] of BOTTLES) solid(GAPS[gap], x, z, 0.42, 0.28, 1.5)

const paints = new Map()
function paint(color, roughness = 0.55, metalness = 0.05) {
  const key = `${color},${roughness},${metalness}`
  if (!paints.has(key)) paints.set(key, new THREE.MeshStandardMaterial({ color, roughness, metalness }))
  return paints.get(key)
}

// A corner of the paddock to build in: +x toward the road, +z the way the race goes, 0 on the ground.
function station(root, f, l = BAY_LAT, turn = 0) {
  const at = framePoint(f, l)
  const group = new THREE.Group()
  group.position.set(at.x, terrainHeight(at.x, at.z), at.z)
  group.rotation.y = at.yaw + turn
  root.add(group)
  const add = (geometry, color, x, y, z, ...finish) => {
    const mesh = new THREE.Mesh(geometry, typeof color === 'number' ? paint(color, ...finish) : color)
    mesh.position.set(x, y, z)
    mesh.castShadow = mesh.receiveShadow = true
    group.add(mesh)
    return mesh
  }
  const box = (color, x, y, z, w, h, d, ...finish) => add(new THREE.BoxGeometry(w, h, d), color, x, y, z, ...finish)
  const rod = (color, x, y, z, r, h, ...finish) => add(new THREE.CylinderGeometry(r, r, h, r > 0.1 ? 16 : 8), color, x, y, z, ...finish)
  return { add, box, rod }
}

function workbench(root, f, color) {
  const { add, box, rod } = station(root, f, BAY_LAT - 2.3)
  const timber = (x, y, z, w, h, d) => add(grainUV(new THREE.BoxGeometry(w, h, d)), woodMaterial(), x, y, z)
  timber(0, 0.9, 0, 0.68, 0.08, 2.1)
  timber(0, 0.28, 0, 0.56, 0.05, 1.9)
  for (const x of [-0.27, 0.27]) for (const z of [-0.95, 0.95]) box(CHARCOAL, x, 0.43, z, 0.08, 0.86, 0.08)
  // Tool board, framed in the team's color.
  box(color, -0.36, 1.5, 0, 0.04, 1.1, 2.1)
  box(CREAM, -0.33, 1.5, 0, 0.03, 0.96, 1.96)
  const hang = (z, y, h, w, shade = CHARCOAL) => box(shade, -0.3, y, z, 0.03, h, w, 0.4, 0.4)
  // Wrenches from large to small, a hammer, two screwdrivers and a saw.
  for (let i = 0; i < 5; i++) {
    const z = 0.82 - i * 0.16
    const h = 0.52 - i * 0.06
    hang(z, 1.82 - h / 2, h, 0.045)
    for (const y of [1.82, 1.82 - h]) hang(z, y, 0.09, 0.1)
  }
  hang(-0.1, 1.55, 0.46, 0.05, ORANGE)
  hang(-0.1, 1.8, 0.12, 0.26)
  for (const [z, shade] of [[-0.36, RED], [-0.5, TEAL]]) {
    hang(z, 1.76, 0.18, 0.07, shade)
    hang(z, 1.55, 0.26, 0.025)
  }
  hang(-0.77, 1.62, 0.36, 0.2, STEEL)
  hang(-0.77, 1.83, 0.12, 0.24, ORANGE)
  // On the bench: a toolbox, a vise and some cans.
  box(color, 0.02, 1.07, -0.62, 0.28, 0.24, 0.52)
  box(CHARCOAL, 0.02, 1.2, -0.62, 0.3, 0.04, 0.54)
  box(STEEL, 0.02, 1.29, -0.62, 0.04, 0.04, 0.3, 0.35, 0.6)
  for (const z of [-0.74, -0.5]) box(STEEL, 0.02, 1.25, z, 0.04, 0.08, 0.04, 0.35, 0.6)
  box(BLUE_DEEP, 0.16, 1, 0.62, 0.22, 0.12, 0.2)
  for (const x of [0.09, 0.27]) box(BLUE_DEEP, x, 1.12, 0.62, 0.07, 0.14, 0.24)
  rod(STEEL, 0.38, 1.05, 0.62, 0.025, 0.2, 0.35, 0.6).rotation.z = Math.PI / 2
  for (const [z, shade, h] of [[0.02, RED, 0.2], [0.16, CREAM, 0.16], [0.29, TEAL, 0.22]]) rod(shade, -0.14, 0.94 + h / 2, z, 0.055, h)
  // On the shelf below: a crate and two cans of fuel.
  box(CHARCOAL, 0, 0.44, 0.45, 0.42, 0.26, 0.6)
  for (const z of [-0.25, -0.5]) jerryCan(box, 0, 0.3, z)
}

function jerryCan(box, x, y, z, color = RED) {
  box(color, x, y + 0.2, z, 0.34, 0.4, 0.17)
  box(color, x - 0.02, y + 0.45, z, 0.2, 0.04, 0.05)
  for (const at of [-0.1, 0.06]) box(color, x + at, y + 0.42, z, 0.04, 0.08, 0.05)
  box(CHARCOAL, x + 0.13, y + 0.43, z, 0.07, 0.07, 0.07)
}

function toolChest(root, f, x, z, color, turn) {
  const { box, rod } = station(root, f + z, BAY_LAT + x, turn)
  box(color, 0, 0.6, 0, 0.5, 0.86, 0.94)
  box(CHARCOAL, 0, 1.05, 0, 0.54, 0.05, 0.98)
  let y = 0.94
  for (const h of [0.1, 0.1, 0.14, 0.14, 0.2]) {
    box(CREAM, 0.255, y - h / 2, 0, 0.02, h, 0.84)
    box(STEEL, 0.285, y - 0.03, 0, 0.03, 0.022, 0.6, 0.35, 0.6)
    y -= h + 0.025
  }
  for (const a of [-0.17, 0.17]) for (const b of [-0.38, 0.38]) rod(CHARCOAL, a, 0.09, b, 0.09, 0.05).rotation.x = Math.PI / 2
  rod(STEEL, 0, 0.95, 0.54, 0.025, 0.46, 0.35, 0.6).rotation.z = Math.PI / 2
  // A socket set lies open on top.
  box(RED, -0.05, 1.1, -0.2, 0.26, 0.05, 0.36)
}

function compressor(root, f, x, z) {
  const { add, box, rod } = station(root, f + z, BAY_LAT + x)
  const lay = (mesh) => { mesh.rotation.x = Math.PI / 2 }
  lay(rod(ORANGE, 0, 0.42, 0, 0.24, 0.94))
  for (const end of [-0.47, 0.47]) {
    const cap = add(new THREE.SphereGeometry(0.24, 14, 8), ORANGE, 0, 0.42, end)
    cap.scale.z = 0.45
  }
  for (const side of [-0.2, 0.2]) lay(rod(CHARCOAL, side, 0.15, -0.34, 0.15, 0.07))
  box(CHARCOAL, 0, 0.09, 0.36, 0.3, 0.18, 0.06)
  box(CHARCOAL, 0, 0.69, 0, 0.3, 0.05, 0.8)
  lay(rod(BLUE_DEEP, 0, 0.84, -0.2, 0.13, 0.3))
  box(STEEL, 0, 0.83, 0.2, 0.2, 0.26, 0.22, 0.4, 0.5)
  for (const y of [0.78, 0.84, 0.9]) box(CHARCOAL, 0, y, 0.2, 0.26, 0.02, 0.28)
  rod(CREAM, 0.2, 0.72, 0.44, 0.06, 0.03).rotation.z = Math.PI / 2
  // The coiled air hose.
  const coil = add(new THREE.TorusGeometry(0.19, 0.035, 6, 18), TEAL, 0.27, 0.5, 0)
  coil.rotation.y = Math.PI / 2
}

function drum(root, f, x, z, color) {
  const { rod } = station(root, f + z, BAY_LAT + x)
  rod(color, 0, 0.44, 0, 0.29, 0.88)
  for (const y of [0.02, 0.3, 0.59, 0.87]) rod(color, 0, y, 0, 0.305, 0.035)
  rod(CREAM, 0, 0.445, 0, 0.294, 0.2)
  rod(CHARCOAL, 0.14, 0.89, 0, 0.045, 0.04)
}

// A glass tank of nitro between two smooth caps, with a round pump head. The liquid is in nitro.js, and the hose comes
// out of the ball joint on the side of the head (crew.js).
function nitroPump(root, f) {
  const { add } = station(root, f + PUMP.f, BAY_LAT + PUMP.l)
  // Turned on a lathe: [radius, height] from the bottom up.
  const turned = (color, points, ...finish) => add(new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), 40), color, 0, 0, 0, ...finish)
  const { r, from, to } = GLASS
  turned(CHARCOAL, [[0.27, 0], [0.27, 0.05], [0.262, 0.065], [0.24, 0.07]])
  turned(CREAM, [[0.245, 0.065], [0.248, from], [0.24, from + 0.018], [r, from + 0.022]], 0.35)
  turned(CREAM, [[r, to - 0.022], [0.24, to - 0.018], [0.248, to], [0.24, to + 0.045], [0.205, to + 0.09], [0.15, to + 0.12], [0.085, to + 0.13]], 0.35)
  turned(STEEL, [[0.08, to + 0.12], [0.08, to + 0.16]], 0.3, 0.6)
  turned(CHARCOAL, [[0.08, 1.01], [0.098, 1.02], [0.105, 1.04], [0.105, 1.1], [0.095, 1.125], [0, 1.135]], 0.4)
  turned(BLUE, [[0.055, 1.13], [0.055, 1.15], [0.045, 1.16], [0, 1.16]], 0.35)
  add(new THREE.SphereGeometry(0.078, 24, 16), CHARCOAL, 0.1, 1.07, 0, 0.4)
}

// Two tall bottles on a hand truck.
function bottles(root, f, x, z) {
  const { add, box, rod } = station(root, f + z, BAY_LAT + x)
  for (const [side, color] of [[-0.17, TEAL], [0.17, CREAM]]) {
    rod(color, 0.04, 0.68, side, 0.145, 1.1)
    add(new THREE.SphereGeometry(0.145, 14, 8), color, 0.04, 1.23, side)
    rod(STEEL, 0.04, 1.41, side, 0.035, 0.12, 0.35, 0.6)
    rod(CHARCOAL, 0.04, 1.47, side, 0.06, 0.03)
  }
  box(CHARCOAL, 0.02, 0.11, 0, 0.36, 0.04, 0.68)
  box(CHARCOAL, 0.04, 0.95, 0, 0.32, 0.05, 0.68)
  for (const side of [-0.3, 0.3]) box(CHARCOAL, -0.14, 0.75, side, 0.045, 1.35, 0.045)
  for (const side of [-0.38, 0.38]) rod(CHARCOAL, -0.12, 0.14, side, 0.14, 0.06).rotation.x = Math.PI / 2
}

// colors: one per bay.
export function addPitDressing(world, scene, RAPIER, colors) {
  const root = new THREE.Group()
  root.name = 'PitDressing'
  BAY_FWD.forEach((f, bay) => workbench(root, f, colors[bay]))
  for (const f of BAY_FWD) nitroPump(root, f)
  CHESTS.forEach(([gap, x, z], i) => toolChest(root, GAPS[gap], x, z, [RED, BLUE_DEEP, TEAL][i], [0.12, -0.16, 0.2][i]))
  for (const [gap, x, z] of COMPRESSORS) compressor(root, GAPS[gap], x, z)
  DRUMS.forEach(([gap, x, z], i) => drum(root, GAPS[gap], x, z, [BLUE_DEEP, RED, BLUE_DEEP][i]))
  for (const [gap, x, z] of BOTTLES) bottles(root, GAPS[gap], x, z)
  // Dark cores inside the tires. They cast the shadows, so the detailed wheels don't have to.
  for (const [gap, x, z, count] of STACKS) {
    station(root, GAPS[gap] + z, BAY_LAT + x).rod(CHARCOAL, 0, (count * THICK - 0.14) / 2, 0, 0.5, count * THICK - 0.14, 0.9, 0)
  }
  for (const [gap, x, z] of LEANING) {
    station(root, GAPS[gap] + z, BAY_LAT + x).rod(CHARCOAL, 0, TIRE, 0, 0.5, 0.2, 0.9, 0).rotation.z = Math.PI / 2 + TIP
  }
  scene.add(root)
  mergeProp(root)
  addNitroGlass(scene)

  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  for (const { f, l, hf, hl, h, round } of PIT_SOLIDS) {
    const at = framePoint(f, l)
    const shape = round ? RAPIER.ColliderDesc.cylinder(h / 2, hf) : RAPIER.ColliderDesc.cuboid(hl, h / 2, hf)
    world.createCollider(
      shape
        .setTranslation(at.x, terrainHeight(at.x, at.z) + h / 2, at.z)
        .setRotation({ x: 0, y: Math.sin(at.yaw / 2), z: 0, w: Math.cos(at.yaw / 2) })
        .setFriction(0.5)
        .setCollisionGroups(WORLD_GROUPS),
      body,
    )
  }
}

// wheel: from wheelPart in truck.js, so the spare tires are the same as those on the trucks.
export function addSpareTires(scene, wheel) {
  wheel.geometry.computeBoundingBox()
  const middle = wheel.geometry.boundingBox.getCenter(new THREE.Vector3())
  const total = STACKS.reduce((sum, [, , , count]) => sum + count, 0) + LEANING.length
  const tires = new THREE.InstancedMesh(wheel.geometry, wheel.material, total)
  tires.name = 'SpareTires'
  tires.receiveShadow = true
  const centered = new THREE.Matrix4().makeTranslation(-middle.x, -middle.y, -middle.z)
  const matrix = new THREE.Matrix4()
  const at = new THREE.Vector3()
  const scale = new THREE.Vector3().setScalar(wheel.scale)
  const turn = new THREE.Quaternion()
  const euler = new THREE.Euler(0, 0, 0, 'YZX')
  let n = 0
  const put = (gap, x, z, y, yaw, tilt, spin) => {
    const p = framePoint(GAPS[gap] + z, BAY_LAT + x)
    at.set(p.x, terrainHeight(p.x, p.z) + y, p.z)
    turn.setFromEuler(euler.set(spin, p.yaw + yaw, tilt))
    tires.setMatrixAt(n++, matrix.compose(at, turn, scale).multiply(centered))
  }
  // Nobody stacks tires perfectly: each lies a little off the one below, and turned its own way.
  for (const [gap, x, z, count] of STACKS) {
    for (let i = 0; i < count; i++) {
      put(gap, x + Math.sin(i * 2.4 + z * 9) * 0.018, z + Math.cos(i * 3.1 + x * 7) * 0.018, THICK * (i + 0.5), i * 1.9 + gap, Math.PI / 2, 0)
    }
  }
  for (const [gap, x, z] of LEANING) put(gap, x, z, TIRE, 0, TIP, 0.5 + gap)
  scene.add(tires)
  return tires
}

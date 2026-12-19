import * as THREE from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { WORLD_GROUPS } from './vehicle.js'
import { LOTS, PAVING, RING, SEA_WALL_H, STREET, STREET_W, WALL_H, WALL_T, onBeachfront, onTerrace } from './neighbourhood.js'
import { CHARCOAL, STUCCO, TEAL } from './palette.js'
import { mergeProp } from './mergeProp.js'

// Builds the lots in neighbourhood.js. Swap a named group and leave its parent
// where it is. The lot origin is the pad: local +Z faces the road.

const mats = {
  stucco: new THREE.MeshStandardMaterial({ color: STUCCO, roughness: 0.88, metalness: 0 }),
  trim: new THREE.MeshStandardMaterial({ color: 0x8d5c34, roughness: 0.72, metalness: 0 }),
  shutter: new THREE.MeshStandardMaterial({ color: TEAL, roughness: 0.5, metalness: 0.02 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x1a2328, roughness: 0.25, metalness: 0.04 }),
  lamp: new THREE.MeshStandardMaterial({ color: 0xf0dfb8, roughness: 0.5, metalness: 0 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x6e4a30, roughness: 0.68, metalness: 0 }),
  canopy: new THREE.MeshStandardMaterial({ color: TEAL, roughness: 0.55, metalness: 0 }),
  pole: new THREE.MeshStandardMaterial({ color: CHARCOAL, roughness: 0.6, metalness: 0.15 }),
  soil: new THREE.MeshStandardMaterial({ color: 0x6a5a3e, roughness: 0.96, metalness: 0 }),
  // Asphalt grey. The grade in look.js lifts and cools it, so judge it on screen.
  pave: new THREE.MeshStandardMaterial({ color: 0x827d72, roughness: 0.9, metalness: 0 }),
}

const VILLAS = { azul: casaAzul, palma: casaPalma, sol: casaSol, brisa: casaBrisa, nube: casaNube }

// The solid blocks of each house, without windows or trim. vistas.js builds its far towns from these,
// so the villages across the water share the villas' shapes.
export function villaMassing() {
  return Object.values(VILLAS).map((house) => house().filter((p) => p.col).map(({ x, y, z, w, h, d }) => ({ x, y, z, w, h, d })))
}

const coats = new Map()

function coat(hex, roughness) {
  const key = `${hex}:${roughness}`
  let mat = coats.get(key)
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({ color: hex, roughness, metalness: 0 })
    coats.set(key, mat)
  }
  return mat
}

function tint(parts, stucco, frame) {
  return parts.map((part) => {
    if (part.mat === mats.stucco) return { ...part, mat: stucco }
    if (part.mat === mats.shutter) return { ...part, mat: frame }
    return part
  })
}

// The terrace with its plots and road, and the beach below it. Scenery stays off.
export function nearVillas(x, z, pad = 0) {
  return onTerrace(x, z, pad) || onBeachfront(x, z, pad)
}

function box(mat, w, h, d, x, y, z, col = false) {
  const cast = mat !== mats.glass && mat !== mats.shutter
  return { mat, w, h, d, x, y, z, col, cast }
}

// y is the sill. The wall's street face is the z passed in; the frame sits just proud of it.
function windowFront(x, y, z, w, h) {
  return windowOn(x, y, z, w, h, 1)
}

function windowBack(x, y, z, w, h) {
  return windowOn(x, y, z, w, h, -1)
}

function windowOn(x, y, z, w, h, nz) {
  const parts = [
    box(mats.glass, w, h, 0.1, x, y, z),
    // Plaster surround, filling the gap between the glass and the shutters.
    ...surround(x, y, z + nz * 0.05, w, h, 0.08, 0.16),
    // Sash bars: one upright, one rail above the middle.
    detail(mats.stucco, 0.06, h, 0.06, x, y, z + nz * 0.05),
    detail(mats.stucco, w, 0.06, 0.06, x, y + h * 0.6, z + nz * 0.05),
    detail(mats.trim, w + 0.9, 0.12, 0.26, x, y - 0.2, z + nz * 0.08),
  ]
  const slats = 5
  const pitch = (h + 0.16) / slats
  for (const side of [-1, 1]) {
    const sx = x + side * (w / 2 + 0.22)
    parts.push(box(mats.shutter, 0.28, h + 0.16, 0.1, sx, y - 0.08, z + nz * 0.03))
    for (let i = 0; i < slats; i++) {
      parts.push(detail(mats.shutter, 0.2, pitch * 0.62, 0.05, sx, y - 0.08 + (i + 0.19) * pitch, z + nz * 0.1))
    }
  }
  return parts
}

// Small relief on a face. Too fine for the shadow map, so it casts nothing.
function detail(mat, w, h, d, x, y, z) {
  return { ...box(mat, w, h, d, x, y, z), cast: false }
}

// Jambs and a head around an opening that faces along Z.
function surround(x, y, z, w, h, t, d) {
  return [
    detail(mats.stucco, t, h + t, d, x - (w + t) / 2, y, z),
    detail(mats.stucco, t, h + t, d, x + (w + t) / 2, y, z),
    detail(mats.stucco, w, t, d, x, y + h, z),
  ]
}

// Sectional garage door: four leaves with raised panels, the top one glazed, in a
// plaster surround with a lamp on each side. z is the wall face.
function garage(x, z, w, h) {
  const rows = 4
  const cols = 4
  const leaf = h / rows
  const bay = (w - 0.16) / cols
  const parts = [
    box(mats.glass, w, h, 0.06, x, 0, z + 0.02),
    ...surround(x, 0, z + 0.1, w, h, 0.2, 0.28),
    detail(mats.trim, w + 0.7, 0.12, 0.42, x, h + 0.2, z + 0.16),
    detail(mats.pole, 0.5, 0.06, 0.08, x, leaf * 0.9, z + 0.18),
  ]
  for (let r = 0; r < rows; r++) {
    parts.push(box(mats.wood, w, leaf - 0.05, 0.12, x, r * leaf + 0.025, z + 0.06))
    for (let c = 0; c < cols; c++) {
      const px = x + (c - (cols - 1) / 2) * bay
      const mat = r === rows - 1 ? mats.glass : mats.wood
      parts.push(detail(mat, bay - 0.2, leaf - 0.28, 0.05, px, r * leaf + 0.14, z + 0.13))
    }
  }
  for (const side of [-1, 1]) {
    const lx = x + side * (w / 2 + 0.4)
    parts.push(detail(mats.pole, 0.16, 0.36, 0.2, lx, 2.05, z + 0.1))
    parts.push(detail(mats.lamp, 0.12, 0.22, 0.06, lx, 2.11, z + 0.2))
  }
  return parts
}

// Roof edge: the coping, with a plaster drip course tucked under it.
function cap(x, y, z, w, d) {
  return [
    box(mats.trim, w, 0.4, d, x, y - 0.16, z),
    detail(mats.stucco, w - 0.16, 0.16, d - 0.16, x, y - 0.32, z),
  ]
}

function steps(parts, x, z0, rise, run, n, w) {
  for (let i = 0; i < n; i++) {
    parts.push(box(mats.stucco, w, rise, run, x, i * rise, z0 + (i + 0.5) * run))
  }
}

// The reference house: two-storey block, terrace wing to the west, garage and
// stair on the east, umbrellas on the wing roof.
function casaAzul() {
  const mainZ = 5.5
  const parts = [
    box(mats.stucco, 13.5, 7.8, 11, 3, 0, 0, true),
    box(mats.stucco, 9, 3.6, 9.5, -7.8, 0, 0.3, true),
    ...cap(3, 7.8, 0, 13.9, 11.4),
    ...cap(-7.8, 3.6, 0.3, 9.4, 9.9),
    ...garage(6.4, mainZ, 3.8, 3.1),
    ...windowFront(0.2, 4.55, mainZ + 0.02, 1.15, 1.45),
    ...windowFront(2.5, 4.55, mainZ + 0.02, 1.15, 1.45),
    ...windowFront(-0.2, 1.15, mainZ + 0.02, 1.15, 1.55),
    ...windowBack(1.2, 1.15, -5.52, 1.15, 1.5),
    ...windowBack(4.6, 4.5, -5.52, 1.15, 1.4),
    ...windowBack(-7.8, 1.0, -4.48, 1.15, 1.45),
    box(mats.glass, 0.12, 2.05, 0.95, 9.82, 3.74, 4.2),
  ]
  // Loggia under the terrace wing, three dark openings toward the street.
  for (const x of [-11, -8.5, -6]) {
    parts.push(box(mats.glass, 1.45, 2.35, 0.35, x, 0, 4.95), ...surround(x, 0, 5.1, 1.45, 2.35, 0.14, 0.24))
  }
  steps(parts, 10.6, 1.2, 0.44, 0.4, 8, 1.35)
  parts.push(box(mats.stucco, 1.7, 0.22, 1.8, 10.4, 3.52, 4.45))
  return parts
}

function casaPalma() {
  const front = 5
  const parts = [
    box(mats.stucco, 8.5, 7.2, 10, 0, 0, 0, true),
    box(mats.stucco, 7.2, 3.4, 7, -7.2, 0, 0.6, true),
    box(mats.stucco, 7.2, 3.4, 7, 7.2, 0, 0.6, true),
    box(mats.stucco, 4.2, 10.4, 4.2, -5.2, 0, -3.6, true),
    ...cap(0, 7.2, 0, 8.9, 10.4),
    ...cap(-7.2, 3.4, 0.6, 7.55, 7.4),
    ...cap(7.2, 3.4, 0.6, 7.55, 7.4),
    ...cap(-5.2, 10.4, -3.6, 4.55, 4.55),
    ...windowFront(-1.5, 4.2, front + 0.02, 1.05, 1.35),
    ...windowFront(1.5, 4.2, front + 0.02, 1.05, 1.35),
    ...windowFront(-7.2, 1.05, 0.6 + 3.5 + 0.02, 1.05, 1.4),
    ...windowFront(7.2, 1.05, 0.6 + 3.5 + 0.02, 1.05, 1.4),
    // The drive ends here.
    ...garage(0, front, 3.6, 2.9),
    ...windowBack(-1.5, 4.15, -5.02, 1.05, 1.3),
    ...windowBack(1.5, 1.1, -5.02, 1.15, 1.5),
  ]
  return parts
}

// Long house with a west tower and a low wing toward the sea.
function casaBrisa() {
  const front = 4.2
  const parts = [
    box(mats.stucco, 12.5, 7.2, 8.2, 1.2, 0, 0, true),
    box(mats.stucco, 4.2, 10.2, 4.2, -7.6, 0, -0.6, true),
    box(mats.stucco, 8.4, 3.4, 4, 1.6, 0, -4.8, true),
    ...cap(1.2, 7.2, 0, 12.9, 8.6),
    ...cap(-7.6, 10.2, -0.6, 4.55, 4.55),
    ...cap(1.6, 3.4, -4.8, 8.8, 4.4),
    ...garage(5.2, front, 3.4, 2.8),
    ...windowFront(-1.2, 4.3, front + 0.02, 1.1, 1.4),
    ...windowFront(1.6, 4.3, front + 0.02, 1.1, 1.4),
    ...windowFront(1.6, 1.05, front + 0.02, 1.15, 1.5),
    ...windowBack(1.4, 1.05, -6.82, 1.1, 1.35),
    ...windowBack(-7.6, 6.3, -2.72, 0.9, 1.15),
  ]
  return parts
}

// Two wings and a street wall, open in the middle for the drive.
function casaNube() {
  const face = 7
  const parts = [
    box(mats.stucco, 5.6, 7.6, 11, -5.4, 0, 0.2, true),
    box(mats.stucco, 5.6, 4.2, 9.5, 5.4, 0, -0.8, true),
    box(mats.stucco, 6, 3.2, 3.2, -5, 0, 5.4, true),
    box(mats.stucco, 6, 3.2, 3.2, 5, 0, 5.4, true),
    ...cap(-5.4, 7.6, 0.2, 6, 11.4),
    ...cap(5.4, 4.2, -0.8, 6, 9.9),
    ...cap(-5, 3.2, 5.4, 6.4, 3.55),
    ...cap(5, 3.2, 5.4, 6.4, 3.55),
    ...windowFront(-6.2, 4.4, face + 0.02, 1.05, 1.3),
    ...windowFront(-3.8, 1.05, face + 0.02, 1.05, 1.4),
    ...windowFront(3.8, 1.05, face + 0.02, 1.05, 1.35),
    ...windowFront(6.2, 1.05, face + 0.02, 1.05, 1.35),
    ...windowBack(-5.4, 1.1, -5.32, 1.1, 1.4),
    ...windowBack(-5.4, 4.3, -5.32, 1.05, 1.2),
    ...windowBack(5.4, 1.05, -5.57, 1.1, 1.35),
  ]
  return parts
}

// Courtyard house. The street wall has a gate the truck could pass.
function casaSol() {
  const face = 7.6
  const parts = [
    box(mats.stucco, 5.2, 7, 12, -5.4, 0, 0, true),
    box(mats.stucco, 5.2, 6.2, 12, 5.4, 0, -0.3, true),
    box(mats.stucco, 5.5, 3.3, 2.8, -4.6, 0, 6.2, true),
    box(mats.stucco, 5.5, 3.3, 2.8, 4.6, 0, 6.2, true),
    ...cap(-5.4, 7, 0, 5.6, 12.4),
    ...cap(5.4, 6.2, -0.3, 5.6, 12.4),
    ...cap(-4.6, 3.3, 6.2, 5.85, 3.15),
    ...cap(4.6, 3.3, 6.2, 5.85, 3.15),
    ...windowFront(-5.6, 1.05, face + 0.02, 1.05, 1.35),
    ...windowFront(-3.2, 1.05, face + 0.02, 1.05, 1.35),
    ...windowFront(3.2, 1.05, face + 0.02, 1.05, 1.35),
    ...windowFront(5.8, 1.05, face + 0.02, 1.05, 1.35),
    ...windowFront(-5.4, 4.15, 6 + 0.02, 1.05, 1.3),
    ...windowFront(5.4, 3.7, 5.7 + 0.02, 1.05, 1.25),
    ...windowBack(-5.4, 1.1, -6.02, 1.1, 1.45),
    ...windowBack(-5.4, 4.15, -6.02, 1.05, 1.25),
    ...windowBack(5.4, 1.05, -6.32, 1.1, 1.4),
    ...windowBack(5.4, 3.55, -6.32, 1.05, 1.2),
  ]
  return parts
}

function umbrella(group, x, y, z) {
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.15, 6), mats.pole)
  pole.position.set(x, y + 1.05, z)
  pole.castShadow = false
  pole.receiveShadow = true
  group.add(pole)
  const canopy = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 0.08, 12), mats.canopy)
  canopy.position.set(x, y + 2.15, z)
  canopy.castShadow = true
  canopy.receiveShadow = true
  group.add(canopy)
}

// A low plinth grounds every block on the lawn.
function plinths(parts) {
  return parts.filter((p) => p.col).map((p) => detail(p.mat, p.w + 0.12, 0.35, p.d + 0.12, p.x, 0, p.z))
}

function addHouse(world, parent, RAPIER, name, parts, worldX, worldY, worldZ) {
  const group = new THREE.Group()
  group.name = name
  // One mesh per material, split by whether it casts a shadow.
  const bins = new Map()
  for (const p of [...parts, ...plinths(parts)]) {
    const key = `${p.mat.uuid}:${p.cast}`
    if (!bins.has(key)) bins.set(key, { mat: p.mat, cast: p.cast, boxes: [] })
    bins.get(key).boxes.push(new THREE.BoxGeometry(p.w, p.h, p.d).translate(p.x, p.y + p.h / 2, p.z))
    if (!p.col) continue
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(worldX + p.x, worldY + p.y + p.h / 2, worldZ + p.z),
    )
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(p.w / 2, p.h / 2, p.d / 2).setCollisionGroups(WORLD_GROUPS),
      body,
    )
  }
  for (const { mat, cast, boxes } of bins.values()) {
    const mesh = new THREE.Mesh(mergeGeometries(boxes), mat)
    for (const g of boxes) g.dispose()
    mesh.castShadow = cast
    mesh.receiveShadow = true
    group.add(mesh)
  }
  parent.add(group)
  return group
}

function addGarden(parent, lot) {
  const group = new THREE.Group()
  group.name = `Garden_${lot.id}`
  for (const bed of lot.beds) {
    const soil = new THREE.Mesh(new THREE.BoxGeometry(bed.w, 0.06, bed.d), mats.soil)
    soil.position.set(bed.x, 0.02, bed.z)
    soil.receiveShadow = true
    group.add(soil)
  }
  parent.add(group)
}

const PAVE_T = 0.1
// Slab top over the level ground. High enough not to shimmer against it from the air.
const PAVE_TOP = 0.07

function slab(x0, x1, z0, z1) {
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, PAVE_T, z1 - z0), mats.pave)
  mesh.position.set((x0 + x1) / 2, PAVE_TOP - PAVE_T / 2, (z0 + z1) / 2)
  mesh.receiveShadow = true
  return mesh
}

// One slab from the house, through the gate, to the near edge of the street.
function addDrive(parent, lot) {
  const { x, w, toZ } = lot.drive
  const group = new THREE.Group()
  group.name = `Pavement_${lot.id}`
  group.add(slab(x - w / 2, x + w / 2, toZ, STREET.z - STREET_W / 2 - lot.z))
  parent.add(group)
}

function roundRect(path, { x0, x1, z0, z1, r }) {
  // The shape lies in XY and is turned flat, so its Y is -Z.
  path.moveTo(x0 + r, -z1)
  path.lineTo(x1 - r, -z1)
  path.absarc(x1 - r, -z1 + r, r, -Math.PI / 2, 0)
  path.lineTo(x1, -z0 - r)
  path.absarc(x1 - r, -z0 - r, r, 0, Math.PI / 2)
  path.lineTo(x0 + r, -z0)
  path.absarc(x0 + r, -z0 - r, r, Math.PI / 2, Math.PI)
  path.lineTo(x0, -z1 + r)
  path.absarc(x0 + r, -z1 + r, r, Math.PI, Math.PI * 1.5)
  return path
}

function ringRoad() {
  const shape = roundRect(new THREE.Shape(), RING.outer)
  shape.holes.push(roundRect(new THREE.Path(), RING.inner))
  const geometry = new THREE.ExtrudeGeometry(shape, { depth: PAVE_T, bevelEnabled: false, curveSegments: 14 })
  geometry.rotateX(-Math.PI / 2)
  const mesh = new THREE.Mesh(geometry, mats.pave)
  mesh.position.y = PAVE_TOP - PAVE_T
  mesh.receiveShadow = true
  return mesh
}

function addStreet(parent) {
  const ring = new THREE.Group()
  ring.name = 'Pavement_Ring'
  ring.position.y = LOTS[0].y
  ring.add(ringRoad())
  parent.add(ring)
  for (const p of PAVING) {
    const group = new THREE.Group()
    group.name = p.name
    group.position.y = LOTS[0].y
    group.add(slab(p.x0, p.x1, p.z0, p.z1))
    parent.add(group)
  }
}

function subtractRange(span, cuts) {
  let parts = [span]
  for (const cut of cuts) {
    const next = []
    for (const [a, b] of parts) {
      if (cut[1] <= a || cut[0] >= b) {
        next.push([a, b])
        continue
      }
      if (cut[0] > a + 0.05) next.push([a, cut[0]])
      if (cut[1] < b - 0.05) next.push([cut[1], b])
    }
    parts = next
  }
  return parts.filter(([a, b]) => b - a > 0.35)
}

function addWallRun(parent, world, RAPIER, name, segments, originX, originY, originZ, stucco) {
  if (!segments.length) return
  const group = new THREE.Group()
  group.name = name
  for (const seg of segments) {
    const alongX = seg.along === 'x'
    const w = alongX ? seg.length : WALL_T
    const d = alongX ? WALL_T : seg.length
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, seg.h, d), stucco)
    mesh.position.set(seg.x, seg.base + seg.h / 2, seg.z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
    const coping = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.14, d + 0.08), mats.trim)
    coping.position.set(seg.x, seg.base + seg.h + 0.07, seg.z)
    coping.castShadow = true
    group.add(coping)
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(
        originX + seg.x,
        originY + seg.base + seg.h / 2,
        originZ + seg.z,
      ),
    )
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(w / 2, seg.h / 2, d / 2).setCollisionGroups(WORLD_GROUPS),
      body,
    )
  }
  parent.add(group)
}

function lotWalls(parent, world, RAPIER, lot, y, stucco) {
  // The front and sea walls own the corners; the side walls fit between them.
  const gap0 = lot.drive.x - lot.drive.w / 2 - 0.2
  const gap1 = lot.drive.x + lot.drive.w / 2 + 0.2
  const front = []
  for (const [a, b] of subtractRange([-lot.hx, lot.hx], [[gap0, gap1]])) {
    front.push({ along: 'x', x: (a + b) / 2, z: lot.hz - WALL_T / 2, length: b - a, h: WALL_H, base: 0 })
  }
  addWallRun(parent, world, RAPIER, `Wall_${lot.id}_front`, front, lot.x, y, lot.z, stucco)
  addWallRun(parent, world, RAPIER, `Wall_${lot.id}_sea`, [
    { along: 'x', x: 0, z: -lot.hz + WALL_T / 2, length: lot.hx * 2, h: SEA_WALL_H, base: 0 },
  ], lot.x, y, lot.z, stucco)
  for (const [sign, side] of [[-1, 'west'], [1, 'east']]) {
    const segments = [{
      along: 'z',
      x: sign * (lot.hx - WALL_T / 2),
      z: 0,
      length: lot.hz * 2 - WALL_T * 2,
      h: WALL_H,
      base: 0,
    }]
    addWallRun(parent, world, RAPIER, `Wall_${lot.id}_${side}`, segments, lot.x, y, lot.z, stucco)
  }
}

export function addVillas(world, scene, RAPIER) {
  const neighbourhood = new THREE.Group()
  neighbourhood.name = 'Neighbourhood'
  scene.add(neighbourhood)

  for (const lot of LOTS) {
    const y = lot.y
    const lotGroup = new THREE.Group()
    lotGroup.name = `Lot_${lot.id}`
    lotGroup.userData.placeable = true
    lotGroup.position.set(lot.x, y, lot.z)
    neighbourhood.add(lotGroup)

    const stucco = coat(lot.paint, 0.88)
    const villa = addHouse(
      world, lotGroup, RAPIER, `PlaceholderVilla_${lot.id}`,
      tint(VILLAS[lot.villa](), stucco, coat(lot.frame, 0.5)),
      lot.x, y, lot.z + lot.house.z,
    )
    villa.position.z = lot.house.z
    if (lot.villa === 'azul') {
      umbrella(villa, -10.2, 3.84, 0.6)
      umbrella(villa, -6.4, 3.84, -1.1)
    }
    if (lot.villa === 'brisa') umbrella(villa, 1.6, 3.4, -4.6)
    addGarden(lotGroup, lot)
    addDrive(lotGroup, lot)
    lotWalls(lotGroup, world, RAPIER, lot, y, stucco)
    mergeProp(lotGroup)
  }

  addStreet(neighbourhood)
}

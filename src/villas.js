import * as THREE from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { WORLD_GROUPS } from './vehicle.js'
import { LOTS, PAVING, RING, SEA_WALL_H, STREET, STREET_W, WALL_H, WALL_T, onBeachfront, onTerrace } from './neighbourhood.js'
import { CHARCOAL, STUCCO, TEAL } from './palette.js'
import { mergeProp } from './mergeProp.js'
import { concretePaintMaterial, concreteUV, paintVertices } from './concrete.js'
import { grainUV, woodMaterial } from './wood.js'
import { roof, tileMaterial } from './roofs.js'

// Builds the lots in neighbourhood.js. Swap a named group and leave its parent
// where it is. The lot origin is the pad: local +Z faces the road.

const mats = {
  stucco: new THREE.MeshStandardMaterial({ color: STUCCO, roughness: 0.88, metalness: 0 }),
  trim: new THREE.MeshStandardMaterial({ color: 0x8d5c34, roughness: 0.72, metalness: 0 }),
  shutter: new THREE.MeshStandardMaterial({ color: TEAL, roughness: 0.5, metalness: 0.02 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x1a2328, roughness: 0.25, metalness: 0.04 }),
  lamp: new THREE.MeshStandardMaterial({ color: 0xf0dfb8, roughness: 0.5, metalness: 0 }),
  wood: woodMaterial(),
  tiles: tileMaterial(),
  gutter: new THREE.MeshStandardMaterial({ color: 0x2c241c, roughness: 0.55, metalness: 0.1 }),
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

const WALLS = 'VillaWalls'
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

// Walls get the painted concrete. The fine plaster relief round windows and doors keeps the plain paint,
// which shares a draw with the rest of the trim.
function tint(parts, walls, relief, frame) {
  return parts.map((part) => {
    if (part.mat === mats.stucco) return { ...part, mat: part.cast ? walls : relief }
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

const ROOF_MATS = { tiles: mats.tiles, soffit: mats.stucco, gable: mats.stucco, gutter: mats.gutter, rake: mats.gutter, rafter: mats.wood }

// A tile roof from roofs.js, painted like the house. Gutters and rafters are too fine to cast a shadow.
function tiled(spec) {
  return roof(spec).map(({ kind, ...part }) => ({ ...part, mat: ROOF_MATS[kind], col: false, cast: kind !== 'gutter' && kind !== 'rafter' }))
}

// A flat deck to walk on, behind a low wall with a coping.
function terrace(x0, x1, z0, z1, y, walls = 'nsew') {
  const t = 0.24
  const h = 0.62
  const parts = [detail(mats.pave, x1 - x0, 0.06, z1 - z0, (x0 + x1) / 2, y - 0.01, (z0 + z1) / 2)]
  const run = (w, d, x, z) => parts.push(
    box(mats.stucco, w, h, d, x, y, z),
    box(mats.trim, w + 0.1, 0.1, d + 0.1, x, y + h, z),
  )
  // The walls along X own the corners.
  const inset = (key) => (walls.includes(key) ? t : 0)
  if (walls.includes('n')) run(x1 - x0, t, (x0 + x1) / 2, z0 + t / 2)
  if (walls.includes('s')) run(x1 - x0, t, (x0 + x1) / 2, z1 - t / 2)
  const depth = z1 - z0 - inset('n') - inset('s') - 0.1
  const midZ = (z0 + inset('n') + z1 - inset('s')) / 2
  if (walls.includes('w')) run(t, depth, x0 + t / 2, midZ)
  if (walls.includes('e')) run(t, depth, x1 - t / 2, midZ)
  return parts
}

// Tiled canopy over a garage door, on two timber brackets. z is the wall face.
function awning(x, z, w, y, tint) {
  const parts = tiled({ x, y, z: z + 0.05, w, d: 0.1, over: 0.95, sides: { n: 'wall' }, tint })
  for (const side of [-1, 1]) {
    parts.push(
      detail(mats.wood, 0.14, 0.75, 0.14, x + side * (w / 2 + 0.2), y - 0.87, z + 0.07),
      detail(mats.wood, 0.14, 0.14, 0.75, x + side * (w / 2 + 0.2), y - 0.25, z + 0.4),
    )
  }
  return parts
}

// foot sinks into the roof, top is where its own little roof sits.
function chimney(x, z, foot, top, tint) {
  return [
    box(mats.stucco, 0.95, top - foot, 0.95, x, foot, z),
    detail(mats.trim, 1.1, 0.12, 1.1, x, top - 0.5, z),
    ...[-1, 1].flatMap((side) => [
      detail(mats.glass, 0.5, 0.24, 0.04, x, top - 0.35, z + side * 0.48),
      detail(mats.glass, 0.04, 0.24, 0.5, x + side * 0.48, top - 0.35, z),
    ]),
    ...tiled({ x, y: top, z, w: 0.95, d: 0.95, over: 0.14, rafters: false, tint }),
  ]
}

// Small dark opening high on a wall that faces along Z, for gables and towers.
function vent(x, y, z, w, h, nz = 1) {
  return [
    detail(mats.glass, w, h, 0.06, x, y, z),
    ...surround(x, y, z + nz * 0.04, w, h, 0.1, 0.12),
    detail(mats.trim, w + 0.36, 0.1, 0.2, x, y - 0.1, z + nz * 0.06),
  ]
}

function steps(parts, x, z0, rise, run, n, w) {
  for (let i = 0; i < n; i++) {
    parts.push(box(mats.stucco, w, rise, run, x, i * rise, z0 + (i + 0.5) * run))
  }
}

// The reference house: two-storey block with a lookout on top, terrace wing to the west, garage
// and stair on the east. A lean-to roof covers the loggia, with an open terrace behind it.
function casaAzul(tint) {
  const mainZ = 5.5
  const parts = [
    box(mats.stucco, 13.5, 7.8, 11, 3, 0, 0, true),
    box(mats.stucco, 9, 3.6, 9.5, -7.8, 0, 0.3, true),
    ...tiled({ x: 3, y: 7.8, z: 0, w: 13.5, d: 11, tint }),
    // The lookout stands through the ridge.
    box(mats.stucco, 4.6, 3.5, 4.4, 5.4, 7.8, 0),
    ...tiled({ x: 5.4, y: 11.3, z: 0, w: 4.6, d: 4.4, over: 0.5, tint }),
    ...[-1, 1].flatMap((side) => [4.2, 5.4, 6.6].flatMap((x) => vent(x, 10.05, side * 2.21, 0.62, 0.85, side))),
    ...chimney(-1.2, -2.4, 8.2, 11.1, tint),
    // Loggia roof, up against the terrace wall.
    ...tiled({ x: -7.8, y: 3.6, z: 3.7, w: 9, d: 2.7, sides: { n: 'wall', w: 'gable', e: 'wall' }, tint }),
    box(mats.stucco, 8.55, 1.55, 0.3, -8.025, 3.58, 2.2),
    box(mats.trim, 8.65, 0.12, 0.44, -8.025, 5.13, 2.2),
    ...terrace(-12.3, -3.75, -4.45, 2.05, 3.6, 'nw'),
    ...awning(6.4, mainZ, 4.6, 3.75, tint),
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

// Gabled house between two low wings, with a tower at the back.
function casaPalma(tint) {
  const front = 5
  const parts = [
    box(mats.stucco, 8.5, 7.2, 10, 0, 0, 0, true),
    box(mats.stucco, 7.2, 3.4, 7, -7.2, 0, 0.6, true),
    box(mats.stucco, 7.2, 3.4, 7, 7.2, 0, 0.6, true),
    box(mats.stucco, 4.2, 10.4, 4.2, -5.2, 0, -3.6, true),
    ...tiled({ x: 0, y: 7.2, z: 0, w: 8.5, d: 10, over: 0.55, sides: { s: 'gable' }, tint }),
    ...vent(0, 7.35, front + 0.02, 0.7, 0.8),
    ...tiled({ x: -7.2, y: 3.4, z: 0.6, w: 7.2, d: 7, sides: { e: 'wall' }, tint }),
    ...tiled({ x: 7.2, y: 3.4, z: 0.6, w: 7.2, d: 7, sides: { w: 'wall' }, tint }),
    ...tiled({ x: -5.2, y: 10.4, z: -3.6, w: 4.2, d: 4.2, over: 0.5, tint }),
    ...[-5.9, -4.5].flatMap((x) => [...vent(x, 8.9, -1.48, 0.6, 0.95), ...vent(x, 8.9, -5.72, 0.6, 0.95, -1)]),
    ...chimney(2.3, -2.2, 7.6, 9.9, tint),
    ...awning(0, front, 4.4, 3.5, tint),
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

// Long house with a west tower, a bay over the garage and a low terrace wing toward the sea.
function casaBrisa(tint) {
  const front = 4.2
  const parts = [
    box(mats.stucco, 12.5, 7.2, 8.2, 1.2, 0, 0, true),
    box(mats.stucco, 4.2, 10.2, 4.2, -7.6, 0, -0.6, true),
    box(mats.stucco, 8.4, 3.4, 4, 1.6, 0, -4.8, true),
    ...tiled({ x: 1.2, y: 7.2, z: 0, w: 12.5, d: 8.2, tint }),
    ...tiled({ x: -7.6, y: 10.2, z: -0.6, w: 4.2, d: 4.2, over: 0.5, tint }),
    ...[-8.3, -6.9].flatMap((x) => [...vent(x, 8.7, 1.52, 0.6, 0.95), ...vent(x, 8.7, -2.72, 0.6, 0.95, -1)]),
    // The bay hangs over the garage. Its saddle roof runs back into the main one.
    box(mats.stucco, 3.9, 3.5, 0.9, 5.15, 3.7, front + 0.45),
    ...tiled({ x: 5.15, y: 7.2, z: 2.55, w: 3.9, d: 5.1, over: 0.5, sides: { n: 'wall', s: 'gable' }, tint }),
    ...windowFront(5.15, 4.75, front + 0.92, 1.15, 1.4),
    ...[-1.5, -0.5, 0.5, 1.5].map((dx) => detail(mats.wood, 0.16, 0.22, 0.85, 5.15 + dx, 3.48, front + 0.42)),
    ...chimney(-1.6, -1.6, 7.8, 10.2, tint),
    ...terrace(-2.6, 5.8, -6.8, -4.1, 3.4, 'nwe'),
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
function casaNube(tint) {
  const face = 7
  const parts = [
    box(mats.stucco, 5.6, 7.6, 11, -5.4, 0, 0.2, true),
    box(mats.stucco, 5.6, 4.2, 9.5, 5.4, 0, -0.8, true),
    box(mats.stucco, 6, 3.2, 3.2, -5, 0, 5.4, true),
    box(mats.stucco, 6, 3.2, 3.2, 5, 0, 5.4, true),
    ...tiled({ x: -5.4, y: 7.6, z: 0.2, w: 5.6, d: 11, tint }),
    ...tiled({ x: 5.4, y: 4.2, z: -0.8, w: 5.6, d: 9.5, sides: { n: 'gable' }, tint }),
    ...tiled({ x: -5, y: 3.2, z: 5.4, w: 6, d: 3.2, over: 0.45, tint }),
    ...tiled({ x: 5, y: 3.2, z: 5.4, w: 6, d: 3.2, over: 0.45, tint }),
    ...chimney(-6.4, -1.8, 8, 10.2, tint),
    ...windowFront(-6.4, 4.75, 5.72, 1.05, 1.3),
    ...windowFront(-4.4, 4.75, 5.72, 1.05, 1.3),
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
function casaSol(tint) {
  const face = 7.6
  const parts = [
    box(mats.stucco, 5.2, 7, 12, -5.4, 0, 0, true),
    box(mats.stucco, 5.2, 6.2, 12, 5.4, 0, -0.3, true),
    box(mats.stucco, 5.5, 3.3, 2.8, -4.6, 0, 6.2, true),
    box(mats.stucco, 5.5, 3.3, 2.8, 4.6, 0, 6.2, true),
    ...tiled({ x: -5.4, y: 7, z: 0, w: 5.2, d: 12, sides: { s: 'gable' }, tint }),
    ...vent(-5.4, 7.1, 6.02, 0.55, 0.6),
    ...tiled({ x: 5.4, y: 6.2, z: -0.3, w: 5.2, d: 12, tint }),
    ...tiled({ x: -4.6, y: 3.3, z: 6.2, w: 5.5, d: 2.8, over: 0.45, tint }),
    ...tiled({ x: 4.6, y: 3.3, z: 6.2, w: 5.5, d: 2.8, over: 0.45, tint }),
    ...chimney(6.2, -2.4, 6.6, 8.8, tint),
    ...windowFront(-5.6, 1.05, face + 0.02, 1.05, 1.35),
    ...windowFront(-3.2, 1.05, face + 0.02, 1.05, 1.35),
    ...windowFront(3.2, 1.05, face + 0.02, 1.05, 1.35),
    ...windowFront(5.8, 1.05, face + 0.02, 1.05, 1.35),
    ...windowFront(-5.4, 4.6, 6 + 0.02, 1.05, 1.3),
    ...windowFront(5.4, 4.5, 5.7 + 0.02, 1.05, 1.1),
    ...windowBack(-5.4, 1.1, -6.02, 1.1, 1.45),
    ...windowBack(-5.4, 4.15, -6.02, 1.05, 1.25),
    ...windowBack(5.4, 1.05, -6.32, 1.1, 1.4),
    ...windowBack(5.4, 3.55, -6.32, 1.05, 1.2),
  ]
  return parts
}

// A low plinth grounds every block on the lawn.
function plinths(parts) {
  return parts.filter((p) => p.col).map((p) => box(p.mat, p.w + 0.12, 0.35, p.d + 0.12, p.x, 0, p.z))
}

function addHouse(world, parent, RAPIER, name, parts, worldX, worldY, worldZ, paint) {
  const group = new THREE.Group()
  group.name = name
  // One mesh per material, split by whether it casts a shadow.
  const bins = new Map()
  for (const p of [...parts, ...plinths(parts)]) {
    const key = `${p.mat.uuid}:${p.cast}`
    if (!bins.has(key)) bins.set(key, { mat: p.mat, cast: p.cast, boxes: [] })
    const block = p.geo?.() ?? new THREE.BoxGeometry(p.w, p.h, p.d).translate(p.x, p.y + p.h / 2, p.z)
    bins.get(key).boxes.push(p.mat === mats.wood ? grainUV(block) : p.mat.name === WALLS ? paintVertices(concreteUV(block), paint) : block)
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

function addWallRun(parent, world, RAPIER, name, segments, originX, originY, originZ, stucco, paint) {
  if (!segments.length) return
  const group = new THREE.Group()
  group.name = name
  for (const seg of segments) {
    const alongX = seg.along === 'x'
    const w = alongX ? seg.length : WALL_T
    const d = alongX ? WALL_T : seg.length
    const mesh = new THREE.Mesh(paintVertices(concreteUV(new THREE.BoxGeometry(w, seg.h, d), seg.x, seg.base + seg.h / 2, seg.z), paint), stucco)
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
  const run = (name, segments) => addWallRun(parent, world, RAPIER, name, segments, lot.x, y, lot.z, stucco, lot.paint)
  // The front and sea walls own the corners; the side walls fit between them.
  const gap0 = lot.drive.x - lot.drive.w / 2 - 0.2
  const gap1 = lot.drive.x + lot.drive.w / 2 + 0.2
  const front = []
  for (const [a, b] of subtractRange([-lot.hx, lot.hx], [[gap0, gap1]])) {
    front.push({ along: 'x', x: (a + b) / 2, z: lot.hz - WALL_T / 2, length: b - a, h: WALL_H, base: 0 })
  }
  run(`Wall_${lot.id}_front`, front)
  run(`Wall_${lot.id}_sea`, [
    { along: 'x', x: 0, z: -lot.hz + WALL_T / 2, length: lot.hx * 2, h: SEA_WALL_H, base: 0 },
  ])
  for (const [sign, side] of [[-1, 'west'], [1, 'east']]) {
    const segments = [{
      along: 'z',
      x: sign * (lot.hx - WALL_T / 2),
      z: 0,
      length: lot.hz * 2 - WALL_T * 2,
      h: WALL_H,
      base: 0,
    }]
    run(`Wall_${lot.id}_${side}`, segments)
  }
}

// The highest roof of each house { x, z, top }, for the helicopter to clear.
export function villaTops() {
  return LOTS.map((lot) => {
    const peak = VILLAS[lot.villa]().filter((p) => p.w > 2 && p.d > 2).reduce((a, b) => (b.y + b.h > a.y + a.h ? b : a))
    // Its tiles rise this much over the walls.
    return { x: lot.x + peak.x, z: lot.z + lot.house.z + peak.z, top: lot.y + peak.y + peak.h + 1.6 }
  })
}

export function addVillas(world, scene, RAPIER) {
  const neighbourhood = new THREE.Group()
  neighbourhood.name = 'Neighbourhood'
  scene.add(neighbourhood)
  // Every lot's walls wear this one material; each wall carries its lot's paint per vertex.
  const stucco = concretePaintMaterial(WALLS, 0.88)

  for (const lot of LOTS) {
    const y = lot.y
    const lotGroup = new THREE.Group()
    // Not placeable: the lots are merged together below, so a lot no longer moves on its own.
    lotGroup.name = `Lot_${lot.id}`
    lotGroup.position.set(lot.x, y, lot.z)
    neighbourhood.add(lotGroup)

    const villa = addHouse(
      world, lotGroup, RAPIER, `PlaceholderVilla_${lot.id}`,
      tint(VILLAS[lot.villa](lot.roof), stucco, coat(lot.paint, 0.88), coat(lot.frame, 0.5)),
      lot.x, y, lot.z + lot.house.z, lot.paint,
    )
    villa.position.z = lot.house.z
    addGarden(lotGroup, lot)
    addDrive(lotGroup, lot)
    lotWalls(lotGroup, world, RAPIER, lot, y, stucco)
  }

  addStreet(neighbourhood)
  // The whole row at once: walls, tiles, wood and each kind of paint are one draw for all five
  // lots and the street, not one per lot. The row is seen together from the lane.
  mergeProp(neighbourhood)
}

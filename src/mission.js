import * as THREE from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { loadTexture } from './loaders.js'
import { WORLD_GROUPS } from './vehicle.js'
import { mergeProp } from './mergeProp.js'
import { concreteMaterial, concreteUV } from './concrete.js'
import { MISSION, MISSION_LOT, MISSION_SLAB } from './missionSite.js'
import { CHARCOAL, CREAM, ORANGE_FADED, STUCCO } from './palette.js'
import { roof, tileMaterial } from './roofs.js'
import { grainUV, woodMaterial } from './wood.js'

// A stylized Misión de Nuestra Señora de Loreto: a plain stone front with a curved gable, and a bell
// tower on its east corner, two open storeys under a clock dome. One stone throughout, with white trim.
//
// Local metres from missionSite.js: +X east, +Z the front. y = 0 is the church floor, FLOOR over the
// level ground. Everything merges to one draw per material, and no part moves.
const FLOOR = 0.6
const STONE = 0xd9b49c
// The same stone a shade deeper, for the tower's panels.
const STONE_DEEP = 0x8c7567
const TRIM = STUCCO
const DARK = 0x1a2328
const GUTTER = 0x2c241c
const ASPHALT = 0x56514c
const BRONZE = 0x4a3a2c
// Meters per repeat of the stone texture.
const REPEAT = 4.2

// Middle of the front and its door, and the tower's axis.
const FRONT_X = -3.1
const FRONT_Z = 13.4
const TOWER = { x: 5.1, z: 10.2 }

function stoneMaterial() {
  const load = (kind) => {
    const map = loadTexture(`/textures/mission/walls_${kind}.ktx2`)
    map.wrapS = map.wrapT = THREE.RepeatWrapping
    map.anisotropy = 8
    return map
  }
  const map = load('color')
  map.colorSpace = THREE.SRGBColorSpace
  const mat = new THREE.MeshStandardMaterial({ map, normalMap: load('normal'), roughness: 0.92, metalness: 0, vertexColors: true })
  mat.name = 'MissionStone'
  return mat
}

// The concrete under everything: one box. No collider: the level ground carries, and no truck gets here.
function concreteSlab() {
  const { x0, x1, z0, z1 } = MISSION_SLAB
  return concreteUV(new THREE.BoxGeometry(x1 - x0, 0.4, z1 - z0).translate((x0 + x1) / 2, 0.07 - 0.2 - FLOOR, (z0 + z1) / 2))
}

// An opening with a round head, standing on y.
function arch(path, x, y, w, h) {
  const r = w / 2
  path.moveTo(x - r, y)
  path.lineTo(x + r, y)
  path.lineTo(x + r, y + h - r)
  path.absarc(x, y + h - r, r, 0, Math.PI, false)
  path.lineTo(x - r, y)
  return path
}

function extrude(shape, depth) {
  return new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 7 })
}

// Flat panel, w wide and h high from y = 0, its back on z = 0, with round-headed openings cut out.
function panel(w, h, openings, depth) {
  const shape = new THREE.Shape([[-w / 2, 0], [w / 2, 0], [w / 2, h], [-w / 2, h]].map(([x, y]) => new THREE.Vector2(x, y)))
  for (const o of openings) shape.holes.push(arch(new THREE.Path(), o.x, o.y, o.w, o.h))
  return extrude(shape, depth)
}

// Moulding round an opening.
function archTrim(x, y, w, h, band, depth) {
  const shape = arch(new THREE.Shape(), x, y, w + band * 2, h + band)
  shape.holes.push(arch(new THREE.Path(), x, y, w, h))
  return extrude(shape, depth)
}

// Top edge of the front, left to right: shoulders, a scroll up each side, and a round head.
function gableLine() {
  const half = [[-5.2, 9], [-4.1, 9]]
  for (let i = 1; i <= 6; i++) {
    const a = (i / 6) * (Math.PI / 2)
    half.push([-4.1 + 2 * Math.sin(a), 10.7 - 1.7 * Math.cos(a)])
  }
  half.push([-1.9, 10.7])
  for (let i = 0; i < 6; i++) {
    const a = Math.PI - (i / 6) * (Math.PI / 2)
    half.push([1.9 * Math.cos(a), 11 + 1.9 * Math.sin(a)])
  }
  return [...half, [0, 12.9], ...half.map(([x, y]) => [-x, y]).reverse()]
}

function build() {
  const bins = { stone: [], tiles: [], wood: [] }
  const paints = new Map()
  const solids = []

  const add = (color, geometry, x = 0, y = 0, z = 0) => {
    geometry.translate(x, y, z)
    if (!paints.has(color)) paints.set(color, [])
    const flat = geometry.index ? geometry.toNonIndexed() : geometry
    flat.deleteAttribute('uv')
    paints.get(color).push(flat)
  }
  // Stone is laid from the world axes, so the courses run on from wall to wall.
  const stone = (color, geometry, x = 0, y = 0, z = 0) => {
    const g = geometry.index ? geometry.toNonIndexed() : geometry
    g.translate(x, y, z)
    const { position, normal } = g.attributes
    const uv = new Float32Array(position.count * 2)
    const paint = new Float32Array(position.count * 3)
    const tint = new THREE.Color(color)
    for (let i = 0; i < position.count; i++) {
      const nx = normal.getX(i)
      const ny = normal.getY(i)
      const nz = normal.getZ(i)
      const [px, py, pz] = [position.getX(i), position.getY(i), position.getZ(i)]
      if (Math.abs(ny) > 0.75) uv.set([px / REPEAT, -pz / REPEAT], i * 2)
      else if (Math.abs(nx) > Math.abs(nz)) uv.set([(-Math.sign(nx) * pz) / REPEAT, py / REPEAT], i * 2)
      else uv.set([(Math.sign(nz) * px) / REPEAT, py / REPEAT], i * 2)
      tint.toArray(paint, i * 3)
    }
    g.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
    g.setAttribute('color', new THREE.BufferAttribute(paint, 3))
    bins.stone.push(g)
  }
  // Boxes by their edges in x and z, standing on y0.
  const box = (put, color, x0, x1, y0, y1, z0, z1) => put(color, new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0), (x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)
  const block = (color, ...edges) => box(stone, color, ...edges)
  const slab = (color, ...edges) => box(add, color, ...edges)
  const solid = (x0, x1, y0, y1, z0, z1) => solids.push([x0, x1, y0, y1, z0, z1])
  const timber = (x0, x1, y0, y1, z0, z1) => bins.wood.push(grainUV(new THREE.BoxGeometry(x1 - x0, y1 - y0, z1 - z0).translate((x0 + x1) / 2, (y0 + y1) / 2, (z0 + z1) / 2)))
  const tiled = (spec, wall = STONE) => {
    for (const p of roof({ tint: 0xeedfcc, ...spec })) {
      const geometry = p.geo?.() ?? new THREE.BoxGeometry(p.w, p.h, p.d).translate(p.x, p.y + p.h / 2, p.z)
      if (p.kind === 'tiles') bins.tiles.push(geometry)
      else if (p.kind === 'rafter') bins.wood.push(grainUV(geometry))
      else if (p.kind === 'gable' && wall === STONE) stone(wall, geometry)
      else add(p.kind === 'gable' || p.kind === 'soffit' ? wall : GUTTER, geometry)
    }
  }
  const cross = (x, y, z, size, color) => {
    slab(color, x - size * 0.07, x + size * 0.07, y, y + size, z - size * 0.07, z + size * 0.07)
    slab(color, x - size * 0.33, x + size * 0.33, y + size * 0.58, y + size * 0.72, z - size * 0.065, z + size * 0.065)
  }
  const urn = (x, y, z) => add(TRIM, new THREE.LatheGeometry(
    [[0, 0], [0.22, 0], [0.12, 0.16], [0.3, 0.42], [0.24, 0.66], [0.07, 0.78], [0.1, 0.92], [0, 1.02]].map(([r, h]) => new THREE.Vector2(r, h)), 8), x, y, z)

  // Platform the church stands on, with steps down to the square.
  block(STONE, -8.9, 8.8, -4, 0, -15, 16.6)
  for (let i = 1; i <= 2; i++) block(STONE, -9.4 + i * 0.2, 3.2 - i * 0.2, -1.5, -i * 0.2, 16.6, 16.6 + i * 0.45)

  // Nave, apse and the east aisle.
  block(STONE, -8, 2, 0, 8, -11, 12.5)
  tiled({ x: -3, y: 8, z: 0.75, w: 10, d: 23.5, over: 0.55, sides: { s: 'wall', n: 'gable' } })
  block(STONE, -6, 0, 0, 5.6, -14.4, -11)
  tiled({ x: -3, y: 5.6, z: -12.7, w: 6, d: 3.4, over: 0.5, sides: { s: 'wall' } })
  block(STONE, 2, 7.9, 0, 4.6, -8, 7.2)
  tiled({ x: 4.95, y: 4.6, z: -0.4, w: 5.9, d: 15.2, over: 0.5, sides: { w: 'wall', s: 'wall', n: 'gable' } })
  solid(-8.3, 2, 0, 9, -11, FRONT_Z)
  solid(-6, 0, 0, 6, -14.4, -11)
  solid(2, 7.9, 0, 5.5, -8, 7)

  // Buttresses and deep windows along the sides. Where the annex leans on, the wall is bare.
  for (const z of [-10.2, -5.6, -1]) {
    block(STONE, -8.9, -8, 0, 5.4, z - 0.55, z + 0.55)
    slab(TRIM, -9, -7.95, 5.4, 5.58, z - 0.65, z + 0.65)
  }
  const sideWindow = (x, z, y, out) => {
    slab(DARK, Math.min(x, x + out * 0.04), Math.max(x, x + out * 0.04), y, y + 1.7, z - 0.5, z + 0.5)
    const trim = archTrim(0, 0, 1, 1.7, 0.22, 0.16)
    add(TRIM, trim.rotateY((out * Math.PI) / 2), x, y, z)
  }
  for (const z of [-7.9, -3.3]) sideWindow(-8, z, 4.6, -1)
  for (const z of [-5.6, -1.6, 2.4]) sideWindow(7.9, z, 1.7, 1)

  // The front: one thick wall under the curved gable.
  const line = gableLine()
  const face = new THREE.Shape([[-5.2, 0], [5.2, 0], ...line.slice().reverse()].map(([x, y]) => new THREE.Vector2(x, y)))
  const DOOR = { w: 2.6, h: 4.2 }
  face.holes.push(arch(new THREE.Path(), 0, 0.02, DOOR.w, DOOR.h))
  face.holes.push(arch(new THREE.Path(), 0, 9.75, 1.5, 2.3))
  stone(STONE, extrude(face, 1), FRONT_X, 0, FRONT_Z - 1)
  // Coping along the top edge, in short straight lengths.
  for (let i = 1; i < line.length; i++) {
    const [x0, y0] = line[i - 1]
    const [x1, y1] = line[i]
    const length = Math.hypot(x1 - x0, y1 - y0)
    if (length < 0.02) continue
    const bar = new THREE.BoxGeometry(length + 0.1, 0.22, 1.35).rotateZ(Math.atan2(y1 - y0, x1 - x0))
    add(TRIM, bar, FRONT_X + (x0 + x1) / 2, (y0 + y1) / 2 + 0.06, FRONT_Z - 0.5)
  }
  for (const side of [-1, 1]) urn(FRONT_X + side * 4.65, 9.15, FRONT_Z - 0.5)
  cross(FRONT_X, 12.95, FRONT_Z - 0.5, 1.7, CREAM)
  // Niche with its figure, behind the round head.
  slab(STONE, FRONT_X - 0.9, FRONT_X + 0.9, 9.5, 12.2, FRONT_Z - 0.98, FRONT_Z - 0.7)
  add(CREAM, new THREE.CylinderGeometry(0.14, 0.42, 1.25, 8), FRONT_X, 10.4, FRONT_Z - 0.4)
  add(CREAM, new THREE.SphereGeometry(0.2, 8, 6), FRONT_X, 11.2, FRONT_Z - 0.4)
  add(TRIM, archTrim(0, 0, 1.5, 2.3, 0.2, 0.14), FRONT_X, 9.75, FRONT_Z)
  slab(TRIM, FRONT_X - 1.35, FRONT_X + 1.35, 9.5, 9.75, FRONT_Z, FRONT_Z + 0.35)
  // Portal: plank doors in a moulded arch, between pilasters under a cornice.
  slab(DARK, FRONT_X - 1.4, FRONT_X + 1.4, 0, 4.4, FRONT_Z - 0.95, FRONT_Z - 0.75)
  for (const side of [-1, 1]) {
    for (let k = 0; k < 3; k++) {
      const x = FRONT_X + side * (0.23 + k * 0.42)
      timber(x - 0.2, x + 0.2, 0, 2.85, FRONT_Z - 0.75, FRONT_Z - 0.62)
    }
    for (const y of [0.5, 2.2]) {
      const x = FRONT_X + side * 0.65
      timber(x - 0.6, x + 0.6, y, y + 0.2, FRONT_Z - 0.62, FRONT_Z - 0.55)
    }
    const px = FRONT_X + side * 2.15
    slab(TRIM, px - 0.3, px + 0.3, 0, 4.75, FRONT_Z, FRONT_Z + 0.3)
    slab(TRIM, px - 0.4, px + 0.4, 0, 0.45, FRONT_Z, FRONT_Z + 0.42)
  }
  timber(FRONT_X - 1.3, FRONT_X + 1.3, 2.85, 3.05, FRONT_Z - 0.78, FRONT_Z - 0.55)
  add(TRIM, archTrim(0, 0, DOOR.w, DOOR.h, 0.3, 0.16), FRONT_X, 0, FRONT_Z)
  slab(TRIM, FRONT_X - 2.55, FRONT_X + 2.55, 4.75, 5.1, FRONT_Z, FRONT_Z + 0.36)
  slab(TRIM, FRONT_X - 2.8, FRONT_X + 2.8, 5.1, 5.35, FRONT_Z, FRONT_Z + 0.55)
  // Windows with turned bars: one over the door, small ones either side.
  const barred = (x, y, w, h) => {
    slab(DARK, x - w / 2, x + w / 2, y, y + h, FRONT_Z - 0.05, FRONT_Z + 0.03)
    for (const side of [-1, 1]) slab(TRIM, x + side * (w / 2 + 0.13) - 0.13, x + side * (w / 2 + 0.13) + 0.13, y - 0.2, y + h + 0.2, FRONT_Z, FRONT_Z + 0.18)
    slab(TRIM, x - w / 2, x + w / 2, y - 0.2, y, FRONT_Z, FRONT_Z + 0.18)
    slab(TRIM, x - w / 2, x + w / 2, y + h, y + h + 0.2, FRONT_Z, FRONT_Z + 0.18)
    const bars = Math.round(w / 0.26)
    for (let i = 0; i < bars; i++) {
      const bx = x + ((i + 0.5) / bars - 0.5) * w
      timber(bx - 0.045, bx + 0.045, y, y + h, FRONT_Z + 0.04, FRONT_Z + 0.13)
    }
  }
  barred(FRONT_X, 6.1, 1.5, 2.1)
  slab(TRIM, FRONT_X - 1.35, FRONT_X + 1.35, 8.4, 8.6, FRONT_Z, FRONT_Z + 0.4)
  barred(TOWER.x + 0.3, 6.1, 0.8, 1.3)
  barred(TOWER.x + 0.3, 2, 0.8, 1.3)

  // Bell tower. The foot carries on from the front wall in the same stone.
  const { x: tx, z: tz } = TOWER
  const square = (put, color, half, y0, y1) => box(put, color, tx - half, tx + half, y0, y1, tz - half, tz + half)
  square(stone, STONE, 3.2, 0, 9.3)
  solid(tx - 3.2, tx + 3.2, 0, 20, tz - 3.2, tz + 3.2)
  square(add, TRIM, 3.4, 9.3, 9.65)
  const storey = (half, y0, h, bells) => {
    const opening = { w: 1.25, h: h * 0.66, y: 0.75 }
    const openings = [-1, 1].map((side) => ({ ...opening, x: side * 0.95 }))
    const wall = half - 0.18
    for (let k = 0; k < 4; k++) {
      const turn = (g, out) => g.translate(0, 0, out).rotateY((k * Math.PI) / 2)
      stone(STONE_DEEP, turn(panel(wall * 2, h, openings, 0.5), wall - 0.5), tx, y0, tz)
      for (const o of openings) add(TRIM, turn(archTrim(o.x, o.y, o.w, o.h, 0.17, 0.14), wall), tx, y0, tz)
      add(TRIM, turn(new THREE.BoxGeometry(wall * 2, 0.16, 0.12).translate(0, 0.62, 0), wall + 0.06), tx, y0, tz)
      // Corner piers between pale quoins.
      const cx = (k === 0 || k === 3 ? 1 : -1) * (half - 0.4)
      const cz = (k < 2 ? 1 : -1) * (half - 0.4)
      stone(STONE, new THREE.BoxGeometry(0.8, h, 0.8), tx + cx, y0 + h / 2, tz + cz)
      for (const [ax, az] of [[1, 1], [1, -1], [-1, 1]]) {
        const qx = cx + Math.sign(cx) * ax * 0.36
        const qz = cz + Math.sign(cz) * az * 0.36
        add(TRIM, new THREE.BoxGeometry(0.2, h, 0.2), tx + qx, y0 + h / 2, tz + qz)
      }
      if (!bells) continue
      for (const o of openings) {
        const bell = new THREE.LatheGeometry([[0, 1], [0.17, 0.95], [0.24, 0.6], [0.3, 0.25], [0.45, 0]].map(([r, y]) => new THREE.Vector2(r, y)).reverse(), 9)
        add(BRONZE, turn(bell.translate(o.x, 0.75 + opening.h * 0.45, 0), wall - 0.3), tx, y0, tz)
        add(DARK, turn(new THREE.BoxGeometry(opening.w, 0.1, 0.1).translate(o.x, 0.75 + opening.h * 0.45 + 1.03, 0), wall - 0.3), tx, y0, tz)
      }
    }
    // Floor and ceiling: the light comes through sideways, not from above.
    square(stone, STONE_DEEP, wall - 0.1, y0, y0 + 0.4)
    square(add, TRIM, half + 0.16, y0 + h, y0 + h + 0.26)
    square(add, TRIM, half + 0.34, y0 + h + 0.26, y0 + h + 0.46)
  }
  storey(3, 9.65, 4.9, true)
  storey(2.8, 15.01, 4.4, false)
  // Railing round the dome.
  const deck = 19.87
  for (let k = 0; k < 4; k++) {
    const side = (g) => add(GUTTER, g.translate(0, 0, 2.95).rotateY((k * Math.PI) / 2), tx, deck, tz)
    side(new THREE.BoxGeometry(5.9, 0.08, 0.08).translate(0, 0.95, 0))
    for (let i = 0; i < 8; i++) side(new THREE.BoxGeometry(0.06, 0.95, 0.06).translate((i / 7.5 - 0.5) * 5.9, 0.475, 0))
  }
  // Drum with a clock to each side, dome with ribs, lantern and cross.
  add(TRIM, new THREE.CylinderGeometry(2.45, 2.5, 1.5, 8).rotateY(Math.PI / 8), tx, deck + 0.75, tz)
  add(TRIM, new THREE.CylinderGeometry(2.62, 2.62, 0.18, 8).rotateY(Math.PI / 8), tx, deck + 1.5, tz)
  add(CREAM, new THREE.SphereGeometry(2.38, 16, 7, 0, Math.PI * 2, 0, Math.PI / 2), tx, deck + 1.55, tz)
  for (let k = 0; k < 8; k++) {
    const rib = new THREE.TorusGeometry(2.4, 0.1, 4, 8, Math.PI / 2).rotateY(Math.PI / 8 + (k * Math.PI) / 4)
    add(TRIM, rib, tx, deck + 1.55, tz)
  }
  for (let k = 0; k < 4; k++) {
    const turn = (g) => g.rotateY((k * Math.PI) / 2)
    const at = [tx, deck + 1.45, tz]
    add(TRIM, turn(new THREE.CylinderGeometry(1.08, 1.08, 0.7, 18).rotateX(Math.PI / 2).translate(0, 0, 2.2)), ...at)
    add(CHARCOAL, turn(new THREE.CylinderGeometry(0.9, 0.9, 0.04, 18).rotateX(Math.PI / 2).translate(0, 0, 2.56)), ...at)
    add(CREAM, turn(new THREE.CylinderGeometry(0.84, 0.84, 0.04, 18).rotateX(Math.PI / 2).translate(0, 0, 2.585)), ...at)
    // Ten past ten.
    for (const [angle, length, width] of [[0.95, 0.42, 0.1], [-1.05, 0.66, 0.07]]) {
      add(CHARCOAL, turn(new THREE.BoxGeometry(width, length, 0.03).translate(0, length / 2, 0).rotateZ(-angle).translate(0, 0, 2.615)), ...at)
    }
  }
  const top = deck + 3.85
  add(TRIM, new THREE.CylinderGeometry(0.62, 0.72, 0.22, 8), tx, top, tz)
  for (let k = 0; k < 4; k++) add(TRIM, new THREE.BoxGeometry(0.14, 0.75, 0.14).translate(0.4, 0.45, 0).rotateY((k * Math.PI) / 2), tx, top, tz)
  add(TRIM, new THREE.SphereGeometry(0.6, 8, 4, 0, Math.PI * 2, 0, Math.PI / 2), tx, top + 0.82, tz)
  cross(tx, top + 1.35, tz, 1.05, CHARCOAL)

  // Low painted house against the west wall.
  slab(ORANGE_FADED, -11.4, -8, -2.4, 3.1, 1.4, 11)
  tiled({ x: -9.7, y: 3.1, z: 6.2, w: 3.4, d: 9.6, over: 0.45, sides: { e: 'wall', n: 'gable', s: 'gable' } }, ORANGE_FADED)
  solid(-11.4, -8, -2, 4, 1.4, 11)
  for (const z of [3.4, 6.2, 9]) {
    slab(DARK, -11.44, -11.38, 0.9, 2.2, z - 0.45, z + 0.45)
    slab(TRIM, -11.55, -11.38, 0.72, 0.9, z - 0.65, z + 0.65)
    for (const side of [-1, 1]) timber(-11.5, -11.4, 0.9, 2.2, z + side * 0.62 - 0.15, z + side * 0.62 + 0.15)
  }
  timber(-10.3, -9.2, -0.6, 1.75, 11, 11.1)
  slab(TRIM, -10.5, -9, 1.75, 1.95, 11, 11.14)

  // Arched gateway off the tower, over the path along the east side. The stone's opening is a little
  // larger than the trim that lines it, so the two never share a face.
  stone(STONE, panel(2.5, 6, [{ x: 0, y: 1, w: 1.6, h: 3.65 }], 0.7), 9.5, -1.6, 10.6)
  add(TRIM, archTrim(0, 0, 1.5, 3.6, 0.2, 0.9), 9.5, -0.6, 10.5)
  slab(TRIM, 8.2, 10.85, 4.4, 4.62, 10.45, 11.45)
  cross(9.5, 4.62, 10.95, 0.9, CREAM)
  for (const x of [8.25, 10.25]) solid(x, x + 0.5, -1, 4.6, 10.6, 11.3)

  // Lamps and benches on the square.
  const ground = -FLOOR
  for (const x of [-8.3, 2.1, 8.1]) {
    const z = x > 8 ? 18 : 24.5
    add(CHARCOAL, new THREE.CylinderGeometry(0.06, 0.1, 4.2, 6), x, ground + 2.1, z)
    add(CHARCOAL, new THREE.CylinderGeometry(0.2, 0.24, 0.4, 6), x, ground + 0.2, z)
    add(CREAM, new THREE.CylinderGeometry(0.24, 0.15, 0.5, 6), x, ground + 4.45, z)
    add(CHARCOAL, new THREE.ConeGeometry(0.32, 0.3, 6), x, ground + 4.85, z)
  }
  const bench = (x, y, z) => {
    timber(x - 0.95, x + 0.95, y + 0.45, y + 0.55, z - 0.25, z + 0.25)
    for (const side of [-1, 1]) slab(TRIM, x + side * 0.7 - 0.12, x + side * 0.7 + 0.12, y, y + 0.45, z - 0.2, z + 0.2)
  }
  for (const x of [4.3, 6.8]) bench(x, ground, 21.25)

  // Parking lot: asphalt with a kerb on three sides, white bay lines and a stop at the head of each bay.
  const { x0, x1, z0, z1, bay, bays } = MISSION_LOT
  const surface = ground + 0.06
  slab(ASPHALT, x0, x1, ground - 0.3, surface, z0, z1)
  slab(STUCCO, x0, x1, ground - 0.3, ground + 0.2, z1, z1 + 0.25)
  slab(STUCCO, x1, x1 + 0.25, ground - 0.3, ground + 0.2, z0, z1 + 0.25)
  slab(STUCCO, x0 - 0.25, x0, ground - 0.3, ground + 0.2, z1 - bay, z1 + 0.25)
  const wide = (x1 - x0) / bays
  for (let i = 0; i < bays; i++) {
    const left = x0 + i * wide
    if (i) slab(CREAM, left - 0.06, left + 0.06, surface - 0.02, surface + 0.012, z1 - bay, z1 - 0.2)
    slab(STUCCO, left + wide / 2 - 0.9, left + wide / 2 + 0.9, surface - 0.02, surface + 0.16, z1 - 0.55, z1 - 0.3)
  }

  return { bins, paints, solids }
}

export function addMission(world, scene, RAPIER) {
  const { bins, paints, solids } = build()
  const group = new THREE.Group()
  group.name = 'Mission'
  group.position.set(MISSION.x, MISSION.y + FLOOR, MISSION.z)
  const mesh = (parts, material) => {
    const o = new THREE.Mesh(mergeGeometries(parts), material)
    o.castShadow = o.receiveShadow = true
    group.add(o)
  }
  mesh(bins.stone, stoneMaterial())
  mesh([concreteSlab()], concreteMaterial('MissionConcrete'))
  mesh(bins.tiles, tileMaterial())
  mesh(bins.wood, woodMaterial())
  for (const [color, parts] of paints) mesh(parts, new THREE.MeshStandardMaterial({ color, roughness: color === DARK ? 0.35 : 0.85, metalness: 0 }))
  scene.add(group)
  mergeProp(group)

  for (const [x0, x1, y0, y1, z0, z1] of solids) {
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(
      MISSION.x + (x0 + x1) / 2, MISSION.y + FLOOR + (y0 + y1) / 2, MISSION.z + (z0 + z1) / 2,
    ))
    world.createCollider(RAPIER.ColliderDesc.cuboid((x1 - x0) / 2, (y1 - y0) / 2, (z1 - z0) / 2).setCollisionGroups(WORLD_GROUPS), body)
  }
  return group
}

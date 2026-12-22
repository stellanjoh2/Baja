import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { DOCK_SCALE, DECK_Y, prepareDock } from './dock.js'
import { prepBeachKit, TINTS } from './beach.js'
import { BEACHFRONT, BEACH_PATHS, TERRACE } from './neighbourhood.js'
import { groundFace, terrainHeight, WATER_LEVEL } from './track.js'
import { BLUE, CHARCOAL, CREAM, MAGENTA, ORANGE, STUCCO, TEAL, YELLOW } from './palette.js'
import { mergeProp } from './mergeProp.js'
import { roof, tileMaterial } from './roofs.js'
import { grainUV, roundGrainUV, woodMaterial } from './wood.js'

// The neighbourhood's beach club. The boardwalk runs along the water parallel to the
// villas, and everything hangs off it, mirrored about casa azul like the plots above:
//
//            steps              steps
//   surf rack  |   fire pit       |   volleyball   boathouse
//   ===========+==================+==============   boardwalk
//      |    |      | social deck |       |
//      boats       | bar, tables |    swimming
//
// Deck pieces come from the dock kit, loungers, umbrellas and the bar from the beach
// kit. The rest is simple joinery, merged by material so it stays a handful of draws.
// All timber wears the deck's own wood, and the steps and the sand path are laid with the
// deck's own boards at the deck's spacing.

const KIT_SCALE = 1.08
const MID = BEACHFRONT.midX
const WALK_Z = BEACHFRONT.walkZ
const RUN = 4 * DOCK_SCALE
// Half a deck piece out to its fascia, so rows and jetties butt up with no water between.
// The lower rub rails tuck under the neighbour.
const HALF = 1.22 * DOCK_SCALE
const ROW = HALF * 2
const POST = 1.36 * DOCK_SCALE

const WALK = { x0: MID - RUN * 5.5, pieces: 11 }
const SOCIAL = { x0: MID - RUN * 1.5, pieces: 3, rows: 2 }
const SOCIAL_X1 = SOCIAL.x0 + SOCIAL.pieces * RUN
const SOCIAL_Z = WALK_Z - HALF - SOCIAL.rows * ROW
// Jetties off the sea side: two for boats in the west, one for swimmers in the east.
const JETTIES = [{ x: MID - 40 }, { x: MID - 24 }, { x: MID + 32 }]
const JETTY_PIECES = 2
const FIRE = { x: MID, z: -173.4 }
const HOUSE = { x: MID + 56, z: -171.5, w: 13, d: 7, h: 3.6 }

// The joinery bin that takes the game's wood instead of a flat colour.
const WOOD = 'Wood'
// Eleven boards to an 8 m deck piece.
const BOARDS = 11
const BOARD_PITCH = RUN / BOARDS
const BOARD_W = 0.333 * DOCK_SCALE
const BOARD_T = 0.12 * DOCK_SCALE

// Berths read by fishingBoat.js. yaw 0 points the bow at the villas.
const SLIP_Z = WALK_Z - HALF - 8.2
export const BOAT_BERTHS = [
  { name: 'FishingBoatVilla', x: JETTIES[0].x - HALF - 5.2, z: WALK_Z - HALF - 15, yaw: Math.PI, length: 24.8, paint: 0 },
  { name: 'DayBoatRed', x: JETTIES[0].x + HALF + 2.5, z: SLIP_Z, yaw: Math.PI, length: 12, paint: 1 },
  { name: 'DayBoatYellow', x: JETTIES[1].x - HALF - 2.5, z: SLIP_Z - 0.6, yaw: Math.PI, length: 12, paint: 2 },
]

function houseFloor() {
  return terrainHeight(HOUSE.x, HOUSE.z + HOUSE.d / 2) + 0.12
}

function ground(x, z) {
  return groundFace(x, z)?.y ?? terrainHeight(x, z)
}

// People for the instanced crowd: round the fire, at the bar and on the deck.
export function beachfrontGuests() {
  const people = []
  const face = (x, z, tx, tz, y) => people.push({ x, y, z, yaw: Math.atan2(tx - x, tz - z) })
  for (const a of [0.35, 1.2, 2.5, 3.6, 5.2]) {
    const x = FIRE.x + Math.cos(a) * 2.5
    const z = FIRE.z + Math.sin(a) * 2.5
    face(x, z, FIRE.x, FIRE.z, terrainHeight(x, z) - 0.04)
  }
  const bar = barSpot()
  for (const dx of [-2.6, 2.5]) face(bar.x + dx, bar.z + 2.3, bar.x, bar.z, DECK_Y)
  face(bar.x, bar.z - 1.3, bar.x, bar.z + 4, DECK_Y)
  for (const t of tables()) {
    face(t.x - 1.75, t.z + 0.3, t.x, t.z, DECK_Y)
    face(t.x + 1.1, t.z - 1.4, t.x, t.z, DECK_Y)
  }
  face(JETTIES[1].x + 0.8, SLIP_Z - 2, JETTIES[1].x - 8, SLIP_Z, DECK_Y)
  face(JETTIES[2].x - 0.9, SLIP_Z + 1, JETTIES[2].x - 8, SLIP_Z, DECK_Y)
  return people
}

function barSpot() {
  return { x: MID, z: SOCIAL_Z + 2.6 }
}

function tables() {
  return [-1, 1].map((side) => ({ x: MID + side * 7.6, z: WALK_Z - HALF - 3.4 }))
}

// Wood for an untransformed part, with a shade of its own like the kit's boards have.
let woodCount = 0
function grain(geometry, around = false) {
  const g = around ? roundGrainUV(geometry) : grainUV(geometry)
  const { uv } = g.attributes
  const shift = (woodCount * 0.37) % 1
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) + shift, uv.getY(i) + shift)
  tintPart(g, 0.82 + ((woodCount * 0.618) % 1) * 0.18)
  woodCount++
  return g
}

function tintPart(geometry, tint) {
  const count = geometry.attributes.position.count
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(count * 3).fill(tint), 3))
}

// The walking boards cut out of the kit's straight deck, each centred, at world size.
function deckBoards(source) {
  let mesh = null
  source.traverse((o) => { if (o.isMesh) mesh ??= o })
  const g = mesh.geometry.toNonIndexed()
  const names = ['position', 'normal', 'uv', 'color']
  const bins = Array.from({ length: BOARDS }, () => Object.fromEntries(names.map((n) => [n, []])))
  const { position } = g.attributes
  const pitch = 4 / BOARDS
  for (let t = 0; t < position.count; t += 3) {
    const at = [t, t + 1, t + 2]
    // Boards are the only parts above the bearers that stop short of the fascia.
    if (at.some((i) => position.getY(i) < -0.121 || Math.abs(position.getX(i)) > 1.1201)) continue
    const z = (position.getZ(t) + position.getZ(t + 1) + position.getZ(t + 2)) / 3
    const k = Math.min(BOARDS - 1, Math.max(0, Math.floor(-z / pitch)))
    // The fascia's inner face shares that edge but runs the length of the deck.
    if (at.some((i) => Math.abs(position.getZ(i) + (k + 0.5) * pitch) > pitch / 2)) continue
    for (const i of at) {
      bins[k].position.push(
        position.getX(i) * DOCK_SCALE,
        position.getY(i) * DOCK_SCALE,
        (position.getZ(i) + (k + 0.5) * pitch) * DOCK_SCALE,
      )
      for (const n of names.slice(1)) {
        const a = g.attributes[n]
        bins[k][n].push(a.getX(i), a.getY(i))
        if (n !== 'uv') bins[k][n].push(a.getZ(i))
      }
    }
  }
  return bins.map((bin) => {
    const board = new THREE.BufferGeometry()
    for (const n of names) board.setAttribute(n, new THREE.Float32BufferAttribute(bin[n], n === 'uv' ? 2 : 3))
    return board
  })
}

// Collects boxes, cylinders and the like per colour, then merges each colour to one mesh.
function joinery(kit) {
  const bins = new Map()
  const dummy = new THREE.Object3D()
  const add = (color, geometry, x, y, z, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => {
    dummy.rotation.order = 'YXZ'
    dummy.position.set(x, y, z)
    dummy.rotation.set(rx, ry, rz)
    dummy.scale.set(sx, sy, sz)
    dummy.updateMatrix()
    const g = geometry.index ? geometry.toNonIndexed() : geometry.clone()
    g.applyMatrix4(dummy.matrix)
    if (!bins.has(color)) bins.set(color, [])
    bins.get(color).push(g)
  }
  const box = (color, w, h, d, x, y, z, rx, ry, rz) => {
    const g = new THREE.BoxGeometry(w, h, d)
    add(color, color === WOOD ? grain(g) : g, x, y, z, rx, ry, rz)
  }
  const round = (color, r0, r1, h, sides, x, y, z, rx, ry, rz) => {
    const g = new THREE.CylinderGeometry(r0, r1, h, sides)
    add(color, color === WOOD ? grain(g, true) : g, x, y, z, rx, ry, rz)
  }
  const boards = deckBoards(kit.getObjectByName('Dock_Straight'))
  let laid = 0
  // One deck board, top face at y, lying across X.
  const board = (x, y, z, rx = 0) => add(WOOD, boards[laid++ % BOARDS], x, y, z, rx)
  // A bar of square section from a to b.
  const beam = (color, a, b, t) => {
    const dx = b[0] - a[0]
    const dy = b[1] - a[1]
    const dz = b[2] - a[2]
    const len = Math.hypot(dx, dy, dz)
    box(color, t, t, len, (a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2,
      -Math.atan2(dy, Math.hypot(dx, dz)), Math.atan2(dx, dz), 0)
  }
  const flush = (parent, name) => {
    for (const [color, list] of bins) {
      const mesh = new THREE.Mesh(
        mergeGeometries(list),
        color === WOOD ? woodMaterial() : new THREE.MeshStandardMaterial({ color, roughness: 0.82, metalness: 0 }),
      )
      mesh.name = name
      mesh.castShadow = true
      mesh.receiveShadow = true
      parent.add(mesh)
    }
  }
  return { add, box, round, beam, board, flush, wood: woodMaterial() }
}

// One InstancedMesh per mesh in the source, so a run of pieces is a single draw.
function stamp(parent, source, spots, name) {
  source.updateMatrixWorld(true)
  const base = source.matrixWorld.clone().invert()
  const dummy = new THREE.Object3D()
  source.traverse((o) => {
    if (!o.isMesh) return
    const local = base.clone().multiply(o.matrixWorld)
    const mesh = new THREE.InstancedMesh(o.geometry, o.material, spots.length)
    mesh.name = name
    spots.forEach((s, i) => {
      dummy.position.set(s.x, s.y, s.z)
      dummy.rotation.set(0, s.yaw ?? 0, 0)
      dummy.scale.setScalar(s.scale ?? 1)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix.clone().multiply(local))
    })
    mesh.computeBoundingSphere()
    mesh.castShadow = true
    mesh.receiveShadow = true
    parent.add(mesh)
  })
}

function deckPlan() {
  const decks = []
  const posts = new Map()
  const deck = (x, z, yaw) => decks.push({ x, y: DECK_Y, z, yaw, scale: DOCK_SCALE })
  const post = (x, z) => posts.set(`${x.toFixed(1)},${z.toFixed(1)}`, { x, y: DECK_Y, z, scale: DOCK_SCALE })
  // Pieces run along local -Z; this yaw turns that east.
  const EAST = -Math.PI / 2

  for (let i = 0; i < WALK.pieces; i++) deck(WALK.x0 + i * RUN, WALK_Z, EAST)
  for (let r = 1; r <= SOCIAL.rows; r++) {
    for (let i = 0; i < SOCIAL.pieces; i++) deck(SOCIAL.x0 + i * RUN, WALK_Z - r * ROW, EAST)
  }
  for (const path of BEACH_PATHS) deck(path.x, BEACHFRONT.spurZ, 0)
  for (const jetty of JETTIES) {
    for (let i = 0; i < JETTY_PIECES; i++) {
      const z = WALK_Z - HALF - i * RUN
      deck(jetty.x, z, 0)
      for (const side of [-1, 1]) post(jetty.x + side * POST, z - RUN)
    }
  }

  // A pile at every joint, except where a deck opens onto the next.
  const landOpen = BEACH_PATHS.map((p) => p.x)
  const seaOpen = JETTIES.map((j) => j.x)
  for (let i = 0; i <= WALK.pieces; i++) {
    const x = WALK.x0 + i * RUN
    if (!landOpen.some((o) => Math.abs(x - o) < HALF)) post(x, WALK_Z + POST)
    const onSocial = x > SOCIAL.x0 - 0.1 && x < SOCIAL_X1 + 0.1
    if (!onSocial && !seaOpen.some((o) => Math.abs(x - o) < HALF)) post(x, WALK_Z - POST)
  }
  for (const x of [...landOpen]) for (const side of [-1, 1]) post(x + side * POST, WALK_Z + POST)
  for (const x of [...seaOpen]) for (const side of [-1, 1]) post(x + side * POST, WALK_Z - POST)
  for (let i = 0; i <= SOCIAL.pieces; i++) post(SOCIAL.x0 + i * RUN, SOCIAL_Z + HALF - POST)
  for (const x of [SOCIAL.x0, SOCIAL_X1]) for (let r = 0; r < SOCIAL.rows; r++) post(x, WALK_Z - HALF - r * ROW)
  return { decks, posts: [...posts.values()] }
}

// Steps from the beach path down the bank, then a path over the sand to the boardwalk. Both
// are laid with deck boards counted back from the deck, so the joints run on unbroken.
function addSteps(j) {
  const half = HALF
  const foot = BEACHFRONT.bankFootZ - 0.4
  const top = TERRACE.z0 + 0.3
  for (const { x } of BEACH_PATHS) {
    const sides = [[], []]
    const rail = [[], []]
    const n = Math.floor((top - BEACHFRONT.spurZ) / BOARD_PITCH)
    for (let i = 0; i < n; i++) {
      const z = BEACHFRONT.spurZ + (i + 0.5) * BOARD_PITCH
      const step = z > foot
      const y = ground(x, z) + (step ? 0.2 : 0.1)
      const lean = step ? 0 : -Math.atan2(ground(x, z + 0.4) - ground(x, z - 0.4), 0.8)
      j.board(x, y, z, lean)
      // The riser is a board on edge under the front of the tread.
      if (step) j.box(WOOD, half * 2 - 0.4, 0.4, 0.1, x, y - BOARD_T - 0.18, z - BOARD_W / 2 + 0.08)
      for (const [k, side] of [-1, 1].entries()) {
        sides[k].push([x + side * (half - 0.1), y - 0.17, z])
        if (!step || (n - 1 - i) % 4) continue
        j.box(WOOD, 0.2, 1.6, 0.2, x + side * (half - 0.1), y + 0.5, z)
        rail[k].push([x + side * (half - 0.1), y + 1.3, z])
      }
    }
    for (const line of rail) for (let i = 1; i < line.length; i++) j.beam(WOOD, line[i - 1], line[i], 0.16)
    for (const line of sides) for (let i = 2; i < line.length; i += 2) j.beam(WOOD, line[i - 2], line[i], 0.2)
  }
}

function addFirePit(parent, j) {
  const y = ground(FIRE.x, FIRE.z)
  const stone = new THREE.IcosahedronGeometry(0.3, 0)
  for (let i = 0; i < 12; i++) {
    const a = (i / 12) * Math.PI * 2
    j.add(0x8d8378, stone, FIRE.x + Math.cos(a) * 1.05, y + 0.12, FIRE.z + Math.sin(a) * 1.05, i, i * 2, 0, 1, 0.85, 1)
  }
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * Math.PI
    j.box(0x4a3020, 0.17, 0.17, 1.3, FIRE.x, y + 0.2 + i * 0.04, FIRE.z, 0.12, a, 0)
  }
  // Log benches on an open ring; the gap faces the sea.
  for (const a of [0.1, Math.PI / 2, Math.PI - 0.1]) {
    const x = FIRE.x + Math.cos(a) * 4
    const z = FIRE.z + Math.sin(a) * 4
    j.round(WOOD, 0.3, 0.3, 3, 10, x, ground(x, z) + 0.28, z, Math.PI / 2, -a, 0)
  }
  const flames = []
  for (const [h, r, color] of [[1.15, 0.42, 0xff5a14], [0.75, 0.26, 0xffc53a]]) {
    const flame = new THREE.Mesh(new THREE.ConeGeometry(r, h, 7).translate(0, h / 2, 0), new THREE.MeshBasicMaterial({ color }))
    flame.name = 'BeachFire'
    flame.position.set(FIRE.x, y + 0.2, FIRE.z)
    parent.add(flame)
    flames.push(flame)
  }
  return flames
}

// Slatted timber roof over the bar, with a teal shade.
function addBarRoof(j) {
  const bar = barSpot()
  const w = 8
  const d = 4.4
  const top = DECK_Y + 3.2
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) j.box(WOOD, 0.22, 3.2, 0.22, bar.x + (sx * w) / 2, DECK_Y + 1.6, bar.z + (sz * d) / 2)
    j.box(WOOD, 0.22, 0.26, d + 1, bar.x + (sx * w) / 2, top, bar.z)
  }
  for (let i = 0; i <= 14; i++) j.box(WOOD, 0.14, 0.14, d + 1, bar.x - w / 2 + (w * i) / 14, top + 0.34, bar.z)
  for (const sz of [-1, 1]) j.box(WOOD, w + 1, 0.22, 0.2, bar.x, top + 0.18, bar.z + (sz * d) / 2)
  j.box(TEAL, w - 1.2, 0.06, d - 0.6, bar.x, top - 0.1, bar.z)
}

function addTables(j) {
  for (const t of tables()) {
    j.round(WOOD, 0.95, 0.95, 0.1, 16, t.x, DECK_Y + 0.82, t.z)
    j.round(WOOD, 0.1, 0.16, 0.8, 8, t.x, DECK_Y + 0.4, t.z)
    for (let i = 0; i < 4; i++) {
      const a = (i / 4) * Math.PI * 2 + 0.7
      j.round(WOOD, 0.26, 0.22, 0.5, 8, t.x + Math.cos(a) * 1.55, DECK_Y + 0.25, t.z + Math.sin(a) * 1.55)
    }
  }
}

// Bulbs on sagging cable, round the social deck.
function addStringLights(parent, j) {
  const xs = [SOCIAL.x0 + 0.7, MID, SOCIAL_X1 - 0.7]
  const north = WALK_Z - HALF - 0.5
  const south = SOCIAL_Z + 0.5
  const top = DECK_Y + 4.6
  const bulbs = []
  const pole = (x, z) => j.box(WOOD, 0.16, 4.8, 0.16, x, DECK_Y + 2.4, z)
  for (const x of xs) {
    pole(x, north)
    if (x !== MID) pole(x, south)
  }
  const string = (a, b) => {
    const n = Math.round(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.95)
    let last = null
    for (let i = 0; i <= n; i++) {
      const t = i / n
      const p = [a[0] + (b[0] - a[0]) * t, top - Math.sin(t * Math.PI) * 0.75, a[1] + (b[1] - a[1]) * t]
      if (last) j.beam(CHARCOAL, last, p, 0.035)
      if (i && i < n) bulbs.push(p)
      last = p
    }
  }
  string([xs[0], north], [xs[1], north])
  string([xs[1], north], [xs[2], north])
  string([xs[0], north], [xs[0], south])
  string([xs[2], north], [xs[2], south])
  string([xs[1], north], [xs[0], south])
  string([xs[1], north], [xs[2], south])
  const mesh = new THREE.InstancedMesh(
    new THREE.IcosahedronGeometry(0.12, 1),
    new THREE.MeshBasicMaterial({ color: 0xffdf9a }),
    bulbs.length,
  )
  mesh.name = 'BeachLights'
  const m = new THREE.Matrix4()
  bulbs.forEach((p, i) => mesh.setMatrixAt(i, m.makeTranslation(p[0], p[1] - 0.14, p[2])))
  mesh.computeBoundingSphere()
  parent.add(mesh)
}

// Boards standing in a rail, and paddleboards laid out on the sand beside it.
function addBoards(j) {
  const x0 = MID - 38
  const z = -172.5
  const colors = [ORANGE, CREAM, TEAL, YELLOW, BLUE, CREAM, MAGENTA]
  const board = new THREE.SphereGeometry(1, 14, 10)
  const y = ground(x0, z)
  for (const h of [0.45, 1.35]) j.box(WOOD, 7, 0.12, 0.14, x0, y + h, z + 0.3)
  for (const x of [-3.4, 0, 3.4]) j.box(WOOD, 0.16, 1.9, 0.16, x0 + x, y + 0.6, z + 0.42)
  colors.forEach((color, i) => {
    const x = x0 - 2.85 + i * 0.95
    j.add(color, board, x, ground(x, z) + 1.12, z, 0.14, 0, 0, 0.3, 1.2, 0.055)
  })
  for (const [i, color] of [CREAM, TEAL, ORANGE].entries()) {
    const x = x0 - 8 - i * 1.5
    j.add(color, board, x, ground(x, z - 1) + 0.12, z - 1, 0.1, 0.12 * (i - 1), 0, 0.42, 0.09, 1.7)
  }
}

function addVolleyball(parent, j) {
  const x = MID + 31
  const z = -173
  const w = 6.4
  const y = ground(x, z)
  for (const side of [-1, 1]) j.box(WOOD, 0.16, 3, 0.16, x + (side * w) / 2, y + 1.3, z)
  for (const h of [1.6, 2.6]) j.box(CREAM, w, 0.08, 0.04, x, y + h, z)
  const points = []
  for (let i = 0; i <= 20; i++) {
    const px = x - w / 2 + (w * i) / 20
    points.push(px, y + 1.6, z, px, y + 2.6, z)
  }
  for (let i = 1; i < 4; i++) points.push(x - w / 2, y + 1.6 + i * 0.25, z, x + w / 2, y + 1.6 + i * 0.25, z)
  const net = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(points, 3)),
    new THREE.LineBasicMaterial({ color: CREAM, transparent: true, opacity: 0.7 }),
  )
  net.name = 'BeachNet'
  parent.add(net)
  const bx = x - 1.7
  const bz = z + 2.1
  j.add(CREAM, new THREE.SphereGeometry(0.2, 12, 8), bx, ground(bx, bz) + 0.2, bz)
}

// Where the jetskis live: villa stucco and a tile roof, shut plank doors, a slip into the water.
function addBoathouse(parent, j) {
  const { x, z, w, d, h } = HOUSE
  const floor = houseFloor()
  const white = STUCCO
  const base = 2.4
  j.box(0x827d72, w, base, d, x, floor - base / 2, z)
  j.box(white, w, h, 0.4, x, floor + h / 2, z + d / 2 - 0.2)
  for (const side of [-1, 1]) j.box(white, 0.4, h, d - 0.4, x + side * (w / 2 - 0.2), floor + h / 2, z - 0.2)
  // Plank doors, boards the width of the deck's and at its spacing, between stucco piers.
  const front = z - d / 2 + 0.2
  const doors = 14
  const opening = doors * BOARD_PITCH
  const pier = (w - opening) / 2
  for (const side of [-1, 1]) j.box(white, pier, h, 0.4, x + (side * (w - pier)) / 2, floor + h / 2, front)
  j.box(white, opening, 0.5, 0.4, x, floor + h - 0.25, front)
  for (let i = 0; i < doors; i++) j.box(WOOD, BOARD_W, h - 0.5, 0.12, x - opening / 2 + (i + 0.5) * BOARD_PITCH, floor + (h - 0.5) / 2, front)
  for (const side of [-1, 1]) {
    for (const y of [0.6, h - 1.1]) j.box(WOOD, opening / 2 - 0.2, 0.22, 0.08, x + (side * opening) / 4, floor + y, front - 0.1)
  }
  j.box(CHARCOAL, opening, h - 0.5, 0.04, x, floor + (h - 0.5) / 2, front + 0.1)
  const paints = { soffit: white, gutter: 0x2c241c, rafter: WOOD }
  for (const p of roof({ x, y: floor + h, z, w, d })) {
    if (p.kind !== 'tiles') {
      j.box(paints[p.kind], p.w, p.h, p.d, p.x, p.y + p.h / 2, p.z)
      continue
    }
    const tiles = new THREE.Mesh(p.geo(), tileMaterial())
    tiles.name = 'BoathouseTiles'
    tiles.castShadow = tiles.receiveShadow = true
    parent.add(tiles)
  }
  const z0 = z - d / 2
  const z1 = z0 - 15
  const y1 = WATER_LEVEL - 0.9
  const len = Math.hypot(z0 - z1, floor - y1)
  j.box(0x827d72, 6, 0.5, len, x, (floor + y1) / 2 - 0.25, (z0 + z1) / 2, -Math.atan2(floor - y1, z0 - z1), 0, 0)
}

// still takes the shades as plain copies; mergeProp bakes them with the joinery and the bar.
function addLoungers(parent, kit, still) {
  const spots = []
  // Two pairs on the sand either side of the fire, one row at the rail of the social deck.
  for (const dx of [-13, -9.6, 9.6, 13]) spots.push({ x: MID + dx, z: -177.4, sand: true })
  for (const dx of [-10, -7.4, 7.4, 10]) spots.push({ x: MID + dx, z: SOCIAL_Z + 1.9 })
  const frames = { ChairAFrame: [], ChairBFrame: [] }
  const shades = TINTS.map(() => [])
  spots.forEach((s, i) => {
    const y = s.sand ? ground(s.x, s.z) + 0.04 : DECK_Y
    frames[i % 2 ? 'ChairBFrame' : 'ChairAFrame'].push({ x: s.x, y, z: s.z, yaw: Math.PI + ((i % 3) - 1) * 0.08, scale: KIT_SCALE })
    if (i % 2) return
    const ux = s.x + 1.5
    const uz = s.z + 0.5
    shades[(i / 2) % TINTS.length].push({ x: ux, y: s.sand ? ground(ux, uz) : DECK_Y, z: uz, scale: KIT_SCALE * 1.35 })
  })
  tables().forEach((t, i) => shades[i + 1].push({ x: t.x, y: DECK_Y, z: t.z, scale: KIT_SCALE * 1.5 }))
  for (const [name, list] of Object.entries(frames)) stamp(parent, kit.getObjectByName(name), list, 'BeachLounger')
  shades.forEach((list, i) => {
    if (!list.length) return
    const umbrella = kit.getObjectByName('Umbrella').clone(true)
    const canopy = umbrella.getObjectByName('Canopy')
    canopy.material = canopy.material.clone()
    canopy.material.color.setHex(TINTS[i])
    // Same transform stamp() gave each instance: the spot, then the kit's parts under the root.
    for (const s of list) {
      const shade = umbrella.clone(true)
      shade.name = 'BeachShade'
      shade.position.set(s.x, s.y, s.z)
      shade.rotation.set(0, s.yaw ?? 0, 0)
      shade.scale.setScalar(s.scale ?? 1)
      still.add(shade)
    }
  })
}

export async function createBeachfront(scene) {
  const loader = new GLTFLoader()
  const [dock, beach] = await Promise.all([loader.loadAsync('/models/dock_kit.glb'), loader.loadAsync('/models/beach_kit.glb')])
  prepareDock(dock.scene)
  prepBeachKit(beach.scene)
  const group = new THREE.Group()
  group.name = 'Beachfront'
  scene.add(group)

  // Everything that never moves and isn't a stamped kit piece: joinery, bar and shades. Merged at
  // the end into one draw per material (wood, front-faced paint, double-sided paint).
  const still = new THREE.Group()
  still.name = 'BeachStill'
  group.add(still)

  const { decks, posts } = deckPlan()
  stamp(group, dock.scene.getObjectByName('Dock_Straight'), decks, 'Boardwalk')
  stamp(group, dock.scene.getObjectByName('Dock_Post'), posts, 'BoardwalkPost')

  const j = joinery(dock.scene)
  addSteps(j)
  addBarRoof(j)
  addTables(j)
  addStringLights(group, j)
  addBoards(j)
  addVolleyball(group, j)
  addBoathouse(group, j)
  const flames = addFirePit(group, j)
  j.flush(still, 'BeachJoinery')

  const bar = beach.scene.getObjectByName('BeachBar').clone(true)
  const at = barSpot()
  bar.position.set(at.x, DECK_Y, at.z)
  const barScale = KIT_SCALE * 1.5
  bar.scale.setScalar(barScale)
  // The counter is a plain box in the kit. It gets the deck's wood too.
  bar.geometry.computeBoundingBox()
  const size = bar.geometry.boundingBox.getSize(new THREE.Vector3())
  const middle = bar.geometry.boundingBox.getCenter(new THREE.Vector3())
  const counter = grain(new THREE.BoxGeometry(size.x * barScale, size.y * barScale, size.z * barScale))
  bar.geometry = counter.scale(1 / barScale, 1 / barScale, 1 / barScale).translate(middle.x, middle.y, middle.z)
  bar.material = j.wood
  still.add(bar)
  addLoungers(group, beach.scene, still)
  mergeProp(still)

  const swimmers = [['SwimmerA', 10, 1.2], ['SwimmerB', 13, 2.7]].map(([name, dx, phase]) => {
    const swimmer = beach.scene.getObjectByName(name).clone(true)
    swimmer.position.set(SOCIAL_X1 + dx - 6, WATER_LEVEL, SOCIAL_Z + 1 - phase)
    swimmer.rotation.y = phase
    swimmer.scale.setScalar(KIT_SCALE)
    group.add(swimmer)
    return { swimmer, phase }
  })

  let time = 0
  return {
    update(dt) {
      time += dt
      for (const { swimmer, phase } of swimmers) swimmer.position.y = WATER_LEVEL + Math.sin(time * 1.5 + phase) * 0.07
      flames.forEach((flame, i) => {
        flame.scale.y = 1 + Math.sin(time * 11 + i * 2) * 0.14 + Math.sin(time * 17.3 + i) * 0.1
        flame.rotation.y = time * (i ? -1.7 : 1.3)
      })
    },
  }
}

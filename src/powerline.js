import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { LOTS, STREET, STREET_W } from './neighbourhood.js'
import { pastReach, pointAtS, terrainHeight, TRACK_LENGTH } from './track.js'
import { aoOff } from './aoMarks.js'
import { mergeProp } from './mergeProp.js'
import { dressWood } from './wood.js'

// scripts/power_line_blender.py. Pole base at the origin, crossarm on local X,
// one conductor mesh running local +Z with the sag in -Y.
const URL = '/models/power_line.glb'
const SPAN = 32
const OUTER_X = 1.45
const OUTER_Y = 10.515
const TOP_Y = 11.77
// Wires end on spools that stick out of both faces of the arm and the pole. `out` is how far along
// local Z, just inside the spool's tip; attach() picks the face that looks at the far pole.
const ARM_OUT = 0.31
const TOP_OUT = 0.355
const WIRES = [
  { x: -OUTER_X, y: OUTER_Y, out: ARM_OUT },
  { x: 0, y: TOP_Y, out: TOP_OUT },
  { x: OUTER_X, y: OUTER_Y, out: ARM_OUT },
]
// One drop, from the shore-side spool, into the street wall.
const DROP = { x: OUTER_X, y: OUTER_Y, out: ARM_OUT }
// Just past the reset line, so a pole stays out of the racing line.
const PAST = 5
// Meters from the finish. The paddock owns the middle of the inland shoulder,
// so a station pushed out behind the tents is dropped and the feeder stops.
const FROM = -120
const TO = 96
const STEP = 24
const SINK = 0.08
const CLEAR = 6.5
// The neighbourhood tap leaves the feeder here, on the open shoulder clear of
// the arch and the pits.
const TAP_WEST = -72

// The trunk carries on from the last villa pole: east of the houses, over the
// start straight, onto the strip between the straight and the chicane's hairpin,
// round the outside of the hairpin so the mission church inside it stands clear
// of wires, back over the road south of the church, out between the chicane's two
// bottom loops and down to the bay dock.
// Hand-placed: every spot stands at least 4 m past the reach and clear of the
// fences, the billboard and the paddock, and the road crossings keep the low wire 5.5 m or more over the road.
// feed: a transformer pole, one for the farm and one at the dock.
// guard: where plants were kept clear for the pole before it moved. Left there so the scatter stays put.
const TRUNK = [
  { x: 72, z: -120 },
  { x: 102, z: -126, guard: { x: 102, z: -120 } },
  { x: 106, z: -96 },
  { x: 81, z: -58 },
  { x: 114, z: -30, guard: { x: 64, z: -12 } },
  { x: 118, z: -2, feed: true, guard: { x: 65, z: 20 } },
  { x: 118, z: 24, guard: { x: 65, z: 20 } },
  { x: 70, z: 55 },
  { x: 84, z: 100 },
  { x: 86, z: 121 },
  { x: 84, z: 142, feed: true },
]

// The west line, from a transformer by the jump back to the village: over the jump's landing, across
// the river on the sea side of the tall bridge, behind the billboard and the palms, over the road
// and the water beside the stone bridge, and along the old roadbed to the pole the villas tap.
// Listed toward the village so every pole's arm faces the same way round as the feeder it joins.
// Hand-placed like the trunk: clear of rocks, palms and the billboard, low wire 5.5 m or more over the road.
const WEST = [
  { x: -40, z: 83, feed: true },
  { x: -70, z: 123 },
  { x: -118, z: 123 },
  { x: -152.5, z: 95 },
  { x: -177, z: 70 },
  { x: -174, z: 34 },
  { x: -130, z: 15 },
  { x: -120, z: -43 },
  { x: -96, z: -58 },
]

function roadPoint(fwd) {
  return pointAtS(fwd < 0 ? TRACK_LENGTH + fwd : fwd)
}

function sunk(x, z) {
  let y = terrainHeight(x, z)
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2
    y = Math.min(y, terrainHeight(x + Math.cos(a) * 0.42, z + Math.sin(a) * 0.42))
  }
  return y - SINK
}

// `side` +1 is the shore (the villas), -1 is inland.
function shoulder(fwd, side) {
  const p = roadPoint(fwd)
  let reach = 17 + PAST
  let x = 0
  let z = 0
  for (let i = 0; i < 6; i++) {
    x = p.x + p.fz * reach * side
    z = p.z - p.fx * reach * side
    const miss = PAST - pastReach(x, z)
    if (Math.abs(miss) < 0.3) break
    reach += miss
  }
  return { x, z, y: sunk(x, z), yaw: p.yaw, fwd, lateral: reach * side }
}

function feederPoles() {
  const spots = []
  for (let fwd = FROM; fwd <= TO + 1e-4; fwd += STEP) {
    const spot = shoulder(fwd, -1)
    // Open shoulder stays near -22. Behind the pits the walk lands near -40.
    if (spot.lateral > -16 || spot.lateral < -34) continue
    if (pastReach(spot.x, spot.z) < 2) continue
    spots.push(spot)
  }
  const runs = []
  let run = []
  for (const spot of spots) {
    const prev = run[run.length - 1]
    const gap = prev && (spot.fwd - prev.fwd > STEP + 8 || Math.abs(spot.lateral - prev.lateral) > 8)
    if (gap) {
      if (run.length > 1) runs.push(run)
      run = []
    }
    run.push(spot)
  }
  if (run.length > 1) runs.push(run)
  return runs
}

function closest(list, fwd) {
  let best = null
  for (const spot of list) {
    if (!best || Math.abs(spot.fwd - fwd) < Math.abs(best.fwd - fwd)) best = spot
  }
  return best
}

// One pole per villa in a straight line along the far kerb of the street, each the
// same step west of its plot's centre and so clear of every gate.
const HOUSE_POLE = { west: 4, kerb: 1.4 }

function housePole(lot) {
  const x = lot.x - HOUSE_POLE.west
  const z = STREET.z + STREET_W / 2 + HOUSE_POLE.kerb
  // The row faces the finish straight, so one yaw keeps every arm pointed at the houses.
  return { x, z, y: sunk(x, z), yaw: roadPoint(0).yaw, fwd: 0, lateral: 0 }
}

function heading(a, b) {
  return Math.atan2(b.x - a.x, b.z - a.z)
}

// Crossarm square to the bisector of the two spans it carries, so a corner
// pole splits the turn instead of facing one span.
function bisect(a, b) {
  return Math.atan2(Math.sin(a) + Math.sin(b), Math.cos(a) + Math.cos(b))
}

function trunkPoles(from) {
  const spots = TRUNK.map((p) => ({ x: p.x, z: p.z, y: sunk(p.x, p.z), yaw: 0, fwd: 0, lateral: 0, feed: !!p.feed, guard: p.guard }))
  const line = [from, ...spots]
  for (let i = 1; i < line.length; i++) {
    const back = heading(line[i - 1], line[i])
    line[i].yaw = i < line.length - 1 ? bisect(back, heading(line[i], line[i + 1])) : back
  }
  return spots
}

function westPoles(to) {
  const spots = WEST.map((p) => ({ x: p.x, z: p.z, y: sunk(p.x, p.z), yaw: 0, fwd: 0, lateral: 0, feed: !!p.feed }))
  const line = [...spots, to]
  for (let i = 0; i < spots.length; i++) {
    const ahead = heading(line[i], line[i + 1])
    line[i].yaw = i ? bisect(heading(line[i - 1], line[i]), ahead) : ahead
  }
  return line
}

function layout() {
  const runs = feederPoles()
  const feeder = runs.flat()
  const west = closest(feeder, TAP_WEST)
  const crossings = []
  const chain = []
  const drops = []
  if (west) {
    const shoreW = shoulder(west.fwd, 1)
    const houses = LOTS.map(housePole)
    chain.push(shoreW)
    chain.push(...houses)
    chain.push(...trunkPoles(houses[houses.length - 1]))
    crossings.push([west, shoreW])
    west.feed = true
    for (let i = 0; i < houses.length; i++) {
      const spot = houses[i]
      const { x, y, z, service } = LOTS[i]
      drops.push({
        from: spot,
        to: { x: x + service.x, y: y + service.y, z: z + service.z },
      })
    }
  }
  return { runs, extra: chain, west: west ? westPoles(west) : [], crossings, drops }
}

let net = null
function network() {
  if (!net) net = layout()
  return net
}

let poleList = null
let guarded = null

function poles() {
  if (poleList) return poleList
  const { runs, extra, west } = network()
  // The west line ends on a feeder pole that is already in the list.
  guarded = [...runs.flat(), ...extra]
  poleList = [...guarded, ...west.slice(0, -1)]
  return poleList
}

// Every pole { x, z, top }, for the helicopter to clear with its wires. The crown insulator stands
// 0.67 above `top`, well inside his 2 m margin.
export function poleTops() {
  return poles().map((p) => ({ x: p.x, z: p.z, top: p.y + TOP_Y }))
}

// Leaves the west line out: its poles were fitted between the plants, and turning spots down near
// them would re-roll every palm and rock placed after. If the scatter changes, recheck their footing.
export function nearPowerLine(x, z, pad = 0) {
  const r = CLEAR + pad
  const r2 = r * r
  poles()
  for (const p of guarded) {
    const { x: px, z: pz } = p.guard ?? p
    const dx = px - x
    const dz = pz - z
    if (dx * dx + dz * dz < r2) return true
  }
  return false
}

function attach(pole, local, toward) {
  const c = Math.cos(pole.yaw)
  const s = Math.sin(pole.yaw)
  const ahead = (toward.x - pole.x) * s + (toward.z - pole.z) * c
  const z = ahead < 0 ? -local.out : local.out
  return {
    x: pole.x + local.x * c + z * s,
    y: pole.y + local.y,
    z: pole.z - local.x * s + z * c,
  }
}

function hang(template, a, b) {
  const dx = b.x - a.x
  const dy = b.y - a.y
  const dz = b.z - a.z
  const horiz = Math.hypot(dx, dz) || 1
  const len = Math.hypot(horiz, dy)
  // Pivot on the midpoint. Pitching from one end swings the baked sag up over a short drop.
  const span = new THREE.Group()
  span.position.set((a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2)
  span.rotation.order = 'YXZ'
  span.rotation.set(-Math.atan2(dy, horiz), Math.atan2(dx, dz), 0)
  const wire = template.clone()
  wire.scale.set(1, 1, len / SPAN)
  wire.position.set(0, 0, -len / 2)
  wire.castShadow = false
  wire.receiveShadow = false
  span.add(wire)
  return span
}

function dress(obj) {
  obj.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = true
    o.receiveShadow = true
  })
}

function addPole(group, plain, feed, spot) {
  const pole = (spot.feed ? feed : plain).clone()
  pole.position.set(spot.x, spot.y, spot.z)
  pole.rotation.y = spot.yaw
  pole.name = spot.feed ? 'PowerFeed' : 'PowerPole'
  group.add(pole)
}

function addSpan(group, wire, a, b, locals) {
  for (const local of locals) group.add(hang(wire, attach(a, local, b), attach(b, local, a)))
}

export async function createPowerLine(scene) {
  const gltf = await new GLTFLoader().loadAsync(URL)
  const plain = gltf.scene.getObjectByName('Pole')
  const feed = gltf.scene.getObjectByName('PoleFeed')
  const wire = gltf.scene.getObjectByName('Wire')
  wire.traverse((o) => { if (o.isMesh) aoOff(o.material) })
  dressWood(gltf.scene, { mapped: true })
  dress(plain)
  dress(feed)

  const group = new THREE.Group()
  group.name = 'PowerLine'
  const { runs, extra, west, crossings, drops } = network()
  for (const spot of poles()) addPole(group, plain, feed, spot)
  for (const run of runs) {
    for (let i = 0; i < run.length - 1; i++) addSpan(group, wire, run[i], run[i + 1], WIRES)
  }
  for (let i = 0; i < extra.length - 1; i++) addSpan(group, wire, extra[i], extra[i + 1], WIRES)
  for (let i = 0; i < west.length - 1; i++) addSpan(group, wire, west[i], west[i + 1], WIRES)
  for (const [a, b] of crossings) addSpan(group, wire, a, b, WIRES)
  for (const drop of drops) {
    const from = attach(drop.from, DROP, drop.to)
    group.add(hang(wire, from, drop.to))
  }
  // The whole line as three draws: wood, painted hardware and wires.
  scene.add(mergeProp(group))
  return group
}

// The trailer's pass over the player's truck (?trailer: src/cameras/trailerPass.js, src/helicopter.js), launched from
// all over the first 420 m of the lap (he waits for a hairpin to end), on both sides of the road, from a standing start and at speed. Checks that he
// starts out of sight, goes straight over the truck, soon, clear of it, and comes into the driver's view ahead.
//   node scripts/trailer-pass.test.mjs
import { registerHooks } from 'node:module'
// Only the models are left out: his flying is the game's own.
const STUB = `import * as THREE from 'three/webgpu'
export const loadTexture = () => new THREE.Texture()
export const warmTextures = () => {}
export class GLTFLoader { async loadAsync() {
  const scene = new THREE.Group()
  const add = (name, to, y) => { const o = new THREE.Group(); o.name = name; o.position.y = y; to.add(o); return o }
  for (const name of ['Body', 'Lamps', 'MainRotor', 'TailRotor', 'PilotSeat']) add(name, scene, 0)
  add('GimbalLens', add('GimbalTilt', add('GimbalPan', scene, -2.5), 0), 0)
  return { scene }
} }`
registerHooks({ load: (url, context, next) => (/src\/loaders\.js$/.test(url) ? { format: 'module', source: STUB, shortCircuit: true }
  : /src\/mergeProp\.js$/.test(url) ? { format: 'module', source: 'export const mergeProp = (root) => root', shortCircuit: true }
  : /src\/heliPilot\.js$/.test(url) ? { format: 'module', source: 'export const createHeliPilot = async () => ({ update() {} })', shortCircuit: true } : next(url, context)) })
globalThis.self = globalThis
const THREE = await import('three/webgpu')
THREE.TextureLoader.prototype.load = () => new THREE.Texture()
const { createHelicopter } = await import('../src/helicopter.js')
const { createTrailerPass } = await import('../src/cameras/trailerPass.js')
const { pointAtS, terrainHeight, TRACK_LENGTH } = await import('../src/track.js')

const DT = 1 / 60
const SKIDS = 3.66
const TRUCK_TOP = 2.2
const fails = []
const heli = await createHelicopter(new THREE.Scene(), () => null)
const rows = []

const { introHeli } = await import('../src/cameras/introFlight.js')
const { MAP_INTRO } = await import('../src/race.js')

for (let from = 0; from <= 420; from += 30) for (const side of [-3, 3]) for (const v0 of [0, 17]) {
  const race = { phase: 'countdown' }
  const car = { view: { s: from }, model: new THREE.Object3D(), velocity: new THREE.Vector3() }
  const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 2000)
  let launch = null
  let frame = 0
  const pass = createTrailerPass({ race, car, camera, heli: { root: heli.root, passOver: (at) => { launch = frame; heli.passOver(at) } } }, true)
  heli.reset(from)
  let s = from
  let v = v0
  const row = { from, side, v0, over: null, off: null, gap: null, seen: null, floor: 99, jump: 0, seenFor: 0 }
  const last = new THREE.Vector3()
  // From the grid, with the driver's view on all through the countdown and him flying on ahead, as in the real start.
  const grid = from === 0 && v0 === 0
  const lastV = new THREE.Vector3()
  for (let n = -120; launch === null ? n < 60 * 45 : n < launch + 60 * 8; n++) {
    frame = n
    const go = n >= 0
    race.phase = go ? 'racing' : 'countdown'
    if (go || v0) { v = Math.min(17, v + 7 * DT); s += v * DT }
    const p = pointAtS(s % TRACK_LENGTH)
    const x = p.x + p.fz * side
    const z = p.z - p.fx * side
    const y = terrainHeight(x, z) + 0.6
    car.view.s = s % TRACK_LENGTH
    car.model.position.set(x, y, z)
    car.velocity.set(p.fx * v, 0, p.fz * v)
    heli.update(DT, { follow: true, racing: go, progress: s, racers: [], speed: v, s: car.view.s, carX: x, carY: y, carZ: z, approach: grid && !go ? introHeli(MAP_INTRO + 5 + n * DT) : null, yaw: Math.atan2(p.fx, p.fz) })
    camera.position.set(x, y + 1.3, z)
    // The truck pitches with the hill, and the driver with it.
    const slope = terrainHeight(x + p.fx * 2, z + p.fz * 2) - terrainHeight(x - p.fx * 2, z - p.fz * 2)
    camera.lookAt(x + p.fx * 4, y + 1.3 + slope, z + p.fz * 4)
    camera.updateMatrixWorld()
    // Else the cut to the driver's view is on GO.
    pass(go || grid)
    if (launch === null) continue
    // Times are from when he sets off.
    const i = n - launch
    row.wait = launch * DT
    row.at ??= s
    const h = heli.root.position
    const ahead = (h.x - x) * p.fx + (h.z - z) * p.fz
    if (i === 0 && !(ahead < -25)) fails.push(`${from}: starts ${ahead.toFixed(0)} m ahead`)
    if (row.over === null && ahead >= 0) {
      row.over = i * DT
      row.off = Math.abs((h.x - x) * p.fz - (h.z - z) * p.fx)
      row.gap = h.y - SKIDS - y - TRUCK_TOP
    }
    const at = h.clone().project(camera)
    if (ahead > 0 && Math.abs(at.x) < 0.95 && Math.abs(at.y) < 0.85) {
      row.seen ??= i * DT
      if (i * DT < 6) row.seenFor += DT
    }
    row.floor = Math.min(row.floor, h.y - SKIDS - terrainHeight(h.x, h.z))
    const nowV = h.clone().sub(last).divideScalar(DT)
    // Behind the truck no one sees how he gets there.
    if (i > 2 && ahead > 0) row.jump = Math.max(row.jump, nowV.distanceTo(lastV) / DT)
    lastV.copy(nowV)
    last.copy(h)
  }
  if (launch === null) { fails.push(`${from}: never sets off`); continue }
  const name = `${from} m, ${side} m aside, ${v0} m/s`
  if (row.over === null || row.over > 2.2) fails.push(`${name}: over the truck at ${row.over}`)
  if (!(row.off < 1.5)) fails.push(`${name}: ${row.off?.toFixed(1)} m off its line`)
  if (!(row.gap > 2.5)) fails.push(`${name}: only ${row.gap?.toFixed(1)} m clear of it`)
  if (row.floor < 2) fails.push(`${name}: skids ${row.floor.toFixed(1)} m off the ground`)
  if (row.seen === null || row.seenFor < 1) fails.push(`${name}: in view for ${row.seenFor.toFixed(1)} s of the shot`)
  if (row.jump > 45) fails.push(`${name}: jerks at ${row.jump.toFixed(0)} m/s2`)
  rows.push(row)
}
if (process.argv.includes('-v')) console.table(rows.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, typeof v === 'number' ? +v.toFixed(2) : v]))))

// Without the switch, nothing happens.
{
  let called = 0
  const pass = createTrailerPass({ race: { phase: 'racing' }, car: { view: { s: 0 } }, camera: null, heli: { passOver: () => called++ } })
  pass(true)
  if (called) fails.push('flies without ?trailer')
}
const range = (k) => `${Math.min(...rows.map((r) => r[k])).toFixed(1)} to ${Math.max(...rows.map((r) => r[k])).toFixed(1)}`
console.log(`${rows.length} passes. Over the truck after ${range('over')} s, ${range('off')} m off its line, ${range('gap')} m clear above, in view from ${range('seen')} s, after waiting ${range('wait')} s`)
for (const f of fails) console.error('FAIL', f)
process.exit(fails.length ? 1 : 0)

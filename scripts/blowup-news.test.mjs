// The cut to the news helicopter over the wreck (src/cameras/drama.js, src/helicopter.js), all round the lap, with him
// on station, far off, or right across the map when the truck blows up. Checks that the wreck is in sight and in the
// picture, how high and how far off he films from, that he clears the ground, and that he flies smoothly.
//   node scripts/blowup-news.test.mjs [--all] [--part=0/4]     --part does every fourth place, to run four at once
import { registerHooks } from 'node:module'
// Only the models are left out: his flying and his camera are the game's own.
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
const { default: RAPIER } = await import('@dimforge/rapier3d-compat')
const THREE = await import('three/webgpu')
THREE.TextureLoader.prototype.load = () => new THREE.Texture()
const { createHelicopter } = await import('../src/helicopter.js')
const { createDramaCam } = await import('../src/cameras/drama.js')
const { seaAt } = await import('../src/game/sinking.js')
const { game } = await import('../src/game/state.js')
const { settings } = await import('../src/settings.js')
const { addBridgeCollider, addGroundCollider, groundGrid, pointAtS, terrainHeight, TRACK_LENGTH } = await import('../src/track.js')

const DT = 1 / 60
game.photo ??= { on: false }
settings.crashCam = true
await RAPIER.init()
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
const { positions, indices } = groundGrid()
addGroundCollider(world, RAPIER, positions, indices)
addBridgeCollider(world, RAPIER)
world.step()
const model = new THREE.Object3D()
const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 2000)
const heli = await createHelicopter(new THREE.Scene(), () => null)
const cam = createDramaCam({ world, car: { model, driverActor: null }, camera, heli })
const rows = []
const [part, parts] = (process.argv.find((a) => a.startsWith('--part='))?.slice(7) ?? '0/1').split('/').map(Number)
const STARTS = { station: 0, off: 150, across: TRACK_LENGTH / 2 }
for (let s = part * 30; s < TRACK_LENGTH; s += parts * 30) for (const [start, away] of Object.entries(STARTS)) {
  const p = pointAtS(s)
  const y = terrainHeight(p.x, p.z) + 0.6
  const sample = { follow: true, racing: true, wreck: false, progress: NaN, racers: [], speed: 18, yaw: p.yaw }
  const at = (q, extra) => ({ ...sample, s: q.s, carX: q.x, carY: terrainHeight(q.x, q.z) + 0.6, carZ: q.z, ...extra })
  const from = (((s + away - 60) % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH
  heli.reset(from)
  // Behind a truck on the move first, so he is really flying.
  for (let i = 0; i < 200; i++) {
    const along = (from + (i * 60) / 200) % TRACK_LENGTH
    heli.update(DT, at({ ...pointAtS(along), s: along }))
  }
  model.position.set(p.x, y, p.z)
  camera.position.set(p.x - Math.sin(p.yaw) * 8, y + 5, p.z - Math.cos(p.yaw) * 8)
  cam.start('out', {})
  const row = { s, start, blocked: 0, out: 0, off: [99, 0], over: [99, 0], floor: 99, jerk: 0, lean: 0 }
  const was = [new THREE.Vector3(), new THREE.Vector3()]
  let n = 0
  for (let i = 0; i < 600; i++) {
    cam.advance(DT)
    heli.update(DT * cam.scale(), { ...at({ x: p.x, z: p.z, s }), racing: false, wreck: true, speed: 0 })
    cam.update(DT, false)
    if (!cam.shot.news) continue
    n++
    const c = camera.position
    const to = new THREE.Vector3(p.x, Math.max(y, seaAt(p.x, p.z)) + 1, p.z)
    const flat = Math.hypot(c.x - to.x, c.z - to.z)
    row.off = [Math.min(row.off[0], flat), Math.max(row.off[1], flat)]
    row.over = [Math.min(row.over[0], c.y - to.y), Math.max(row.over[1], c.y - to.y)]
    row.floor = Math.min(row.floor, c.y - terrainHeight(c.x, c.z))
    row.lean = Math.max(row.lean, Math.abs(THREE.MathUtils.radToDeg(heli.root.rotation.x)))
    const way = to.clone().sub(c)
    const far = way.length()
    if (i % 6 === 0 && world.castRay(new RAPIER.Ray(c, way.divideScalar(far)), far - 1.5, true)) row.blocked += 6
    camera.updateMatrixWorld()
    const on = to.project(camera)
    if (Math.abs(on.x) > 0.5 || Math.abs(on.y) > 0.5) row.out++
    if (n > 2) row.jerk = Math.max(row.jerk, c.clone().sub(was[0]).sub(was[0].clone().sub(was[1])).length() / DT)
    was[1].copy(was[0])
    was[0].copy(c)
  }
  cam.stop()
  rows.push(row)
}
const two = (v) => (Array.isArray(v) ? v.map(two) : typeof v === 'number' ? Math.round(v * 100) / 100 : v)
for (const r of rows) for (const k in r) r[k] = two(r[k])
if (process.argv.includes('--all')) console.table(rows)
const most = (k) => Math.max(...rows.map((r) => r[k]))
console.log(`${rows.length} cuts. off ${Math.min(...rows.map((r) => r.off[0]))} to ${Math.max(...rows.map((r) => r.off[1]))} m, over ${Math.min(...rows.map((r) => r.over[0]))} to ${Math.max(...rows.map((r) => r.over[1]))} m, ground ${Math.min(...rows.map((r) => r.floor))} m under, jerk up to ${most('jerk')}, lean up to ${most('lean')}, frames blocked up to ${most('blocked')}`)
const bad = rows.filter((r) => r.blocked > 40 || r.out > 0 || r.off[1] > 55 || r.over[0] < 10 || r.floor < 4 || r.jerk > 1.5)
for (const r of bad.slice(0, 20)) console.log('BAD', JSON.stringify(r))
console.log(bad.length ? `FAIL ${bad.length} of ${rows.length}` : 'PASS')
process.exit(bad.length ? 1 : 0)

// Which side of the truck the sinking scene shows. Drives it off the road all round the lap, straight, crooked and
// tumbling, runs the real camera (src/cameras/sink.js) on the real ground, and checks that the lens sees the truck's
// front from above its floor line, never its belly.
//   node scripts/sink-view.test.mjs [--all] [--seed=7]     --all lists every dive, --seed throws the dice anew.
globalThis.self = globalThis
const { default: RAPIER } = await import('@dimforge/rapier3d-compat')
const THREE = await import('three/webgpu')
const { createWaterImpact } = await import('../src/waterImpact.js')
const { createSinkCam } = await import('../src/cameras/sink.js')
const { createSinking, floorAt } = await import('../src/game/sinking.js')
const { WORLD_GROUPS, applyDrag, createTruckBody, createVehicle, placeBody } = await import('../src/vehicle.js')
const { addBridgeCollider, addGroundCollider, groundGrid, isOffLimits, pointAtS, terrainHeight, TRACK_LENGTH } = await import('../src/track.js')

const DT = 1 / 60
const all = process.argv.includes('--all')
const CORNERS = [1.45, -1.55].flatMap((z) => [1, -1].map((x) => ({ x, y: 0.56385, z, radius: 0.564, front: z > 0 })))
await RAPIER.init()
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
world.timestep = DT
const { positions, indices } = groundGrid()
addGroundCollider(world, RAPIER, positions, indices)
addBridgeCollider(world, RAPIER)
const body = createTruckBody(world)
const vehicle = createVehicle(world, body, CORNERS)

// The same dice every run.
let seed = +(process.argv.find((a) => a.startsWith('--seed='))?.slice(7) ?? 7)
Math.random = () => {
  seed = (seed * 16807) % 2147483647
  return seed / 2147483647
}
const quiet = () => {}
const model = new THREE.Object3D()
const velocity = new THREE.Vector3()
const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 2000)
const truck = { lights: [], chassis: model }
const cam = createSinkCam({
  scene: new THREE.Scene(), car: { model, velocity, driverActor: null, truck }, camera,
  sky: { setUnderwater: quiet, water: { impact: { ...createWaterImpact(10, () => 0), hit: quiet, update: quiet, show: quiet, live: false } } }, grade: { water: { set: quiet } }, juice: { splash: quiet, cutSplash: quiet, gurgle: quiet },
  heli: { root: {} }, fish: { update: quiet },
})

const WAYS = { straight: [0, 0, 0], crooked: [0.35, 0.8, 1.2], tumbling: [0.9, 1.5, 3] }
const to = new THREE.Vector3()
const turn = new THREE.Quaternion()
const deg = THREE.MathUtils.radToDeg
const rows = []
// How often an angle turns back on itself by over a degree and a half. A heavy thing hardly does.
function swings(angles) {
  let [low, high, way, n] = [angles[0], angles[0], 0, 0]
  for (const a of angles) {
    low = Math.min(low, a)
    high = Math.max(high, a)
    if (way >= 0 && high - a > 1.5) { if (way) n++; way = -1; low = a }
    else if (way <= 0 && a - low > 1.5) { if (way) n++; way = 1; high = a }
  }
  return n
}
for (let s = 0; s < TRACK_LENGTH; s += 30) for (const side of [-1, 1]) for (const [way, [lean, spin, lift]] of Object.entries(WAYS)) {
  const p = pointAtS(s)
  const yaw = p.yaw + side * 0.96
  const v = 15 + Math.random() * 15
  placeBody(body, vehicle, { x: p.x, y: terrainHeight(p.x, p.z) + 0.05 + lift, z: p.z, yaw })
  const r = () => Math.random() * 2 - 1
  turn.copy(body.rotation()).multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(r() * lean, 0, r() * lean)))
  body.setRotation(turn, true)
  body.setLinvel({ x: Math.sin(yaw) * v, y: lift * 1.5, z: Math.cos(yaw) * v }, true)
  body.setAngvel({ x: r() * spin, y: r() * spin * 0.5, z: r() * spin }, true)
  const sinking = createSinking({ body, canSink: () => true, onSplash: cam.hit, onSink: cam.start, viewSide: () => cam.side, pace: cam.scale })
  const seen = []
  let left = 0
  let began = false
  let height = null
  const falls = []
  const leans = []
  const pose = []
  const euler = new THREE.Euler()
  for (let frame = 0; frame < 900; frame++) {
    // Not every road has water beside it.
    if (frame > 360 && !sinking.wet) break
    cam.advance(DT, sinking)
    const simDt = DT * cam.scale()
    left += simDt
    while (left >= DT - 1e-9) {
      left -= DT
      vehicle.step(DT, { throttle: sinking.wet ? 0 : 1, brake: 0, steer: 0 })
      if (sinking.wet) sinking.hold(DT)
      applyDrag(body, DT)
      world.step()
      const at = body.translation()
      const said = sinking.step(DT, isOffLimits(at.x, at.y, at.z))
      if (said && said !== 'wait') sinking.reset()
      if (said && said !== 'wait') { frame = 1e9; break }
    }
    model.position.copy(body.translation())
    model.quaternion.copy(body.rotation())
    velocity.copy(body.linvel())
    model.updateMatrixWorld()
    // The chase camera, about.
    const flat = Math.atan2(velocity.x, velocity.z)
    camera.position.set(model.position.x - Math.sin(flat) * 8, model.position.y + 5, model.position.z - Math.cos(flat) * 8)
    camera.lookAt(model.position)
    cam.update(DT, simDt, sinking, false)
    began ||= sinking.sinking
    if (!cam.under) continue
    // On the screen, over a quarter of a second, once the splash is over and until it meets the bed.
    if (cam.shot.t - cam.shot.dive > 0.7 && model.position.y - floorAt(model.position.x, model.position.z) > 2.6) (height ??= []).push(new THREE.Vector3(0, 1, 0).applyQuaternion(model.quaternion).add(model.position).y)
    if (height) {
      euler.setFromQuaternion(model.quaternion, 'YXZ')
      leans.push(deg(euler.z))
      pose.push([deg(euler.x), deg(euler.y), deg(euler.z)])
    }
    if (height?.length > 15) falls.push((height.at(-16) - height.at(-1)) * 4)
    to.copy(camera.position).sub(model.position)
    to.y -= 1
    const far = to.length()
    to.applyQuaternion(turn.copy(model.quaternion).invert()).divideScalar(far)
    seen.push({ t: cam.shot.t, up: deg(Math.asin(to.y)), round: Math.abs(deg(Math.atan2(to.x, to.z))), far, floor: camera.position.y - floorAt(camera.position.x, camera.position.z) })
  }
  sinking.reset()
  if (!began || !seen.length) continue
  const share = (test) => Math.round((100 * seen.filter(test).length) / seen.length)
  rows.push({ swings: [0, 1, 2].map((axis) => swings(pose.map((p) => p[axis]))).join('/'), rocks: Math.round(Math.max(...leans) - Math.min(...leans)), slowest: Math.min(...falls), fastest: Math.max(...falls), dive: `s ${s} ${side > 0 ? 'left' : 'right'} ${way}`, way, belly: share((f) => f.up < -8), rear: share((f) => f.round > 100),
    good: share((f) => f.up >= -8 && f.round <= 100), low: Math.round(Math.min(...seen.map((f) => f.up))), far: Math.round(10 * Math.min(...seen.map((f) => f.far))) / 10,
    floor: Math.round(100 * Math.min(...seen.map((f) => f.floor))) / 100, seconds: Math.round(seen.length / 6) / 10 })
}
if (all) console.table(rows)
for (const way of Object.keys(WAYS)) {
  const of = rows.filter((r) => r.way === way)
  const mean = (key) => (of.reduce((sum, r) => sum + r[key], 0) / of.length).toFixed(1)
  console.log(`${way}: ${of.length} dives, belly ${mean('belly')}% of the time (${of.filter((r) => r.belly > 5).length} dives), from behind ${mean('rear')}%, good ${mean('good')}%, nearest ${Math.min(...of.map((r) => r.far))} m, over the bed ${Math.min(...of.map((r) => r.floor))} m`)
  const open = of.filter((r) => r.fastest > -Infinity)
  console.log(`  sinks at ${Math.min(...open.map((r) => r.slowest)).toFixed(2)} to ${Math.max(...open.map((r) => r.fastest)).toFixed(2)} m/s on the screen, rocks ${Math.min(...open.map((r) => r.rocks))} to ${Math.max(...open.map((r) => r.rocks))} degrees, turns back (pitch/yaw/roll) ${[...new Set(open.map((r) => r.swings))].sort().join(' ')}, over ${open.length} dives in open water`)
}
const bad = rows.filter((r) => r.good < 85)
for (const r of bad.slice(0, 25)) console.log('BAD', JSON.stringify(r))
console.log(bad.length ? `FAIL ${bad.length} of ${rows.length}` : 'PASS')
process.exit(bad.length ? 1 : 0)

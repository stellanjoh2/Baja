// The shot of the exploding truck. Blows it up all round the lap at speed, runs the real camera (src/cameras/drama.js)
// on the real ground, once each way round, and checks the turn, the lens's height over the ground, that hills stay out of the way, and no jerks.
//   node scripts/blowup-view.test.mjs
globalThis.self = globalThis
const { default: RAPIER } = await import('@dimforge/rapier3d-compat')
const THREE = await import('three/webgpu')
const { createDramaCam } = await import('../src/cameras/drama.js')
const { seaAt } = await import('../src/game/sinking.js')
const { game } = await import('../src/game/state.js')
const { settings } = await import('../src/settings.js')
const { createTruckBody, createVehicle, placeBody } = await import('../src/vehicle.js')
const { addBridgeCollider, addGroundCollider, groundGrid, pointAtS, terrainHeight, TRACK_LENGTH } = await import('../src/track.js')

const DT = 1 / 60
game.photo ??= { on: false }
settings.crashCam = true
settings.shake = 0
await RAPIER.init()
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
world.timestep = DT
const { positions, indices } = groundGrid()
addGroundCollider(world, RAPIER, positions, indices)
addBridgeCollider(world, RAPIER)
const body = createTruckBody(world)
const vehicle = createVehicle(world, body, [1.45, -1.55].flatMap((z) => [1, -1].map((x) => ({ x, y: 0.56385, z, radius: 0.564, front: z > 0 }))))
const model = new THREE.Object3D()
const camera = new THREE.PerspectiveCamera(60, 16 / 9, 0.1, 2000)
const cam = createDramaCam({ world, car: { model, driverActor: null }, camera, heli: { root: {} } })
const rows = []
// In the open the camera picks a way round at random. Here it takes both, so a run always gives the same answer.
for (let s = 0; s < TRACK_LENGTH; s += 15) for (const pick of [0.25, 0.75]) {
  Math.random = () => pick
  const p = pointAtS(s)
  placeBody(body, vehicle, { x: p.x, y: terrainHeight(p.x, p.z) + 0.8, z: p.z, yaw: p.yaw })
  const v = 12
  body.setLinvel({ x: Math.sin(p.yaw) * v, y: 7.4, z: Math.cos(p.yaw) * v }, true)
  body.setAngvel({ x: 2.2, y: 1.6, z: -3.4 }, true)
  model.position.copy(body.translation())
  const home = new THREE.Vector3(p.x - Math.sin(p.yaw) * 8, model.position.y + 5, p.z - Math.cos(p.yaw) * 8)
  camera.position.copy(home)
  cam.start('out', {})
  const row = { s, side: cam.shot.side, turn: 0, floor: 99, near: 99, hidden: 0, jerk: 0, off: 0 }
  let left = 0
  let before = null
  const was = [new THREE.Vector3(), new THREE.Vector3()]
  for (let i = 0; i < 239; i++) {
    cam.advance(DT)
    left += DT * cam.scale()
    while (left >= DT) { left -= DT; world.step() }
    model.position.copy(body.translation())
    camera.position.copy(home)
    camera.lookAt(model.position)
    camera.fov = 60
    cam.update(DT, false)
    const c = camera.position
    const m = model.position
    const a = Math.atan2(c.x - m.x, c.z - m.z)
    if (before !== null && i < 178) row.turn += THREE.MathUtils.radToDeg(Math.atan2(Math.sin(a - before), Math.cos(a - before)))
    before = a
    if (i > 30) {
      row.floor = Math.min(row.floor, c.y - Math.max(terrainHeight(c.x, c.z), seaAt(c.x, c.z)))
      row.near = Math.min(row.near, c.distanceTo(m))
      const to = m.clone().setY(Math.max(m.y, seaAt(m.x, m.z)) + 1)
      for (let k = 0.1; k < 1; k += 0.1) {
        const q = c.clone().lerp(to, k)
        if (q.y < terrainHeight(q.x, q.z)) { row.hidden++; break }
      }
      // Change of speed between frames, in m/s.
      row.jerk = Math.max(row.jerk, c.clone().sub(was[0]).sub(was[0].clone().sub(was[1])).length() / DT)
      camera.updateMatrixWorld()
      const on = to.clone().project(camera)
      row.off = Math.max(row.off, Math.abs(on.x), Math.abs(on.y))
    }
    was[1].copy(was[0])
    was[0].copy(c)
  }
  cam.stop()
  for (const k in row) row[k] = Math.round(row[k] * 100) / 100
  rows.push(row)
}
const bad = rows.filter((r) => Math.abs(r.turn) < 200 || r.floor < 0.9 || r.near < 6 || r.hidden > 30 || r.jerk > 4 || r.off > 0.8)
const span = (k) => { const l = rows.map((r) => Math.abs(r[k])); return `${Math.min(...l)} to ${Math.max(...l)}` }
console.log(`${rows.length} places. ` + ['turn', 'floor', 'near', 'hidden', 'jerk', 'off'].map((k) => `${k} ${span(k)}`).join(', '))
for (const r of bad) console.log('BAD', JSON.stringify(r))
console.log(bad.length ? `FAIL ${bad.length} of ${rows.length}` : 'PASS')
process.exit(bad.length ? 1 : 0)

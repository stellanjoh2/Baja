// A wheel must fall to the ground, never pop there in one step, and be drawn part way between two physics steps.
// Only the drawing may differ from the physics: never into the ground, never higher in the arch than there is room.
// Run: node scripts/wheel-snap.test.mjs
import RAPIER from '@dimforge/rapier3d-compat'
import { SUSPENSION, applyDrag, createTruckBody, createVehicle } from '../src/vehicle.js'

const DT = 1 / 60
const { restLength, maxSqueeze, tireRoom } = SUSPENSION
const CORNERS = [[1, 1.45], [-1, 1.45], [1, -1.55], [-1, -1.55]].map(([x, z]) => ({ x, y: 0.56385, z, radius: 0.564, front: z > 0 }))
// The most (m) a drawn wheel may reach down in one step, and how much that may change from one step to the next.
const FASTEST = 0.068
const SUDDEN = 0.018

const flat = () => 0
const waves = (x, z) => (z > 20 ? 0.16 * Math.sin(z * 0.85) + 0.12 * Math.sin(z * 0.5 + x * 1.25) : 0)
const ledge = (x, z) => (z > 25 ? -0.8 : 0)
const drop = (y, tilt = 0) => (t, b) => {
  if (t === 0) {
    b.setTranslation({ x: 0, y, z: 0 }, true)
    b.setRotation({ x: Math.sin(tilt / 2), y: 0, z: 0, w: Math.cos(tilt / 2) }, true)
  }
  return {}
}
const runs = {
  'drop 0.5 m': [flat, 2, drop(0.5)],
  'drop 2.5 m': [flat, 3, drop(2.5)],
  'drop nose up': [flat, 3, drop(2, -0.25)],
  'drop nose down': [flat, 3, drop(2, 0.25)],
  'drop turned': [flat, 3, (t, b) => ({ ...drop(2)(t, b), steer: 1 })],
  'flat out': [flat, 5, () => ({ throttle: 1 })],
  'off a ledge': [ledge, 6, () => ({ throttle: 1 })],
  'waves flat out': [waves, 7, () => ({ throttle: 1 })],
  'waves slow': [waves, 9, (t) => ({ throttle: t % 1 < 0.4 ? 0.6 : 0 })],
  boost: [flat, 7, (t) => ({ throttle: 1, nitro: t > 2.5 && t < 4.9 ? 1 : 0 })],
}

await RAPIER.init()
const failed = []
const check = (ok, what) => { if (!ok) failed.push(what) }

console.log('run               physics step down cm   drawn step down cm   jerk cm   off the ground: longest s, share of steps')
for (const [name, [height, seconds, script]] of Object.entries(runs)) {
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = DT
  ground(world, height)
  const body = createTruckBody(world)
  const vehicle = createVehicle(world, body, CORNERS)
  body.setTranslation({ x: 0, y: 0.02, z: 0 }, true)
  world.propagateModifiedBodyPositionsToColliders()
  const r = { raw: 0, drawn: 0, jerk: 0, hover: 0, off: 0, down: 0 }
  const last = CORNERS.map(() => ({ raw: restLength, drawn: restLength, move: 0, hover: 0 }))
  for (let f = 0; f < seconds / DT; f++) {
    vehicle.rememberStep()
    vehicle.step(DT, { throttle: 0, brake: 0, steer: 0, handbrake: false, nitro: 0, ...script(f * DT, body) })
    applyDrag(body, DT)
    last.forEach((was, i) => {
      const raw = vehicle.wheelSuspensionLength(i)
      const drawn = vehicle.drawnLength(i)
      const move = drawn - was.drawn
      check(Math.abs(vehicle.drawnLength(i, 0) - was.drawn) < 1e-9, `${name}: the blend does not start at the last step`)
      check(Math.abs(vehicle.drawnLength(i, 0.5) - (was.drawn + drawn) / 2) < 1e-9, `${name}: the blend is not half way`)
      check(drawn <= raw + 1e-9, `${name}: a wheel is drawn in the ground`)
      check(restLength - drawn <= (i < 2 ? tireRoom(vehicle.steerAngle) : maxSqueeze) + 1e-9, `${name}: a wheel is drawn too high in the arch`)
      r.raw = Math.max(r.raw, raw - was.raw)
      r.drawn = Math.max(r.drawn, move)
      r.jerk = Math.max(r.jerk, move - Math.max(was.move, 0))
      const down = vehicle.wheelIsInContact(i)
      const hover = down && raw - drawn > 0.005 ? was.hover + DT : 0
      r.hover = Math.max(r.hover, hover)
      if (down) r.down++
      if (hover) r.off++
      last[i] = { raw, drawn, move, hover }
    })
    world.step()
  }
  world.free()
  const n = (v, w, d = 1) => v.toFixed(d).padStart(w)
  console.log(`${name.padEnd(17)}${n(r.raw * 100, 21)}${n(r.drawn * 100, 21)}${n(r.jerk * 100, 10)}${n(r.hover, 26, 2)}${n((r.off / Math.max(r.down, 1)) * 100, 8)}%`)
  check(r.drawn <= FASTEST, `${name}: a wheel pops ${(r.drawn * 100).toFixed(1)} cm down in one step`)
  check(r.jerk <= SUDDEN, `${name}: a wheel starts down with a jerk of ${(r.jerk * 100).toFixed(1)} cm`)
  check(r.hover <= 0.2, `${name}: a wheel floats for ${r.hover.toFixed(2)} s`)
}
if (failed.length) {
  console.error([...new Set(failed)].join('\n'))
  process.exit(1)
}
console.log('wheel snap ok')

function ground(world, height) {
  const nx = 20
  const nz = 330
  const pos = []
  const idx = []
  for (let j = 0; j <= nz; j++) for (let i = 0; i <= nx; i++) {
    const x = i * 3 - 30
    const z = j - 30
    pos.push(x, height(x, z), z)
    if (i < nx && j < nz) {
      const a = j * (nx + 1) + i
      idx.push(a, a + nx + 1, a + 1, a + 1, a + nx + 1, a + nx + 2)
    }
  }
  world.createCollider(RAPIER.ColliderDesc.trimesh(new Float32Array(pos), new Uint32Array(idx)))
}

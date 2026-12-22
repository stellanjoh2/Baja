// Drives a truck into the orange and white roadside barriers on the real terrain, at every run,
// over a spread of speeds and angles, and says whether it slid along, stopped, or went over.
//   node scripts/barrier.test.mjs [--trace] [--part=1/4]
// The parts don't depend on each other, so they can run at the same time.
import RAPIER from '@dimforge/rapier3d-compat'
import { addBridgeCollider, addGroundCollider, groundGrid, nearestOnTrack, pointAtS, terrainHeight } from '../src/track.js'
import { RUNS } from '../src/roadBarriers.js'
import { OVER_SPEED, createBarrierGlide } from '../src/barrierGlide.js'
import { applyDrag, createTruckBody, createVehicle, placeBody } from '../src/vehicle.js'

const DT = 1 / 60
const CORNERS = [
  { x: 1, y: 0.56385, z: 1.45, radius: 0.564, front: true },
  { x: -1, y: 0.56385, z: 1.45, radius: 0.564, front: true },
  { x: 1, y: 0.56385, z: -1.55, radius: 0.564, front: false },
  { x: -1, y: 0.56385, z: -1.55, radius: 0.564, front: false },
]
const trace = process.argv.includes('--trace')

await RAPIER.init()
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
world.timestep = DT
const { positions, indices } = groundGrid()
addGroundCollider(world, RAPIER, positions, indices)
addBridgeCollider(world, RAPIER)
// A new one per crash, so none remembers the last.
let glide = null
const body = createTruckBody(world)
const vehicle = createVehicle(world, body, CORNERS)

// Aimed at the wall at `deg` off the road's direction, from the middle of the road, on the throttle.
// `steer` is held toward the wall (1) or let go (0).
function crash(run, kmh, deg, steer) {
  const mid = (run.s0 + run.s1) / 2 - 2
  const a = (deg * Math.PI) / 180
  // Start so the straight path meets the wall about the middle of the run.
  const lat0 = run.side * 1.5
  const back = Math.min(3.2 / Math.tan(a), 14)
  const p = pointAtS(mid - back)
  const yaw = p.yaw + run.side * a
  const x = p.x + p.fz * lat0
  const z = p.z - p.fx * lat0
  placeBody(body, vehicle, { x, y: terrainHeight(x, z) + 0.05, z, yaw })
  const v = kmh / 3.6
  let held = 0
  // Held in place while it settles on the slope and the wheels come up to speed.
  for (let i = 0; i < 60; i++) {
    const at = body.translation()
    const q = body.rotation()
    const vy = body.linvel().y
    const w = body.angvel()
    body.setTranslation({ x, y: at.y, z }, true)
    const fx = 2 * (q.x * q.z + q.w * q.y)
    const fy = 2 * (q.y * q.z - q.w * q.x)
    const fz = 1 - 2 * (q.x * q.x + q.y * q.y)
    // The first half stands still; then the ground runs past at speed and up the slope with it.
    if (i < 30) body.setLinvel({ x: 0, y: vy, z: 0 }, true)
    else {
      if (i > 30) body.setTranslation({ x, y: held, z }, true)
      else held = at.y
      body.setLinvel({ x: fx * v, y: fy * v, z: fz * v }, true)
    }
    body.setAngvel({ x: i < 30 ? w.x : 0, y: 0, z: i < 30 ? w.z : 0 }, true)
    vehicle.step(DT, { throttle: i < 30 ? 0 : 0.3, brake: 0, steer: 0, handbrake: false, nitro: 0, pitch: 0 })
    if (i < 59) world.step()
  }
  glide = createBarrierGlide()
  let maxLat = 0
  let into = null
  let lift = 0
  let minUp = 1
  let minV = Infinity
  let maxYaw = 0
  let out = null
  for (let t = 0; t < 1.6; t += DT) {
    // vehicle.js: positive steer is right, which is the road's +lateral side reversed in yaw.
    vehicle.step(DT, { throttle: 1, brake: 0, steer: -run.side * steer, handbrake: false, nitro: 0, pitch: 0 })
    applyDrag(body, DT)
    glide.step([body], DT, () => true, (_, touch) => { into ??= touch.into })
    world.step()
    const pos = body.translation()
    const q = body.rotation()
    const vel = body.linvel()
    const n = nearestOnTrack(pos.x, pos.z)
    const c = pointAtS(n.s)
    const lat = ((pos.x - c.x) * c.fz - (pos.z - c.z) * c.fx) * run.side
    // Past the end of the blocks it may go where it likes.
    if (n.s < run.s1) maxLat = Math.max(maxLat, lat)
    lift = Math.max(lift, pos.y - terrainHeight(pos.x, pos.z))
    minUp = Math.min(minUp, 1 - 2 * (q.x * q.x + q.z * q.z))
    minV = Math.min(minV, Math.hypot(vel.x, vel.z))
    maxYaw = Math.max(maxYaw, Math.abs(body.angvel().y))
    out = { lat, v: Math.hypot(vel.x, vel.z), along: vel.x * c.fx + vel.z * c.fz }
  }
  const over = maxLat > 6.6
  return { over, stuck: !over && out.v < 3, kept: out.v / v, minV: minV / v, lift, minUp, maxYaw, into, ...out }
}

const cases = []
for (const steer of [0, 1]) for (const deg of [10, 20, 30, 45, 70]) for (const kmh of [40, 70, 100, 130]) cases.push({ steer, deg, kmh })
const [part, parts] = (process.argv.find((a) => a.startsWith('--part='))?.slice(7) ?? '1/1').split('/').map(Number)
console.log('steer angle km/h | over stuck of runs | speed kept, lowest (worst run), lift m, min up, yaw rate (average, worst)')
let glances = 0
let bad = 0
for (const c of cases.filter((_, i) => i % parts === part - 1)) {
  const r = RUNS.map((run) => crash(run, c.kmh, c.deg, c.steer))
  const over = r.filter((x) => x.over).length
  const stuck = r.filter((x) => x.stuck).length
  const avg = (k) => (r.reduce((s, x) => s + x[k], 0) / r.length).toFixed(2)
  console.log(`${c.steer ? 'into ' : 'free '} ${String(c.deg).padStart(3)} ${String(c.kmh).padStart(4)} | ${over} ${stuck} /${r.length} | kept ${avg('kept')} low ${avg('minV')} (${Math.min(...r.map((x) => x.minV)).toFixed(2)}) lift ${avg('lift')} (${Math.max(...r.map((x) => x.lift)).toFixed(2)}) up ${avg('minUp')} (${Math.min(...r.map((x) => x.minUp)).toFixed(2)}) yaw ${avg('maxYaw')}`)
  if (trace) r.forEach((x, i) => console.log(`     run ${RUNS[i].s0}: over ${x.over} kept ${x.kept.toFixed(2)} lift ${x.lift.toFixed(2)} lat ${x.lat.toFixed(1)} up ${x.minUp.toFixed(2)}`))
  // Below the limit a hit has to slide along, upright: never over, and never stopped unless square.
  for (const x of r) {
    if (x.into === null || x.into > OVER_SPEED) continue
    glances++
    if (x.over || x.minUp < 0.7 || (x.stuck && c.deg <= 45)) bad++
  }
}
console.log(`hits below the limit: ${glances - bad} of ${glances} slid along`)
if (bad) process.exit(1)

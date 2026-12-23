// Drives the player's truck off the road all round the lap, on the real ground, and checks what the water does:
// no reset on dry land while it is headed for water, deep water sinks it whole, shallow water only splashes, and
// a sunk truck stays on top of the seabed as it is drawn.
//   node scripts/sinking.test.mjs [--all] [--at=1065] [--part=1/3]     --all lists every run, --at does one spot and traces it.
// --part splits the lap, for running the parts side by side.
import RAPIER from '@dimforge/rapier3d-compat'
import { createSinking, depthAt, floorAt, headedForWater, UNDER_DEPTH } from '../src/game/sinking.js'
import { WORLD_GROUPS, applyDrag, createTruckBody, createVehicle, placeBody } from '../src/vehicle.js'
import { addBridgeCollider, addGroundCollider, groundGrid, isOffLimits, pointAtS, terrainHeight, TRACK_LENGTH, WATER_LEVEL } from '../src/track.js'

const DT = 1 / 60
const SCENE = 2.6 // seconds of world time in the scene: LENGTH less what slow motion takes (cameras/sink.js)
const CORNERS = [1.45, -1.55].flatMap((z) => [1, -1].map((x) => ({ x, y: 0.56385, z, radius: 0.564, front: z > 0 })))
const all = process.argv.includes('--all')
const only = process.argv.find((a) => a.startsWith('--at='))?.slice(5)
await RAPIER.init()
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
world.timestep = DT
const { positions, indices } = groundGrid()
addGroundCollider(world, RAPIER, positions, indices)
addBridgeCollider(world, RAPIER)
const body = createTruckBody(world)
const vehicle = createVehicle(world, body, CORNERS)

const [part, parts] = (process.argv.find((a) => a.startsWith('--part='))?.slice(7) ?? '1/1').split('/').map(Number)
const count = {}
const bad = []
for (let s = 0; s < TRACK_LENGTH; s += 15) {
  if (only ? s !== +only : (s / 15) % parts !== part - 1) continue
  for (const side of [-1, 1]) for (const kmh of [50, 110]) {
    const p = pointAtS(s)
    // 55 degrees off the road's own direction.
    const yaw = p.yaw + side * 0.96
    placeBody(body, vehicle, { x: p.x, y: terrainHeight(p.x, p.z) + 0.05, z: p.z, yaw })
    body.setLinvel({ x: Math.sin(yaw) * kmh / 3.6, y: 0, z: Math.cos(yaw) * kmh / 3.6 }, true)
    let splash = null, sank = 0, end = 'on land', t = 0, over = false, through = 0
    const sinking = createSinking({ body, canSink: () => true, onSplash: (at, v, sinks) => { splash = { t, sinks, depth: depthAt(at.x, at.z) } }, onSink: () => { sank = t } })
    for (; t < 12; t += DT) {
      vehicle.step(DT, { throttle: sinking.wet ? 0 : 1, brake: 0, steer: 0 })
      if (sinking.wet) sinking.hold(DT)
      applyDrag(body, DT)
      world.step()
      if (sank && t - sank > SCENE && !over) { over = true; sinking.finish() }
      const at = body.translation()
      if (sinking.sinking) {
        // The middle of the truck, 1.2 m up from its foot whichever way it has rolled.
        const q = body.rotation()
        const x = at.x + 2.4 * (q.x * q.y - q.w * q.z)
        const z = at.z + 2.4 * (q.y * q.z + q.w * q.x)
        through = Math.max(through, floorAt(x, z) - at.y - 1.2 * (1 - 2 * (q.x * q.x + q.z * q.z)))
      }
      const off = isOffLimits(at.x, at.y, at.z)
      const headed = !sinking.wet && off && headedForWater(at, body.linvel())
      const said = sinking.step(DT, off)
      if (said && said !== 'wait') { end = said; if (headed) bad.push(`s ${s} side ${side} ${kmh} km/h: reset on land with water ahead`); break }
      if (only && splash && Math.round(t * 60) % 10 === 0) console.log(kmh, side, t.toFixed(2), 'depth', depthAt(at.x, at.z).toFixed(1), 'y', (at.y - WATER_LEVEL).toFixed(1), 'v', Math.hypot(body.linvel().x, body.linvel().z).toFixed(1), body.linvel().y.toFixed(1))
      if (t > 3.5 && !off && !splash) break
    }
    const at = body.translation()
    const q = body.rotation()
    const roof = at.y + 2.65 * (1 - 2 * (q.x * q.x + q.z * q.z)) - WATER_LEVEL
    const line = `s ${s} side ${side} ${kmh} km/h: ${end}, ${splash ? `splash at ${splash.t.toFixed(1)} s in ${splash.depth.toFixed(1)} m` : 'no water'}, roof ${roof.toFixed(1)} m, over bed ${(at.y - floorAt(at.x, at.z)).toFixed(1)} m`
    if (all) console.log(line)
    count[end] = (count[end] ?? 0) + 1
    // A truck standing on its nose may show a hand's width.
    if (end === 'Sunk' && roof > 0.2) bad.push(`${line}: roof still dry`)
    if (through > 0) bad.push(`${line}: went ${through.toFixed(1)} m through the seabed`)
    if (end === 'Splashdown' && depthAt(at.x, at.z) >= UNDER_DEPTH) bad.push(`${line}: should have sunk`)
  }
}
console.log(count)
for (const b of bad) console.log('BAD', b)
console.log(bad.length ? 'FAIL' : 'PASS')
process.exit(bad.length ? 1 : 0)

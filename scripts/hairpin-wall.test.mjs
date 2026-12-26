// Drives a truck at the rock step in the last hairpin before the tall bridge. From the lower leg it must not get up to
// the upper one; from the upper leg it may drop off: further than 50 m of track back, the game puts it back up (ownStretch.js). Counts those that end on their roof.
//   node scripts/hairpin-wall.test.mjs
import RAPIER from '@dimforge/rapier3d-compat'
import { addGroundCollider, groundGrid, nearestOnTrack, pointAtS, terrainHeight } from '../src/track.js'
import { createBarrierGlide } from '../src/barrierGlide.js'
import { addHairpinCollider } from '../src/track/hairpinWall.js'
import { applyDrag, createTruckBody, createVehicle, placeBody } from '../src/vehicle.js'

const DT = 1 / 60
const CORNERS = [1.45, -1.55].flatMap((z) => [1, -1].map((x) => ({ x, y: 0.56385, z, radius: 0.564, front: z > 0 })))
await RAPIER.init()
const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
world.timestep = DT
const { positions, indices } = groundGrid()
addGroundCollider(world, RAPIER, positions, indices)
if (!process.argv.includes('--without')) addHairpinCollider(world, RAPIER)
const body = createTruckBody(world)
const vehicle = createVehicle(world, body, CORNERS)

let crossed = 0
let rolled = 0
let runs = 0
let climbs = 0
const TIGHT = 20
for (const [leg, stops] of [['upper', [892, 902, 912, 922]], ['lower', [804, 812, 820, 828, 836, 842]]]) {
  for (const s of stops) {
    for (const kmh of [30, 60, 90]) {
      for (const deg of [35, 60, 90]) {
        // The wall is to the right of travel on both legs.
        const a = (deg * Math.PI) / 180
        const p = pointAtS(s)
        // Positive yaw turns left here, so to the right of travel is the other way in the road's own frame.
        const dx = p.fx * Math.cos(a) + p.fz * Math.sin(a)
        const dz = p.fz * Math.cos(a) - p.fx * Math.sin(a)
        placeBody(body, vehicle, { x: p.x, y: terrainHeight(p.x, p.z) + 0.05, z: p.z, yaw: Math.atan2(dx, dz) })
        body.setLinvel({ x: (dx * kmh) / 3.6, y: 0, z: (dz * kmh) / 3.6 }, true)
        const glide = process.argv.includes('--without') ? null : createBarrierGlide()
        let minUp = 1
        let over = false
        let driven = 0
        let gained = 0
        let last = p
        let where = ''
        for (let t = 0; t < 2.5; t += DT) {
          vehicle.step(DT, { throttle: 1, brake: 0, steer: 0, handbrake: false, nitro: 0, pitch: 0 })
          applyDrag(body, DT)
          glide?.step([body], DT, () => true, null)
          world.step()
          const at = body.translation()
          const q = body.rotation()
          minUp = Math.min(minUp, 1 - 2 * (q.x * q.x + q.z * q.z))
          const near = nearestOnTrack(at.x, at.z)
          if (!over) driven += Math.hypot(at.x - last.x, at.z - last.z)
          last = at
          const [from, to] = leg === 'upper' ? [806, 852] : [880, 934]
          if (near.s > from && near.s < to && Math.abs(near.lateral) < 9) {
            if (!over) {
              gained = near.s - s - driven
              where = `at s ${near.s.toFixed(0)}, ${gained.toFixed(0)} m of track saved`
            }
            over = true
          }
        }
        runs++
        // Hugging the inside of the bend itself is just a tight line.
        if (over && leg === 'lower' && gained > TIGHT) crossed++
        if (leg === 'lower') climbs++
        if (minUp < 0.2) rolled++
        if (over || minUp < 0.2) console.log(leg, 's', s, kmh, 'km/h', deg, 'deg', over ? `${leg === 'lower' ? 'CROSSED' : 'dropped'} ${where}` : '', 'up', minUp.toFixed(2))
      }
    }
  }
}
console.log(`${climbs - crossed} of ${climbs} climbs stopped by the step, ${rolled} of ${runs} rolled over`)
if (crossed) process.exitCode = 1

// Leaving the road anywhere on the lap: a truck that ends up on another leg, or down a drop it can't climb, goes back
// to where it left. One that only runs wide is left alone.
//   node scripts/out-of-bounds.test.mjs [--without]   --without: as if only the reset line counted, to see what it misses
// The lap is split over a few processes, so it takes well under a minute.
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import RAPIER from '@dimforge/rapier3d-compat'
import { observe } from '../src/ai.js'
import { createBarrierGlide } from '../src/barrierGlide.js'
import { createSinking } from '../src/game/sinking.js'
import { createOwnStretch, OTHER_LEG } from '../src/ownStretch.js'
import { addGroundCollider, groundGrid, isOffLimits, nearestOnTrack, pointAtS, terrainHeight, TRACK_LENGTH as L } from '../src/track.js'
import { addHairpinCollider } from '../src/track/hairpinWall.js'
import { applyDrag, createTruckBody, createVehicle, placeBody } from '../src/vehicle.js'

const DT = 1 / 60
const PARTS = 4
const WITHOUT = process.argv.includes('--without')
// simulate.js: the grace past the reset line.
const OFF_SLACK = 8
const OFF_SECONDS = 2.5
const part = process.argv.find((a) => a.startsWith('--part='))?.slice(7)
const gap = (a, b) => { const d = (((b - a) % L) + L) % L; return d > L / 2 ? d - L : d }
const side = (s, lat) => { const p = pointAtS(s); return { x: p.x + p.fz * lat, z: p.z - p.fx * lat } }

// All the way round, as wide as the reset line allows: never lost, and never far from where it really is.
function driveWide() {
  for (const lat of [0, 6, -6, 9, -9, 12, -12, 15, -15, 18, -18]) {
    const own = createOwnStretch()
    own.place(0)
    let out = 0
    for (let d = 0; d < L; d += 0.6) {
      const { x, z } = side(d, lat)
      const y = terrainHeight(x, z)
      if (isOffLimits(x, y, z)) { out++; own.place(d); continue }
      const q = nearestOnTrack(x, z)
      // Beside another leg already, out where the legs' shoulders meet.
      if (Math.abs(gap(d, q.s)) > OTHER_LEG) { own.place(d); continue }
      own.step({ x, y, z, s: q.s, dist: q.dist }, DT)
      assert.ok(!own.lost, `${lat} m wide at ${d.toFixed(0)}: lost`)
    }
  }
}

async function launches(index) {
  await RAPIER.init()
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  world.timestep = DT
  const { positions, indices } = groundGrid()
  addGroundCollider(world, RAPIER, positions, indices)
  addHairpinCollider(world, RAPIER)
  const body = createTruckBody(world)
  const corners = [1.45, -1.55].flatMap((z) => [1, -1].map((x) => ({ x, y: 0.56385, z, radius: 0.564, front: z > 0 })))
  const vehicle = createVehicle(world, body, corners)
  const own = createOwnStretch()
  const me = {}
  const bad = []
  const count = { back: 0, water: 0, fine: 0, otherLeg: 0 }
  let slowest = 0
  let n = 0
  for (let s = 0; s < L; s += 20) for (const turn of [-1, 1]) for (const deg of [35, 75]) for (const kmh of [60, 105]) {
    if (n++ % PARTS !== index) continue
    const a = (turn * deg * Math.PI) / 180
    const p = pointAtS(s)
    const dx = p.fx * Math.cos(a) + p.fz * Math.sin(a)
    const dz = p.fz * Math.cos(a) - p.fx * Math.sin(a)
    placeBody(body, vehicle, { x: p.x, y: terrainHeight(p.x, p.z) + 0.05, z: p.z, yaw: Math.atan2(dx, dz) })
    body.setLinvel({ x: (dx * kmh) / 3.6, y: 0, z: (dz * kmh) / 3.6 }, true)
    own.place(s)
    const glide = createBarrierGlide()
    const sinking = createSinking({ body, canSink: () => false, onSplash() {}, onSink() {} })
    let offTime = 0
    let strayedAt = null
    let end = null
    let waiting = false
    let driven = 0
    // Longer while it is falling, flies on toward the water or stands in it.
    for (let t = 0; (t < 7 || ((waiting || Math.abs(me.vy) > 2) && t < 16)) && !end; t += DT) {
      if (t > 3 && !own.strayed && offTime === 0 && !waiting && Math.hypot(me.vx, me.vy, me.vz) < 0.2) break
      own.step(observe(body, vehicle, me), DT)
      if (own.strayed) strayedAt ??= t
      driven += Math.hypot(me.vx, me.vz) * DT
      // Off the pedals after a moment, as a driver who has flown off would be.
      vehicle.step(DT, { throttle: t < 1.5 ? 1 : 0, brake: 0, steer: 0, handbrake: false, nitro: 0, pitch: 0 })
      applyDrag(body, DT)
      glide.step([body], DT, () => true, null)
      world.step()
      const at = body.translation()
      const lost = own.lost && !WITHOUT
      const off = lost || isOffLimits(at.x, at.y, at.z)
      offTime = off ? offTime + DT : 0
      const spared = off && !lost && offTime < OFF_SECONDS && !isOffLimits(at.x, at.y, at.z, OFF_SLACK)
      const water = sinking.step(DT, off)
      waiting = water === 'wait'
      if (waiting) continue
      if (water && !(spared && water === 'Off the track')) end = water === 'Off the track' ? 'back' : 'water'
      else if (off && !spared) end = 'back'
      if (end && strayedAt !== null) { count.otherLeg++; slowest = Math.max(slowest, t - strayedAt) }
    }
    count[end ?? 'fine']++
    if (end) continue
    const here = nearestOnTrack(me.x, me.z)
    const p2 = pointAtS(here.s)
    const drop = terrainHeight(p2.x, p2.z) - me.y
    if (Math.abs(gap(s, here.s)) > driven + OTHER_LEG || own.strayed || (drop > 5.5 && drop < 40)) {
      bad.push(`from ${s} ${turn > 0 ? 'left' : 'right'} ${deg} deg ${kmh} km/h: at ${here.s.toFixed(0)}, ${drop.toFixed(1)} m down, x ${me.x.toFixed(0)} z ${me.z.toFixed(0)}`)
    }
  }
  return { bad, count, slowest }
}

if (part != null) {
  process.stdout.write(JSON.stringify(await launches(Number(part))))
} else {
  const running = Promise.all(Array.from({ length: PARTS }, (_, i) => new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), `--part=${i}`, ...(WITHOUT ? ['--without'] : [])], { stdio: ['ignore', 'pipe', 'inherit'] })
    let out = ''
    child.stdout.on('data', (d) => (out += d))
    child.on('close', (code) => (code ? reject(new Error(`part ${i} failed`)) : resolve(JSON.parse(out))))
  })))
  driveWide()
  const parts = await running
  const total = {}
  for (const r of parts) for (const k in r.count) total[k] = (total[k] ?? 0) + r.count[k]
  const bad = parts.flatMap((r) => r.bad)
  const by = (line) => Number(line.split(' ')[1])
  bad.sort((a, b) => by(a) - by(b))
  console.log(total, `longest on another leg ${Math.max(...parts.map((r) => r.slowest)).toFixed(1)} s`)
  if (bad.length) console.log(bad.join('\n'))
  assert.equal(bad.length, 0, 'left where it can not get back from')
  console.log('out of bounds: all passed')
}

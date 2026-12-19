// Fingerprints the generated world, so moving code around in track.js can be proven to change nothing.
//   node scripts/world-hash.mjs save <file>    write a baseline
//   node scripts/world-hash.mjs check <file>   compare with it, exact to the last bit
// Not covered: anything read from images (Node has none) and the shaders.
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { pathToFileURL } from 'node:url'

const [mode, file, source] = process.argv.slice(2)
if (!['save', 'check'].includes(mode) || !file) {
  console.error('usage: world-hash.mjs save|check <file> [path/to/track.js]')
  process.exit(2)
}
const track = await import(source ? pathToFileURL(resolve(source)).href : '../src/track.js')

// Numbers go in as raw doubles, so -0, NaN and the last bit all count.
function feed(hash, value) {
  if (typeof value === 'number') {
    const b = Buffer.alloc(9)
    b[0] = 1
    b.writeDoubleLE(value, 1)
    hash.update(b)
  } else if (ArrayBuffer.isView(value)) {
    hash.update(value.constructor.name + value.length)
    hash.update(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
  } else if (Array.isArray(value)) {
    hash.update(`[${value.length}`)
    for (const v of value) feed(hash, v)
  } else if (value && typeof value === 'object') {
    for (const k of Object.keys(value)) {
      hash.update(`.${k}`)
      feed(hash, value[k])
    }
  } else hash.update(`${typeof value}:${value}`)
}
const digest = (value) => {
  const h = createHash('sha256')
  feed(h, value)
  return h.digest('hex').slice(0, 24)
}

const out = { exports: Object.entries(track).map(([k, v]) => `${k}:${typeof v}`).sort().join(' ') }

// Points across the island, off the grid's own lines, plus a dense band along the road.
const spots = []
for (let x = -259.3; x < 260; x += 3.7) for (let z = -199.1; z < 200; z += 3.7) spots.push([x, z])
for (let s = 0; s < track.TRACK_LENGTH; s += 2.3) {
  const p = track.pointAtS(s)
  for (const side of [-24, -12, -6.5, -3, 0, 3, 6.5, 12, 24]) spots.push([p.x + p.fz * side, p.z - p.fx * side])
}

// Every exported function that answers for a point on the map.
const at = {
  terrainHeight: (x, z) => track.terrainHeight(x, z),
  nearestOnTrack: (x, z) => ({ ...track.nearestOnTrack(x, z) }),
  onPavement: (x, z) => track.onPavement(x, track.terrainHeight(x, z), z),
  isOffLimits: (x, z) => track.isOffLimits(x, track.terrainHeight(x, z), z),
  isOffLimitsLow: (x, z) => track.isOffLimits(x, track.terrainHeight(x, z) - 9, z),
  pastReach: (x, z) => track.pastReach(x, z),
  roadDistance: (x, z) => track.roadDistance(x, z),
  onBay: (x, z) => track.onBay(x, z),
  nearPaddock: (x, z) => track.nearPaddock(x, z, 1),
  nearVillaLane: (x, z) => track.nearVillaLane(x, z, 1),
  nearStartArch: (x, z) => track.nearStartArch(x, z, 1),
  grassCover: (x, z) => track.grassCover(x, z),
  grassCoverAt: (x, z) => track.grassCoverAt(x, z),
  grassGroundAt: (x, z) => track.grassGroundAt(x, z),
  groundColorAt: (x, z) => [...track.groundColorAt(x, z)],
  groundTint: (x, z) => track.groundTint(x, z, track.terrainHeight(x, z)),
  groundFace: (x, z) => track.groundFace(x, z),
}

// What a first caller sees must not depend on who calls first: some answers are remembered lazily.
out.grid = digest(track.groundGrid())
for (const [name, fn] of Object.entries(at)) {
  if (!track[name.replace('Low', '')]) continue
  out[name] = digest(spots.map(([x, z]) => fn(x, z)))
}

const along = Array.from({ length: 2000 }, (_, i) => i / 2000)
out.pointAtT = digest(along.map((t) => ({ ...track.pointAtT(t) })))
out.pointAtS = digest(along.map((t) => ({ ...track.pointAtS(t * track.TRACK_LENGTH * 1.2 - 100) })))
out.scatterS = digest(along.map((t) => track.scatterS(t)))
out.inRanges = digest(along.map((t) => [track.inChicane(t), track.inCoast(t), track.inBay(t)]))
out.nearBridge = digest(along.map((t) => [track.nearBridge(t * track.TRACK_LENGTH), track.nearBridge(t * track.TRACK_LENGTH, 8)]))
out.framePoint = digest(along.map((t) => ({ ...track.framePoint(t * 80 - 40, 30 - t * 70) })))
out.gridPose = digest([0, 1, 2, 3].flatMap((i) => [track.gridPose(i), track.gridPose(i, 400)]))
out.rocks = digest(track.firstTurnRockSpots())

// Forest patches change the grass, so do them last.
const patches = Array.from({ length: 12 }, (_, i) => {
  const fx = Math.cos(i)
  const fz = Math.sin(i)
  // A negative radius along the road marks a yard, which grows on sand too.
  return { x: i * 31 - 180, z: ((i * 53) % 200) - 100, a: (i % 3 ? 1 : -1) * (9 + i), b: 7 + i * 0.5, fx, fz, lx: fz, lz: -fx }
})
track.setForestPatches(patches)
for (const name of ['grassCover', 'grassCoverAt', 'grassGroundAt', 'groundColorAt']) {
  out[`${name}+forest`] = digest(spots.map(([x, z]) => at[name](x, z)))
}

// Plain values and tables: everything exported that is not a function or a live shader object.
for (const [name, value] of Object.entries(track)) {
  if (typeof value === 'function') continue
  out[`value ${name}`] = digest(value)
}

// What gets built in the physics world, recorded in order by a stand-in for Rapier.
const calls = []
const chain = (tag) => new Proxy({}, {
  get: (_, key) => (...args) => {
    calls.push([tag, String(key), ...args.map((a) => (a && a.__stub ? 'obj' : a))])
    return chain(tag)
  },
})
const stub = { __stub: true }
const world = { createRigidBody: () => (calls.push('body'), stub), createCollider: () => (calls.push('collider'), stub) }
const RAPIER = {
  CoefficientCombineRule: { Min: 'min', Max: 'max', Average: 'average', Multiply: 'multiply' },
  RigidBodyDesc: new Proxy({}, { get: (_, k) => (...a) => (calls.push([String(k), ...a]), chain('body')) }),
  ColliderDesc: new Proxy({}, { get: (_, k) => (...a) => (calls.push([String(k), ...a]), chain('shape')) }),
}
track.addBridgeCollider(world, RAPIER)
out.bridgeColliders = `${calls.length} ${digest(calls)}`

if (mode === 'save') {
  writeFileSync(file, JSON.stringify(out, null, 2))
  console.log(`saved ${Object.keys(out).length} fingerprints, ${spots.length} points`)
} else {
  const want = JSON.parse(readFileSync(file, 'utf8'))
  const bad = [...new Set([...Object.keys(want), ...Object.keys(out)])].filter((k) => want[k] !== out[k])
  if (bad.length) {
    console.error(`WORLD CHANGED: ${bad.join(', ')}`)
    process.exit(1)
  }
  console.log(`world identical: ${Object.keys(out).length} fingerprints, ${spots.length} points`)
}

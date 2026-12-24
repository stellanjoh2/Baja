// The puddles on the ocean drive: node scripts/puddles.test.mjs
import assert from 'node:assert/strict'
import { PUDDLES, waterDepth } from '../src/puddles.js'
import { groundFace, groundGrid, nearestOnTrack, pointAtS } from '../src/track.js'
import { paveInside } from '../src/track/paddockGround.js'

groundGrid()
let area = 0
for (const p of PUDDLES) {
  let deepest = -1
  for (let ds = -p.long * 1.5; ds <= p.long * 1.5; ds += 0.25) {
    for (let dl = -p.wide * 1.5; dl <= p.wide * 1.5; dl += 0.25) {
      const depth = waterDepth(p.s + ds, p.side + dl)
      deepest = Math.max(deepest, depth)
      if (depth < 0) continue
      area += 0.0625
      const c = pointAtS(p.s + ds)
      const x = c.x + c.fz * (p.side + dl)
      const z = c.z - c.fx * (p.side + dl)
      const [end, edge] = paveInside(nearestOnTrack(x, z))
      assert(end > 4 && edge > 0.3, `water off the asphalt at s ${(p.s + ds).toFixed(1)}, side ${(p.side + dl).toFixed(1)}`)
      // The mirror is one level plane, so ground far from it would show a picture out of place.
      const { y } = groundFace(x, z)
      assert(Math.abs(y - 3.1) < 0.25, `water at height ${y.toFixed(2)} at s ${(p.s + ds).toFixed(1)}, side ${(p.side + dl).toFixed(1)}`)
    }
  }
  assert(deepest > 0.2, `the puddle at s ${p.s} holds water (${deepest.toFixed(2)})`)
}
assert(area > 40, `${area.toFixed(0)} m2 of water`)
console.log('ok', area.toFixed(0), 'm2 of water in', PUDDLES.length, 'puddles')

// A truck through the big puddle at s 736: water flies, both sides, and the tires print wet tracks after it without drifting.
const THREE = await import('three/webgpu')
const { createPuddleSplash } = await import('../src/puddleSplash.js')
const { waterAt } = await import('../src/puddles.js')
const heard = []
let stirs = 0
const scene = new THREE.Scene()
const splash = createPuddleSplash(scene, { trucks: 1, puddles: { stir: () => stirs++ }, juice: { puddle: (speed) => heard.push(speed) } })
const contacts = [[1.1, 1.6], [-1.1, 1.6], [1.1, -1.6], [-1.1, -1.6]].map(([dx, dz]) => ({ dx, dz, front: dz > 0, grounded: true, paved: true }))
const sprayFrom = scene.getObjectByName('PuddleSpray').geometry.attributes.sprayFrom
const thrown = () => { let n = 0; for (let i = 0; i < sprayFrom.count; i++) if (sprayFrom.getX(i) !== -1e3) n++; return n }
const marks = scene.getObjectByName('WetTracks').geometry.attributes.mark
const tracked = () => { let n = 0; for (let i = 0; i < marks.count; i++) if (marks.getZ(i) > 0.05) n++; return n }
let dryDrops = null
for (let s = 640; s < 860; s += 20 / 60) {
  const p = pointAtS(s)
  for (const c of contacts) {
    c.x = p.x + p.fz * c.dx + p.fx * c.dz
    c.z = p.z - p.fx * c.dx + p.fz * c.dz
    c.y = groundFace(c.x, c.z).y
  }
  splash.drive(1 / 60, 0, { contacts, velocity: { x: p.fx * 20, z: p.fz * 20 }, heading: { x: p.fx, z: p.fz }, player: true })
  splash.update(1 / 60)
  if (dryDrops === null && s > 690) dryDrops = [thrown(), tracked()]
}
assert.deepEqual(dryDrops, [0, 0], 'nothing before the first puddle')
assert(thrown() > 100 && stirs > 10 && heard.length >= 3, `drops ${thrown()}, rings ${stirs}, sounds ${heard.length}`)
assert(tracked() > 100, 'wet tracks')
assert(contacts.every((c) => c.wet === 0 && c.water === 0), 'the tires have dried by the end')
assert.equal(waterAt(0, 0), -1)
console.log('ok', thrown(), 'drops,', stirs, 'rings,', heard.length, 'splashes,', tracked(), 'track corners')

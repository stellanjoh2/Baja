// Tire marks (src/skidmarks.js): node scripts/skidmarks.test.mjs
// All four tires mark, nothing marks in clean driving, and no piece dips under the drawn ground anywhere on the lap.
import assert from 'node:assert/strict'
import * as THREE from 'three/webgpu'
import { createSkidmarks, markStrength, surfaceAt } from '../src/skidmarks.js'
import { groundGrid, onPavement, pointAtS, terrainHeight, TRACK_LENGTH } from '../src/track.js'

groundGrid()
const heading = new THREE.Vector3(0, 0, 1)
const at = (x, z, more = {}) => markStrength({ velocity: { x, z }, heading, brake: 0, handbrake: false, ...more })
assert.deepEqual(at(0, 30), { front: 0, rear: 0 }, 'straight and fast leaves nothing')
assert(at(2, 25).rear < 0.01, 'a clean corner leaves nothing')
for (const [name, s] of [['brakes', at(0, 25, { brake: 1 })], ['drift', at(8, 18)], ['handbrake', at(0, 20, { handbrake: true })]]) {
  assert(s.front > 0.5 && s.rear > 0.5, `${name}: all four tires mark`)
}
assert.equal(at(0, 0, { brake: 1, handbrake: true }).rear, 0, 'nothing at a standstill')

// A truck braking round the whole lap, on the line and off to the sides, at an angle.
const scene = new THREE.Scene()
let worst = { under: 0 }
let highest = 0
let pieces = 0
let paved = 0
let gaps = 0
const under = []
for (const lateral of [-9, -4, 0, 4, 9]) {
  const skid = createSkidmarks(scene, 1)
  const { position, mark, born } = skid.mesh.geometry.attributes
  const contacts = [[-0.9, 1.6], [0.9, 1.6], [-0.9, -1.6], [0.9, -1.6]].map(([x, z]) => ({ dx: x, dz: z, front: z > 0, grounded: true }))
  let seen = -1
  for (let s = 0; s < TRACK_LENGTH; s += 0.5) {
    const p = pointAtS(s)
    const yaw = 0.5
    const h = { x: p.fx * Math.cos(yaw) + p.fz * Math.sin(yaw), z: p.fz * Math.cos(yaw) - p.fx * Math.sin(yaw) }
    for (const c of contacts) {
      c.x = p.x + p.fz * lateral + h.z * c.dx + h.x * c.dz
      c.z = p.z - p.fx * lateral - h.x * c.dx + h.z * c.dz
      c.y = terrainHeight(c.x, c.z)
      const on = surfaceAt(c.x, c.z, c.y)
      if (on) c.y = on.y
      c.paved = onPavement(c.x, c.y, c.z)
    }
    skid.lay(1 / 60, 0, { contacts, velocity: { x: p.fx * 30, z: p.fz * 30 }, heading: h, brake: 1, handbrake: false })
    skid.update(1 / 60)
    // The newest pieces still follow a tire, so they wait for a later round.
    const pool = born.count / 4
    let newest = seen
    while (born.getY(((newest + 1) % pool) * 4) === newest + 1) newest++
    const top = Math.max(seen, newest - 12)
    for (let n = seen + 1; n <= top; n++) {
      const i = (n % pool) * 4
      if (mark.getZ(i) === 0 && mark.getZ(i + 2) === 0) continue
      pieces++
      if (mark.getW(i) === 1) paved++
      const [a, b, c, d] = [0, 1, 2, 3].map((k) => new THREE.Vector3().fromBufferAttribute(position, i + k))
      if (a.distanceTo(c) > 0.6) gaps++
      for (const tri of [[a, b, c], [c, b, d]]) {
        for (const [u, v] of [[0.5, 0], [0.5, 0.5], [0, 0.5], [0.33, 0.33], [0.25, 0.25], [0.6, 0.2], [0.2, 0.6]]) {
          const q = tri[0].clone().multiplyScalar(1 - u - v).addScaledVector(tri[1], u).addScaledVector(tri[2], v)
          const on = surfaceAt(q.x, q.z, q.y)
          // Cliff faces, where no truck stands.
          if (!on || on.ny < 0.8) continue
          const ground = on.y
          highest = Math.max(highest, q.y - ground)
          under.push(ground - q.y)
          if (ground - q.y > worst.under) worst = { under: ground - q.y, s, lateral }
        }
      }
    }
    seen = top
  }
  skid.mesh.geometry.dispose()
}
console.log(`${pieces} pieces (${paved} on asphalt), deepest under the ground ${(worst.under * 100).toFixed(1)} cm at s ${worst.s} lateral ${worst.lateral}, highest over it ${(highest * 100).toFixed(1)} cm, ${gaps} too long. Under by 1 cm or more: ${under.filter((u) => u > 0.01).length} of ${under.length} points, 3 cm: ${under.filter((u) => u > 0.03).length}`)
assert(pieces > 5000 && paved > 100)
// The material's depth offset hides the last centimeter or so.
assert(under.filter((u) => u > 0.01).length < under.length / 10000 && worst.under < 0.05, 'marks stay on the ground')

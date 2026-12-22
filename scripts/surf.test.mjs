// The surf along the shores and the jetski that races the truck: node scripts/surf.test.mjs
import assert from 'node:assert/strict'
import * as THREE from 'three/webgpu'
import { createSurf, SHORES } from '../src/surf.js'
import { oceanLoop, paceFor } from '../src/oceanRun.js'
import { pointAtS, terrainHeight, TRACK_LENGTH, WATER_LEVEL } from '../src/track.js'

const scene = new THREE.Scene()
const surf = createSurf(scene)
const camera = new THREE.PerspectiveCamera()
for (const { name, from, to } of SHORES) {
  const mid = pointAtS((from + to) / 2)
  camera.position.set(mid.x, 12, mid.z)
  let most = 0
  let took = 0
  for (let i = 0; i < 900; i++) {
    const at = performance.now()
    surf.update(1 / 60, camera, { s: from - 30 + (i / 900) * (to - from + 60), speed: 15 })
    took += performance.now() - at
    // Foam well out from the waterline, anywhere along the shore: only a wave brings it there.
    const foam = scene.getObjectByName(`${name}Foam`).geometry.attributes.surf.array
    const rows = name === 'OceanDrive' ? 12 : 18
    for (let n = 9; n * 4 < foam.length; n += rows) most = Math.max(most, foam[n * 4 + 2])
  }
  const mesh = scene.getObjectByName(`${name}Foam`)
  assert(scene.getObjectByName(`Surf${name}`).visible, `${name} shows when near`)
  assert(mesh.geometry.attributes.position.array.every(Number.isFinite), `${name} stays finite`)
  assert(most > 0.4, `${name} gets waves (${most})`)
  // The waterline moves smoothly from one meter to the next, or the columns fold over each other.
  const p = mesh.geometry.attributes.position.array
  const rows = [...p].findIndex((v, i) => i > 0 && i % 3 === 0 && mesh.geometry.attributes.surf.array[(i / 3) * 4] === 1) / 3
  const cols = p.length / 3 / rows
  for (let i = 1; i < cols; i++) {
    const a = (i - 1) * rows * 3
    const b = i * rows * 3
    for (const row of [0, rows - 1]) {
      const gap = Math.hypot(p[b + row * 3] - p[a + row * 3], p[b + row * 3 + 2] - p[a + row * 3 + 2])
      assert(gap > 0.05 && gap < 2.5, `${name}: columns ${gap.toFixed(2)} m apart at column ${i}, row ${row}`)
    }
  }
  console.log(name, 'ms per frame', (took / 900).toFixed(3))
}
camera.position.set(2000, 0, 2000)
surf.update(1 / 60, camera, null)
assert(SHORES.every(({ name }) => !scene.getObjectByName(`Surf${name}`).visible), 'off when far')

const { path, match } = oceanLoop()
for (let d = 0; d < path.length; d += 1) {
  const p = path.at(d)
  const depth = WATER_LEVEL - terrainHeight(p.x, p.z)
  assert(depth > 1.2, `jetski aground at ${p.x.toFixed(0)}, ${p.z.toFixed(0)}: ${depth.toFixed(1)} m of water`)
  // The north dock, shore end to sea end. It is 5 m wide or so, and the wake needs room too.
  const u = Math.max(0, Math.min(1, ((p.x - 55) * 19 + (p.z - 153) * 29) / (19 ** 2 + 29 ** 2)))
  const off = Math.hypot(p.x - 55 - 19 * u, p.z - 153 - 29 * u)
  assert(off > 9, `${off.toFixed(1)} m from the dock at ${p.x.toFixed(0)}, ${p.z.toFixed(0)}`)
}
// Two laps at several speeds: it is beside the truck for the middle of the waterfront every time.
for (const speed of [12, 20, 28, 34]) {
  for (const start of [0, 0.3, 0.6, 0.9]) {
    const ski = { along: path.length * start, speed: 11 }
    let worst = 0
    for (let d = 0; d < TRACK_LENGTH * 2; d += speed / 60) {
      const s = d % TRACK_LENGTH
      paceFor(ski, 1 / 60, { s, speed }, path.length, match)
      if (s > 705 && s < 765) {
        const p = path.at(ski.along)
        const t = pointAtS(s)
        const ahead = (p.x - t.x) * t.fx + (p.z - t.z) * t.fz
        const left = (p.x - t.x) * t.fz - (p.z - t.z) * t.fx
        assert(left > 10, 'on the left')
        worst = Math.max(worst, Math.abs(ahead - 7))
      }
    }
    assert(worst < 9, `at ${speed} m/s from ${start}: ${worst.toFixed(1)} m off its place`)
  }
}
console.log('surf ok')

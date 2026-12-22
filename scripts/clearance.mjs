// How far each tire can rise before it touches any fixed part of the truck mesh, per steer angle.
// Run: node scripts/clearance.mjs [margin in metres]. vehicle.test.mjs uses it too.
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'

globalThis.ProgressEvent ??= class {} // the glTF loader reports progress with it, node has none

const STEP = 0.015
// Parts truck.js moves with the wheel, plus the steering wheel. Everything else is body.
const MOVING = /^(Hub|Wheel|Link|Cargo|SteeringWheel)/

export async function loadTruck() {
  const file = readFileSync(fileURLToPath(new URL('../public/baja_truck.glb', import.meta.url)))
  const jsonLength = file.readUInt32LE(12)
  const json = JSON.parse(file.subarray(20, 20 + jsonLength).toString())
  // Shape only: node cannot decode the textures.
  for (const key of ['images', 'textures', 'samplers', 'materials', 'extensionsUsed', 'extensionsRequired']) delete json[key]
  for (const mesh of json.meshes) for (const p of mesh.primitives) delete p.material
  const bin = file.subarray(20 + jsonLength + 8)
  json.buffers[0].uri = `data:application/octet-stream;base64,${bin.toString('base64')}`
  const gltf = await new GLTFLoader().parseAsync(JSON.stringify(json), '')
  gltf.scene.updateMatrixWorld(true)
  return gltf.scene
}

// Surface points of a mesh in chassis space, about STEP apart.
export function surface(mesh, toChassis, out, name) {
  const g = mesh.geometry.index ? mesh.geometry.toNonIndexed() : mesh.geometry
  const pos = g.attributes.position
  const m = toChassis.clone().multiply(mesh.matrixWorld)
  const v = [0, 1, 2].map(() => new THREE.Vector3())
  for (let i = 0; i < pos.count; i += 3) {
    for (let k = 0; k < 3; k++) v[k].fromBufferAttribute(pos, i + k).applyMatrix4(m)
    const n = Math.max(1, Math.ceil(Math.max(v[0].distanceTo(v[1]), v[1].distanceTo(v[2]), v[2].distanceTo(v[0])) / STEP))
    for (let a = 0; a <= n; a++) for (let b = 0; b <= n - a; b++) {
      const c = n - a - b
      out.push({
        x: (v[0].x * a + v[1].x * b + v[2].x * c) / n,
        y: (v[0].y * a + v[1].y * b + v[2].y * c) / n,
        z: (v[0].z * a + v[1].z * b + v[2].z * c) / n,
        name,
      })
    }
  }
}

export function buildClearance(scene) {
  const chassis = scene.getObjectByName('Chassis')
  const toChassis = chassis.matrixWorld.clone().invert()
  const fixed = []
  chassis.traverse((o) => {
    if (!o.isMesh) return
    for (let p = o; p && p !== chassis; p = p.parent) if (MOVING.test(p.name)) return
    surface(o, toChassis, fixed, o.name)
  })
  // Neighbouring triangles repeat points. One per 4 mm cell is plenty.
  const seen = new Set()
  const body = fixed.filter((p) => {
    const key = `${Math.round(p.x * 250)},${Math.round(p.y * 250)},${Math.round(p.z * 250)}`
    return !seen.has(key) && seen.add(key)
  })
  const wheels = {}
  for (const corner of ['FL', 'FR', 'RL', 'RR']) {
    const hub = chassis.getObjectByName(`Hub_${corner}`)
    const rest = hub.position.clone()
    const tire = []
    chassis.getObjectByName(`Wheel_${corner}`).traverse((o) => { if (o.isMesh) surface(o, toChassis, tire, corner) })
    // The tire spins, so it is the outline it sweeps: largest radius in each slice across its width.
    const bins = new Map()
    let radius = 0
    let minX = Infinity
    let maxX = -Infinity
    for (const p of tire) {
      const key = Math.round((p.x - rest.x) / 0.01)
      const r = Math.hypot(p.y - rest.y, p.z - rest.z)
      bins.set(key, Math.max(bins.get(key) ?? 0, r))
      radius = Math.max(radius, r)
      minX = Math.min(minX, p.x - rest.x)
      maxX = Math.max(maxX, p.x - rest.x)
    }
    const near = body.filter((p) => Math.hypot(p.x - rest.x, p.z - rest.z) < 0.7 && p.y > rest.y - 0.7)
    wheels[corner] = { rest, bins, radius, minX, maxX, near }
  }
  // Deepest overlap of any fixed part with the tire, and which part. Negative: none.
  function overlap(corner, rise, steer) {
    const w = wheels[corner]
    const c = Math.cos(steer)
    const s = Math.sin(steer)
    let worst = -Infinity
    let part = ''
    for (const p of w.near) {
      const dx = p.x - w.rest.x
      const dz = p.z - w.rest.z
      const lx = dx * c - dz * s
      if (lx < w.minX || lx > w.maxX) continue
      const lz = dx * s + dz * c
      const r = w.bins.get(Math.round(lx / 0.01)) ?? 0
      const depth = r - Math.hypot(p.y - w.rest.y - rise, lz)
      if (depth > worst) { worst = depth; part = p.name }
    }
    return { depth: worst, part }
  }
  return { wheels, overlap }
}

// Largest rise that keeps `margin` metres between the tire and the body, at this steer angle.
export function roomAt({ overlap }, corner, steer, margin = 0) {
  let low = -0.1
  let high = 0.4
  for (let i = 0; i < 9; i++) {
    const mid = (low + high) / 2
    if (overlap(corner, mid, steer).depth > -margin) high = mid
    else low = mid
  }
  return low
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const clearance = buildClearance(await loadTruck())
  const margin = Number(process.argv[2] ?? 0.01)
  console.log(`rise in metres that leaves ${margin} m to the body`)
  console.log('rear', roomAt(clearance, 'RL', 0, margin).toFixed(3), roomAt(clearance, 'RR', 0, margin).toFixed(3))
  for (let i = 0; i <= 15; i++) {
    const steer = i * 0.05
    const room = Math.min(...['FL', 'FR'].flatMap((c) => [steer, -steer].map((a) => roomAt(clearance, c, a, margin))))
    console.log(`front, steer ${steer.toFixed(2)}`, room.toFixed(3))
  }
}

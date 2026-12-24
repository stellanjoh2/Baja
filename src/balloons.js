import * as THREE from 'three/webgpu'
import { attribute, clamp, float, floor, fwidth, instanceIndex, select, texture, uv, varying, vec2 } from 'three/tsl'
import { GLTFLoader } from './loaders.js'
import { pointAtT, terrainHeight } from './track.js'
import { COLS, ROWS, printAtlas } from './balloonPrints.js'

const MODEL_URL = '/models/hot_air_balloon_low_poly.glb'
// Real sport balloons stand ~25–30 m crown to basket floor (envelope ~17 m wide).
// 10% over that, so the prints read from the road.
const HEIGHT = 30.8
// Helicopter cruises ~36 m up. Cruise height is 20% under the old 52 m band, then 10 m lower.
const BASE_ALT = 52
const ALT_SCALE = 0.8
const ALT_DROP = 10
// The envelope's UVs start above this. Basket and ropes sit below it.
const ENVELOPE_V = 0.07

// Spread along the lap, pushed off to alternating sides of the road. The first, third, sixth and ninth cross the
// plane's circle (plane.js), so they ride high enough for him and his banner to pass under the baskets.
const SPOTS = [
  { at: 0.12, side: 90, alt: 15, radius: 60, speed: 0.012, phase: 0.0 },
  // Anchored where it was before the ocean drive moved this stretch of the lap.
  { x: 15.8, z: -13.6, alt: 10, radius: 80, speed: -0.009, phase: 2.1 },
  { at: 0.78, side: 100, alt: 27, radius: 70, speed: 0.01, phase: 4.3 },
  { at: 0.03, side: -130, alt: 16, radius: 75, speed: -0.011, phase: 1.1 },
  { at: 0.28, side: -85, alt: 8, radius: 65, speed: 0.008, phase: 5.5 },
  { at: 0.61, side: 145, alt: 27, radius: 85, speed: -0.007, phase: 3.2 },
  { at: 0.91, side: -105, alt: 3, radius: 55, speed: 0.014, phase: 0.6 },
  // Wide opening shot. Orbits stay small so both remain in that frame.
  { at: 0.212, side: 104, alt: -2, radius: 12, speed: 0.009, phase: 1.4 },
  // Its lap point is inside the center chicane now, so it keeps its old anchor.
  { x: 160.9, z: 109.4, alt: 19, radius: 12, speed: -0.008, phase: 4.2 },
]

// How far up the fabric each vertex sits, in print rows. The UVs squash the long lower bulb,
// so this follows the real length of the envelope's outline instead.
function addPrintRows(geometry) {
  const { position, uv: coord } = geometry.attributes
  const rings = new Map()
  for (let i = 0; i < position.count; i++) {
    const v = coord.getY(i)
    if (v < ENVELOPE_V) continue
    const key = v.toFixed(2)
    const ring = rings.get(key) ?? { v, y: position.getY(i), radius: 0, length: 0 }
    ring.radius = Math.max(ring.radius, Math.hypot(position.getX(i), position.getZ(i)))
    rings.set(key, ring)
  }
  const sorted = [...rings.values()].sort((a, b) => a.v - b.v)
  for (let i = 1; i < sorted.length; i++) {
    const [a, b] = [sorted[i - 1], sorted[i]]
    b.length = a.length + Math.hypot(b.y - a.y, b.radius - a.radius)
  }
  const total = sorted[sorted.length - 1].length
  const rows = new Float32Array(position.count)
  for (let i = 0; i < position.count; i++) {
    const ring = rings.get(coord.getY(i).toFixed(2))
    if (ring) rows[i] = (ring.length / total) * ROWS
  }
  geometry.setAttribute('printRow', new THREE.BufferAttribute(rows, 1))
}

// A different print per balloon on the envelope. Basket and ropes stay as authored.
function envelopeMaterial(src, count) {
  const material = new THREE.MeshStandardNodeMaterial({
    roughness: src.roughness,
    metalness: src.metalness,
  })
  const panel = vec2(uv().x.mul(COLS), attribute('printRow', 'float'))
  // Flat panels, with each edge blended over one screen pixel so far balloons don't shimmer.
  const edge = floor(panel.add(0.5))
  const texel = edge.add(clamp(panel.sub(edge).div(fwidth(panel).max(0.0001)), -0.5, 0.5))
  const row = clamp(texel.y, 0.5, ROWS - 0.5).add(floor(varying(float(instanceIndex)).add(0.5)).mul(ROWS))
  const print = texture(printAtlas(count), vec2(texel.x.div(COLS), row.div(ROWS * count)))
  material.colorNode = select(uv().y.greaterThan(ENVELOPE_V), print.rgb, texture(src.map).rgb)
  return material
}

export async function createBalloons(scene) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const source = gltf.scene
  const box = new THREE.Box3().setFromObject(source)
  const size = box.getSize(new THREE.Vector3())
  const center = box.getCenter(new THREE.Vector3())
  const scale = HEIGHT / size.y
  source.scale.setScalar(scale)
  source.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale)
  source.updateMatrixWorld(true)

  let srcMesh = null
  source.traverse((object) => {
    if (object.isMesh) srcMesh = object
  })
  const geometry = srcMesh.geometry.clone()
  geometry.applyMatrix4(srcMesh.matrixWorld)

  addPrintRows(geometry)

  const mesh = new THREE.InstancedMesh(geometry, envelopeMaterial(srcMesh.material, SPOTS.length), SPOTS.length)
  mesh.name = 'Balloons'
  mesh.castShadow = false
  mesh.receiveShadow = false
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  scene.add(mesh)

  const list = SPOTS.map((spot) => {
    let ax = spot.x
    let az = spot.z
    if (ax == null) {
      // By t, not by centerline index: the chicane adds points mid-lap.
      const p = pointAtT(spot.at)
      ax = p.x + Math.cos(p.yaw) * spot.side
      az = p.z - Math.sin(p.yaw) * spot.side
    }
    return { ...spot, ax, az, ay: terrainHeight(ax, az) + (BASE_ALT + spot.alt) * ALT_SCALE - ALT_DROP }
  })

  const dummy = new THREE.Object3D()
  let clock = 0
  function place() {
    for (let i = 0; i < list.length; i++) {
      const b = list[i]
      const a = b.phase + clock * b.speed
      dummy.position.set(
        b.ax + Math.cos(a) * b.radius,
        b.ay + Math.sin(clock * 0.07 + b.phase) * 2.5,
        b.az + Math.sin(a) * b.radius,
      )
      dummy.rotation.set(0, b.phase + clock * 0.02, 0)
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  }
  place()
  // Orbits carry each balloon up to a diameter away from where it starts.
  mesh.computeBoundingSphere()
  mesh.boundingSphere.radius += Math.max(...SPOTS.map((s) => s.radius)) * 2 + 6

  return {
    // Where one is now: the floor of its basket, into `out`.
    where(i, out) {
      const m = mesh.instanceMatrix.array
      return out.set(m[i * 16 + 12], m[i * 16 + 13], m[i * 16 + 14])
    },
    update(dt) {
      clock += Math.min(dt, 0.05)
      place()
    },
  }
}

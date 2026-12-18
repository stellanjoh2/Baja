import * as THREE from 'three/webgpu'
import { attribute, clamp, distance, float, floor, mix, mod, select, texture, uv, vec3 } from 'three/tsl'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { pointAtT, terrainHeight } from './track.js'
import { BLUE, BLUE_DEEP, CREAM, MAGENTA, TEAL, YELLOW } from './palette.js'

const MODEL_URL = '/models/hot_air_balloon_low_poly.glb'
// Real sport balloons stand ~25–30 m crown to basket floor (envelope ~17 m wide).
const HEIGHT = 28
// Helicopter cruises ~36 m up. Cruise height is 20% under the old 52 m band, then 10 m lower.
const BASE_ALT = 52
const ALT_SCALE = 0.8
const ALT_DROP = 10
// Blue gore in the source texture. White stripes and the basket are the other texels.
const ENVELOPE = new THREE.Color(0x18a3f9)
// Checker rows up the envelope. The lower bulb is one long face, so those cuts
// are closer together and the squares stay square instead of turning into stripes.
const RING_V = [0.12, 0.16, 0.2, 0.24, 0.28, 0.325, 0.417, 0.5, 0.583, 0.667, 0.75, 0.828, 0.917]
// Cool pairs sit far enough apart in lightness for the checker to read. Odd count: five Baja flag balloons, four cool.
const FLAG = [MAGENTA, YELLOW]
const PAIRS = [
  [TEAL, BLUE_DEEP],
  [TEAL, CREAM],
  [BLUE, CREAM],
  FLAG,
  FLAG,
  FLAG,
  FLAG,
  FLAG,
  [BLUE_DEEP, BLUE],
]

// Spread along the lap, pushed off to alternating sides of the road.
const SPOTS = [
  { at: 0.12, side: 90, alt: 0, radius: 60, speed: 0.012, phase: 0.0 },
  // Anchored where it was before the ocean drive moved this stretch of the lap.
  { x: 15.8, z: -13.6, alt: 10, radius: 80, speed: -0.009, phase: 2.1 },
  { at: 0.78, side: 100, alt: 5, radius: 70, speed: 0.01, phase: 4.3 },
  { at: 0.03, side: -130, alt: 16, radius: 75, speed: -0.011, phase: 1.1 },
  { at: 0.28, side: -85, alt: 8, radius: 65, speed: 0.008, phase: 5.5 },
  { at: 0.61, side: 145, alt: 20, radius: 85, speed: -0.007, phase: 3.2 },
  { at: 0.91, side: -105, alt: 3, radius: 55, speed: 0.014, phase: 0.6 },
  // Wide opening shot. Orbits stay small so both remain in that frame.
  { at: 0.212, side: 104, alt: -2, radius: 12, speed: 0.009, phase: 1.4 },
  // Its lap point is inside the center chicane now, so it keeps its old anchor.
  { x: 160.9, z: 109.4, alt: -2, radius: 12, speed: -0.008, phase: 4.2 },
]

// Checker on the envelope, two flat hues per balloon. Basket and ropes stay as authored.
function goreMaterial(src) {
  const material = new THREE.MeshStandardNodeMaterial({
    roughness: src.roughness,
    metalness: src.metalness,
  })
  const sampled = texture(src.map)
  const blue = vec3(ENVELOPE.r, ENVELOPE.g, ENVELOPE.b)
  const white = vec3(1, 1, 1)
  const t = clamp(sampled.r.sub(blue.r).div(white.r.sub(blue.r)), 0, 1)
  const envelope = distance(sampled.rgb, mix(blue, white, t)).lessThan(0.2)

  const coord = uv()
  const col = floor(coord.x.mul(16))
  let row = float(0)
  for (const cut of RING_V) row = row.add(select(coord.y.greaterThan(cut), float(1), float(0)))
  const odd = mod(col.add(row), 2).greaterThan(0.5)
  const check = select(odd, attribute('goreB', 'vec3'), attribute('goreA', 'vec3'))
  material.colorNode = select(envelope, check, sampled.rgb)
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

  const colorA = new THREE.Color()
  const colorB = new THREE.Color()
  const dataA = new Float32Array(SPOTS.length * 3)
  const dataB = new Float32Array(SPOTS.length * 3)
  SPOTS.forEach((_, i) => {
    const [hexA, hexB] = PAIRS[i % PAIRS.length]
    colorA.set(hexA)
    colorB.set(hexB)
    dataA[i * 3] = colorA.r
    dataA[i * 3 + 1] = colorA.g
    dataA[i * 3 + 2] = colorA.b
    dataB[i * 3] = colorB.r
    dataB[i * 3 + 1] = colorB.g
    dataB[i * 3 + 2] = colorB.b
  })
  geometry.setAttribute('goreA', new THREE.InstancedBufferAttribute(dataA, 3))
  geometry.setAttribute('goreB', new THREE.InstancedBufferAttribute(dataB, 3))

  const mesh = new THREE.InstancedMesh(geometry, goreMaterial(srcMesh.material), SPOTS.length)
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
    update(dt) {
      clock += Math.min(dt, 0.05)
      place()
    },
  }
}

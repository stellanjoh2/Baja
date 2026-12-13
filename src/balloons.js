import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { CENTERLINE, terrainHeight } from './track.js'

const MODEL_URL = '/models/hot_air_balloon_low_poly.glb'
// Real sport balloons stand ~25–30 m crown to basket floor (envelope ~17 m wide).
const HEIGHT = 28
// Helicopter cruises ~36 m up; balloons sit a little above that band.
const BASE_ALT = 52

// Spread along the lap, pushed off to alternating sides of the road.
const SPOTS = [
  { at: 0.12, side: 90, alt: 0, radius: 60, speed: 0.012, phase: 0.0 },
  { at: 0.45, side: -120, alt: 10, radius: 80, speed: -0.009, phase: 2.1 },
  { at: 0.78, side: 100, alt: 5, radius: 70, speed: 0.01, phase: 4.3 },
]

export async function createBalloons(scene) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const source = gltf.scene
  const box = new THREE.Box3().setFromObject(source)
  const size = box.getSize(new THREE.Vector3())
  const center = box.getCenter(new THREE.Vector3())
  const scale = HEIGHT / size.y
  source.scale.setScalar(scale)
  source.position.set(-center.x * scale, -box.min.y * scale, -center.z * scale)
  source.traverse((object) => {
    if (!object.isMesh) return
    object.castShadow = true
    object.receiveShadow = false
  })

  const list = SPOTS.map((spot, i) => {
    const p = CENTERLINE[Math.floor(spot.at * CENTERLINE.length) % CENTERLINE.length]
    const rx = Math.cos(p.yaw)
    const rz = -Math.sin(p.yaw)
    const ax = p.x + rx * spot.side
    const az = p.z + rz * spot.side
    const root = new THREE.Group()
    root.name = `Balloon${i}`
    root.add(i === 0 ? source : source.clone())
    root.rotation.y = spot.phase
    scene.add(root)
    return { ...spot, root, ax, az, ay: terrainHeight(ax, az) + BASE_ALT + spot.alt }
  })

  let clock = 0
  function place() {
    for (const b of list) {
      const a = b.phase + clock * b.speed
      b.root.position.set(
        b.ax + Math.cos(a) * b.radius,
        b.ay + Math.sin(clock * 0.07 + b.phase) * 2.5,
        b.az + Math.sin(a) * b.radius,
      )
      b.root.rotation.y = b.phase + clock * 0.02
    }
  }
  place()

  return {
    update(dt) {
      clock += Math.min(dt, 0.05)
      place()
    },
  }
}

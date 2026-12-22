import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { nearestOnTrack, terrainHeight } from './track.js'
import { mergeProp } from './mergeProp.js'

// From scripts/lighthouse_blender.py: ~12.9k tris, base centered on the origin at y = 0.
const MODEL_URL = '/models/lighthouse.glb'
// Crest of the east island off the first big right turn, ~9 m above the sea and well past the reset line.
export const SPOT = { x: 205, z: 87 }
// Coastal towers run 20–30 m; the source is 12.3 m tall.
export const HEIGHT = 26
// Flora keeps out of this radius around the tower.
const CLEAR = 14

export function nearLighthouse(x, z, pad = 0) {
  return Math.hypot(x - SPOT.x, z - SPOT.z) < CLEAR + pad
}

export async function createLighthouse(scene) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const root = gltf.scene
  const box = new THREE.Box3().setFromObject(root)
  const scale = HEIGHT / (box.max.y - box.min.y)
  const radius = Math.max(box.max.x - box.min.x, box.max.z - box.min.z) * 0.5 * scale
  root.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = true
    o.receiveShadow = true
    if (o.material.map) o.material.map.anisotropy = 8
  })

  // Turn the door toward the road.
  const door = new THREE.Box3().setFromObject(root.getObjectByName('Lighthouse_Door')).getCenter(new THREE.Vector3())
  const road = nearestOnTrack(SPOT.x, SPOT.z)
  const toRoad = Math.atan2(road.x - SPOT.x, road.z - SPOT.z)
  root.rotation.y = toRoad - Math.atan2(door.x, door.z)
  // Lamp and tower slate share a material. Glass, glow and the see-through window stay as they are.
  mergeProp(root)

  // Sit on the lowest ground under the footprint so no edge of the base floats.
  let y = terrainHeight(SPOT.x, SPOT.z)
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2
    y = Math.min(y, terrainHeight(SPOT.x + Math.cos(a) * radius, SPOT.z + Math.sin(a) * radius))
  }
  root.name = 'Lighthouse'
  root.userData.placeable = true
  root.scale.setScalar(scale)
  root.position.set(SPOT.x, y - 0.15, SPOT.z)
  scene.add(root)
  return root
}

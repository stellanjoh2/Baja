import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { WATER_LEVEL } from './track.js'

const MODEL_URL = '/models/yacht.glb'
// In the bay just north of the lighthouse, broadside to the beach.
export const SPOT = { x: 198, z: 134 }
// Half the diagonal of the 70 m hull, so scenery stays off the deck and the bow.
const HULL_R = 38

export function nearYacht(x, z, pad = 0) {
  return Math.hypot(x - SPOT.x, z - SPOT.z) < HULL_R + pad
}
// Bow points east-northeast, along the shore toward the point.
export const YAW = 1.15
// Source is a 40 m motor yacht in centimeters, scaled up so it reads from the beach.
const LENGTH = 70
// Deck sits near local y = -6. Waterline is 1.2 m under that, then lifted so the hull isn't sunk.
const WATERLINE = -7.2
const LIFT = 7.5

export async function createYacht(scene) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const root = gltf.scene
  const box = new THREE.Box3().setFromObject(root)
  const scale = LENGTH / (box.max.z - box.min.z)
  const center = box.getCenter(new THREE.Vector3())
  root.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = true
    o.receiveShadow = true
    const mats = Array.isArray(o.material) ? o.material : [o.material]
    for (const mat of mats) {
      if (mat?.map) mat.map.anisotropy = 8
    }
  })

  root.scale.setScalar(scale)
  root.position.set(-center.x * scale, -WATERLINE * scale, -center.z * scale)

  const pivot = new THREE.Group()
  pivot.name = 'Yacht'
  pivot.rotation.y = YAW
  pivot.position.set(SPOT.x, WATER_LEVEL + LIFT, SPOT.z)
  pivot.add(root)
  scene.add(pivot)
  return pivot
}

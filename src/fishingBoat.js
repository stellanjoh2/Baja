import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { berthOnWalkway } from './dock.js'
import { WATER_LEVEL } from './track.js'

const MODEL_URL = '/models/fishing_boat.glb'

// Bays the chase camera looks into, plus one moored on the residential pier.
// Bow is model +Z.
const SPOTS = [
  { name: 'FishingBoatNorth', x: 96, z: 179, yaw: 1.571 },
  { name: 'FishingBoatEast', x: 232, z: 16, yaw: -1.571 },
  { name: 'FishingBoatBridge', x: -220, z: -36, yaw: -1.047 },
]

// Jetskis are 3.3 m at file scale. The yacht is a 40 m hull brought up to 70 m.
// The source boat is 6.2 m; four times that still sits under the yacht and reads from the road.
const LENGTH = 24.8
// Keel sits near y = -123, the rudder tops out near y = -5, and the deck and
// fish-hold start near y = 55. This line runs through the middle of the hull.
const WATERLINE = 42

export async function createFishingBoats(scene, piers = []) {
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

  const villa = piers.find((pier) => pier.name === 'Dock_Villa04')
  const spots = villa
    ? [...SPOTS, berthOnWalkway(villa, (box.max.x - box.min.x) * scale * 0.5, LENGTH * 0.5)]
    : SPOTS

  for (let i = 0; i < spots.length; i++) {
    const spot = spots[i]
    const pivot = new THREE.Group()
    pivot.name = spot.name
    pivot.userData.placeable = true
    pivot.rotation.y = spot.yaw
    pivot.position.set(spot.x, WATER_LEVEL + 0.5, spot.z)
    pivot.add(i === 0 ? root : root.clone())
    scene.add(pivot)
  }
}

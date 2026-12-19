import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { BOAT_BERTHS } from './beachfront.js'
import { markAfloat } from './seaLight.js'
import { WATER_LEVEL } from './track.js'
import { RED_FADED, TEAL, YELLOW_FADED } from './palette.js'
import { recolor } from './recolor.js'
import { mergeProp } from './mergeProp.js'

const MODEL_URL = '/models/fishing_boat.glb'

// Bays the chase camera looks into. The villas' own boats are in BOAT_BERTHS.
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

// Hull paint by berth `paint` id. The source hull is HULL; whites, wood and trim stay.
const HULL = 0x0088a0
const PAINTS = [TEAL, RED_FADED, YELLOW_FADED]

function repaint(root, paint, cache) {
  root.traverse((o) => {
    if (!o.isMesh || !o.material.map) return
    const key = `${o.material.uuid}:${paint}`
    if (!cache.has(key)) cache.set(key, recolor(o.material, HULL, PAINTS[paint]))
    o.material = cache.get(key)
  })
}

export async function createFishingBoats(scene) {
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

  mergeProp(root)
  markAfloat(root)
  root.scale.setScalar(scale)
  root.position.set(-center.x * scale, -WATERLINE * scale, -center.z * scale)

  const spots = [...SPOTS, ...BOAT_BERTHS]
  const paints = new Map()

  for (let i = 0; i < spots.length; i++) {
    const spot = spots[i]
    const pivot = new THREE.Group()
    pivot.name = spot.name
    pivot.userData.placeable = true
    pivot.rotation.y = spot.yaw
    const size = (spot.length ?? LENGTH) / LENGTH
    pivot.scale.setScalar(size)
    pivot.position.set(spot.x, WATER_LEVEL + 0.5 * size, spot.z)
    const boat = root.clone()
    repaint(boat, spot.paint ?? 0, paints)
    pivot.add(boat)
    scene.add(pivot)
  }
}

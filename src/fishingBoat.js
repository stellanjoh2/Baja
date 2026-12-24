import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { BOAT_BERTHS } from './beachfront.js'
import { markAfloat } from './seaLight.js'
import { WATER_LEVEL } from './track.js'
import { RED_FADED, YELLOW_FADED } from './palette.js'
import { recolor } from './recolor.js'
import { mergeProp } from './mergeProp.js'

const MODEL_URL = '/models/fishing_boat2.glb'

// Bays the chase camera looks into. The villas' own boats are in BOAT_BERTHS.
// Bow is model +Z.
const SPOTS = [
  { name: 'FishingBoatNorth', x: 96, z: 179, yaw: 1.571 },
  { name: 'FishingBoatEast', x: 232, z: 16, yaw: -1.571 },
  { name: 'FishingBoatBridge', x: -220, z: -36, yaw: -1.047 },
]

// Jetskis are 3.3 m at file scale. The yacht is a 40 m hull brought up to 70 m.
// The boat is built at this length (scripts/fishing_boat_blender.py): under the yacht, and it reads from the road.
const LENGTH = 24.8
// Meters above the keel. The pivot sits 0.5 above the sea, so the sea meets the hull at 4.2, on the
// painted stripe: the deck (5.1) is 0.9 above it and the lowest rail (6.3) 2.1.
const WATERLINE = 4.7

// Hull paint by berth `paint` id; 0 is the boat's own green. HULL is that green as it sits in the
// texture. The match is wide enough for its worn patches and stops short of the wood and the cabin.
const HULL = 0x314322
const HULL_MATCH = [0.18, 0.26]
const PAINTS = [null, RED_FADED, YELLOW_FADED]

function repaint(root, paint, cache) {
  if (!PAINTS[paint]) return
  root.traverse((o) => {
    if (o.material?.name !== 'BoatHull') return
    const key = `${o.material.uuid}:${paint}`
    if (!cache.has(key)) cache.set(key, recolor(o.material, HULL, PAINTS[paint], ...HULL_MATCH))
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
    o.castShadow = !o.material.transparent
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

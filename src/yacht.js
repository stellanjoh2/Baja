import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { markAfloat } from './seaLight.js'
import { WATER_LEVEL } from './track.js'
import { YACHT_SPOT, YACHT_YAW } from './track/mooring.js'

const MODEL_URL = '/models/yacht.glb'
// In the water by the lighthouse. The sea floor is dug out under it there.
export const SPOT = YACHT_SPOT
// Pivot above the sea. The hull sat at 7.32 while the sea was about -0.182,
// and that gap is the draft, so a higher sea carries both boats.
const HULL_ABOVE_SEA = 7.502
const HULL_Y = WATER_LEVEL + HULL_ABOVE_SEA
// Half the diagonal of the 70 m hull, so scenery stays off the deck and the bow.
const HULL_R = 38

// Open water on the sea side of the stone bridge, broadside to the span.
export const BRIDGE = { x: -210, z: -57, yaw: -1.9 }

export function nearYacht(x, z, pad = 0) {
  const reach = HULL_R + pad
  return Math.hypot(x - SPOT.x, z - SPOT.z) < reach || Math.hypot(x - BRIDGE.x, z - BRIDGE.z) < reach
}

// Broadside to that approach, so the side of the hull faces the hill.
export const YAW = YACHT_YAW

// Hull frame once the boat is floated: +Z toward the bow, +X to starboard, Y up from the waterline.
// Feet sit on open deck, inset from the rails. The side walks are too narrow to stand in,
// and the radar arch covers the back of the flybridge.
// The lighthouse yacht watches the track off the bow; the bridge yacht watches it off the stern.
const BOW_WATCH = { x: -0.636, z: 0.771 }
const STERN_WATCH = { x: 0.443, z: -0.897 }
const GUESTS = [
  {
    boat: { x: SPOT.x, z: SPOT.z, yaw: YAW },
    watch: BOW_WATCH,
    people: [
      { x: -2.6, y: 0.873, z: 20.6, lean: -0.08 },
      { x: -2.8, y: 0.873, z: 22.4, lean: 0.1 },
      { x: -2.6, y: 9.146, z: -0.5, lean: -0.06 },
      { x: -0.8, y: 9.174, z: -0.6, lean: 0.12 },
    ],
  },
  {
    boat: { x: BRIDGE.x, z: BRIDGE.z, yaw: BRIDGE.yaw },
    watch: STERN_WATCH,
    people: [
      { x: 3.6, y: 4.037, z: -24.6, lean: 0.08 },
      { x: 1.6, y: 4.037, z: -23.6, lean: -0.05 },
      { x: -0.2, y: 4.037, z: -24.4, lean: 0.14 },
    ],
  },
]

export function yachtGuests() {
  return GUESTS.map(({ boat, watch, people }) => {
    const c = Math.cos(boat.yaw)
    const s = Math.sin(boat.yaw)
    const fx = watch.x * c + watch.z * s
    const fz = -watch.x * s + watch.z * c
    const yaw = Math.atan2(fx, fz)
    return people.map((p) => ({
      x: boat.x + p.x * c + p.z * s,
      y: HULL_Y + p.y,
      z: boat.z - p.x * s + p.z * c,
      yaw: yaw + p.lean,
    }))
  })
}

// Source is a 40 m motor yacht in centimeters, scaled up so it reads from the beach.
const LENGTH = 70
// Deck sits near local y = -6. Waterline is 1.2 m under that, then lifted so the hull isn't sunk.
const WATERLINE = -7.2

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

  markAfloat(root)
  root.scale.setScalar(scale)
  root.position.set(-center.x * scale, -WATERLINE * scale, -center.z * scale)

  const spots = [
    { name: 'Yacht', x: SPOT.x, z: SPOT.z, yaw: YAW, boat: root },
    { name: 'YachtBridge', x: BRIDGE.x, z: BRIDGE.z, yaw: BRIDGE.yaw, boat: root.clone() },
  ]
  let first = null
  for (const spot of spots) {
    const pivot = new THREE.Group()
    pivot.name = spot.name
    pivot.userData.placeable = true
    pivot.rotation.y = spot.yaw
    pivot.position.set(spot.x, HULL_Y, spot.z)
    pivot.add(spot.boat)
    scene.add(pivot)
    first ??= pivot
  }
  return first
}

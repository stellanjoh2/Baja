import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { markAfloat } from './seaLight.js'
import { mergeProp } from './mergeProp.js'
import { WATER_LEVEL } from './track.js'

// From scripts/cruise_ship_blender.py: ~1.6k tris, 200 m long, bow toward local +X, waterline at y = 0.
const MODEL_URL = '/models/cruise_ship.glb'

// A backdrop on the open west horizon, past the map edge and the plane's circle.
// Move it with the placer (M) and paste the copied line back here.
export const SPOT = { x: -470, y: WATER_LEVEL, z: 60, yaw: 1.35, scale: 1 }

export async function createCruiseShip(scene) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const ship = gltf.scene
  // Too far for the shadow map to reach, so it neither casts nor receives.
  ship.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = false
    o.receiveShadow = false
  })
  // Hull, deck and glass share one plain paint; the glowing lights stay apart: 4 draws down to 2.
  mergeProp(ship)
  markAfloat(ship)

  const pivot = new THREE.Group()
  pivot.name = 'CruiseShip'
  pivot.userData.placeable = true
  pivot.position.set(SPOT.x, SPOT.y, SPOT.z)
  pivot.rotation.y = SPOT.yaw
  pivot.scale.setScalar(SPOT.scale)
  pivot.add(ship)
  scene.add(pivot)
  return pivot
}

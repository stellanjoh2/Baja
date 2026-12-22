import * as THREE from 'three/webgpu'
import { attribute, materialColor, materialEmissive, uniform } from 'three/tsl'
import { GLTFLoader } from './loaders.js'
import { markAfloat } from './seaLight.js'
import { mergeProp } from './mergeProp.js'
import { WATER_LEVEL } from './track.js'

// From scripts/cruise_ship_blender.py: ~1.6k tris, 200 m long, bow toward local +X, waterline at y = 0.
const MODEL_URL = '/models/cruise_ship.glb'

// A backdrop on the open west horizon, past the map edge and the plane's circle.
// Move it with the placer (M) and paste the copied line back here.
export const SPOT = { x: -470, y: WATER_LEVEL, z: 60, yaw: 1.35, scale: 1 }

// Dev-menu brightness, over the paint and the glowing lights alike.
const GAIN = uniform(1)

export function setCruiseShipBrightness(brightness) {
  GAIN.value = brightness
}

// The merged paint is shared with other props, so the ship wears its own copy.
function dimmable(source) {
  const { side, color, roughness, metalness, emissive, emissiveIntensity } = source
  const mat = new THREE.MeshStandardNodeMaterial({ side, color, roughness, metalness, emissive, emissiveIntensity })
  mat.name = `CruiseShip${source.name}`
  if (source.name === 'PropPaint') {
    mat.colorNode = attribute('paint', 'vec3').mul(GAIN)
    mat.roughnessNode = source.roughnessNode
    mat.metalnessNode = source.metalnessNode
  } else {
    mat.colorNode = materialColor.mul(GAIN)
    mat.emissiveNode = materialEmissive.mul(GAIN)
  }
  return mat
}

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
  ship.traverse((o) => {
    if (o.isMesh) o.material = dimmable(o.material)
  })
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

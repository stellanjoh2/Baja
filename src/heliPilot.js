// The helicopter's pilot, from scripts/heli_pilot_blender.py: a body seated at the stick, and a head that follows the
// truck he is filming. Seen only through the windows, so he is a few hundred triangles with one small picture, two draws.
import * as THREE from 'three/webgpu'
import { createHead } from './gaze.js'
import { GLTFLoader } from './loaders.js'

const MODEL_URL = '/models/heli_pilot.glb'
// How far his head turns, in radians.
const MOST_YAW = 1.15
const MOST_PITCH = 0.3
// How much of his picture's brightness is left, or the low sun washes him out.
const TONE = 0.62

export async function createHeliPilot(seat) {
  const { scene } = await new GLTFLoader().loadAsync(MODEL_URL)
  const body = scene.getObjectByName('PilotBody')
  const face = scene.getObjectByName('PilotHead')
  const pilot = new THREE.Group()
  pilot.name = 'HelicopterPilot'
  // The ship's nose is -X, and he is modeled looking along +Z.
  pilot.rotation.y = -Math.PI / 2
  // gaze.js turns these two by name. Both are in the collar, where the head's own origin is.
  const neck = new THREE.Object3D()
  neck.name = 'Neck_05'
  neck.position.copy(face.position)
  const head = new THREE.Object3D()
  head.name = 'Head_06'
  face.position.set(0, 0, 0)
  head.add(face)
  neck.add(head)
  pilot.add(body, neck)
  for (const mesh of [body, face]) {
    // The cabin round him is closed, so nobody would see his shadow.
    mesh.castShadow = false
    mesh.receiveShadow = true
    mesh.material.roughness = 0.75
    mesh.material.metalness = 0
    mesh.material.color.setScalar(TONE)
  }
  seat.add(pilot)
  const gaze = createHead(pilot)
  return {
    root: pilot,
    update(dt, watch) {
      gaze.face(dt, watch, MOST_YAW, MOST_PITCH)
    },
  }
}

// A wave of nitro-blue light that runs over a truck from nose to tail when its tank is full, as TankU's tanks do when they
// pick something up. A glowing slice of the world passes through the truck: the shader only compares each pixel with
// that one plane, so it costs next to nothing, and nothing at all is added to the scene. The driver has other materials
// and stays out of it. The light it throws around is one of exhaustLights.js.
import * as THREE from 'three/webgpu'
import { materialEmissive, positionWorld, smoothstep, uniform, vec3 } from 'three/tsl'

// Seconds from nose to tail, and where the wave starts and ends (m ahead of the truck's middle), just clear of it.
const SWEEP = 1.05
const FROM = 3.3
const TO = -4.3
// How far the light reaches ahead of the brightest line and behind it (m), and how much the slice leans back.
const HEAD = 0.22
const TAIL = 0.95
const LEAN = 0.35
// Only the line itself reaches the bloom's threshold (look.js). Much more and the whole nose is one white glare. Next to
// no red, or the yellow paint turns it white.
const GLOW = vec3(0, 0.3, 0.95)
const LINE = vec3(0.04, 0.85, 1.5)

// The plane: its normal, and its distance. A truck without a wave is far behind it.
const NOWHERE = new THREE.Vector4(0, 0, 0, 1e4)

// For the emissive of a truck material. Trucks share materials, so each mesh brings its own truck's plane.
export function sweepGlow() {
  const plane = uniform(new THREE.Vector4().copy(NOWHERE)).onObjectUpdate(({ object }) => object.userData.sweep ?? NOWHERE)
  // Meters behind the line, toward the nose it came from.
  const past = positionWorld.dot(plane.xyz).add(plane.w).toVar()
  const head = smoothstep(-HEAD, 0, past)
  const tail = smoothstep(0, TAIL, past).oneMinus()
  return GLOW.mul(head.mul(tail.mul(tail))).add(LINE.mul(head.mul(smoothstep(0, HEAD, past).oneMinus())))
}

// Call it on a finished truck, before the driver gets in.
export function createSweep(model) {
  const plane = new THREE.Vector4().copy(NOWHERE)
  model.traverse((o) => {
    if (!o.isMesh || !o.layers.isEnabled(0)) return
    o.userData.sweep = plane
    for (const mat of [o.material].flat()) {
      if (mat.isMeshStandardMaterial && !mat.isNodeMaterial && !mat.emissiveNode) mat.emissiveNode = materialEmissive.add(sweepGlow())
    }
  })
  const forward = new THREE.Vector3()
  const up = new THREE.Vector3()
  const at = new THREE.Vector3()
  let time = -1
  const api = {
    // How strong its light on the surroundings is, 0 to 1, and where it is.
    level: 0,
    at,
    start() { time = 0 },
    stop() {
      time = -1
      api.level = 0
      plane.copy(NOWHERE)
    },
    update(dt) {
      if (time < 0) return
      time += dt
      const u = time / SWEEP
      if (u >= 1) return api.stop()
      const along = FROM + (TO - FROM) * (0.5 - Math.cos(u * Math.PI) / 2)
      const m = model.matrixWorld
      forward.setFromMatrixColumn(m, 2).normalize()
      up.setFromMatrixColumn(m, 1).normalize()
      at.setFromMatrixPosition(m).addScaledVector(forward, along).addScaledVector(up, 0.8)
      forward.addScaledVector(up, LEAN).normalize()
      plane.set(forward.x, forward.y, forward.z, -forward.dot(at))
      api.level = Math.sin(u * Math.PI)
    },
  }
  return api
}

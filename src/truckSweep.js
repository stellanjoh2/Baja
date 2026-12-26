// A wave of nitro-blue light that runs over a truck from nose to tail when its tank is full, as TankU's tanks do when they
// pick something up. A glowing slice of the world passes through the truck: the shader only compares each pixel with
// that one plane, so it costs next to nothing, and nothing at all is added to the scene. The driver has other materials
// and stays out of it. The light it throws around is one of exhaustLights.js.
// The very same line, speed and light run over a truck that earns nitro on the road (nitroWave.js).
// Also here: the whole truck blinks red when it takes damage, as an enemy in an old shooter does (truckLife.js).
import * as THREE from 'three/webgpu'
import { materialEmissive, positionWorld, smoothstep, uniform, vec3 } from 'three/tsl'

// Seconds from nose to tail, and where the wave starts and ends (m ahead of the truck's middle), just clear of it.
export const SWEEP = 1.05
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

// The blink of a hit: its color, and how long it comes in, holds and fades (s). It fades 50% slower than it comes in. Red
// only looks red this low, with the truck's own color hidden: over about 1.2 the tone mapping makes it orange, and at 6
// the bloom makes it a white glare.
const HIT = vec3(1.125, 0, 0)
const HIT_IN = 0.16
const HIT_HOLD = 0.04
const HIT_FADE = HIT_IN * 1.5
// At least this long (s) between two, so a string of knocks never flickers.
const HIT_REST = 0.5

// The plane: its normal, and its distance. A truck without a wave is far behind it.
const NOWHERE = new THREE.Vector4(0, 0, 0, 1e4)

// How far into its blink a mesh's truck is, 0 to 1.
const blinking = () => uniform(0).onObjectUpdate(({ object }) => object.userData.hitBlink?.blink ?? 0)

// What the blink leaves of a truck material's own color. Cubed, or sunlit paint is yellow again halfway through the fade.
export const underBlink = (color) => {
  const left = blinking().oneMinus()
  return color.mul(left.mul(left).mul(left))
}

// For the emissive of a truck material. Trucks share materials, so each mesh brings its own truck's plane.
export function sweepGlow() {
  const plane = uniform(new THREE.Vector4().copy(NOWHERE)).onObjectUpdate(({ object }) => object.userData.sweep ?? NOWHERE)
  // Meters behind the line, toward the nose it came from.
  const past = positionWorld.dot(plane.xyz).add(plane.w).toVar()
  const head = smoothstep(-HEAD, 0, past)
  const tail = smoothstep(0, TAIL, past).oneMinus()
  return GLOW.mul(head.mul(tail.mul(tail))).add(LINE.mul(head.mul(smoothstep(0, HEAD, past).oneMinus())))
    .add(HIT.mul(blinking()))
}

// Call it on a finished truck, before the driver gets in.
export function createSweep(model) {
  const plane = new THREE.Vector4().copy(NOWHERE)
  const edges = { blink: 0 }
  model.traverse((o) => {
    if (!o.isMesh || !o.layers.isEnabled(0)) return
    o.userData.sweep = plane
    o.userData.hitBlink = edges
    for (const mat of [o.material].flat()) {
      if (mat.isMeshStandardMaterial && !mat.isNodeMaterial && !mat.emissiveNode) mat.emissiveNode = materialEmissive.add(sweepGlow())
    }
  })
  const forward = new THREE.Vector3()
  const up = new THREE.Vector3()
  const at = new THREE.Vector3()
  let time = -1
  let sinceHit = Infinity
  const api = {
    // How strong its light on the surroundings is, 0 to 1, and where it is.
    level: 0,
    at,
    // Always the same wave: the user wants one look and speed for the pits and every reward.
    start() { time = 0 },
    // One red blink.
    blink() { if (sinceHit >= HIT_REST) sinceHit = 0 },
    stop() {
      time = -1
      api.level = 0
      edges.blink = 0
      sinceHit = Infinity
      plane.copy(NOWHERE)
    },
    // realDt: the blink is as quick in slow motion.
    update(dt, realDt = dt) {
      sinceHit += realDt
      // Quickest at the start, so the first frame after the hit already shows it.
      const toCome = Math.max(0, 1 - sinceHit / HIT_IN)
      const faded = THREE.MathUtils.smoothstep(sinceHit, HIT_IN + HIT_HOLD, HIT_IN + HIT_HOLD + HIT_FADE)
      edges.blink = (1 - toCome * toCome) * (1 - faded)
      if (time < 0) return
      time += dt
      const u = time / SWEEP
      if (u >= 1) {
        time = -1
        api.level = 0
        plane.copy(NOWHERE)
        return
      }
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

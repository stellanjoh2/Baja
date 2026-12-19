import * as THREE from 'three/webgpu'
import { cameraPosition, exp, hash, instancedBufferAttribute, instanceIndex, max, min, mix, smoothstep, uniform, vec3 } from 'three/tsl'
import { grassCover, terrainHeight, WATER_LEVEL } from './track.js'
import { aoOff } from './aoMarks.js'

// Gravel ripped up by the tires on boost: small solid squares, one draw for every truck.
// The CPU writes a piece once, when it leaves the tire. The vertex shader flies it from there
// (throw, one bounce, rest, shrink away), so pieces in the air cost no per-frame work or upload.
// Opaque: no blending, no sorting and no overdraw beyond the few pixels each one covers.
const POOL = 4096
// Seconds a piece lives. POOL has to hold RATE * LIFE for the trucks likely to boost at once.
const LIFE = 1.15
// Pieces per second from one tire at full boost. The rears do the digging.
const RATE_REAR = 420
const RATE_FRONT = 110
// Heavier than real so they snap back down instead of floating.
const GRAVITY = 17
const DRAG = 0.8
const BOUNCE = 0.34
const SIZE = [0.06, 0.17]
// Albedo of the darkest and the palest pieces, either side of the track's sand (about 0.34, 0.22, 0.13).
const BEIGE_DARK = [0.15, 0.095, 0.055]
const BEIGE_PALE = [0.36, 0.255, 0.155]

function rand(a, b) {
  return a + Math.random() * (b - a)
}

export function createGravelSpray(scene) {
  // Where and when it left the ground, then its velocity and the climb of the ground it flies over.
  const from = new THREE.InstancedBufferAttribute(new Float32Array(POOL * 4).fill(-999), 4)
  const toss = new THREE.InstancedBufferAttribute(new Float32Array(POOL * 4), 4)
  const clock = uniform(0)
  const light = uniform(new THREE.Vector3(1, 1, 1))

  // Not the dynamic kind: three uploads those whole every frame, changed or not.
  const a = instancedBufferAttribute(from)
  const b = instancedBufferAttribute(toss)
  const age = clock.sub(a.w)
  // First flight lasts until t1, the bounce until t2; after that it lies still.
  const t1 = b.y.mul(2 / GRAVITY)
  const t2 = t1.mul(1 + BOUNCE)
  const hop = max(age.sub(t1), 0)
  const fly = min(age, t1)
  const height = b.y.mul(fly).sub(fly.mul(fly).mul(GRAVITY / 2))
    .add(max(b.y.mul(BOUNCE).mul(hop).sub(hop.mul(hop).mul(GRAVITY / 2)), 0))
  // Distance flown per m/s of throw, with air drag.
  const reach = exp(min(age, t2).mul(-DRAG)).oneMinus().div(DRAG)
  const at = a.xyz.add(vec3(b.x.mul(reach), height.add(b.w.mul(reach)), b.z.mul(reach)))
  const size = mix(SIZE[0], SIZE[1], hash(instanceIndex).pow(2))
  const fade = smoothstep(LIFE * 0.72, LIFE, age).oneMinus()
  // Gone before it can fill the screen by hitting the lens.
  const clear = smoothstep(1.2, 3, at.distance(cameraPosition))

  const material = aoOff(new THREE.SpriteNodeMaterial())
  // Solid, but drawn with the see-through things so the tire dust can't bury it. Blending has to
  // be off: aoOff's alpha of 101 would blow the colour up to white.
  material.transparent = true
  material.blending = THREE.NoBlending
  material.positionNode = at
  material.scaleNode = size.mul(fade).mul(clear)
  material.colorNode = mix(vec3(...BEIGE_DARK), vec3(...BEIGE_PALE), hash(instanceIndex.add(POOL))).mul(light).toVarying()

  const mesh = new THREE.Sprite(material)
  mesh.name = 'GravelSpray'
  mesh.count = POOL
  mesh.frustumCulled = false
  mesh.renderOrder = 4 // after the dust (2) and the soot (3)
  // Visible until the first update, so its shader compiles behind the loading screen.
  scene.add(mesh)

  let cursor = 0
  let fresh = 0
  let restAt = 0

  function throwPiece(w, vel, hx, hz, climb, step, boost) {
    const p = cursor * 4
    cursor = (cursor + 1) % POOL
    fresh = Math.min(fresh + 1, POOL)
    // Spread over the frame's travel, or a fast truck leaves clumps.
    const late = Math.random() * step
    const side = rand(-0.17, 0.17)
    from.array[p] = w.x - vel.x * late - hx * 0.3 + hz * side
    from.array[p + 1] = w.y - vel.y * late + 0.04
    from.array[p + 2] = w.z - vel.z * late - hz * 0.3 - hx * side
    from.array[p + 3] = clock.value - late
    // Squared, so most stay low and a few go high.
    const r = Math.random()
    const back = rand(5, 15) * boost
    const fan = rand(-1, 1) * rand(0.6, 4)
    const carry = rand(0.4, 0.9)
    const vx = vel.x * carry - hx * back + hz * fan
    const vz = vel.z * carry - hz * back - hx * fan
    toss.array[p] = vx
    toss.array[p + 1] = (2.5 + r * r * 8.5) * (w.front ? 0.6 : 1)
    toss.array[p + 2] = vz
    toss.array[p + 3] = (vx * hx + vz * hz) * climb
  }

  return {
    // sample is what tireDust takes: wheels, velocity, heading, position. Call before update().
    spray(step, sample, boost, share = 1) {
      if (step <= 0 || !(boost > 0.15)) return
      const vel = sample.velocity
      const hx = sample.heading.x
      const hz = sample.heading.z
      // Slope of the ground behind the truck, where the pieces come down.
      const { x, z } = sample.position
      const climb = (terrainHeight(x, z) - terrainHeight(x - hx * 6, z - hz * 6)) / 6
      for (const w of sample.wheels) {
        if (!w.grounded || w.paved || w.y < WATER_LEVEL) continue
        const n = Math.floor((w.front ? RATE_FRONT : RATE_REAR) * boost * share * step + Math.random())
        if (n === 0 || grassCover(w.x, w.z) > 0.4) continue
        for (let k = 0; k < n; k++) throwPiece(w, vel, hx, hz, climb, step, boost)
      }
    },
    update(step) {
      if (fresh > 0) {
        const start = (cursor - fresh + POOL) % POOL
        const head = Math.min(fresh, POOL - start)
        for (const attribute of [from, toss]) {
          attribute.addUpdateRange(start * 4, head * 4)
          if (fresh > head) attribute.addUpdateRange(0, (fresh - head) * 4)
          attribute.needsUpdate = true
        }
        restAt = clock.value + LIFE
        fresh = 0
      }
      clock.value += step
      mesh.visible = clock.value < restAt
    },
    setLight(rgb) {
      light.value.fromArray(rgb)
    },
  }
}

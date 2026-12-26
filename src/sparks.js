import * as THREE from 'three/webgpu'
import { cameraPosition, cross, exp, hash, instancedBufferAttribute, instanceIndex, max, mix, normalize, positionGeometry, smoothstep, uniform, vec3 } from 'three/tsl'
import { aoVeil } from './aoMarks.js'

// Sparks off a truck that scrapes along a barrier: thin hot streaks, one draw for every truck.
// As in gravelSpray.js, the CPU writes a spark once and the vertex shader flies it, so sparks in the
// air cost no per-frame work, and with none in the air nothing is drawn at all.
const POOL = 1024
const LIFE = 0.8
const GRAVITY = 14
const DRAG = 1.6
// Sparks per second: a light touch only ticks, a hard grind showers.
const RATE_LIGHT = 70
const RATE_HARD = 750
const BURST = 60
// Speed alone decides whether anything but wood (splinters.js) sparks: none below SLOW (25 km/h),
// all of it from FAST (90 km/h). How hard the truck presses decides how much.
const SLOW = 7
const FAST = 25
// Half width in metres, and how much of its flight (s) a streak covers.
const WIDTH = 0.02
const STREAK = 0.035
// Above 1.28 the bloom picks it up (look.js). White hot, cooling to orange.
const HOT = [6, 3, 0.95]
const COOL = [2.8, 0.55, 0.07]

function rand(a, b) {
  return a + Math.random() * (b - a)
}

export function createSparks(scene) {
  const from = new THREE.InstancedBufferAttribute(new Float32Array(POOL * 4).fill(-999), 4)
  const toss = new THREE.InstancedBufferAttribute(new Float32Array(POOL * 4), 4)
  const clock = uniform(0)

  const a = instancedBufferAttribute(from)
  const b = instancedBufferAttribute(toss)
  const age = clock.sub(a.w)
  const life = b.w
  const left = smoothstep(life.mul(0.45), life, age).oneMinus()
  const reach = exp(max(age, 0).mul(-DRAG)).oneMinus().div(DRAG)
  const fall = age.mul(age).mul(GRAVITY / 2)
  const at = a.xyz.add(b.xyz.mul(reach)).sub(vec3(0, fall, 0))
  const speed = b.xyz.mul(exp(age.mul(-DRAG))).sub(vec3(0, age.mul(GRAVITY), 0))
  const toEye = cameraPosition.sub(at)
  const far = toEye.length()
  const across = normalize(cross(speed, toEye).add(vec3(0, 1e-4, 0)))
  // Never thinner than about a pixel, or distant sparks flicker.
  const width = max(far.mul(0.0014), WIDTH).mul(left)
  // Gone before one can cross the lens.
  const clear = smoothstep(0.8, 2, far)

  const material = aoVeil(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide }))
  material.positionNode = at
    .add(speed.mul(positionGeometry.y.mul(STREAK).mul(left)))
    .add(across.mul(positionGeometry.x.mul(width).mul(clear)))
  const heat = age.div(life).add(hash(instanceIndex).mul(0.25)).clamp(0, 1)
  material.colorNode = mix(vec3(...HOT), vec3(...COOL), heat).toVarying()
  material.opacityNode = left.mul(clear).toVarying()

  // x is -1 to 1 across, y runs from the tail (-1) to the head (0).
  const geometry = new THREE.PlaneGeometry(2, 1).translate(0, -0.5, 0)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'Sparks'
  mesh.count = POOL
  mesh.frustumCulled = false
  mesh.renderOrder = 5 // over the dust, the soot and the gravel
  // Visible until the first update, so its shader compiles behind the loading screen.
  scene.add(mesh)

  let cursor = 0
  let fresh = 0
  let restAt = 0

  function throwSpark(touch, step, strength) {
    const p = cursor * 4
    cursor = (cursor + 1) % POOL
    fresh = Math.min(fresh + 1, POOL)
    // Spread over the step's travel, or a fast truck leaves clumps, and back along the truck's side.
    const late = Math.random() * step
    const back = late + rand(0, 2.5) / Math.max(Math.hypot(touch.vx, touch.vz), 5)
    // Split the travel into along the wall and straight at it. Only the first trails back: on a square hit
    // that would be through the cab, so those keep up with the nose and fan out to the sides.
    const at = touch.vx * touch.nx + touch.vz * touch.nz
    const alongX = touch.vx - at * touch.nx
    const alongZ = touch.vz - at * touch.nz
    const square = Math.min(1, Math.max(-at, touch.into) / Math.max(Math.hypot(touch.vx, touch.vz), touch.into, 1))
    const wide = rand(-0.9, 0.9) * square
    from.array[p] = touch.x + touch.nx * 0.12 - alongX * back - touch.nz * wide
    from.array[p + 1] = touch.y + rand(0, 0.35)
    from.array[p + 2] = touch.z + touch.nz * 0.12 - alongZ * back + touch.nx * wide
    from.array[p + 3] = clock.value - late
    // They leave from the top of the blocks, or the truck hides them, and drop back along it. Most go over
    // the wall, the rest back over the road.
    const carry = rand(0.55, 1) - (touch.slower ?? 0)
    const off = rand(-2.5, 1 + 2 * strength)
    const spread = rand(-1.5, 1.5) * (1 + 3 * square)
    const push = Math.min(at, 0) * rand(1, 1.35)
    toss.array[p] = alongX * carry + touch.nx * (push + off * (1 - square)) - touch.nz * spread
    toss.array[p + 1] = rand(1.5, 4 + 3 * strength)
    toss.array[p + 2] = alongZ * carry + touch.nz * (push + off * (1 - square)) + touch.nx * spread
    toss.array[p + 3] = LIFE * rand(0.45, 0.75 + 0.25 * strength)
  }

  return {
    // One physics step of one truck against something; touch comes from barrierGlide.js or bumpSparks.js.
    // slower: only from the test buttons (vfxPanel.js), how far the truck is short of the speed in touch, 0 to 1.
    scrape(step, touch) {
      // A square hit stops the truck, so the speed it came in with counts too.
      const speed = Math.max(touch.rub ?? Math.hypot(touch.vx, touch.vz), touch.into)
      const pace = Math.min(1, (speed - SLOW) / (FAST - SLOW))
      if (pace <= 0) return
      const strength = touch.grind * touch.grind * pace
      let n = (RATE_LIGHT + (RATE_HARD - RATE_LIGHT) * strength) * pace * step
      if (touch.first) n += BURST * strength
      n = Math.floor(n + Math.random())
      for (let k = 0; k < n; k++) throwSpark(touch, step, strength)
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
  }
}

import * as THREE from 'three/webgpu'
import { cameraPosition, cos, cross, exp, hash, instancedBufferAttribute, instanceIndex, max, mix, normalize, positionGeometry, sin, smoothstep, uniform, vec3 } from 'three/tsl'
import { aoOff } from './aoMarks.js'

// A truck on something wooden (markWood in softProps.js): a little brown dust and a few splinters,
// where anything harder gives sparks. One draw for every truck. As in sparks.js, the CPU writes a
// splinter once and the vertex shader flies it, and with none in the air nothing is drawn.
// The dust goes into the shared puffs of juice.js.
const POOL = 256
const LIFE = 0.95
const GRAVITY = 13
const DRAG = 1.3
// Splinters and puffs from a full-speed crash, and per second while rubbing along at full speed.
const CRASH_CHIPS = 24
const CRASH_PUFFS = 10
const RUB_CHIPS = 32
const RUB_PUFFS = 18
// m/s: nothing below the first, all of it from the second. Wood gives way sooner than metal sparks.
const SLOW = 4
const FAST = 20
// Metres.
const LENGTH = [0.15, 0.45]
const HALF_WIDTH = [0.016, 0.04]
// Albedo, either side of the game's wood (WOOD_FLAT in wood.js): weathered face to fresh split.
const DARK = [0.17, 0.08, 0.035]
const PALE = [0.5, 0.29, 0.14]
const DUST = [0.2, 0.105, 0.05]

function rand(a, b) {
  return a + Math.random() * (b - a)
}

// puff is spawn() in juice.js.
export function createSplinters(scene, puff) {
  const from = new THREE.InstancedBufferAttribute(new Float32Array(POOL * 4).fill(-999), 4)
  const toss = new THREE.InstancedBufferAttribute(new Float32Array(POOL * 4), 4)
  const clock = uniform(0)
  const light = uniform(new THREE.Vector3(1, 1, 1))

  const a = instancedBufferAttribute(from)
  const b = instancedBufferAttribute(toss)
  const age = clock.sub(a.w)
  const life = b.w
  const left = smoothstep(life.mul(0.75), life, age).oneMinus()
  const reach = exp(max(age, 0).mul(-DRAG)).oneMinus().div(DRAG)
  const at = a.xyz.add(b.xyz.mul(reach)).sub(vec3(0, age.mul(age).mul(GRAVITY / 2), 0))
  const pick = (k) => hash(instanceIndex.add(POOL * k))
  // End over end, each at its own rate and about its own upright plane.
  const turn = age.mul(mix(9, 24, pick(1))).add(pick(2).mul(Math.PI * 2))
  const plane = pick(3).mul(Math.PI * 2)
  const along = vec3(cos(turn).mul(cos(plane)), sin(turn), cos(turn).mul(sin(plane)))
  const toEye = cameraPosition.sub(at)
  const far = toEye.length()
  const across = normalize(cross(along, toEye).add(vec3(0, 1e-4, 0)))
  // Never thinner than about a pixel, or distant ones flicker.
  const width = max(far.mul(0.0008), mix(HALF_WIDTH[0], HALF_WIDTH[1], pick(4)))
  // Gone before one can cross the lens.
  const size = left.mul(smoothstep(0.8, 2, far))

  const material = aoOff(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }))
  // Solid, but drawn after the dust so the dust can't bury it. No blending: see gravelSpray.js.
  material.transparent = true
  material.blending = THREE.NoBlending
  material.positionNode = at
    .add(along.mul(positionGeometry.y.mul(mix(LENGTH[0], LENGTH[1], pick(5).pow(2))).mul(size)))
    .add(across.mul(positionGeometry.x.mul(width).mul(size)))
  material.colorNode = mix(vec3(...DARK), vec3(...PALE), pick(6)).mul(light).toVarying()

  // x is -1 to 1 across, y -0.5 to 0.5 along; one end is drawn in to a point.
  const geometry = new THREE.PlaneGeometry(2, 1)
  const corners = geometry.attributes.position
  for (let i = 0; i < corners.count; i++) if (corners.getY(i) > 0) corners.setX(i, corners.getX(i) * 0.25)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'Splinters'
  mesh.count = POOL
  mesh.frustumCulled = false
  mesh.renderOrder = 4 // with the gravel, over the dust (2) and the soot (3)
  // Visible until the first update, so its shader compiles behind the loading screen.
  scene.add(mesh)

  let cursor = 0
  let fresh = 0
  let restAt = 0

  // Where on the wood something comes off, and the truck's speed split into along it and straight at it.
  function place(touch, step) {
    const at = touch.vx * touch.nx + touch.vz * touch.nz
    const alongX = touch.vx - at * touch.nx
    const alongZ = touch.vz - at * touch.nz
    const square = Math.min(1, Math.max(-at, touch.into) / Math.max(Math.hypot(touch.vx, touch.vz), touch.into, 1))
    const back = Math.random() * step
    // A square hit is as wide as the truck, or the cab hides it all.
    const wide = rand(-1.7, 1.7) * square
    return {
      x: touch.x + touch.nx * 0.1 - alongX * back - touch.nz * wide,
      y: touch.y + rand(-0.25, 0.3),
      z: touch.z + touch.nz * 0.1 - alongZ * back + touch.nx * wide,
      push: Math.min(at, 0),
      alongX,
      alongZ,
      square,
      wide,
    }
  }

  function chip(touch, step) {
    const s = place(touch, step)
    const p = cursor * 4
    cursor = (cursor + 1) % POOL
    fresh = Math.min(fresh + 1, POOL)
    const carry = rand(0.35, 0.85) - (touch.slower ?? 0)
    // On through with the truck on a square hit; off to either side when rubbing along.
    const out = s.push * rand(0.6, 1.15) + rand(-1.5, 2.5) * (1 - s.square)
    const fan = s.wide * rand(0.5, 2) + rand(-1.2, 1.2)
    from.array[p] = s.x
    from.array[p + 1] = s.y
    from.array[p + 2] = s.z
    from.array[p + 3] = clock.value
    toss.array[p] = s.alongX * carry + touch.nx * out - touch.nz * fan
    toss.array[p + 1] = rand(2.2, 6.2)
    toss.array[p + 2] = s.alongZ * carry + touch.nz * out + touch.nx * fan
    toss.array[p + 3] = LIFE * rand(0.65, 1)
  }

  function dust(touch, step, strength) {
    const s = place(touch, step)
    const carry = rand(0.1, 0.35) - (touch.slower ?? 0)
    const out = s.push * rand(0.1, 0.4) + rand(0, 0.8) * (1 - s.square)
    puff(
      DUST,
      s.x, s.y, s.z,
      s.alongX * carry + touch.nx * out, rand(0.6, 1.8), s.alongZ * carry + touch.nz * out,
      rand(0.7, 1.3), rand(0.3, 0.6), rand(1.2, 2.1), rand(0.4, 0.6) * (0.5 + 0.5 * strength),
    )
  }

  const some = (n) => Math.floor(n + Math.random())

  return {
    // One physics step of one truck against wood; the same touch sparks.js takes.
    scrape(step, touch) {
      // A square hit stops the truck, so the speed it came in with counts too.
      const speed = Math.max(Math.hypot(touch.vx, touch.vz), touch.into)
      const pace = Math.min(1, (speed - SLOW) / (FAST - SLOW))
      if (pace <= 0) return
      const strength = pace * (0.3 + 0.7 * touch.grind)
      const crash = touch.first ? strength : 0
      for (let k = some(RUB_CHIPS * strength * step + CRASH_CHIPS * crash); k > 0; k--) chip(touch, step)
      for (let k = some(RUB_PUFFS * strength * step + CRASH_PUFFS * crash); k > 0; k--) dust(touch, step, strength)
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

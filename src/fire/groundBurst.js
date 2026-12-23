// What an explosion leaves on and over the ground: a spiky star that burns out into a scorch mark, a shock wave
// running out over the sand, a ring of fire swirling round the ball, and the light it throws on the ground.
import * as THREE from 'three/webgpu'
import { atan, float, floor, fract, hash, mix, mx_noise_float, positionGeometry, sin, smoothstep, userData, uv, vec2, vec3 } from 'three/tsl'
import { aoVeil } from '../aoMarks.js'
import { terrainHeight } from '../track.js'

// At once: more than two trucks going up in the same few seconds reuse the oldest.
const SLOTS = 3
const HALF = 9
const CELLS = 26
const STAR_LIFE = 14
const RING_LIFE = 0.75
const SPIKES = 13
// The light: how far it reaches (m), how long it lasts (s), and its height over the ground, which it only follows roughly.
const LIGHT_HALF = 24
const LIGHT_CELLS = 18
const LIGHT_LIFE = 2.2
const LIGHT_UP = 0.3

function starMaterial() {
  const material = aoVeil(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: true, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }))
  const age = userData('age', 'float')
  const seed = userData('seed', 'float')
  const p = uv().sub(0.5).mul(2)
  const r = p.length()
  const turn = atan(p.y, p.x).div(Math.PI * 2).add(0.5)
  // Long and short rays, each with its own length, curved a little as if flung out while turning.
  const rays = (count, salt, short, long) => {
    const u = fract(turn.add(r.mul(0.035))).mul(count)
    const id = floor(u)
    const length = mix(float(short), float(long), hash(id.add(seed.mul(91)).add(salt)))
    const point = fract(u).sub(0.5).abs().mul(2).oneMinus()
    return length.mul(point.pow(1.15).mul(0.6).add(0.4))
  }
  const open = smoothstep(0, 0.16, age).oneMinus().pow(3).oneMinus()
  const edge = rays(SPIKES, 0, 0.34, 0.86).max(rays(SPIKES * 2, 40, 0.2, 0.5)).mul(open)
  const inside = r.div(edge.max(0.001))
  const body = smoothstep(1, 0.94, inside)
  const grain = mx_noise_float(vec3(p.mul(7), seed.mul(13)))
  // Burns from the middle out: the bright rim lasts longest.
  const cooling = smoothstep(0.35, 3.2, age)
  // A drawn outline: a bright line along the edge, orange inside it, darker toward the middle.
  const rim = smoothstep(0.4, 0.8, inside)
  const line = smoothstep(0.78, 0.86, inside)
  const heat = mix(float(0.42), float(0.72), rim).add(line.mul(0.38)).sub(cooling.mul(mix(float(1), float(0.8), rim))).add(grain.mul(0.2))
  let color = mix(vec3(0.022, 0.017, 0.014), vec3(0.5, 0.055, 0.01), smoothstep(0.12, 0.3, heat))
  color = mix(color, vec3(2.3, 0.3, 0.01), smoothstep(0.4, 0.55, heat))
  color = mix(color, vec3(3, 1.05, 0.06), smoothstep(0.85, 0.98, heat))
  material.colorNode = color
  const gone = smoothstep(STAR_LIFE * 0.55, STAR_LIFE, age).oneMinus()
  material.opacityNode = body.mul(mix(float(0.72), float(1), smoothstep(0.1, 0.4, heat))).mul(gone)
  return material
}

function shockMaterial() {
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6 })
  const share = userData('age', 'float').div(RING_LIFE).clamp(0, 1)
  const r = uv().sub(0.5).length().mul(2)
  const front = share.oneMinus().pow(2.6).oneMinus()
  const behind = front.sub(r)
  const band = smoothstep(0, 0.03, behind).mul(smoothstep(0.16, 0.02, behind))
  material.colorNode = vec3(1.6, 0.5, 0.07).mul(band).mul(share.oneMinus().pow(1.4))
  return material
}

// A band standing round the ball. uv.x runs round it.
function swirlMaterial() {
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, blending: THREE.AdditiveBlending })
  const share = userData('age', 'float').div(RING_LIFE * 1.25).clamp(0, 1)
  const seed = userData('seed', 'float')
  const size = mix(float(1.4), float(7.6), share.oneMinus().pow(3).oneMinus())
  const thick = share.oneMinus().mul(0.4).add(0.05)
  material.positionNode = vec3(positionGeometry.x.mul(size), positionGeometry.y.mul(thick).add(sin(uv().x.mul(Math.PI * 4).add(seed.mul(6))).mul(0.35)), positionGeometry.z.mul(size))
  // Two comets chasing each other round, each with a tail.
  const run = fract(uv().x.mul(2).sub(share.mul(1.7)).add(seed))
  const tail = run.pow(1.8).mul(smoothstep(1, 0.96, run))
  const across = uv().y.sub(0.5).abs().mul(2).oneMinus()
  material.colorNode = mix(vec3(2, 0.42, 0.04), vec3(3.4, 1.2, 0.12), tail).mul(tail.mul(across.pow(0.7))).mul(share.oneMinus().pow(0.7))
  return material
}

// Firelight on whatever is drawn already: it adds that color again, so sand lights up as sand and shade stays shade.
function lightMaterial() {
  const material = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, fog: false, blending: THREE.CustomBlending,
    blendSrc: THREE.DstColorFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    polygonOffset: true, polygonOffsetFactor: -8, polygonOffsetUnits: -8,
  })
  const age = userData('age', 'float')
  const share = age.div(LIGHT_LIFE).clamp(0, 1)
  const near = uv().sub(0.5).length().mul(2).oneMinus().max(0)
  const flicker = sin(age.mul(31)).mul(0.07).add(sin(age.mul(53)).mul(0.05)).add(1)
  const power = smoothstep(0, 0.05, age).mul(share.oneMinus().pow(1.6)).mul(flicker)
  material.colorNode = vec3(2.6, 0.3, 0).mul(near.pow(1.7)).mul(power)
  return material
}

export function createGroundBurst(scene) {
  const plane = (half, cells) => new THREE.PlaneGeometry(half * 2, half * 2, cells, cells).rotateX(-Math.PI / 2)
  const drape = ({ attributes: { position } }, x, z, up) => {
    for (let i = 0; i < position.count; i++) position.setY(i, terrainHeight(x + position.getX(i), z + position.getZ(i)) + up)
    position.needsUpdate = true
  }
  const star = starMaterial()
  const shock = shockMaterial()
  const swirl = swirlMaterial()
  const light = lightMaterial()
  const band = new THREE.CylinderGeometry(1, 1, 1, 72, 1, true)
  const slots = Array.from({ length: SLOTS }, () => {
    const ground = plane(HALF, CELLS)
    const wide = plane(LIGHT_HALF, LIGHT_CELLS)
    const make = (geometry, material, order) => {
      const mesh = new THREE.Mesh(geometry, material)
      mesh.userData.age = 999
      mesh.userData.seed = 0
      mesh.frustumCulled = false
      mesh.renderOrder = order
      scene.add(mesh)
      return mesh
    }
    const slot = { ground, wide, age: 999, light: make(wide, light, 0), star: make(ground, star, 1), shock: make(ground, shock, 2), swirl: make(band, swirl, 5) }
    slot.meshes = [slot.light, slot.star, slot.shock, slot.swirl]
    return slot
  })
  let next = 0

  return {
    fire(x, y, z) {
      const slot = slots[next]
      next = (next + 1) % SLOTS
      drape(slot.ground, x, z, 0.05)
      drape(slot.wide, x, z, LIGHT_UP)
      slot.age = 0
      const seed = Math.random()
      for (const mesh of slot.meshes) {
        mesh.position.set(x, 0, z)
        mesh.userData.seed = seed
        mesh.userData.age = 0
        mesh.visible = true
      }
      slot.swirl.position.y = y
      slot.swirl.rotation.set((Math.random() - 0.5) * 0.5, 0, (Math.random() - 0.5) * 0.5)
    },
    update(dt) {
      for (const slot of slots) {
        slot.age += dt
        slot.light.visible = slot.age < LIGHT_LIFE
        slot.star.visible = slot.age < STAR_LIFE
        slot.shock.visible = slot.age < RING_LIFE
        slot.swirl.visible = slot.age < RING_LIFE * 1.25
        for (const mesh of slot.meshes) mesh.userData.age = slot.age
      }
    },
    clear() { for (const slot of slots) slot.age = 999 },
  }
}

// A truck hitting water: a crown of water thrown up round it, and drops. The surface itself gives way
// in waterImpact.js.
// The crown is two flared tubes with a torn, streaky wall, so the truck shows through. Hidden when it is over.
import * as THREE from 'three/webgpu'
import { float, mix, sin, smoothstep, uniform, uv, vec3 } from 'three/tsl'
import { aoVeil } from './aoMarks.js'
import { createSplash } from './splash.js'

// Seconds of world time the crown stands, and to its full height.
const LIFE = 1.25
const RISE = 0.24
// Each tube: height (m), radius at first and at last, and how strong it is.
const CROWNS = [
  { height: 4.4, from: 1.5, to: 3.6, peak: 0.85 },
  { height: 2.5, from: 2, to: 5.6, peak: 0.7 },
]

// drops: how many it may throw.
export function createTruckSplash(scene, seaAt, DROPS = 420) {
  const splash = createSplash(scene, { rings: 0, columns: 1, drops: DROPS })
  // Open tube, one meter tall from y = 0, wider at the top.
  const geometry = new THREE.CylinderGeometry(1.25, 0.8, 1, 64, 6, true).translate(0, 0.5, 0)
  const seed = uniform(0)
  const age = uniform(0)

  const crowns = CROWNS.map((spec, i) => {
    const alpha = uniform(0)
    const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide })
    // Whole turns only, so the seam doesn't show.
    const a = uv().x.mul(Math.PI * 2)
    const h = uv().y
    const s = seed.add(i * 2.1)
    const top = sin(a.mul(5).add(s)).mul(0.13)
      .add(sin(a.mul(11).sub(s.mul(2))).mul(0.11))
      .add(sin(a.mul(23).add(s.mul(3))).mul(0.09)).add(0.62)
    const wall = smoothstep(top, top.sub(0.5), h)
    // The foot dissolves into the foam too, at a different height all the way round.
    const foot = smoothstep(float(0), sin(a.mul(9).add(s.mul(2))).mul(0.07).add(sin(a.mul(19).sub(s)).mul(0.05)).add(0.2), h)
    // Thin strands that lean and part, with gaps running up through them.
    const lean = a.add(sin(h.mul(4).add(s).add(a.mul(3))).mul(0.05))
    const strands = sin(lean.mul(53)).mul(0.5).add(0.5).mul(sin(lean.mul(29).add(s)).mul(0.35).add(0.65))
    const holes = sin(h.mul(13).sub(age.mul(18)).add(a.mul(9)).add(sin(a.mul(17)).mul(1.8))).mul(0.5).add(0.5)
    const torn = strands.mul(0.75).add(0.12).mul(holes.mul(0.7).add(0.4)).clamp(0, 1)
    material.colorNode = mix(vec3(0.42, 0.78, 0.8), vec3(0.84, 0.94, 0.95), torn)
    material.opacityNode = wall.mul(foot).mul(torn).mul(alpha).clamp(0, 1)
    const mesh = new THREE.Mesh(geometry, aoVeil(material))
    mesh.position.y = -999 // visible until the first update, so the loading screen builds its shader
    mesh.frustumCulled = false
    mesh.renderOrder = 3
    scene.add(mesh)
    return { ...spec, mesh, alpha }
  })
  let left = 1e-6
  let size = 1
  let vx = 0
  let vz = 0

  // at: the truck. v: its velocity as it hits.
  function hit(at, v) {
    const flat = Math.hypot(v.x, v.z)
    size = Math.min(1.35, Math.max(0.55, Math.hypot(v.x, v.y, v.z) / 20))
    const fx = flat > 1 ? v.x / flat : 0
    const fz = flat > 1 ? v.z / flat : 1
    left = LIFE
    seed.value = Math.random() * 6
    vx = v.x * 0.3
    vz = v.z * 0.3
    for (const { mesh } of crowns) {
      mesh.position.set(at.x + fx * 0.8, seaAt(at.x, at.z) - 0.15, at.z + fz * 0.8)
      mesh.rotation.y = Math.random() * 6
    }
    for (const ahead of [2, 0, -2]) {
      const x = at.x + fx * ahead
      const z = at.z + fz * ahead
      splash.burst(x, z, 13 * size, seaAt(x, z), { x: vx, z: vz, tall: size, sheet: false })
    }
    for (let i = 0; i < DROPS - 20; i++) {
      const a = Math.random() * Math.PI * 2
      const c = Math.cos(a)
      const s = Math.sin(a)
      const out = 2 + Math.random() * 6.5 * size
      const x = at.x + c * 1.5 + fx
      const z = at.z + s * 1.5 + fz
      const sea = seaAt(x, z)
      // Mostly fine spray, a few big lumps.
      splash.drop(x, sea + 0.2, z, c * out + vx, (3.5 + Math.random() * 10.5) * size, s * out + vz,
        0.9 + Math.random() * 0.9, 0.08 + Math.random() ** 3 * 0.42, sea - 0.1)
    }
  }

  // dt: world time, so it hangs in slow motion.
  function update(dt) {
    splash.update(dt)
    if (left <= 0) return
    left -= dt
    const t = LIFE - left
    age.value = t
    for (const { mesh, alpha, height, from, to, peak } of crowns) {
      mesh.visible = left > 0
      const up = t < RISE ? Math.sin((t / RISE) * Math.PI / 2) : 1 - ((t - RISE) / (LIFE - RISE)) ** 2 * 0.8
      const wide = from + (to - from) * (1 - Math.exp(-2.6 * t))
      mesh.scale.set(wide, Math.max(0.05, height * size * up), wide)
      mesh.position.x += vx * dt
      mesh.position.z += vz * dt
      const fade = Math.max(0, left / LIFE)
      alpha.value = peak * Math.min(1, t / 0.05) * Math.min(1, fade * 1.7)
    }
  }

  return { hit, update }
}

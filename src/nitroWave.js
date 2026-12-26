// What a truck that has just earned nitro on the road looks like: a clean landing, a power drift, a pass. The pits' line of
// light (truckSweep.js) runs over its body from nose to tail, and slips off the back as ribbons of light and glitter.
// It is on every truck, so it shows who got something, in replays too. No shell round the truck: the user found it too much.
// The burst on the player's own screen is nitroPortal.js.
// Two draws for all trucks together, and none while nobody has earned anything.
import * as THREE from 'three/webgpu'
import {
  attribute, cameraPosition, cameraViewMatrix, cross, exp, float, length, max, mix, normalize, positionGeometry, sin, smoothstep,
  step, uniform, varying, vec3,
} from 'three/tsl'
import { SWEEP } from './truckSweep.js'

// Seconds: the line runs over the body until SWEEP, and the ribbons are let out behind it, from FROM, as it gets to the
// tail, until OUT.
const FROM = SWEEP * 0.5
const OUT = SWEEP + 0.58
// Half the truck (m), which the glitter comes off, and the middle of it.
const BODY = new THREE.Vector3(1.15, 0.95, 2.2)
const MIDDLE = new THREE.Vector3(0, 0.95, -0.1)
// How much of the wave a reward sets off, from the smallest to a full tank.
const strengthOf = (amount) => Math.min(1, 0.5 + 0.62 * amount)

// Linear light. Next to no red, or it turns the sand and the yellow paint white. Only the lines reach the bloom (look.js).
const CYAN = vec3(0, 0.95, 1.02)
const HOT = vec3(0.1, 1.6, 1.62)

// How far back in time a ribbon reaches (s), and its steps. Each: side, height, how far it swings, where in its swing it starts.
const TRAIL = 0.52
const STEPS = 26
const RIBBONS = [
  { side: -1.1, up: 1.35, swing: 0.34, phase: 0 },
  { side: 1.1, up: 1.35, swing: 0.34, phase: 2.6 },
  { side: -1.2, up: 0.45, swing: 0.22, phase: 4.1 },
  { side: 1.2, up: 0.45, swing: 0.22, phase: 1.2 },
]
const REAR = -1.5
const MOTES = 760
const MOTE_RATE = 260 // a second, at full strength
// Further than this in one frame (m) and the truck was put somewhere else.
const JUMP = 8

const clamp01 = (x) => Math.min(1, Math.max(0, x))
const smooth = (x) => { const t = clamp01(x); return t * t * (3 - 2 * t) }
const rand = (a, b) => a + Math.random() * (b - a)

// Light over a picture it dims a little first: cyan alone turns our orange sand pink. Opacity is how much is dimmed.
// Leaves the frame's alpha alone, which carries the ambient occlusion marks (aoMarks.js).
function glowing(material) {
  Object.assign(material, {
    transparent: true, depthWrite: false, fog: false, lights: false,
    blending: THREE.CustomBlending,
    blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
  })
  return material
}

// rigs: from rigTruck in truck.js, one per truck.
export function createNitroWave(scene, rigs) {
  const time = uniform(0)
  const slots = rigs.map((rig, i) => ({ rig, i, age: Infinity, strength: 0, seed: i * 1.7, past: [], debt: 0, at: new THREE.Vector3() }))

  // ---------- The ribbons ----------
  const rows = rigs.length * RIBBONS.length * STEPS
  const strips = new THREE.BufferGeometry()
  const attr = (name, size) => {
    const a = new THREE.BufferAttribute(new Float32Array(rows * 2 * size), size).setUsage(THREE.DynamicDrawUsage)
    strips.setAttribute(name, a)
    return a
  }
  const middles = attr('position', 3)
  const ways = attr('ribbonWay', 3)
  const looks = attr('ribbonLook', 4) // side, how far back (0 to 1), strength, seed
  const index = []
  for (let row = 0; row < rows; row++) {
    if (row % STEPS === STEPS - 1) continue
    const v = row * 2
    index.push(v, v + 1, v + 2, v + 2, v + 1, v + 3)
  }
  strips.setIndex(index)
  const ribbonMaterial = glowing(new THREE.MeshBasicNodeMaterial({ side: THREE.DoubleSide }))
  {
    const look = attribute('ribbonLook', 'vec4')
    const to = cameraPosition.sub(positionGeometry)
    const across = normalize(cross(attribute('ribbonWay', 'vec3'), to).add(vec3(0, 0.0001, 0)))
    ribbonMaterial.positionNode = positionGeometry.add(across.mul(look.x).mul(mix(float(0.24), float(0.8), look.y)))
    const l = varying(look)
    const clear = varying(smoothstep(1.5, 4.5, length(to)))
    const strand = (at, thin) => { const d = l.x.sub(at); return exp(d.mul(d).mul(-thin)) }
    // Two strands that wind round each other in a thin veil.
    const wind = sin(l.y.mul(9).add(l.w)).mul(l.y).mul(0.55)
    const core = strand(wind, 130).add(strand(wind.mul(-0.8), 200).mul(0.6))
    const veil = l.x.abs().oneMinus().max(0).pow(2)
    const shown = l.z.mul(clear)
    ribbonMaterial.colorNode = HOT.mul(core).add(CYAN.mul(veil).mul(0.3)).mul(shown)
    ribbonMaterial.opacityNode = core.mul(0.95).add(veil.mul(0.32)).mul(shown).clamp(0, 0.93)
  }
  const ribbons = new THREE.Mesh(strips, ribbonMaterial)
  ribbons.renderOrder = 5

  // ---------- The glitter ----------
  const quad = new THREE.PlaneGeometry(2, 2)
  const dust = new THREE.InstancedBufferGeometry()
  dust.index = quad.index
  dust.setAttribute('position', quad.attributes.position)
  dust.instanceCount = MOTES
  const each = (name) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(MOTES * 4), 4).setUsage(THREE.DynamicDrawUsage)
    dust.setAttribute(name, a)
    return a
  }
  const from = each('moteFrom') // where, and when
  const flight = each('moteFlight') // m/s, and seconds to live
  from.array.fill(-1e3)
  flight.array.fill(1)
  const moteMaterial = glowing(new THREE.MeshBasicNodeMaterial())
  {
    const born = attribute('moteFrom', 'vec4')
    const go = attribute('moteFlight', 'vec4')
    const age = max(time.sub(born.w), 0)
    const life = age.div(go.w)
    const seed = born.w.mul(91).add(born.x.mul(13)).fract()
    // Slowed by the air at once, then it floats upward.
    const carried = exp(age.mul(-2.6)).oneMinus().div(2.6)
    const centre = born.xyz.add(go.xyz.mul(carried)).add(vec3(sin(age.mul(5).add(seed.mul(40))).mul(0.08), age.mul(age).mul(0.5), 0))
    const far = length(cameraPosition.sub(centre))
    const right = vec3(cameraViewMatrix[0].x, cameraViewMatrix[1].x, cameraViewMatrix[2].x)
    const up = vec3(cameraViewMatrix[0].y, cameraViewMatrix[1].y, cameraViewMatrix[2].y)
    // Never under a pixel or so, or they flicker far away.
    const size = mix(float(0.018), float(0.055), seed.mul(seed)).mul(max(far.div(11), 1)).mul(step(life, 1))
    moteMaterial.positionNode = centre.add(right.mul(positionGeometry.x).add(up.mul(positionGeometry.y)).mul(size))
    const shown = varying(smoothstep(0, 0.08, life).mul(life.oneMinus().max(0)).mul(sin(age.mul(26).add(seed.mul(50))).mul(0.35).add(0.75)).mul(smoothstep(1, 3.5, far)))
    const at = varying(positionGeometry.xy)
    const r2 = at.dot(at)
    const spot = exp(r2.mul(-9)).mul(1.5).add(exp(r2.mul(-3)).mul(0.3)).mul(smoothstep(1, 0.6, r2)).mul(shown)
    moteMaterial.colorNode = HOT.mul(spot)
    moteMaterial.opacityNode = spot.clamp(0, 0.93)
  }
  const motes = new THREE.Mesh(dust, moteMaterial)
  motes.renderOrder = 5

  const all = { NitroRibbons: ribbons, NitroMotes: motes }
  for (const [name, mesh] of Object.entries(all)) {
    mesh.name = name
    mesh.frustumCulled = false
    // Visible until the first update, so its shader compiles behind the loading screen.
    scene.add(mesh)
  }

  const quat = new THREE.Quaternion()
  const v = new THREE.Vector3()
  const speed = new THREE.Vector3()
  const sample = { p: new THREE.Vector3(), left: new THREE.Vector3(), up: new THREE.Vector3() }
  let head = 0
  let motesUntil = -1

  // How much is let out behind the truck, `age` seconds into its wave.
  const letOut = (age) => smooth((age - FROM) / 0.2) * (1 - smooth((age - SWEEP - 0.13) / (OUT - SWEEP - 0.13)))

  function stop(slot) {
    slot.age = Infinity
    slot.past.length = 0
  }

  // Where the truck was `back` seconds ago, into sample. False from before the wave.
  function where(slot, back) {
    const { past } = slot
    if (!past.length) return false
    const want = time.value - back
    let i = past.length - 1
    while (i > 0 && past[i].t > want) i--
    const a = past[i]
    if (a.t > want) return false
    const b = past[Math.min(i + 1, past.length - 1)]
    const k = b.t > a.t ? clamp01((want - a.t) / (b.t - a.t)) : 0
    sample.p.lerpVectors(a.p, b.p, k)
    sample.left.lerpVectors(a.left, b.left, k)
    sample.up.lerpVectors(a.up, b.up, k)
    return true
  }

  function drawRibbons(slot) {
    RIBBONS.forEach((ribbon, n) => {
      const first = (slot.i * RIBBONS.length + n) * STEPS
      for (let j = 0; j < STEPS; j++) {
        const u = j / (STEPS - 1)
        const back = u * TRAIL
        const row = first + j
        let shown = 0
        if (slot.age < Infinity && where(slot, back)) {
          // It stays where the truck let it go, and swings out from there.
          const turn = (time.value - back) * 8.5 + ribbon.phase + slot.seed
          const side = ribbon.side + Math.sin(turn) * ribbon.swing * u * 1.6 + Math.sign(ribbon.side) * u * 0.35
          const lift = ribbon.up + Math.cos(turn) * ribbon.swing * u * 1.3 + u * 0.3
          v.copy(sample.p).addScaledVector(sample.left, side).addScaledVector(sample.up, lift)
          shown = letOut(slot.age - back) * smooth(u / 0.1) * (1 - u) ** 1.2 * slot.strength
        } else if (j === 0) v.copy(slot.at)
        for (let k = 0; k < 2; k++) {
          middles.setXYZ(row * 2 + k, v.x, v.y, v.z)
          looks.setXYZW(row * 2 + k, k ? 1 : -1, u, shown, ribbon.phase)
        }
      }
      for (let j = 0; j < STEPS; j++) {
        const a = (first + Math.max(0, j - 1)) * 2
        const b = (first + Math.min(STEPS - 1, j + 1)) * 2
        for (let k = 0; k < 2; k++) ways.setXYZ((first + j) * 2 + k, middles.getX(a) - middles.getX(b), middles.getY(a) - middles.getY(b), middles.getZ(a) - middles.getZ(b))
      }
    })
  }

  // Off the body where the line is, then off its tail.
  function scatter(slot, dt) {
    const run = clamp01(slot.age / SWEEP)
    slot.debt += dt * MOTE_RATE * slot.strength * smooth(slot.age / 0.1) * (1 - smooth((slot.age - SWEEP) / (OUT - SWEEP)))
    for (; slot.debt >= 1; slot.debt--) {
      const z = Math.max(-1, Math.min(1, Math.cos(run * Math.PI) * 1.2 + rand(-0.15, 0.25)))
      const a = rand(-0.25, Math.PI + 0.25)
      const x = Math.cos(a)
      const y = Math.sin(a)
      v.set(x * BODY.x, y * BODY.y, z * BODY.z).add(MIDDLE).applyMatrix4(slot.rig.model.matrixWorld)
      const o = head * 4
      head = (head + 1) % MOTES
      const life = rand(0.5, 1.15)
      from.array.set([v.x, v.y, v.z, time.value], o)
      v.set(x * rand(0.4, 2), y * rand(0.4, 1.8), 0).applyQuaternion(quat)
      const drag = rand(0.35, 0.75)
      flight.array.set([speed.x * drag + v.x, speed.y * 0.4 + v.y + 0.3, speed.z * drag + v.z, life], o)
      motesUntil = Math.max(motesUntil, time.value + life)
      from.needsUpdate = flight.needsUpdate = true
    }
  }

  return {
    // amount: what the truck was paid, as a share of a full tank (nitroEarned.js).
    fire(rig, amount) {
      const slot = slots.find((s) => s.rig === rig)
      if (!slot || !(amount > 0) || !rig.model.visible || rig.model.userData.soot >= 0.9) return
      const strength = strengthOf(amount)
      // A smaller reward right after a bigger one never cuts it short.
      if (slot.age < SWEEP && strength < slot.strength) return
      slot.age = 0
      slot.strength = strength
      slot.debt = 0
      slot.past.length = 0
      slot.at.setFromMatrixPosition(rig.model.matrixWorld)
      rig.sweep.start()
    },
    // Every frame, once the trucks have their place.
    update(dt) {
      time.value += dt
      let live = 0
      for (const slot of slots) {
        const { rig } = slot
        if (slot.age === Infinity) continue
        slot.age += dt
        rig.model.updateMatrixWorld()
        const m = rig.model.matrixWorld
        v.setFromMatrixPosition(m)
        const moved = v.distanceTo(slot.at)
        if (moved > JUMP || !rig.model.visible || rig.model.userData.soot >= 0.9 || slot.age > OUT + TRAIL) {
          stop(slot)
          drawRibbons(slot)
          continue
        }
        live++
        if (dt > 0) speed.subVectors(v, slot.at).divideScalar(dt)
        slot.at.copy(v)
        quat.setFromRotationMatrix(m)
        if (dt > 0) {
          const e = m.elements
          slot.past.push({
            t: time.value, p: v.clone().addScaledVector(sample.left.setFromMatrixColumn(m, 2), REAR),
            left: new THREE.Vector3(e[0], e[1], e[2]), up: new THREE.Vector3(e[4], e[5], e[6]),
          })
          while (slot.past.length > 2 && slot.past[1].t < time.value - TRAIL) slot.past.shift()
        }
        if (dt > 0) scatter(slot, dt)
        drawRibbons(slot)
      }
      if (live) {
        middles.needsUpdate = ways.needsUpdate = looks.needsUpdate = true
      }
      ribbons.visible = live > 0
      motes.visible = time.value < motesUntil
    },
  }
}

// The nitro in the pits: glowing blue liquid behind the glass of each pump, and running through a clear hose into the
// truck. The liquid is all shader. The hose is one smooth tube per bay, and nothing is drawn of it while nobody holds one.
import * as THREE from 'three/webgpu'
import { attribute, cameraPosition, cos, float, mix, mx_noise_float, normalWorld, positionWorld, renderGroup, sin, smoothstep, uniform, userData, vec3 } from 'three/tsl'
import { aoNoReceive, aoNoReceiveBlended } from '../aoMarks.js'
import { framePoint, terrainHeight } from '../track.js'
import { BAY_FWD, BAY_LAT, PUMP } from './bays.js'

// The glass of a pump (m over the ground).
export const GLASS = { r: 0.215, from: 0.13, to: 0.86 }
const HOSE_R = 0.055
const RINGS = 88
const SIDES = 16
// The pulses that run along the hose: meters from one to the next, and meters a second.
const PULSE_GAP = 1.25
const PULSE_SPEED = 2.5
// How softly the hose comes to lie on the ground (m).
const SETTLE = 0.12

// Deep, body and light of the liquid. The bloom starts at a luminance of 1.28 (look.js): the light streaks reach it, the body does not.
const DEEP = vec3(0.002, 0.03, 0.42)
const BODY = vec3(0.002, 0.2, 1.4)
const HOT = vec3(0.26, 2, 3.5)

// Seconds. TSL's own time stands still here.
const clock = uniform(0).setGroup(renderGroup)
export function advanceNitro(dt) { clock.value += dt }

const toEye = () => cameraPosition.sub(positionWorld).normalize()

// Looks into the glass: three layers, each deeper than the last, slide past each other as the camera moves.
function tankMaterial() {
  const eye = toEye().toVar()
  const facing = normalWorld.dot(eye).clamp(0, 1).toVar()
  let light = float(0)
  let body = float(0)
  for (const [depth, size, weight, rise] of [[0.03, 9, 1, 0.42], [0.13, 6.5, 0.7, 0.28], [0.25, 5, 0.45, 0.18]]) {
    const p = positionWorld.sub(eye.mul(depth)).mul(vec3(size, size * 0.6, size)).sub(vec3(0, clock.mul(rise * size * 0.6), 0)).toVar()
    // Bent by a slow swirl, so it folds like ink and does not just scroll.
    const swirl = p.add(vec3(sin(p.y.mul(1.7).add(clock)), 0, cos(p.y.mul(1.3).sub(clock.mul(0.8)))).mul(0.55))
    const n = mx_noise_float(swirl).toVar()
    light = light.add(smoothstep(0.08, 0.62, n).pow(1.5).mul(weight))
    body = body.add(n.mul(0.5).add(0.5).mul(weight / 2.15))
  }
  // Small bubbles of light on their way up.
  const rising = positionWorld.sub(eye.mul(0.06)).mul(24).sub(vec3(0, clock.mul(5.5), 0))
  const bubbles = smoothstep(0.5, 0.68, mx_noise_float(rising))
  const beat = sin(clock.mul(2.4)).mul(0.12).add(1)
  // Darker toward the sides, where less of it lies behind the glass: that makes it round.
  const liquid = mix(DEEP, BODY, smoothstep(0.3, 0.7, body)).add(HOT.mul(light.mul(0.55).add(bubbles.mul(0.45))))
    .mul(beat).mul(facing.mul(0.75).add(0.3))
  const rim = facing.oneMinus().pow(3)
  const material = new THREE.MeshStandardNodeMaterial({ color: 0x04122e, roughness: 0.08, metalness: 0 })
  material.name = 'NitroGlass'
  material.emissiveNode = mix(liquid, vec3(0.03, 0.36, 1.05), rim.mul(0.7))
  return aoNoReceive(material)
}

// attribute run: share of the hose, and the way round it (cos, sin). userData.flow: the hose's length (m), how far the
// liquid has come (0 to 1), and seconds of pumping.
function hoseMaterial() {
  const run = attribute('run', 'vec3')
  const flow = userData('flow', 'vec3')
  const along = run.x.mul(flow.x).toVar()
  const facing = normalWorld.dot(toEye()).clamp(0, 1).toVar()
  // The liquid stops a little inside the clear wall.
  const core = smoothstep(0.42, 0.62, facing)
  const front = flow.y.mul(flow.x.add(0.2)).sub(along).toVar()
  const wet = smoothstep(0, 0.12, front).toVar()
  // A pulse has a crisp head and a long tail behind it.
  const phase = along.sub(flow.z.mul(PULSE_SPEED)).div(PULSE_GAP).fract().toVar()
  const pulse = phase.pow(4.5).mul(smoothstep(1, 0.88, phase)).mul(1.6).toVar()
  const p = vec3(run.y.mul(0.9), run.z.mul(0.9), along.mul(5).sub(flow.z.mul(PULSE_SPEED * 5))).toVar()
  const twist = along.mul(4).sub(clock.mul(3))
  const n = mx_noise_float(p.add(vec3(sin(twist), cos(twist), 0).mul(0.5))).toVar()
  const streaks = smoothstep(0, 0.6, n)
  const liquid = mix(DEEP, BODY, n.mul(0.5).add(0.55).clamp(0, 1))
    .add(HOT.mul(streaks.mul(0.22)))
    .add(HOT.mul(pulse.mul(streaks.mul(0.5).add(0.85))))
    // The head of the liquid, as it first shoots through.
    .add(HOT.mul(smoothstep(0.35, 0, front).mul(0.8)))
  // The wall catches the light of what runs inside it.
  const wall = facing.oneMinus().pow(1.5)
  const glow = vec3(0.03, 0.3, 0.75).mul(pulse.mul(1.6).add(0.45)).mul(wet)
  const material = new THREE.MeshStandardNodeMaterial({ color: 0x9fc4dc, roughness: 0.12, metalness: 0, transparent: true })
  material.name = 'NitroHose'
  // Blue-black under the liquid, or daylight would wash it out.
  material.colorNode = mix(vec3(0.015, 0.075, 0.14), vec3(0.002, 0.012, 0.05), core.mul(wet))
  material.emissiveNode = mix(glow, liquid.mul(wet), core)
  material.opacityNode = mix(wall.mul(0.5).add(0.22), float(0.94), core.mul(wet)).add(pulse.mul(wet).mul(0.25)).min(1)
  return aoNoReceiveBlended(material)
}

function hoseGeometry() {
  const count = (RINGS + 1) * (SIDES + 1)
  const geometry = new THREE.BufferGeometry()
  const run = new Float32Array(count * 3)
  const index = []
  for (let i = 0, n = 0; i <= RINGS; i++) {
    for (let j = 0; j <= SIDES; j++, n++) {
      const angle = (j / SIDES) * Math.PI * 2
      run.set([i / RINGS, Math.cos(angle), Math.sin(angle)], n * 3)
      if (i === RINGS || j === SIDES) continue
      const next = n + SIDES + 1
      index.push(n, n + 1, next, next, n + 1, next + 1)
    }
  }
  geometry.setAttribute('position', new THREE.BufferAttribute(new Float32Array(count * 3), 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * 3).fill(1), 3))
  geometry.setAttribute('run', new THREE.BufferAttribute(run, 3))
  geometry.setIndex(index)
  return geometry
}

// The liquid behind the glass of every pump, in one draw. The rest of the pump is in dressing.js.
export function addNitroGlass(scene) {
  const height = GLASS.to - GLASS.from
  const geometry = new THREE.CylinderGeometry(GLASS.r, GLASS.r, height, 40, 1, true)
  const glass = new THREE.InstancedMesh(geometry, tankMaterial(), BAY_FWD.length)
  glass.name = 'NitroGlass'
  const matrix = new THREE.Matrix4()
  BAY_FWD.forEach((f, i) => {
    const at = framePoint(f + PUMP.f, BAY_LAT + PUMP.l)
    glass.setMatrixAt(i, matrix.makeTranslation(at.x, terrainHeight(at.x, at.z) + (GLASS.from + GLASS.to) / 2, at.z))
  })
  glass.castShadow = glass.receiveShadow = true
  scene.add(glass)
}

export function createNitroHoses(scene) {
  const material = hoseMaterial()
  const hoses = BAY_FWD.map((_, i) => {
    const mesh = new THREE.Mesh(hoseGeometry(), material)
    mesh.name = 'PitNitro'
    mesh.userData.flow = new THREE.Vector3(1, 0, 0)
    mesh.castShadow = mesh.receiveShadow = true
    mesh.frustumCulled = false
    // One shows until the first update, so its shader compiles behind the loading screen.
    mesh.visible = i === 0
    scene.add(mesh)
    return mesh
  })
  let used = 0

  // From the nozzle down to the ground, and from there to the pump.
  const drop = new THREE.CubicBezierCurve3()
  const lie = new THREE.CubicBezierCurve3()
  const FINE = RINGS * 2
  const fine = Array.from({ length: FINE + 1 }, () => new THREE.Vector3())
  const reach = new Float32Array(FINE + 1)
  const rings = Array.from({ length: RINGS + 1 }, () => new THREE.Vector3())
  const way = new THREE.Vector3()
  const side = new THREE.Vector3()
  const up = new THREE.Vector3()

  return {
    start() { used = 0 },
    // From the pump to the back of the nozzle, which points along `out`. It comes to the ground at `trail`, running along
    // `past`, bends out toward `slack` by the pump and lies on the ground at height `floor`. full: how far the liquid has come, 0 to 1. time: seconds of pumping.
    draw(from, to, out, trail, past, slack, floor, full, time) {
      const mesh = hoses[used++]
      if (!mesh) return
      trail.y = floor + HOSE_R
      const far = trail.distanceTo(from)
      lie.v0.copy(from)
      lie.v1.copy(from).addScaledVector(slack, 0.15).setY(from.y - 1.3)
      lie.v2.copy(trail).addScaledVector(past, Math.min(0.9, far * 0.4))
      lie.v3.copy(trail)
      drop.v0.copy(trail)
      drop.v1.copy(trail).addScaledVector(past, -0.45)
      drop.v2.copy(to).addScaledVector(out, -0.3)
      drop.v3.copy(to)
      for (let i = 0; i <= FINE; i++) {
        const u = (i / FINE) * 2
        const point = u < 1 ? lie.getPoint(u, fine[i]) : drop.getPoint(u - 1, fine[i])
        // Eases onto the ground, where a plain max() would leave a kink.
        const over = point.y - floor - HOSE_R
        point.y = floor + HOSE_R + (over + Math.sqrt(over * over + SETTLE * SETTLE)) / 2
        reach[i] = i ? reach[i - 1] + point.distanceTo(fine[i - 1]) : 0
      }
      // Rings the same distance apart, so the pulses keep their length and speed.
      const length = reach[FINE]
      for (let i = 0, k = 1; i <= RINGS; i++) {
        const want = (i / RINGS) * length
        while (k < FINE && reach[k] < want) k++
        rings[i].lerpVectors(fine[k - 1], fine[k], Math.min(1, (want - reach[k - 1]) / Math.max(reach[k] - reach[k - 1], 1e-6)))
      }
      const { position, normal, run } = mesh.geometry.attributes
      side.set(-slack.z, 0, slack.x)
      for (let i = 0, n = 0; i <= RINGS; i++) {
        way.subVectors(rings[Math.min(i + 1, RINGS)], rings[Math.max(i - 1, 0)]).normalize()
        // Carried along from ring to ring, so the tube never twists.
        side.addScaledVector(way, -side.dot(way)).normalize()
        up.crossVectors(way, side)
        for (let j = 0; j <= SIDES; j++, n++) {
          const c = run.getY(n)
          const s = run.getZ(n)
          const x = side.x * c + up.x * s
          const y = side.y * c + up.y * s
          const z = side.z * c + up.z * s
          normal.setXYZ(n, x, y, z)
          position.setXYZ(n, rings[i].x + x * HOSE_R, rings[i].y + y * HOSE_R, rings[i].z + z * HOSE_R)
        }
      }
      position.needsUpdate = normal.needsUpdate = true
      mesh.userData.flow.set(length, full, time)
    },
    finish() { hoses.forEach((mesh, i) => { mesh.visible = i < used }) },
  }
}

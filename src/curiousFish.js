// Fish that come to look at the truck when it goes under (cameras/sink.js). Some nose up to its lamps, windows
// and wheels and dart from one to the next, some circle it, and a few would rather look into the lens.
// Three draws, and none outside the scene.
import * as THREE from 'three/webgpu'
import { attribute, cos, float, positionGeometry, referenceAttribute, sin, varying, vec4, vertexColor } from 'three/tsl'
import { GLTFLoader } from './loaders.js'
import { markAfloat } from './seaLight.js'
import { WATER_LEVEL } from './track.js'
import { clamp } from './track/math.js'

// Made by scripts/fish_blender.py: the swim is two shapes that add up to a wave, and a third bends the body.
const MODEL_URL = '/models/fish.glb'
// size: meters long, smallest and largest. The rest is how many do what.
const KINDS = [
  { name: 'Clown', size: [0.5, 0.66], look: 5, circle: 2, lens: 1 },
  { name: 'Tang', size: [0.62, 0.83], look: 2, circle: 4, lens: 1 },
  { name: 'Idol', size: [0.66, 0.87], look: 2, circle: 2, lens: 0 },
]
// What there is to look at, on the truck: meters to its left, up and ahead. And which way out from there.
const SIGHTS = [
  { at: [0.75, 1.15, 2.5], out: [0.3, 0.1, 1] },
  { at: [-0.75, 1.15, 2.5], out: [-0.3, 0.1, 1] },
  { at: [0.4, 1.9, 1], out: [0.2, 0.7, 1] },
  { at: [-0.4, 1.9, 1], out: [-0.2, 0.7, 1] },
  { at: [1.05, 1.8, 0.2], out: [1, 0.15, 0.1] },
  { at: [-1.05, 1.8, 0.2], out: [-1, 0.15, 0.1] },
  { at: [1.15, 0.7, 1.45], out: [1, 0.2, 0.3] },
  { at: [-1.15, 0.7, 1.45], out: [-1, 0.2, 0.3] },
  { at: [1.15, 0.7, -1.55], out: [1, 0.2, -0.3] },
  { at: [-1.15, 0.7, -1.55], out: [-1, 0.2, -0.3] },
  { at: [0, 2.6, 0.2], out: [0.1, 1, 0.3] },
  { at: [0, 1.6, -2], out: [0, 1, -0.6] },
]
// Seconds at one sight before the next, and how far off the nose stops.
const STAY = [0.7, 1.7]
const STANDOFF = [0.45, 0.8]
// Meters from the truck they start at. Near, as the lens is only under for about three seconds.
const COME_FROM = [4.5, 8]
// The circle round the truck: half its width and length, and how fast they go round (m/s).
const RING = [2.7, 4]
const CRUISE = 2.4
const TOP_SPEED = 6.5
const HASTE = 3.2 // how sharply they go for a spot, and how fast they pick up speed (per second)
const AGILE = 5.5
const TURN = 7
// The space the truck takes up, with room for a fish: half its width, top, half its length.
const HULL = [1.35, 2.85, 2.95]
// They keep this far from the bed, the surface and the glass.
const BED = 0.45
const TOP = 0.6
const GLASS = 1.25

const TAU = Math.PI * 2
const between = ([a, b]) => a + Math.random() * (b - a)
const turnTo = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from))

function fishMaterial() {
  // No normals in the file: each face is lit flat.
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.55, metalness: 0, flatShading: true })
  material.name = 'Fish'
  // x: the beat's angle, y: how hard it swims, z: how it bends.
  const swim = attribute('fishSwim', 'vec3')
  const body = positionGeometry
    .add(attribute('swimA', 'vec3').mul(cos(swim.x)).add(attribute('swimB', 'vec3').mul(sin(swim.x))).mul(swim.y))
    .add(attribute('swimTurn', 'vec3').mul(swim.z))
  // positionNode replaces the instanced position, so the instance matrix is applied here.
  material.positionNode = referenceAttribute('instanceMatrix', 'mat4').mul(vec4(body, 1)).xyz
  // Darker than the palette, or the pale ones glow in the sun. And a little light of their own for the shaded side.
  const color = varying(vertexColor()).rgb
  material.colorNode = color.mul(float(0.62))
  material.emissiveNode = color.mul(float(0.09))
  return material
}

// floorAt, seaAt: heights of the bed and the surface at a place.
export async function createCuriousFish(scene, { floorAt, seaAt }) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const material = fishMaterial()
  const fish = []
  const schools = KINDS.map((kind) => {
    const source = gltf.scene.getObjectByName(kind.name)
    const shapes = source.geometry.morphAttributes.position
    const { SwimA, SwimB, Turn } = source.morphTargetDictionary
    const geometry = new THREE.BufferGeometry()
    geometry.setIndex(source.geometry.index)
    geometry.setAttribute('position', source.geometry.attributes.position)
    geometry.setAttribute('color', source.geometry.attributes.color)
    geometry.setAttribute('swimA', shapes[SwimA])
    geometry.setAttribute('swimB', shapes[SwimB])
    geometry.setAttribute('swimTurn', shapes[Turn])
    const jobs = ['look', 'circle', 'lens'].flatMap((job) => Array(kind[job]).fill(job))
    const swim = new THREE.InstancedBufferAttribute(new Float32Array(jobs.length * 3), 3).setUsage(THREE.DynamicDrawUsage)
    geometry.setAttribute('fishSwim', swim)
    const mesh = new THREE.InstancedMesh(geometry, material, jobs.length)
    mesh.name = `Fish${kind.name}`
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    mesh.castShadow = false
    mesh.receiveShadow = false
    mesh.frustumCulled = false
    markAfloat(mesh)
    // Drawn, but far below everything, until the first update, so the loading screen builds the shader.
    for (let i = 0; i < jobs.length; i++) mesh.setMatrixAt(i, new THREE.Matrix4().makeTranslation(0, -999, 0))
    scene.add(mesh)
    jobs.forEach((job, slot) => fish.push({
      kind, job, mesh, swim, slot,
      pos: new THREE.Vector3(), vel: new THREE.Vector3(), goal: new THREE.Vector3(), eye: new THREE.Vector3(),
      size: 1, yaw: 0, pitch: 0, roll: 0, bend: 0, beat: 0, sight: 0, stay: 0, off: 0.6, angle: 0, way: 1, ring: 1, height: 1, phase: 0,
    }))
    return mesh
  })

  const dummy = new THREE.Object3D()
  dummy.rotation.order = 'YXZ'
  const want = new THREE.Vector3()
  const local = new THREE.Vector3()
  const side = new THREE.Vector3()
  const toTruck = new THREE.Quaternion()
  const last = new THREE.Vector3()
  const drift = new THREE.Vector3()
  let live = false
  let clock = 0
  let way = 1

  const deepEnough = (x, z) => floorAt(x, z) < WATER_LEVEL - BED - TOP - 0.4
  // Draws a spot in toward the truck until there is water there.
  function intoWater(p, model) {
    for (let i = 0; i < 8 && !deepEnough(p.x, p.z); i++) {
      p.x += (model.position.x - p.x) * 0.2
      p.z += (model.position.z - p.z) * 0.2
    }
  }
  function keepWet(p) {
    p.y = Math.max(Math.min(p.y, seaAt(p.x, p.z) - TOP), floorAt(p.x, p.z) + BED)
  }

  // The nearest free sight at first, then any other one.
  function pickSight(f, model, near) {
    let best = Infinity
    let pick = f.sight
    SIGHTS.forEach((s, i) => {
      if (i === f.sight || fish.some((o) => o !== f && o.job === 'look' && o.sight === i)) return
      side.fromArray(s.at).applyQuaternion(model.quaternion).add(model.position)
      // One in the bed or out of the water is no use: the truck may lie on its side.
      const bad = side.y < floorAt(side.x, side.z) + 0.3 || side.y > seaAt(side.x, side.z) - 0.4 ? 50 : 0
      const score = bad + (near ? side.distanceTo(f.pos) : side.distanceTo(f.pos) * 0.3 + Math.random() * 3)
      if (score >= best) return
      best = score
      pick = i
    })
    f.sight = pick
    f.stay = between(STAY)
    f.off = between(STANDOFF)
  }

  function arrive(model, camera) {
    clock = 0
    last.copy(model.position)
    way = Math.random() < 0.5 ? -1 : 1
    const lens = Math.atan2(camera.position.x - model.position.x, camera.position.z - model.position.z)
    const heading = Math.atan2(2 * (model.quaternion.x * model.quaternion.z + model.quaternion.w * model.quaternion.y),
      1 - 2 * (model.quaternion.x ** 2 + model.quaternion.y ** 2))
    fish.forEach((f, i) => {
      f.size = between(f.kind.size)
      f.phase = Math.random() * TAU
      f.beat = Math.random() * TAU
      // Spread all round the truck.
      const from = (i / fish.length) * TAU * 5 + Math.random() * 0.5
      const far = between(COME_FROM)
      f.pos.set(model.position.x + Math.sin(from) * far, model.position.y + 0.4 + Math.random() * 2.4, model.position.z + Math.cos(from) * far)
      f.angle = from - heading
      f.way = way * (f.job === 'circle' && f.slot % 4 === 3 ? -1 : 1)
      f.ring = 0.92 + Math.random() * 0.4
      f.height = 0.5 + Math.random() * 2
      // Off to one side of the picture, so the truck stays in view.
      if (f.job === 'lens') {
        f.way = f.kind.name === 'Clown' ? way : -way
        f.pos.set(model.position.x + Math.sin(lens + f.way * 0.9) * 4, model.position.y + 1, model.position.z + Math.cos(lens + f.way * 0.9) * 4)
      }
      intoWater(f.pos, model)
      keepWet(f.pos)
      f.yaw = Math.atan2(model.position.x - f.pos.x, model.position.z - f.pos.z)
      f.pitch = f.roll = f.bend = 0
      f.vel.set(Math.sin(f.yaw), 0, Math.cos(f.yaw)).multiplyScalar(2)
      f.sight = -1
    })
    for (const f of fish) if (f.job === 'look') pickSight(f, model, true)
  }

  // Where it wants to be (goal) and what it looks at once there (eye). Returns how fast it may go.
  function plan(f, dt, model, camera) {
    if (f.job === 'look') {
      const s = SIGHTS[f.sight]
      f.eye.fromArray(s.at).applyQuaternion(model.quaternion).add(model.position)
      side.fromArray(s.out).normalize().applyQuaternion(model.quaternion)
      // Noses in for a closer look, and out again.
      const reach = f.size * 0.42 + f.off + Math.sin(clock * 3.1 + f.phase) * 0.14
      f.goal.copy(f.eye).addScaledVector(side, reach)
      f.goal.y += Math.sin(clock * 2.1 + f.phase) * 0.08
      if (f.pos.distanceToSquared(f.goal) < 0.6 && (f.stay -= dt) <= 0) pickSight(f, model, false)
      return TOP_SPEED
    }
    if (f.job === 'circle') {
      const [w, l] = [RING[0] * f.ring, RING[1] * f.ring]
      side.set(0, 0, 1).applyQuaternion(model.quaternion).setY(0).normalize()
      const spot = (a) => f.goal.set(
        model.position.x + side.z * Math.sin(a) * w + side.x * Math.cos(a) * l,
        model.position.y + f.height + Math.sin(clock * 0.9 + f.phase) * 0.35,
        model.position.z - side.x * Math.sin(a) * w + side.z * Math.cos(a) * l,
      )
      f.angle += f.way * (CRUISE / Math.hypot(w * Math.cos(f.angle), l * Math.sin(f.angle))) * dt
      spot(f.angle)
      f.eye.copy(model.position).y += 1.3
      return CRUISE * 1.9
    }
    // In front of the lens, low and to one side, drifting a little.
    f.eye.copy(camera.position)
    side.set(0.43 * f.way * Math.min(1, camera.aspect / 1.5) + Math.sin(clock * 0.8 + f.phase) * 0.06, -0.19 + Math.sin(clock * 1.3 + f.phase) * 0.04, -1)
    side.applyQuaternion(camera.quaternion)
    f.goal.copy(camera.position).addScaledVector(side, f.way === way ? 2.1 : 2.9)
    return TOP_SPEED * 0.8
  }

  // Out of the truck by the shortest way that isn't down.
  function clearTruck(f, model) {
    toTruck.copy(model.quaternion).invert()
    local.copy(f.pos).sub(model.position).applyQuaternion(toTruck)
    const [w, h, l] = HULL
    const x = w - Math.abs(local.x)
    const y = h - local.y
    const z = l - Math.abs(local.z)
    if (x <= 0 || y <= 0 || z <= 0 || local.y < -0.6) return
    // The corners over the bonnet and the bed are open water.
    if (local.y > 1.75 && Math.abs(local.z) > 1.5) return
    if (x <= y && x <= z) side.set(Math.sign(local.x) || 1, 0, 0).multiplyScalar(x)
    else if (y <= z) side.set(0, y, 0)
    else side.set(0, 0, Math.sign(local.z) || 1).multiplyScalar(z)
    f.pos.addScaledVector(side.applyQuaternion(model.quaternion), 0.35)
  }

  function move(f, dt, model, camera) {
    const most = plan(f, dt, model, camera)
    intoWater(f.goal, model)
    keepWet(f.goal)
    want.copy(f.goal).sub(f.pos).multiplyScalar(HASTE)
    if (want.length() > most) want.setLength(most)
    const togo = want.length()
    // The truck still sinks and glides: go along with it.
    want.add(drift)
    // Room for each other.
    for (const o of fish) {
      if (o === f) continue
      const gap = f.pos.distanceTo(o.pos)
      const room = (f.size + o.size) * 0.45
      if (gap < room && gap > 1e-3) want.addScaledVector(side.copy(f.pos).sub(o.pos), ((room - gap) / gap) * 4)
    }
    f.vel.lerp(want, 1 - Math.exp(-AGILE * dt))
    f.pos.addScaledVector(f.vel, dt)
    clearTruck(f, model)
    const lens = f.pos.distanceTo(camera.position)
    if (lens < GLASS && lens > 1e-3) f.pos.lerp(camera.position, 1 - GLASS / lens)
    keepWet(f.pos)

    // Nose along the way it swims, then to what it came for as it slows.
    side.copy(f.vel).sub(drift)
    const speed = side.length()
    if (togo < 1.6 && f.job !== 'circle') side.copy(f.eye).sub(f.pos)
    const flat = Math.hypot(side.x, side.z)
    const ease = 1 - Math.exp(-TURN * dt)
    const turn = flat > 0.05 ? turnTo(f.yaw, Math.atan2(side.x, side.z)) * ease : 0
    f.yaw += turn
    f.pitch += (clamp(-Math.atan2(side.y, Math.max(flat, 0.05)), -0.75, 0.75) - f.pitch) * ease
    const rate = dt > 0 ? clamp(turn / dt, -5, 5) : 0
    f.bend += (rate * 0.2 - f.bend) * ease
    f.roll += (-rate * 0.07 - f.roll) * ease
    // The tail beats faster and wider the harder it goes.
    f.beat = (f.beat + dt * (7 + Math.min(speed, 6) * 3.6)) % TAU
    f.swimHard = 0.55 + Math.min(speed, 5) * 0.16
  }

  return {
    schools,
    fish,
    // dt: the slowed world's time. show: the lens is under water in the scene. on: the scene runs.
    update(dt, { on, show, model, camera }) {
      for (const mesh of schools) mesh.visible = show
      if (!on) live = false
      if (!show) return
      // They were there all along: the lens only now goes under.
      if (!live) {
        live = true
        arrive(model, camera)
      }
      clock += dt
      if (dt > 0) drift.copy(model.position).sub(last).divideScalar(dt).clampLength(0, 6)
      last.copy(model.position)
      for (const f of fish) {
        if (dt > 0) move(f, dt, model, camera)
        dummy.position.copy(f.pos)
        dummy.rotation.set(f.pitch, f.yaw, f.roll)
        dummy.scale.setScalar(f.size)
        dummy.updateMatrix()
        f.mesh.setMatrixAt(f.slot, dummy.matrix)
        f.swim.setXYZ(f.slot, f.beat, f.swimHard ?? 1, f.bend)
      }
      for (const mesh of schools) {
        mesh.instanceMatrix.needsUpdate = true
        mesh.geometry.attributes.fishSwim.needsUpdate = true
      }
    },
  }
}

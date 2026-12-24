// The four wheels of a truck that has blown up: they pop off, bounce away like rubber balls, roll, wobble and fall over.
// Real bodies in the physics world, so they follow the ground and hit what stands there, but they never push a truck:
// one that drives into a loose wheel only sends it flying again. game/truckLife.js runs them.
// Tested by scripts/wheels.test.mjs.
import * as THREE from 'three/webgpu'
import RAPIER from '@dimforge/rapier3d-compat'
import { throwBody, WAVE, waveAt } from './blastWave.js'
import { makeStepBlend } from './stepBlend.js'

const PER_TRUCK = 4
// How they leave the truck (m/s): away from it, up, and how much of its own speed they keep.
const OUT = [3.2, 6]
const UP = [9, 14]
const CARRY = 0.45
// Speed kept in a bounce while lively, and once they have run out of steam. Heavier than real, so the bounces are quick.
const BOUNCE = 0.8
const TIRED_BOUNCE = 0.4
const GRAVITY = 1.6
// How fast they lose their pace over the ground (share/s), lively and tired, so they stay in the picture.
const DRAG = [0.3, 1.1]
// Seconds they are held upright and rolling the way they go, before they may topple.
const LIVELY = [4, 6.5]
// How far they wobble meanwhile (radians), and how fast.
const WOBBLE = 0.28
const WOBBLE_RATE = 8
// A landing at this speed (m/s) counts as a bounce, and how flat one makes the tire: a share for each m/s, and the most.
const LANDING = 2.2
const SQUASH = 0.01
const SQUASH_MOST = 0.15
// The wobble of the rubber after it: turns/s, and how fast it dies.
const JELLY = 7
const JELLY_DAMP = 16
// Loose props' groups, as in cones.js: the world and each other, never a truck.
const GROUPS = (0x8 << 16) | (0x1 | 0x8)
// A rival's wheels go after this long (s), shrinking away. The player's stay for the end shot.
const LIFE = 14
const SHRINK = 0.4
// Just off the truck they can't be hit (s), nor again straight after a hit.
const SAFE = 0.6
const TRUCK_HALF = { x: 1.3, y: 0.9, z: 2.6 }
const TRUCK_Y = 1.2
const LOST = -40

const rand = ([a, b]) => a + Math.random() * (b - a)

// wheel: from wheelPart in truck.js. seaAt(x, z): the height of the water. onBounce(speed, x, z) as one lands.
export function createLooseWheels({ world, scene, wheel, trucks, seaAt, onBounce }) {
  wheel.geometry.computeBoundingBox()
  const box = wheel.geometry.boundingBox
  const middle = box.getCenter(new THREE.Vector3())
  const radius = ((box.max.y - box.min.y) / 2) * wheel.scale
  const half = ((box.max.x - box.min.x) / 2) * wheel.scale
  const total = trucks * PER_TRUCK

  const mesh = new THREE.InstancedMesh(wheel.geometry, wheel.material, total)
  mesh.name = 'LooseWheels'
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.frustumCulled = false
  const matrix = new THREE.Matrix4().makeScale(0, 0, 0)
  for (let i = 0; i < total; i++) mesh.setMatrixAt(i, matrix)
  // Visible until the first sync, so its shader compiles behind the loading screen.
  mesh.count = 1
  scene.add(mesh)

  const EDGE = 0.07
  const wheels = Array.from({ length: total }, () => {
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic().setTranslation(0, LOST, 0).setLinearDamping(0.05).setCcdEnabled(true).setGravityScale(GRAVITY).setEnabled(false),
    )
    const collider = world.createCollider(
      // A cylinder stands along y, the axle lies along x.
      RAPIER.ColliderDesc.roundCylinder(half - EDGE, radius - EDGE, EDGE)
        .setRotation({ x: 0, y: 0, z: Math.SQRT1_2, w: Math.SQRT1_2 })
        .setMass(40)
        .setFriction(0.8)
        .setRestitutionCombineRule(RAPIER.CoefficientCombineRule.Max)
        .setCollisionGroups(GROUPS),
      body,
    )
    return { body, collider, on: false, age: 0, lively: 0, phase: 0, stays: false, vy: 0, squash: 0, squashV: 0, safe: 0 }
  })
  const pickBody = (w) => w.body
  const blend = makeStepBlend()
  const place = new THREE.Vector3()
  const turn = new THREE.Quaternion()
  const flip = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI)
  const dir = new THREE.Vector3()
  const axle = new THREE.Vector3()
  const want = new THREE.Vector3()
  const roll = new THREE.Vector3()
  const size = new THREE.Vector3()
  const press = new THREE.Matrix4()
  const centered = new THREE.Matrix4().makeTranslation(-middle.x, -middle.y, -middle.z)
  let loose = 0

  function wake(w, lively) {
    w.lively = lively
    w.collider.setRestitution(BOUNCE)
    w.body.setAngularDamping(0.05)
  }

  function drop(w) {
    if (!w.on) return
    w.on = false
    loose--
    w.body.setEnabled(false)
  }

  // slot: which truck. corners: from rigTruck, where its wheels sit. stays: they lie there until reset().
  function pop(slot, truck, corners, stays) {
    const t = truck.translation()
    const r = truck.rotation()
    const v = truck.linvel()
    // One of the four always goes much higher than the rest.
    const star = Math.floor(Math.random() * PER_TRUCK)
    corners.forEach((corner, i) => {
      const w = wheels[slot * PER_TRUCK + i]
      const side = Math.sign(corner.x)
      turn.set(r.x, r.y, r.z, r.w)
      // Out from the corner, more along the truck than across it, so they roll off to four sides.
      dir.set(side * (0.6 + Math.random() * 0.5), 0, Math.sign(corner.z) * (0.7 + Math.random() * 0.4)).applyQuaternion(turn)
      dir.y = 0
      if (dir.lengthSq() < 1e-4) dir.set(side, 0, 0)
      dir.normalize()
      place.set(corner.x + side * Math.abs(middle.x) * wheel.scale, corner.y, corner.z).applyQuaternion(turn)
      place.x += t.x
      place.z += t.z
      // Never started under the ground, even if the truck lies on it.
      place.y = Math.max(place.y + t.y, t.y + radius)
      // The model is a left wheel.
      if (side < 0) turn.multiply(flip)
      w.body.setEnabled(true)
      w.body.setTranslation(place, true)
      w.body.setRotation(turn, true)
      const out = rand(OUT)
      const up = i === star ? UP[1] + 1.5 : rand(UP)
      w.body.setLinvel({ x: v.x * CARRY + dir.x * out, y: up, z: v.z * CARRY + dir.z * out }, true)
      w.body.setAngvel({ x: 0, y: 0, z: 0 }, true)
      if (!w.on) loose++
      Object.assign(w, { on: true, age: 0, phase: Math.random() * 6.28, stays, vy: up, squash: -0.1, squashV: 0, safe: SAFE })
      wake(w, rand(LIVELY))
    })
  }

  // Turns it upright, across the way it goes, and spins it as fast as it rolls: a loose tire alone just flops over.
  function steady(w, dt) {
    const v = w.body.linvel()
    const pace = Math.hypot(v.x, v.z)
    if (pace < 0.8) return
    const r = w.body.rotation()
    axle.set(1, 0, 0).applyQuaternion(turn.set(r.x, r.y, r.z, r.w))
    roll.set(v.z / pace, 0, -v.x / pace)
    want.copy(roll).multiplyScalar(axle.dot(roll) < 0 ? -1 : 1)
    want.y = Math.sin(w.age * WOBBLE_RATE + w.phase) * WOBBLE
    axle.cross(want.normalize()).multiplyScalar(9).addScaledVector(roll, pace / radius)
    const spin = w.body.angvel()
    const k = 1 - Math.exp(-7 * dt)
    w.body.setAngvel({ x: spin.x + (axle.x - spin.x) * k, y: spin.y + (axle.y - spin.y) * k, z: spin.z + (axle.z - spin.z) * k }, true)
  }

  function slow(w, dt) {
    const v = w.body.linvel()
    const keep = Math.exp(-DRAG[w.lively > 0 ? 0 : 1] * dt)
    w.body.setLinvel({ x: v.x * keep, y: v.y, z: v.z * keep }, true)
  }

  // Full of air, so they pop back up and bob.
  function float(w, p, dt) {
    const under = seaAt(p.x, p.z) + radius * 0.5 - p.y
    if (under <= 0) return
    const v = w.body.linvel()
    const keep = Math.exp(-2.2 * dt)
    w.body.setLinvel({ x: v.x * keep, y: v.y * keep + Math.min(under / radius, 1.4) * 26 * dt, z: v.z * keep }, true)
  }

  function kick(w, p, truck) {
    const t = truck.translation()
    if (Math.abs(p.x - t.x) > 4 || Math.abs(p.z - t.z) > 4) return
    const r = truck.rotation()
    place.set(p.x - t.x, p.y - t.y, p.z - t.z).applyQuaternion(turn.set(r.x, r.y, r.z, r.w).invert())
    if (Math.abs(place.x) > TRUCK_HALF.x + radius * 0.6 || Math.abs(place.y - TRUCK_Y) > TRUCK_HALF.y + half || Math.abs(place.z) > TRUCK_HALF.z + radius * 0.6) return
    const v = truck.linvel()
    const pace = Math.hypot(v.x, v.z)
    if (pace < 1.5) return
    const dx = p.x - t.x
    const dz = p.z - t.z
    const far = Math.hypot(dx, dz) || 1
    const push = 2 + pace * 0.25
    w.body.setLinvel({ x: v.x * 1.15 + (dx / far) * push, y: 3.5 + pace * 0.28, z: v.z * 1.15 + (dz / far) * push }, true)
    w.safe = SAFE
    wake(w, w.age + 2.5)
  }

  // Before world.step(). driving: the bodies of the trucks that can run into them.
  function step(dt, driving) {
    if (loose === 0) return
    blend.remember(wheels, pickBody)
    for (const w of wheels) {
      if (!w.on) continue
      w.age += dt
      const p = w.body.translation()
      if (p.y < LOST || (!w.stays && w.age > LIFE + SHRINK)) {
        drop(w)
        continue
      }
      const landed = w.body.linvel().y - w.vy
      if (landed > LANDING) {
        w.squash = Math.max(w.squash, Math.min(SQUASH_MOST, landed * SQUASH))
        w.squashV = 0
        onBounce?.(landed, p.x, p.z)
      }
      // A spring, in small enough steps to be stable at 60 Hz.
      const stiff = (JELLY * Math.PI * 2) ** 2
      w.squashV = (w.squashV - w.squash * stiff * dt) * Math.exp(-JELLY_DAMP * dt)
      w.squash += w.squashV * dt
      if (w.age < w.lively) steady(w, dt)
      else if (w.lively > 0) {
        w.lively = 0
        w.collider.setRestitution(TIRED_BOUNCE)
        w.body.setAngularDamping(1.6)
      }
      slow(w, dt)
      float(w, p, dt)
      w.safe -= dt
      for (const truck of driving) {
        if (w.safe > 0) break
        kick(w, p, truck)
      }
      w.vy = w.body.linvel().y
    }
  }

  // Another truck going up beside them sends them off once more.
  function blast(at) {
    for (const w of wheels) {
      if (!w.on) continue
      const wave = waveAt(at, w.body.translation(), WAVE.wheels)
      if (!wave) continue
      throwBody(w.body, wave, 8)
      w.vy = w.body.linvel().y
      wake(w, w.age + 3)
    }
  }

  function reset() {
    for (const w of wheels) drop(w)
  }

  // Every frame. alpha: how far it is between the last two steps in slow motion; null at full speed.
  function sync(alpha = null) {
    blend.frame(alpha)
    let n = 0
    if (loose > 0) {
      for (const w of wheels) {
        if (!w.on) continue
        blend.pose(w.body, w.age > 1 / 30 ? alpha : null, place, turn)
        const left = w.stays ? 1 : Math.min(1, Math.max(0, (LIFE + SHRINK - w.age) / SHRINK))
        // Pressed flat against the ground, and fatter for it.
        place.y -= Math.max(0, w.squash) * radius
        press.makeScale(1 + w.squash * 0.55, 1 - w.squash, 1 + w.squash * 0.55).setPosition(place)
        matrix.compose(place.set(0, 0, 0), turn, size.setScalar(wheel.scale * left))
        mesh.setMatrixAt(n++, press.multiply(matrix).multiply(centered))
      }
      mesh.instanceMatrix.needsUpdate = true
    }
    mesh.count = n
    mesh.visible = n > 0
  }

  return { pop, step, blast, reset, sync, wheels, radius }
}

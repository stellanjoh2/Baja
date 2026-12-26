// Cacti stand rooted until a truck hits them, then fly off, tumble and lie where they land until the next race.
// Rooted ones are switched off in the physics and cost nothing there. Thrown ones never meet a truck or its
// wheel rays, only the ground and what stands on it, so a cactus can't change how anything drives.
// Tested by scripts/loose-cacti.test.mjs.
import * as THREE from 'three/webgpu'
import { markSoft } from './softProps.js'
import { makeStepBlend } from './stepBlend.js'
import { throwBody, WAVE, waveAt } from './blastWave.js'

// The visible truck's box, as cones.js has it.
const TRUCK_HALF = { x: 1.3, y: 0.65, z: 2.6 }
const TRUCK_CENTER = { x: 0, y: 1.2, z: 0 }
// Meets the ground and standing props (0x1), and other loose things (0x8). No truck part is in either.
const LOOSE_GROUPS = (0x8 << 16) | (0x1 | 0x8)
const MASS = 60
// m/s. A truck slower than this leaves a cactus standing or lying as it is.
const SLOWEST = 1.5
// One that has left the map stops being simulated below this height.
const GONE_Y = -60

export function createLooseCacti(world, RAPIER, scene) {
  const cacti = []
  const sets = []
  const knocks = []
  const blend = makeStepBlend()
  const live = []
  let settle = false

  const inv = new THREE.Quaternion()
  const quat = new THREE.Quaternion()
  const pos = new THREE.Vector3()
  const v = new THREE.Vector3()
  const matrix = new THREE.Matrix4()

  // scatters: for one kind of cactus, the InstancedMeshes of each scatter it was planted in (one mesh per part). They
  // are drawn as one. An instance scaled to nothing is left out.
  // Always called in the same order, so an index means the same cactus to everyone in a friend race.
  function add(scatters) {
    const meshes = scatters.find((s) => s.length)
    if (!meshes) return
    const rows = []
    for (const [mesh] of scatters) {
      for (let i = 0; i < (mesh?.count ?? 0); i++) {
        mesh.getMatrixAt(i, matrix)
        if (matrix.determinant() !== 0) rows.push(matrix.clone())
      }
    }
    if (!rows.length) return
    const set = { meshes: meshes.map((m) => {
      const mesh = new THREE.InstancedMesh(m.geometry, m.material, rows.length)
      mesh.castShadow = m.castShadow
      mesh.receiveShadow = m.receiveShadow
      mesh.frustumCulled = false
      mesh.name = 'LooseCacti'
      scene.add(mesh)
      return mesh
    }) }
    sets.push(set)
    rows.forEach((row, slot) => {
      matrix.copy(row)
      const home = { p: new THREE.Vector3(), q: new THREE.Quaternion(), scale: new THREE.Vector3() }
      matrix.decompose(home.p, home.q, home.scale)
      const points = meshes.flatMap(({ geometry: { attributes: { position } } }) =>
        Array.from({ length: position.count }, (_, k) => [position.getX(k) * home.scale.x, position.getY(k) * home.scale.y, position.getZ(k) * home.scale.z]).flat())
      const body = world.createRigidBody(
        RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(home.p.x, home.p.y, home.p.z)
          .setRotation({ x: home.q.x, y: home.q.y, z: home.q.z, w: home.q.w })
          .setLinearDamping(0.45)
          .setAngularDamping(1.2)
          .setCcdEnabled(true)
          .setEnabled(false),
      )
      markSoft(world.createCollider(
        RAPIER.ColliderDesc.convexHull(new Float32Array(points))
          .setMass(MASS)
          .setFriction(0.8)
          .setRestitution(0.25)
          .setCollisionGroups(LOOSE_GROUPS),
        body,
      ))
      let reach = 0
      for (let k = 0; k < points.length; k += 3) reach = Math.max(reach, Math.hypot(points[k], points[k + 1], points[k + 2]))
      cacti.push({ body, points, reach, home, set, slot, loose: false, ignore: null })
      for (const mesh of set.meshes) mesh.setMatrixAt(slot, matrix)
    })
  }

  // Whether any of the cactus is inside the truck's box.
  function overlaps(cactus, truck) {
    const t = truck.translation()
    const p = cactus.body.translation()
    const dx = p.x - t.x
    const dy = p.y - t.y
    const dz = p.z - t.z
    if (dx * dx + dy * dy + dz * dz > (cactus.reach + 4.2) ** 2) return false
    inv.copy(truck.rotation()).invert()
    // Cactus space straight to truck space.
    quat.copy(cactus.body.rotation()).premultiply(inv)
    pos.set(dx, dy, dz).applyQuaternion(inv).sub(TRUCK_CENTER)
    const { points } = cactus
    for (let k = 0; k < points.length; k += 3) {
      v.set(points[k], points[k + 1], points[k + 2]).applyQuaternion(quat).add(pos)
      if (Math.abs(v.x) <= TRUCK_HALF.x && Math.abs(v.y) <= TRUCK_HALF.y && Math.abs(v.z) <= TRUCK_HALF.z) return true
    }
    return false
  }

  function uproot(cactus) {
    if (cactus.loose) return
    cactus.loose = true
    live.push(cactus)
    cactus.body.setEnabled(true)
  }

  // Thrown ahead of the truck and off to its own side, tumbling. Returns the truck's speed.
  function launch(cactus, truck) {
    const { body } = cactus
    uproot(cactus)
    const t = truck.translation()
    const p = body.translation()
    const speedOf = truck.linvel()
    const speed = Math.hypot(speedOf.x, speedOf.z)
    const dx = p.x - t.x
    const dz = p.z - t.z
    const len = Math.hypot(dx, dz) || 1
    const carry = 1.05 + Math.random() * 0.25
    const kick = 1 + speed * 0.22
    body.setLinvel({
      x: speedOf.x * carry + (dx / len) * kick,
      y: 1.5 + speed * (0.18 + Math.random() * 0.14),
      z: speedOf.z * carry + (dz / len) * kick,
    }, true)
    const tumble = 1 + speed * 0.2
    // Top over foot, away from the truck.
    body.setAngvel({
      x: (dz / len) * tumble,
      y: (Math.random() - 0.5) * (2 + speed * 0.2),
      z: (-dx / len) * tumble,
    }, true)
    cactus.ignore = truck
    return speed
  }

  // After each physics step. onHit(who, speed, x, z) for each one thrown.
  function hit(trucks, onHit) {
    for (let i = 0; i < cacti.length; i++) {
      const cactus = cacti[i]
      if (cactus.loose && cactus.body.isEnabled() && cactus.body.translation().y < GONE_Y) cactus.body.setEnabled(false)
      if (cactus.ignore) {
        if (overlaps(cactus, cactus.ignore)) continue
        cactus.ignore = null
      }
      for (let who = 0; who < trucks.length; who++) {
        const vel = trucks[who].linvel()
        if (Math.hypot(vel.x, vel.z) < SLOWEST || !overlaps(cactus, trucks[who])) continue
        const speed = launch(cactus, trucks[who])
        if (who === 0) knocks.push(i)
        const p = cactus.body.translation()
        onHit?.(who, speed, p.x, p.z)
        break
      }
    }
  }

  // A friend's truck threw this one on their screen.
  function knock(i, truck) {
    const cactus = cacti[i]
    if (!cactus || cactus.ignore) return
    const vel = cactus.body.linvel()
    if (cactus.loose && Math.hypot(vel.x, vel.y, vel.z) > 1) return
    launch(cactus, truck)
  }

  // The beach ball (beachBall.js) against the cacti: a fast one tears a cactus out, a slow one only touches it. ball: its
  // body. vel: its speed. Returns { fell } or which way the ball bounces off (nx, nz), or null.
  function strike(ball, radius, vel, knockSpeed) {
    const at = ball.translation()
    for (const cactus of cacti) {
      if (cactus.loose || cactus.ignore) continue
      const p = cactus.body.translation()
      const dx = at.x - p.x
      const dy = at.y - p.y
      const dz = at.z - p.z
      if (dx * dx + dy * dy + dz * dz > (cactus.reach + radius) ** 2) continue
      const far = Math.hypot(dx, dz) || 1
      const nx = dx / far
      const nz = dz / far
      const into = -(vel.x * nx + vel.z * nz)
      if (into < 0.5) continue
      quat.copy(cactus.body.rotation())
      let touches = false
      for (let k = 0; k < cactus.points.length && !touches; k += 3) {
        v.set(cactus.points[k], cactus.points[k + 1], cactus.points[k + 2]).applyQuaternion(quat)
        touches = (v.x - dx) ** 2 + (v.y - dy) ** 2 + (v.z - dz) ** 2 < radius * radius
      }
      if (!touches) continue
      if (into < knockSpeed) return { fell: false, nx, nz }
      launch(cactus, ball)
      return { fell: true, nx, nz }
    }
    return null
  }

  // An explosion rips every cactus near it out of the ground. from: the truck that blew up.
  function blast(at, from) {
    for (const cactus of cacti) {
      if (cactus.loose && !cactus.body.isEnabled()) continue
      const wave = waveAt(at, cactus.body.translation(), WAVE.cacti)
      if (!wave) continue
      uproot(cactus)
      throwBody(cactus.body, wave, 6)
      cactus.ignore = from
    }
  }

  const takeKnocks = () => knocks.splice(0, knocks.length)

  // Every cactus back in the ground, for a new race.
  function reset() {
    for (const cactus of live) {
      const { body, home } = cactus
      body.setLinvel({ x: 0, y: 0, z: 0 }, false)
      body.setAngvel({ x: 0, y: 0, z: 0 }, false)
      body.setTranslation(home.p, false)
      body.setRotation(home.q, false)
      body.setEnabled(false)
      cactus.loose = false
      cactus.ignore = null
      draw(cactus, null)
    }
    live.length = 0
    knocks.length = 0
    for (const set of sets) for (const mesh of set.meshes) mesh.instanceMatrix.needsUpdate = true
  }

  function draw(cactus, alpha) {
    blend.pose(cactus.body, alpha, pos, quat)
    matrix.compose(pos, quat, cactus.home.scale)
    for (const mesh of cactus.set.meshes) mesh.setMatrixAt(cactus.slot, matrix)
  }

  const pickBody = (cactus) => cactus.body
  // Before each physics step in slow motion, so sync(alpha) can blend.
  function rememberStep() {
    blend.remember(live, pickBody)
  }

  // alpha: how far the frame is between the last two steps; null at full speed. Only what moves is written.
  function sync(alpha = null) {
    blend.frame(alpha)
    let moving = false
    for (const cactus of live) {
      if (cactus.body.isEnabled() && !cactus.body.isSleeping()) moving = true
    }
    // Once more after the last one comes to rest, so each is drawn in its final pose.
    if (!moving && !settle) return
    settle = moving
    for (const cactus of live) {
      draw(cactus, alpha)
      for (const mesh of cactus.set.meshes) mesh.instanceMatrix.needsUpdate = true
    }
  }

  return { add, hit, strike, knock, blast, takeKnocks, rememberStep, sync, reset, cacti }
}

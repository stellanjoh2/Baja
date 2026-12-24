import * as THREE from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { pointAtS, pointAtT, terrainHeight } from './track.js'
import { WORLD_GROUPS } from './vehicle.js'
import { makeStepBlend } from './stepBlend.js'
import { throwBody, WAVE, waveAt } from './blastWave.js'
import { RED, YELLOW } from './palette.js'
import { aoOff } from './aoMarks.js'

// People stand about 1.55–1.9 m (the character is 1.59 m, scaled by ~1.08).
// A crowd-control barrier is 1.1 m to the top rail, so heads and shoulders stay above it.
// Each module is 2.3 m, the usual interlocking length, and the truck is 2.5 m wide.
const LENGTH = 2.3
const HEIGHT = 1.1
const FOOT = 0.72
const COUNT = 20
const PANEL_LAT = 6.9
// Front row stands just past the outer foot. The dirt edge is 5.75 m.
export const CROWD_BEHIND = 7.85

const RAIL_R = 0.022
const POST_R = 0.024
const BAR_R = 0.009

// open: no end caps, for tubes whose ends sit inside a post or rail.
function tube(radius, length, axis, x, y, z, segments, open = false) {
  const geo = new THREE.CylinderGeometry(radius, radius, length, segments, 1, open)
  if (axis === 'z') geo.rotateX(Math.PI / 2)
  else if (axis === 'x') geo.rotateZ(Math.PI / 2)
  geo.translate(x, y, z)
  return geo
}

function box(w, h, d, x, y, z) {
  const geo = new THREE.BoxGeometry(w, h, d)
  geo.translate(x, y, z)
  return geo
}

function merge(geos) {
  const geo = mergeGeometries(geos)
  for (const g of geos) g.dispose()
  return geo
}

export function barrierGeometry() {
  const topY = HEIGHT - RAIL_R
  const botY = 0.2
  const postZ = LENGTH / 2 - 0.04
  const railLen = postZ * 2
  const steel = [
    tube(POST_R, topY - 0.02, 'y', 0, (topY + 0.02) / 2, postZ, 8),
    tube(POST_R, topY - 0.02, 'y', 0, (topY + 0.02) / 2, -postZ, 8),
    tube(RAIL_R, railLen, 'z', 0, topY, 0, 8, true),
    tube(0.018, railLen, 'z', 0, botY, 0, 8, true),
    box(FOOT, 0.02, 0.07, 0, 0.01, postZ),
    box(FOOT, 0.02, 0.07, 0, 0.01, -postZ),
  ]
  const bars = 18
  const inner = railLen - 0.1
  const barLen = topY - botY
  for (let i = 0; i < bars; i++) {
    const z = -inner / 2 + (inner / (bars - 1)) * i
    steel.push(tube(BAR_R, barLen, 'y', 0, (topY + botY) / 2, z, 6, true))
  }

  const span = railLen - 0.14
  const blocks = 8
  const blockLen = span / blocks
  const red = []
  const yellow = []
  for (let i = 0; i < blocks; i++) {
    const z = -span / 2 + blockLen * (i + 0.5)
    const panel = box(0.046, 0.16, blockLen, 0, 0.84, z)
    ;(i % 2 === 0 ? yellow : red).push(panel)
  }

  return { steel: merge(steel), red: merge(red), yellow: merge(yellow) }
}

function at(s, side) {
  const p = pointAtS(s)
  const lat = side * PANEL_LAT
  const x = p.x + p.fz * lat
  const z = p.z - p.fx * lat
  return { x, z, y: terrainHeight(x, z), yaw: p.yaw, fx: p.fx, fz: p.fz }
}

export function barrierSpots() {
  const start = pointAtT(0)
  const spots = []
  for (const side of [-1, 1]) {
    for (let n = 0; n < COUNT; n++) {
      const along = (n + 0.5) * LENGTH - (COUNT * LENGTH) / 2
      const s = start.s + along
      const back = at(s - LENGTH / 2, side)
      const front = at(s + LENGTH / 2, side)
      const mid = at(s, side)
      const rx = Math.cos(mid.yaw)
      const rz = -Math.sin(mid.yaw)
      const yRight = terrainHeight(mid.x + rx * (FOOT / 2), mid.z + rz * (FOOT / 2))
      const yLeft = terrainHeight(mid.x - rx * (FOOT / 2), mid.z - rz * (FOOT / 2))
      spots.push({
        x: mid.x,
        // A hair above the dirt so the feet drop onto the ground instead of starting inside it.
        y: (back.y + front.y) / 2 + 0.02,
        z: mid.z,
        yaw: mid.yaw,
        pitch: -Math.atan2(front.y - back.y, LENGTH),
        roll: Math.atan2(yRight - yLeft, FOOT),
        fx: mid.fx,
        fz: mid.fz,
      })
    }
  }
  return spots
}

function steelMaterial() {
  return aoOff(new THREE.MeshStandardMaterial({
    color: 0xb7bec6,
    metalness: 0.84,
    roughness: 0.4,
  }))
}

function tapeMaterial(color) {
  return aoOff(new THREE.MeshStandardMaterial({
    color,
    metalness: 0.04,
    roughness: 0.52,
  }))
}

// The rail alone is a 12 cm knife edge, and the lip under the finish tips it
// over by itself. The feet are 72 cm wide, so the collider stands on those.
// Panel plus feet is about 0.16 m³; density 1500 keeps a gate near 240 kg.
const MASS_DENSITY = 1500

export function addStartBarriers(world, scene, RAPIER) {
  const { steel, red, yellow } = barrierGeometry()
  const spots = barrierSpots()
  const meshes = [
    new THREE.InstancedMesh(steel, steelMaterial(), spots.length),
    new THREE.InstancedMesh(red, tapeMaterial(RED), spots.length),
    new THREE.InstancedMesh(yellow, tapeMaterial(YELLOW), spots.length),
  ]
  meshes[0].name = 'StartBarrierSteel'
  meshes[1].name = 'StartBarrierRed'
  meshes[2].name = 'StartBarrierYellow'

  const dummy = new THREE.Object3D()
  const center = new THREE.Vector3()
  const foot = new THREE.Vector3()
  const bodies = []
  spots.forEach((spot) => {
    dummy.position.set(spot.x, spot.y, spot.z)
    dummy.quaternion.setFromEuler(new THREE.Euler(0, spot.yaw, 0))
    dummy.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), spot.pitch))
    dummy.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), spot.roll))
    center.set(0, HEIGHT / 2, 0).applyQuaternion(dummy.quaternion).add(dummy.position)
    const q = dummy.quaternion
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(center.x, center.y, center.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setLinearDamping(0.65)
        .setAngularDamping(1.8)
        .setCcdEnabled(true),
    )
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.035, 0.5, LENGTH / 2 - 0.02)
        .setTranslation(0, 0.04, 0)
        .setDensity(MASS_DENSITY)
        .setFriction(0.7)
        .setRestitution(0.05)
        .setCollisionGroups(WORLD_GROUPS),
      body,
    )
    const postZ = LENGTH / 2 - 0.04
    for (const z of [postZ, -postZ]) {
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(FOOT / 2, 0.015, 0.045)
          .setTranslation(0, -HEIGHT / 2 + 0.015, z)
          .setDensity(MASS_DENSITY)
          .setFriction(1.1)
          .setRestitution(0.02)
          .setCollisionGroups(WORLD_GROUPS),
        body,
      )
    }
    bodies.push(body)
  })

  const homes = bodies.map((body) => ({ p: { ...body.translation() }, q: { ...body.rotation() } }))

  function blast(at) {
    for (const body of bodies) {
      const wave = waveAt(at, body.translation(), WAVE.gates)
      if (wave) throwBody(body, wave, 5)
    }
  }

  // Every barrier back in its row, for a new race.
  function reset() {
    bodies.forEach((body, i) => {
      body.setLinvel({ x: 0, y: 0, z: 0 }, true)
      body.setAngvel({ x: 0, y: 0, z: 0 }, true)
      body.setTranslation(homes[i].p, true)
      body.setRotation(homes[i].q, true)
    })
  }

  const blend = makeStepBlend()
  // Before each physics step in slow motion, so sync(alpha) can blend.
  function rememberStep() {
    blend.remember(bodies)
  }

  // alpha: how far the frame is between the last two steps; null at full speed.
  function sync(alpha = null) {
    blend.frame(alpha)
    for (let i = 0; i < bodies.length; i++) {
      blend.pose(bodies[i], alpha, dummy.position, dummy.quaternion)
      foot.set(0, -HEIGHT / 2, 0).applyQuaternion(dummy.quaternion)
      dummy.position.add(foot)
      dummy.updateMatrix()
      for (const mesh of meshes) mesh.setMatrixAt(i, dummy.matrix)
    }
    for (const mesh of meshes) mesh.instanceMatrix.needsUpdate = true
  }
  sync()

  const group = new THREE.Group()
  group.name = 'StartBarriers'
  for (const mesh of meshes) {
    mesh.computeBoundingSphere()
    mesh.frustumCulled = false
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
  }
  scene.add(group)
  return { sync, rememberStep, blast, reset }
}

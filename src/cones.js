import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { groundFace, pointAtS, terrainHeight, TRACK_HALF } from './track.js'
import { WORLD_GROUPS } from './vehicle.js'
import { markSoft } from './softProps.js'
import { makeStepBlend } from './stepBlend.js'
import { throwBody, WAVE, waveAt } from './blastWave.js'

// Road cone from models/source/RoadCone.obj. The MTL had no texture, so the
// glb is a 0.92 m cone with an orange body and a white band. SCALE lifts that
// another 20%. The wider spacing leaves a quarter fewer cones along the same corners.
const URL = '/models/road_cone.glb'
const SCALE = 1.2
const HEIGHT = 0.92 * SCALE
const RADIUS = 0.27 * SCALE
const SPACING = 4.9
// Light plastic. The truck throw is scripted, same idea as a spectator, so the mass
// only matters once the cone is in the air and hitting the ground.
const MASS = 2
// Same box the crowd uses, so a bumper clip throws a cone the way it throws a person.
const TRUCK_HALF = { x: 1.3, y: 0.65, z: 2.6 }
const TRUCK_CENTER = new THREE.Vector3(0, 1.2, 0)
// Off the world group while airborne, so the hull does not pin the cone it just threw.
// Still meets the ground (filter includes GROUP_WORLD) and other cones.
const GROUP_FLYING = 0x8
const FLYING_GROUPS = (GROUP_FLYING << 16) | (0x1 | GROUP_FLYING)
// Base sits on the lip, just outside the 5.75 m dirt edge, before the berm drops.
const LATERAL = TRACK_HALF + 0.53

// Shoulders of corners that are still open. Water barriers, boulders, parked
// cars, food trucks, the bridges and the spectator banks stay as they are.
const RUNS = [
  // Inside of the first corner. Boulders line the other shoulder.
  { s0: 104, s1: 136, side: -1 },
  // Kink into the east S, before the barriers and the food truck.
  { s0: 174, s1: 186, side: -1 },
  { s0: 174, s1: 188, side: 1 },
  // Inside of the east S. Water barriers already hold the outside.
  { s0: 256, s1: 276, side: -1 },
  // Center chicane (s 287 to 598). Inside of the bottom hairpin; barriers hold the outside.
  { s0: 300, s1: 338, side: -1 },
  // Inside of the left kink that swings the run south toward the exit.
  { s0: 574, s1: 594, side: 1 },
  // Ocean drive (s 598 to 885): inside of the plunge off the hill, of the right-hander
  // up the bluff, and of the hairpin at the top.
  { s0: 598, s1: 628, side: -1 },
  { s0: 770, s1: 806, side: -1 },
  { s0: 856, s1: 882, side: 1 },
  // Inside of the sweeper toward the bridge. Spectators take the other side.
  { s0: 1032.07, s1: 1068.07, side: -1 },
  // Beach loop (s 1155 to 1360). The park fence holds the inside of the long right-hander; the
  // outside has only these between the road and the sea, so the bend reads from afar.
  { s0: 1207, s1: 1265, side: 1 },
  // Inside of the left-hander at the top of the climb.
  { s0: 1293, s1: 1319, side: 1 },
  // The edge itself, where the drivable ground ends soon after the road and nothing else shows it.
  // spacing: wider than on a corner, so a long run reads as a line without crowding the view.
  // East S: the bank down to the water between its barriers.
  { s0: 212, s1: 234, side: 1, spacing: 7 },
  // Into the chicane, over the drop.
  { s0: 276, s1: 296, side: 1, spacing: 7 },
  // Outside of the way into the big hairpin, up to its barriers, and on from them to the farm fence.
  { s0: 408, s1: 445, side: -1, spacing: 7 },
  { s0: 489, s1: 498, side: -1 },
  // Outside of the kink on the hilltop.
  { s0: 568, s1: 594, side: -1, spacing: 7 },
  // The waterfront: the sea starts 3 m from the road. The bank falls away right at the edge, so these stand on it.
  { s0: 675, s1: 754, side: 1, spacing: 8.5, lateral: TRACK_HALF },
  // Funnels onto the tall bridge and off it along the river bank.
  { s0: 936, s1: 946, side: -1 },
  { s0: 936, s1: 946, side: 1 },
  { s0: 998, s1: 1028, side: -1, spacing: 7 },
  // The same at the stone bridge.
  { s0: 1086, s1: 1097, side: -1 },
  { s0: 1086, s1: 1097, side: 1 },
  { s0: 1149, s1: 1160, side: 1 },
  // Beach loop: the sea side before and after the corner's own cones, then both sides up the hill.
  { s0: 1184, s1: 1203, side: 1, spacing: 7 },
  { s0: 1270, s1: 1288, side: 1, spacing: 7 },
  { s0: 1324, s1: 1350, side: -1, spacing: 7 },
  { s0: 1326, s1: 1350, side: 1, spacing: 7 },
]

// The ground is drawn and driven on as flat triangles, which stand a little off the smooth height. A cone set
// into one was thrown out of it and lay on its side before the race began.
function groundAt(x, z) {
  return groundFace(x, z)?.y ?? terrainHeight(x, z)
}

function poseAt(s, { side, lateral = LATERAL }) {
  const p = pointAtS(s)
  const lat = side * lateral
  const x = p.x + p.fz * lat
  const z = p.z - p.fx * lat
  return { x, z, y: groundAt(x, z), yaw: p.yaw }
}

export function coneSpots() {
  const spots = []
  for (const run of RUNS) {
    const spacing = run.spacing ?? SPACING
    let prev = null
    let acc = spacing
    for (let s = run.s0; s <= run.s1 + 1e-4; s += 0.05) {
      const p = poseAt(s, run)
      if (prev) acc += Math.hypot(p.x - prev.x, p.z - prev.z)
      if (acc >= spacing - 1e-4) {
        const back = poseAt(s - RADIUS, run)
        const front = poseAt(s + RADIUS, run)
        const rx = Math.cos(p.yaw)
        const rz = -Math.sin(p.yaw)
        const yR = groundAt(p.x + rx * RADIUS, p.z + rz * RADIUS)
        const yL = groundAt(p.x - rx * RADIUS, p.z - rz * RADIUS)
        spots.push({
          x: p.x,
          y: p.y + 0.01,
          z: p.z,
          yaw: p.yaw,
          pitch: -Math.atan2(front.y - back.y, RADIUS * 2),
          roll: Math.atan2(yR - yL, RADIUS * 2),
        })
        acc = 0
      }
      prev = p
    }
  }
  return spots
}

function place(dummy, spot) {
  dummy.position.set(spot.x, spot.y, spot.z)
  dummy.quaternion.setFromEuler(new THREE.Euler(0, spot.yaw, 0))
  dummy.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), spot.pitch))
  dummy.quaternion.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), spot.roll))
  dummy.scale.setScalar(SCALE)
  dummy.updateMatrix()
}

// The mesh origin is the base. The body sits at mid-height so the cone collider,
// which is centered on the body with its tip up, lines up with the mesh.
function addBodies(world, RAPIER, spots) {
  const dummy = new THREE.Object3D()
  const center = new THREE.Vector3()
  const bodies = []
  for (const spot of spots) {
    place(dummy, spot)
    center.set(0, HEIGHT / 2, 0).applyQuaternion(dummy.quaternion).add(dummy.position)
    const q = dummy.quaternion
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(center.x, center.y, center.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w })
        .setLinearDamping(0.04)
        .setAngularDamping(0.15)
        .setCcdEnabled(true),
    )
    const collider = world.createCollider(
      RAPIER.ColliderDesc.cone(HEIGHT / 2, RADIUS)
        .setMass(MASS)
        .setFriction(0.45)
        .setRestitution(0.3)
        .setCollisionGroups(WORLD_GROUPS),
      body,
    )
    markSoft(collider)
    bodies.push({ body, collider, ignore: null, at: new THREE.Vector3(), asleep: false, home: { p: center.clone(), q: q.clone() } })
  }
  return bodies
}

function addInstances(group, src, count) {
  if (!src || count === 0) return null
  const mesh = new THREE.InstancedMesh(src.geometry, src.material, count)
  mesh.castShadow = true
  mesh.receiveShadow = true
  mesh.frustumCulled = false
  mesh.computeBoundingSphere()
  group.add(mesh)
  return mesh
}

// Bodies go in now. The mesh follows the bodies once the glb arrives.
export function addCones(world, scene, RAPIER) {
  const spots = coneSpots()
  const bodies = addBodies(world, RAPIER, spots)
  const group = new THREE.Group()
  group.name = 'RoadCones'
  scene.add(group)
  const meshes = []
  const dummy = new THREE.Object3D()
  const foot = new THREE.Vector3()
  const inv = new THREE.Quaternion()
  const center = new THREE.Vector3()
  const local = new THREE.Vector3()
  const knocks = []
  let echoing = false
  const blend = makeStepBlend()
  const pickBody = (cone) => cone.body

  // Where every truck is this step, read once: each read is a call into the physics.
  const poses = []
  function readPose(pose, truck) {
    const t = truck.translation()
    const r = truck.rotation()
    pose.at.set(t.x, t.y, t.z)
    pose.inv.set(r.x, r.y, r.z, r.w).invert()
    return pose
  }
  const newPose = () => ({ at: new THREE.Vector3(), inv: new THREE.Quaternion() })
  const ignored = newPose()
  // Farther from a truck's origin than this and its box can't reach the cone, however the truck is turned.
  const REACH = TRUCK_CENTER.length()
    + Math.hypot(TRUCK_HALF.x + RADIUS, TRUCK_HALF.y + HEIGHT * 0.5, TRUCK_HALF.z + RADIUS)

  // A sleeping cone has not moved, so its place is only read again once something wakes it.
  function placeOf(cone) {
    const asleep = cone.body.isSleeping()
    if (!asleep || !cone.asleep) {
      const p = cone.body.translation()
      cone.at.set(p.x, p.y, p.z)
    }
    cone.asleep = asleep
    return cone.at
  }

  function overlaps(at, pose) {
    local.subVectors(at, pose.at)
    if (local.lengthSq() > REACH * REACH) return false
    local.applyQuaternion(pose.inv).sub(TRUCK_CENTER)
    return Math.abs(local.x) <= TRUCK_HALF.x + RADIUS
      && Math.abs(local.y) <= TRUCK_HALF.y + HEIGHT * 0.5
      && Math.abs(local.z) <= TRUCK_HALF.z + RADIUS
  }

  // Carry the truck's speed, shove outward, and pop up. Same numbers as a thrown spectator.
  function launch(cone, truck) {
    const t = truck.translation()
    const r = truck.rotation()
    inv.set(r.x, r.y, r.z, r.w)
    center.copy(TRUCK_CENTER).applyQuaternion(inv).add(t)
    const p = cone.body.translation()
    const v = truck.linvel()
    const dx = p.x - center.x
    const dz = p.z - center.z
    const len = Math.hypot(dx, dz) || 1
    const speed = Math.hypot(v.x, v.z)
    const carry = 1.1 + Math.random() * 0.3
    const kick = 1.5 + speed * 0.25
    const tumble = (Math.random() < 0.5 ? -1 : 1) * (3 + speed * 0.35)
    cone.body.setLinvel({
      x: v.x * carry + (dx / len) * kick,
      y: 2 + speed * (0.2 + Math.random() * 0.2),
      z: v.z * carry + (dz / len) * kick,
    }, true)
    cone.body.setAngvel({
      x: (-dz / len) * tumble,
      y: (Math.random() - 0.5) * (4 + speed * 0.4),
      z: (dx / len) * tumble,
    }, true)
    cone.collider.setCollisionGroups(FLYING_GROUPS)
    cone.ignore = truck
    cone.body.wakeUp()
  }

  function hit(trucks) {
    while (poses.length < trucks.length) poses.push(newPose())
    for (let who = 0; who < trucks.length; who++) readPose(poses[who], trucks[who])
    for (let i = 0; i < bodies.length; i++) {
      const cone = bodies[i]
      const at = placeOf(cone)
      if (cone.ignore) {
        if (overlaps(at, readPose(ignored, cone.ignore))) continue
        cone.ignore = null
        cone.collider.setCollisionGroups(WORLD_GROUPS)
      }
      for (let who = 0; who < trucks.length; who++) {
        const truck = trucks[who]
        if (!overlaps(at, poses[who])) continue
        launch(cone, truck)
        if (!echoing && who === 0) knocks.push(i)
        break
      }
    }
  }

  function knock(i, truck) {
    const cone = bodies[i]
    if (!cone || cone.ignore) return
    const v = cone.body.linvel()
    if (Math.hypot(v.x, v.y, v.z) > 1) return
    echoing = true
    launch(cone, truck)
    echoing = false
  }

  function takeKnocks() {
    const out = knocks.splice(0, knocks.length)
    return out
  }

  // An explosion throws every cone near it. from: the truck that blew up, which may be on top of one.
  function blast(at, from) {
    for (const cone of bodies) {
      const wave = waveAt(at, cone.body.translation(), WAVE.cones)
      if (!wave) continue
      throwBody(cone.body, wave, 14)
      cone.collider.setCollisionGroups(FLYING_GROUPS)
      cone.ignore = from
    }
  }

  // Every cone back in its row, for a new race.
  function reset() {
    for (const { body, collider, home } of bodies) {
      body.setLinvel({ x: 0, y: 0, z: 0 }, true)
      body.setAngvel({ x: 0, y: 0, z: 0 }, true)
      body.setTranslation(home.p, true)
      body.setRotation(home.q, true)
      collider.setCollisionGroups(WORLD_GROUPS)
    }
    for (const cone of bodies) cone.ignore = null
    knocks.length = 0
  }

  // Before each physics step in slow motion, so sync(alpha) can blend.
  function rememberStep() {
    blend.remember(bodies, pickBody)
  }

  // alpha: how far the frame is between the last two steps; null at full speed.
  function sync(alpha = null) {
    blend.frame(alpha)
    if (meshes.length === 0) return
    for (let i = 0; i < bodies.length; i++) {
      blend.pose(bodies[i].body, alpha, dummy.position, dummy.quaternion)
      dummy.scale.setScalar(SCALE)
      foot.set(0, -HEIGHT / 2, 0).applyQuaternion(dummy.quaternion)
      dummy.position.add(foot)
      dummy.updateMatrix()
      for (const mesh of meshes) mesh.setMatrixAt(i, dummy.matrix)
    }
    for (const mesh of meshes) mesh.instanceMatrix.needsUpdate = true
  }

  new GLTFLoader().loadAsync(URL).then((gltf) => {
    const byName = {}
    gltf.scene.traverse((o) => {
      if (o.isMesh) byName[o.name] = o
    })
    for (const name of ['ConeOrange', 'ConeWhite']) {
      const mesh = addInstances(group, byName[name], spots.length)
      if (mesh) meshes.push(mesh)
    }
    sync()
  })
  return { sync, rememberStep, hit, knock, takeKnocks, blast, reset }
}

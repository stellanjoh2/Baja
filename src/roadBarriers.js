import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { pointAtS, terrainHeight, TRACK_HALF } from './track.js'
import { SCENERY_GROUPS } from './vehicle.js'
import { ORANGE } from './palette.js'

// Plastic water barrier from road_barrier.glb. 2 m long, 0.6 m wide, 0.81 m tall as modelled.
// Drawn at 1.35x: 2.7 m long, 0.81 m wide, ~1.09 m tall. At 0.81 m the wheels (0.56 m radius)
// climbed it and the truck hung on top; now the top sits well over the hubs. 1.1 m is the
// crowd-fence height, so the shortest spectators (~1.55 m) still see the race over it.
const URL = '/models/road_barrier.glb'
const SCALE = 1.35
const LENGTH = 2 * SCALE
const HEIGHT = 0.78 * SCALE
const HALF_W = 0.3 * SCALE
// Inner face stays where it was, just outside the 5.75 m dirt edge; the extra width goes outward.
const LATERAL = TRACK_HALF + 0.08 + HALF_W
// Clearing radius around each block for scatter (flora.js).
export const ROAD_BARRIER_R = Math.hypot(LENGTH / 2, HALF_W)

// Outside of the bends that stay under ~25 m radius. The east S gets a run on
// each apex; the chicane's two hairpins and the ocean drive's bends get one each,
// as does the beach loop's last left-hander. Straights, the bridges, the jump and the spectator
// hairpin stay clear.
export const RUNS = [
  { s0: 194, s1: 208, side: 1 },
  { s0: 236, s1: 247, side: -1 },
  { s0: 258, s1: 270, side: 1 },
  // Center chicane: outside of the bottom hairpin, of the big hairpin's apex
  // (its outer bank falls away down the mesa edge), and of the exit right-hander.
  { s0: 302, s1: 334, side: 1 },
  { s0: 448, s1: 486, side: -1 },
  // Ocean drive: outside of the plunge off the hill, of the right-hander where the road
  // leaves the water, and of the hairpin at the top of the bluff.
  { s0: 600, s1: 622, side: 1 },
  { s0: 757, s1: 800, side: 1 },
  { s0: 852, s1: 886, side: -1 },
  // Beach loop: outside of the left-hander up onto the straight. The long right-hander before it
  // stays open to the sand.
  { s0: 1295, s1: 1319, side: -1 },
]

function poseAt(s, side) {
  const p = pointAtS(s)
  const lat = side * LATERAL
  const x = p.x + p.fz * lat
  const z = p.z - p.fx * lat
  return { x, z, y: terrainHeight(x, z), yaw: p.yaw, fx: p.fx, fz: p.fz }
}

// Blocks are chained end to end like real interlocking barriers: each one's ends sit on the
// offset curve and the next starts where it stops, so the run bends at the joints. The small
// gap keeps the road-side corners from meeting on the bend.
const GAP = 0.08

function spotBetween(a, b, side, n) {
  const dx = b.x - a.x
  const dz = b.z - a.z
  const yaw = Math.atan2(dx, dz)
  const x = (a.x + b.x) / 2
  const z = (a.z + b.z) / 2
  const rx = Math.cos(yaw)
  const rz = -Math.sin(yaw)
  const reach = HALF_W * 0.8
  const yR = terrainHeight(x + rx * reach, z + rz * reach)
  const yL = terrainHeight(x - rx * reach, z - rz * reach)
  // Ends are sampled under the block's own ends, so the pitch follows the ground it rests on.
  const half = LENGTH / (2 * Math.hypot(dx, dz))
  const yB = terrainHeight(x - dx * half, z - dz * half)
  const yF = terrainHeight(x + dx * half, z + dz * half)
  const yC = terrainHeight(x, z)
  return {
    x,
    y: Math.min((yB + yF) / 2, yC + 0.02) - 0.03,
    z,
    yaw,
    pitch: -Math.atan2(yF - yB, LENGTH),
    roll: Math.atan2(yR - yL, reach * 2),
    red: n % 2 === 0,
  }
}

export function roadBarrierSpots() {
  const spots = []
  const step = LENGTH + GAP
  for (const run of RUNS) {
    // Same span as before: the first block is centred near s0, the last ends near s1.
    let s = run.s0 - LENGTH / 2
    let a = poseAt(s, run.side)
    let n = 0
    while (s < run.s1) {
      // Walk forward until the straight-line distance reaches one block plus the gap.
      let lo = s
      let hi = s + step
      while (Math.hypot(poseAt(hi, run.side).x - a.x, poseAt(hi, run.side).z - a.z) < step) hi += step * 0.5
      for (let i = 0; i < 24; i++) {
        const mid = (lo + hi) / 2
        const p = poseAt(mid, run.side)
        if (Math.hypot(p.x - a.x, p.z - a.z) < step) lo = mid
        else hi = mid
      }
      const b = poseAt(hi, run.side)
      if (hi > run.s1 + LENGTH / 2) break
      // The block fills LENGTH of the chord; the gap is split evenly at each end.
      spots.push(spotBetween(a, b, run.side, n))
      n += 1
      s = hi
      a = b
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

// The road-side face of every run, as points a metre apart. Trucks slide along it: barrierGlide.js.
export function roadBarrierFaces() {
  return RUNS.map(({ s0, s1, side }) => {
    const from = s0 - LENGTH / 2
    const to = s1 + LENGTH / 2
    const n = Math.ceil(to - from)
    return Array.from({ length: n + 1 }, (_, i) => {
      const p = pointAtS(from + ((to - from) * i) / n)
      const lat = side * (LATERAL - HALF_W)
      const x = p.x + p.fz * lat
      const z = p.z - p.fx * lat
      // tx, tz runs along the wall; nx, nz points out of it, back to the road.
      return { x, y: terrainHeight(x, z), z, tx: p.fx, tz: p.fz, nx: -side * p.fz, nz: side * p.fx }
    })
  })
}

// The blocks only stop loose things, such as cones. No part of a truck meets them.
export function addRoadBarrierColliders(world, RAPIER, spots = roadBarrierSpots()) {
  const dummy = new THREE.Object3D()
  const center = new THREE.Vector3()
  for (const spot of spots) {
    place(dummy, spot)
    center.set(0, HEIGHT / 2, 0).applyQuaternion(dummy.quaternion).add(dummy.position)
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.22 * SCALE, HEIGHT / 2, LENGTH / 2 - 0.06)
        .setCollisionGroups(SCENERY_GROUPS)
        .setTranslation(center.x, center.y, center.z)
        .setRotation({ x: dummy.quaternion.x, y: dummy.quaternion.y, z: dummy.quaternion.z, w: dummy.quaternion.w }),
      body,
    )
  }
}

function addInstances(group, src, spots) {
  if (!src || spots.length === 0) return
  const mesh = new THREE.InstancedMesh(src.geometry, src.material, spots.length)
  mesh.castShadow = true
  mesh.receiveShadow = true
  const dummy = new THREE.Object3D()
  spots.forEach((spot, i) => {
    place(dummy, spot)
    mesh.setMatrixAt(i, dummy.matrix)
  })
  mesh.instanceMatrix.needsUpdate = true
  mesh.computeBoundingSphere()
  group.add(mesh)
}

// Colliders go in now; the mesh follows when the glb arrives.
export function addRoadBarriers(world, scene, RAPIER) {
  const spots = roadBarrierSpots()
  addRoadBarrierColliders(world, RAPIER, spots)
  const group = new THREE.Group()
  group.name = 'RoadBarriers'
  scene.add(group)
  new GLTFLoader().loadAsync(URL).then((gltf) => {
    const byName = {}
    gltf.scene.traverse((o) => {
      if (o.isMesh) byName[o.name] = o
    })
    // The model is red and white. The roadside run reads as orange and white.
    if (byName.BarrierRed?.material) byName.BarrierRed.material.color.set(ORANGE)
    addInstances(group, byName.BarrierRed, spots.filter((s) => s.red))
    addInstances(group, byName.BarrierWhite, spots.filter((s) => !s.red))
  })
}

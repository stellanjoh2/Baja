import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { pointAtS, terrainHeight, TRACK_HALF } from './track.js'
import { WORLD_GROUPS } from './vehicle.js'
import { ORANGE } from './palette.js'

// Plastic water barrier from road_barrier.glb. 2 m long, 0.6 m wide, 0.81 m tall.
// Same proportions as the 62 × 18 × 24 mm block, scaled up to the roadside.
const URL = '/models/road_barrier.glb'
const LENGTH = 2
const HEIGHT = 0.78
const SPACING = 1.92
// Inner face sits just outside the 5.75 m dirt edge.
const LATERAL = TRACK_HALF + 0.38

// Outside of the bends that stay under ~25 m radius. The east S gets a run on
// each apex; the chicane's two hairpins and the ocean drive's bends get one each,
// as does the beach loop's last left-hander. Straights, the bridges, the jump and the spectator
// hairpin stay clear.
const RUNS = [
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

export function roadBarrierSpots() {
  const spots = []
  for (const run of RUNS) {
    let prev = null
    let acc = SPACING
    let n = 0
    for (let s = run.s0; s <= run.s1 + 1e-4; s += 0.05) {
      const p = poseAt(s, run.side)
      if (prev) acc += Math.hypot(p.x - prev.x, p.z - prev.z)
      if (acc >= SPACING - 1e-4) {
        const back = poseAt(s - LENGTH / 2, run.side)
        const front = poseAt(s + LENGTH / 2, run.side)
        const rx = Math.cos(p.yaw)
        const rz = -Math.sin(p.yaw)
        const yR = terrainHeight(p.x + rx * 0.24, p.z + rz * 0.24)
        const yL = terrainHeight(p.x - rx * 0.24, p.z - rz * 0.24)
        spots.push({
          x: p.x,
          y: (back.y + front.y) / 2 - 0.03,
          z: p.z,
          yaw: p.yaw,
          pitch: -Math.atan2(front.y - back.y, LENGTH),
          roll: Math.atan2(yR - yL, 0.48),
          red: n % 2 === 0,
        })
        n += 1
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
  dummy.updateMatrix()
}

function addColliders(world, RAPIER, spots) {
  const dummy = new THREE.Object3D()
  const center = new THREE.Vector3()
  for (const spot of spots) {
    place(dummy, spot)
    center.set(0, HEIGHT / 2, 0).applyQuaternion(dummy.quaternion).add(dummy.position)
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(0.22, HEIGHT / 2, LENGTH / 2 - 0.06)
        .setCollisionGroups(WORLD_GROUPS)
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
  addColliders(world, RAPIER, spots)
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

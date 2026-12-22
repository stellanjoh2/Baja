import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { addRider } from './driver.js'
import { markAfloat } from './seaLight.js'
import { WATER_LEVEL } from './track.js'
import { swellAt } from './water.js'
import { BLUE, MAGENTA, ORANGE, RED, TEAL } from './palette.js'

const MODEL_URL = '/models/game_ready_free_inflatable_rings.glb'
// File rings are 1.73 m across with a 0.67 m hole. This scale puts the hole
// around a seated toon's waist and leaves the tube as a swim ring.
const SCALE = 1.5
// Rig origin is the feet. Shorts sit near this height, so the waist lands in the hole.
const WAIST = 0.47
const NPC_SCALE = 1

// Bone +Y runs to the child. +X pitches, +Z swings the arms forward.
// A sit in the hole: thighs up, a slight lean back, arms folded onto the tube.
const FLOAT = [
  ['LeftUpLeg_019', 72, 22],
  ['RightUpLeg_024', 72, -22],
  ['LeftLeg_020', -50, 4],
  ['RightLeg_025', -50, -4],
  ['LeftFoot_021', 18, 0],
  ['RightFoot_026', 18, 0],
  ['Spine_02', -16, 0],
  ['Spine1_03', -8, 0],
  ['Head_06', 14, 0],
  ['LeftArm_09', -6, 46],
  ['RightArm_014', -6, -46],
  ['LeftForeArm_010', 0, 22],
  ['RightForeArm_015', 0, -22],
  ['LeftHand_011', 8, 4],
  ['RightHand_016', 8, -4],
]

// Beach shallows in front of the sunbathers, then the east cove, then the lake
// shore. The yacht jetski lap runs this beach around z 6–20, and the lake lap
// stays in the north and east of the basin. Every spot is in the water and at
// least 9 m off those centerlines, so a ski passes beside the rings.
const SPOTS = [
  { x: 172, z: 29, yaw: 0.6, kind: 0 },
  { x: 179, z: 26.5, yaw: 2.1, kind: 3, ride: { color: ORANGE, skin: 29 } },
  { x: 188, z: 28, yaw: -0.4, kind: 1 },
  { x: 174, z: 21, yaw: 1.2, kind: 4 },
  { x: 194, z: 30, yaw: 2.27, kind: 2, ride: { color: TEAL, skin: 28 } },
  { x: 198, z: 33.5, yaw: 0.15, kind: 5 },
  { x: 205, z: 39, yaw: 2.05, kind: 0, ride: { color: BLUE, skin: 31 } },
  { x: 211.5, z: 45, yaw: -1.1, kind: 3 },
  { x: 218, z: 49.5, yaw: 1.8, kind: 1 },
  { x: -80, z: -30, yaw: -0.28, kind: 2, ride: { color: MAGENTA, skin: 30 } },
  { x: -68, z: -33, yaw: 1.4, kind: 4 },
  { x: -56, z: -35, yaw: 2.4, kind: 5 },
  { x: -45, z: -29, yaw: -0.63, kind: 0, ride: { color: RED, skin: 27 } },
  { x: -24, z: 34, yaw: 2.8, kind: 3 },
  { x: -23, z: 16, yaw: -1.5, kind: 1 },
  { x: -108, z: 52, yaw: 0.9, kind: 4 },
]

function extract(root) {
  root.updateMatrixWorld(true)
  const found = []
  root.traverse((obj) => {
    if (!/^Inflatable_Ring_\d+$/.test(obj.name)) return
    let src = null
    obj.traverse((child) => {
      if (child.isMesh) src = child
    })
    const geometry = src.geometry.clone()
    geometry.applyMatrix4(src.matrixWorld)
    geometry.computeBoundingBox()
    const center = geometry.boundingBox.getCenter(new THREE.Vector3())
    geometry.translate(-center.x, -center.y, -center.z)
    geometry.scale(SCALE, SCALE, SCALE)
    const material = src.material
    if (material.map) material.map.anisotropy = 8
    found.push({ name: obj.name, geometry, material })
  })
  found.sort((a, b) => a.name.localeCompare(b.name))
  return found
}

export async function createRings(scene) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const variants = extract(gltf.scene)
  const buckets = variants.map(() => [])
  SPOTS.forEach((spot, i) => {
    buckets[spot.kind].push({ ...spot, phase: i * 1.17 })
  })

  const dummy = new THREE.Object3D()
  dummy.rotation.order = 'YXZ'
  const meshes = []

  for (let kind = 0; kind < variants.length; kind++) {
    const spots = buckets[kind]
    if (!spots.length) continue
    const { geometry, material } = variants[kind]
    const mesh = new THREE.InstancedMesh(geometry, material, spots.length)
    mesh.name = 'InflatableRings'
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
    markAfloat(mesh)
    scene.add(mesh)
    meshes.push({ mesh, spots })

    for (const spot of spots) {
      if (!spot.ride) continue
      const pivot = new THREE.Group()
      pivot.name = 'RingFloat'
      scene.add(pivot)
      await addRider(pivot, {
        color: spot.ride.color,
        skinSlot: spot.ride.skin,
        pose: FLOAT,
        y: -WAIST * NPC_SCALE,
        scale: NPC_SCALE,
      })
      markAfloat(pivot)
      spot.pivot = pivot
    }
  }

  let time = 0
  function place() {
    for (const { mesh, spots } of meshes) {
      for (let i = 0; i < spots.length; i++) {
        const spot = spots[i]
        const bob = Math.sin(time * 1.05 + spot.phase) * 0.05
        const rock = Math.sin(time * 0.65 + spot.phase) * 0.04
        dummy.position.set(spot.x, WATER_LEVEL + swellAt(spot.x, spot.z) + bob, spot.z)
        dummy.rotation.set(rock * 0.35, spot.yaw, rock)
        dummy.updateMatrix()
        mesh.setMatrixAt(i, dummy.matrix)
        if (spot.pivot) {
          spot.pivot.position.copy(dummy.position)
          spot.pivot.rotation.copy(dummy.rotation)
        }
      }
      mesh.instanceMatrix.needsUpdate = true
    }
  }
  place()
  for (const { mesh } of meshes) mesh.computeBoundingSphere()

  return {
    update(dt) {
      time += dt
      place()
    },
  }
}

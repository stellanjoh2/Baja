// Finish flag from TankU (scripts/flag_from_tanku_blender.py). Cloth is a flat grid in local XY.
import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { GATES, terrainHeight } from './track.js'
import { WORLD_GROUPS } from './vehicle.js'
import { advanceFlagWind, flagClothMaterial } from './flagWind.js'
import { mergeProp } from './mergeProp.js'

const MODEL_URL = '/models/flag.glb'
// Hoist and fly of the exported cloth. Must match the resampled grid.
const FLAG_X0 = 0.08
const FLAG_W = 3
// Shorter mast: finial at 5.36 m. Pad is 1 m across and 0.2 m tall; the shaft is the thin part.
const PAD_HALF = 0.5
const PAD_H = 0.2
const POLE_R = 0.12
const POLE_H = 5.36
// On the run-in, before the line, so the checks are in view while finishing.
// Shoulders sit outside the barriers (6.9 m) and inside the arch legs (8.75 m at the line).
const FWD = -7.5
const SIDE = 8.6

// Square-ish checks on the 3 m × 1.58 m cloth. Hoist top starts black.
function checkerMap() {
  const cols = 8
  const rows = 4
  const cell = 32
  const canvas = document.createElement('canvas')
  canvas.width = cols * cell
  canvas.height = rows * cell
  const g = canvas.getContext('2d')
  for (let y = 0; y < rows; y++) {
    for (let x = 0; x < cols; x++) {
      g.fillStyle = (x + y) % 2 === 0 ? '#141414' : '#f2f0ea'
      g.fillRect(x * cell, y * cell, cell, cell)
    }
  }
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.flipY = false
  map.anisotropy = 8
  map.needsUpdate = true
  return map
}

// The wind in flagWind.js moves cloth at most ~0.35 m off its rest shape (0.31 across, 0.13 along).
const WAVE_PAD = 0.5

function padBounds(geometry, pad) {
  geometry.computeBoundingSphere()
  geometry.boundingSphere.radius += pad
  geometry.computeBoundingBox()
  geometry.boundingBox.expandByScalar(pad)
}

function plant(flag, finish, side) {
  const x = finish.x + finish.fx * FWD + finish.fz * side
  const z = finish.z + finish.fz * FWD - finish.fx * side
  let y = terrainHeight(x, z)
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2
    y = Math.min(y, terrainHeight(x + Math.cos(a) * PAD_HALF, z + Math.sin(a) * PAD_HALF))
  }
  flag.position.set(x, y, z)
  // Local +X is the fly end. Same yaw on both, so both cloths stream to the left.
  flag.rotation.y = finish.yaw
  flag.updateMatrixWorld()

  const q = flag.quaternion
  const body = flag.userData.body
  body.setTranslation({ x, y, z }, true)
  body.setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }, true)
}

export async function createFlag(scene, world, RAPIER) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const source = gltf.scene
  source.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = true
    o.receiveShadow = true
    if (o.material.map) o.material.map.anisotropy = 8
    if (o.name !== 'Flag') return
    // The waved cloth leaves the flat bounding box by about 0.35 m: pad it, and it can cull.
    padBounds(o.geometry, WAVE_PAD)
  })
  // Base, pole and rope are plain paints: one draw. The cloth keeps its own.
  mergeProp(source)

  const finish = GATES[0]
  const cloth = { map: checkerMap(), color: new THREE.Color(0xffffff), roughness: 0.84, metalness: 0 }
  // Negative bend sends the ripple the other way along the track from the previous yaw.
  const sailMaterial = flagClothMaterial(cloth, FLAG_X0, FLAG_W, -1)
  const flags = [source, source.clone(true)]
  flags.forEach((flag, i) => {
    const side = i === 0 ? SIDE : -SIDE
    flag.name = side > 0 ? 'FinishFlagRight' : 'FinishFlagLeft'
    flag.userData.placeable = true
    flag.getObjectByName('Flag').material = sailMaterial
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(PAD_HALF, PAD_H * 0.5, PAD_HALF)
        .setTranslation(0, PAD_H * 0.5, 0)
        .setFriction(0.8)
        .setCollisionGroups(WORLD_GROUPS),
      body,
    )
    world.createCollider(
      RAPIER.ColliderDesc.cylinder(POLE_H * 0.5, POLE_R)
        .setTranslation(0, POLE_H * 0.5, 0)
        .setFriction(0.6)
        .setCollisionGroups(WORLD_GROUPS),
      body,
    )
    flag.userData.body = body
    plant(flag, finish, side)
    scene.add(flag)
  })

  return {
    flags,
    update(dt) {
      advanceFlagWind(dt)
    },
  }
}

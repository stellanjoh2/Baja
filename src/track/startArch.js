// The start arch and its flags.
import * as THREE from 'three/webgpu'
import { GLTFLoader } from '../loaders.js'
import { WORLD_GROUPS } from '../vehicle.js'
import { dressSail } from '../flagWind.js'
import { mergeProp } from '../mergeProp.js'
import { placeYaw } from './math.js'
import { RUT_DEPTH } from './profile.js'
import { startPt } from './landform.js'
import { terrainHeight } from './terrain.js'

// Built by scripts/start_arch_blender.py. Arch feet sit on the berm, just below the paved centerline.
const ARCH_URL = '/models/start_arch.glb'
const ARCH_LIFT = 0.25 - RUT_DEPTH
const ARCH_FLAGS = [
  { design: 0, lateral: -13, fwd: -3 },
  { design: 1, lateral: -13.4, fwd: -5.4 },
  { design: 2, lateral: -13.8, fwd: -7.8 },
  { design: 2, lateral: 13, fwd: -3 },
  { design: 1, lateral: 13.4, fwd: -5.4 },
  { design: 0, lateral: 13.8, fwd: -7.8 },
]
// Poles shipped at 4.5 m. This lifts them beside the arch; the sail still clears the guy ropes.
const ARCH_FLAG_SCALE = 1.6
// Sail in the GLB: hoist at x = 0.03, free edge at 0.88. Same flat-XY layout as the US flag.
const SAIL_X0 = 0.03
const SAIL_W = 0.85
// The wind moves a sail at most ~0.35 m off its rest shape, in the sail's own units.
const SAIL_PAD = 0.5

function padBounds(geometry, pad) {
  geometry.computeBoundingSphere()
  geometry.boundingSphere.radius += pad
  geometry.computeBoundingBox()
  geometry.boundingBox.expandByScalar(pad)
}

// Keeps spectators out of the arch legs, guy ropes and flags. `pad` grows the box.
export function nearStartArch(x, z, pad = 0) {
  const dx = x - startPt.x
  const dz = z - startPt.z
  const fwd = dx * startPt.fx + dz * startPt.fz
  const lateral = dx * startPt.fz - dz * startPt.fx
  return fwd > -9.5 - pad && fwd < 6 + pad && Math.abs(lateral) < 16.5 + pad
}

export function fixedBox(world, RAPIER, obj, half, groups = WORLD_GROUPS, slick = false) {
  obj.updateMatrixWorld()
  const q = obj.quaternion
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  const desc = RAPIER.ColliderDesc.cuboid(...half)
  // A slick wall has no grip: a truck that rubs it slides along instead of being spun out.
  if (slick) desc.setFriction(0).setFrictionCombineRule(RAPIER.CoefficientCombineRule.Min).setRestitution(0)
  return world.createCollider(
    desc
      .setCollisionGroups(groups)
      .setTranslation(obj.position.x, obj.position.y, obj.position.z)
      .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
    body,
  )
}

export function buildStartArch(world, scene, RAPIER) {
  const baseY = terrainHeight(startPt.x, startPt.z) + ARCH_LIFT
  const probe = new THREE.Object3D()
  for (const sign of [-1, 1]) {
    placeYaw(probe, startPt.x, startPt.z, startPt.yaw, baseY + 3.6, sign * 8.75)
    probe.rotateZ(sign * 0.125)
    fixedBox(world, RAPIER, probe, [0.85, 3.6, 0.7])
    probe.rotation.set(0, 0, 0)
    placeYaw(probe, startPt.x, startPt.z, startPt.yaw, baseY + 0.2, sign * 9.2)
    fixedBox(world, RAPIER, probe, [1.28, 0.31, 0.8])
  }

  new GLTFLoader().loadAsync(ARCH_URL).then((gltf) => {
    const root = gltf.scene
    root.traverse((o) => {
      if (!o.isMesh) return
      o.castShadow = o.name !== 'Ropes'
      o.receiveShadow = true
      if (o.material.map) o.material.map.anisotropy = 8
    })
    const flags = [0, 1, 2].map((i) => root.getObjectByName(`Flag_${i}`))
    for (const flag of flags) {
      flag.removeFromParent()
      flag.scale.setScalar(ARCH_FLAG_SCALE)
      flag.traverse((o) => {
        if (!o.isMesh || !o.name.startsWith('FlagSail')) return
        dressSail(o, SAIL_X0, SAIL_W)
        // Padded for the wind, so a sail off screen is skipped like any other mesh.
        padBounds(o.geometry, SAIL_PAD)
        o.frustumCulled = true
      })
    }
    // Ballast and pegs share a paint; the arch cloth and the ropes keep their own draws.
    mergeProp(root)

    root.name = 'StartArch'
    root.userData.placeable = true
    placeYaw(root, startPt.x, startPt.z, startPt.yaw, baseY, 0)
    scene.add(root)

    // At the track's yaw the readable side of each sail faces the oncoming grid.
    const flagGroup = new THREE.Group()
    flagGroup.name = 'StartArchFlags'
    for (const spot of ARCH_FLAGS) {
      const flag = flags[spot.design].clone()
      const x = startPt.x + startPt.fx * spot.fwd + startPt.fz * spot.lateral
      const z = startPt.z + startPt.fz * spot.fwd - startPt.fx * spot.lateral
      flag.position.set(x, terrainHeight(x, z), z)
      flag.rotation.y = startPt.yaw
      flagGroup.add(flag)
    }
    // The six poles become one draw. Sails wave in their own space, so they stay apart.
    mergeProp(flagGroup, { keep: (o) => o.name.startsWith('FlagSail') })
    scene.add(flagGroup)
  })
}

import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { texture } from 'three/tsl'
import { terrainHeight, WATER_LEVEL } from './track.js'

// From scripts/beach_blender.py. Lounge chairs, umbrellas, a small bar, and the
// toon crowd in shorts: eight sunbathers, one wading, two floating. Each piece
// faces local +Z (the chairs' feet, the bar front, the wader's face, the swimmers' heads).
const MODEL_URL = '/models/beach_kit.glb'
const SCALE = 1.08
const UMBRELLA_SCALE = SCALE * 1.2
// Same response as the instanced crowd: palette at 75%, roughness 0.85, no metal,
// and only a 5% glow. The Sketchfab export ships emissive at 0.9 with default metal.
const NPC_BRIGHTNESS = 0.75
const NPC_ROUGHNESS = 0.85
const NPC_EMISSIVE = 0.05

// Sand shelf the road drops onto, east of the low straight and south of the lighthouse hill.
// Feet and faces point at the open water.
const SEA = { x: 214, z: 6 }
const SUN = { x: 0.559, z: 0.829 }

const TINTS = [0xe15a3a, 0xf0c14a, 0x2f9e8f]
// Same row as before the sea rose, slid up the beach onto sand that is still
// dry. Spaced so the larger canopies don't stack.
const CHAIRS = [
  { x: 176.2, z: 40.4 },
  { x: 179.7, z: 39.8 },
  { x: 180.4, z: 43.3 },
  { x: 183.9, z: 42.6 },
  { x: 186.9, z: 40.6 },
  { x: 187.6, z: 44.2 },
  { x: 190.6, z: 42.2 },
  { x: 194.7, z: 42.8 },
]
const BAR = { x: 175.6, z: 44.8 }
const WADER = { x: 186.6, z: 19.4 }
const SWIMMERS = [
  { x: 196.2, z: 16.8, name: 'SwimmerA', phase: 0.4 },
  { x: 198.4, z: 18.8, name: 'SwimmerB', phase: 2.3 },
]

function yawToward(x, z, target) {
  return Math.atan2(target.x - x, target.z - z)
}

function npcMaterial(source) {
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: NPC_ROUGHNESS, metalness: 0, side: source.side })
  mat.name = source.name
  if (source.map) source.map.anisotropy = 8
  const color = texture(source.map).rgb.mul(NPC_BRIGHTNESS)
  mat.colorNode = color
  mat.emissiveNode = color.mul(NPC_EMISSIVE)
  return mat
}

function prep(root) {
  let npc = null
  root.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = true
    o.receiveShadow = true
    const mats = Array.isArray(o.material) ? o.material : [o.material]
    const next = mats.map((mat) => {
      if (!mat?.name?.startsWith('base_material')) return mat
      npc ??= npcMaterial(mat)
      return npc
    })
    o.material = Array.isArray(o.material) ? next : next[0]
  })
}

function paintCanopy(root, color) {
  const canopy = root.getObjectByName('Canopy')
  if (!canopy) return
  canopy.material = canopy.material.clone()
  canopy.material.color.setHex(color)
}

// Pitch the chair so the foot end meets the sand instead of hanging over a bump.
function placeOnSand(obj, x, z, yaw) {
  const reach = 0.84 * SCALE
  const fx = Math.sin(yaw)
  const fz = Math.cos(yaw)
  const y = terrainHeight(x, z)
  const yFoot = terrainHeight(x + fx * reach, z + fz * reach)
  obj.rotation.order = 'YXZ'
  obj.rotation.y = yaw
  obj.rotation.x = Math.atan2(y - yFoot, reach)
  obj.position.set(x, y, z)
  obj.scale.setScalar(SCALE)
}

export async function createBeach(scene) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const source = gltf.scene
  prep(source)

  const swimmers = []
  for (const [i, spot] of CHAIRS.entries()) {
    const frame = i % 2 === 0 ? 'ChairAFrame' : 'ChairBFrame'
    const chair = source.getObjectByName(frame).clone(true)
    const yaw = yawToward(spot.x, spot.z, SEA) + ((i % 3) - 1) * 0.14
    chair.name = `BeachSunbed${i + 1}`
    chair.userData.placeable = true
    placeOnSand(chair, spot.x, spot.z, yaw)
    scene.add(chair)

    const umbrella = source.getObjectByName('Umbrella').clone(true)
    paintCanopy(umbrella, TINTS[i % TINTS.length])
    umbrella.name = `BeachUmbrella${i + 1}`
    umbrella.userData.placeable = true
    umbrella.scale.setScalar(UMBRELLA_SCALE)
    const ux = spot.x + SUN.x * 0.75
    const uz = spot.z + SUN.z * 0.75
    umbrella.position.set(ux, terrainHeight(ux, uz), uz)
    scene.add(umbrella)
  }

  const bar = source.getObjectByName('BeachBar').clone(true)
  bar.userData.placeable = true
  placeOnSand(bar, BAR.x, BAR.z, yawToward(BAR.x, BAR.z, SEA))
  scene.add(bar)

  const wader = source.getObjectByName('Wader').clone(true)
  wader.name = 'BeachWader'
  wader.userData.placeable = true
  wader.scale.setScalar(SCALE)
  wader.rotation.y = yawToward(WADER.x, WADER.z, SEA)
  wader.position.set(WADER.x, terrainHeight(WADER.x, WADER.z), WADER.z)
  scene.add(wader)

  for (const spot of SWIMMERS) {
    const swimmer = source.getObjectByName(spot.name).clone(true)
    swimmer.name = spot.name === 'SwimmerA' ? 'BeachSwimmerA' : 'BeachSwimmerB'
    swimmer.userData.placeable = true
    swimmer.userData.phase = spot.phase
    swimmer.scale.setScalar(SCALE)
    swimmer.rotation.y = yawToward(spot.x, spot.z, SEA) + (spot.phase - 1) * 0.15
    swimmer.position.set(spot.x, WATER_LEVEL, spot.z)
    scene.add(swimmer)
    swimmers.push(swimmer)
  }

  let time = 0
  return {
    update(dt) {
      time += dt
      for (const swimmer of swimmers) {
        swimmer.position.y = WATER_LEVEL + Math.sin(time * 1.5 + swimmer.userData.phase) * 0.07
      }
    },
  }
}

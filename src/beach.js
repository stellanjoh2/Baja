import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { texture } from 'three/tsl'
import { terrainHeight } from './track.js'
import { CREAM, ORANGE, TEAL, YELLOW } from './palette.js'
import { mergeProp } from './mergeProp.js'
import { dressWood } from './wood.js'

// From scripts/beach_blender.py. Lounge chairs, umbrellas, a small bar, and the
// toon crowd in shorts. The kit's wader is unused, and its two swimmers are only
// placed at the villa beachfront (beachfront.js). Each piece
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

export const TINTS = [ORANGE, TEAL, CREAM, YELLOW]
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

const KIT_COLORS = {
  BarAwning: ORANGE,
  BarCoolerLid: TEAL,
  ChairACloth: ORANGE,
  ChairBCloth: CREAM,
}

// beach_blender.py wrote its sRGB swatches into Blender's linear inputs, so the plain colours
// ship washed out. Read them back as sRGB; the cloth and paint come from the palette.
function kitPaint(mat) {
  if (!mat || mat.map || mat.userData.kitPaint) return mat
  mat.userData.kitPaint = true
  const { r, g, b } = mat.color
  if (mat.name in KIT_COLORS) mat.color.setHex(KIT_COLORS[mat.name])
  else mat.color.setRGB(r, g, b, THREE.SRGBColorSpace)
  return mat
}

export function prepBeachKit(root) {
  dressWood(root, { scale: SCALE })
  let npc = null
  root.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = true
    o.receiveShadow = true
    const mats = Array.isArray(o.material) ? o.material : [o.material]
    const next = mats.map((mat) => {
      if (!mat?.name?.startsWith('base_material')) return kitPaint(mat)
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
  prepBeachKit(source)

  for (const [i, spot] of CHAIRS.entries()) {
    const frame = i % 2 === 0 ? 'ChairAFrame' : 'ChairBFrame'
    const chair = source.getObjectByName(frame).clone(true)
    const yaw = yawToward(spot.x, spot.z, SEA) + ((i % 3) - 1) * 0.14
    chair.name = `BeachSunbed${i + 1}`
    chair.userData.placeable = true
    placeOnSand(chair, spot.x, spot.z, yaw)
    scene.add(mergeProp(chair))

    const umbrella = source.getObjectByName('Umbrella').clone(true)
    paintCanopy(umbrella, TINTS[i % TINTS.length])
    umbrella.name = `BeachUmbrella${i + 1}`
    umbrella.userData.placeable = true
    umbrella.scale.setScalar(UMBRELLA_SCALE)
    const ux = spot.x + SUN.x * 0.75
    const uz = spot.z + SUN.z * 0.75
    umbrella.position.set(ux, terrainHeight(ux, uz), uz)
    scene.add(mergeProp(umbrella))
  }

  const bar = source.getObjectByName('BeachBar').clone(true)
  bar.userData.placeable = true
  placeOnSand(bar, BAR.x, BAR.z, yawToward(BAR.x, BAR.z, SEA))
  scene.add(mergeProp(bar))
}

// The bridge deck shader: asphalt with the approach sand blown onto it.
import * as THREE from 'three/webgpu'
import {
  abs,
  clamp as clampNode,
  dot,
  float,
  max,
  min,
  mix,
  normalMap,
  positionWorld,
  smoothstep as smoothstepNode,
  texture,
  uv,
  vec2,
  vec3,
} from 'three/tsl'
import { pointAtS } from './centerline.js'
import { BRIDGE_END, BRIDGE_INNER, DECK_SAND, LAP_IN } from './bridges.js'
import { groundTint } from './surface.js'
import {
  amplifyNormal,
  ASPHALT_NORMAL,
  ASPHALT_SHEEN,
  asphaltCoat,
  asphaltGloss,
  asphaltRoughness,
} from './asphalt.js'
import { GROUND_LAYERS } from './groundCover.js'
import { loadGroundTexture } from './groundTextures.js'

// Deck asphalt with the approach sand blown onto it: full cover at each end so it meets the ground
// without a seam, frayed tongues reaching well in, and a faint drift along the parapets.
// Deck UVs (bridge_blender.py): u spans parapet to parapet, v is 1 at the center and one deck width per unit.
export function bridgeDeckMaterial(src, bridge) {
  const luma = vec3(0.2126, 0.7152, 0.0722)
  const width = 2 * BRIDGE_INNER
  const st = uv()
  const fromEnd = float(BRIDGE_END).sub(abs(float(1).sub(st.y)).mul(width))
  const fromWall = min(st.x, float(1).sub(st.x)).mul(width)
  const lateral = abs(st.x.sub(0.5)).mul(width)

  const world = positionWorld.xz
  const [sand, clean] = [GROUND_LAYERS[2], GROUND_LAYERS[3]].map((layer) => {
    const at = world.div(layer.tile)
    const color = texture(loadGroundTexture(`${layer.name}_color`, true), at).rgb
    return {
      color: color.mul(vec3(...layer.tint)),
      normal: texture(loadGroundTexture(`${layer.name}_normal`, false), at).rgb,
      rough: texture(loadGroundTexture(`${layer.name}_rough`, false), at).r,
      height: dot(color, luma).sub(layer.mean).div(layer.std),
    }
  })
  // Same split as groundLayers: clean sand down the middle, coarser sand toward the edges.
  const line = float(1).sub(smoothstepNode(0.8, 4.4, lateral))
  const ends = [-1, 1].map((e) => pointAtS(bridge.pt.s + e * BRIDGE_END))
  const tint = [0, 1, 2].map((c) => ends.reduce((a, p) => a + groundTint(p.x, p.z, bridge.h)[c], 0) / ends.length)
  const macroUv = vec2(world.x.mul(0.8).add(world.y.mul(0.6)), world.y.mul(0.8).sub(world.x.mul(0.6))).div(61)
  const desert = loadGroundTexture('desert_color', true)
  const macro = dot(texture(desert, macroUv).rgb, luma).div(0.111)
  const sandColor = mix(sand.color, clean.color, line).mul(vec3(...tint)).mul(mix(float(1), macro, 0.3))

  // Broad lobes from a coarse, blurred desert lookup push the sand in and out; its own grain frays the rim a little.
  const lobes = dot(texture(desert, world.div(17)).level(4).rgb, luma).div(0.111).sub(1)
  const grain = mix(sand.height, clean.height, line)
  // A second, finer set of lobes keeps the rim from reading as a straight line across the road.
  const fingers = dot(texture(desert, world.div(5.3)).level(4).rgb, luma).div(0.111).sub(1)
  const reach = fromEnd.sub(DECK_SAND).add(lobes.mul(-5)).add(fingers.mul(-3.5)).add(grain.mul(0.35))
  // The ground laps over the deck's last meters, so those stay sand whatever the lobes do.
  const lap = float(1).sub(smoothstepNode(LAP_IN + 0.5, LAP_IN + 1.8, fromEnd.add(grain.mul(0.15))))
  const tongue = max(float(1).sub(smoothstepNode(-1, 9, reach)), lap)
  const dust = float(1).sub(smoothstepNode(4, 17, reach)).mul(0.2)
  const drift = float(1).sub(smoothstepNode(0, 2, fromWall.add(lobes.mul(-0.9)).add(grain.mul(0.08)))).mul(0.45)
  const cover = clampNode(max(max(tongue, dust), drift), 0, 1)

  const deckRough = texture(src.roughnessMap).g.mul(src.roughness)
  const material = new THREE.MeshPhysicalNodeMaterial({ metalness: 0, side: src.side })
  material.name = src.name
  material.colorNode = mix(texture(src.map).rgb.mul(src.color), sandColor, cover)
  material.normalNode = normalMap(
    mix(
      amplifyNormal(texture(src.normalMap).rgb, ASPHALT_NORMAL),
      mix(sand.normal, clean.normal, line),
      cover,
    ),
    vec2(src.normalScale.x, src.normalScale.y),
  )
  material.roughnessNode = mix(
    asphaltRoughness(deckRough),
    mix(sand.rough, clean.rough, line).mul(0.15).add(0.83),
    cover,
  )
  material.clearcoatNode = asphaltCoat(float(1).sub(cover).mul(asphaltGloss(deckRough)))
  material.clearcoatRoughnessNode = float(ASPHALT_SHEEN)
  return material
}

// The ground shader.
import * as THREE from 'three/webgpu'
import {
  abs,
  attribute,
  clamp as clampNode,
  cross,
  dFdx,
  dFdy,
  dot,
  float,
  Fn,
  fract,
  If,
  Loop,
  max,
  min,
  mix,
  normalize,
  normalMap,
  positionWorld,
  sign,
  sin,
  smoothstep as smoothstepNode,
  sqrt,
  texture,
  uv,
  vec2,
  vec3,
} from 'three/tsl'
import { GROUND } from './groundMesh.js'
import {
  amplifyNormal,
  ASPHALT_GAIN,
  ASPHALT_NORMAL,
  ASPHALT_SHEEN,
  asphaltCoat,
  asphaltGloss,
  asphaltRoughness,
} from './asphalt.js'
import {
  FOREST_PATCHES,
  forestAxisNodes,
  forestSpotNodes,
  GRASS,
  GRASS_FADE,
  GRASS_WEIGHT,
  GRAVEL,
  GROUND_LAYERS,
  LAWN_COLS,
  LAWN_FAR,
  LAWN_ROWS,
  lawnNode,
  ROAD_GRAVEL,
  ROAD_GRAVEL_EDGE,
  ROAD_GRAVEL_WEIGHT,
  WEAR,
  WEAR_WEIGHT,
  WORLD_GRAVEL_EDGE,
  WORLD_GRAVEL_WEIGHT,
} from './groundCover.js'
import { decodePackedNormal, loadGroundTexture } from './groundTextures.js'
import { setFresnelShare } from '../seaLight.js'
import { LEDGE_SAND, ROCK_FRESNEL, rockAt, wetNode } from './cliffRock.js'
import { WATER_LEVEL } from './terrain.js'

// Seen from straight above, a texture smears down a steep bank. Where the ground is steeper than
// SLOPE (cosines: none of it to all of it) it is projected from the side as well, along world x and
// z, mixed by which way the bank faces. Same textures, and the extra reads only run on steep pixels.
const SLOPE = [0.86, 0.68]
// The same for the drawn face itself. Vertex normals are shared, so flat sand beside a drop (the
// laps over the bridge decks) counts as steep by them alone, and would smear along the ground.
const SLOPE_FACE = [0.97, 0.9]

// Ground normal from the vertices, as it was before levelMouthNormals.
function slopeNormal() {
  const flat = attribute('wear', 'vec3').yz
  return vec3(flat.x, sqrt(max(float(1).sub(dot(flat, flat)), 0)), flat.y)
}

// `read(at, dx, dy, axis, normal)` samples one side projection, at in meters. Gradients come from outside the
// branch, where derivatives are not allowed. weight skips layers that are not painted here.
function onSlope(flat, weight, read) {
  return Fn(() => {
    const out = flat.toVar()
    const n = normalize(slopeNormal()).toVar()
    const p = positionWorld.toVar()
    const dx = dFdx(positionWorld).toVar()
    const dy = dFdy(positionWorld).toVar()
    const face = abs(normalize(cross(dx, dy)).y)
    const side = float(1)
      .sub(smoothstepNode(SLOPE[1], SLOPE[0], n.y))
      .mul(float(1).sub(smoothstepNode(SLOPE_FACE[1], SLOPE_FACE[0], face)))
      .toVar()
    If(side.greaterThan(0.004).and(weight.greaterThan(0.004)), () => {
      const x4 = n.x.pow2().pow2()
      const z4 = n.z.pow2().pow2()
      const alongX = read(p.zy, dx.zy, dy.zy, 'x', n)
      const alongZ = read(p.xy, dx.xy, dy.xy, 'z', n)
      out.assign(mix(out, mix(alongZ, alongX, x4.div(max(x4.add(z4), 1e-5))), side))
    })
    return out
  })()
}

function slopeColor(tex, flat, tile, weight) {
  return onSlope(flat, weight, (at, dx, dy) => texture(tex, at.div(tile)).grad(dx.div(tile), dy.div(tile)).rgb)
}

// Packed normal and roughness. The bump is turned from the side plane into the ground's own
// tangent frame (u along x, v along z), so the light falls on it the right way round.
function slopeNr(tex, flat, tile, weight) {
  return onSlope(flat, weight, (at, dx, dy, axis, n) => {
    const nr = texture(tex, at.div(tile)).grad(dx.div(tile), dy.div(tile)).rgb
    const bump = nr.rg.mul(2).sub(1)
    const offset = axis === 'x' ? vec3(0, bump.y, bump.x) : vec3(bump.x, bump.y, 0)
    const tangent = normalize(vec3(1, 0, 0).sub(n.mul(n.x)))
    const bitangent = cross(tangent, n)
    return vec3(vec2(dot(offset, tangent), dot(offset, bitangent)).mul(0.5).add(0.5), nr.b)
  })
}

// Half `slot` of the two-tile patch atlas. Repeat is done by hand, so the mip level
// comes from the unwrapped coordinate; a half-texel inset keeps bilinear off the seam.
function sampleAtlas(at, slot, dx = null, dy = null) {
  const inset = 0.5 / 256 // the atlas is 256 px wide (scripts/shrink_textures.py)
  const u = fract(at.x).mul(0.5 - 2 * inset).add(slot * 0.5 + inset)
  const half = vec2(0.5, 1)
  const scaled = at.mul(half)
  return texture(loadGroundTexture('patch_atlas_color', true), vec2(u, fract(at.y))).grad(
    dx ? dx.mul(half) : dFdx(scaled),
    dy ? dy.mul(half) : dFdy(scaled),
  )
}

// With `slope`, the weight of the ground it can lie on, the color follows steep banks too.
function samplePacked(world, spec, luma, slope = null) {
  const at = world.div(spec.tile)
  const map = spec.atlas === undefined ? loadGroundTexture(`${spec.name}_color`, true) : null
  let color = (map ? texture(map, at) : sampleAtlas(at, spec.atlas)).rgb
  if (slope) {
    color = map
      ? slopeColor(map, color, spec.tile, slope)
      : onSlope(color, slope, (p, dx, dy) => sampleAtlas(p.div(spec.tile), spec.atlas, dx.div(spec.tile), dy.div(spec.tile)).rgb)
  }
  const sample = {
    color: color.mul(vec3(...spec.tint)),
    height: dot(color, luma).sub(spec.mean).div(spec.std).mul(0.02),
  }
  if (spec.packed) {
    const nr = texture(loadGroundTexture(`${spec.name}_nr`, false), at).rgb
    sample.normal = amplifyNormal(decodePackedNormal(nr), spec.normal)
    sample.rough = nr.b.mul(spec.roughScale).add(spec.roughBias)
  } else {
    sample.rough = float(spec.roughBias)
  }
  return sample
}

// Where asphalt gives way to sand, meters: from all sand to all asphalt. At the ends of a paved stretch, measured
// from its end, and along its sides, from its edge line. Long on purpose, so no border shows.
const ASPHALT_END = [-7, 15]
const ASPHALT_SIDE = [-1, 5]
// Mip of the lookup that bends the rims: broad lobes only. Its fine detail would cut hard notches into a soft blend.
const LOBE_MIP = 4

// Same deep height cutoff as the layer blend. The patch opens a region; the grain
// frays the mix so stones and the ground underneath trade off instead of a hard edge.
function fray(patch, over, under, soften = 0.6) {
  const a = patch.add(over)
  const b = float(1).sub(patch).add(under)
  const cut = max(a, b).sub(soften)
  const g = max(a.sub(cut), 0)
  const o = max(b.sub(cut), 0)
  return g.div(g.add(o))
}

function worldGravelPatch(world, lobes) {
  const blob = sin(world.x.mul(0.041)).mul(sin(world.y.mul(0.033).add(1.7))).add(lobes.mul(0.18))
  return smoothstepNode(WORLD_GRAVEL_EDGE[0], WORLD_GRAVEL_EDGE[1], blob)
}

function roadGravelPatch(world, lobes) {
  const sec = sin(world.x.mul(0.031).add(world.y.mul(0.017))).mul(0.5).add(0.5)
  return smoothstepNode(ROAD_GRAVEL_EDGE[0], ROAD_GRAVEL_EDGE[1], sec.add(lobes.mul(0.12)))
}

// Same falloff as forestGrassMask. Stands only cover desert and dirt, yards cover sand too.
const forestCover = Fn(([world, soil], builder) => {
  const radius = builder.renderer.backend.isWebGPUBackend ? lawnFromGrid(world) : lawnFromPatches(world)
  const cover = vec2(1).sub(smoothstepNode(GRASS_FADE[0], GRASS_FADE[1], radius))
  return max(cover.x.mul(soil), cover.y)
})

// Smallest squared radius over the stands (x) and the yards (y), bilinear from setForestPatches' grid.
function lawnFromGrid(world) {
  const at = clampNode(world.sub(vec2(GROUND.x0, GROUND.z0)), vec2(0), vec2(LAWN_COLS - 1.001, LAWN_ROWS - 1.001))
  const cell = at.floor()
  const f = at.sub(cell)
  const index = cell.y.mul(LAWN_COLS).add(cell.x).toInt().toVar()
  const near = mix(lawnNode.element(index), lawnNode.element(index.add(1)), f.x)
  const next = mix(lawnNode.element(index.add(LAWN_COLS)), lawnNode.element(index.add(LAWN_COLS + 1)), f.x)
  return mix(near, next, f.y)
}

// The same, from every patch. Empty slots have radius 0 and are skipped.
function lawnFromPatches(world) {
  const radius = vec2(LAWN_FAR).toVar()
  Loop(FOREST_PATCHES, ({ i }) => {
    const spot = forestSpotNodes.element(i)
    const axis = forestAxisNodes.element(i)
    const d = world.sub(spot.xy)
    const along = dot(d, axis.xy).div(max(abs(spot.z), 1e-3))
    const across = dot(d, axis.zw).div(max(spot.w, 1e-3))
    const r = along.mul(along).add(across.mul(across))
    radius.x.assign(min(radius.x, spot.z.greaterThan(0.5).select(r, LAWN_FAR)))
    radius.y.assign(min(radius.y, spot.z.lessThan(-0.5).select(r, LAWN_FAR)))
  })
  return radius
}

// Cosines: all rock at the first, none at the second. Gentler than SLOPE, since these banks lie at about 35 degrees.
const ROCKY = [0.83, 0.925]

// Lays the cliff rock over the soil. Joints and hollows give way to sand first, so the rim is broken by whole blocks.
function rockOver(soil, lobes, grassAmt) {
  const n = normalize(slopeNormal()).toVar()
  // The drawn triangle's own normal. Where a wall turns or meets flat ground the shared vertex normals point well
  // off it, and rock laid on by them alone smears.
  const drawn = normalize(cross(dFdx(positionWorld), dFdy(positionWorld)))
  const face = drawn.mul(sign(drawn.y)).toVar()
  const rock = rockAt(normalize(n.add(face.mul(2))), 1.5)
  const deep = smoothstepNode(-3, -1.2, positionWorld.y.sub(WATER_LEVEL))
  const steep = float(1).sub(smoothstepNode(ROCKY[0], ROCKY[1], mix(n.y, face.y, 0.6))).mul(attribute('cliff', 'float')).mul(deep)
  const cover = smoothstepNode(0.4, 0.56, steep.add(rock.height.sub(0.6).mul(0.45)).add(lobes.mul(0.16)))
    .mul(smoothstepNode(0, 0.12, steep))
    // Grass holds on to a slope, not to a face.
    .mul(float(1).sub(grassAmt.mul(0.8).mul(float(1).sub(smoothstepNode(0.5, 0.9, steep)))))
    .toVar()
  const wet = wetNode(rock.height)
  // Sand settles on the blocks' tops.
  const ledge = smoothstepNode(0.42, 0.8, rock.bump.y).mul(0.5)
  const tangent = normalize(vec3(1, 0, 0).sub(n.mul(n.x)))
  const bent = normalize(vec3(dot(rock.bump, tangent), dot(rock.bump, cross(tangent, n)), 1)).mul(0.5).add(0.5)
  return {
    color: mix(soil.color, mix(rock.color, LEDGE_SAND, ledge).mul(mix(1, 0.5, wet)), cover),
    normal: mix(soil.normal, bent, cover),
    rough: mix(soil.rough, mix(0.95, 0.55, wet), cover),
    cover,
  }
}

// rocky: the ground of the cliffs. It has no asphalt, whose three textures make room for the rock's two (all 16
// are taken otherwise), and whose `road` attribute makes room for `cliff` (cliffMap.js).
function groundMaterial(rocky = false) {
  const luma = vec3(0.2126, 0.7152, 0.0722)
  const weights = attribute('layers', 'vec4')
  const world = uv()
  const painted = [weights.x, weights.y, weights.z, weights.w]
  const samples = GROUND_LAYERS.map((layer, i) => {
    const at = world.div(layer.tile)
    const colorMap = loadGroundTexture(`${layer.name}_color`, true)
    const nrMap = loadGroundTexture(`${layer.name}_nr`, false)
    const color = slopeColor(colorMap, texture(colorMap, at).rgb, layer.tile, painted[i])
    const nr = slopeNr(nrMap, texture(nrMap, at).rgb, layer.tile, painted[i])
    return {
      color: color.mul(vec3(...layer.tint)),
      normal: decodePackedNormal(nr),
      rough: nr.b,
      height: dot(color, luma).sub(layer.mean).div(layer.std).mul(0.02),
    }
  })

  // Soft mix: vertex weights do most of the work so bands fade; a deep height
  // cutoff only slightly frays the seam instead of hard-cutting materials.
  const b = painted.map((w, i) => w.add(samples[i].height))
  const cut = b.reduce((a, v) => max(a, v)).sub(0.72)
  const c = b.map((v) => max(v.sub(cut), 0))
  const sum = c.reduce((a, v) => a.add(v))
  const w = c.map((v) => v.div(sum))
  const blend = (key) => samples.map((s, i) => s[key].mul(w[i])).reduce((a, v) => a.add(v))

  // Low-frequency brightness from a rotated, stretched desert lookup breaks up tiling.
  const desert = loadGroundTexture('desert_color', true)
  const macroUv = vec2(world.x.mul(0.8).add(world.y.mul(0.6)), world.y.mul(0.8).sub(world.x.mul(0.6))).div(61)
  const macro = dot(texture(desert, macroUv).rgb, luma).div(0.111)
  const variation = mix(float(1), macro, 0.3)

  // Finish-stretch asphalt under blown sand, as on the bridge deck: long frayed tongues from each
  // end, sand drifting over the edge lines, and a faint dust haze further in.
  const road = attribute('road', 'vec4')
  const roadUv = road.xy
  const asphaltNr = texture(loadGroundTexture('asphalt_nr', false), roadUv).rgb
  const asphaltRoughSample = asphaltNr.b
  const asphaltColor = texture(loadGroundTexture('asphalt_color', true), roadUv).rgb
  const asphalt = {
    color: asphaltColor.mul(ASPHALT_GAIN),
    normal: amplifyNormal(decodePackedNormal(asphaltNr), ASPHALT_NORMAL),
    rough: asphaltRoughness(asphaltRoughSample),
    gloss: asphaltGloss(asphaltRoughSample),
    height: dot(asphaltColor, luma).sub(0.0625).div(0.0165).mul(0.02),
  }
  const lobes = dot(texture(desert, world.div(17)).rgb, luma).div(0.111).sub(1)
  const broad = dot(texture(desert, world.div(17)).level(LOBE_MIP).rgb, luma).div(0.111).sub(1)
  const grain = blend('height').div(0.02)
  const endReach = road.z.add(broad.mul(-5.5)).add(grain.mul(0.35))
  const sideReach = road.w.add(broad.mul(-2.8)).add(grain.mul(0.1))
  const tongue = float(1).sub(smoothstepNode(ASPHALT_END[0], ASPHALT_END[1], endReach))
  const drift = float(1).sub(smoothstepNode(ASPHALT_SIDE[0], ASPHALT_SIDE[1], sideReach))
  const dust = float(1).sub(smoothstepNode(3, 16, min(endReach, sideReach))).mul(0.22)
  const cover = max(float(1).sub(float(1).sub(tongue).mul(float(1).sub(drift))), dust)
  // Both fades meet by multiplying, so the corners are soft too. Well past the edge line sand always wins.
  const paved = rocky ? float(0) : float(1).sub(cover).mul(smoothstepNode(-1.2, 1.2, road.w)).mul(smoothstepNode(-12, -5, road.z))

  const soil = w[0].add(w[1])
  const gravel = samplePacked(world, GRAVEL, luma, soil)
  const worn = samplePacked(world, WEAR, luma)
  const grass = samplePacked(world, GRASS, luma, soil)
  const roadRocks = samplePacked(world, ROAD_GRAVEL, luma)
  // Sharpen the soft vertex ramp a little around half weight; broad lobes and the stripe's own
  // grain push the rim in and out so it does not trace the ground grid.
  const wearRamp = attribute('wear', 'vec3').x
  const wearEdge = smoothstepNode(0.15, 0.85, wearRamp.add(broad.mul(0.3)).add(worn.height.mul(3)))
    .mul(smoothstepNode(0, 0.2, wearRamp))
  const wearAmt = fray(
    wearEdge.mul(float(1).sub(paved)).mul(WEAR_WEIGHT),
    worn.height,
    blend('height'),
    0.7,
  )
  const gravelAmt = fray(
    // None on the deep sea floor: a patch would end in a straight line where the mesh does.
    worldGravelPatch(world, broad).mul(soil).mul(float(1).sub(paved)).mul(smoothstepNode(-12, -4, positionWorld.y)).mul(WORLD_GRAVEL_WEIGHT),
    gravel.height,
    blend('height'),
  )
  const grassAmt = fray(
    forestCover(world, soil).mul(float(1).sub(paved)).mul(GRASS_WEIGHT),
    grass.height,
    blend('height'),
    0.525,
  )
  const roadAmt = fray(
    roadGravelPatch(world, broad).mul(paved).mul(ROAD_GRAVEL_WEIGHT),
    roadRocks.height,
    asphalt.height,
  )
  const soilColor = mix(mix(mix(blend('color'), worn.color, wearAmt), gravel.color, gravelAmt), grass.color, grassAmt)
  const soilNormal = blend('normal')
  const baseRough = mix(blend('rough').mul(0.15).add(0.83), worn.rough, wearAmt)
  const soilRough = mix(mix(baseRough, gravel.rough, gravelAmt), grass.rough, grassAmt)

  if (rocky) {
    const tint = attribute('color', 'vec3').mul(variation)
    const ground = rockOver({ color: soilColor.mul(tint), normal: soilNormal, rough: soilRough }, lobes, grassAmt)
    const material = new THREE.MeshPhysicalNodeMaterial({ metalness: 0 })
    material.colorNode = ground.color
    material.normalNode = normalMap(ground.normal)
    material.roughnessNode = ground.rough
    setFresnelShare(material, mix(float(1).sub(grassAmt), ROCK_FRESNEL, ground.cover))
    return material
  }

  const material = new THREE.MeshPhysicalNodeMaterial({ metalness: 0 })
  material.colorNode = mix(mix(soilColor, asphalt.color, paved), roadRocks.color, roadAmt)
    .mul(attribute('color', 'vec3'))
    .mul(variation)
  material.normalNode = normalMap(mix(soilNormal, asphalt.normal, paved))
  material.roughnessNode = mix(mix(soilRough, asphalt.rough, paved), roadRocks.rough, roadAmt)
  material.clearcoatNode = asphaltCoat(paved.mul(asphalt.gloss).mul(float(1).sub(roadAmt)))
  material.clearcoatRoughnessNode = float(ASPHALT_SHEEN)
  // The painted lawn takes no Fresnel, like the tufts on it (grass.js).
  setFresnelShare(material, float(1).sub(grassAmt))
  return material
}

let sharedTerrain = null
export function terrainMaterial() {
  if (!sharedTerrain) sharedTerrain = groundMaterial()
  return sharedTerrain
}

export const rockyTerrainMaterial = () => groundMaterial(true)

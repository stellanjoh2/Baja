// Gravel, wear and grass on top of the soil, and the ground colour the rest of the game reads.
import * as THREE from 'three/webgpu'
import { storage, uniformArray } from 'three/tsl'
import { clamp, lerp, smoothstep } from './math.js'
import { closest } from './nearest.js'
import { paveInside } from './paddockGround.js'
import { heightFrom } from './terrain.js'
import { turnWear } from './racingLine.js'
import { groundLayers, groundTint } from './surface.js'
import { GROUND } from './groundMesh.js'
import { ASPHALT_AVG, ASPHALT_GAIN } from './asphalt.js'
import { assetUrl } from '../assetUrl.js'

// ambientCG CC0 sets, 512 px. tile: meters per repeat. tint: linear multiplier
// that brings the sources into one palette. mean/std: linear luminance of the
// color map, used to normalize the height blend. avg: mean linear color of the map.
export const GROUND_LAYERS = [
  { name: 'desert', tile: 11.5, tint: [1.1, 1.3, 1.55], mean: 0.111, std: 0.037, avg: [0.2004, 0.0909, 0.0405] },
  { name: 'dirt', tile: 8, tint: [1.0, 0.9, 0.84], mean: 0.186, std: 0.01, avg: [0.2518, 0.1734, 0.1194] },
  { name: 'sand', tile: 7.5, tint: [0.56, 0.47, 0.44], mean: 0.492, std: 0.021, avg: [0.6005, 0.4792, 0.2942] },
  { name: 'cleansand', tile: 4, tint: [0.78, 0.75, 0.78], mean: 0.342, std: 0.067, avg: [0.4648, 0.3219, 0.1766] },
]

// ambientCG CC0 extras, masked in as soft patches rather than new ground bands.
// Ground062S (gravel) breaks up desert and dirt. Gravel036S (roadgravel) breaks up
// some asphalt stretches. Edge thresholds match worldGravelMask / roadGravelMask.
export const GRAVEL = {
  name: 'gravel',
  tile: 4.2,
  tint: [0.78, 0.68, 0.55],
  mean: 0.2803,
  std: 0.0339,
  avg: [0.3709, 0.2668, 0.1472],
  // Color only. The packed normal would push the ground shader over WebGPU's
  // 16 sampled textures, and the pebble color is what breaks up the soil.
  packed: false,
  atlas: 0,
  roughBias: 0.9,
}
export const ROAD_GRAVEL = {
  name: 'roadgravel',
  tile: 5.2,
  tint: [0.85, 0.8, 0.72],
  mean: 0.2366,
  std: 0.0332,
  avg: [0.257, 0.2356, 0.1863],
  // Color only. Grass took the last sampled-texture slot; the pebbles still break up the asphalt.
  packed: false,
  roughBias: 0.76,
}
// Ground089, packed hard-pan sand: the line cars wear into the inside of turns (turnWear).
// Tinted about 30% darker than the sand down the middle, so the line reads at speed.
export const WEAR = {
  name: 'wear',
  tile: 3.6,
  tint: [0.44, 0.46, 0.66],
  mean: 0.3549,
  std: 0.0337,
  avg: [0.5343, 0.325, 0.1225],
  packed: false,
  // Shares patch_atlas_color.jpg with the gravel (scripts/pack_patch_atlas.py): a 17th
  // texture would break the ground shader, and smaller maps would not free a slot.
  atlas: 1,
  roughBias: 0.86,
}
export const WEAR_WEIGHT = 0.95
export const WORLD_GRAVEL_EDGE = [0.35, 0.75]
export const ROAD_GRAVEL_EDGE = [0.88, 0.97]
export const WORLD_GRAVEL_WEIGHT = 0.62
export const ROAD_GRAVEL_WEIGHT = 0.7
// Grass007, warmed so the lawn scan sits in the desert palette and still reads greener than the dirt.
// Color only, same as the gravel patch: a normal map would be a 17th texture sample.
export const GRASS = {
  name: 'grass',
  tile: 2.8,
  tint: [1.65, 0.82, 1.9],
  mean: 0.1816,
  std: 0.0458,
  avg: [0.1198, 0.216, 0.0233],
  packed: false,
  roughBias: 0.92,
}
export const GRASS_WEIGHT = 0.72
// Squared-radius band. 1.5× the old feather, measured in meters, so the edge is 50% softer.
// Below the first value the grass is solid; plants are kept inside that.
export const GRASS_FADE = [0.46, 1.13]
// One ellipse per foliage stand or yard. Empty slots stay at radius 0.
// A negative along-radius is a yard: grass covers the sand pad, not only desert and dirt.
export const FOREST_PATCHES = 96
let forestList = []

// The patches never move, so the shader reads them from a 1 m grid instead of testing all of them
// per pixel. Each cell holds the smallest squared radius over the stands (x) and over the yards (y).
// The radius is stored rather than the cover: it is smooth, so it interpolates without softening
// the edge. A storage buffer, because the ground already uses all 16 texture slots. WebGL2 has no
// storage buffers, so there the shader still loops over the patches themselves.
export const LAWN_FAR = 4
export const LAWN_COLS = GROUND.x1 - GROUND.x0 + 1
export const LAWN_ROWS = GROUND.z1 - GROUND.z0 + 1
const lawnGrid = new THREE.StorageBufferAttribute(new Float32Array(LAWN_COLS * LAWN_ROWS * 2).fill(LAWN_FAR), 2)
export const lawnNode = storage(lawnGrid, 'vec2', LAWN_COLS * LAWN_ROWS).toReadOnly()
const forestSpots = Array.from({ length: FOREST_PATCHES }, () => new THREE.Vector4())
const forestAxes = Array.from({ length: FOREST_PATCHES }, () => new THREE.Vector4())
export const forestSpotNodes = uniformArray(forestSpots, 'vec4')
export const forestAxisNodes = uniformArray(forestAxes, 'vec4')

// Squared distance from a patch's center, 1 on its ellipse.
function patchRadius(p, x, z) {
  const dx = x - p.x
  const dz = z - p.z
  return ((dx * p.fx + dz * p.fz) / p.a) ** 2 + ((dx * p.lx + dz * p.lz) / p.b) ** 2
}

export function setForestPatches(patches) {
  forestList = patches.slice(0, FOREST_PATCHES).filter((p) => Math.abs(p.a) > 0.5)
  for (let i = 0; i < FOREST_PATCHES; i++) {
    const p = forestList[i]
    forestSpots[i].set(p?.x ?? 0, p?.z ?? 0, p?.a ?? 0, p?.b ?? 0)
    forestAxes[i].set(p?.fx ?? 0, p?.fz ?? 0, p?.lx ?? 0, p?.lz ?? 0)
  }
  const cells = lawnGrid.array.fill(LAWN_FAR)
  for (const p of forestList) {
    const reach = Math.max(Math.abs(p.a), p.b) * Math.sqrt(LAWN_FAR)
    const i0 = Math.max(0, Math.ceil(p.x - reach - GROUND.x0))
    const i1 = Math.min(LAWN_COLS - 1, Math.floor(p.x + reach - GROUND.x0))
    const j0 = Math.max(0, Math.ceil(p.z - reach - GROUND.z0))
    const j1 = Math.min(LAWN_ROWS - 1, Math.floor(p.z + reach - GROUND.z0))
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const at = (j * LAWN_COLS + i) * 2 + (p.a < 0 ? 1 : 0)
        cells[at] = Math.min(cells[at], patchRadius(p, GROUND.x0 + i, GROUND.z0 + j))
      }
    }
  }
  lawnGrid.needsUpdate = true
}

function worldGravelMask(x, z) {
  const blob = Math.sin(x * 0.041) * Math.sin(z * 0.033 + 1.7)
  const [a, b] = WORLD_GRAVEL_EDGE
  return smoothstep((blob - a) / (b - a))
}

function roadGravelMask(x, z) {
  const sec = Math.sin(x * 0.031 + z * 0.017) * 0.5 + 0.5
  const [a, b] = ROAD_GRAVEL_EDGE
  return smoothstep((sec - a) / (b - a))
}

// 1 inside a foliage or yard ellipse, falling off across the outer half. Matches forestCover.
// Yards (negative along-radius) paint sand too. Other stands stay on desert and dirt.
function forestGrassMask(x, z, soil) {
  let cover = 0
  for (const p of forestList) {
    const d = patchRadius(p, x, z)
    const m = (1 - smoothstep((d - GRASS_FADE[0]) / (GRASS_FADE[1] - GRASS_FADE[0]))) * (p.a < 0 ? 1 : soil)
    if (m > cover) cover = m
  }
  return cover
}

// How much lawn covers the ground at a point, 0..1.
export function grassCover(x, z) {
  const q = closest(x, z)
  const w = groundLayers(x, z, q, heightFrom(x, z, q, false))
  return forestGrassMask(x, z, w[0] + w[1])
}

// CPU copy of desert_color's linear luminance, for the shader's macro brightness term.
const macroLuma = { data: null, width: 0, height: 0 }
if (typeof Image !== 'undefined') {
  const img = new Image()
  img.onload = () => {
    const canvas = document.createElement('canvas')
    canvas.width = img.width
    canvas.height = img.height
    const g = canvas.getContext('2d', { willReadFrequently: true })
    g.drawImage(img, 0, 0)
    const px = g.getImageData(0, 0, img.width, img.height).data
    const toLinear = (v) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)
    const lut = Float32Array.from({ length: 256 }, (_, i) => toLinear(i / 255))
    const data = new Float32Array(img.width * img.height)
    for (let i = 0; i < data.length; i++) {
      data[i] = 0.2126 * lut[px[i * 4]] + 0.7152 * lut[px[i * 4 + 1]] + 0.0722 * lut[px[i * 4 + 2]]
    }
    Object.assign(macroLuma, { data, width: img.width, height: img.height })
  }
  img.src = assetUrl('/textures/ground/desert_color.jpg')
}

// Same as groundMaterial's `variation`: bilinear, repeat-wrapped, flipY like TextureLoader.
function macroVariation(x, z) {
  const { data, width, height } = macroLuma
  if (!data) return 1
  const u = (x * 0.8 + z * 0.6) / 61
  const v = (z * 0.8 - x * 0.6) / 61
  const fx = (u - Math.floor(u)) * width - 0.5
  const fy = (1 - (v - Math.floor(v))) * height - 0.5
  const x0 = Math.floor(fx)
  const y0 = Math.floor(fy)
  const tx = fx - x0
  const ty = fy - y0
  const at = (i, j) => data[(((j % height) + height) % height) * width + (((i % width) + width) % width)]
  const top = at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx
  const bottom = at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx
  const macro = (top * (1 - ty) + bottom * ty) / GROUND_LAYERS[0].mean
  return 1 + (macro - 1) * 0.3
}

// Average linear albedo of the ground at a point, without texture detail.
// kind, if given, gets the shares of [sand, gravel, grass] there, for the tire sound. Pavement is left out of it.
export function groundColorAt(x, z, out = [0, 0, 0], kind = null) {
  const q = closest(x, z)
  // Painted from the ground before its curves were banked, like the mesh (groundMesh.js).
  const h = heightFrom(x, z, q, false)
  const w = groundLayers(x, z, q, h)
  const tint = groundTint(x, z, h)
  const variation = macroVariation(x, z)
  for (let c = 0; c < 3; c++) {
    let sum = 0
    for (let i = 0; i < GROUND_LAYERS.length; i++) sum += w[i] * GROUND_LAYERS[i].avg[c] * GROUND_LAYERS[i].tint[c]
    out[c] = sum * tint[c] * variation
  }
  const [end, edge] = paveInside(q)
  const paved = smoothstep((end - 1.5) / 6) * smoothstep((edge - 0.4) / 3)
  const gravelAmt = worldGravelMask(x, z) * (w[0] + w[1]) * (1 - paved) * 0.28
  const lawn = forestGrassMask(x, z, w[0] + w[1])
  const grassAmt = lawn * (1 - paved) * 0.34
  const wearAmt = smoothstep((turnWear(x, z, q, h) - 0.3) / 0.4) * (1 - paved) * WEAR_WEIGHT
  if (kind) {
    // Desert and dirt are stony. The worn line in the turns is packed sand.
    const stony = clamp(w[0] + w[1], 0, 1) * (1 - wearAmt)
    kind[0] = (1 - stony) * (1 - lawn)
    kind[1] = stony * (1 - lawn)
    kind[2] = lawn
  }
  for (let c = 0; c < 3; c++) {
    out[c] = lerp(out[c], WEAR.avg[c] * WEAR.tint[c] * tint[c] * variation, wearAmt)
    out[c] = lerp(out[c], GRAVEL.avg[c] * GRAVEL.tint[c] * tint[c] * variation, gravelAmt)
    out[c] = lerp(out[c], GRASS.avg[c] * GRASS.tint[c] * tint[c] * variation, grassAmt)
    out[c] = lerp(out[c], ASPHALT_AVG[c] * ASPHALT_GAIN * tint[c] * variation, paved)
    out[c] = lerp(out[c], ROAD_GRAVEL.avg[c] * ROAD_GRAVEL.tint[c] * tint[c] * variation, roadGravelMask(x, z) * paved * 0.32)
  }
  return out
}

// How much of the grass layer the ground shader paints at a point, 0–1, from the patches last passed
// to setForestPatches. Same terms as forestCover: the patch falloff, desert and dirt only outside
// yards, and nothing on the paved road. 1 is solid lawn.
export function grassCoverAt(x, z) {
  const q = closest(x, z)
  const w = groundLayers(x, z, q, heightFrom(x, z, q, false))
  const [end, edge] = paveInside(q)
  const paved = smoothstep((end - 1.5) / 6) * smoothstep((edge - 0.4) / 3)
  return forestGrassMask(x, z, w[0] + w[1]) * (1 - paved)
}

// Whether a roadside grass patch could paint here at all, 0–1: desert and dirt weight, off the
// pavement. Sand stays bare outside yards. For placing plants before the patches exist.
export function grassGroundAt(x, z) {
  const q = closest(x, z)
  const w = groundLayers(x, z, q, heightFrom(x, z, q, false))
  const [end, edge] = paveInside(q)
  const paved = smoothstep((end - 1.5) / 6) * smoothstep((edge - 0.4) / 3)
  return (w[0] + w[1]) * (1 - paved)
}

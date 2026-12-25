import * as THREE from 'three/webgpu'
import {
  abs,
  attribute,
  cameraPosition,
  clamp as clampNode,
  cross,
  dot,
  float,
  floor,
  fract,
  fwidth,
  max,
  mix,
  modelWorldMatrixInverse,
  normalGeometry,
  normalize,
  output,
  positionGeometry,
  sin,
  smoothstep as smoothstepNode,
  texture,
  transformNormalToView,
  varying,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { hazeAmount, hazeColor } from './haze.js'
import { CREAM, ORANGE_FADED, STUCCO, TEAL_FADED } from './palette.js'
import { GRASS, GRAVEL, GROUND_LAYERS, WATER_LEVEL, decodePackedNormal, loadGroundTexture } from './track.js'
import { SEABED_Y } from './track/deeps.js'
import { villaMassing } from './villas.js'
import { WOOD_FLAT } from './wood.js'

// The land across the water: a sierra to the north and its twin over the south strait, a
// headland behind the yacht and a low islet east of it. The west horizon stays open water.
// Visual only: the ground grid stops at the beach, and these meshes never reach it.
//
// Every island is three draws: the heightfield, its towns, and its plants. Heights and the
// masks for rock, grass, sand and towns come from the same functions, so houses, palms and
// paint agree on where the beach is.

function clamp01(t) {
  return Math.max(0, Math.min(1, t))
}

function smoothstep(t) {
  t = clamp01(t)
  return t * t * (3 - 2 * t)
}

function lerp(a, b, t) {
  return a + (b - a) * t
}

function hash(i, j) {
  const n = Math.sin(i * 127.1 + j * 311.7) * 43758.5453
  return n - Math.floor(n)
}

function random(seed) {
  let n = 0
  return () => hash(seed, ++n * 1.37)
}

// hash() at whole numbers, remembered: the noise asks for the same corners over and over.
const REACH = 256
const SPAN = REACH * 2
const corners = new Float64Array(SPAN * SPAN).fill(-1)
function corner(i, j) {
  const a = i + REACH
  const b = j + REACH
  if (a < 0 || b < 0 || a >= SPAN || b >= SPAN) return hash(i, j)
  const at = a * SPAN + b
  return corners[at] >= 0 ? corners[at] : (corners[at] = hash(i, j))
}

// Value noise, 0–1.
function noise(x, z) {
  const i = Math.floor(x)
  const j = Math.floor(z)
  const u = smoothstep(x - i)
  const v = smoothstep(z - j)
  return lerp(lerp(corner(i, j), corner(i + 1, j), u), lerp(corner(i, j + 1), corner(i + 1, j + 1), u), v)
}

// Sharp crests with smooth gullies between them, 0–1.
function ridges(x, z) {
  let sum = 0
  let amp = 0.55
  let total = 0
  for (let o = 0; o < 3; o++) {
    const r = 1 - Math.abs(noise(x + o * 17.3, z - o * 9.1) * 2 - 1)
    sum += r * r * amp
    total += amp
    amp *= 0.5
    ;[x, z] = [(x * 0.8 - z * 0.6) * 2.1, (x * 0.6 + z * 0.8) * 2.1]
  }
  return sum / total
}

// ---------------------------------------------------------------- the plan

// Local metres. -Z faces our bay. peaks are [x, z, height, rx, rz]. ridge is the width of one
// spur. grassLine is the height where rock gives way to the green tops.
// towns stand on the near shore at x; w and d are how far they spread along it and inland.
const RANGE_PEAKS = [
  [-160, 34, 20, 150, 74],
  [180, 44, 17, 170, 84],
  [-262, 6, 60, 52, 36],
  [-84, 24, 94, 54, 42],
  [84, 10, 46, 46, 34],
  [224, 20, 86, 56, 42],
  [352, 14, 48, 40, 30],
]

const ISLANDS = [
  {
    // Long sierra across the north of the bay, behind the yacht.
    name: 'VistaRange', seed: 11, cx: 160, cz: 530, yaw: 0.1,
    step: 10, reach: 600, rx: 440, south: 126, north: 210, peaks: RANGE_PEAKS, ridge: 74, grassLine: 22,
    towns: [
      { x: 20, w: 125, d: 62, city: true },
      { x: -210, w: 58, d: 34 },
      { x: 255, w: 64, d: 36 },
    ],
    groves: 34, shrubs: 420,
  },
  {
    // The same sierra turned half around. The turn mirrors it east-west, so the summits
    // don't line up with the north copy, and its towns stand elsewhere.
    name: 'VistaRangeSouth', seed: 29, cx: -120, cz: -540, yaw: Math.PI - 0.18,
    step: 10, reach: 600, rx: 440, south: 126, north: 210, peaks: RANGE_PEAKS, ridge: 66, grassLine: 22,
    towns: [
      { x: 150, w: 100, d: 52, city: true },
      { x: -90, w: 56, d: 32 },
    ],
    groves: 30, shrubs: 400,
  },
  {
    // Two-lobed headland just behind the yacht, with a channel before the range.
    name: 'VistaBay', seed: 47, cx: 168, cz: 286, yaw: 0.4,
    step: 6, reach: 170, rx: 100, south: 60, north: 72, peaks: [[-34, 8, 29, 36, 27], [22, 14, 17, 30, 22]], ridge: 40, grassLine: 8,
    towns: [{ x: 34, w: 50, d: 26 }],
    groves: 18, shrubs: 130,
  },
  {
    // Low islet east of the yacht, still on the land side of the bay.
    name: 'VistaEast', seed: 61, cx: 390, cz: 248, yaw: -0.25,
    step: 6, reach: 120, rx: 60, south: 42, north: 60, peaks: [[-10, 8, 19, 22, 17], [16, 2, 10, 16, 12]], ridge: 24, grassLine: 8,
    towns: [{ x: 8, w: 30, d: 15 }],
    groves: 8, shrubs: 44,
  },
]

// ---------------------------------------------------------------- shape

// The flat floor of the open sea (water.js), from the waterline. The land ends where it reaches it.
const SEABED = SEABED_Y - WATER_LEVEL
// Under water: a shallow shelf this many meters wide, then a drop at this slope, so no island's
// foot reaches under ours.
const SHELF = 9
const DROP_OFF = 0.9
// The slope runs on this far under the floor, so the cut along it is clean.
const UNDER = 12
// The rock's color down there, to match the floor it stands on: groundTint() at SEABED_Y.
const DEEP_TINT = [0.82, 0.614, 0.539]

function plan(spec) {
  const { rx, south, north, seed } = spec

  const rim = (x, z) => {
    const ang = Math.atan2(z / (z < 0 ? south : north), x / rx)
    const wobble =
      1 + 0.06 * Math.sin(ang * 2 + seed) + 0.045 * Math.sin(ang * 5 + seed * 1.7) + 0.03 * Math.sin(ang * 9 - seed)
    // noise needs no wrap: it reads the point, not the angle.
    const coves = (noise(x / (rx * 0.16) + seed, z / (rx * 0.16)) - 0.5) * 0.13
    return Math.hypot(x / rx, z / (z < 0 ? south : north)) / (wobble + coves)
  }
  // Metres inland from the waterline, negative at sea.
  const shore = (x, z) => {
    const n = rim(x, z)
    const g = Math.hypot(rim(x + 1, z) - rim(x - 1, z), rim(x, z + 1) - rim(x, z - 1)) / 2
    return (1 - n) / Math.max(g, 0.4 / rx)
  }

  // Towns sit just behind the beach, wherever the coast runs at that x.
  const towns = spec.towns.map((town) => {
    let z = -south * 1.4
    while (shore(town.x, z) < 22 && z < 0) z += 1
    return { ...town, shoreZ: z - 22, z: z + town.d * 0.5 }
  })
  const townAt = (x, z) => {
    let k = 0
    for (const t of towns) {
      const n = Math.hypot((x - t.x) / t.w, (z - t.z) / (t.d * 0.8))
      k = Math.max(k, 1 - smoothstep((n - 0.95) / 0.55))
    }
    return k
  }

  const height = (x, z) => {
    const d = shore(x, z)
    if (d < 0) return Math.max(SEABED - UNDER, d * 0.17 + Math.min(0, d + SHELF) * DROP_OFF)
    // A long low beach, then a plain that keeps climbing a little.
    const apron = 4.2 * (1 - Math.exp(-d / 34)) + Math.max(0, d - 40) * 0.02
    let hills = 0
    for (const [px, pz, amp, sx, sz] of spec.peaks) {
      hills += amp * Math.exp(-0.5 * (((x - px) / sx) ** 2 + ((z - pz) / sz) ** 2))
    }
    const warp = (noise(x / spec.ridge + 5, z / spec.ridge) - 0.5) * 0.9
    const spurs = ridges(x / spec.ridge + warp + seed, z / spec.ridge - warp)
    hills *= 0.52 + 0.86 * spurs
    hills += (noise(x / 23, z / 23 + seed) - 0.5) * 2.4
    const inland = smoothstep((d - 12) / Math.min(66, south * 0.62))
    return apron + Math.max(0, hills) * inland * (1 - 0.95 * townAt(x, z))
  }

  // Groves stand between the sand and the hills, some of them around the towns.
  const rand = random(seed)
  const groves = []
  for (let tries = 0; groves.length < spec.groves && tries < 4000; tries++) {
    const town = rand() < 0.45 ? towns[Math.floor(rand() * towns.length)] : null
    const x = town ? town.x + (rand() - 0.5) * town.w * 2.8 : (rand() - 0.5) * 2 * rx
    const z = town ? town.z + (rand() - 0.6) * town.d * 2 : -rand() * south * 1.1 + south * 0.15
    const d = shore(x, z)
    if (d < 15 || d > 62 || height(x, z) > 11) continue
    const r = lerp(6, 13, rand())
    if (groves.some((g) => Math.hypot(g.x - x, g.z - z) < g.r + r * 0.6)) continue
    groves.push({ x, z, r })
  }

  // How much of each ground lies at a point, before the shader frays the seams. What is
  // left over is dirt and gravel scree.
  const ground = (x, z) => {
    const h = height(x, z)
    const d = shore(x, z)
    const e = spec.step * 0.6
    const slope = Math.hypot(height(x + e, z) - height(x - e, z), height(x, z + e) - height(x, z - e)) / (2 * e)
    const reach = spec.step * 1.6
    const around = (height(x + reach, z) + height(x - reach, z) + height(x, z + reach) + height(x, z - reach)) / 4
    // Positive in a gully, negative on a crest.
    const hollow = (around - h) / reach
    const patch = noise(x / (spec.ridge * 0.5) + 3, z / (spec.ridge * 0.5) - seed)
    const town = townAt(x, z)
    const beach = 1 - smoothstep((d - 13 - patch * 12) / 12)
    // Green tops, rock below them, and the steepest faces bare all the way up.
    const top = smoothstep((h - spec.grassLine * (0.75 + patch * 0.6)) / (spec.grassLine * 0.55))
    const cliff = smoothstep((slope - 0.95 - top * 0.3 - hollow * 0.8) / 0.5)
    const flank = smoothstep((h - 5) / 5) * (1 - top)
    let rock = Math.max(cliff * 0.9, flank * smoothstep((slope + patch * 0.3 - 0.22) / 0.3))
    let grass = Math.max(top * (1 - cliff), smoothstep((patch - 0.5) / 0.25) * 0.6 * (1 - flank))
    for (const g of groves) {
      grass = Math.max(grass, 1 - smoothstep((Math.hypot(x - g.x, z - g.z) / g.r - 0.7) / 0.7))
    }
    const dry = 1 - beach
    rock *= dry * (1 - town * (1 - cliff))
    grass *= dry * (1 - town * 0.65) * (1 - rock)
    // Down the drop the sand gives way to the rock of the sea floor.
    const deep = smoothstep((-2.5 - h) / 7)
    return { h, d, slope, hollow, rock: lerp(rock, 1, deep), grass, beach: beach * (1 - deep), town: town * dry * (1 - grass) }
  }

  return { ...spec, shore, height, ground, towns, groves }
}

// ---------------------------------------------------------------- materials

function addHaze(material, skyAt) {
  material.outputNode = vec4(mix(output.rgb, hazeColor(skyAt), hazeAmount()), output.a)
}

const LUMA = vec3(0.2126, 0.7152, 0.0722)
const turn = (p, c, s) => vec2(p.x.mul(c).add(p.y.mul(s)), p.y.mul(c).sub(p.x.mul(s)))

// The island's ground textures, laid out for a view from hundreds of metres. Every layer is
// read twice, at two sizes and angles that never line up, and slow noise picks between them.
function landMaterial(skyAt) {
  const [desert, dirt, sand, cleansand] = GROUND_LAYERS
  const p = positionGeometry
  const flat = p.xz
  const color = (name, at) => texture(loadGroundTexture(`${name}_color`, true), at).rgb

  const tone = (at) => dot(color('desert', at), LUMA).div(desert.mean).sub(1)
  const broad = tone(turn(flat, 0.8, 0.6).div(390)).add(tone(turn(flat, 0.28, -0.96).div(143)).mul(0.7))
  const fine = tone(turn(flat, 0.6, 0.8).div(37))
  const swap = smoothstepNode(-0.35, 0.35, broad)

  const spread = (layer, at, tile) => {
    const a = color(layer.name, at.div(tile))
    const b = color(layer.name, turn(at, 0.54, 0.84).div(tile * 2.37).add(0.37))
    return mix(a, b, swap.mul(0.6).add(0.2)).mul(vec3(...layer.tint))
  }

  // Rock is projected from the side it faces, so cliffs don't smear.
  const n = normalize(normalGeometry)
  const facing = smoothstepNode(0.35, 0.65, abs(n.x).div(abs(n.x).add(abs(n.z)).add(1e-4)))
  const steep = smoothstepNode(0.25, 0.6, float(1).sub(n.y))
  const side = mix(vec2(p.x, p.y), vec2(p.z, p.y), facing)
  const rockSide = mix(spread(desert, vec2(p.x, p.y), 31), spread(desert, vec2(p.z, p.y), 31), facing)
  // Beds of harder and softer stone, tilted a little and broken up by the noise.
  const bed = p.y.add(p.x.mul(0.05)).add(broad.mul(5)).add(fine.mul(1.5))
  const strata = sin(bed.mul(0.62)).mul(0.6).add(sin(bed.mul(1.47).add(1.3)).mul(0.4))
  const rockColor = mix(spread(desert, flat, 31), rockSide, steep).mul(strata.mul(0.13).add(1))

  const gravelSpec = { ...GRAVEL, tile: 12 }
  const at = flat.div(gravelSpec.tile)
  // The gravel shares an atlas with another patch, so stay inside its half and off the seam.
  const pebbles = texture(
    loadGroundTexture('patch_atlas_color', true),
    vec2(fract(at.x).mul(0.498).add(0.001), fract(at.y)),
  ).level(3).rgb.mul(vec3(...GRAVEL.tint))
  const dirtColor = mix(spread(dirt, flat, 24), pebbles, smoothstepNode(0, 0.5, fine.add(broad)).mul(0.6))
  // Distance and haze wash the green out, so it starts a little deeper than the island's lawns.
  const grassColor = spread(GRASS, flat, 17).mul(vec3(0.74, 0.86, 0.7))
  const sandColor = mix(spread(sand, flat, 22), spread(cleansand, flat, 15), swap.mul(0.5))
  const streetColor = spread(cleansand, flat, 15)

  // Vertex masks say roughly where each ground lies; the noise breaks the edge between them.
  const cover = attribute('cover', 'vec4')
  const wander = broad.mul(0.22).add(fine.mul(0.3))
  const edge = (w, lift) => smoothstepNode(0.34, 0.66, w.add(wander.mul(lift).mul(smoothstepNode(0, 0.2, w))))
  // Bare stone wherever the face is too steep for the flat-laid grounds, which would smear.
  const rock = max(edge(cover.x, 1), smoothstepNode(0.42, 0.56, float(1).sub(n.y).add(wander.mul(0.2))))
  const grass = edge(cover.y, -1)
  const beach = edge(cover.z, 0.35)
  const street = edge(cover.w, 0.5)

  let albedo = mix(dirtColor, streetColor, street.mul(0.8))
  albedo = mix(albedo, rockColor, rock)
  albedo = mix(albedo, grassColor, grass.mul(0.86).mul(float(1).sub(smoothstepNode(0.45, 0.6, float(1).sub(n.y)))))
  albedo = mix(albedo, sandColor, beach)
  // Wet sand at the waterline, then the sea floor's own tone further down.
  const damp = float(1).sub(smoothstepNode(0.1, 0.9, p.y.sub(WATER_LEVEL).add(fine.mul(0.3))))
  const deep = smoothstepNode(2, 10, float(WATER_LEVEL).sub(p.y))
  albedo = albedo.mul(mix(mix(vec3(1), vec3(0.62), damp), vec3(...DEEP_TINT), deep))

  // Both maps are packed normals; the detail leans the shared vertex normal sideways.
  const lean = (uv) => decodePackedNormal(texture(loadGroundTexture('desert_nr', false), uv).rgb).xy.mul(2).sub(1)
  const bumps = lean(flat.div(31)).add(lean(turn(flat, 0.54, 0.84).div(73))).mul(float(1).sub(beach).mul(0.45).add(0.1))
  const crags = lean(side.div(27)).add(lean(side.div(64).add(0.2))).mul(rock).mul(steep).mul(0.7)
  const along = mix(vec3(1, 0, 0), vec3(0, 0, 1), facing)
  const bent = n.add(vec3(bumps.x, 0, bumps.y).mul(float(1).sub(steep.mul(0.6)))).add(along.mul(crags.x)).add(vec3(0, 1, 0).mul(crags.y))

  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.95 })
  material.colorNode = albedo.mul(attribute('shade', 'float')).mul(broad.mul(0.16).add(1))
  material.normalNode = transformNormalToView(normalize(bent))
  addHaze(material, skyAt)
  return material
}

// Walls carry window cells as uv: one unit per window across and per floor up. Faces without
// windows have a negative u. The third number is a seed for which rooms have the light on.
function townMaterial(skyAt) {
  const face = attribute('facade', 'vec3')
  const cell = face.xy
  const soft = clampNode(fwidth(cell), 0.02, 0.5)
  const inside = fract(cell)
  const gap = (v, w, lo, hi) => smoothstepNode(float(lo).sub(w), float(lo).add(w), v).mul(float(1).sub(smoothstepNode(float(hi).sub(w), float(hi).add(w), v)))
  const pane = gap(inside.x, soft.x, 0.3, 0.7).mul(gap(inside.y, soft.y, 0.3, 0.76)).mul(face.x.greaterThanEqual(0).select(float(1), float(0)))
  const room = fract(sin(dot(vec3(floor(cell), face.z), vec3(12.9898, 78.233, 37.719))).mul(43758.5453))

  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.88 })
  material.colorNode = mix(attribute('color', 'vec3'), vec3(0.012, 0.02, 0.026), pane)
  material.emissiveNode = vec3(1, 0.5, 0.16).mul(pane).mul(smoothstepNode(0.72, 0.74, room)).mul(0.9)
  addHaze(material, skyAt)
  return material
}

// public/textures/vista/plants.png, from scripts/vista_sprites_blender.py: the island's own
// palms and bushes. size is the metres one cell covers at the model's own scale.
const SPRITES = [{ size: 6.44 }, { size: 4.81 }, { size: 5.46 }, { size: 1.75 }, { size: 2.12 }]
const PALM_KINDS = 3
// Sprites carry plain albedo; this brings them down to the island's palms after the grade.
const PLANT_TINT = [0.5, 0.43, 0.4]

// Each card is four copies of the plant's foot, pushed out in the vertex shader to face the
// camera. Cards turn about the trunk only, so palms stay upright from the air.
function plantMaterial(skyAt) {
  const map = new THREE.TextureLoader().load('/textures/vista/plants.png')
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 4
  const card = attribute('card', 'vec4')
  const eye = modelWorldMatrixInverse.mul(vec4(cameraPosition, 1)).xyz.sub(positionGeometry)
  const toward = normalize(vec3(eye.x, 0, eye.z))
  const right = cross(vec3(0, 1, 0), toward)
  const texel = texture(map, card.zw)

  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0, roughness: 0.9, alphaTest: 0.4 })
  material.positionNode = positionGeometry.add(right.mul(card.x)).add(vec3(0, 1, 0).mul(card.y))
  // Rounded like a crown, so the sunny side of a palm is lit and the far side is not.
  const bulge = right.mul(card.x.div(max(abs(card.x), 0.01)).mul(0.6)).add(vec3(0, 0.8, 0)).add(toward.mul(0.45))
  material.normalNode = transformNormalToView(normalize(varying(bulge)))
  material.colorNode = texel.rgb.mul(vec3(...PLANT_TINT)).mul(attribute('shade', 'float'))
  material.opacityNode = texel.a
  addHaze(material, skyAt)
  return material
}

// ---------------------------------------------------------------- building

// Coarse heightfield with shared vertices so the normals blend across faces.
function buildLand(island, place, material) {
  const { step, reach, height, ground } = island
  const half = Math.ceil(reach / step)
  const samples = new Map()
  const sample = (i, j) => {
    const key = (i + half) * 4096 + j + half
    let v = samples.get(key)
    if (v) return v
    const x = (i + (hash(i, j) - 0.5) * 0.4) * step
    const z = (j + (hash(j, i + 3) - 0.5) * 0.4) * step
    v = { x, z, h: height(x, z), index: -1 }
    samples.set(key, v)
    return v
  }

  // Two faces per cell, cut along the flatter diagonal so ridges aren't notched.
  const split = (i, j) => {
    const a = sample(i, j)
    const b = sample(i, j + 1)
    const c = sample(i + 1, j)
    const d = sample(i + 1, j + 1)
    return Math.abs(a.h - d.h) < Math.abs(b.h - c.h) ? [a, b, d, a, d, c] : [a, b, c, b, d, c]
  }

  const positions = []
  const cover = []
  const shade = []
  const indices = []
  const add = (v) => {
    if (v.index < 0) {
      v.index = shade.length
      positions.push(...place(v.x, v.h, v.z))
      const g = ground(v.x, v.z)
      cover.push(g.rock, g.grass, g.beach, g.town)
      // Gullies hold shade, crests catch the light.
      shade.push(1 - Math.max(-0.14, Math.min(0.42, g.hollow * 0.75)))
    }
    indices.push(v.index)
  }
  // What of a face stands above the sea floor: all of it, a piece or nothing.
  const cuts = new Map()
  const cutBetween = (a, b) => {
    if (a.x > b.x || (a.x === b.x && a.z > b.z)) [a, b] = [b, a]
    if (!cuts.has(a)) cuts.set(a, new Map())
    const from = cuts.get(a)
    if (!from.has(b)) {
      const t = (SEABED - a.h) / (b.h - a.h)
      from.set(b, { x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t), h: SEABED, index: -1 })
    }
    return from.get(b)
  }
  const aboveSeabed = (face) => face.flatMap((v, n) => {
    const next = face[(n + 1) % 3]
    const kept = v.h > SEABED ? [v] : []
    return v.h > SEABED === next.h > SEABED ? kept : [...kept, cutBetween(v, next)]
  })
  for (let j = -half; j < half; j++) {
    for (let i = -half; i < half; i++) {
      const corners = split(i, j)
      for (let k = 0; k < 6; k += 3) {
        const face = aboveSeabed(corners.slice(k, k + 3))
        for (let n = 2; n < face.length; n++) for (const v of [face[0], face[n - 1], face[n]]) add(v)
      }
    }
  }

  // Height of the drawn faces, which cut corners off the true shape. Things stand on this.
  island.surface = (x, z) => {
    const ci = Math.floor(x / step)
    const cj = Math.floor(z / step)
    for (let j = cj - 1; j <= cj + 1; j++) {
      for (let i = ci - 1; i <= ci + 1; i++) {
        const corners = split(i, j)
        for (let k = 0; k < 6; k += 3) {
          const [a, b, c] = [corners[k], corners[k + 1], corners[k + 2]]
          const area = (b.x - a.x) * (c.z - a.z) - (c.x - a.x) * (b.z - a.z)
          const v = ((x - a.x) * (c.z - a.z) - (c.x - a.x) * (z - a.z)) / area
          const w = ((b.x - a.x) * (z - a.z) - (x - a.x) * (b.z - a.z)) / area
          if (v >= -1e-6 && w >= -1e-6 && v + w <= 1 + 1e-6) return a.h + (b.h - a.h) * v + (c.h - a.h) * w
        }
      }
    }
    return height(x, z)
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('cover', new THREE.Float32BufferAttribute(cover, 4))
  geometry.setAttribute('shade', new THREE.Float32BufferAttribute(shade, 1))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()
  return new THREE.Mesh(geometry, material)
}

const WINDOW_PITCH = 3.1
// Walls run this far below the pad, into the slope.
const FOOTING = 4

// Collects plain boxes and hip roofs, in island metres, into one mesh.
function masonry(island, place) {
  const positions = []
  const normals = []
  const colors = []
  const facade = []
  const tint = new THREE.Color()
  const cos = Math.cos(island.yaw)
  const sin = Math.sin(island.yaw)

  const tri = (frame, points, normal, uvs, seed, low) => {
    for (let k = 0; k < 3; k++) {
      const [x, y, z] = points[k]
      const lx = frame.x + x * frame.c - z * frame.s
      const lz = frame.z + x * frame.s + z * frame.c
      positions.push(...place(lx, frame.y + y, lz))
      const nx = normal[0] * frame.c - normal[2] * frame.s
      const nz = normal[0] * frame.s + normal[2] * frame.c
      normals.push(nx * cos - nz * sin, normal[1], nx * sin + nz * cos)
      // Darker toward the street, where the next house blocks the sky.
      const k0 = y <= low ? 0.72 : 1
      colors.push(tint.r * k0, tint.g * k0, tint.b * k0)
      facade.push(uvs ? uvs[k][0] : -1, uvs ? uvs[k][1] : 0, seed)
    }
  }
  const quad = (frame, [a, b, c, d], normal, uvs, seed, low) => {
    tri(frame, [a, b, c], normal, uvs && [uvs[0], uvs[1], uvs[2]], seed, low)
    tri(frame, [a, c, d], normal, uvs && [uvs[0], uvs[2], uvs[3]], seed, low)
  }

  return {
    // x, z: middle of the box in the house frame; y: its foot above the pad.
    box(frame, color, { x, y, z, w, h, d }, { windows = true, footing = 0, seed = 0 } = {}) {
      tint.set(color)
      const x0 = x - w / 2
      const x1 = x + w / 2
      const z0 = z - d / 2
      const z1 = z + d / 2
      const y0 = y - footing
      const y1 = y + h
      const floors = Math.max(1, Math.round(h / WINDOW_PITCH))
      const bottom = (-footing / h) * floors
      const wall = (a, b, normal, width) => {
        const n = Math.max(1, Math.round(width / WINDOW_PITCH))
        const uvs = windows && h > 2 ? [[0, bottom], [n, bottom], [n, floors], [0, floors]] : null
        quad(frame, [[a[0], y0, a[1]], [b[0], y0, b[1]], [b[0], y1, b[1]], [a[0], y1, a[1]]], normal, uvs, seed + normal[0] * 3 + normal[2], y0)
      }
      wall([x0, z1], [x1, z1], [0, 0, 1], w)
      wall([x1, z0], [x0, z0], [0, 0, -1], w)
      wall([x1, z1], [x1, z0], [1, 0, 0], d)
      wall([x0, z0], [x0, z1], [-1, 0, 0], d)
      // Flat roofs are dusty; in full sun the wall paint would bloom white.
      tint.multiplyScalar(0.5)
      quad(frame, [[x0, y1, z1], [x1, y1, z1], [x1, y1, z0], [x0, y1, z0]], [0, 1, 0], null, seed, -1e6)
    },
    roof(frame, color, { x, y, z, w, d, rise }) {
      tint.set(color)
      const a = [x - w / 2, y, z + d / 2]
      const b = [x + w / 2, y, z + d / 2]
      const c = [x + w / 2, y, z - d / 2]
      const e = [x - w / 2, y, z - d / 2]
      const run = Math.max(0, w - d) / 2
      const l = [x - run, y + rise, z]
      const r = [x + run, y + rise, z]
      const n1 = Math.hypot(rise, d / 2)
      const n2 = Math.hypot(rise, w / 2 - run)
      quad(frame, [a, b, r, l], [0, d / 2 / n1, rise / n1], null, 0, -1e6)
      quad(frame, [c, e, l, r], [0, d / 2 / n1, -rise / n1], null, 0, -1e6)
      tri(frame, [b, c, r], [rise / n2, (w / 2 - run) / n2, 0], null, 0, -1e6)
      tri(frame, [e, a, l], [-rise / n2, (w / 2 - run) / n2, 0], null, 0, -1e6)
    },
    mesh(material) {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
      geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3))
      geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3))
      geometry.setAttribute('facade', new THREE.Float32BufferAttribute(facade, 3))
      return new THREE.Mesh(geometry, material)
    },
  }
}

// The villas' own coats, mostly the pale ones. No yellow: that stays with the player's truck.
const COATS = [STUCCO, CREAM, STUCCO, CREAM, ORANGE_FADED, STUCCO, TEAL_FADED, CREAM, STUCCO]
// Room for one villa and its garden: along the shore, and inland.
const PLOT = { w: 27, d: 19 }

function buildTowns(island, place, material, houses) {
  const { surface, ground, towns } = island
  const rand = random(island.seed + 100)
  const build = masonry(island, place)
  const villas = villaMassing()
  const pick = (list) => list[Math.floor(rand() * list.length)]

  const capped = (frame, coat, block, opts) => {
    build.box(frame, coat, block, opts)
    build.box(frame, CREAM, { x: block.x, y: block.y + block.h, z: block.z, w: block.w + 0.5, h: 0.4, d: block.d + 0.5 }, { windows: false })
  }

  const villa = (frame, coat, seed) => {
    const tiled = rand() < 0.8
    for (const block of pick(villas)) {
      const opts = { seed, footing: FOOTING }
      if (tiled) {
        build.box(frame, coat, block, opts)
        build.roof(frame, ORANGE_FADED, { x: block.x, y: block.y + block.h, z: block.z, w: block.w + 1, d: block.d + 1, rise: Math.min(block.w, block.d) * 0.22 })
      } else capped(frame, coat, block, opts)
    }
  }
  // City block: a podium, a slab of flats and a set-back top floor.
  const flats = (frame, coat, seed, floors) => {
    const w = lerp(13, 20, rand())
    const d = lerp(10, 13, rand())
    const h = floors * WINDOW_PITCH
    const off = (rand() - 0.5) * 3
    capped(frame, STUCCO, { x: 0, y: 0, z: 0, w: 22, h: WINDOW_PITCH * 1.3, d: 14.5 }, { seed, footing: FOOTING })
    capped(frame, coat, { x: off, y: WINDOW_PITCH * 1.3, z: 0, w, h, d }, { seed: seed + 1 })
    capped(frame, coat, { x: off + w * 0.12, y: WINDOW_PITCH * 1.3 + h, z: 0, w: w * 0.55, h: WINDOW_PITCH, d: d * 0.7 }, { seed: seed + 2 })
  }
  const church = (frame, seed) => {
    build.box(frame, CREAM, { x: 2, y: 0, z: 0, w: 18, h: 8, d: 9 }, { seed, footing: FOOTING })
    build.roof(frame, ORANGE_FADED, { x: 2, y: 8, z: 0, w: 19, d: 10, rise: 3.6 })
    capped(frame, CREAM, { x: -9, y: 0, z: 0, w: 5.5, h: 17, d: 5.5 }, { seed, footing: FOOTING })
    build.roof(frame, ORANGE_FADED, { x: -9, y: 17.4, z: 0, w: 5.6, d: 5.6, rise: 5 })
  }

  for (const town of towns) {
    const spots = []
    for (let row = 0; row * PLOT.d < town.d * 2; row++) {
      for (let col = -Math.ceil(town.w / PLOT.w); col * PLOT.w <= town.w; col++) {
        const x = town.x + (col + (row % 2) * 0.5) * PLOT.w + (rand() - 0.5) * 4
        // Rows follow the coast, not a ruler.
        let z = -island.south * 1.4
        while (island.shore(x, z) < 30 && z < 0) z += 1
        z += row * PLOT.d + (rand() - 0.5) * 3
        const n = Math.hypot((x - town.x) / town.w, (z - town.z) / town.d)
        const g = ground(x, z)
        if (n > 1.12 || g.d < 25 || g.slope > 0.34 || rand() < 0.1) continue
        spots.push({ x, z, n, row })
      }
    }
    // One church per town, near the middle and a row back if there is one.
    const chapel = spots.reduce((best, s) => {
      const score = s.n + Math.abs(s.row - 1) * 0.4
      return !best || score < best.score ? { s, score } : best
    }, null)?.s
    for (const s of spots) {
      // Face along the shore.
      const e = 6
      const yaw = Math.atan2(island.shore(s.x - e, s.z) - island.shore(s.x + e, s.z), island.shore(s.x, s.z + e) - island.shore(s.x, s.z - e))
      const turned = Math.max(-0.5, Math.min(0.5, yaw)) + (rand() - 0.5) * 0.1
      const frame = { x: s.x, y: surface(s.x, s.z), z: s.z, c: Math.cos(turned), s: Math.sin(turned) }
      const seed = Math.floor(rand() * 900)
      const coat = pick(COATS)
      houses.push({ x: s.x, z: s.z })
      if (s === chapel) church(frame, seed)
      else if (town.city && rand() < 1.15 - s.n * 1.25) flats(frame, coat, seed, Math.round(lerp(3, 9, rand() * (1.1 - s.n))))
      else villa(frame, coat, seed)
    }
    // A pier out from the middle of the beach.
    const pier = { x: town.x + 6, y: 1.5, z: town.shoreZ, c: 1, s: 0 }
    const long = town.city ? 46 : 30
    build.box(pier, WOOD_FLAT, { x: 0, y: 0, z: 8 - long / 2, w: 3.4, h: 0.4, d: long }, { windows: false })
    build.box(pier, WOOD_FLAT, { x: 0, y: 0, z: 8 - long, w: 12, h: 0.4, d: 4 }, { windows: false })
    for (let k = 0; k < long; k += 7) {
      for (const side of [-1.5, 1.5]) build.box(pier, WOOD_FLAT, { x: side, y: -5, z: 8 - k - 2, w: 0.5, h: 6.2, d: 0.5 }, { windows: false })
    }
  }
  return build.mesh(material)
}

function buildPlants(island, place, material, houses) {
  const { surface, ground, shore, groves } = island
  const rand = random(island.seed + 200)
  const positions = []
  const card = []
  const shade = []
  const indices = []
  const plant = (kind, x, z, scale) => {
    const size = SPRITES[kind].size * scale
    // Bushes are wide, so they sink further to keep their rim in a slope.
    const foot = place(x, surface(x, z) - (kind < PALM_KINDS ? 0.25 : 0.2 * size), z)
    const u0 = kind / SPRITES.length
    const u1 = (kind + 1) / SPRITES.length
    const [a, b] = rand() < 0.5 ? [u0, u1] : [u1, u0]
    const tone = lerp(0.75, 1.15, rand())
    const at = shade.length
    for (const [cx, cy, u, v] of [[-0.5, 0, a, 0], [0.5, 0, b, 0], [0.5, 1, b, 1], [-0.5, 1, a, 1]]) {
      positions.push(...foot)
      card.push(cx * size, cy * size, u, v)
      shade.push(tone)
    }
    indices.push(at, at + 1, at + 2, at, at + 2, at + 3)
  }
  const clear = (x, z, r) => houses.every((h) => Math.abs(h.x - x) > 12 + r || Math.abs(h.z - z) > 7.5 + r)

  // Same rule as the island: the tallest palms stand mid-grove, smaller ones toward the sand.
  for (const grove of groves) {
    const count = Math.round(grove.r * lerp(0.7, 1.2, rand()))
    for (let k = 0; k < count; k++) {
      const a = rand() * Math.PI * 2
      const r = Math.sqrt(rand())
      const x = grove.x + Math.cos(a) * r * grove.r
      const z = grove.z + Math.sin(a) * r * grove.r
      const d = shore(x, z)
      if (d < 9 || !clear(x, z, 0) || ground(x, z).slope > 0.5) continue
      const water = (1 - r) * smoothstep((d - 8) / 18)
      plant(Math.floor(rand() * PALM_KINDS), x, z, lerp(1.35, 2.5, water))
    }
  }
  // Green bushes only on the grass, as on the island.
  let left = island.shrubs
  for (let tries = 0; left > 0 && tries < 9000; tries++) {
    const x = (rand() - 0.5) * 2 * island.rx
    const z = lerp(-island.south, island.north * 0.35, rand())
    const g = ground(x, z)
    if (g.grass < 0.7 || g.slope > 1 || !clear(x, z, 2)) continue
    plant(rand() < 0.3 ? 3 : 4, x, z, lerp(1.3, 2.6, rand()))
    left--
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setAttribute('card', new THREE.Float32BufferAttribute(card, 4))
  geometry.setAttribute('shade', new THREE.Float32BufferAttribute(shade, 1))
  geometry.setIndex(indices)
  // The stored points are only the feet; leave room for the crowns.
  geometry.computeBoundingSphere()
  geometry.boundingSphere.radius += 18
  return new THREE.Mesh(geometry, material)
}

// skyAt(direction) is the sky the background draws, as a shader node.
export function createVistas(scene, skyAt) {
  const root = new THREE.Group()
  root.name = 'Vistas'
  const materials = { land: landMaterial(skyAt), town: townMaterial(skyAt), plants: plantMaterial(skyAt) }
  const shores = []
  // Pivot is the map center (ground runs -260..260 by -200..200). Yaw walks the ranges around the island.
  for (const spec of ISLANDS) {
    const island = plan(spec)
    const cos = Math.cos(spec.yaw)
    const sin = Math.sin(spec.yaw)
    const place = (x, h, z) => [spec.cx + x * cos - z * sin, WATER_LEVEL + h, spec.cz + x * sin + z * cos]
    shores.push((x, z) => {
      const dx = x - spec.cx
      const dz = z - spec.cz
      return -island.shore(dx * cos + dz * sin, dz * cos - dx * sin)
    })
    const houses = []
    const land = buildLand(island, place, materials.land)
    const towns = buildTowns(island, place, materials.town, houses)
    const plants = buildPlants(island, place, materials.plants, houses)
    land.name = spec.name
    towns.name = `${spec.name}_Towns`
    plants.name = `${spec.name}_Plants`
    // The placer moves the land; its towns and plants ride along.
    land.add(towns, plants)
    land.userData.placeable = true
    land.userData.placeAnchor = { x: spec.cx, y: 0, z: spec.cz, yaw: spec.yaw }
    root.add(land)
  }
  // Meters out to sea from the nearest island here, before the tuner turns them. For the water's shallows.
  root.userData.seaMeters = (x, z) => Math.min(...shores.map((shore) => shore(x, z)))
  scene.add(root)
  return root
}

import * as THREE from 'three/webgpu'
import { attribute, dot, hue, length, materialColor, max, positionGeometry, positionLocal, sin, uniform, vec2, vec3, vec4 } from 'three/tsl'
import { GLTFLoader } from './loaders.js'
import {
  BAY_END,
  BAY_START,
  BRIDGE_S,
  COAST,
  firstTurnRockSpots,
  grassCoverAt,
  grassGroundAt,
  groundColorAt,
  GRASS_FADE,
  groundFace,
  inBay,
  inCoast,
  nearBridge,
  nearestOnTrack,
  setForestPatches,
  nearPaddock,
  nearStartArch,
  nearVillaLane,
  onBay,
  pastReach,
  pointAtS,
  pointAtT,
  roadDistance,
  SCATTER_LENGTH,
  scatterS,
  plotHeight,
  terrainHeight,
  TRACK_LENGTH,
  WATER_LEVEL,
} from './track.js'
import { aoNoReceive } from './aoMarks.js'
import { addInstanceGroups } from './instanceGroups.js'
import { nearFoodTruck } from './foodTruck.js'
import { nearParkedCar } from './parkedCars.js'
import { nearTvVan } from './tvVan.js'
import { nearLighthouse, SPOT as LIGHTHOUSE } from './lighthouse.js'
import { nearBillboard } from './billboards.js'
import { BEACH_PALMS, LOTS, onBeachfront, onTerrace } from './neighbourhood.js'
import { nearVillas } from './villas.js'
import { nearPowerLine, poleTops } from './powerline.js'
import { MISSION_BOULDERS, MISSION_PEARS, MISSION_SAGUAROS, onMission, onMissionPaving } from './missionSite.js'
import { nearFence } from './fences.js'
import { nearYacht } from './yacht.js'
import { barrierSpots } from './barriers.js'
import { createGrass } from './grass.js'
import { byHairpinStep } from './track/hairpinStep.js'
import { roadBarrierSpots, ROAD_BARRIER_R } from './roadBarriers.js'
import { WORLD_GROUPS } from './vehicle.js'
import { markWood } from './softProps.js'
import { createCliffs, onCliff } from './cliffs.js'

// Stylized cactus pack, split by scripts/cacti_blender.py: Cactus_01/02 prickly pears (1.56 and 1.32 m at source),
// Cactus_03/04 barrels (0.33 and 0.49 m). The scatter keeps its two groups of spots, so no random draw moves:
// pears on the first 22, barrels on the last 16, the two kinds of a group taking turns at draw time.
const CACTI = {
  url: '/models/cacti.glb',
  groups: [
    { count: 22, kinds: ['Cactus_01', 'Cactus_02'] },
    { count: 16, kinds: ['Cactus_03', 'Cactus_04'] },
  ],
}
const CACTUS_SCALE = { Cactus_01: [2.55, 3.75], Cactus_02: [2.4, 3.45], Cactus_03: [3.6, 5.1], Cactus_04: [2.7, 3.9] }
// How far a cactus may lean when spacing footprints. The pose itself follows the ground face.
const CACTUS_TILT = 0.16
const CACTUS_STRETCH = 0.1
// Extra cacti on open sand, placed after everything else (see EXTRA_CACTI in the scatter), and the gap they keep
// from anything already standing.
const EXTRA_CACTI = 22
const CACTUS_ROOM = 2
// The roadside band is mostly lawn now, so the extras may stand farther out, and alone where a pair has no room.
const EXTRA_CACTUS_DEPTH = 30
const CACTUS_KINDS = ['Cactus_01', 'Cactus_03', 'Cactus_02', 'Cactus_04']
// Grass cover above this under a cactus, or anywhere on a ring CACTUS_GRASS_RING meters around it, hides it.
// The ring keeps a cactus from standing at the edge of a lawn, among the grass tufts.
const CACTUS_GRASS = 0.15
const CACTUS_GRASS_RING = 2.5
// Palm_01–04 from TankU's vegetation pack, via scripts/palms_from_tanku_blender.py; 4.3–6.3 m tall at source.
const PALMS = { url: '/models/palms.glb', scale: [1.61, 2.3] }
// A few centimeters into the triangle, on top of the usual trunk bury. The coarser
// ground faces sit a little below the height the trees used to be planted on.
const PALM_SINK = 0.04
const PALM_STRETCH = 0.08
// Palm_02 grows at a lean from a foot that lies flat on the ground. Rule for every one of them: it leans
// out over the water when there is some in view, and otherwise out of its grove. See aimLeaners.
const LEANING_PALM = 'Palm_02'
// Meters a leaning palm looks for water.
const LEAN_WATER = 40
// Below this score (see bestLean) its crown is pressed into the others.
const LEAN_CRAMPED = 0.4
// Radians its foot may tip to lie flat on a slope. Steeper ground is made up for by burying it deeper.
const LEAN_SLOPE = 0.2
// Source meters: the fronds' reach from the crown's middle, and the foot's radius.
const PALM_CROWN = 2
const PALM_FOOT = 0.37
// Every palm's crown { x, z, top } in world space, for the helicopter to clear. Filled as they are planted.
export const PALM_TOPS = []
// Every palm's trunk is solid: the driver may run some way past the reset line (OFF_SLACK in
// game/simulate.js), in among them. An upright post, as thick as the trunk just above its flared foot (r, source
// meters), standing where the trunk is at the height a truck's hull meets it (at, meters).
const TRUNK_POST = { r: 0.22, h: 3.4, at: 0.85 }
// { x, y, z, r } of each post, y at the ground. Filled as the palms are planted.
const trunkPosts = []
// Rule for every palm cluster: the middle of a green patch holds the most water, so the tallest palms
// stand there and they get smaller toward the sand. Scale at the sand's edge and in the middle.
// The top matches PALMS.scale, which PALM_NEAR's trunk clearance is worked out from.
const PALM_CLUSTER_SCALE = [1.25, 2.3]
// Spread in height left between palms of one rank, small enough to keep the order.
const PALM_CLUSTER_STRETCH = 0.02
// Sand nearer than this many meters holds a palm back, even near the patch's middle.
const SAND_REACH = 12
// Bushes, broad leaves and dry ground cover from the same pack, via scripts/plants_from_tanku_blender.py.
// Authored about 0.2–3.4 m tall, drawn at 1.5–1.875 times that. Weights match TankU's vegetation catalog.
const PLANTS = { url: '/models/plants.glb', count: 158, scale: [1.5, 1.875] }
// Every low plant is drawn this much larger than it was placed, so its polygons read at their size. Applied when the
// instance is drawn, so no random draw moves. Each one still keeps TRUCK_REACH clear of the road; garden beds are walled
// and keep their size.
const PLANT_GROW = 1.2
const PLANT_WEIGHT = {
  Bush_01: 1.1, Bush_02: 1, Bush_03: 0.7, Bush_04: 0.85,
  Plant_01: 0.9, Plant_02: 0.9, Plant_03: 1, Plant_04: 0.55,
  Plant_05: 1, Plant_06: 1.05, Plant_07: 1.15, Plant_08: 1,
  Dry_Plant_01: 1.2, Dry_Plant_02: 1.1, Dry_Plant_03: 0.9, Dry_Plant_04: 1.15,
}
// Same footprint allowance as the cacti. Bushes and ground cover lean with the face too.
const PLANT_TILT = 0.16
const PLANT_STRETCH = 0.08
// Garden beds are walled and already hold palms, so these stay shrub-sized.
const GARDEN_PLANT_STRETCH = 0.05
// Air between footprints, so a plant stands on its own ground.
const STAND_GAP = 0.5
// Palms at the foot of the bluff on the ocean drive's waterfront, leaning out over the road so trucks on
// the inland lane pass under the fronds (asked for on 2026-12-21). t is where the sea runs beside the road
// and the bluff rises on the other side. They stand inside the trucks' reach. Placed last,
// with their own seed, clear of everything already standing, so nothing placed before them moves.
const OVERHANG = {
  t: [0.4484, 0.4731],
  step: [6.5, 9],
  // Meters from the centerline, inland: 4 m up the bluff, whose foot is about 11 m out. Any closer and the
  // chase camera clips the trunks.
  lateral: [15.2, 16.8],
  // Past the first two, which the trucks meet first, the rest stand looser: uneven gaps, some further
  // up the bluff, so they read as grown rather than planted in a row.
  looseStep: [8.5, 17],
  looseLateral: [15.2, 20.5],
  size: [1.75, 2.1],
  // Radians the whole tree tips toward the road on top of its own lean, and how far a lean may swing
  // off pointing straight at the road.
  tip: [0.16, 0.26],
  swing: 0.3,
  spacing: 5.5,
  // Meters clear of a spectator's feet. Tighter than CROWD_CLEAR: these stand right behind the shore crowd.
  people: 1.6,
}

function placeOverhangPalms(rand, crowdSpots, standing) {
  const placed = []
  const s0 = pointAtT(OVERHANG.t[0]).s
  const s1 = pointAtT(OVERHANG.t[1]).s
  const room = (x, z) =>
    standing.every((c) => Math.hypot(c.x - x, c.z - z) >= c.r + PALM_TRUNK) &&
    clear(x, z, placed, OVERHANG.spacing) &&
    crowdSpots.every((c) => Math.hypot(c.x - x, c.z - z) >= OVERHANG.people) &&
    !nearBillboard(x, z) && !nearPowerLine(x, z, 2) && !nearFence(x, z) &&
    plotHeight(x, z) > WATER_LEVEL + 0.8
  const loose = () => placed.length >= 2
  for (let s = s0 + rand() * 3; s < s1; ) {
    const p = pointAtS(s)
    const [d0, d1] = loose() ? OVERHANG.looseLateral : OVERHANG.lateral
    for (let k = 0; k < 8; k++) {
      // Inland is the negative side: (x - fz d, z + fx d).
      const d = d0 + rand() * (d1 - d0)
      const x = p.x - p.fz * d
      const z = p.z + p.fx * d
      if (!room(x, z)) continue
      placed.push({ x, z })
      break
    }
    const [a, b] = loose() ? OVERHANG.looseStep : OVERHANG.step
    s += a + rand() * (b - a)
  }
  return placed
}

// One fixed body carries them all.
function addTrunkPosts(physics) {
  if (!physics) return
  const { world, RAPIER } = physics
  const { h } = TRUNK_POST
  const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  for (const p of trunkPosts) {
    markWood(world.createCollider(
      RAPIER.ColliderDesc.cylinder(h / 2, p.r)
        .setTranslation(p.x, p.y + h / 2 - 0.3, p.z)
        .setFriction(0.6)
        .setCollisionGroups(WORLD_GROUPS),
      body,
    ))
  }
}

// A truck's far corner reaches this far past the reset line. Same figure the palms use.
const TRUCK_REACH = 2.8
// A few meters past the truck's reach. Farther than this and a low plant drops out of the cab view.
const PLANT_BAND = 2.4
// Pale washes beside the road. Red desert rock sits near a green/red ratio of 0.54;
// the washes sit above that, and the scrub stands go there, close to the track.
const FOREST_GREEN = 0.555
const FOREST_FLOOR = 0.545
const FOREST_GAP = 46
const FOREST_REACH = 40
const BRIDGE_STAND = 30
// Dev-menu gain and hue on palm and plant color maps. Cacti stay out of this list.
// The models load after the first look apply, so both are kept and painted on once the materials exist.
let palmGain = 1
const FOLIAGE_HUE = uniform(0)
const palmMaterials = []

export function setPalmBrightness(gain) {
  palmGain = gain
  for (const mat of palmMaterials) mat.color.copy(mat.userData.baseColor).multiplyScalar(gain)
}

export function setFoliageHue(degrees) {
  FOLIAGE_HUE.value = THREE.MathUtils.degToRad(degrees)
}

// Wind sway on palms and plants, all in the vertex shader. No extra meshes, draw calls or per-tree work on
// the CPU: the frame loop adds dt to one clock uniform (TSL's own `time` only runs under
// renderer.setAnimationLoop, which this game doesn't use). Runs after instancing, so the offset is in
// world space and every tree bends the same way.
const WIND_GAIN = uniform(1)
const WIND_CLOCK = uniform(0)
// Meters of sideways push per unit of authored bend, at gain 1. Heights here are pre-instance, and
// palms are scaled up ~2x, so at 0.1 a 12 m palm leaned only ~3° and read as still. At 0.22 the
// tallest crowns swing about 1.5 m each way, a 2 m plant about 0.5 m, a knee-high bush about 0.2 m.
const WIND_PUSH = 0.22
const WIND_DIR = new THREE.Vector2(0.8, 0.6)
// Radians per meter: the sway rolls across the field as a wave, and trees a few meters apart
// in one grove are visibly out of step.
const WIND_WAVE = vec2(0.17, 0.11)
const WIND_SPEED = 1.3
// Fronds and leaves flap on top of the sway, scaled by how far a vertex sits from the stem axis,
// so trunks stay rigid and frond tips move most. Meters of flap per meter of reach, at gain 1.
const FLUTTER = 0.075
const FLUTTER_SPEED = 3.6
const foliageMaterials = new Set()
let windOn = true

function windSwayNode() {
  // Authored height above the root. h²/(h+0.3): the root stays planted, everything above bends about
  // linearly with height, so short plants still move enough to read.
  const h = max(positionGeometry.y, 0)
  const bend = h.mul(h).div(h.add(0.3))
  const phase = WIND_CLOCK.mul(WIND_SPEED).add(dot(positionLocal.xz, WIND_WAVE))
  // A main sway, a faster gust on top, and a slight downwind lean.
  const sway = sin(phase).add(sin(phase.mul(2.3).add(1.7)).mul(0.35)).add(0.3)
  const push = bend.mul(sway).mul(WIND_GAIN).mul(WIND_PUSH)
  // Reach past the stem; each frond gets its own phase from where it sits in the model.
  const reach = max(length(attribute('fromStem', 'vec2')).sub(0.25), 0)
  const leafPhase = WIND_CLOCK.mul(FLUTTER_SPEED).add(dot(positionGeometry.xz, vec2(1.9, 2.6))).add(phase)
  const flap = sin(leafPhase).add(sin(leafPhase.mul(1.7).add(0.9)).mul(0.4)).mul(reach).mul(WIND_GAIN).mul(FLUTTER)
  return positionLocal.add(vec3(push.mul(WIND_DIR.x).add(flap.mul(0.35 * WIND_DIR.x)), flap, push.mul(WIND_DIR.y).add(flap.mul(0.35 * WIND_DIR.y))))
}

// The farthest windSwayNode can move a vertex, in meters at gain 1, for culling. Same terms, each at its peak.
function swayReach({ geometry, material }) {
  if (!foliageMaterials.has(material)) return 0
  const h = Math.max(geometry.boundingBox.max.y, 0)
  const stem = geometry.attributes.fromStem
  let reach = 0
  for (let i = 0; i < stem.count; i++) reach = Math.max(reach, Math.hypot(stem.getX(i), stem.getY(i)) - 0.25)
  return ((h * h) / (h + 0.3)) * 1.65 * WIND_PUSH + reach * 1.4 * FLUTTER
}

// Where each vertex sits from the stem, for the flap above. Stems stand on the root's axis, except on a
// leaning palm: there it is the trunk's own middle at that height, and the trunk's tip for the fronds.
function markStem(parts, lean) {
  for (const { name, geometry } of parts) {
    const pos = geometry.attributes.position
    const from = new Float32Array(pos.count * 2)
    for (let i = 0; i < pos.count; i++) {
      const stem = !lean ? { x: 0, z: 0 } : name.includes('Trunk') ? lean.stemAt(pos.getY(i)) : lean
      from[i * 2] = pos.getX(i) - stem.x
      from[i * 2 + 1] = pos.getZ(i) - stem.z
    }
    geometry.setAttribute('fromStem', new THREE.BufferAttribute(from, 2))
  }
}

// Dev-menu gloss and metallic for all green leaves, palms and low plants alike. Gloss is how much they reflect
// of what the pack's materials would; it also sharpens or spreads the highlight, and at LEAF_SHINE the
// roughness is left as authored. `gloss` below scales each roughness map to the low plants' average (palms 0.42, plants
// 0.33). Trunks, dry sprigs and cacti keep their own finish.
const LEAF_SHINE = 0.5
const LEAVES = { PalmLeaves: { gloss: 0.33 / 0.42 }, Vegetation: { gloss: 1 } }
let leafGloss = LEAF_SHINE
let leafMetallic = 0
const leafCopies = new Map()

// The standard material has no reflection strength, so leaves move to the physical one.
function dimLeaves(parts) {
  for (const part of parts) {
    const source = part.material
    const leaf = LEAVES[source.name]
    if (!leaf) continue
    if (!leafCopies.has(source)) {
      const material = new THREE.MeshPhysicalMaterial()
      THREE.MeshStandardMaterial.prototype.copy.call(material, source)
      // The pack's map would scale the metallic slider down to nothing.
      material.metalnessMap = null
      material.userData.baseRoughness = source.roughness * leaf.gloss
      leafCopies.set(source, material)
      paintFinish(material)
    }
    part.material = leafCopies.get(source)
  }
}

function paintFinish(material) {
  material.specularIntensity = leafGloss
  material.roughness = material.userData.baseRoughness * 2 ** ((LEAF_SHINE - leafGloss) * 2)
  material.metalness = leafMetallic
}

export function setLeafFinish(gloss, metallic) {
  leafGloss = gloss
  leafMetallic = metallic
  for (const material of leafCopies.values()) paintFinish(material)
}

function applyWind(material) {
  material.positionNode = windOn ? windSwayNode() : null
  material.needsUpdate = true
}

// Called once a frame. Wrapped so the float keeps its precision over a long session.
export function advanceWind(dt) {
  WIND_CLOCK.value = (WIND_CLOCK.value + dt) % 10000
}

// 0 drops the node entirely, so the vertex shader costs nothing extra while wind is off.
export function setWind(gain) {
  WIND_GAIN.value = gain
  const on = gain > 0
  if (on === windOn) return
  windOn = on
  for (const mat of foliageMaterials) applyWind(mat)
}

const GROVES = 10
const GROVE_SIZE = [3, 7]
// Groves are short clumps along the road, in a band starting right at PALM_NEAR.
const GROVE_LENGTH = 10
const GROVE_DEPTH = 4.5
const GROVE_GAP = 30
const PALM_SPACING = 3.4
// Meters past the reset line. A truck's center stops at the line; its far corner reaches 2.8 m
// past it, and the widest scaled trunk is 0.92 m in radius, so a truck in bounds can't touch a palm. One in
// the slack past the line can, and meets its trunk (TRUNK_POST).
const PALM_NEAR = 3.75

// Megascans canyon sandstone boulder, ~1 m across at source; blown up to outcrop size so its 625 tris pay their way.
const BOULDERS = { url: '/models/canyon_boulder.glb', count: 50, width: [9, 36], height: [1.1, 2.1], tilt: 0.45 }
// Mean linear albedo of the scan's color map (UV padding excluded); instances are tinted from this to the ground they sit on.
const ROCK_ALBEDO = [0.124, 0.041, 0.021]
// Rock against the sand around it: a touch darker, so it still reads as stone.
const ROCK_SHADE = 0.8
const BOULDER_FAR = 120
const BOULDER_RING = 8

// The stylized rocks pack, split into 11 rocks by scripts/rocks_small_blender.py. Clusters line the road
// from the berm's lip to past the reset line. They have no colliders, so the ones trucks can reach stay small.
const ROCKLETS = { url: '/models/rocks_small.glb', clusters: 340, perCluster: [2, 7], spread: 3, tilt: 0.35 }
const ROCKLET_LIFT = [0.8, 1.25]
// Meters from the centerline.
const ROCKLET_BAND = [7.2, 25]
// Widest rocklet the trucks can reach. They have no collider, so a bigger one would be driven through.
const ROCKLET_DRIVABLE_MAX = 0.8
// Footprint width: from the smallest, up to the second value by the road and the third at the band's far side.
// About 1.6x the pack's first sizes at the small end and 1.15x at the far end, so pebbles read from the cab
// without the big ones turning into boulders. Every rock's edge stays outside ROCKLET_BAND[0].
const ROCKLET_WIDTH = [0.48, 1.1, 2.6]
// Pick weights by object name; 1 when unlisted. After the decimation every rock is 36 to 159 faces
// (the slab, Rock_03, is the most), so none is held back for cost any more.
const ROCKLET_WEIGHT = {}
// Mean linear albedo of the pack's color map, printed by the script.
const ROCKLET_ALBEDO = [0.28, 0.256, 0.223]
// Small rocks are mostly side faces turned from the sun. Under the scene's sun (33 degrees up), hemisphere
// and environment light, a rounded rock seen from the cab gets 0.76 to 0.85 of the light flat ground gets,
// so the albedo is lifted by about 1/0.8 for the lit rock to come out the ground's color.
const ROCKLET_SHADE = 1.25
// The big TankU rocks keep the lift they were tuned with.
const TANKU_SHADE = 1.15
// The ground shader's lawn blend: GRASS_WEIGHT through its height fray (src/track/groundMaterial.js),
// against the 0.34 that groundColorAt uses. On solid lawn the shader paints all grass.
const LAWN_SHADER_WEIGHT = 0.72
const LAWN_SHADER_SOFTEN = 0.525
const LAWN_CPU_WEIGHT = 0.34
// TankU Rocks_low through Rocks_low.004, via scripts/rocks_from_tanku_blender.py.
// Authored size, so the 1 m stone and the 6 m one stay different rocks.
const TANKU_ROCKS = { url: '/models/tanku_rocks.glb', count: 32, scale: [0.9, 1.15], tilt: 0.22 }
// Mean linear albedo of the pack map. It is neutral gray; instances are tinted onto the sand
// the same way the small rocks are, so these read sandy instead of flat gray.
const TANKU_ALBEDO = [0.165, 0.175, 0.174]
const TANKU_ROCK_WEIGHT = {
  RockLow_01: 1.3, RockLow_02: 0.4, RockLow_03: 0.22, RockLow_04: 0.65, RockLow_05: 1,
}
const BRIDGE_CLEAR = 34

// The lawn around the lighthouse. It covers the island's soil; the shader keeps it off the beach.
const LIGHTHOUSE_LAWN = { x: 198, z: 77, a: 38, b: 33 }
// Low planting only, in clumps with open grass between them, so the island stays open and the tower clear.
const LIGHTHOUSE_PLANTS = { clumps: 17, perClump: [5, 8], spread: 3.6, gap: 6.5, scale: [1.2, 1.8], tallest: 2.6 }
// Small groves with room between them. room keeps trunks far enough out that fronds clear the tower and the path.
const LIGHTHOUSE_PALMS = { groves: 5, perGrove: [2, 4], spread: 5, gap: 12, room: 4 }
// Past the 3.7 m tower base, and the half-width of the open path from its door toward the road.
const LIGHTHOUSE_BASE = 5
const LIGHTHOUSE_PATH = 2.2
// Outcrops this close to the tower are not drawn. Covers the headland out to the inlet.
const LIGHTHOUSE_OPEN = 48

const GROUND = { x0: -250, x1: 250, z0: -190, z1: 190 }
// Past the reset line so trucks in bounds don't reach them, but close enough to frame the road.
const NEAR = 2.5
// Within a patch the plants stand a few meters apart; patches themselves stay separate.
const CACTUS_SPACING = 4.8
const CACTUS_PATCH_GAP = 18
const CACTUS_NEAR = 3.2
const CACTUS_DEPTH = 6.5
// Positive lateral is the driver's left: the shore, outside the loop.
const SHORE_SIDE = 0.86
// Trunk only. Fronds are overhead, so shrubs can stand in the shade under them.
const PALM_TRUNK = 1.15
const CROWD_CLEAR = 6

function mulberry32(seed) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function crowdGrid(people) {
  const cells = new Map()
  for (const p of people) {
    const key = `${Math.floor(p.x / CROWD_CLEAR)},${Math.floor(p.z / CROWD_CLEAR)}`
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key).push(p)
  }
  return (x, z) => {
    const cx = Math.floor(x / CROWD_CLEAR)
    const cz = Math.floor(z / CROWD_CLEAR)
    for (let dx = -1; dx <= 1; dx++) {
      for (let dz = -1; dz <= 1; dz++) {
        for (const p of cells.get(`${cx + dx},${cz + dz}`) ?? []) {
          if (Math.hypot(p.x - x, p.z - z) < CROWD_CLEAR) return true
        }
      }
    }
    return false
  }
}

function clear(x, z, placed, spacing) {
  for (const p of placed) if (Math.hypot(p.x - x, p.z - z) < spacing) return false
  return true
}

function fits(x, z, nearCrowd) {
  if (x < GROUND.x0 || x > GROUND.x1 || z < GROUND.z0 || z > GROUND.z1) return false
  if (Math.hypot(x, z) < 8 || nearStartArch(x, z) || nearCrowd(x, z) || nearLighthouse(x, z) || nearBillboard(x, z) || nearVillas(x, z) || nearVillaLane(x, z, 2) || nearPowerLine(x, z) || nearFence(x, z) || nearFoodTruck(x, z) || nearParkedCar(x, z) || nearTvVan(x, z)) return false
  if (onBay(x, z) || pastReach(x, z) < NEAR) return false
  const y = plotHeight(x, z)
  if (y < WATER_LEVEL + 0.8) return false
  const slope = Math.max(
    Math.abs(plotHeight(x + 1, z) - plotHeight(x - 1, z)),
    Math.abs(plotHeight(x, z + 1) - plotHeight(x, z - 1)),
  )
  return slope <= 1.4
}

function roadSide(rand) {
  return rand() < SHORE_SIDE ? 1 : -1
}

function besideRoad(rand, far) {
  const p = pointAtS(scatterS(rand()))
  const lateral = (rand() < 0.5 ? -1 : 1) * (17 + NEAR + rand() ** 1.4 * far)
  return { x: p.x + p.fz * lateral, z: p.z - p.fx * lateral }
}

// The point `past` meters beyond the reset line, square off the road at s. Canyon floors push the
// line out, so step outward until the nearest-track distance agrees.
function pastLine(s, side, past) {
  const p = pointAtS(s)
  let lateral = 17 + past
  let x = 0
  let z = 0
  for (let i = 0; i < 4; i++) {
    x = p.x + p.fz * lateral * side
    z = p.z - p.fx * lateral * side
    const miss = past - pastReach(x, z)
    if (Math.abs(miss) < 0.2) break
    lateral += miss
  }
  return { x, z }
}

// Garden trees from neighbourhood.js. Own seed, so the roadside groves stay put.
function gardenPalms() {
  const spots = []
  for (const lot of LOTS) {
    for (const palm of lot.palms ?? []) spots.push({ x: lot.x + palm.x, z: lot.z + palm.z })
  }
  spots.push(...BEACH_PALMS.map((p) => ({ ...p })))
  return spots
}

// The cones that marked the beds are gone. A bush or small plant from the pack
// stands there instead, scaled to the open soil and kept off the palm trunks.
function placeGardenPlants(rand, kinds) {
  const shrubs = kinds.filter((k) => k.height >= 0.5)
  const spots = []
  const trunk = 0.85
  for (const lot of LOTS) {
    const trunks = (lot.palms ?? []).map((p) => ({ x: lot.x + p.x, z: lot.z + p.z }))
    for (const bed of lot.beds) {
      const want = bed.w > 2 ? 4 : 2
      const anchors = [[bed.x, bed.z]]
      if (bed.w > 2) {
        anchors.push(
          [bed.x - bed.w * 0.28, bed.z - bed.d * 0.22],
          [bed.x + bed.w * 0.26, bed.z + bed.d * 0.18],
        )
      }
      const here = []
      for (let n = 0; n < want; n++) {
        for (let t = 0; t < 36; t++) {
          const hx = bed.w / 2 - 0.38
          const hz = bed.d / 2 - 0.38
          if (hx < 0.05 || hz < 0.05) break
          const local = t < anchors.length ? anchors[(n + t) % anchors.length] : null
          const lx = local ? local[0] : bed.x + (rand() - 0.5) * 2 * hx
          const lz = local ? local[1] : bed.z + (rand() - 0.5) * 2 * hz
          const x = lot.x + lx
          const z = lot.z + lz
          let room = Math.min(bed.w / 2 - Math.abs(lx - bed.x), bed.d / 2 - Math.abs(lz - bed.z))
          for (const p of trunks) room = Math.min(room, Math.hypot(p.x - x, p.z - z) - trunk)
          for (const p of here) room = Math.min(room, Math.hypot(p.x - x, p.z - z) - p.r - 0.3)
          if (room < 0.42) continue
          const fit = shrubs.filter((k) => {
            const scale = Math.min(room / k.radius, 1.25 / k.height, 1.15)
            return scale >= 0.62 && k.height * scale >= 0.5
          })
          if (!fit.length) continue
          const kind = pickKind(rand, fit, fit.reduce((sum, k) => sum + k.weight, 0))
          const scale = Math.min(room / kind.radius, 1.25 / kind.height, 1.15)
          const spot = { x, z, scale, kind, r: kind.radius * scale }
          here.push(spot)
          spots.push(spot)
          break
        }
      }
    }
  }
  return spots
}

function placePalms(rand, nearCrowd) {
  const palms = []
  const groves = []
  for (let tries = 0; tries < GROVES * 160 && groves.length < GROVES; tries++) {
    const s = scatterS(rand())
    const side = roadSide(rand)
    const c = pastLine(s, side, PALM_NEAR)
    if (!clear(c.x, c.z, palms, GROVE_GAP)) continue
    const members = growGrove(rand, s, side, nearCrowd, palms)
    if (members.length < 3) continue
    palms.push(...members)
    groves.push(members)
  }
  return { palms, groves }
}

function growGrove(rand, s, side, nearCrowd, palms, keep = () => true, most = Infinity) {
  const want = Math.min(most, GROVE_SIZE[0] + Math.floor(rand() * (GROVE_SIZE[1] - GROVE_SIZE[0] + 1)))
  const members = []
  for (let k = 0; k < want * 16 && members.length < want; k++) {
    // Front row hugs the line; the rest step back a little so the grove has depth.
    const { x, z } = pastLine(s + (rand() - 0.5) * 2 * GROVE_LENGTH, side, PALM_NEAR + rand() ** 1.8 * GROVE_DEPTH)
    if (!clear(x, z, palms, PALM_SPACING) || !clear(x, z, members, PALM_SPACING) || pastReach(x, z) < PALM_NEAR - 0.1 || !fits(x, z, nearCrowd)) continue
    if (!keep(x, z)) continue
    members.push({ x, z })
  }
  return members
}

// 15% more palms on top of the original groves, greenest roadside soil first. Own seed and placed
// after the cacti, so the first ten groves and every cactus stay where they were.
const EXTRA_PALMS = 0.15
function placeGreenGroves(rand, nearCrowd, palms, groves, cacti) {
  const target = Math.ceil(palms.length * EXTRA_PALMS)
  const keep = (x, z) => clear(x, z, cacti, 6)
  const spots = []
  for (let d = 0; d < SCATTER_LENGTH; d += 6) {
    const s = scatterS(d / SCATTER_LENGTH)
    for (const side of [-1, 1]) {
      const c = pastLine(s, side, PALM_NEAR + GROVE_DEPTH / 2)
      spots.push({ s, side, c, g: soilGreen(c.x, c.z) })
    }
  }
  // Green washes first, then the rest of the loop in a shuffled order as a fallback.
  const green = spots.filter((p) => p.g >= FOREST_FLOOR).sort((a, b) => b.g - a.g)
  const rest = spots.filter((p) => p.g < FOREST_FLOOR).map((p) => ({ p, k: rand() })).sort((a, b) => a.k - b.k).map((o) => o.p)
  let added = 0
  for (const { s, side, c } of [...green, ...rest]) {
    if (added >= target) break
    if (!clear(c.x, c.z, palms, GROVE_GAP) || !keep(c.x, c.z)) continue
    const members = growGrove(rand, s, side, nearCrowd, palms, keep, Math.max(3, target - added))
    if (members.length < 3) continue
    palms.push(...members)
    groves.push(members)
    added += members.length
  }
  return added
}

// Small stands past the reset line, kept off the palm groves so the two read as different patches.
function placeCacti(total, rand, nearCrowd, palms, room = () => true, depth = CACTUS_DEPTH, minPatch = 2) {
  const placed = []
  const ok = (x, z, extra) => clear(x, z, placed, CACTUS_SPACING) && clear(x, z, extra, CACTUS_SPACING) && clear(x, z, palms, 6) && fits(x, z, nearCrowd) && room(x, z)
  for (let tries = 0; tries < total * 40 && placed.length < total; tries++) {
    const s = scatterS(rand())
    const side = roadSide(rand)
    const anchor = pastLine(s, side, CACTUS_NEAR + rand() ** 1.6 * depth)
    if (!ok(anchor.x, anchor.z, []) || !clear(anchor.x, anchor.z, placed, CACTUS_PATCH_GAP)) continue
    const want = Math.min(2 + Math.floor(rand() * 3), total - placed.length)
    const patch = [{ x: anchor.x, z: anchor.z }]
    const frame = pointAtS(s)
    for (let k = 0; k < want * 12 && patch.length < want; k++) {
      const along = (rand() < 0.5 ? -1 : 1) * (CACTUS_SPACING + rand() * 2.6)
      const out = (rand() - 0.55) * 4.5
      const x = anchor.x + frame.fx * along + frame.fz * side * out
      const z = anchor.z + frame.fz * along - frame.fx * side * out
      if (!ok(x, z, patch)) continue
      patch.push({ x, z })
    }
    if (patch.length < minPatch) continue
    placed.push(...patch)
  }
  return placed
}

function footprint(x, z, r) {
  const ring = []
  for (let k = 0; k < BOULDER_RING; k++) {
    const a = (k / BOULDER_RING) * Math.PI * 2
    ring.push({ x: x + Math.cos(a) * r, z: z + Math.sin(a) * r })
  }
  return ring
}

// The whole footprint, not just the center, has to stay off the road, the crowd and the arch.
function boulderFits(x, z, r, nearCrowd) {
  if (!fits(x, z, nearCrowd)) return false
  if (nearLighthouse(x, z, r) || nearBillboard(x, z, r)) return false
  if (nearPaddock(x, z, r + 4) || nearVillas(x, z, r)) return false
  if (nearPowerLine(x, z, r) || nearFence(x, z, r)) return false
  return footprint(x, z, r * 0.75).every(
    (p) =>
      pastReach(p.x, p.z) > NEAR &&
      !nearCrowd(p.x, p.z) &&
      !nearStartArch(p.x, p.z) &&
      !nearVillas(p.x, p.z) &&
      !nearVillaLane(p.x, p.z, 1) &&
      !nearPaddock(p.x, p.z, 2) &&
      !nearPowerLine(p.x, p.z) &&
      !nearFence(p.x, p.z),
  )
}

// Half frame the road, half sit out in open country; big ones sometimes shed a smaller neighbor.
function placeBoulders(rand, nearCrowd, avoid) {
  const placed = []
  const [w0, w1] = BOULDERS.width
  const tryAt = (x, z, width) => {
    const r = width / 2
    if (!clear(x, z, avoid, r + 3)) return false
    if (placed.some((b) => Math.hypot(b.x - x, b.z - z) < (b.width + width) * 0.42)) return false
    if (!boulderFits(x, z, r, nearCrowd)) return false
    placed.push({ x, z, width })
    return true
  }
  for (let tries = 0; tries < BOULDERS.count * 80 && placed.length < BOULDERS.count; tries++) {
    const width = w0 + rand() ** 1.6 * (w1 - w0)
    const c =
      rand() < 0.5
        ? besideRoad(rand, BOULDER_FAR)
        : { x: GROUND.x0 + rand() * (GROUND.x1 - GROUND.x0), z: GROUND.z0 + rand() * (GROUND.z1 - GROUND.z0) }
    if (!tryAt(c.x, c.z, width) || width < 18 || rand() > 0.45) continue
    const small = w0 + rand() * (width * 0.5 - w0)
    const a = rand() * Math.PI * 2
    const d = (width + small) * 0.45
    tryAt(c.x + Math.cos(a) * d, c.z + Math.sin(a) * d, small)
  }
  return placed
}

// Sea stacks and shore rocks along the ocean drive, the same canyon rock standing in the
// water. s and lateral (the sea is on the positive side) place them past the bank; base is
// the foot, in meters under the surface. All out of a truck's reach, so no colliders.
const SEA_ROCKS = [
  // [s, lateral, width, lift, base, turn]
  [660, 27, 9, 1.1, 3, 0.4], [686, 12.2, 3, 0.8, 0.41, 0.7],
  [694, 34, 8, 1.2, 3, 2.9], [701, 12.6, 3.6, 0.8, 0.45, 4.1], [706, 18.5, 5, 1, 0.9, 5.2], [716, 30, 13, 1.7, 5, 3.4],
  [722, 12, 2.6, 0.8, 0.36, 1.9], [728, 21, 5, 0.9, 0.9, 0.2], [737, 12.8, 3.8, 0.9, 0.5, 2.6], [744, 26, 9, 1.3, 3.5, 4.8],
  [751, 12.4, 2.8, 0.8, 0.36, 3.7], [757, 37, 15, 1.6, 5.5, 1.6], [762, 15, 4.4, 1, 0.68, 5.6], [770, 22, 7, 1.1, 2.6, 0.9],
  [778, 14, 4, 0.9, 0.54, 3.1], [784, 25, 8, 1.2, 3, 2.3],
]

// Off until the sea floor's depth is settled: the bottom is too deep here, so they read as floating.
const SHOW_SEA_ROCKS = false

function seaRockSpots() {
  return SEA_ROCKS.map(([s, lateral, width, lift, base, ry]) => {
    const p = pointAtS(s)
    return { x: p.x + p.fz * lateral, z: p.z - p.fx * lateral, width, lift, y: WATER_LEVEL - base, rx: 0.12, ry, rz: -0.1, hidden: !SHOW_SEA_ROCKS }
  })
}

// Beach loop (track.js BAY). The scatter skips it, so everything here is placed on purpose.
//
// Mega-rocks frame the road: a wall of them between the climb and the villas' street, which is
// narrower than a real one and must not be seen end on, and outcrops where the sand meets the sea.
// All past a truck's reach, so no colliders. [x, z, width, lift, turn]
const BAY_ROCKS = [
  // Between the loop and the villas, from the top of the climb down to the water.
  [-99.5, -110.5, 12, 1.7, 0.5], [-101.8, -123.5, 12, 2.1, 2.2], [-102, -140, 15, 1.7, 3.9], [-112, -155, 12, 1.8, 5.3],
  // Where the beach runs out, either end of the bay.
  [-172, -153, 16, 2.1, 1.1], [-182.5, -106, 14, 1.6, 4.4], [-174, -68, 13, 1.9, 2.9],
  // Smaller ones along the water's edge.
  [-148, -155.8, 6.5, 2.5, 3.4], [-130, -154.5, 7, 1.9, 4.9],
  // Across the ground the old road used, so nobody sees a shortcut there.
  [-95, -67, 13, 1.2, 0.9],
]

// Lawns over the soil inside the loop: the bay end, the middle, along the road off the bridge, the neck,
// and the old roadbed.
const PARK_LAWNS = [
  { x: -142, z: -118, a: 21, b: 20 },
  { x: -134, z: -101, a: 23, b: 17 },
  { x: -133, z: -78, a: 14, b: 15 },
  { x: -119, z: -82, a: 19, b: 15 },
  { x: -102, z: -71, a: 22, b: 13 },
].map((lawn) => ({ ...lawn, fx: 1, fz: 0, lx: 0, lz: 1 }))
// And on the sea side of the road, off the bridge. The sand at the water shows past the soil there
// (track.js seaSoil).
const SEA_LAWNS = [
  { x: -163, z: -65, a: 13, b: 13 },
  { x: -171, z: -78, a: 16, b: 14 },
  { x: -175, z: -90, a: 17, b: 14 },
  { x: -174, z: -103, a: 14, b: 13 },
].map((lawn) => ({ ...lawn, fx: 1, fz: 0, lx: 0, lz: 1 }))
// The whole park as one patch, so the tallest palms stand in its middle.
const PARK_HEART = { x: -137, z: -109, a: 26, b: 26, fx: 1, fz: 0, lx: 0, lz: 1 }
const PARK_PALMS = { count: 15, spacing: 4.4 }
const PARK_PLANTS = { clumps: 80, perClump: [6, 11], spread: 3, gap: 2.7, scale: [1.3, 2.1], tallest: 3.4 }
// Plants start this far past the reset line. Closer than TRUCK_REACH: the fence stops a truck first.
const PARK_EDGE = 1.4
// Palms on the sand between the rocks by the villas, and where the beach starts.
const BAY_PALMS = [
  [{ x: -107, z: -132 }, { x: -103.8, z: -130.5 }, { x: -105.5, z: -117 }],
  [{ x: -166.5, z: -66 }, { x: -165, z: -61.5 }, { x: -171, z: -62 }],
  [{ x: -174.5, z: -99 }, { x: -171.5, z: -93 }, { x: -168.5, z: -97.5 }],
]
// Dry sprigs in the sand at the foot of the rocks.
const BAY_SPRIGS = { perRock: 7, scale: [1.2, 1.8] }

function inPark(x, z) {
  const road = nearestOnTrack(x, z)
  return inBay(road.t) && road.lateral < 0 && road.s > BAY_START.s + 25 && road.s < BAY_END.s - 10
}

function bayRockSpots() {
  return BAY_ROCKS.map(([x, z, width, lift, ry]) => ({ x, z, width, lift, rx: 0.1, ry, rz: -0.08 }))
}

// On the park's lawn, off the fence and the people behind it.
function parkFits(x, z, radius) {
  if (!onBay(x, z) || nearestOnTrack(x, z).lateral >= 0) return false
  if (pastReach(x, z) < PARK_EDGE + radius * 0.6 || nearPowerLine(x, z, radius) || nearFence(x, z, radius)) return false
  return PARK_LAWNS.some((lawn) => onSolidGrass(lawn, x, z)) && grassGround(x, z)
}

function placeParkPalms(rand, taken) {
  const palms = []
  const { count, spacing } = PARK_PALMS
  for (let tries = 0; tries < count * 200 && palms.length < count; tries++) {
    const x = PARK_HEART.x + (rand() * 2 - 1) * PARK_HEART.a
    const z = PARK_HEART.z + (rand() * 2 - 1) * PARK_HEART.b
    if (pastReach(x, z) < PALM_NEAR || !parkFits(x, z, PALM_TRUNK) || !clear(x, z, palms, spacing) || overlaps(x, z, PALM_TRUNK, taken)) continue
    palms.push({ x, z })
  }
  return palms
}

function placeBaySprigs(rand, kinds, taken) {
  const dry = kinds.filter((k) => k.name.startsWith('Dry_'))
  const placed = []
  if (!dry.length) return placed
  const weight = dry.reduce((n, k) => n + k.weight, 0)
  const { perRock, scale: range } = BAY_SPRIGS
  for (const rock of bayRockSpots()) {
    let here = 0
    for (let k = 0; k < perRock * 14 && here < perRock; k++) {
      const kind = pickKind(rand, dry, weight)
      const scale = range[0] + rand() * (range[1] - range[0])
      const ang = rand() * Math.PI * 2
      const dist = rock.width * (0.5 + rand() * 0.22)
      const x = rock.x + Math.cos(ang) * dist
      const z = rock.z + Math.sin(ang) * dist
      const r = kind.radius * scale
      if (pastReach(x, z) < TRUCK_REACH + r || nearVillas(x, z, r) || plotHeight(x, z) < WATER_LEVEL + 0.6) continue
      if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < 1.4) || overlaps(x, z, r * 0.4, taken)) continue
      placed.push({ x, z, scale, kind, r })
      here++
    }
  }
  return placed
}

function rockletFits(x, z, nearCrowd, bridge) {
  if (x < GROUND.x0 || x > GROUND.x1 || z < GROUND.z0 || z > GROUND.z1) return false
  if (Math.hypot(x, z) < 8 || nearStartArch(x, z) || nearCrowd(x, z) || nearLighthouse(x, z) || nearBillboard(x, z) || nearVillas(x, z) || nearFoodTruck(x, z) || nearParkedCar(x, z) || nearTvVan(x, z) || nearVillaLane(x, z, 1.5) || nearPowerLine(x, z) || nearFence(x, z)) return false
  if (Math.hypot(x - bridge.x, z - bridge.z) < BRIDGE_CLEAR || roadDistance(x, z) < ROCKLET_BAND[0]) return false
  if (nearPaddock(x, z, 1.5) || inPark(x, z)) return false
  const road = nearestOnTrack(x, z)
  if (nearBridge(road.s, 2) && road.dist < 14) return false
  const y = plotHeight(x, z)
  if (y < WATER_LEVEL + 0.4) return false
  const slope = Math.max(
    Math.abs(plotHeight(x + 1, z) - plotHeight(x - 1, z)),
    Math.abs(plotHeight(x, z + 1) - plotHeight(x, z - 1)),
  )
  return slope <= 1.4
}

// Loose clusters hugging the road, thinning and growing toward the band's far side.
function placeRocklets(rand, nearCrowd, plants, boulders) {
  const placed = []
  const bridge = pointAtS(BRIDGE_S)
  const [band0, band1] = ROCKLET_BAND
  const [w0, wNear, wFar] = ROCKLET_WIDTH
  const tryAt = (x, z) => {
    if (!rockletFits(x, z, nearCrowd, bridge)) return
    const far = Math.min(1, Math.max(0, (roadDistance(x, z) - band0) / (band1 - band0)))
    let width = w0 + rand() ** 2.2 * (wNear + (wFar - wNear) * far - w0)
    // Trucks pass through rocklets, so inside the drivable band they stay pebble-sized. Clamped after the draw.
    if (pastReach(x, z) < width / 2) width = Math.min(width, ROCKLET_DRIVABLE_MAX)
    if (roadDistance(x, z) < band0 + width / 2) return
    if (!clear(x, z, plants, 1.4 + width / 2)) return
    if (boulders.some((b) => Math.hypot(b.x - x, b.z - z) < b.width / 2 + width)) return
    if (placed.some((r) => Math.hypot(r.x - x, r.z - z) < (r.width + width) * 0.5)) return
    placed.push({ x, z, width })
  }
  for (let c = 0; c < ROCKLETS.clusters; c++) {
    const p = pointAtS(scatterS(rand()))
    const lateral = (rand() < 0.5 ? -1 : 1) * (band0 + rand() ** 1.7 * (band1 - band0))
    const cx = p.x + p.fz * lateral
    const cz = p.z - p.fx * lateral
    const [n0, n1] = ROCKLETS.perCluster
    const want = n0 + Math.floor(rand() * (n1 - n0 + 1))
    for (let k = 0; k < want; k++) {
      const a = rand() * Math.PI * 2
      const r = k === 0 ? 0 : rand() ** 0.7 * ROCKLETS.spread
      tryAt(cx + Math.cos(a) * r, cz + Math.sin(a) * r)
    }
  }
  return placed
}

// The ground shader's height fray at mean height: the larger side wins outright past `soften`.
function frayMean(patch, soften) {
  const cut = Math.max(patch, 1 - patch) - soften
  const g = Math.max(patch - cut, 0)
  return g / (g + Math.max(1 - patch - cut, 0))
}

// Tints are set once the lawns are down (tintRocklets). Here each spot keeps the ground color
// without lawn: setForestPatches has not run yet, so groundColorAt leaves the grass out.
function addRocklets(drawn, parts, spots, rand) {
  if (!spots.length) return null
  layRock(parts)
  const tall = unitRock(parts)
  const dummy = new THREE.Object3D()
  const meshes = parts.map(({ geometry, material }) => new THREE.InstancedMesh(geometry, material, spots.length))
  spots.forEach((p, j) => {
    p.bare = groundColorAt(p.x, p.z, [0, 0, 0])
    p.shade = ROCKLET_SHADE * (0.9 + rand() * 0.2)
    const lift = ROCKLET_LIFT[0] + rand() * (ROCKLET_LIFT[1] - ROCKLET_LIFT[0])
    const tx = (rand() - 0.5) * ROCKLETS.tilt
    const tz = (rand() - 0.5) * ROCKLETS.tilt
    const sink = 0.15 * tall * lift * p.width + Math.sin(Math.max(Math.abs(tx), Math.abs(tz))) * p.width * 0.5
    dummy.position.set(p.x, terrainHeight(p.x, p.z) - sink, p.z)
    dummy.rotation.set(tx, rand() * Math.PI * 2, tz)
    dummy.scale.set(p.width, p.width * lift, p.width)
    dummy.updateMatrix()
    if (p.hidden) dummy.matrix.makeScale(0, 0, 0).setPosition(dummy.position)
    for (const mesh of meshes) mesh.setMatrixAt(j, dummy.matrix)
  })
  for (const mesh of meshes) {
    // Under a texel on the 130 m shadow map, so they only receive.
    mesh.castShadow = false
    mesh.receiveShadow = true
    drawn.push(mesh)
  }
  return { meshes, spots }
}

// After setForestPatches. groundColorAt now mixes the lawn in at its own 0.34; the shader paints it
// far stronger, so the lawn share is rescaled from the bare color to what the ground shows.
function tintRocklets({ meshes, spots }) {
  const tint = new THREE.Color()
  const soil = [0, 0, 0]
  spots.forEach((p, j) => {
    groundColorAt(p.x, p.z, soil)
    const cpu = LAWN_CPU_WEIGHT * grassCoverAt(p.x, p.z)
    const gain = cpu > 1e-4 ? frayMean(cpu * (LAWN_SHADER_WEIGHT / LAWN_CPU_WEIGHT), LAWN_SHADER_SOFTEN) / cpu : 0
    tint.setRGB(...p.bare.map((g, c) => ((g + (soil[c] - g) * gain) * p.shade) / ROCKLET_ALBEDO[c]), THREE.LinearSRGBColorSpace)
    for (const mesh of meshes) mesh.setColorAt(j, tint)
  })
}

// A plant is its meshes baked into its root's space, one { geometry, material } per part.
function bakeParts(root) {
  root.updateMatrixWorld(true)
  const inverse = root.matrixWorld.clone().invert()
  const parts = []
  root.traverse((o) => {
    if (!o.isMesh) return
    const geometry = o.geometry.clone().applyMatrix4(inverse.clone().multiply(o.matrixWorld))
    const material = o.material
    if (material.map) material.map.anisotropy = 8
    // The pack ships fronds as alpha BLEND, which sorts badly; cut them out instead.
    if (material.transparent) {
      material.transparent = false
      material.depthWrite = true
      material.alphaTest = 0.5
      material.side = THREE.DoubleSide
    }
    parts.push({ name: o.name, geometry, material })
  })
  return parts
}

async function loadPlant(url) {
  return bakeParts((await new GLTFLoader().loadAsync(url)).scene)
}

async function loadPlants(url) {
  return (await new GLTFLoader().loadAsync(url)).scene.children.map((child) => {
    const parts = bakeParts(child)
    if (child.name === LEANING_PALM) parts.lean = leanOf(parts)
    return parts
  })
}

// How a leaning palm is built, in source meters: the trunk's tip (x, z) and its middle at any height.
function leanOf(parts) {
  const pos = parts.find((part) => part.name.includes('Trunk')).geometry.attributes.position
  let top = 0
  for (let i = 0; i < pos.count; i++) top = Math.max(top, pos.getY(i))
  const bands = Array.from({ length: 12 }, () => ({ x: 0, y: 0, z: 0, n: 0 }))
  for (let i = 0; i < pos.count; i++) {
    const band = bands[Math.min(11, Math.floor((Math.max(0, pos.getY(i)) / top) * 12))]
    band.x += pos.getX(i)
    band.y += pos.getY(i)
    band.z += pos.getZ(i)
    band.n++
  }
  const line = bands.filter((b) => b.n).map((b) => ({ x: b.x / b.n, y: b.y / b.n, z: b.z / b.n }))
  const stemAt = (y) => {
    const k = line.findIndex((q) => q.y >= y)
    if (k < 0) return line.at(-1)
    if (k === 0) return line[0]
    const [a, b] = [line[k - 1], line[k]]
    const t = (y - a.y) / (b.y - a.y)
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t }
  }
  const tip = line.at(-1)
  return { x: tip.x, z: tip.z, reach: Math.hypot(tip.x, tip.z), stemAt }
}

function partBounds(parts) {
  const box = new THREE.Box3()
  for (const { geometry } of parts) {
    geometry.computeBoundingBox()
    box.union(geometry.boundingBox)
  }
  const size = box.getSize(new THREE.Vector3())
  return { radius: Math.max(size.x, size.z) * 0.5, height: size.y }
}

async function loadNamed(url, weights = PLANT_WEIGHT) {
  const root = (await new GLTFLoader().loadAsync(url)).scene
  return root.children.map((child) => {
    const parts = bakeParts(child)
    return { name: child.name, parts, weight: weights[child.name] ?? 1, ...partBounds(parts) }
  })
}

// Footprint after the widest scale, girth stretch and lean the instances actually use.
function grownRadius(bounds, scale, tilt, stretch) {
  const xz = scale / Math.sqrt(1 - stretch)
  const lean = bounds.height * scale * (1 + stretch) * Math.sin((tilt * 0.5) * Math.SQRT2)
  return bounds.radius * xz + lean
}

// A unit rock is 1 m across, then widened and lifted. Tilting swings the top out past the base.
function swungRadius(width, lift, tilt) {
  const a = (tilt * 0.5) * Math.SQRT2
  return (width / 2) * Math.cos(a) + width * lift * Math.sin(a)
}

// Body half-width 0.3 m at the crowd scale of 1.08, plus the 2 m step back off the road.
const PERSON_R = 0.3 * 1.08 + 2
// Crowd barrier is 2.3 × 0.72 m; the water barrier (ROAD_BARRIER_R) is 2.7 × 0.81 m. The circles cover the rectangles.
const BARRIER_R = Math.hypot(1.15, 0.36)

function nearGrass(x, z) {
  if (grassCoverAt(x, z) >= CACTUS_GRASS) return true
  for (let i = 0; i < 8; i++) {
    const a = (i * Math.PI) / 4
    if (grassCoverAt(x + Math.cos(a) * CACTUS_GRASS_RING, z + Math.sin(a) * CACTUS_GRASS_RING) >= CACTUS_GRASS) return true
  }
  return false
}

function hideOnGrass(spots, meshes) {
  const m = new THREE.Matrix4()
  spots.forEach((p, j) => {
    if (p.hidden || !nearGrass(p.x, p.z)) return
    for (const mesh of meshes) {
      mesh.getMatrixAt(j, m)
      const at = new THREE.Vector3().setFromMatrixPosition(m)
      mesh.setMatrixAt(j, m.makeScale(0, 0, 0).setPosition(at))
    }
  })
}

// Spots per cactus kind, in kind order. `home` gives each group's spots a turn through offMission first.
function cactusSpots(cacti, home = (spots) => spots) {
  const byKind = new Map()
  let next = 0
  CACTI.groups.forEach((group, g) => {
    const spots = home(cacti.slice(next, next + group.count), g)
    next += group.count
    group.kinds.forEach((name, k) => byKind.set(name, spots.filter((_, j) => j % group.kinds.length === k)))
  })
  return byKind
}

function sceneryCircles(people, palms, cacti, cactusKinds, boulders, rocklets) {
  const circles = []
  for (const p of palms) circles.push({ x: p.x, z: p.z, r: PALM_TRUNK })
  for (const [name, spots] of cactusSpots(cacti)) {
    const r = grownRadius(partBounds(cactusKinds.get(name)), CACTUS_SCALE[name][1], CACTUS_TILT, CACTUS_STRETCH)
    for (const p of spots) circles.push({ x: p.x, z: p.z, r })
  }
  for (const b of boulders) circles.push({ x: b.x, z: b.z, r: swungRadius(b.width, b.lift ?? BOULDERS.height[1], BOULDERS.tilt) })
  for (const p of rocklets) circles.push({ x: p.x, z: p.z, r: swungRadius(p.width, ROCKLET_LIFT[1], ROCKLETS.tilt) })
  for (const p of people) circles.push({ x: p.x, z: p.z, r: PERSON_R })
  for (const p of barrierSpots()) circles.push({ x: p.x, z: p.z, r: BARRIER_R })
  for (const p of roadBarrierSpots()) circles.push({ x: p.x, z: p.z, r: ROAD_BARRIER_R })
  return circles
}

// Big circle lists (the placed plants) get a grid index, grown as the list grows. Lists are only
// ever appended to, so indexing the new tail on each call keeps the index exact.
const OVERLAP_CELL = 8
const overlapIndex = new WeakMap()

function indexOf(circles) {
  let index = overlapIndex.get(circles)
  if (!index) {
    index = { cells: new Map(), count: 0, maxR: 0 }
    overlapIndex.set(circles, index)
  }
  for (; index.count < circles.length; index.count++) {
    const c = circles[index.count]
    const key = Math.floor(c.x / OVERLAP_CELL) * 65536 + Math.floor(c.z / OVERLAP_CELL)
    let cell = index.cells.get(key)
    if (!cell) index.cells.set(key, (cell = []))
    cell.push(c)
    if (c.r > index.maxR) index.maxR = c.r
  }
  return index
}

function hits(c, x, z, need) {
  const reach = c.r + need
  const dx = c.x - x
  const dz = c.z - z
  return dx * dx + dz * dz < reach * reach
}

function overlaps(x, z, r, circles) {
  const need = r + STAND_GAP
  if (circles.length < 48) {
    for (let i = 0; i < circles.length; i++) if (hits(circles[i], x, z, need)) return true
    return false
  }
  const { cells, maxR } = indexOf(circles)
  const span = need + maxR
  const ix0 = Math.floor((x - span) / OVERLAP_CELL)
  const ix1 = Math.floor((x + span) / OVERLAP_CELL)
  const iz0 = Math.floor((z - span) / OVERLAP_CELL)
  const iz1 = Math.floor((z + span) / OVERLAP_CELL)
  for (let ix = ix0; ix <= ix1; ix++) {
    for (let iz = iz0; iz <= iz1; iz++) {
      const cell = cells.get(ix * 65536 + iz)
      if (!cell) continue
      for (let i = 0; i < cell.length; i++) if (hits(cell[i], x, z, need)) return true
    }
  }
  return false
}

function plantFits(x, z, radius) {
  if (x < GROUND.x0 + radius || x > GROUND.x1 - radius || z < GROUND.z0 + radius || z > GROUND.z1 - radius) return false
  if (Math.hypot(x, z) < 8 + radius) return false
  if (nearStartArch(x, z, radius) || nearLighthouse(x, z, radius) || nearBillboard(x, z, radius) || nearVillas(x, z, radius) || nearYacht(x, z, radius) || nearPowerLine(x, z, radius) || nearFence(x, z, radius) || nearFoodTruck(x, z, radius) || nearParkedCar(x, z, radius) || nearTvVan(x, z, radius)) return false
  if (onBay(x, z) || pastReach(x, z) < TRUCK_REACH + radius + STAND_GAP) return false
  const road = nearestOnTrack(x, z)
  const dx = road.x - x
  const dz = road.z - z
  const len = Math.hypot(dx, dz) || 1
  if (pastReach(x + (dx / len) * radius, z + (dz / len) * radius) < TRUCK_REACH + STAND_GAP) return false
  const y = plotHeight(x, z)
  if (y < WATER_LEVEL + 0.8) return false
  const slope = Math.max(
    Math.abs(plotHeight(x + 1, z) - plotHeight(x - 1, z)),
    Math.abs(plotHeight(x, z + 1) - plotHeight(x, z - 1)),
  )
  return slope <= 1.4
}

function pickKind(rand, kinds, weight) {
  let pick = rand() * weight
  return kinds.find((k) => (pick -= k.weight) < 0) ?? kinds.at(-1)
}

function oasisKinds(kinds) {
  const foliage = []
  for (const kind of kinds) {
    if (kind.height < 0.45 || kind.name.startsWith('Dry_')) continue
    const boost = kind.name.startsWith('Bush_') ? 2.6 : 1
    foliage.push({ kind, weight: kind.weight * boost })
  }
  return foliage
}

function clearOfPalms(x, z, palms, pad) {
  for (const p of palms) if (Math.hypot(p.x - x, p.z - z) < PALM_TRUNK + pad) return false
  return true
}

function oasisFits(x, z, grove) {
  if (x < GROUND.x0 || x > GROUND.x1 || z < GROUND.z0 || z > GROUND.z1) return false
  if (nearStartArch(x, z) || nearLighthouse(x, z) || nearBillboard(x, z) || nearVillas(x, z) || nearYacht(x, z) || nearPowerLine(x, z) || nearFence(x, z)) return false
  if (pastReach(x, z) < TRUCK_REACH + 0.35) return false
  if (plotHeight(x, z) < WATER_LEVEL + 0.35) return false
  if (grove.some((p) => Math.hypot(p.x - x, p.z - z) < 3.6)) return true
  const slope = Math.max(
    Math.abs(plotHeight(x + 1, z) - plotHeight(x - 1, z)),
    Math.abs(plotHeight(x, z + 1) - plotHeight(x, z - 1)),
  )
  return slope <= 2.8
}

// Bushes and leafy plants under and around a palm grove, packed as a small oasis.
function placeGroveOasis(rand, kinds, taken, groves) {
  const foliage = oasisKinds(kinds)
  if (!foliage.length) return []
  const weight = foliage.reduce((n, k) => n + k.weight, 0)
  const placed = []
  // Own trunks are cleared separately. Huge boulder circles were swallowing whole groves.
  const blocked = taken.filter((c) => c.r < 3.2 && c.r !== PALM_TRUNK)
  const trySpot = (grove, clump, inner, scale) => {
    const kind = (pickKind(rand, foliage, weight) ?? foliage.at(-1)).kind
    const radius = grownRadius(kind, scale, PLANT_TILT, PLANT_STRETCH)
    const palm = grove[Math.floor(rand() * grove.length)]
    const ang = rand() * Math.PI * 2
    const dist = inner ? PALM_TRUNK + 0.4 + rand() * 1.8 : PALM_TRUNK + 1.5 + rand() * 4.2
    const x = palm.x + Math.cos(ang) * dist
    const z = palm.z + Math.sin(ang) * dist
    if (!clearOfPalms(x, z, grove, 0.22)) return null
    if (overlaps(x, z, Math.max(0.55, radius * 0.45), blocked)) return null
    if (clump.some((p) => Math.hypot(p.x - x, p.z - z) < 0.95)) return null
    if (!oasisFits(x, z, grove)) return null
    if (!grassGround(x, z)) return null
    return { x, z, scale, kind, r: radius }
  }
  for (const grove of groves) {
    const want = 12 + grove.length * 2
    const clump = []
    for (let k = 0; k < want * 80 && clump.length < want; k++) {
      const inner = rand() < 0.65
      const scale = inner ? 1.15 + rand() * 0.45 : PLANTS.scale[0] + rand() * (PLANTS.scale[1] - PLANTS.scale[0])
      const spot = trySpot(grove, clump, inner, scale)
      if (spot) clump.push(spot)
    }
    if (clump.length < 6) {
      for (let k = 0; k < grove.length * 40 && clump.length < 6; k++) {
        const spot = trySpot(grove, clump, true, 1.05 + rand() * 0.25)
        if (spot) clump.push(spot)
      }
    }
    for (const spot of clump) {
      placed.push(spot)
      blocked.push({ x: spot.x, z: spot.z, r: Math.max(0.7, spot.r * 0.5) })
    }
  }
  return placed
}

function placeRoadPlants(rand, kinds, taken) {
  const placed = []
  const blocked = taken.slice()
  const weight = kinds.reduce((n, k) => n + k.weight, 0)
  const consider = (at, extra) => {
    const kind = pickKind(rand, kinds, weight)
    const scale = PLANTS.scale[0] + rand() * (PLANTS.scale[1] - PLANTS.scale[0])
    const radius = grownRadius(kind, scale, PLANT_TILT, PLANT_STRETCH)
    const { x, z } = at(radius)
    if (overlaps(x, z, radius, blocked) || overlaps(x, z, radius, extra) || !plantFits(x, z, radius)) return null
    if (!kind.name.startsWith('Dry_') && !grassGround(x, z)) return null
    return { x, z, scale, kind, r: radius }
  }
  const clumps = []
  const commit = (spots) => {
    for (const spot of spots) {
      placed.push(spot)
      blocked.push({ x: spot.x, z: spot.z, r: spot.r })
    }
    clumps.push(spots)
  }

  for (let tries = 0; tries < PLANTS.count * 30 && placed.length < PLANTS.count; tries++) {
    const s = scatterS(rand())
    const side = roadSide(rand)
    const anchor = pastLine(s, side, TRUCK_REACH + 1.6)
    if (placed.some((p) => Math.hypot(p.x - anchor.x, p.z - anchor.z) < 7)) continue
    const want = Math.min(4 + Math.floor(rand() * 3), PLANTS.count - placed.length)
    const clump = []
    for (let k = 0; k < want * 16 && clump.length < want; k++) {
      const along = (rand() - 0.5) * 7
      const spot = consider((radius) => {
        const past = TRUCK_REACH + radius + STAND_GAP + rand() ** 1.8 * PLANT_BAND
        return pastLine(s + along, side, past)
      }, clump)
      if (spot) clump.push(spot)
    }
    if (clump.length >= 3) commit(clump)
  }
  return { placed, clumps }
}

function loopGap(a, b) {
  const d = Math.abs(a - b)
  return Math.min(d, TRACK_LENGTH - d)
}

function soilGreen(x, z) {
  const sample = groundColorAt(x, z, [0, 0, 0])
  return sample[1] / (sample[0] + 1e-4)
}

// Bushes carry the stand. Broad plants fill it. Dry sprigs stay rare so the clump reads green.
function forestKinds(kinds) {
  const foliage = []
  for (const kind of kinds) {
    if (kind.height < 0.4) continue
    const boost = kind.name.startsWith('Bush_') ? 2.2 : kind.name.startsWith('Dry_') ? 0.22 : 0.85
    foliage.push({ kind, weight: kind.weight * boost })
  }
  return foliage
}

function forestFits(x, z, radius, bridge) {
  if (Math.hypot(x - bridge.x, z - bridge.z) < BRIDGE_STAND + radius) return false
  const slope = Math.max(
    Math.abs(plotHeight(x + 1.2, z) - plotHeight(x - 1.2, z)),
    Math.abs(plotHeight(x, z + 1.2) - plotHeight(x, z - 1.2)),
  )
  if (slope > 0.9) return false
  if (nearFoodTruck(x, z, radius + 1.2) || nearParkedCar(x, z, radius + 1.2) || nearTvVan(x, z, radius + 1.2) || nearPaddock(x, z, radius + 2) || nearVillaLane(x, z, radius)) return false
  return plantFits(x, z, radius)
}

// Ellipse under a stand. The solid grass (inside GRASS_FADE[0]) covers every stem,
// and the patch is still at least the wide lawn around the foliage.
const GRASS_SPREAD = 2.5
const STEM = 1.2
function foliageEllipse(clump, yard = false) {
  let x = 0
  let z = 0
  for (const p of clump) {
    x += p.x
    z += p.z
  }
  x /= clump.length
  z /= clump.length
  const road = yard ? { fx: 1, fz: 0 } : nearestOnTrack(x, z)
  const lx = yard ? 0 : road.fz
  const lz = yard ? 1 : -road.fx
  let alongR = 0
  let acrossR = 0
  const coords = clump.map((p) => {
    const dx = p.x - x
    const dz = p.z - z
    const along = dx * road.fx + dz * road.fz
    const across = dx * lx + dz * lz
    alongR = Math.max(alongR, Math.abs(along))
    acrossR = Math.max(acrossR, Math.abs(across))
    return { along, across }
  })
  let maxA = STEM
  let maxB = STEM
  for (const c of coords) {
    maxA = Math.max(maxA, Math.abs(c.along) + STEM)
    maxB = Math.max(maxB, Math.abs(c.across) + STEM)
  }
  let grow = 1
  for (const c of coords) {
    const d = ((Math.abs(c.along) + STEM) / maxA) ** 2 + ((Math.abs(c.across) + STEM) / maxB) ** 2
    grow = Math.max(grow, Math.sqrt(d / GRASS_FADE[0]))
  }
  const a = Math.max(maxA * grow, Math.max(2.6, alongR + 1.5) * GRASS_SPREAD)
  const b = Math.max(maxB * grow, Math.max(2.2, acrossR + 1.2) * GRASS_SPREAD)
  return { x, z, fx: road.fx, fz: road.fz, lx, lz, a: yard ? -a : a, b }
}

function onSolidGrass(patch, x, z) {
  const a = Math.abs(patch.a)
  if (a < 0.5) return false
  const dx = x - patch.x
  const dz = z - patch.z
  const along = dx * patch.fx + dz * patch.fz
  const across = dx * patch.lx + dz * patch.lz
  return (along / a) ** 2 + (across / patch.b) ** 2 <= GRASS_FADE[0]
}

// Ground a roadside lawn can be painted on, under the stem and a little ring around it.
// Checked while placing, so a green plant on sand or pavement is retried elsewhere.
function grassGround(x, z) {
  if (grassGroundAt(x, z) < LAWN_COVER) return false
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2
    if (grassGroundAt(x + Math.cos(a) * LAWN_RING, z + Math.sin(a) * LAWN_RING) < LAWN_COVER) return false
  }
  return true
}

// How well watered a spot in a green patch is: 1 in the middle, 0 at the edge, halved beside sand.
function wetness(patch, x, z) {
  const dx = x - patch.x
  const dz = z - patch.z
  const along = (dx * patch.fx + dz * patch.fz) / patch.a
  const across = (dx * patch.lx + dz * patch.lz) / patch.b
  let sand = SAND_REACH
  for (let k = 0; k < 12; k++) {
    const a = (k / 12) * Math.PI * 2
    for (let d = 0; d < sand; d += 1.5) {
      if (grassGroundAt(x + Math.cos(a) * d, z + Math.sin(a) * d) < 0.5) sand = d
    }
  }
  // Sand scales the score instead of capping it, so palms that all stand on sand still rank by distance.
  return Math.max(0.01, 1 - Math.hypot(along, across)) * (0.5 + (0.5 * sand) / SAND_REACH)
}

// Sizes one cluster by the rule at PALM_CLUSTER_SCALE. Palms arrive with a random model (kind); the
// models differ in height, so the tall ones are handed to the wettest spots along with the scale.
function sizePalmCluster(cluster, patch, heights) {
  const wet = new Map(cluster.map((p) => [p, wetness(patch, p.x, p.z)]))
  const order = [...cluster].sort((a, b) => wet.get(b) - wet.get(a))
  const kinds = cluster.map((p) => p.kind).sort((a, b) => heights[b] - heights[a])
  const [low, high] = PALM_CLUSTER_SCALE
  order.forEach((p, i) => {
    p.kind = kinds[i]
    p.size = high - (high - low) * (order.length > 1 ? i / (order.length - 1) : 0)
  })
}

// Unit vector toward the water around (x, z), nearer water counting for more. Null when there is none in
// view. Water across the road doesn't count: the tree would lean over the track to get to it.
function towardWater(x, z) {
  let wx = 0
  let wz = 0
  for (let k = 0; k < 32; k++) {
    const a = (k / 32) * Math.PI * 2
    const cx = Math.cos(a)
    const cz = Math.sin(a)
    for (let d = 2; d <= LEAN_WATER; d += 2) {
      if (pastReach(x + cx * d, z + cz * d) < 0) break
      if (plotHeight(x + cx * d, z + cz * d) > WATER_LEVEL - 0.1) continue
      wx += cx / d
      wz += cz / d
      break
    }
  }
  const len = Math.hypot(wx, wz)
  return len > 0.01 ? { x: wx / len, z: wz / len } : null
}

// Where a palm's crown hangs, once aimed.
function palmCrown(p, lean) {
  const size = p.size ?? PALMS.scale[1]
  const out = lean && p.heading !== undefined ? lean.reach * size : 0
  return { x: p.x + Math.cos(p.heading ?? 0) * out, z: p.z + Math.sin(p.heading ?? 0) * out, r: PALM_CROWN * size }
}

// No crown hanging over the road, into a house, or into a sign, mast or tower.
function crownBlocked(x, z) {
  if (pastReach(x, z) < 1.5 || nearStartArch(x, z, 2) || nearBillboard(x, z, 2) || nearPowerLine(x, z, 2)) return true
  if (Math.hypot(x - LIGHTHOUSE.x, z - LIGHTHOUSE.z) < LIGHTHOUSE_BASE + 4) return true
  return LOTS.some((lot) => Math.abs(x - lot.x) < lot.hx - 1 && Math.abs(z - lot.z) < 8.5)
}

// Best heading for one leaning palm among all the palms, by the rule at LEANING_PALM. Crowns near
// enough to touch push the lean away from them. A score near 1 is a clean lean, under 0 a cramped one.
function bestLean(p, lean, kinds, all) {
  const near = all.filter((q) => q !== p && Math.hypot(q.x - p.x, q.z - p.z) < 16)
  let ox = 0
  let oz = 0
  for (const q of near) {
    const d2 = Math.max(1, (p.x - q.x) ** 2 + (p.z - q.z) ** 2)
    ox += (p.x - q.x) / d2
    oz += (p.z - q.z) / d2
  }
  // Nothing to lean away from but the road.
  if (!near.length) {
    ox = pastReach(p.x + 1, p.z) - pastReach(p.x - 1, p.z)
    oz = pastReach(p.x, p.z + 1) - pastReach(p.x, p.z - 1)
  }
  const len = Math.hypot(ox, oz) || 1
  p.water ??= towardWater(p.x, p.z) ?? false
  const outPull = p.water ? 0.35 : 1
  const crowns = near.map((q) => palmCrown(q, kinds[q.kind].lean))
  const best = { score: -Infinity, heading: 0 }
  for (let k = 0; k < 48; k++) {
    const a = (k / 48) * Math.PI * 2
    const c = palmCrown({ ...p, heading: a }, lean)
    let score = ((Math.cos(a) * ox + Math.sin(a) * oz) / len) * outPull
    if (p.water) score += Math.cos(a) * p.water.x + Math.sin(a) * p.water.z
    for (const q of crowns) score -= Math.max(0, 1 - Math.hypot(q.x - c.x, q.z - c.z) / (q.r + c.r)) ** 2 * 5
    if (crownBlocked(c.x, c.z)) score -= 5
    if (score > best.score) {
      best.score = score
      best.heading = a
    }
  }
  return best
}

// Aims every leaning palm in the group. others are the palms already planted elsewhere.
function aimLeaners(group, kinds, heights, others = []) {
  const all = [...others, ...group]
  const aim = () => {
    for (const p of group) if (kinds[p.kind].lean) p.heading = bestLean(p, kinds[p.kind].lean, kinds, all).heading
  }
  // Twice, so the first ones aimed also see where the last ones ended up.
  aim()
  aim()
  // A cramped one trades models with the palm beside it that has the most room to lean, as long as
  // the bigger of the two still ends up the taller, so the rule at PALM_CLUSTER_SCALE holds.
  for (const p of group) {
    const { lean } = kinds[p.kind]
    if (!lean || !p.size) continue
    let { score } = bestLean(p, lean, kinds, all)
    if (score >= LEAN_CRAMPED) continue
    let trade = null
    const trunk = p.kind
    for (const q of group) {
      if (!q.size || kinds[q.kind].lean || Math.hypot(q.x - p.x, q.z - p.z) > 16) continue
      if ((p.size - q.size) * (heights[q.kind] * p.size - heights[trunk] * q.size) < 0) continue
      const other = q.kind
      p.kind = other
      q.kind = trunk
      const tried = bestLean(q, lean, kinds, all)
      p.kind = trunk
      q.kind = other
      if (tried.score > score) {
        score = tried.score
        trade = q
      }
    }
    if (!trade) continue
    p.kind = trade.kind
    trade.kind = trunk
    trade.heading = bestLean(trade, lean, kinds, all).heading
  }
  aim()
}

// Solid grass under the stem and a little ring around it, as the ground shader paints it.
const LAWN_COVER = 0.9
const LAWN_RING = 0.35
function onLawn(x, z) {
  if (grassCoverAt(x, z) < LAWN_COVER) return false
  for (let i = 0; i < 4; i++) {
    const a = (i * Math.PI) / 2
    if (grassCoverAt(x + Math.cos(a) * LAWN_RING, z + Math.sin(a) * LAWN_RING) < LAWN_COVER) return false
  }
  return true
}

// A green plant left on the feather or the desert grows the nearest lawn until its stem is on solid grass.
function seatOnGrass(patches, points) {
  for (const p of points) {
    if (patches.some((patch) => onSolidGrass(patch, p.x, p.z))) continue
    let best = null
    let bestD = Infinity
    for (const patch of patches) {
      const dist = (p.x - patch.x) ** 2 + (p.z - patch.z) ** 2
      if (dist < bestD) {
        bestD = dist
        best = patch
      }
    }
    if (!best || bestD > 18 * 18) {
      patches.push(foliageEllipse([p]))
      continue
    }
    const a0 = Math.abs(best.a)
    const along = Math.abs((p.x - best.x) * best.fx + (p.z - best.z) * best.fz) + STEM
    const across = Math.abs((p.x - best.x) * best.lx + (p.z - best.z) * best.lz) + STEM
    const grow = Math.sqrt(((along / a0) ** 2 + (across / best.b) ** 2) / GRASS_FADE[0])
    if (grow > 1) {
      best.a = Math.sign(best.a) * a0 * grow
      best.b *= grow
    }
  }
  return patches
}

// Tight scrub stands on the greener shoulders, packed so the canopies read as one thicket.
function placeForest(rand, kinds, taken) {
  const foliage = forestKinds(kinds)
  const patches = []
  if (!foliage.length) return { placed: [], patches }
  const weight = foliage.reduce((n, k) => n + k.weight, 0)
  const bridge = pointAtS(BRIDGE_S)
  const placed = []
  const blocked = taken.slice()
  const anchors = []
  const candidates = []
  for (let d = 0; d < SCATTER_LENGTH; d += 8) {
    const s = scatterS(d / SCATTER_LENGTH)
    for (const side of [-1, 1]) {
      const probe = pastLine(s, side, 6)
      if (roadDistance(probe.x, probe.z) > FOREST_REACH) continue
      const g = soilGreen(probe.x, probe.z)
      if (g < FOREST_GREEN || !forestFits(probe.x, probe.z, 1.2, bridge)) continue
      candidates.push({ s, side, g })
    }
  }
  candidates.sort((a, b) => b.g - a.g)

  const pickFoliage = () => {
    let pick = rand() * weight
    return (foliage.find((k) => (pick -= k.weight) < 0) ?? foliage.at(-1)).kind
  }

  for (const spot of candidates) {
    if (anchors.some((a) => a.side === spot.side && loopGap(a.s, spot.s) < FOREST_GAP)) continue
    const rich = spot.g > 0.6
    const want = (rich ? 25 : 18) + Math.floor(rand() * (rich ? 8 : 5))
    const reach = rich ? 7 : 5.5
    const span = rich ? 5.5 : 4.5
    const clump = []
    for (let k = 0; k < want * 24 && clump.length < want; k++) {
      const kind = pickFoliage()
      let x
      let z
      let depthT
      let scale
      if (clump.length && rand() < 0.7) {
        const buddy = clump[Math.floor(rand() * clump.length)]
        const ang = rand() * Math.PI * 2
        const dist = 1.45 + rand() * 1.35
        x = buddy.x + Math.cos(ang) * dist
        z = buddy.z + Math.sin(ang) * dist
        depthT = buddy.depth
        scale = 1.55 + depthT * 0.9 + rand() * 0.42
      } else {
        const along = (rand() - 0.5) * 2 * span
        depthT = rand() ** 1.15
        scale = 1.55 + depthT * 0.9 + rand() * 0.42
        const reachRadius = grownRadius(kind, scale, PLANT_TILT, PLANT_STRETCH)
        const at = pastLine(spot.s + along, spot.side, TRUCK_REACH + reachRadius + STAND_GAP + 0.15 + depthT * reach)
        x = at.x
        z = at.z
      }
      const radius = grownRadius(kind, scale, PLANT_TILT, PLANT_STRETCH)
      if (overlaps(x, z, Math.max(1.15, radius * 0.65), blocked)) continue
      if (clump.some((p) => Math.hypot(p.x - x, p.z - z) < 1.55)) continue
      if (soilGreen(x, z) < FOREST_FLOOR) continue
      if (!forestFits(x, z, radius, bridge)) continue
      if (!kind.name.startsWith('Dry_') && !grassGround(x, z)) continue
      clump.push({ x, z, scale, kind, r: radius, depth: depthT })
    }
    if (clump.length < (rich ? 12 : 9)) continue
    for (const plant of clump) {
      placed.push(plant)
      blocked.push({ x: plant.x, z: plant.z, r: Math.max(1.15, plant.r * 0.65) })
    }
    anchors.push(spot)
    patches.push(foliageEllipse(clump))
  }
  return { placed, patches }
}

// Scrub on the ocean drive's bluffs: bushes and dry sprigs on the rock face and its rim, as on a
// Californian coast road. Up here the bank itself keeps trucks away, so these may stand
// closer than the reset line, as long as they are well above or clear of the road.
const COAST_SCRUB = { step: 7, gap: 12, perClump: [5, 9], spread: 3.4, scale: [1.1, 1.75], out: 10.5, rise: 2.2 }

function coastScrubFits(x, z, radius) {
  const road = nearestOnTrack(x, z)
  if (!inCoast(road.t) || road.dist < COAST_SCRUB.out + radius * 0.5) return false
  const y = plotHeight(x, z)
  if (y < WATER_LEVEL + 1.2) return false
  if (pastReach(x, z) < TRUCK_REACH + radius && y < plotHeight(road.x, road.z) + COAST_SCRUB.rise) return false
  if (nearBillboard(x, z, radius) || nearPowerLine(x, z, radius) || nearFence(x, z, radius)) return false
  return grassGround(x, z)
}

function placeCoastScrub(rand, kinds, taken) {
  const { step, gap, perClump, spread, scale: range, out } = COAST_SCRUB
  const foliage = forestKinds(kinds).filter((k) => k.kind.height * range[0] < 3)
  const placed = []
  const patches = []
  if (!foliage.length) return { placed, patches }
  const weight = foliage.reduce((n, k) => n + k.weight, 0)
  const blocked = taken.slice()
  const anchors = []
  const s0 = pointAtT(COAST.from).s + 14
  const s1 = pointAtT(COAST.to).s - 14
  for (let s = s0; s < s1; s += step) {
    for (const side of [-1, 1]) {
      const p = pointAtS(s)
      const lateral = side * (out + 3 + rand() * 9)
      const ax = p.x + p.fz * lateral
      const az = p.z - p.fx * lateral
      if (!clear(ax, az, anchors, gap) || !coastScrubFits(ax, az, 0.5)) continue
      const want = perClump[0] + Math.floor(rand() * (perClump[1] - perClump[0] + 1))
      const clump = []
      for (let k = 0; k < want * 16 && clump.length < want; k++) {
        const { kind } = pickKind(rand, foliage, weight)
        const scale = range[0] + rand() * (range[1] - range[0])
        const radius = grownRadius(kind, scale, PLANT_TILT, PLANT_STRETCH)
        const ang = rand() * Math.PI * 2
        const dist = Math.sqrt(rand()) * spread
        const x = ax + Math.cos(ang) * dist
        const z = az + Math.sin(ang) * dist
        if (!coastScrubFits(x, z, radius)) continue
        if (clump.some((q) => Math.hypot(q.x - x, q.z - z) < 1.3) || overlaps(x, z, radius * 0.5, blocked)) continue
        clump.push({ x, z, scale, kind, r: radius })
      }
      if (clump.length < 3) continue
      anchors.push({ x: ax, z: az })
      placed.push(...clump)
      for (const q of clump) blocked.push({ x: q.x, z: q.z, r: q.r * 0.5 })
      patches.push(foliageEllipse(clump))
    }
  }
  return { placed, patches }
}

function lighthousePlantFits(x, z, radius) {
  const dx = x - LIGHTHOUSE.x
  const dz = z - LIGHTHOUSE.z
  if (Math.hypot(dx, dz) < LIGHTHOUSE_BASE + radius) return false
  const road = nearestOnTrack(LIGHTHOUSE.x, LIGHTHOUSE.z)
  const len = Math.hypot(road.x - LIGHTHOUSE.x, road.z - LIGHTHOUSE.z)
  const ux = (road.x - LIGHTHOUSE.x) / len
  const uz = (road.z - LIGHTHOUSE.z) / len
  if (dx * ux + dz * uz > 0 && Math.abs(dx * uz - dz * ux) < LIGHTHOUSE_PATH + radius) return false
  if (nearBillboard(x, z, radius) || nearPowerLine(x, z, radius) || nearFence(x, z, radius)) return false
  if (pastReach(x, z) < TRUCK_REACH + radius + STAND_GAP) return false
  return plotHeight(x, z) > WATER_LEVEL + 0.8 && grassGround(x, z)
}

function placeLighthousePalms(rand, taken) {
  const { groves, perGrove, spread, gap, room } = LIGHTHOUSE_PALMS
  const lawn = { ...LIGHTHOUSE_LAWN, fx: 1, fz: 0, lx: 0, lz: 1 }
  const ok = (x, z) => onSolidGrass(lawn, x, z) && lighthousePlantFits(x, z, room) && !overlaps(x, z, PALM_TRUNK, taken)
  const palms = []
  const anchors = []
  for (let tries = 0; tries < groves * 100 && anchors.length < groves; tries++) {
    const ax = lawn.x + (rand() * 2 - 1) * lawn.a
    const az = lawn.z + (rand() * 2 - 1) * lawn.b
    if (!clear(ax, az, anchors, gap) || !clear(ax, az, palms, PALM_SPACING) || !ok(ax, az)) continue
    const want = perGrove[0] + Math.floor(rand() * (perGrove[1] - perGrove[0] + 1))
    const grove = [{ x: ax, z: az }]
    for (let k = 0; k < want * 20 && grove.length < want; k++) {
      const ang = rand() * Math.PI * 2
      const dist = Math.sqrt(rand()) * spread
      const x = ax + Math.cos(ang) * dist
      const z = az + Math.sin(ang) * dist
      if (clear(x, z, grove, PALM_SPACING) && clear(x, z, palms, PALM_SPACING) && ok(x, z)) grove.push({ x, z })
    }
    if (grove.length < 2) continue
    anchors.push(grove[0])
    palms.push(...grove)
  }
  return palms
}

function placeLighthousePlants(rand, kinds, taken) {
  const lawn = { ...LIGHTHOUSE_LAWN, fx: 1, fz: 0, lx: 0, lz: 1 }
  const fits = (x, z, radius) => onSolidGrass(lawn, x, z) && lighthousePlantFits(x, z, radius)
  return { placed: placeClumps(rand, kinds, taken, LIGHTHOUSE_PLANTS, lawn, fits), lawn }
}

// Bushes and leafy plants in clumps over a lawn.
function placeClumps(rand, kinds, taken, { clumps, perClump, spread, gap, scale: range, tallest }, lawn, fits) {
  const foliage = oasisKinds(kinds).filter((k) => k.kind.height * range[0] <= tallest)
  if (!foliage.length) return []
  const weight = foliage.reduce((n, k) => n + k.weight, 0)
  const placed = []
  const anchors = []
  for (let tries = 0; tries < clumps * 60 && anchors.length < clumps; tries++) {
    const ax = lawn.x + (rand() * 2 - 1) * lawn.a
    const az = lawn.z + (rand() * 2 - 1) * lawn.b
    if (!clear(ax, az, anchors, gap) || !fits(ax, az, 0.5)) continue
    const want = perClump[0] + Math.floor(rand() * (perClump[1] - perClump[0] + 1))
    const clump = []
    for (let k = 0; k < want * 16 && clump.length < want; k++) {
      const { kind } = pickKind(rand, foliage, weight)
      const scale = Math.min(range[0] + rand() * (range[1] - range[0]), tallest / kind.height)
      const radius = grownRadius(kind, scale, PLANT_TILT, PLANT_STRETCH)
      const ang = rand() * Math.PI * 2
      const dist = Math.sqrt(rand()) * spread
      const x = ax + Math.cos(ang) * dist
      const z = az + Math.sin(ang) * dist
      if (!fits(x, z, radius)) continue
      if (clump.some((p) => Math.hypot(p.x - x, p.z - z) < 1.2) || overlaps(x, z, radius * 0.5, taken)) continue
      clump.push({ x, z, scale, kind, r: radius })
    }
    if (clump.length < 3) continue
    anchors.push({ x: ax, z: az })
    placed.push(...clump)
  }
  return placed
}

function tankuRockFits(x, z, radius, nearCrowd) {
  if (x < GROUND.x0 + radius || x > GROUND.x1 - radius || z < GROUND.z0 + radius || z > GROUND.z1 - radius) return false
  if (Math.hypot(x, z) < 8 + radius || nearCrowd(x, z) || onBay(x, z)) return false
  if (nearStartArch(x, z, radius) || nearLighthouse(x, z, radius) || nearBillboard(x, z, radius) || nearVillas(x, z, radius) || nearYacht(x, z, radius)) return false
  if (nearFoodTruck(x, z, radius) || nearParkedCar(x, z, radius) || nearTvVan(x, z, radius) || nearVillaLane(x, z, radius) || nearPowerLine(x, z, radius) || nearFence(x, z, radius) || nearPaddock(x, z, radius + 1)) return false
  const bridge = pointAtS(BRIDGE_S)
  if (Math.hypot(x - bridge.x, z - bridge.z) < BRIDGE_CLEAR + radius) return false
  if (roadDistance(x, z) < ROCKLET_BAND[0] + radius) return false
  if (pastReach(x, z) < TRUCK_REACH + radius + STAND_GAP) return false
  if (plotHeight(x, z) < WATER_LEVEL + 0.8) return false
  const drop = Math.max(
    Math.abs(plotHeight(x + radius, z) - plotHeight(x - radius, z)),
    Math.abs(plotHeight(x, z + radius) - plotHeight(x, z - radius)),
  )
  return drop <= 0.45 * radius + 0.2
}

// The vegetation-pack rocks, at the size they were sculpted, off the racing line.
function placeTankuRocks(rand, kinds, taken, nearCrowd) {
  const placed = []
  const blocked = taken.slice()
  const weight = kinds.reduce((n, k) => n + k.weight, 0)
  const tryKind = (kind) => {
    const scale = TANKU_ROCKS.scale[0] + rand() * (TANKU_ROCKS.scale[1] - TANKU_ROCKS.scale[0])
    const radius = kind.radius * scale
    const p = pointAtS(scatterS(rand()))
    const side = rand() < 0.5 ? -1 : 1
    // Big stones sit further out. A power under 1 pushes the draw toward the far side of the band.
    const outward = radius > 2 ? 0.65 : 1.5
    const lateral = ROCKLET_BAND[0] + radius + 1.2 + rand() ** outward * 20
    const x = p.x + p.fz * lateral * side
    const z = p.z - p.fx * lateral * side
    if (overlaps(x, z, radius, blocked) || !tankuRockFits(x, z, radius, nearCrowd)) return false
    const ground = Math.min(terrainHeight(x, z), ...footprint(x, z, radius * 0.7).map((q) => terrainHeight(q.x, q.z)))
    placed.push({
      x, z, scale, kind, r: radius,
      bury: terrainHeight(x, z) - ground + kind.height * scale * 0.08,
    })
    blocked.push({ x, z, r: radius })
    return true
  }
  for (const kind of kinds) {
    for (let tries = 0; tries < 200 && !tryKind(kind); tries++) {}
  }
  for (let tries = 0; tries < TANKU_ROCKS.count * 60 && placed.length < TANKU_ROCKS.count; tries++) {
    tryKind(pickKind(rand, kinds, weight))
  }
  return placed
}

const _up = new THREE.Vector3(0, 1, 0)
const _lean = new THREE.Vector3()

// Halfway from straight up to the face normal. On a face tilted by θ that is a lean of θ/2,
// a few degrees on a hill, in the same direction as the slope.
function leanHalfway(face) {
  return _lean.set(face.nx, 1 + face.ny, face.nz).normalize()
}

const _flat = new THREE.Vector3()

// Pose of a leaning palm's foot: flat on the face, up to LEAN_SLOPE. Returns the slope left over.
function layFoot(face, out) {
  _flat.set(face.nx, face.ny, face.nz).normalize()
  const slope = _up.angleTo(_flat)
  const left = Math.max(0, slope - LEAN_SLOPE)
  if (left) _flat.lerpVectors(_up, _flat, LEAN_SLOPE / slope).normalize()
  out.setFromUnitVectors(_up, _flat)
  return left
}

const _tip = new THREE.Quaternion()
const _tipAxis = new THREE.Vector3()
// stretch: how far height and girth may drift apart, so repeats of one mesh read as different plants.
// onFace: sit on the ground triangle and lean halfway with it. sink is extra bury, used by palms.
function addInstances(drawn, parts, spots, range, tilt, rand, stretch = 0, castShadow = true, onFace = false, sink = 0) {
  if (!spots.length) return []
  const palmHeight = range === PALMS.scale ? partBounds(parts).height : 0
  const { lean } = parts
  const dummy = new THREE.Object3D()
  const meshes = parts.map(({ geometry, material }) => new THREE.InstancedMesh(geometry, material, spots.length))
  spots.forEach((p, j) => {
    const drawn = p.scale ?? range[0] + rand() * (range[1] - range[0])
    const scale = (p.size ?? drawn) * (p.grow ?? 1)
    const face = onFace ? groundFace(p.x, p.z) : null
    const bury = (p.bury ?? 0.04 * scale) + (face ? sink : 0)
    dummy.position.set(p.x, (face ? face.y : terrainHeight(p.x, p.z)) - bury, p.z)
    if (lean) {
      // Drawn and dropped, so the palms after it keep their turn.
      rand()
      const left = layFoot(face ?? { nx: 0, ny: 1, nz: 0 }, dummy.quaternion)
      dummy.position.y -= Math.sin(left) * PALM_FOOT * scale
      dummy.rotateY(Math.atan2(lean.z, lean.x) - p.heading)
      // An extra tip toward the heading, for palms meant to hang out over something.
      if (p.tip) dummy.quaternion.premultiply(_tip.setFromAxisAngle(_tipAxis.set(Math.sin(p.heading), 0, -Math.cos(p.heading)), p.tip))
    } else if (face) {
      dummy.quaternion.setFromUnitVectors(_up, leanHalfway(face))
      dummy.rotateY(rand() * Math.PI * 2)
    } else {
      dummy.rotation.set((rand() - 0.5) * tilt, rand() * Math.PI * 2, (rand() - 0.5) * tilt)
    }
    const tall = 1 + (rand() - 0.5) * 2 * (p.size ? PALM_CLUSTER_STRETCH : stretch)
    dummy.scale.set(scale / Math.sqrt(tall), scale * tall, scale / Math.sqrt(tall))
    dummy.updateMatrix()
    if (palmHeight) {
      const crown = palmCrown({ ...p, size: scale }, lean)
      if (p.tip) {
        crown.x += Math.cos(p.heading) * Math.sin(p.tip) * palmHeight * scale
        crown.z += Math.sin(p.heading) * Math.sin(p.tip) * palmHeight * scale
      }
      PALM_TOPS.push({ x: crown.x, z: crown.z, top: dummy.position.y + palmHeight * dummy.scale.y })
      if (!p.hidden) {
        const y = TRUNK_POST.at / scale
        const stem = lean ? lean.stemAt(y) : { x: 0, z: 0 }
        const at = new THREE.Vector3(stem.x, y, stem.z).applyMatrix4(dummy.matrix)
        trunkPosts.push({ x: at.x, y: face?.y ?? terrainHeight(p.x, p.z), z: at.z, r: TRUNK_POST.r * scale })
      }
    }
    if (p.hidden) dummy.matrix.makeScale(0, 0, 0).setPosition(dummy.position)
    for (const mesh of meshes) mesh.setMatrixAt(j, dummy.matrix)
  })
  for (const mesh of meshes) {
    mesh.castShadow = castShadow
    mesh.receiveShadow = true
    drawn.push(mesh)
  }
  return meshes
}

// Rocks 05 and 08–11 in the pack are modeled standing on end. Tip those so the
// long axis lies on the ground and the narrow side points up.
function layRock(parts) {
  const box = new THREE.Box3()
  for (const { geometry } of parts) {
    geometry.computeBoundingBox()
    box.union(geometry.boundingBox)
  }
  const size = box.getSize(new THREE.Vector3())
  if (size.y <= Math.max(size.x, size.z)) return
  const m = new THREE.Matrix4()
  if (size.x < size.z) m.makeRotationZ(Math.PI / 2)
  else m.makeRotationX(-Math.PI / 2)
  for (const { geometry } of parts) geometry.applyMatrix4(m)
}

// Rebased so the rock is 1 m across its widest side and rests on y = 0.
function unitRock(parts) {
  const box = new THREE.Box3()
  for (const { geometry } of parts) {
    geometry.computeBoundingBox()
    box.union(geometry.boundingBox)
  }
  const size = box.getSize(new THREE.Vector3())
  const center = box.getCenter(new THREE.Vector3())
  const s = 1 / Math.max(size.x, size.z)
  for (const { geometry } of parts) geometry.translate(-center.x, -box.min.y, -center.z).scale(s, s, s)
  return size.y * s
}

function boulderPose(p, rand, tall) {
  const lift = p.lift ?? BOULDERS.height[0] + rand() * (BOULDERS.height[1] - BOULDERS.height[0])
  const tx = p.rx ?? (rand() - 0.5) * BOULDERS.tilt
  const ty = p.ry ?? rand() * Math.PI * 2
  const tz = p.rz ?? (rand() - 0.5) * BOULDERS.tilt
  if (p.y !== undefined) return { lift, tx, ty, tz, y: p.y }
  const r = p.width / 2
  const ground = Math.min(terrainHeight(p.x, p.z), ...footprint(p.x, p.z, r * 0.8).map((q) => terrainHeight(q.x, q.z)))
  const sink = 0.12 * tall * lift * p.width + Math.sin(Math.max(Math.abs(tx), Math.abs(tz))) * r
  return { lift, tx, ty, tz, y: ground - sink }
}

function boulderTint(p, tint, sample) {
  const ring = [p, ...footprint(p.x, p.z, p.width * 0.6)]
  const soil = [0, 0, 0]
  for (const q of ring) {
    groundColorAt(q.x, q.z, sample)
    for (let c = 0; c < 3; c++) soil[c] += sample[c] / ring.length
  }
  tint.setRGB(...soil.map((g, c) => (g * ROCK_SHADE) / ROCK_ALBEDO[c]), THREE.LinearSRGBColorSpace)
  return tint
}

// How much smaller than the boulder it replaces an outcrop is, across and in height.
const OUTCROP = { width: 0.85, high: 0.8 }
// One standing in the sea shows at least this many meters of itself, or it is a dark blot under the water.
const OUTCROP_SHOWS = 1.8

// The boulders are drawn by cliffs.js, all in its rock. Those on the rocky cliffs keep their shape, and a small
// outcrop stands where each of the others was.
function boulderRocks(parts, spots, rand) {
  const rocky = []
  const tall = unitRock(parts)
  const dummy = new THREE.Object3D()
  const tint = new THREE.Color()
  const sample = [0, 0, 0]
  const outcrops = []
  for (const p of spots) {
    // Posed even when hidden, so the random stream and every other boulder stay put.
    const pose = boulderPose(p, rand, tall)
    if (p.hidden) continue
    boulderTint(p, tint, sample)
    dummy.position.set(p.x, pose.y, p.z)
    dummy.rotation.set(pose.tx, pose.ty, pose.tz)
    dummy.scale.set(p.width, p.width * pose.lift, p.width)
    dummy.updateMatrix()
    if (onCliff(p.x, p.z, p.width)) {
      rocky.push({ matrix: dummy.matrix.clone(), color: tint.clone() })
      continue
    }
    // A solid one (firstTurnRockSpots) fills its collider: what stops a truck has to show.
    const solid = p.hx !== undefined
    const width = p.width * (solid ? 1.1 : OUTCROP.width)
    const ground = Math.min(terrainHeight(p.x, p.z), ...footprint(p.x, p.z, width * 0.3).map((q) => terrainHeight(q.x, q.z)))
    const top = pose.y + tall * pose.lift * p.width
    outcrops.push({ x: p.x, y: ground, z: p.z, width, high: Math.max(solid ? p.hy * 1.5 : 0, ground < WATER_LEVEL ? WATER_LEVEL + OUTCROP_SHOWS - ground : 0, (top - ground) * (solid ? 1 : OUTCROP.high)), turn: pose.ty })
  }
  return { boulders: parts.map(({ geometry, material }) => ({ geometry, material, spots: rocky })), outcrops }
}

// Bare strip along the church's slab and the parking lot, for a plant's leaves or half a rock.
const PAVING_GAP = 1.4
// The scatter was rolled before the mission church stood in the hairpin. What it put on the site moves
// to the next of `homes`, or is hidden when they run out. Use it only for drawing: the spots
// themselves stay in the scatter's books, so everything rolled after them keeps its place.
// `reach` is how near the site something has to be to give way.
function offMission(spots, homes = [], reach = 0) {
  let next = 0
  return spots.map((p) => {
    if (!onMission(p.x, p.z, reach)) return onMissionPaving(p.x, p.z, PAVING_GAP) ? { ...p, hidden: true } : p
    const home = homes[next++]
    return home ? { ...p, ...home } : { ...p, hidden: true }
  })
}

// Wild grass tufts on the green patches, on a jittered grid. Own seed. Only where the ground shader paints the lawn
// (stands, not villa yards), off the road surface, and clear of trunks, rocks, people and buildings.
const GRASS_STEP = 0.62
const GRASS_COVER = 0.45
// Meters inside the reset line grass may reach: the shoulder, not the racing surface.
const GRASS_SHOULDER = 5
// Milliseconds of placement per slice. It runs after the rest of the scenery is up, a slice a frame, so loading
// never stalls on it. Patches nearest the start line go first.
const GRASS_SLICE = 6
async function grassSpots(patches, avoid) {
  const rand = mulberry32(6007)
  const seen = new Set()
  const spots = []
  const soil = [0, 0, 0]
  const reach = Math.sqrt(GRASS_FADE[1])
  const start = pointAtS(0)
  const order = patches.filter((p) => p.a > 0.5).sort((a, b) => Math.hypot(a.x - start.x, a.z - start.z) - Math.hypot(b.x - start.x, b.z - start.z))
  let since = performance.now()
  for (const p of order) {
    const span = Math.max(p.a, p.b) * reach
    const i0 = Math.floor((p.x - span) / GRASS_STEP)
    const i1 = Math.ceil((p.x + span) / GRASS_STEP)
    const j0 = Math.floor((p.z - span) / GRASS_STEP)
    const j1 = Math.ceil((p.z + span) / GRASS_STEP)
    for (let i = i0; i <= i1; i++) {
      if (performance.now() - since > GRASS_SLICE) {
        await new Promise((resolve) => setTimeout(resolve, 0))
        since = performance.now()
      }
      for (let j = j0; j <= j1; j++) {
        const key = i * 100003 + j
        if (seen.has(key)) continue
        // Jitter from the cell itself, so a cell is the same whichever patch reaches it first.
        const r1 = Math.sin(i * 127.1 + j * 311.7) * 43758.5453
        const r2 = Math.sin(i * 269.5 + j * 183.3) * 43758.5453
        const x = (i + r1 - Math.floor(r1)) * GRASS_STEP
        const z = (j + r2 - Math.floor(r2)) * GRASS_STEP
        const dx = x - p.x
        const dz = z - p.z
        if (((dx * p.fx + dz * p.fz) / p.a) ** 2 + ((dx * p.lx + dz * p.lz) / p.b) ** 2 > GRASS_FADE[1]) continue
        seen.add(key)
        if (x < GROUND.x0 || x > GROUND.x1 || z < GROUND.z0 || z > GROUND.z1) continue
        const cover = grassCoverAt(x, z)
        if (cover < GRASS_COVER) continue
        // Thinner toward the patch's edge.
        if (rand() > THREE.MathUtils.smoothstep(cover, GRASS_COVER, 0.8) * 0.85 + 0.15) continue
        if (pastReach(x, z) < -GRASS_SHOULDER || overlaps(x, z, -STAND_GAP + 0.15, avoid)) continue
        if (nearVillas(x, z, 1) || nearVillaLane(x, z, 1.5) || onMission(x, z, 1) || onMissionPaving(x, z, 0.6) || nearLighthouse(x, z, 1) || nearStartArch(x, z, 2)) continue
        if (nearFoodTruck(x, z, 1) || nearParkedCar(x, z, 1) || nearTvVan(x, z, 1) || nearBillboard(x, z, 0.5)) continue
        const y = terrainHeight(x, z)
        if (y < WATER_LEVEL + 0.5) continue
        // Not out of the rock face behind the palms by the tall bridge.
        if (byHairpinStep(x, z, 5) && groundFace(x, z)?.ny < 0.8) continue
        groundColorAt(x, z, soil)
        spots.push({ x, y, z, cover, soil: [...soil] })
      }
    }
  }
  return spots
}

// looseCacti: from looseCacti.js. The cacti go there instead of into the scenery, since trucks throw them about.
export async function createFlora(scene, crowdSpots = [], physics = null, looseCacti = null) {
  const rand = mulberry32(4242)
  // Whole-island meshes, one per kind and scatter. They reach the scene cut into groups, as the last step.
  const drawn = []
  const cactusDrawn = looseCacti ? [] : drawn
  const nearCrowd = crowdGrid(crowdSpots)
  const { palms, groves } = placePalms(rand, nearCrowd)
  const cacti = placeCacti(CACTI.groups.reduce((n, g) => n + g.count, 0), rand, nearCrowd, palms)
  const extraRand = mulberry32(7717)
  const firstPalms = palms.length
  placeGreenGroves(extraRand, nearCrowd, palms, groves, cacti)
  // Own seed, so adding rocks leaves the existing palm and cactus layout untouched.
  const rockRand = mulberry32(9137)
  // The first-turn roadside rocks are solid (buildWorld.js) and drawn with the rest.
  const boulders = [...placeBoulders(rockRand, nearCrowd, [...palms, ...cacti]), ...firstTurnRockSpots(), ...seaRockSpots()]
  // Hidden rather than dropped: the rocks and plants placed after these keep their layout.
  for (const b of boulders) b.hidden ||= Math.hypot(b.x - LIGHTHOUSE.x, b.z - LIGHTHOUSE.z) < LIGHTHOUSE_OPEN
  const rockletRand = mulberry32(5150)
  const rocklets = placeRocklets(rockletRand, nearCrowd, [...palms, ...cacti], boulders)
  const [rock, rockletScene, palmKinds, plantNodes, tankuNodes, cactusList] = await Promise.all([
    loadPlant(BOULDERS.url),
    new GLTFLoader().loadAsync(ROCKLETS.url).then((gltf) => gltf.scene),
    loadPlants(PALMS.url),
    loadNamed(PLANTS.url),
    loadNamed(TANKU_ROCKS.url, TANKU_ROCK_WEIGHT),
    loadPlants(CACTI.url),
  ])
  const cactusKinds = new Map(cactusList.map((parts) => [parts[0].name, parts]))
  const bayRocks = bayRockSpots()
  const rocks = boulderRocks(rock, [...offMission(boulders, MISSION_BOULDERS, 10), ...bayRocks], rockRand)

  const rockletKinds = rockletScene.children.map((o) => ({ parts: bakeParts(o), weight: ROCKLET_WEIGHT[o.name] ?? 1, spots: [] }))
  const totalWeight = rockletKinds.reduce((n, k) => n + k.weight, 0)
  for (const p of rocklets) {
    let pick = rockletRand() * totalWeight
    const kind = rockletKinds.find((k) => (pick -= k.weight) < 0) ?? rockletKinds.at(-1)
    kind.spots.push(p)
  }
  const rockletSets = rockletKinds.map((kind) => addRocklets(drawn, kind.parts, offMission(kind.spots), rockletRand)).filter(Boolean)

  const palmHeights = palmKinds.map((parts) => partBounds(parts).height)
  // The green groves draw from their own stream, so the original palms keep their turn.
  palms.forEach((p, i) => { p.kind = Math.floor((i < firstPalms ? rand : extraRand)() * palmKinds.length) })
  for (const grove of groves) sizePalmCluster(grove, foliageEllipse(grove), palmHeights)
  const garden = gardenPalms()
  const gardenRand = mulberry32(3301)
  for (const p of garden) p.kind = Math.floor(gardenRand() * palmKinds.length)
  aimLeaners(palms, palmKinds, palmHeights, garden)
  aimLeaners(garden, palmKinds, palmHeights, palms)
  for (const parts of [...palmKinds, ...plantNodes.map((kind) => kind.parts)]) dimLeaves(parts)
  // Bushes and low plants ship in the same pack, so the palm brightness and hue paint them too.
  for (const parts of [...palmKinds, ...plantNodes.map((kind) => kind.parts)]) {
    for (const { material } of parts) {
      if (!material.map || palmMaterials.includes(material)) continue
      material.userData.baseColor = material.color.clone()
      material.colorNode = vec4(hue(materialColor.rgb, FOLIAGE_HUE), materialColor.a)
      palmMaterials.push(material)
    }
  }
  setPalmBrightness(palmGain)
  // Every part sways, trunks included, so fronds stay attached to the trunk. Cacti and rocks stay still.
  for (const parts of [...palmKinds, ...plantNodes.map((kind) => kind.parts)]) {
    markStem(parts, parts.lean)
    for (const { material } of parts) {
      if (foliageMaterials.has(material)) continue
      foliageMaterials.add(material)
      applyWind(material)
      aoNoReceive(material)
      material.userData.leaves = true // less Fresnel (seaLight.js)
    }
  }
  palmKinds.forEach((parts, i) => addInstances(drawn, parts, palms.slice(0, firstPalms).filter((p) => p.kind === i), PALMS.scale, 0, rand, PALM_STRETCH, true, true, PALM_SINK))
  palmKinds.forEach((parts, i) => addInstances(drawn, parts, palms.slice(firstPalms).filter((p) => p.kind === i), PALMS.scale, 0, extraRand, PALM_STRETCH, true, true, PALM_SINK))
  palmKinds.forEach((parts, i) => addInstances(drawn, parts, garden.filter((p) => p.kind === i), PALMS.scale, 0, gardenRand, PALM_STRETCH, true, true, PALM_SINK))
  // The mission's tall spots go to the pears, its short ones to the barrels.
  const cactusHome = (spots, g) => offMission(spots, g ? MISSION_PEARS : MISSION_SAGUAROS, 4)
  const cactusSets = []
  for (const [name, spots] of cactusSpots(cacti, cactusHome)) {
    cactusSets.push({ name, spots, meshes: addInstances(cactusDrawn, cactusKinds.get(name), spots, CACTUS_SCALE[name], 0, rand, CACTUS_STRETCH, true, true) })
  }

  const plantRand = mulberry32(7721)
  const taken = sceneryCircles(crowdSpots, palms, cacti, cactusKinds, boulders, rocklets)
  const tankuRand = mulberry32(6281)
  const tankuRocks = placeTankuRocks(tankuRand, tankuNodes, taken, nearCrowd)
  const tankuTint = new THREE.Color()
  const tankuSoil = [0, 0, 0]
  const tankuShade = mulberry32(2099)
  for (const kind of tankuNodes) {
    const spots = tankuRocks.filter((p) => p.kind === kind)
    const meshes = addInstances(drawn, kind.parts, offMission(spots), TANKU_ROCKS.scale, TANKU_ROCKS.tilt, tankuRand)
    spots.forEach((p, j) => {
      groundColorAt(p.x, p.z, tankuSoil)
      const shade = TANKU_SHADE * (0.9 + tankuShade() * 0.2)
      tankuTint.setRGB(...tankuSoil.map((g, c) => (g * shade) / TANKU_ALBEDO[c]), THREE.LinearSRGBColorSpace)
      for (const mesh of meshes) mesh.setColorAt(j, tankuTint)
    })
  }
  for (const p of tankuRocks) taken.push({ x: p.x, z: p.z, r: p.r })
  for (const p of garden) taken.push({ x: p.x, z: p.z, r: PALM_TRUNK })
  const oasis = placeGroveOasis(mulberry32(5503), plantNodes, taken, groves)
  for (const p of oasis) taken.push({ x: p.x, z: p.z, r: Math.max(0.85, p.r * 0.55) })
  const road = placeRoadPlants(plantRand, plantNodes, taken)
  const plants = road.placed
  const forestPack = placeForest(
    mulberry32(4419),
    plantNodes,
    taken.concat(plants.map((p) => ({ x: p.x, z: p.z, r: p.r }))),
  )
  const forest = forestPack.placed
  const scrub = placeCoastScrub(
    mulberry32(8087),
    plantNodes,
    taken.concat(plants, forest).map((p) => ({ x: p.x, z: p.z, r: p.r })),
  )
  const roadside = oasis.concat(plants, forest, scrub.placed)
  const isHidden = (c) => boulders.some((b) => b.hidden && b.x === c.x && b.z === c.z)
  const islandRand = mulberry32(6607)
  const islandTaken = taken.filter((c) => !isHidden(c)).concat(plants.concat(forest).map((p) => ({ x: p.x, z: p.z, r: p.r })))
  const islandPalmRand = mulberry32(2719)
  const islandPalms = placeLighthousePalms(islandPalmRand, islandTaken)
  for (const p of islandPalms) {
    p.kind = Math.floor(islandPalmRand() * palmKinds.length)
    islandTaken.push({ x: p.x, z: p.z, r: PALM_TRUNK })
  }
  // One lawn, so its groves are sized together.
  sizePalmCluster(islandPalms, { ...LIGHTHOUSE_LAWN, fx: 1, fz: 0, lx: 0, lz: 1 }, palmHeights)
  aimLeaners(islandPalms, palmKinds, palmHeights, palms)
  palmKinds.forEach((parts, i) => addInstances(drawn, parts, islandPalms.filter((p) => p.kind === i), PALMS.scale, 0, islandPalmRand, PALM_STRETCH, true, true, PALM_SINK))
  const island = placeLighthousePlants(islandRand, plantNodes, islandTaken)
  // The park inside the beach loop, and the sand round it.
  const bayRand = mulberry32(6180)
  const bayTaken = [...bayRocks.map((b) => ({ x: b.x, z: b.z, r: b.width * 0.42 })), ...crowdSpots.map((p) => ({ x: p.x, z: p.z, r: 0.5 }))]
  const parkPalms = placeParkPalms(bayRand, bayTaken)
  const bayGroves = [parkPalms, ...BAY_PALMS.map((grove) => grove.map((p) => ({ ...p })))]
  for (const grove of bayGroves) {
    for (const p of grove) {
      p.kind = Math.floor(bayRand() * palmKinds.length)
      bayTaken.push({ x: p.x, z: p.z, r: PALM_TRUNK })
    }
    sizePalmCluster(grove, grove === parkPalms ? PARK_HEART : foliageEllipse(grove), palmHeights)
  }
  aimLeaners(bayGroves.flat(), palmKinds, palmHeights, [...palms, ...garden])
  palmKinds.forEach((parts, i) => addInstances(drawn, parts, bayGroves.flat().filter((p) => p.kind === i), PALMS.scale, 0, bayRand, PALM_STRETCH, true, true, PALM_SINK))
  const bayPlants = placeClumps(bayRand, plantNodes, bayTaken, PARK_PLANTS, { ...PARK_HEART, x: -127, z: -100, a: 36, b: 36 }, parkFits)
  bayPlants.push(...placeBaySprigs(bayRand, plantNodes, bayTaken))
  const gardenPlantRand = mulberry32(8843)
  const gardenPlants = placeGardenPlants(gardenPlantRand, plantNodes)
  const onLot = (lot, p) => Math.abs(p.x - lot.x) <= lot.hx + 1.5 && Math.abs(p.z - lot.z) <= lot.hz + 1.5
  const nearGrove = (grove, p) => grove.some((g) => Math.hypot(g.x - p.x, g.z - p.z) < 9)
  const yards = LOTS.map((lot) => foliageEllipse([
    { x: lot.x + lot.hx, z: lot.z + lot.hz },
    { x: lot.x - lot.hx, z: lot.z + lot.hz },
    { x: lot.x + lot.hx, z: lot.z - lot.hz },
    { x: lot.x - lot.hx, z: lot.z - lot.hz },
    ...garden.filter((p) => onLot(lot, p)),
    ...gardenPlants.filter((p) => onLot(lot, p)),
  ], true))
  const green = [...palms, ...garden, ...oasis, ...plants, ...forest, ...scrub.placed, ...gardenPlants]
  const lawns = seatOnGrass([
    ...yards,
    ...groves.map((grove) => foliageEllipse([...grove, ...oasis.filter((p) => nearGrove(grove, p))])),
    ...forestPack.patches,
    ...scrub.patches,
    ...road.clumps.map((clump) => foliageEllipse(clump)),
  ], green)
  // First in line, so the slot limit never drops them.
  lawns.unshift(...PARK_LAWNS, ...SEA_LAWNS)
  lawns.push(island.lawn)
  setForestPatches(lawns)
  for (const set of rockletSets) tintRocklets(set)
  // Rule: cacti grow only on sand. The lawns exist only now, so any cactus at or beside one is hidden here,
  // after its random draws, and everything scattered after it stays put.
  for (const { spots, meshes } of cactusSets) hideOnGrass(spots, meshes)
  // More cacti, to make up for those the lawns hid. Placed last with their own seed, on open sand only,
  // clear of everything already standing, so nothing placed before them moves.
  const standing = [
    ...taken,
    ...roadside.map((p) => ({ x: p.x, z: p.z, r: p.r ?? 1 })),
    ...islandPalms.map((p) => ({ x: p.x, z: p.z, r: PALM_TRUNK })),
    ...island.placed.map((p) => ({ x: p.x, z: p.z, r: p.r ?? 1 })),
    ...bayTaken,
    ...gardenPlants.map((p) => ({ x: p.x, z: p.z, r: p.r ?? 1 })),
  ]
  const sandRoom = (x, z) =>
    !nearGrass(x, z) && !onMission(x, z, 4) && !onMissionPaving(x, z, PAVING_GAP) && standing.every((c) => Math.hypot(c.x - x, c.z - z) >= c.r + CACTUS_ROOM)
  const extraCactusRand = mulberry32(3343)
  const extraCacti = placeCacti(EXTRA_CACTI, extraCactusRand, nearCrowd, palms, sandRoom, EXTRA_CACTUS_DEPTH, 1)
  const extraSets = CACTUS_KINDS.map((name, k) => addInstances(cactusDrawn, cactusKinds.get(name), extraCacti.filter((_, j) => j % CACTUS_KINDS.length === k), CACTUS_SCALE[name], 0, extraCactusRand, CACTUS_STRETCH, true, true))
  CACTUS_KINDS.forEach((name, k) => looseCacti?.add([...cactusSets.filter((set) => set.name === name).map((set) => set.meshes), extraSets[k]]))
  // Rule: green leafy plants and bushes only grow on grass. The patches above try to cover every
  // stem, but the shader keeps grass off sand (outside yards) and pavement, and drops patches past
  // its slot limit, so each stem is checked against what the ground actually paints.
  const onGrass = (p) => p.kind.name.startsWith('Dry_') || onLawn(p.x, p.z)
  // Grown where there is room: the larger footprint must still stay past the truck's reach (the park's fence edge there).
  const grow = (edge) => (p) => {
    const room = (pastReach(p.x, p.z) - edge) / Math.max(p.r ?? 0, 0.3)
    p.grow = THREE.MathUtils.clamp(room, 1, PLANT_GROW)
  }
  roadside.forEach(grow(TRUCK_REACH))
  island.placed.forEach(grow(TRUCK_REACH))
  bayPlants.forEach(grow(PARK_EDGE))
  // Shrubs are under a shadow texel. Palms, cacti and the larger rocks still cast.
  for (const kind of plantNodes) {
    addInstances(drawn, kind.parts, offMission(roadside.filter((p) => p.kind === kind && onGrass(p))), PLANTS.scale, 0, plantRand, PLANT_STRETCH, false, true)
    addInstances(drawn, kind.parts, offMission(gardenPlants.filter((p) => p.kind === kind && onGrass(p))), PLANTS.scale, 0, gardenPlantRand, GARDEN_PLANT_STRETCH, false, true)
    addInstances(drawn, kind.parts, offMission(island.placed.filter((p) => p.kind === kind && onGrass(p))), PLANTS.scale, 0, islandRand, PLANT_STRETCH, false, true)
    addInstances(drawn, kind.parts, bayPlants.filter((p) => p.kind === kind && onGrass(p)), PLANTS.scale, 0, bayRand, PLANT_STRETCH, false, true)
  }
  const overRand = mulberry32(4127)
  const overPalms = placeOverhangPalms(overRand, crowdSpots, [
    ...standing,
    ...extraCacti.map((p) => ({ x: p.x, z: p.z, r: 1 })),
    ...palms.map((p) => ({ x: p.x, z: p.z, r: PALM_TRUNK })),
  ])
  const leaner = palmKinds.findIndex((parts) => parts.lean)
  for (const p of overPalms) {
    p.kind = leaner
    p.size = OVERHANG.size[0] + overRand() * (OVERHANG.size[1] - OVERHANG.size[0])
    p.tip = OVERHANG.tip[0] + overRand() * (OVERHANG.tip[1] - OVERHANG.tip[0])
    const road = nearestOnTrack(p.x, p.z)
    p.heading = Math.atan2(road.z - p.z, road.x - p.x) + (overRand() * 2 - 1) * OVERHANG.swing
  }
  addInstances(drawn, palmKinds[leaner], overPalms, PALMS.scale, 0, overRand, PALM_STRETCH, true, true, PALM_SINK)
  addTrunkPosts(physics)
  addInstanceGroups(scene, drawn, swayReach, WIND_GAIN)
  // Last, with a seed of its own, so nothing above moves for it.
  // Not `taken`: its circles allow for a boulder tipped on its side, which would fill the cliffs.
  const inTheWay = [
    ...poleTops().map((p) => ({ x: p.x, z: p.z, r: 2 })),
    ...boulders.filter((b) => !b.hidden).map((b) => ({ x: b.x, z: b.z, r: b.width * 0.3 })),
    ...[...palms, ...islandPalms, ...overPalms].map((p) => ({ x: p.x, z: p.z, r: 2 })),
    ...crowdSpots.map((p) => ({ x: p.x, z: p.z, r: 2 })),
    ...[...cacti, ...extraCacti, ...tankuRocks, ...roadside].map((p) => ({ x: p.x, z: p.z, r: p.r ?? 1 })),
  ]
  // The villas' green verge runs some way out from their lane.
  const VERGE = 10
  const built = [(x, z, r) => nearVillas(x, z, r + VERGE), (x, z, r) => nearVillaLane(x, z, r + VERGE), nearYacht, nearLighthouse, nearFence, nearPaddock, nearFoodTruck, nearParkedCar, nearTvVan, nearBillboard, nearPowerLine, onMission, onBeachfront, onTerrace]
  const cliffRocks = await createCliffs(scene, {
    ...rocks,
    free: (x, z, r) => !grassGround(x, z) && !built.some((near) => near(x, z, r)) && inTheWay.every((c) => Math.hypot(c.x - x, c.z - z) >= c.r + r),
  })
  const grassAvoid = [...taken, ...cliffRocks, ...islandPalms.map((p) => ({ x: p.x, z: p.z, r: PALM_TRUNK })), ...bayTaken, ...overPalms.map((p) => ({ x: p.x, z: p.z, r: PALM_TRUNK }))]
  grassSpots(lawns, grassAvoid).then((spots) => createGrass(scene, spots, { clock: WIND_CLOCK, gain: WIND_GAIN }))
}

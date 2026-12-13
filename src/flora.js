import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import {
  BRIDGE_S,
  firstTurnRockSpots,
  groundColorAt,
  nearestOnTrack,
  nearPaddock,
  nearStartArch,
  nearVillaLane,
  pastReach,
  pointAtS,
  roadDistance,
  terrainHeight,
  TRACK_LENGTH,
  WATER_LEVEL,
} from './track.js'
import { nearFoodTruck } from './foodTruck.js'
import { nearLighthouse } from './lighthouse.js'
import { LOTS } from './neighbourhood.js'
import { nearVillas } from './villas.js'
import { nearYacht } from './yacht.js'
import { barrierSpots } from './barriers.js'
import { roadBarrierSpots } from './roadBarriers.js'

// Quixel Megascans "Desert American Plant Cactus Medium" 14 and 11, low LOD. Scanned at real size, so scaled up to read from the cab.
const CACTI = [
  { url: '/models/cactus_saguaro.glb', count: 22, scale: [5, 7.5] },
  { url: '/models/cactus_pear.glb', count: 16, scale: [2.35, 3.6] },
]
const CACTUS_TILT = 0.16
const CACTUS_STRETCH = 0.1
// Diffuse multiplier: the scans read dark against the graded sand.
const CACTUS_BRIGHTNESS = 1.2
// Palm_01/03/04 from TankU's vegetation pack, via scripts/palms_from_tanku_blender.py; 4.3–6.3 m tall at source.
const PALMS = { url: '/models/palms.glb', scale: [1.61, 2.3] }
const PALM_TILT = 0.18
const PALM_STRETCH = 0.08
// Bushes, broad leaves and dry ground cover from the same pack, via scripts/plants_from_tanku_blender.py.
// Authored about 0.2–3.4 m tall, drawn at 1.5–1.875 times that. Weights match TankU's vegetation catalog.
const PLANTS = { url: '/models/plants.glb', count: 84, scale: [1.5, 1.875] }
const PLANT_WEIGHT = {
  Bush_01: 1.1, Bush_02: 1, Bush_03: 0.7, Bush_04: 0.85,
  Plant_01: 0.9, Plant_02: 0.9, Plant_03: 1, Plant_04: 0.55,
  Plant_05: 1, Plant_06: 1.05, Plant_07: 1.15, Plant_08: 1,
  Dry_Plant_01: 1.2, Dry_Plant_02: 1.1, Dry_Plant_03: 0.9, Dry_Plant_04: 1.15,
}
const PLANT_TILT = 0.16
const PLANT_STRETCH = 0.08
// Garden beds are walled and already hold palms, so these stay upright and shrub-sized.
const GARDEN_PLANT_TILT = 0.08
const GARDEN_PLANT_STRETCH = 0.05
// Air between footprints, so a plant stands on its own ground.
const STAND_GAP = 0.5
// A truck's far corner reaches this far past the reset line. Same figure the palms use.
const TRUCK_REACH = 2.8
// A few meters past the truck's reach. Farther than this and a low plant drops out of the cab view.
const PLANT_BAND = 2.4
// Dev-menu gain on the palm color maps. The trees load after the first look apply, so the gain is kept
// and painted on once the materials exist.
let palmGain = 1
const palmMaterials = []

export function setPalmBrightness(gain) {
  palmGain = gain
  for (const mat of palmMaterials) mat.color.copy(mat.userData.baseColor).multiplyScalar(gain)
}

const GROVES = 10
const GROVE_SIZE = [3, 7]
// Groves are short clumps along the road, in a band starting right at PALM_NEAR.
const GROVE_LENGTH = 10
const GROVE_DEPTH = 4.5
const GROVE_GAP = 30
const PALM_SPACING = 3.4
// Meters past the reset line. A truck's center stops at the line; its far corner reaches 2.8 m
// past it, and the widest scaled trunk is 0.92 m in radius, so nothing can touch a palm.
const PALM_NEAR = 3.75

// Megascans canyon sandstone boulder, ~1 m across at source; blown up to outcrop size so its ~830 tris pay their way.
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
// Footprint width: from the smallest, up to the second value by the road and the third at the band's far side.
const ROCKLET_WIDTH = [0.3, 0.825, 2.25]
// The 1438-face slab and the 600-face block turn up less than the rest.
const ROCKLET_WEIGHT = { Rock_03: 0.25, Rock_04: 0.5 }
// Mean linear albedo of the pack's color map, printed by the script.
const ROCKLET_ALBEDO = [0.28, 0.256, 0.223]
// Small rocks are mostly shadowed side, so they carry the sand's albedo or a bit over to read as the same palette.
const ROCKLET_SHADE = 1.15
const BRIDGE_CLEAR = 34

const GROUND = { x0: -250, x1: 250, z0: -190, z1: 190 }
// Past the reset line so trucks never reach them, but close enough to frame the road.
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
  if (Math.hypot(x, z) < 8 || nearStartArch(x, z) || nearCrowd(x, z) || nearLighthouse(x, z) || nearVillas(x, z) || nearVillaLane(x, z, 2)) return false
  if (pastReach(x, z) < NEAR) return false
  const y = terrainHeight(x, z)
  if (y < WATER_LEVEL + 0.8) return false
  const slope = Math.max(
    Math.abs(terrainHeight(x + 1, z) - terrainHeight(x - 1, z)),
    Math.abs(terrainHeight(x, z + 1) - terrainHeight(x, z - 1)),
  )
  return slope <= 1.4
}

function roadSide(rand) {
  return rand() < SHORE_SIDE ? 1 : -1
}

function besideRoad(rand, far) {
  const p = pointAtS(rand() * TRACK_LENGTH)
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
      const want = bed.w > 2 ? 3 : 1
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
    const s = rand() * TRACK_LENGTH
    const side = roadSide(rand)
    const c = pastLine(s, side, PALM_NEAR)
    if (!clear(c.x, c.z, palms, GROVE_GAP)) continue
    const want = GROVE_SIZE[0] + Math.floor(rand() * (GROVE_SIZE[1] - GROVE_SIZE[0] + 1))
    const members = []
    for (let k = 0; k < want * 16 && members.length < want; k++) {
      // Front row hugs the line; the rest step back a little so the grove has depth.
      const { x, z } = pastLine(s + (rand() - 0.5) * 2 * GROVE_LENGTH, side, PALM_NEAR + rand() ** 1.8 * GROVE_DEPTH)
      if (pastReach(x, z) < PALM_NEAR - 0.1 || !fits(x, z, nearCrowd) || !clear(x, z, palms, PALM_SPACING) || !clear(x, z, members, PALM_SPACING)) continue
      members.push({ x, z })
    }
    if (members.length < 3) continue
    palms.push(...members)
    groves.push(members)
  }
  return { palms, groves }
}

// Small stands past the reset line, kept off the palm groves so the two read as different patches.
function placeCacti(total, rand, nearCrowd, palms) {
  const placed = []
  const ok = (x, z, extra) => fits(x, z, nearCrowd) && clear(x, z, placed, CACTUS_SPACING) && clear(x, z, extra, CACTUS_SPACING) && clear(x, z, palms, 6)
  for (let tries = 0; tries < total * 40 && placed.length < total; tries++) {
    const s = rand() * TRACK_LENGTH
    const side = roadSide(rand)
    const anchor = pastLine(s, side, CACTUS_NEAR + rand() ** 1.6 * CACTUS_DEPTH)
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
    if (patch.length < 2) continue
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
  if (nearLighthouse(x, z, r)) return false
  if (nearPaddock(x, z, r + 4)) return false
  return footprint(x, z, r * 0.75).every(
    (p) =>
      pastReach(p.x, p.z) > NEAR &&
      !nearCrowd(p.x, p.z) &&
      !nearStartArch(p.x, p.z) &&
      !nearVillas(p.x, p.z) &&
      !nearVillaLane(p.x, p.z, 1) &&
      !nearPaddock(p.x, p.z, 2),
  )
}

// Half frame the road, half sit out in open country; big ones sometimes shed a smaller neighbor.
function placeBoulders(rand, nearCrowd, avoid) {
  const placed = []
  const [w0, w1] = BOULDERS.width
  const tryAt = (x, z, width) => {
    const r = width / 2
    if (!boulderFits(x, z, r, nearCrowd) || !clear(x, z, avoid, r + 3)) return false
    if (placed.some((b) => Math.hypot(b.x - x, b.z - z) < (b.width + width) * 0.42)) return false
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

function rockletFits(x, z, nearCrowd, bridge) {
  if (x < GROUND.x0 || x > GROUND.x1 || z < GROUND.z0 || z > GROUND.z1) return false
  if (Math.hypot(x, z) < 8 || nearStartArch(x, z) || nearCrowd(x, z) || nearLighthouse(x, z) || nearVillas(x, z) || nearFoodTruck(x, z) || nearVillaLane(x, z, 1.5)) return false
  if (Math.hypot(x - bridge.x, z - bridge.z) < BRIDGE_CLEAR || roadDistance(x, z) < ROCKLET_BAND[0]) return false
  if (nearPaddock(x, z, 1.5)) return false
  const y = terrainHeight(x, z)
  if (y < WATER_LEVEL + 0.4) return false
  const slope = Math.max(
    Math.abs(terrainHeight(x + 1, z) - terrainHeight(x - 1, z)),
    Math.abs(terrainHeight(x, z + 1) - terrainHeight(x, z - 1)),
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
    const width = w0 + rand() ** 2.2 * (wNear + (wFar - wNear) * far - w0)
    if (!clear(x, z, plants, 1.4 + width / 2)) return
    if (boulders.some((b) => Math.hypot(b.x - x, b.z - z) < b.width / 2 + width)) return
    if (placed.some((r) => Math.hypot(r.x - x, r.z - z) < (r.width + width) * 0.5)) return
    placed.push({ x, z, width })
  }
  for (let c = 0; c < ROCKLETS.clusters; c++) {
    const p = pointAtS(rand() * TRACK_LENGTH)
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

function addRocklets(scene, parts, spots, rand) {
  if (!spots.length) return
  const tall = unitRock(parts)
  const dummy = new THREE.Object3D()
  const tint = new THREE.Color()
  const soil = [0, 0, 0]
  const meshes = parts.map(({ geometry, material }) => new THREE.InstancedMesh(geometry, material, spots.length))
  spots.forEach((p, j) => {
    groundColorAt(p.x, p.z, soil)
    const shade = ROCKLET_SHADE * (0.9 + rand() * 0.2)
    tint.setRGB(...soil.map((g, c) => (g * shade) / ROCKLET_ALBEDO[c]), THREE.LinearSRGBColorSpace)
    for (const mesh of meshes) mesh.setColorAt(j, tint)
    const lift = ROCKLET_LIFT[0] + rand() * (ROCKLET_LIFT[1] - ROCKLET_LIFT[0])
    const tx = (rand() - 0.5) * ROCKLETS.tilt
    const tz = (rand() - 0.5) * ROCKLETS.tilt
    const sink = 0.15 * tall * lift * p.width + Math.sin(Math.max(Math.abs(tx), Math.abs(tz))) * p.width * 0.5
    dummy.position.set(p.x, terrainHeight(p.x, p.z) - sink, p.z)
    dummy.rotation.set(tx, rand() * Math.PI * 2, tz)
    dummy.scale.set(p.width, p.width * lift, p.width)
    dummy.updateMatrix()
    for (const mesh of meshes) mesh.setMatrixAt(j, dummy.matrix)
  })
  for (const mesh of meshes) {
    mesh.computeBoundingSphere()
    mesh.castShadow = true
    mesh.receiveShadow = true
    scene.add(mesh)
  }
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
    parts.push({ geometry, material })
  })
  return parts
}

async function loadPlant(url) {
  return bakeParts((await new GLTFLoader().loadAsync(url)).scene)
}

async function loadPlants(url) {
  return (await new GLTFLoader().loadAsync(url)).scene.children.map(bakeParts)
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

async function loadNamed(url) {
  const root = (await new GLTFLoader().loadAsync(url)).scene
  return root.children.map((child) => {
    const parts = bakeParts(child)
    return { name: child.name, parts, weight: PLANT_WEIGHT[child.name] ?? 1, ...partBounds(parts) }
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
// Crowd barrier is 2.3 × 0.72 m; the water barrier is 2 × 0.6 m. The circle covers the rectangle.
const BARRIER_R = Math.hypot(1.15, 0.36)
const ROAD_BARRIER_R = Math.hypot(1, 0.3)

function sceneryCircles(people, palms, cacti, cactusKinds, boulders, rocklets) {
  const circles = []
  for (const p of palms) circles.push({ x: p.x, z: p.z, r: PALM_TRUNK })
  let next = 0
  CACTI.forEach((kind, i) => {
    const r = grownRadius(partBounds(cactusKinds[i]), kind.scale[1], CACTUS_TILT, CACTUS_STRETCH)
    for (const p of cacti.slice(next, next + kind.count)) circles.push({ x: p.x, z: p.z, r })
    next += kind.count
  })
  for (const b of boulders) circles.push({ x: b.x, z: b.z, r: swungRadius(b.width, b.lift ?? BOULDERS.height[1], BOULDERS.tilt) })
  for (const p of rocklets) circles.push({ x: p.x, z: p.z, r: swungRadius(p.width, ROCKLET_LIFT[1], ROCKLETS.tilt) })
  for (const p of people) circles.push({ x: p.x, z: p.z, r: PERSON_R })
  for (const p of barrierSpots()) circles.push({ x: p.x, z: p.z, r: BARRIER_R })
  for (const p of roadBarrierSpots()) circles.push({ x: p.x, z: p.z, r: ROAD_BARRIER_R })
  return circles
}

function overlaps(x, z, r, circles) {
  const need = r + STAND_GAP
  for (let i = 0; i < circles.length; i++) {
    const c = circles[i]
    const reach = c.r + need
    const dx = c.x - x
    const dz = c.z - z
    if (dx * dx + dz * dz < reach * reach) return true
  }
  return false
}

function plantFits(x, z, radius) {
  if (x < GROUND.x0 + radius || x > GROUND.x1 - radius || z < GROUND.z0 + radius || z > GROUND.z1 - radius) return false
  if (Math.hypot(x, z) < 8 + radius) return false
  if (nearStartArch(x, z, radius) || nearLighthouse(x, z, radius) || nearVillas(x, z, radius) || nearYacht(x, z, radius)) return false
  if (pastReach(x, z) < TRUCK_REACH + radius + STAND_GAP) return false
  const road = nearestOnTrack(x, z)
  const dx = road.x - x
  const dz = road.z - z
  const len = Math.hypot(dx, dz) || 1
  if (pastReach(x + (dx / len) * radius, z + (dz / len) * radius) < TRUCK_REACH + STAND_GAP) return false
  const y = terrainHeight(x, z)
  if (y < WATER_LEVEL + 0.8) return false
  const slope = Math.max(
    Math.abs(terrainHeight(x + 1, z) - terrainHeight(x - 1, z)),
    Math.abs(terrainHeight(x, z + 1) - terrainHeight(x, z - 1)),
  )
  return slope <= 1.4
}

function pickKind(rand, kinds, weight) {
  let pick = rand() * weight
  return kinds.find((k) => (pick -= k.weight) < 0) ?? kinds.at(-1)
}

// In the near band, beside a palm, so the shrub sits with the tree and closer to the road than the crown.
function besidePalm(rand, palm, radius) {
  const road = nearestOnTrack(palm.x, palm.z)
  const side = Math.sign(road.lateral) || 1
  const along = (rand() - 0.5) * 8
  const past = TRUCK_REACH + radius + STAND_GAP + rand() ** 1.8 * PLANT_BAND
  return pastLine(road.s + along, side, past)
}

function placeRoadPlants(rand, kinds, taken, groves) {
  const placed = []
  const blocked = taken.slice()
  const weight = kinds.reduce((n, k) => n + k.weight, 0)
  const consider = (at, extra) => {
    const kind = pickKind(rand, kinds, weight)
    const scale = PLANTS.scale[0] + rand() * (PLANTS.scale[1] - PLANTS.scale[0])
    const radius = grownRadius(kind, scale, PLANT_TILT, PLANT_STRETCH)
    const { x, z } = at(radius)
    if (!plantFits(x, z, radius) || overlaps(x, z, radius, blocked) || overlaps(x, z, radius, extra)) return null
    return { x, z, scale, kind, r: radius }
  }
  const commit = (spots) => {
    for (const spot of spots) {
      placed.push(spot)
      blocked.push({ x: spot.x, z: spot.z, r: spot.r })
    }
  }

  for (const grove of groves) {
    const want = 4 + Math.floor(rand() * 3)
    const clump = []
    for (let k = 0; k < want * 24 && clump.length < want && placed.length + clump.length < PLANTS.count; k++) {
      const palm = grove[Math.floor(rand() * grove.length)]
      const spot = consider((radius) => besidePalm(rand, palm, radius), clump)
      if (spot) clump.push(spot)
    }
    if (clump.length >= 2) commit(clump)
  }

  for (let tries = 0; tries < PLANTS.count * 30 && placed.length < PLANTS.count; tries++) {
    const s = rand() * TRACK_LENGTH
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
  return placed
}

// stretch: how far height and girth may drift apart, so repeats of one mesh read as different plants.
function addInstances(scene, parts, spots, range, tilt, rand, stretch = 0) {
  if (!spots.length) return
  const dummy = new THREE.Object3D()
  const meshes = parts.map(({ geometry, material }) => new THREE.InstancedMesh(geometry, material, spots.length))
  spots.forEach((p, j) => {
    const scale = p.scale ?? range[0] + rand() * (range[1] - range[0])
    dummy.position.set(p.x, terrainHeight(p.x, p.z) - 0.04 * scale, p.z)
    dummy.rotation.set((rand() - 0.5) * tilt, rand() * Math.PI * 2, (rand() - 0.5) * tilt)
    const tall = 1 + (rand() - 0.5) * 2 * stretch
    dummy.scale.set(scale / Math.sqrt(tall), scale * tall, scale / Math.sqrt(tall))
    dummy.updateMatrix()
    for (const mesh of meshes) mesh.setMatrixAt(j, dummy.matrix)
  })
  for (const mesh of meshes) {
    mesh.computeBoundingSphere()
    mesh.castShadow = true
    mesh.receiveShadow = true
    scene.add(mesh)
  }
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

// Outcrops are their own objects so the placer can move one. The first-turn cluster stays instanced.
const BIG_ROCK = 8

function boulderPose(p, rand, tall) {
  const lift = p.lift ?? BOULDERS.height[0] + rand() * (BOULDERS.height[1] - BOULDERS.height[0])
  const tx = p.rx ?? (rand() - 0.5) * BOULDERS.tilt
  const ty = p.ry ?? rand() * Math.PI * 2
  const tz = p.rz ?? (rand() - 0.5) * BOULDERS.tilt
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

function addBoulderProp(scene, parts, p, pose, tint, index) {
  const group = new THREE.Group()
  group.name = `Boulder_${index}`
  group.userData.placeable = true
  group.position.set(p.x, pose.y, p.z)
  group.rotation.set(pose.tx, pose.ty, pose.tz)
  group.scale.set(p.width, p.width * pose.lift, p.width)
  for (const { geometry, material } of parts) {
    const mat = material.clone()
    mat.color.copy(tint)
    const mesh = new THREE.Mesh(geometry, mat)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
  }
  scene.add(group)
}

function addBoulders(scene, parts, spots, rand) {
  if (!spots.length) return
  const tall = unitRock(parts)
  const dummy = new THREE.Object3D()
  const tint = new THREE.Color()
  const sample = [0, 0, 0]
  const loose = []
  let big = 0
  for (const p of spots) {
    const pose = boulderPose(p, rand, tall)
    boulderTint(p, tint, sample)
    if (p.width >= BIG_ROCK) {
      addBoulderProp(scene, parts, p, pose, tint, big++)
      continue
    }
    loose.push({ p, pose, color: tint.clone() })
  }
  if (!loose.length) return
  const meshes = parts.map(({ geometry, material }) => new THREE.InstancedMesh(geometry, material, loose.length))
  loose.forEach(({ p, pose, color }, j) => {
    dummy.position.set(p.x, pose.y, p.z)
    dummy.rotation.set(pose.tx, pose.ty, pose.tz)
    dummy.scale.set(p.width, p.width * pose.lift, p.width)
    dummy.updateMatrix()
    for (const mesh of meshes) {
      mesh.setMatrixAt(j, dummy.matrix)
      mesh.setColorAt(j, color)
    }
  })
  for (const mesh of meshes) {
    mesh.computeBoundingSphere()
    mesh.castShadow = true
    mesh.receiveShadow = true
    scene.add(mesh)
  }
}

export async function createFlora(scene, crowdSpots = []) {
  const rand = mulberry32(4242)
  const nearCrowd = crowdGrid(crowdSpots)
  const { palms, groves } = placePalms(rand, nearCrowd)
  const cacti = placeCacti(CACTI.reduce((n, k) => n + k.count, 0), rand, nearCrowd, palms)
  // Own seed, so adding rocks leaves the existing palm and cactus layout untouched.
  const rockRand = mulberry32(9137)
  // First-turn roadside rocks use the same Megascans mesh/texture as the open-country ones.
  const boulders = [...placeBoulders(rockRand, nearCrowd, [...palms, ...cacti]), ...firstTurnRockSpots()]
  const rockletRand = mulberry32(5150)
  const rocklets = placeRocklets(rockletRand, nearCrowd, [...palms, ...cacti], boulders)
  const [rock, rockletScene, palmKinds, plantNodes, ...cactusKinds] = await Promise.all([
    loadPlant(BOULDERS.url),
    new GLTFLoader().loadAsync(ROCKLETS.url).then((gltf) => gltf.scene),
    loadPlants(PALMS.url),
    loadNamed(PLANTS.url),
    ...CACTI.map((k) => loadPlant(k.url)),
  ])
  addBoulders(scene, rock, boulders, rockRand)

  const rockletKinds = rockletScene.children.map((o) => ({ parts: bakeParts(o), weight: ROCKLET_WEIGHT[o.name] ?? 1, spots: [] }))
  const totalWeight = rockletKinds.reduce((n, k) => n + k.weight, 0)
  for (const p of rocklets) {
    let pick = rockletRand() * totalWeight
    const kind = rockletKinds.find((k) => (pick -= k.weight) < 0) ?? rockletKinds.at(-1)
    kind.spots.push(p)
  }
  for (const kind of rockletKinds) addRocklets(scene, kind.parts, kind.spots, rockletRand)

  const byKind = palmKinds.map(() => [])
  for (const p of palms) byKind[Math.floor(rand() * palmKinds.length)].push(p)
  // Bushes and low plants ship in the same pack, so the palm brightness gain paints them too.
  for (const parts of [...palmKinds, ...plantNodes.map((kind) => kind.parts)]) {
    for (const { material } of parts) {
      if (!material.map || palmMaterials.includes(material)) continue
      material.userData.baseColor = material.color.clone()
      palmMaterials.push(material)
    }
  }
  setPalmBrightness(palmGain)
  palmKinds.forEach((parts, i) => addInstances(scene, parts, byKind[i], PALMS.scale, PALM_TILT, rand, PALM_STRETCH))
  const garden = gardenPalms()
  const gardenRand = mulberry32(3301)
  const gardenByKind = palmKinds.map(() => [])
  for (const p of garden) gardenByKind[Math.floor(gardenRand() * palmKinds.length)].push(p)
  palmKinds.forEach((parts, i) => addInstances(scene, parts, gardenByKind[i], PALMS.scale, PALM_TILT, gardenRand, PALM_STRETCH))
  let next = 0
  CACTI.forEach((kind, i) => {
    for (const { material } of cactusKinds[i]) material.color.multiplyScalar(CACTUS_BRIGHTNESS)
    addInstances(scene, cactusKinds[i], cacti.slice(next, next + kind.count), kind.scale, CACTUS_TILT, rand, CACTUS_STRETCH)
    next += kind.count
  })

  const plantRand = mulberry32(7721)
  const taken = sceneryCircles(crowdSpots, palms, cacti, cactusKinds, boulders, rocklets)
  for (const p of garden) taken.push({ x: p.x, z: p.z, r: PALM_TRUNK })
  const plants = placeRoadPlants(plantRand, plantNodes, taken, groves)
  const gardenPlantRand = mulberry32(8843)
  const gardenPlants = placeGardenPlants(gardenPlantRand, plantNodes)
  for (const kind of plantNodes) {
    addInstances(scene, kind.parts, plants.filter((p) => p.kind === kind), PLANTS.scale, PLANT_TILT, plantRand, PLANT_STRETCH)
    addInstances(scene, kind.parts, gardenPlants.filter((p) => p.kind === kind), PLANTS.scale, GARDEN_PLANT_TILT, gardenPlantRand, GARDEN_PLANT_STRETCH)
  }
}

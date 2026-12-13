import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import {
  BRIDGE_S,
  groundColorAt,
  nearStartArch,
  pastReach,
  pointAtS,
  roadDistance,
  terrainHeight,
  TRACK_LENGTH,
  WATER_LEVEL,
} from './track.js'
import { nearLighthouse } from './lighthouse.js'

// Quixel Megascans "Desert American Plant Cactus Medium" 14 and 11, low LOD. Scanned at real size, so scaled up to read from the cab.
const CACTI = [
  { url: '/models/cactus_saguaro.glb', count: 44, scale: [5, 7.5] },
  { url: '/models/cactus_pear.glb', count: 32, scale: [2.35, 3.6] },
]
// Diffuse multiplier: the scans read dark against the graded sand.
const CACTUS_BRIGHTNESS = 1.2
// Palm_01/03/04 from TankU's vegetation pack, via scripts/palms_from_tanku_blender.py; 4.3–6.3 m tall at source.
const PALMS = { url: '/models/palms.glb', scale: [1.61, 2.3] }
const GROVES = 10
const GROVE_SIZE = [3, 7]
// Groves line the road: members spread along it, in a band starting right at PALM_NEAR.
const GROVE_LENGTH = 14
const GROVE_DEPTH = 7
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
const CACTUS_FAR = 55
const CACTUS_SPACING = 7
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
  if (Math.hypot(x, z) < 8 || nearStartArch(x, z) || nearCrowd(x, z) || nearLighthouse(x, z)) return false
  if (pastReach(x, z) < NEAR) return false
  const y = terrainHeight(x, z)
  if (y < WATER_LEVEL + 0.8) return false
  const slope = Math.max(
    Math.abs(terrainHeight(x + 1, z) - terrainHeight(x - 1, z)),
    Math.abs(terrainHeight(x, z + 1) - terrainHeight(x, z - 1)),
  )
  return slope <= 1.4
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

function placePalms(rand, nearCrowd) {
  const palms = []
  let groves = 0
  for (let tries = 0; tries < GROVES * 120 && groves < GROVES; tries++) {
    const s = rand() * TRACK_LENGTH
    const side = rand() < 0.5 ? -1 : 1
    const c = pastLine(s, side, PALM_NEAR)
    if (!clear(c.x, c.z, palms, GROVE_GAP)) continue
    const want = GROVE_SIZE[0] + Math.floor(rand() * (GROVE_SIZE[1] - GROVE_SIZE[0] + 1))
    let got = 0
    for (let k = 0; k < want * 16 && got < want; k++) {
      // Front row hugs the line; the rest step back a little so the grove has depth.
      const { x, z } = pastLine(s + (rand() - 0.5) * 2 * GROVE_LENGTH, side, PALM_NEAR + rand() ** 1.8 * GROVE_DEPTH)
      if (pastReach(x, z) < PALM_NEAR - 0.1 || !fits(x, z, nearCrowd) || !clear(x, z, palms, PALM_SPACING)) continue
      palms.push({ x, z })
      got++
    }
    if (got) groves++
  }
  return palms
}

// Mostly along the road, past the reset line; now and then a loose pair.
function placeCacti(total, rand, nearCrowd, palms) {
  const placed = []
  const ok = (x, z) => fits(x, z, nearCrowd) && clear(x, z, placed, CACTUS_SPACING) && clear(x, z, palms, 5)
  for (let tries = 0; tries < total * 60 && placed.length < total; tries++) {
    const { x, z } = besideRoad(rand, CACTUS_FAR)
    if (!ok(x, z)) continue
    placed.push({ x, z })
    if (rand() < 0.3 && placed.length < total) {
      const a = rand() * Math.PI * 2
      const r = CACTUS_SPACING + rand() * 3
      const bx = x + Math.cos(a) * r
      const bz = z + Math.sin(a) * r
      if (ok(bx, bz)) placed.push({ x: bx, z: bz })
    }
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
  return footprint(x, z, r * 0.75).every((p) => pastReach(p.x, p.z) > NEAR && !nearCrowd(p.x, p.z) && !nearStartArch(p.x, p.z))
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
  if (Math.hypot(x, z) < 8 || nearStartArch(x, z) || nearCrowd(x, z) || nearLighthouse(x, z)) return false
  if (Math.hypot(x - bridge.x, z - bridge.z) < BRIDGE_CLEAR || roadDistance(x, z) < ROCKLET_BAND[0]) return false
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
    const lift = 0.8 + rand() * 0.45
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

// stretch: how far height and girth may drift apart, so repeats of one mesh read as different plants.
function addInstances(scene, parts, spots, range, tilt, rand, stretch = 0) {
  if (!spots.length) return
  const dummy = new THREE.Object3D()
  const meshes = parts.map(({ geometry, material }) => new THREE.InstancedMesh(geometry, material, spots.length))
  spots.forEach((p, j) => {
    const scale = range[0] + rand() * (range[1] - range[0])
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

function addBoulders(scene, parts, spots, rand) {
  if (!spots.length) return
  const tall = unitRock(parts)
  const dummy = new THREE.Object3D()
  const tint = new THREE.Color()
  const sample = [0, 0, 0]
  const meshes = parts.map(({ geometry, material }) => new THREE.InstancedMesh(geometry, material, spots.length))
  spots.forEach((p, j) => {
    const ring = [p, ...footprint(p.x, p.z, p.width * 0.6)]
    const soil = [0, 0, 0]
    for (const q of ring) {
      groundColorAt(q.x, q.z, sample)
      for (let c = 0; c < 3; c++) soil[c] += sample[c] / ring.length
    }
    tint.setRGB(...soil.map((g, c) => (g * ROCK_SHADE) / ROCK_ALBEDO[c]), THREE.LinearSRGBColorSpace)
    for (const mesh of meshes) mesh.setColorAt(j, tint)
    const lift = BOULDERS.height[0] + rand() * (BOULDERS.height[1] - BOULDERS.height[0])
    const tx = (rand() - 0.5) * BOULDERS.tilt
    const tz = (rand() - 0.5) * BOULDERS.tilt
    // Sink into the lowest ground under the footprint, plus whatever the tilt lifts off it.
    const r = p.width / 2
    const ground = Math.min(terrainHeight(p.x, p.z), ...footprint(p.x, p.z, r * 0.8).map((q) => terrainHeight(q.x, q.z)))
    const sink = 0.12 * tall * lift * p.width + Math.sin(Math.max(Math.abs(tx), Math.abs(tz))) * r
    dummy.position.set(p.x, ground - sink, p.z)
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

export async function createFlora(scene, crowdSpots = []) {
  const rand = mulberry32(4242)
  const nearCrowd = crowdGrid(crowdSpots)
  const palms = placePalms(rand, nearCrowd)
  const cacti = placeCacti(CACTI.reduce((n, k) => n + k.count, 0), rand, nearCrowd, palms)
  // Own seed, so adding rocks leaves the existing palm and cactus layout untouched.
  const rockRand = mulberry32(9137)
  const boulders = placeBoulders(rockRand, nearCrowd, [...palms, ...cacti])
  const rockletRand = mulberry32(5150)
  const rocklets = placeRocklets(rockletRand, nearCrowd, [...palms, ...cacti], boulders)
  const [rock, rockletScene, palmKinds, ...cactusKinds] = await Promise.all([
    loadPlant(BOULDERS.url),
    new GLTFLoader().loadAsync(ROCKLETS.url).then((gltf) => gltf.scene),
    loadPlants(PALMS.url),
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
  palmKinds.forEach((parts, i) => addInstances(scene, parts, byKind[i], PALMS.scale, 0.18, rand, 0.08))
  let next = 0
  CACTI.forEach((kind, i) => {
    for (const { material } of cactusKinds[i]) material.color.multiplyScalar(CACTUS_BRIGHTNESS)
    addInstances(scene, cactusKinds[i], cacti.slice(next, next + kind.count), kind.scale, 0.16, rand, 0.1)
    next += kind.count
  })
}

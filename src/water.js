import * as THREE from 'three/webgpu'
import { loadTexture } from './loaders.js'
import {
  cameraFar,
  cameraNear,
  dot,
  float,
  mix,
  perspectiveDepthToViewZ,
  positionWorld,
  texture,
  vec2,
  vec3,
} from 'three/tsl'
import { WATER_LEVEL, terrainHeight } from './track.js'
import { SHORE_RANGE, WaterMesh, sceneDepth } from './WaterMesh.js'
import { createWaterImpact } from './waterImpact.js'

// Low-poly sheet on a slow swell, with drifting normal-map ripples, reflecting a sky color rather than the scene. It spans well past the ground
// grid so the basins at the map edge read as open water fading into the fog.
// Body runs from mint at the beach through a turquoise lagoon to deep blue (LOOK.waterColor); the sky tint is the pale aqua you see looking across the surface.
const BED_SIZE = 8000
// Mean of the open-sea bed in heightFrom. The grid edge sits on this, give or take the slow swell.
const BED_Y = -7.5

// Meters from the nearest dry ground. Depth alone dies in a few meters on a steep bank,
// so the cyan shallows never read from the chase camera.
const SHORE_STEP = 6
const SHORE_X0 = -312
const SHORE_Z0 = -270
const SHORE_COLS = 105
const SHORE_ROWS = 91
let shoreDist = null

// Rolling swell: long, low sines that lift the sheet itself. dir is the way each one travels.
// Boats are parked, so the total stays under what their hulls hide. Kept in step with SWELL_CELL:
// a wave needs about five cells to look round.
const SWELL = [
  { length: 92, height: 0.204, seconds: 10.5, dir: [-0.94, 0.34] },
  { length: 67, height: 0.132, seconds: 8.3, dir: [-0.62, -0.78] },
  { length: 53, height: 0.084, seconds: 6.9, dir: [-0.3, 0.95] },
].map((w) => {
  const k = (Math.PI * 2) / w.length / Math.hypot(...w.dir)
  return { kx: w.dir[0] * k, kz: w.dir[1] * k, speed: (Math.PI * 2) / w.seconds, height: w.height }
})
const SWELL_CELL = 10
// The even grid runs this far from the middle; past it the cells grow and the swell dies out.
const SWELL_REACH = 400
// Meters from land where the swell starts and where it is full. Flat at the beach, so the waterline stays put.
const SWELL_SHORE = 5
const SWELL_FULL = 55
let swellTime = 0
let swellScale = 1 // the tuner's wave height

function buildShoreDist() {
  const dist = new Float32Array(SHORE_COLS * SHORE_ROWS)
  dist.fill(1e6)
  for (let j = 0; j < SHORE_ROWS; j++) {
    for (let i = 0; i < SHORE_COLS; i++) {
      const depth = WATER_LEVEL - terrainHeight(SHORE_X0 + i * SHORE_STEP, SHORE_Z0 + j * SHORE_STEP)
      if (depth <= 0.35) dist[j * SHORE_COLS + i] = 0
    }
  }
  const ortho = 1
  const diag = Math.SQRT2
  for (let j = 0; j < SHORE_ROWS; j++) {
    for (let i = 0; i < SHORE_COLS; i++) {
      const n = j * SHORE_COLS + i
      let d = dist[n]
      if (i > 0) d = Math.min(d, dist[n - 1] + ortho)
      if (j > 0) d = Math.min(d, dist[n - SHORE_COLS] + ortho)
      if (i > 0 && j > 0) d = Math.min(d, dist[n - SHORE_COLS - 1] + diag)
      if (i + 1 < SHORE_COLS && j > 0) d = Math.min(d, dist[n - SHORE_COLS + 1] + diag)
      dist[n] = d
    }
  }
  for (let j = SHORE_ROWS - 1; j >= 0; j--) {
    for (let i = SHORE_COLS - 1; i >= 0; i--) {
      const n = j * SHORE_COLS + i
      let d = dist[n]
      if (i + 1 < SHORE_COLS) d = Math.min(d, dist[n + 1] + ortho)
      if (j + 1 < SHORE_ROWS) d = Math.min(d, dist[n + SHORE_COLS] + ortho)
      if (i + 1 < SHORE_COLS && j + 1 < SHORE_ROWS) d = Math.min(d, dist[n + SHORE_COLS + 1] + diag)
      if (i > 0 && j + 1 < SHORE_ROWS) d = Math.min(d, dist[n + SHORE_COLS - 1] + diag)
      dist[n] = d
    }
  }
  return dist
}

function shoreMeters(x, z) {
  shoreDist ??= buildShoreDist()
  const u = Math.max(0, Math.min(SHORE_COLS - 1.001, (x - SHORE_X0) / SHORE_STEP))
  const v = Math.max(0, Math.min(SHORE_ROWS - 1.001, (z - SHORE_Z0) / SHORE_STEP))
  const i = Math.floor(u)
  const j = Math.floor(v)
  const n = j * SHORE_COLS + i
  const near = shoreDist[n] + (shoreDist[n + 1] - shoreDist[n]) * (u - i)
  const far = shoreDist[n + SHORE_COLS] + (shoreDist[n + SHORE_COLS + 1] - shoreDist[n + SHORE_COLS]) * (u - i)
  return (near + (far - near) * (v - j)) * SHORE_STEP
}

// 0 where the sea lies flat, 1 in open water.
function swellAmount(x, z) {
  const edge = Math.max(Math.abs(x), Math.abs(z))
  return THREE.MathUtils.smoothstep(shoreMeters(x, z), SWELL_SHORE, SWELL_FULL)
    * (1 - THREE.MathUtils.smoothstep(edge, SWELL_REACH - 120, SWELL_REACH))
}

// Meters the swell lifts the sea at a spot right now, for things that float. Add it to WATER_LEVEL.
export function swellAt(x, z) {
  const amount = swellAmount(x, z)
  if (amount === 0) return 0
  let y = 0
  for (const w of SWELL) y += Math.sin(x * w.kx + z * w.kz - swellTime * w.speed) * w.height
  return y * amount * swellScale
}

// The sheet: even cells over the map, then a few growing ones out to the horizon. Lies in world XZ.
function seaGeometry() {
  const half = []
  for (let d = SWELL_CELL; d <= SWELL_REACH; d += SWELL_CELL) half.push(d)
  // Close enough together that the haze color, worked out per vertex, follows the sky.
  half.push(480, 560, 640, 760, 880, 1000)
  const line = [...half.map((d) => -d).reverse(), 0, ...half]
  const count = line.length
  const position = new Float32Array(count * count * 3)
  const normal = new Float32Array(count * count * 3)
  const amount = new Float32Array(count * count)
  const index = []
  for (let j = 0; j < count; j++) {
    for (let i = 0; i < count; i++) {
      const n = j * count + i
      position[n * 3] = line[i]
      position[n * 3 + 2] = line[j]
      normal[n * 3 + 1] = 1
      amount[n] = swellAmount(line[i], line[j])
      if (i + 1 < count && j + 1 < count) {
        index.push(n, n + count, n + 1, n + 1, n + count, n + count + 1)
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(normal, 3))
  geometry.setAttribute('swellAmount', new THREE.BufferAttribute(amount, 1))
  geometry.setIndex(index)
  return geometry
}

function shoreFade(meters, start, span) {
  const t = Math.max(0, Math.min(1, (meters - start) / span))
  return 1 - t * t * (3 - 2 * t)
}

// Smooth value noise, 0 to 1, for the baked water colors. Unseeded by the scatter, so nothing else moves.
function seaNoise(x, z) {
  const i = Math.floor(x)
  const j = Math.floor(z)
  const hash = (a, b) => {
    const s = Math.sin(a * 127.1 + b * 311.7) * 43758.5453
    return s - Math.floor(s)
  }
  const u = (x - i) ** 2 * (3 - 2 * (x - i))
  const v = (z - j) ** 2 * (3 - 2 * (z - j))
  const near = hash(i, j) + (hash(i + 1, j) - hash(i, j)) * u
  const far = hash(i, j + 1) + (hash(i + 1, j + 1) - hash(i, j + 1)) * u
  return near + (far - near) * v
}

// One quad, past the camera far plane from anywhere on the island. Drawn only in pixels the
// ground mesh left empty, so the shore and the canyon keep their own surface.
function createSeabed(scene) {
  const desert = loadTexture('/textures/ground/desert_color.ktx2')
  desert.wrapS = THREE.RepeatWrapping
  desert.wrapT = THREE.RepeatWrapping
  desert.colorSpace = THREE.SRGBColorSpace
  desert.anisotropy = 8

  const material = new THREE.MeshStandardMaterial({ metalness: 0, roughness: 0.95, fog: true })
  const world = positionWorld.xz
  const albedo = texture(desert, world.div(11.5)).rgb
  const macroUv = vec2(world.x.mul(0.8).add(world.y.mul(0.6)), world.y.mul(0.8).sub(world.x.mul(0.6))).div(61)
  const macro = dot(texture(desert, macroUv).rgb, vec3(0.2126, 0.7152, 0.0722)).div(0.111)
  // Desert layer tint times groundTint() at BED_Y, so the quad meets the meshed bed.
  material.colorNode = albedo.mul(vec3(0.961, 0.867, 0.919)).mul(mix(float(1), macro, 0.3))
  const sceneZ = perspectiveDepthToViewZ(sceneDepth, cameraNear, cameraFar)
  material.maskNode = sceneZ.lessThan(cameraFar.negate().add(1))

  const bed = new THREE.Mesh(new THREE.PlaneGeometry(BED_SIZE, BED_SIZE), material)
  bed.name = 'Seabed'
  bed.rotation.x = -Math.PI / 2
  bed.position.y = BED_Y
  // After the island mesh, so the mask sees its depth. Before the water, so it shows through.
  // Keep it the last opaque thing drawn: the water shares the depth copied here (sceneDepth).
  bed.renderOrder = 1
  scene.add(bed)
}

// The shallows round the backdrop islands (vistas.js). They are far off, so the map is coarse.
const FAR_HALF = 800
const FAR_TEXELS = 128

export function createWater(scene, sun, skyAt) {
  createSeabed(scene)

  const normals = loadTexture('/textures/water/waternormals.ktx2')
  normals.wrapS = THREE.RepeatWrapping
  normals.wrapT = THREE.RepeatWrapping

  if (!shoreDist) shoreDist = buildShoreDist()
  const shoreData = new Uint8Array(SHORE_COLS * SHORE_ROWS * 4)
  for (let j = 0; j < SHORE_ROWS; j++) {
    for (let i = 0; i < SHORE_COLS; i++) {
      const meters = shoreDist[j * SHORE_COLS + i] * SHORE_STEP
      const n = (j * SHORE_COLS + i) * 4
      const x = SHORE_X0 + i * SHORE_STEP
      const z = SHORE_Z0 + j * SHORE_STEP
      // The lagoon's rim wanders in and out, and is gone before the map's edge.
      const rim = meters + (seaNoise(x / 47, z / 47) - 0.5) * 30
      const edge = Math.min(i, j, SHORE_COLS - 1 - i, SHORE_ROWS - 1 - j)
      const inside = Math.min(1, edge / 4)
      // The distances run out to open sea before the map's edge. The rim's bands are wider, so it needs longer.
      const seaward = (m, k) => Math.round((1 - (1 - Math.max(0, Math.min(1, m / SHORE_RANGE))) * k) * 255)
      // Reef and seagrass: loose dark patches on the shelf, none on the beach or in the deep.
      const reef = THREE.MathUtils.smoothstep(seaNoise(x / 25 + 40, z / 25) * 0.7 + seaNoise(x / 11, z / 11 + 70) * 0.3, 0.5, 0.72)
        * THREE.MathUtils.smoothstep(meters, 8, 20) * shoreFade(meters, 34, 28)
      shoreData[n] = seaward(rim, THREE.MathUtils.smoothstep(edge, 0, 9))
      shoreData[n + 1] = seaward(meters, inside)
      shoreData[n + 2] = Math.round(reef * inside * 255)
      shoreData[n + 3] = 255
    }
  }
  const shoreMap = new THREE.DataTexture(shoreData, SHORE_COLS, SHORE_ROWS, THREE.RGBAFormat, THREE.UnsignedByteType)
  shoreMap.colorSpace = THREE.NoColorSpace
  shoreMap.flipY = false
  shoreMap.needsUpdate = true
  shoreMap.magFilter = THREE.LinearFilter
  shoreMap.minFilter = THREE.LinearFilter

  // Empty until the islands are built: addFarShores fills it in.
  const farMap = new THREE.DataTexture(
    new Uint8Array(FAR_TEXELS * FAR_TEXELS * 4).fill(255), FAR_TEXELS, FAR_TEXELS, THREE.RGBAFormat, THREE.UnsignedByteType,
  )
  farMap.colorSpace = THREE.NoColorSpace
  farMap.magFilter = THREE.LinearFilter
  farMap.minFilter = THREE.LinearFilter
  farMap.needsUpdate = true

  const looks = {
    farMap,
    farHalf: FAR_HALF,
    swell: SWELL,
    waterNormals: normals,
    waterColor: 0x066c74,
    sunColor: 0xffffff,
    sunDirection: new THREE.Vector3(0, 1, 0),
    size: 2.5,
    // r187 default (20) is stormy at this scale; 1.6 looked like a frozen mirror.
    distortionScale: 6,
    reflections: false,
    skyColor: 0x5698a0,
    skyAt,
    fog: true,
    shadowLight: sun,
    shoreMap,
    shoreOrigin: new THREE.Vector2(SHORE_X0, SHORE_Z0),
    shoreSize: new THREE.Vector2((SHORE_COLS - 1) * SHORE_STEP, (SHORE_ROWS - 1) * SHORE_STEP),
  }
  const water = new WaterMesh(seaGeometry(), looks)
  water.position.y = WATER_LEVEL
  scene.add(water)

  const impact = createWaterImpact(SWELL_CELL, swellAmount)
  const patch = new WaterMesh(impact.geometry, { ...looks, patch: impact.nodes })
  patch.name = 'WaterImpact'
  // Its waves can stand in front of each other, which the flat sheet's can't.
  patch.material.depthWrite = true
  patch.renderOrder = -0.9
  patch.frustumCulled = false
  patch.position.y = -999
  scene.add(patch)
  const across = Math.sqrt(water.geometry.attributes.position.count)
  impact.connect({
    patch,
    level: WATER_LEVEL,
    sheet: {
      water,
      index: water.geometry.index,
      across,
      reach: SWELL_REACH,
      first: (x) => (across - 1) / 2 + Math.round(x / SWELL_CELL),
    },
  })
  globalThis.__water = water // TEMP-DEBUG

  return {
    // Where the truck splashed down (waterImpact.js).
    impact,
    setSun(direction, color) {
      water.sunDirection.value.copy(direction).normalize()
      water.sunColor.value.set(color)
      water.golden.value = 1 - THREE.MathUtils.smoothstep(water.sunDirection.value.y, 0.09, 0.42)
    },
    advance(dt) {
      water.advance(dt)
      swellTime = water.time.value
    },
    // seaMeters(x, z): meters out to sea from the islands, only trusted close to the beach.
    // Further out the distance is counted across the map, or stray teal turns up in the deep.
    addFarShores(seaMeters) {
      const size = FAR_TEXELS
      const cell = (FAR_HALF * 2) / size
      const at = (i) => ((i + 0.5) / size * 2 - 1) * FAR_HALF
      const dist = new Float32Array(size * size)
      for (let n = 0; n < dist.length; n++) {
        const meters = seaMeters(at(n % size), at(Math.floor(n / size)))
        dist[n] = meters < 10 ? Math.max(0, meters) : 1e6
      }
      // Out and back over the map, each texel taking the shortest way through a neighbor already done.
      const relax = (n, dir) => {
        const i = n % size
        const j = Math.floor(n / size)
        for (const [di, dj] of [[-1, 0], [-1, -1], [0, -1], [1, -1]]) {
          const x = i + di * dir
          const z = j + dj * dir
          if (x < 0 || z < 0 || x >= size || z >= size) continue
          dist[n] = Math.min(dist[n], dist[z * size + x] + cell * Math.hypot(di, dj))
        }
      }
      for (let n = 0; n < dist.length; n++) relax(n, 1)
      for (let n = dist.length - 1; n >= 0; n--) relax(n, -1)

      const data = farMap.image.data
      for (let n = 0; n < dist.length; n++) {
        const i = n % size
        const j = Math.floor(n / size)
        const rim = dist[n] + (seaNoise(at(i) / 60, at(j) / 60) - 0.5) * 30
        const inside = Math.min(1, Math.min(i, j, size - 1 - i, size - 1 - j) / 6)
        const seaward = (m) => Math.round((1 - (1 - Math.max(0, Math.min(1, m / SHORE_RANGE))) * inside) * 255)
        data[n * 4] = seaward(rim)
        data[n * 4 + 1] = seaward(dist[n])
      }
      farMap.needsUpdate = true
    },
    // The islands' turn about the map's middle, in radians.
    turnFarShores(angle) {
      water.farTurn.value.set(Math.cos(angle), Math.sin(angle))
    },
    // s: the tuner's look. Every one is a uniform, so the sliders cost nothing.
    setLook(s) {
      water.waterColor.value.set(s.waterColor)
      water.mintColor.value.set(s.waterShallow)
      water.lagoonColor.value.set(s.waterLagoon)
      water.reefColor.value.set(s.waterReef)
      water.deepColor.value.set(s.waterDeep)
      water.skyColor.value.set(s.waterReflection)
      water.deepMirror.value.set(s.waterDeepReflection)
      water.foamColor.value.set(s.waterFoam)
      water.shallowWidth.value = s.waterShallowWidth
      water.lagoonWidth.value = s.waterLagoonWidth
      water.deepStart.value = s.waterDeepStart
      water.deepFade.value = s.waterDeepFade
      water.reefAmount.value = s.waterReefAmount
      water.shallowCover.value = s.waterSandCover
      water.foamWidth.value = s.waterFoamWidth
      water.foamAmount.value = s.waterFoamAmount
      water.swellHeight.value = swellScale = s.waterWaveHeight
      water.swellContrast.value = s.waterWaveContrast
      water.glitter.value = s.waterGlitter
      water.horizonHaze.value = s.seaHorizonHaze
    },
  }
}

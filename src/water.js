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
import { WaterMesh, sceneDepth } from './WaterMesh.js'

// Flat sheet with drifting normal-map ripples, reflecting a sky color rather than the scene. It spans well past the ground
// grid so the basins at the map edge read as open water fading into the fog.
// Body is a saturated lagoon teal; the sky tint is the pale aqua you see looking across the surface.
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

function shoreFade(meters, start, span) {
  const t = Math.max(0, Math.min(1, (meters - start) / span))
  return 1 - t * t * (3 - 2 * t)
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
      shoreData[n] = Math.round(shoreFade(meters, 6, 64) * 255)
      shoreData[n + 1] = Math.round(shoreFade(meters, 3, 32) * 255)
      shoreData[n + 3] = 255
    }
  }
  const shoreMap = new THREE.DataTexture(shoreData, SHORE_COLS, SHORE_ROWS, THREE.RGBAFormat, THREE.UnsignedByteType)
  shoreMap.colorSpace = THREE.NoColorSpace
  shoreMap.flipY = false
  shoreMap.needsUpdate = true
  shoreMap.magFilter = THREE.LinearFilter
  shoreMap.minFilter = THREE.LinearFilter

  const water = new WaterMesh(new THREE.PlaneGeometry(2000, 2000), {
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
  })
  water.rotation.x = -Math.PI / 2
  water.position.y = WATER_LEVEL
  scene.add(water)
  globalThis.__water = water // TEMP-DEBUG

  return {
    setSun(direction, color) {
      water.sunDirection.value.copy(direction).normalize()
      water.sunColor.value.set(color)
      water.golden.value = 1 - THREE.MathUtils.smoothstep(water.sunDirection.value.y, 0.09, 0.42)
    },
    advance(dt) {
      water.advance(dt)
    },
    setColor(color) {
      water.waterColor.value.set(color)
    },
  }
}

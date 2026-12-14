import * as THREE from 'three/webgpu'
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
  viewportDepthTexture,
} from 'three/tsl'
import { WATER_LEVEL } from './track.js'
import { WaterMesh } from './WaterMesh.js'

// Flat sheet with drifting normal-map ripples, reflecting a sky color rather than the scene. It spans well past the ground
// grid so the basins at the map edge read as open water fading into the fog.
// Body is a saturated lagoon teal; the sky tint is the pale aqua you see looking across the surface.
const BED_SIZE = 8000
// Mean of the open-sea bed in heightFrom. The grid edge sits on this, give or take the slow swell.
const BED_Y = -7.5

// One quad, past the camera far plane from anywhere on the island. Drawn only in pixels the
// ground mesh left empty, so the shore and the canyon keep their own surface.
function createSeabed(scene) {
  const desert = new THREE.TextureLoader().load('/textures/ground/desert_color.jpg')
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
  const sceneZ = perspectiveDepthToViewZ(viewportDepthTexture(), cameraNear, cameraFar)
  material.maskNode = sceneZ.lessThan(cameraFar.negate().add(1))

  const bed = new THREE.Mesh(new THREE.PlaneGeometry(BED_SIZE, BED_SIZE), material)
  bed.name = 'Seabed'
  bed.rotation.x = -Math.PI / 2
  bed.position.y = BED_Y
  // After the island mesh, so the mask sees its depth. Before the water, so the water reads this floor.
  bed.renderOrder = 1
  scene.add(bed)
}

export function createWater(scene) {
  createSeabed(scene)

  const normals = new THREE.TextureLoader().load('/textures/water/waternormals.jpg')
  normals.wrapS = THREE.RepeatWrapping
  normals.wrapT = THREE.RepeatWrapping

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
    fog: true,
  })
  water.rotation.x = -Math.PI / 2
  water.position.y = WATER_LEVEL
  scene.add(water)
  globalThis.__water = water // TEMP-DEBUG

  return {
    setSun(direction, color) {
      water.sunDirection.value.copy(direction).normalize()
      water.sunColor.value.set(color)
    },
    setColor(color) {
      water.waterColor.value.set(color)
    },
  }
}

import * as THREE from 'three/webgpu'
import { WATER_LEVEL } from './track.js'
import { WaterMesh } from './WaterMesh.js'

// Flat sheet with drifting normal-map ripples, reflecting a sky color rather than the scene. It spans well past the ground
// grid so the basins at the map edge read as open water fading into the fog.
export function createWater(scene) {
  const normals = new THREE.TextureLoader().load('/textures/water/waternormals.jpg')
  normals.wrapS = THREE.RepeatWrapping
  normals.wrapT = THREE.RepeatWrapping

  const water = new WaterMesh(new THREE.PlaneGeometry(2000, 2000), {
    waterNormals: normals,
    waterColor: 0x0c3a4a,
    sunColor: 0xffffff,
    sunDirection: new THREE.Vector3(0, 1, 0),
    size: 2.5,
    // r187 default (20) is stormy at this scale; 1.6 looked like a frozen mirror.
    distortionScale: 6,
    reflections: false,
    skyColor: 0x5d7a88,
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
  }
}

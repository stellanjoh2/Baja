import * as THREE from 'three/webgpu'
import { loadTexture } from './loaders.js'

// ambientCG Concrete047A (CC0) at 512 px: the mission church's slab, and tinted on the villas' walls.
// Meters per repeat.
const REPEAT = 5
// The texture's average color, linear. Dividing by it lets a wall keep the color it is painted.
const MEAN = [0.2858, 0.246, 0.1767]

let textures = null

function load(kind) {
  const map = loadTexture(`/textures/mission/concrete_${kind}.ktx2`)
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.anisotropy = 8
  return map
}

// Bare concrete, or painted: `paint` is the color the wall has on average.
export function concreteMaterial(name, { paint, roughness = 0.92 } = {}) {
  if (!textures) {
    textures = { map: load('color'), normalMap: load('normal') }
    textures.map.colorSpace = THREE.SRGBColorSpace
  }
  const mat = new THREE.MeshStandardMaterial({ ...textures, roughness, metalness: 0 })
  mat.name = name
  if (paint !== undefined) {
    const { r, g, b } = new THREE.Color(paint)
    mat.color.setRGB(r / MEAN[0], g / MEAN[1], b / MEAN[2])
  }
  return mat
}

// Lays the texture in metres from the axes, so it runs on from box to box. x, y, z is where the
// geometry will stand.
export function concreteUV(geometry, x = 0, y = 0, z = 0) {
  const { position, normal, uv } = geometry.attributes
  for (let i = 0; i < position.count; i++) {
    const side = Math.abs(normal.getX(i)) > 0.5
    const level = Math.abs(normal.getY(i)) > 0.5
    const across = side ? position.getZ(i) + z : position.getX(i) + x
    uv.setXY(i, across / REPEAT, (level ? -position.getZ(i) - z : position.getY(i) + y) / REPEAT)
  }
  return geometry
}

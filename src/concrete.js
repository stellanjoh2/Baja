import * as THREE from 'three/webgpu'
import { materialColor, mix, vec3 } from 'three/tsl'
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

// How much of the concrete stain shows on painted walls. 1 is the raw texture.
const WALL_STAIN = 0.5

// Bare concrete, or painted: `paint` is the color the wall has on average.
export function concreteMaterial(name, { paint, roughness = 0.92 } = {}) {
  if (!textures) {
    textures = { map: load('color'), normalMap: load('normal') }
    textures.map.colorSpace = THREE.SRGBColorSpace
  }
  if (paint === undefined) {
    const mat = new THREE.MeshStandardMaterial({ ...textures, roughness, metalness: 0 })
    mat.name = name
    return mat
  }
  const mat = new THREE.MeshStandardNodeMaterial({ ...textures, roughness, metalness: 0 })
  mat.name = name
  const { r, g, b } = new THREE.Color(paint)
  mat.color.setRGB(r / MEAN[0], g / MEAN[1], b / MEAN[2])
  // Mix toward the flat paint so the dirt sits at WALL_STAIN. The average stays the paint.
  mat.colorNode = mix(vec3(r, g, b), materialColor.rgb, WALL_STAIN)
  return mat
}

// The same painted concrete for walls of many colors: each wall's paint is its vertex color, so walls
// of every color share one material and merge into one draw. paint × mix(1, texture / MEAN, stain)
// is the painted mix above, term for term. Every geometry that wears it needs paintVertices().
const shared = new Map()

export function concretePaintMaterial(name, roughness = 0.92) {
  const key = `${name}:${roughness}`
  if (!shared.has(key)) {
    if (!textures) {
      textures = { map: load('color'), normalMap: load('normal') }
      textures.map.colorSpace = THREE.SRGBColorSpace
    }
    const mat = new THREE.MeshStandardNodeMaterial({ ...textures, roughness, metalness: 0, vertexColors: true })
    mat.name = name
    mat.color.setRGB(1 / MEAN[0], 1 / MEAN[1], 1 / MEAN[2])
    mat.colorNode = mix(vec3(1), materialColor.rgb, WALL_STAIN)
    shared.set(key, mat)
  }
  return shared.get(key)
}

export function paintVertices(geometry, paint) {
  const { r, g, b } = new THREE.Color(paint)
  const count = geometry.attributes.position.count
  const color = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) color.set([r, g, b], i * 3)
  geometry.setAttribute('color', new THREE.BufferAttribute(color, 3))
  return geometry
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

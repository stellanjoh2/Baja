// Loading and unpacking the ground textures.
import * as THREE from 'three/webgpu'
import { dot, float, max, sqrt, vec3 } from 'three/tsl'
import { loadTexture } from '../loaders.js'

const groundTexCache = new Map()
export function loadGroundTexture(file, srgb) {
  const key = `${file}:${srgb ? 1 : 0}`
  let tex = groundTexCache.get(key)
  if (tex) return tex
  tex = loadTexture(`/textures/ground/${file}.ktx2`)
  tex.wrapS = THREE.RepeatWrapping
  tex.wrapT = THREE.RepeatWrapping
  tex.anisotropy = 8
  tex.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace
  groundTexCache.set(key, tex)
  return tex
}

// Packed <name>_nr.jpg stores normal X/Y in R/G and roughness in B.
export function decodePackedNormal(nr) {
  const nxy = nr.rg.mul(2).sub(1)
  const nz = sqrt(max(float(1).sub(dot(nxy, nxy)), 0))
  return vec3(nxy, nz).mul(0.5).add(0.5)
}

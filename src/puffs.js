// Dust puff shapes, baked once into a small texture instead of worked out per pixel.
import * as THREE from 'three/webgpu'
import { ImprovedNoise } from 'three/addons/math/ImprovedNoise.js'

const ACROSS = 4 // shapes per side of the texture
const TILE = 128
// Distances are shares of the puff's size. The soft edge used to run out to 0.5, but past REACH it was
// under 3% opaque: nothing to see, and half of the pixels drawn. The profile now ends at zero there.
const FADE_FROM = 0.1
const FADE_TO = 0.5
const REACH = 0.4
const SIDES = 8
const SPAN = 0.88 // width of one tile; a little wider than the octagon, so neighbours never show
const PEAK = 1.1 // the densest lump, stored as full white

export const PUFF_SHAPES = ACROSS * ACROSS
export const PUFF_ACROSS = ACROSS
export const PUFF_SPAN = SPAN

function softness(d) {
  const t = Math.max(0, Math.min(1, (d - FADE_FROM) / (FADE_TO - FADE_FROM)))
  const radial = 1 - t * t * (3 - 2 * t)
  return radial * radial
}

// Average opacity of a round profile over the puff.
function coverage(profile) {
  let sum = 0
  for (let d = 0.0005; d < FADE_TO; d += 0.001) sum += profile(d) * d
  return sum
}

const rim = softness(REACH)
const trimmed = (d) => Math.max(0, (softness(d) - rim) / (1 - rim))
// Multiply the sampled texture by this. The second part gives back the dust the trimmed edge held.
export const PUFF_GAIN = PEAK * (coverage(softness) / coverage(trimmed))

// Octagon around the visible disc: a square would spend a fifth of its pixels on empty corners.
export function puffGeometry() {
  const r = REACH / Math.cos(Math.PI / SIDES)
  const points = []
  const index = []
  for (let i = 0; i < SIDES; i++) {
    const a = (i / SIDES) * Math.PI * 2
    points.push(Math.cos(a) * r, Math.sin(a) * r, 0)
    if (i > 1) index.push(0, i - 1, i)
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(points, 3))
  geometry.setIndex(index)
  return geometry
}

export function puffTexture() {
  const noise = new ImprovedNoise()
  const size = TILE * ACROSS
  const data = new Uint8Array(size * size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const px = (((x % TILE) + 0.5) / TILE - 0.5) * SPAN
      const py = (((y % TILE) + 0.5) / TILE - 0.5) * SPAN
      const body = trimmed(Math.hypot(px, py))
      if (body === 0) continue
      const shape = Math.floor(y / TILE) * ACROSS + Math.floor(x / TILE)
      // Offset past zero: the noise repeats itself mirrored around its origin.
      const lumps = noise.noise(px * 4.5 + 20, py * 4.5 + 20, shape * 2.31 + 0.5) * 0.5 + 0.5
      data[y * size + x] = Math.round((body * (0.45 + 0.65 * lumps) * 255) / PEAK)
    }
  }
  const map = new THREE.DataTexture(data, size, size, THREE.RedFormat)
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.needsUpdate = true
  return map
}

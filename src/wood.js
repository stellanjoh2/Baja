import * as THREE from 'three/webgpu'
import { dot, materialColor, max, mix, uniform, vec3, vec4 } from 'three/tsl'
import { loadTexture } from './loaders.js'

// The game's one wood: ambientCG Wood019 (CC0), prepared by scripts/wood_texture.py. Docks, fences,
// power poles, the beach club, loungers and garage doors all wear it, so tune its look here.
// The kits' own baked wood textures are ignored.
const URL = '/textures/wood_color.ktx2'
// Meters per texture repeat, along the grain and across it.
const ALONG = 2
const ACROSS = 1.3
// The texture's average, for wood too far away to need the grain.
export const WOOD_FLAT = 0xa1724a
const KIT_WOODS = new Set(['DockWood', 'DockPostWood', 'FenceWood', 'FencePostWood', 'PoleWood', 'BarWood', 'ChairAWood', 'ChairBWood'])

// Dev-menu brightness and saturation, shared by every variant.
const GAIN = uniform(1)
const SATURATION = uniform(1)

export function setWoodLook(brightness, saturation) {
  GAIN.value = brightness
  SATURATION.value = saturation
}

let map = null
const materials = new Map()

// Matte. Parts are shaded by their vertex color, so every geometry needs one: grainUV() adds it.
// Ask for a `variant` before changing anything on the material, or the change reaches all wood.
export function woodMaterial(variant = '') {
  if (!materials.has(variant)) {
    if (!map) {
      map = loadTexture(URL)
      map.colorSpace = THREE.SRGBColorSpace
      map.wrapS = map.wrapT = THREE.RepeatWrapping
      map.anisotropy = 8
    }
    const mat = new THREE.MeshStandardNodeMaterial({ map, roughness: 1, metalness: 0, vertexColors: true, side: THREE.DoubleSide })
    mat.name = `Wood${variant}`
    const luma = dot(materialColor.rgb, vec3(0.2126, 0.7152, 0.0722))
    mat.colorNode = vec4(max(mix(vec3(luma), materialColor.rgb, SATURATION), 0).mul(GAIN), materialColor.a)
    // Cast from the far side only: double-sided boards shadow themselves in fine lines.
    mat.shadowSide = THREE.BackSide
    materials.set(variant, mat)
  }
  return materials.get(variant)
}

function addShade(geometry) {
  if (geometry.getAttribute('color')) return
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geometry.getAttribute('position').count * 3).fill(1), 3))
}

function hash(n) {
  const s = Math.sin(n * 12.9898) * 43758.5453
  return s - Math.floor(s)
}

// Lays the grain on flat-sided timber at real size: along each board's longest edge, with every
// board cut from its own part of the texture. `scale` is how much larger the geometry is drawn.
export function grainUV(geometry, scale = 1) {
  const pos = geometry.getAttribute('position')
  const nor = geometry.getAttribute('normal')
  const index = geometry.index?.array ?? Array.from({ length: pos.count }, (_, i) => i)
  const at = Array.from({ length: pos.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i))
  const normals = at.map((_, i) => new THREE.Vector3().fromBufferAttribute(nor, i))

  // Corners that meet belong to the same board.
  const ids = new Map()
  const weld = at.map((p) => {
    const key = `${Math.round(p.x * 1e4)},${Math.round(p.y * 1e4)},${Math.round(p.z * 1e4)}`
    if (!ids.has(key)) ids.set(key, ids.size)
    return ids.get(key)
  })
  const parent = [...ids.values()]
  const find = (i) => {
    while (parent[i] !== i) i = parent[i] = parent[parent[i]]
    return i
  }
  const edges = new Map()
  for (let t = 0; t < index.length; t += 3) {
    for (let k = 0; k < 3; k++) {
      const a = index[t + k]
      const b = index[t + ((k + 1) % 3)]
      parent[find(weld[a])] = find(weld[b])
      const key = weld[a] < weld[b] ? `${weld[a]}_${weld[b]}` : `${weld[b]}_${weld[a]}`
      const edge = edges.get(key)
      if (!edge) edges.set(key, { a, b, inside: false })
      // Both sides face the same way: the diagonal of a flat face, not an edge of the board.
      else if (normals[edge.a].dot(normals[a]) > 0.999) edge.inside = true
    }
  }
  const boards = new Map()
  for (const { a, b, inside } of edges.values()) {
    if (inside) continue
    const root = find(weld[a])
    const length = at[a].distanceTo(at[b])
    const best = boards.get(root)
    if (!best || length > best.length) boards.set(root, { length, axis: at[b].clone().sub(at[a]).normalize(), n: best?.n ?? boards.size })
  }

  const uv = new Float32Array(pos.count * 2)
  const along = new THREE.Vector3()
  const across = new THREE.Vector3()
  for (let i = 0; i < pos.count; i++) {
    const board = boards.get(find(weld[i]))
    if (!board) continue
    along.copy(board.axis)
    if (Math.abs(normals[i].dot(along)) > 0.8) {
      // A sawn end: any two directions on the face will do.
      along.set(0, 1, 0)
      if (Math.abs(normals[i].y) > 0.8) along.set(1, 0, 0)
    }
    across.crossVectors(normals[i], along).normalize()
    uv[i * 2] = (at[i].dot(along) * scale) / ALONG + hash(board.n + 1)
    uv[i * 2 + 1] = (at[i].dot(across) * scale) / ACROSS + hash(board.n + 101)
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  addShade(geometry)
  return geometry
}

// The same for a round post standing along Y. Returns a new geometry: the seam needs its own corners.
export function roundGrainUV(source, scale = 1) {
  const geometry = source.index ? source.toNonIndexed() : source
  const pos = geometry.getAttribute('position')
  const nor = geometry.getAttribute('normal')
  geometry.computeBoundingBox()
  const { min, max } = geometry.boundingBox
  // Whole repeats around the post, so the grain closes.
  const turns = Math.max(1, Math.round((Math.PI * (max.x - min.x) * scale) / ACROSS))
  const uv = new Float32Array(pos.count * 2)
  for (let t = 0; t < pos.count; t += 3) {
    let first = null
    for (let i = t; i < t + 3; i++) {
      const x = pos.getX(i)
      const z = pos.getZ(i)
      if (Math.abs(nor.getY(i)) > 0.8) {
        uv[i * 2] = (x * scale) / ALONG
        uv[i * 2 + 1] = (z * scale) / ACROSS
        continue
      }
      let turn = Math.atan2(z, x) / (Math.PI * 2)
      first ??= turn
      turn -= Math.round(turn - first)
      uv[i * 2] = (pos.getY(i) * scale) / ALONG
      uv[i * 2 + 1] = turn * turns
    }
  }
  geometry.setAttribute('uv', new THREE.BufferAttribute(uv, 2))
  addShade(geometry)
  return geometry
}

// Puts the wood on a loaded kit in place of its own. Parts named in `round` are turned posts, and
// `mapped` keeps UVs that were already laid out for this texture.
export function dressWood(root, { scale = 1, round = [], mapped = false, variant = '' } = {}) {
  root.traverse((o) => {
    if (!o.isMesh || !KIT_WOODS.has(o.material.name)) return
    o.material = woodMaterial(variant)
    if (mapped) return
    const isRound = round.some((name) => o.name === name || o.parent?.name === name)
    if (isRound) o.geometry = roundGrainUV(o.geometry, scale)
    else grainUV(o.geometry, scale)
  })
}

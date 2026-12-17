import * as THREE from 'three/webgpu'
import { WATER_LEVEL, beachWeight, groundTint, terrainMaterial } from './track.js'

// Arid ranges on the seaward side of the bay, behind the yacht (northeast), and a copy of the
// long range across the south strait. The west horizon stays open water.
// Visual only: the ground grid stops at the beach, and these meshes never reach it.

function smoothstep(t) {
  t = Math.max(0, Math.min(1, t))
  return t * t * (3 - 2 * t)
}

function hash(i, j) {
  const n = Math.sin(i * 127.1 + j * 311.7) * 43758.5453
  return n - Math.floor(n)
}

function gauss(x, z, cx, cz, amp, rx, rz) {
  const dx = (x - cx) / rx
  const dz = (z - cz) / rz
  return amp * Math.exp(-0.5 * (dx * dx + dz * dz))
}

// Ellipse with a wrinkled rim. south/north are the radii toward our bay and away from it.
function coast(x, z, rx, south, north) {
  const ang = Math.atan2(z, x) || 0
  const wobble = 1 + 0.07 * Math.sin(ang * 2 + 0.5) + 0.045 * Math.cos(ang * 4.2 - 0.8)
  const rz = (z < 0 ? south : north) * Math.max(0.82, wobble)
  const n = Math.hypot(x / (rx * Math.max(0.78, wobble)), z / rz)
  return smoothstep((1 - n) / 0.16)
}

// Local +Z points away from the bay. Separate summits along the near face, with
// low saddles between them, so the haze reads as a ridge and not one mound.
// The land keeps running north and disappears into the fog.
function rangeHeight(x, z) {
  const m = coast(x, z, 440, 118, 250)
  if (m <= 0) return -8
  let y = 3 * m
  y += gauss(x, z, -160, 30, 22, 150, 80)
  y += gauss(x, z, 180, 40, 18, 170, 90)
  y += gauss(x, z, -250, -16, 58, 40, 26)
  y += gauss(x, z, -70, -4, 96, 34, 24)
  y += gauss(x, z, 90, -18, 44, 32, 22)
  y += gauss(x, z, 230, -8, 88, 38, 26)
  y += gauss(x, z, 360, 4, 50, 30, 20)
  return y * m - 1.8
}

function bayHeight(x, z) {
  // North is seaward. A short radius sliced the hill into a one-cell wall.
  const m = coast(x, z, 96, 52, 72)
  if (m <= 0) return -8
  const y = 2 + gauss(x, z, -30, 2, 32, 26, 18) + gauss(x, z, 26, -6, 24, 22, 16)
  return y * m - 1.3
}

function eastHeight(x, z) {
  // North is seaward. A short radius sliced the hill into a one-cell wall.
  const m = coast(x, z, 52, 36, 64)
  if (m <= 0) return -8
  const y = 2 + gauss(x, z, -6, 2, 22, 20, 14) + gauss(x, z, 14, -4, 12, 14, 10)
  return y * m - 1.2
}

// Meters to the waterline, same chamfer the island uses so a steep bank only
// sands a strip and a low apron stays sand well inland.
function shoreField(height, step, reach) {
  const i0 = Math.ceil(-reach / step) - 2
  const i1 = Math.floor(reach / step) + 2
  const n = i1 - i0 + 1
  const dist = new Float32Array(n * n)
  dist.fill(1e6)
  const at = (i, j) => {
    const ii = i - i0
    const jj = j - i0
    if (ii < 0 || jj < 0 || ii >= n || jj >= n) return 1e6
    return dist[jj * n + ii]
  }
  const set = (i, j, v) => {
    dist[(j - i0) * n + (i - i0)] = v
  }
  for (let j = i0; j <= i1; j++) {
    for (let i = i0; i <= i1; i++) {
      if (height(i * step, j * step) < 0.2) set(i, j, 0)
    }
  }
  const diag = Math.SQRT2
  for (let j = i0; j <= i1; j++) {
    for (let i = i0; i <= i1; i++) {
      let d = at(i, j)
      d = Math.min(d, at(i - 1, j) + 1, at(i, j - 1) + 1, at(i - 1, j - 1) + diag, at(i + 1, j - 1) + diag)
      set(i, j, d)
    }
  }
  for (let j = i1; j >= i0; j--) {
    for (let i = i1; i >= i0; i--) {
      let d = at(i, j)
      d = Math.min(d, at(i + 1, j) + 1, at(i, j + 1) + 1, at(i + 1, j + 1) + diag, at(i - 1, j + 1) + diag)
      set(i, j, d)
    }
  }
  return { dist, i0, n, step }
}

function sampleShore(field, lx, lz) {
  const { dist, i0, n, step } = field
  const u = lx / step - i0
  const v = lz / step - i0
  if (u < 0 || v < 0 || u > n - 1 || v > n - 1) return 0
  const i = Math.min(Math.floor(u), n - 2)
  const j = Math.min(Math.floor(v), n - 2)
  const tx = u - i
  const ty = v - j
  const at = (ii, jj) => dist[jj * n + ii]
  const cell =
    at(i, j) * (1 - tx) * (1 - ty) +
    at(i + 1, j) * tx * (1 - ty) +
    at(i, j + 1) * (1 - tx) * ty +
    at(i + 1, j + 1) * tx * ty
  return cell * step
}

// Coarse heightfield with shared vertices so the normals blend across faces.
// Painted with the island ground material: desert rock inland, beach sand at the water.
function buildIsland(name, height, cx, cz, yaw, step, reach) {
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
  const shore = shoreField(height, step, reach)
  const i0 = Math.ceil(-reach / step)
  const i1 = Math.floor(reach / step)
  const samples = new Map()
  const sample = (i, j) => {
    const key = i + j * 8192
    let v = samples.get(key)
    if (v) return v
    const lx = i * step + (hash(i, j) - 0.5) * step * 0.32
    const lz = j * step + (hash(j, i + 3) - 0.5) * step * 0.32
    v = { lx, lz, h: height(lx, lz), index: -1 }
    samples.set(key, v)
    return v
  }

  const positions = []
  const indices = []
  const add = (v) => {
    if (v.index < 0) {
      v.index = positions.length / 3
      positions.push(cx + v.lx * cos - v.lz * sin, WATER_LEVEL + v.h, cz + v.lx * sin + v.lz * cos)
    }
    indices.push(v.index)
  }
  for (let j = i0; j < i1; j++) {
    for (let i = i0; i < i1; i++) {
      const a = sample(i, j)
      const b = sample(i, j + 1)
      const c = sample(i + 1, j)
      const d = sample(i + 1, j + 1)
      if (a.h < -2.6 && b.h < -2.6 && c.h < -2.6 && d.h < -2.6) continue
      add(a)
      add(b)
      add(c)
      add(b)
      add(d)
      add(c)
    }
  }

  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  geometry.computeVertexNormals()

  const pos = geometry.attributes.position
  const count = pos.count
  const colors = new Float32Array(count * 3)
  const layers = new Float32Array(count * 4)
  const uvs = new Float32Array(count * 2)
  const road = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    const x = pos.getX(i)
    const y = pos.getY(i)
    const z = pos.getZ(i)
    const dx = x - cx
    const dz = z - cz
    const lx = dx * cos + dz * sin
    const lz = -dx * sin + dz * cos
    const beach = beachWeight(sampleShore(shore, lx, lz), y - WATER_LEVEL, x, z)
    layers[i * 4] = 1 - beach
    layers[i * 4 + 2] = beach
    const tint = groundTint(x, z, y)
    colors[i * 3] = tint[0]
    colors[i * 3 + 1] = tint[1]
    colors[i * 3 + 2] = tint[2]
    uvs[i * 2] = x
    uvs[i * 2 + 1] = z
    // Off the track: the ground shader's pave distance stays outside the asphalt.
    road[i * 4 + 2] = -80
    road[i * 4 + 3] = -80
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.setAttribute('layers', new THREE.BufferAttribute(layers, 4))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geometry.setAttribute('road', new THREE.BufferAttribute(road, 4))
  // No driven line off the track.
  geometry.setAttribute('wear', new THREE.BufferAttribute(new Float32Array(count), 1))
  geometry.computeTangents()

  const mesh = new THREE.Mesh(geometry, terrainMaterial())
  mesh.name = name
  mesh.userData.placeable = true
  mesh.userData.placeAnchor = { x: cx, y: 0, z: cz, yaw }
  mesh.castShadow = false
  mesh.receiveShadow = false
  return mesh
}

export function createVistas(scene) {
  const root = new THREE.Group()
  root.name = 'Vistas'
  // Pivot is the map center (ground runs -260..260 by -200..200). Yaw walks the ranges around the island.
  // Long sierra across the north of the bay, behind the yacht.
  root.add(buildIsland('VistaRange', rangeHeight, 160, 530, 0.1, 32, 580))
  // The same sierra turned half around across the south strait, so that horizon has land too.
  // The half turn also mirrors it east-west, so the summits don't line up with the north copy.
  root.add(buildIsland('VistaRangeSouth', rangeHeight, -120, -540, Math.PI - 0.18, 32, 580))
  // Two-lobed headland just behind the yacht, with a channel before the range.
  root.add(buildIsland('VistaBay', bayHeight, 168, 286, 0.4, 16, 120))
  // Low islet east of the yacht, still on the land side of the bay.
  root.add(buildIsland('VistaEast', eastHeight, 390, 248, -0.25, 14, 80))
  scene.add(root)
  return root
}

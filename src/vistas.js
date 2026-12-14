import * as THREE from 'three/webgpu'
import { WATER_LEVEL } from './track.js'

// Arid ranges on the seaward side of the bay, behind the yacht (northeast).
// The south and west horizons stay empty so that side of the island reads as open water.
// Visual only: the ground grid stops at the beach, and these meshes never reach it.

const SAND = new THREE.Color('#cbb89a')
const OCHRE = new THREE.Color('#a86b42')
const RUST = new THREE.Color('#7d4632')
const RIDGE = new THREE.Color('#5c342c')
const ROCK = new THREE.Color('#4a3c34')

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

function shade(y, ny, salt, out) {
  const slope = 1 - THREE.MathUtils.clamp(ny, 0, 1)
  if (y < 0.4) out.copy(SAND)
  else if (y < 6) out.copy(SAND).lerp(OCHRE, (y - 0.4) / 5.6)
  else if (y < 22) out.copy(OCHRE).lerp(RUST, (y - 6) / 16)
  else out.copy(RUST).lerp(RIDGE, THREE.MathUtils.clamp((y - 22) / 50, 0, 1))
  if (slope > 0.35) out.lerp(ROCK, THREE.MathUtils.clamp((slope - 0.35) / 0.45, 0, 1))
  out.multiplyScalar(0.9 + salt * 0.18)
}

// Coarse heightfield with shared vertices so the normals blend across faces.
// The skirt stays under the water and picks up the same foam as the main beach.
function buildIsland(name, height, cx, cz, yaw, step, reach) {
  const cos = Math.cos(yaw)
  const sin = Math.sin(yaw)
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
  const norm = geometry.attributes.normal
  const colors = new Float32Array(pos.count * 3)
  const color = new THREE.Color()
  for (let i = 0; i < pos.count; i++) {
    shade(pos.getY(i) - WATER_LEVEL, norm.getY(i), hash(Math.round(pos.getX(i)), Math.round(pos.getZ(i))), color)
    color.toArray(colors, i * 3)
  }
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))

  const mesh = new THREE.Mesh(geometry, vistaMaterial())
  mesh.name = name
  mesh.userData.placeable = true
  mesh.userData.placeAnchor = { x: cx, y: 0, z: cz, yaw }
  mesh.castShadow = false
  mesh.receiveShadow = false
  return mesh
}

let material = null
function vistaMaterial() {
  if (material) return material
  material = new THREE.MeshStandardMaterial({
    vertexColors: true,
    roughness: 1,
    metalness: 0,
  })
  return material
}

export function createVistas(scene) {
  const root = new THREE.Group()
  root.name = 'Vistas'
  // Pivot is the map center (ground runs -260..260 by -200..200). Yaw walks the ranges around the island.
  // Long sierra across the north of the bay, behind the yacht.
  root.add(buildIsland('VistaRange', rangeHeight, 160, 530, 0.1, 22, 580))
  // Two-lobed headland just behind the yacht, with a channel before the range.
  root.add(buildIsland('VistaBay', bayHeight, 168, 286, 0.4, 11, 120))
  // Low islet east of the yacht, still on the land side of the bay.
  root.add(buildIsland('VistaEast', eastHeight, 390, 248, -0.25, 10, 80))
  scene.add(root)
  return root
}

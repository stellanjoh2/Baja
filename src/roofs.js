import * as THREE from 'three/webgpu'
import { clamp, dot, float, floor, fract, fwidth, materialColor, max, mix, sin, smoothstep, uv, vec2, vec3, vec4 } from 'three/tsl'
import { loadTexture } from './loaders.js'

// Clay tile roofs: ambientCG RoofingTiles014A (CC0), prepared by scripts/roof_texture.py.
//
// roof() covers one rectangle of wall. Each side is one of:
//   'eave'   the roof slopes down to it and hangs over the wall
//   'gable'  an upright end, with the wall carried up into the triangle
//   'wall'   the roof runs into something taller and stops there
// Four eaves make a hip roof, two eaves and two gables a saddle, one eave a lean-to. Roofs have no
// valleys of their own: let two of them cut through each other and the valley is where they meet.
//
// The slopes are flat, with the tiles in the texture and the normal map. Only the last half metre over
// an eave has real barrels, where they break the outline, and they run out into the flat.
// Every roof in a prop merges to one draw.

// Meters per texture repeat. The texture shows 2.9 m of roof; larger tiles read better at speed.
const REPEAT = 4.75
const COLUMNS = 19
const ROWS = 11
// Where a row of tiles ends in the texture. Every eave starts on one.
const ROW_V = 0.0576
const BARREL = REPEAT / COLUMNS
const BARREL_H = 0.075
// Across one barrel: position, height, how far into the shade of its neighbour.
const PROFILE = [[0, 0], [0.28, 0.95], [0.72, 0.95]]
// How far up the slope the barrels go, and the height of the flat part they end in.
const EAVE = 0.5
const FLAT_H = BARREL_H * 0.6

const PITCH = 0.4
const OVERHANG = 0.65
const RAKE = 0.35
const SLAB = 0.1
// Tiles reach this far past the boards, over the gutter.
const DRIP = 0.08
const RAFTER_STEP = 0.85

const CAP_LENGTH = 0.7
const CAP_R = 0.19
const CAP_ARCH = [-1.5, -0.5, 0.5, 1.5]

const UP = new THREE.Vector3(0, 1, 0)
const SIDES = {
  n: new THREE.Vector3(0, 0, -1),
  s: new THREE.Vector3(0, 0, 1),
  e: new THREE.Vector3(1, 0, 0),
  w: new THREE.Vector3(-1, 0, 0),
}
const OPPOSITE = { n: 's', s: 'n', e: 'w', w: 'e' }
// The neighbours at the start and the end of a side, walking along UP x outward.
const START = { n: 'e', s: 'w', e: 's', w: 'n' }
const END = { n: 'w', s: 'e', e: 'n', w: 's' }

let material = null

// One material for every tiled roof. The vertex color carries the roof's tint and the shade under the tiles.
export function tileMaterial() {
  if (material) return material
  const load = (name) => {
    const map = loadTexture(`/textures/roof/${name}.ktx2`)
    map.wrapS = map.wrapT = THREE.RepeatWrapping
    map.anisotropy = 8
    return map
  }
  const map = load('tiles_color')
  map.colorSpace = THREE.SRGBColorSpace
  material = new THREE.MeshStandardNodeMaterial({ map, normalMap: load('tiles_normal'), roughness: 0.9, metalness: 0, vertexColors: true })
  material.name = 'RoofTiles'
  // Every tile was fired a little differently, and it hides the texture's repeat. Fades out before
  // the tiles get smaller than a pixel.
  const at = uv().sub(vec2(0, ROW_V)).mul(vec2(COLUMNS, ROWS))
  const cell = floor(at)
  const roll = fract(sin(dot(cell, vec2(12.9898, 78.233))).mul(43758.5453))
  const roll2 = fract(roll.mul(91.17))
  const size = fwidth(at)
  const near = float(1).sub(smoothstep(0.35, 1, max(size.x, size.y)))
  const burnt = smoothstep(0.72, 1, roll).mul(0.62)
  const pale = smoothstep(0.7, 1, roll2).mul(0.6)
  const tile = mix(mix(vec3(1.04), vec3(0.62, 0.6, 0.66), burnt), vec3(1.2, 1.4, 1.5), pale)
  material.colorNode = vec4(materialColor.rgb.mul(mix(vec3(1.03), tile, clamp(near, 0, 1))), 1)
  return material
}

function hash(n) {
  const s = Math.sin(n * 12.9898) * 43758.5453
  return s - Math.floor(s)
}

// Tile triangles with a tint, as one growing mesh.
function sheet(tint) {
  const position = []
  const normal = []
  const uvs = []
  const color = []
  const index = []
  return {
    point(p, n, u, v, shade = 1) {
      position.push(p.x, p.y, p.z)
      normal.push(n.x, n.y, n.z)
      uvs.push(u, v)
      color.push(tint.r * shade, tint.g * shade, tint.b * shade)
      return position.length / 3 - 1
    },
    quad(a, b, c, d) {
      index.push(a, b, c, a, c, d)
    },
    tri(a, b, c) {
      index.push(a, b, c)
    },
    geometry() {
      const g = new THREE.BufferGeometry()
      g.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
      g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
      g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
      g.setAttribute('color', new THREE.Float32BufferAttribute(color, 3))
      g.setIndex(index)
      return g
    },
  }
}

// One slope. u runs along the eave from its middle, `reach(u)` is how far in from the eave the slope goes.
function addSlope(out, { eave, along, outward, length, reach, breaks, pitch, seed }) {
  const run = Math.hypot(1, pitch)
  const normal = UP.clone().addScaledVector(outward, pitch).normalize()
  const half = length / 2
  const stops = [...breaks, -half, half]
  for (let k = Math.floor(-half / BARREL); k * BARREL < half; k++) for (const [t] of PROFILE) stops.push((k + t) * BARREL)
  const us = stops.filter((u) => u >= -half && u <= half).sort((a, b) => a - b).filter((u, i, list) => !i || u - list[i - 1] > 0.004)
  const lift = (u) => {
    const t = u / BARREL - Math.floor(u / BARREL)
    const i = PROFILE.findLastIndex(([at]) => at <= t)
    const [t0, h0] = PROFILE[i]
    const [t1, h1] = PROFILE[i + 1] ?? [1, 0]
    return (h0 + ((h1 - h0) * (t - t0)) / (t1 - t0)) * BARREL_H
  }
  // Whole tiles, so each slope shows another part of the texture.
  const du = Math.floor(hash(seed) * 97)
  const dv = Math.floor(hash(seed + 50) * 89)
  const p = new THREE.Vector3()
  const at = (u, d, h) => p.copy(eave).addScaledVector(along, u).addScaledVector(outward, -d).addScaledVector(UP, d * pitch).addScaledVector(normal, h)
  const texU = (u) => u / REPEAT + du / COLUMNS
  const texV = (d) => ROW_V + (d * run) / REPEAT + dv / ROWS
  let last = null
  for (const u of us) {
    const h = lift(u)
    const d = Math.min(EAVE, Math.max(0, reach(u)))
    const s = texU(u)
    const mid = texV(0.2)
    const row = [
      out.point(at(u, 0, h), normal, s, texV(0)),
      out.point(at(u, d, FLAT_H), normal, s, texV(d)),
      // The cut end of the tiles, going dark toward the gutter.
      out.point(at(u, 0, h), outward, s, mid),
      out.point(at(u, 0.02, -0.05), outward, s, mid - 0.02, 0.15),
    ]
    if (last) {
      out.quad(last[0], row[0], row[1], last[1])
      out.quad(last[3], row[3], row[2], last[2])
    }
    last = row
  }
  // The flat rest, tucked a little under the barrels so no gap shows along the seam.
  const bends = [...breaks, -half, half, -half + EAVE, half - EAVE].filter((u) => u >= -half && u <= half && reach(u) >= EAVE - 1e-6)
  last = null
  for (const u of [...new Set(bends)].sort((a, b) => a - b)) {
    const d = reach(u)
    const row = [EAVE - 0.03, d].map((far) => out.point(at(u, far, FLAT_H - (far < EAVE ? 0.004 : 0)), normal, texU(u), texV(far)))
    if (last) out.quad(last[0], row[0], row[1], last[1])
    last = row
  }
}

// Half-round tiles laid over a hip, a ridge or a gable edge, each lapping the one below it.
function addCaps(out, from, to, seed, radius = CAP_R) {
  const t = to.clone().sub(from)
  const length = t.length()
  if (length < 0.2) return
  t.divideScalar(length)
  const side = t.clone().cross(UP).normalize()
  const n = side.clone().cross(t)
  const count = Math.max(1, Math.round(length / CAP_LENGTH))
  const p = new THREE.Vector3()
  const nor = new THREE.Vector3()
  for (let i = 0; i < count; i++) {
    const col = Math.floor(hash(seed + i * 1.7) * 900)
    const row = Math.floor(hash(seed + i * 2.3 + 9) * 900)
    const ring = (along, r, v, flat) => CAP_ARCH.map((angle, k) => {
      nor.copy(side).multiplyScalar(Math.sin(angle)).addScaledVector(n, Math.cos(angle))
      p.copy(from).addScaledVector(t, along).addScaledVector(nor, r)
      if (flat) nor.copy(t).negate()
      return out.point(p, nor, (col + 0.25 + (k / (CAP_ARCH.length - 1)) * 0.5) / COLUMNS, ROW_V + (row + v) / ROWS, flat ? 0.55 : 1)
    })
    const a = (i / count) * length
    const b = Math.min(length, ((i + 1) / count) * length + 0.04)
    const low = ring(a, radius, 0.12)
    const high = ring(b, radius * 0.82, 0.88)
    const end = ring(a, radius, 0.3, true)
    for (let k = 0; k + 1 < low.length; k++) out.quad(low[k], low[k + 1], high[k + 1], high[k])
    for (let k = 1; k + 1 < end.length; k++) out.tri(end[0], end[k + 1], end[k])
  }
}

// Covers the wall rectangle centred on x, z, whose top is at y.
//   sides   { n, s, e, w }, 'eave' unless given
//   over    how far the eaves hang out
//   tint    multiplies the texture
// Returns plain parts by kind, for the house to paint: { kind, w, h, d, x, y, z } boxes centred on x and
// z with their foot at y, or { kind, geo } where geo() builds the geometry. Kinds: 'tiles', 'soffit',
// 'gutter', 'rafter', and for gables 'gable' and 'rake', the board under the overhanging edge.
export function roof({ x, y, z, w, d, sides = {}, pitch = PITCH, over = OVERHANG, tint = 0xffffff, rafters = true, seed = x * 3.1 + z * 7.7 + y }) {
  const kind = (key) => sides[key] ?? 'eave'
  const eaves = Object.keys(SIDES).filter((key) => kind(key) === 'eave')
  const beyond = (key, eave, gable) => (kind(key) === 'eave' ? eave : kind(key) === 'gable' ? gable : 0)
  const rect = (eave, gable) => ({
    w: x - w / 2 - beyond('w', eave, gable),
    e: x + w / 2 + beyond('e', eave, gable),
    n: z - d / 2 - beyond('n', eave, gable),
    s: z + d / 2 + beyond('s', eave, gable),
  })
  const boards = rect(over, 0)
  const tiles = rect(over + DRIP, RAKE)
  const foot = y + 0.04
  // Distance in from the edge of a side, and the height of the roof over a point.
  const inside = (r, key, px, pz) => ({ w: px - r.w, e: r.e - px, n: pz - r.n, s: r.s - pz })[key]
  const heightAt = (px, pz) => foot + pitch * Math.min(...eaves.map((key) => inside(tiles, key, px, pz)))
  const onRoof = (px, pz, lift = 0) => new THREE.Vector3(px, heightAt(px, pz) + lift, pz)
  const spanX = (tiles.e - tiles.w) / (kind('e') === 'eave' && kind('w') === 'eave' ? 2 : 1)
  const spanZ = (tiles.s - tiles.n) / (kind('s') === 'eave' && kind('n') === 'eave' ? 2 : 1)
  const deep = Math.min(
    kind('e') === 'eave' || kind('w') === 'eave' ? spanX : Infinity,
    kind('n') === 'eave' || kind('s') === 'eave' ? spanZ : Infinity,
  )

  const parts = []
  const box = (name, x0, x1, y0, y1, z0, z1) => parts.push({ kind: name, w: x1 - x0, h: y1 - y0, d: z1 - z0, x: (x0 + x1) / 2, y: y0, z: (z0 + z1) / 2 })
  box('soffit', boards.w, boards.e, y - SLAB, y, boards.n, boards.s)

  for (const key of eaves) {
    const flat = key === 'n' || key === 's'
    const sign = key === 's' || key === 'e' ? 1 : -1
    const edge = boards[key] + sign * 0.04
    const strip = (name, half, y0, y1, a0, a1, at = edge) => (flat
      ? box(name, a0, a1, y0, y1, at - half, at + half)
      : box(name, at - half, at + half, y0, y1, a0, a1))
    // Gutters run into each other at the corners, a hair shorter one way so no faces coincide.
    const [a0, a1] = flat ? [tiles.w, tiles.e] : [tiles.n + 0.015, tiles.s - 0.015]
    strip('gutter', 0.08, y - SLAB - 0.05, y + 0.03, a0, a1)
    if (!rafters) continue
    const size = flat ? w : d
    const count = Math.floor(size / RAFTER_STEP)
    const wall = (flat ? z : x) + sign * ((flat ? d : w) / 2)
    const reach = over - 0.1
    for (let i = 0; i < count; i++) {
      const along = (flat ? x : z) + ((i + 0.5) / count - 0.5) * size
      strip('rafter', reach / 2, y - SLAB - 0.17, y - SLAB, along - 0.06, along + 0.06, wall + (sign * reach) / 2)
    }
  }

  // Gable ends: the wall up to the tiles, and a board under the overhanging edge.
  for (const key of Object.keys(SIDES).filter((k) => kind(k) === 'gable')) {
    const outward = SIDES[key]
    const along = UP.clone().cross(outward)
    const flat = key === 'n' || key === 's'
    const half = (flat ? w : d) / 2
    const middle = new THREE.Vector3(x, 0, z).addScaledVector(outward, (flat ? d : w) / 2)
    const face = (u) => middle.clone().addScaledVector(along, u)
    const tops = [-half, half]
    if (kind(START[key]) === 'eave' && kind(END[key]) === 'eave') tops.splice(1, 0, 0)
    parts.push({
      kind: 'gable',
      geo: () => {
        const points = [face(half).setY(y - SLAB), ...tops.reverse().map((u) => {
          const p = face(u)
          return p.setY(heightAt(p.x, p.z) - 0.03)
        }), face(-half).setY(y - SLAB)]
        const g = new THREE.BufferGeometry()
        g.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap((p) => p.toArray()), 3))
        g.setAttribute('normal', new THREE.Float32BufferAttribute(points.flatMap(() => outward.toArray()), 3))
        g.setAttribute('uv', new THREE.Float32BufferAttribute(points.flatMap(() => [0, 0]), 2))
        g.setIndex(points.slice(2).flatMap((_, i) => [0, i + 1, i + 2]))
        return g
      },
    })
    for (const near of [START[key], END[key]]) {
      if (kind(near) !== 'eave') continue
      const down = SIDES[near]
      parts.push({
        kind: 'rake',
        geo: () => {
          const tilt = Math.atan(pitch)
          const normal = UP.clone().multiplyScalar(Math.cos(tilt)).addScaledVector(down, Math.sin(tilt))
          const up = down.clone().multiplyScalar(-Math.cos(tilt)).addScaledVector(UP, Math.sin(tilt))
          const width = RAKE - 0.03
          const start = middle.clone().addScaledVector(outward, width / 2)
          // Out to the eave edge of the tiles on this side.
          start[near === 'e' || near === 'w' ? 'x' : 'z'] = tiles[near]
          const slope = deep * Math.hypot(1, pitch)
          start.y = foot
          start.addScaledVector(up, slope / 2).addScaledVector(normal, -0.08)
          const basis = new THREE.Matrix4().makeBasis(normal.clone().cross(up), normal, up).setPosition(start)
          return new THREE.BoxGeometry(width, 0.15, slope).applyMatrix4(basis)
        },
      })
    }
  }

  parts.push({
    kind: 'tiles',
    geo: () => {
      const out = sheet(new THREE.Color(tint))
      const corner = (a, b) => [a === 'w' || a === 'e' ? tiles[a] : tiles[b], a === 'n' || a === 's' ? tiles[a] : tiles[b]]
      eaves.forEach((key, i) => {
        const flat = key === 'n' || key === 's'
        const length = flat ? tiles.e - tiles.w : tiles.s - tiles.n
        const half = length / 2
        const full = flat ? (kind(OPPOSITE[key]) === 'eave' ? spanZ : tiles.s - tiles.n) : (kind(OPPOSITE[key]) === 'eave' ? spanX : tiles.e - tiles.w)
        const start = kind(START[key]) === 'eave'
        const end = kind(END[key]) === 'eave'
        addSlope(out, {
          eave: new THREE.Vector3(flat ? (tiles.w + tiles.e) / 2 : tiles[key], foot, flat ? tiles[key] : (tiles.n + tiles.s) / 2),
          along: UP.clone().cross(SIDES[key]),
          outward: SIDES[key],
          length,
          reach: (u) => Math.min(full, start ? u + half : Infinity, end ? half - u : Infinity),
          breaks: [start ? -half + full : 0, end ? half - full : 0, 0],
          pitch,
          seed: seed + i * 13,
        })
        // The hip at the start of this side; the one at its end belongs to the next.
        const [cx, cz] = corner(key, START[key])
        if (start) {
          const inX = cx === tiles.w ? 1 : -1
          const inZ = cz === tiles.n ? 1 : -1
          addCaps(out, onRoof(cx + inX * 0.04, cz + inZ * 0.04, 0.02), onRoof(cx + inX * deep, cz + inZ * deep, 0.03), seed + i * 31)
        }
        for (const near of [START[key], END[key]]) {
          if (kind(near) !== 'gable') continue
          const [gx, gz] = corner(key, near)
          const inward = SIDES[key].clone().multiplyScalar(-deep)
          const tuck = SIDES[near].clone().multiplyScalar(-0.1)
          addCaps(out, onRoof(gx + tuck.x, gz + tuck.z, 0.01), onRoof(gx + inward.x + tuck.x, gz + inward.z + tuck.z, 0.01), seed + i * 37, CAP_R * 0.85)
        }
      })
      const ridge = (a, b) => addCaps(out, a, b, seed + 71)
      const inset = (key) => (kind(key) === 'eave' ? deep : 0)
      const midX = (tiles.w + tiles.e) / 2
      const midZ = (tiles.n + tiles.s) / 2
      if (kind('n') === 'eave' && kind('s') === 'eave' && spanZ <= deep + 1e-6) ridge(onRoof(tiles.w + inset('w'), midZ, 0.04), onRoof(tiles.e - inset('e'), midZ, 0.04))
      else if (kind('e') === 'eave' && kind('w') === 'eave' && spanX <= deep + 1e-6) ridge(onRoof(midX, tiles.s - inset('s'), 0.04), onRoof(midX, tiles.n + inset('n'), 0.04))
      return out.geometry()
    },
  })
  return parts
}

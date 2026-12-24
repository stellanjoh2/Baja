// Surf where the road runs by the sea. Add a stretch to SHORES to put it somewhere else.
// Waves roll in as a crest of foam at a slant to the shore, so each one breaks along it. On rock a hit throws
// up a sheet of water, spray and mist, wets the wall and the edge of the road, and drains back out.
// On sand the wave runs up the beach, stops and drains back, and leaves the sand dark.
// The meshes are small and shaped on the CPU; the spray flies on its own in the vertex shader, so only new
// drops are written. Nothing here is solid, and a stretch far from the camera is off.
import * as THREE from 'three/webgpu'
import {
  attribute, cameraPosition, cameraViewMatrix, exp, float, floor, length, max, mix, mod, normalize, positionGeometry,
  smoothstep, step, texture, uniform, uv, varying, vec2, vec3,
} from 'three/tsl'
import { aoVeil } from './aoMarks.js'
import { pointAtS, terrainHeight, WATER_LEVEL } from './track.js'

// Meters along the lap, and which side of the road the sea is on (1 left, -1 right). The surf follows the
// waterline beside that stretch, so pick one where the shore is fairly smooth and within REACH_MAX of the road.
export const SHORES = [
  { name: 'DockBeach', kind: 'sand', from: 658, to: 683, side: 1 },
  { name: 'OceanDrive', kind: 'rock', from: 687, to: 779, side: 1 },
  { name: 'WestBeach', kind: 'sand', from: 1172, to: 1263, side: 1 },
]
const REACH_MAX = 55
// high: how hard waves hit: small, medium and every fifth large. On rock that is meters thrown up; the road is
// 1.9 m above the sea. roll: m/s in towards the shore. each: meters of shore per wave per second.
// out: rows of the foam, meters out from the waterline, the ones below 0 up on the sand.
const KINDS = {
  rock: {
    high: [[1.8, 2.8], [3.2, 4.6], [5.5, 7]], roll: 5.5, each: 92, full: 2.6,
    out: [-0.5, 0.3, 0.9, 1.6, 2.4, 3.3, 4.3, 5.4, 6.7, 8.2, 10, 12],
  },
  sand: {
    high: [[2, 2.5], [2.5, 3], [3.2, 3.8]], roll: 3.4, each: 62, full: 1.7,
    out: [-3, -2.5, -2, -1.5, -1, -0.5, 0, 0.5, 1.1, 1.8, 2.6, 3.5, 4.6, 5.8, 7.2, 8.6, 10.2, 12],
  },
}
// The surf fades in and out over this many meters at the ends of a stretch.
const FADE = 7
const G = 9.8
// Waves start this far out (m). RUN is how fast the break travels along the shore (m/s).
const REACH = 12
const RUN = 26
// While the player drives by, waves are timed to break this far ahead of the truck (m).
const AHEAD = [6, 24]
const SEEN_FROM = 200

const DROPS = 1400
const ROWS_UP = 9
// Rows of the wet ground, meters in from the waterline.
const IN = [-0.3, 0.4, 0.9, 1.5, 2.1, 2.8, 3.3]
const DRIES = 5
// A wave on sand: seconds to run up and drain back, and meters up the beach for each of `high`.
const SWASH = 3.4
const RUN_UP = 0.9
// After a hit on rock the sea sucks back. The foam drains down the wall in `drain` seconds, slides `out` meters
// off it (most of the way in `slide` seconds), and the waterline is barest `bare` seconds after the hit.
const PULL = { drain: 1.5, out: 5.5, slide: 1.5, bare: 2 }

const clamp01 = (v) => Math.max(0, Math.min(1, v))
const ease = (v) => { const t = clamp01(v); return t * t * (3 - 2 * t) }

// ---------- Textures ----------

// Tiles. r: a net of foam, bright along the strands. g: soft lumps.
function foamTexture() {
  const size = 256
  const data = new Uint8Array(size * size * 4)
  const cells = (n, seed) => Array.from({ length: n * n }, (_, i) => {
    const h = (k) => { const s = Math.sin((i + 1) * k + seed) * 43758.5453; return s - Math.floor(s) }
    return [h(12.9898), h(78.233), h(39.425)]
  })
  const grids = [[7, cells(7, 1)], [15, cells(15, 2)]]
  const lumps = [[4, cells(4, 3)], [8, cells(8, 4)], [16, cells(16, 5)], [32, cells(32, 6)]]
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const u = x / size
      const v = y / size
      let net = 0
      grids.forEach(([n, points], k) => {
        const cx = Math.floor(u * n)
        const cy = Math.floor(v * n)
        let near = 9
        let next = 9
        for (let j = -1; j <= 1; j++) for (let i = -1; i <= 1; i++) {
          const p = points[((cy + j + n) % n) * n + ((cx + i + n) % n)]
          const d = Math.hypot(cx + i + p[0] - u * n, cy + j + p[1] - v * n)
          if (d < near) { next = near; near = d } else if (d < next) next = d
        }
        net += (1 - clamp01((next - near) * (k ? 1.7 : 2.1))) * (k ? 0.4 : 0.6)
      })
      let soft = 0
      let weight = 0.5
      for (const [n, points] of lumps) {
        const cx = Math.floor(u * n)
        const cy = Math.floor(v * n)
        const fx = ease(u * n - cx)
        const fy = ease(v * n - cy)
        const at = (i, j) => points[((cy + j) % n) * n + ((cx + i) % n)][2]
        soft += weight * ((at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy)
        weight /= 2
      }
      const o = (y * size + x) * 4
      data[o] = net * 255
      data[o + 1] = clamp01((soft / 0.9375 - 0.5) * 1.7 + 0.5) * 255
      data[o + 3] = 255
    }
  }
  return finish(new THREE.DataTexture(data, size, size), THREE.RepeatWrapping)
}

// Shapes of thrown water, ACROSS x ACROSS of them. r: bursts of beads round a torn middle. g: soft mist.
// Both are heights, not opacity: the shader cuts them at a rising level, so a burst breaks up into beads.
const ACROSS = 4
let sprayShapes = null
function sprayTexture() {
  const tile = 128
  const size = tile * ACROSS
  const beads = new Float32Array(size * size)
  const mist = new Float32Array(size * size)
  const dab = (map, ox, oy, x, y, r, peak) => {
    for (let j = Math.max(0, Math.floor(y - r)); j <= Math.min(tile - 1, y + r); j++) {
      for (let i = Math.max(0, Math.floor(x - r)); i <= Math.min(tile - 1, x + r); i++) {
        const d = Math.hypot(i - x, j - y) / r
        if (d >= 1) continue
        const n = (oy + j) * size + ox + i
        const h = peak * (1 - d * d)
        if (map === mist) map[n] += h * (1 - d * d)
        else map[n] = Math.max(map[n], h)
      }
    }
  }
  for (let t = 0; t < ACROSS * ACROSS; t++) {
    const ox = (t % ACROSS) * tile
    const oy = Math.floor(t / ACROSS) * tile
    for (let k = 0; k < 95; k++) {
      const a = Math.random() * Math.PI * 2
      const far = Math.random() ** 0.8
      const r = (1 - far) * 13 + 1.8 + Math.random() * 3
      const d = far * (61 - r)
      dab(beads, ox, oy, 64 + Math.cos(a) * d, 64 + Math.sin(a) * d, r, 1 - far * 0.55)
    }
    for (let k = 0; k < 26; k++) {
      const a = Math.random() * Math.PI * 2
      const r = 14 + Math.random() * 20
      const d = Math.sqrt(Math.random()) * (62 - r)
      dab(mist, ox, oy, 64 + Math.cos(a) * d, 64 + Math.sin(a) * d, r, 0.24)
    }
  }
  const data = new Uint8Array(size * size * 4)
  for (let n = 0; n < size * size; n++) {
    data[n * 4] = clamp01(beads[n]) * 255
    data[n * 4 + 1] = clamp01(mist[n]) * 255
    data[n * 4 + 3] = 255
  }
  return finish(new THREE.DataTexture(data, size, size), THREE.ClampToEdgeWrapping)
}

function finish(map, wrap) {
  map.wrapS = map.wrapT = wrap
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.anisotropy = 4
  map.needsUpdate = true
  return map
}

// ---------- Meshes ----------

// A strip along the shore, `cols` by `rows`, whose corners and `data` (four numbers each) change every frame.
function strip(cols, rows, material, name, order) {
  const geometry = new THREE.BufferGeometry()
  const position = new THREE.BufferAttribute(new Float32Array(cols * rows * 3), 3).setUsage(THREE.DynamicDrawUsage)
  const data = new THREE.BufferAttribute(new Float32Array(cols * rows * 4), 4).setUsage(THREE.DynamicDrawUsage)
  const index = []
  for (let i = 0; i + 1 < cols; i++) {
    for (let r = 0; r + 1 < rows; r++) {
      const a = i * rows + r
      index.push(a, a + rows, a + 1, a + 1, a + rows, a + rows + 1)
    }
  }
  geometry.setAttribute('position', position)
  geometry.setAttribute('surf', data)
  geometry.setIndex(index)
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = name
  mesh.renderOrder = order
  mesh.frustumCulled = false
  return { mesh, position, data, rows }
}

const plain = (side = THREE.DoubleSide) => aoVeil(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side, fog: true }))

const WHITE = vec3(0.93, 0.97, 0.98)
const SHADED = vec3(0.4, 0.7, 0.74)

// surf: meters along the shore, meters out, how much foam (0 to 1), how much of it is a fresh crest.
function washMaterial(foam, time) {
  const material = plain()
  const at = varying(attribute('surf', 'vec4'))
  const place = at.xy
  const drift = vec2(time.mul(0.05), time.mul(-0.09))
  const net = texture(foam, place.div(5.2).add(drift)).r
  const lumps = texture(foam, place.div(vec2(11, 7)).sub(drift.mul(0.7))).g
  const fine = texture(foam, place.div(2.3).sub(drift.mul(1.6))).r
  // Thin foam is only the strands of the net; it closes up as there is more.
  const grain = net.mul(0.5).add(fine.mul(0.22)).add(lumps.mul(0.38))
  const cut = at.z.mul(1.05).oneMinus()
  const cover = smoothstep(cut, cut.add(0.2), grain).mul(smoothstep(0, 0.12, at.z))
  material.colorNode = mix(SHADED, WHITE, smoothstep(cut.add(0.02), cut.add(0.42), grain).max(at.w.mul(0.8)))
  material.opacityNode = cover.mul(mix(float(0.72), float(0.96), at.w))
  return material
}

// surf: meters along, meters up, share of the way up (0 to 1), how far it has torn apart (0 to 1).
function sheetMaterial(foam, time) {
  const material = plain()
  const at = varying(attribute('surf', 'vec4'))
  // Long streaks, running up.
  const streaks = texture(foam, vec2(at.x.div(4.2), at.y.div(11).sub(time.mul(0.42)))).g
  const torn = texture(foam, vec2(at.x.div(2.1).add(0.3), at.y.div(3.4).sub(time.mul(0.8)))).r
  const body = streaks.mul(0.72).add(torn.mul(0.38))
  const cut = at.z.mul(at.z).mul(0.42).add(at.w.mul(at.w).mul(0.8)).add(0.06)
  const edge = body.sub(cut)
  // Glassy green where it is thick at the foot, white where it breaks.
  material.colorNode = mix(vec3(0.3, 0.68, 0.68), WHITE, smoothstep(0.1, 0.5, at.z.mul(0.7).add(torn.mul(0.5))))
  material.opacityNode = smoothstep(0, 0.1, edge).mul(mix(float(0.92), float(0.72), at.z)).mul(smoothstep(0.02, 0.35, at.y))
  return material
}

// surf: meters along, meters in, how wet (0 to 1), foam still running off (0 to 1).
function wetMaterial(foam, time) {
  const material = plain()
  material.polygonOffset = true
  material.polygonOffsetFactor = -4
  material.polygonOffsetUnits = -8
  const at = varying(attribute('surf', 'vec4'))
  const lumps = texture(foam, at.xy.div(vec2(6, 4))).g
  const net = texture(foam, vec2(at.x.div(2.6), at.y.div(3.2).add(time.mul(0.22)))).r
  const soaked = smoothstep(0, 0.45, lumps.add(at.z).sub(0.55)).mul(at.z.sqrt())
  const run = smoothstep(at.w.oneMinus(), at.w.oneMinus().add(0.25), net.mul(0.7).add(lumps.mul(0.3))).mul(at.w)
  material.colorNode = mix(vec3(0.045, 0.026, 0.018), WHITE, run)
  material.opacityNode = max(soaked.mul(0.62), run.mul(0.8))
  return material
}

// drops: how many can be in the air at once.
export function createSpray(time, drops = DROPS, name = 'SurfSpray') {
  const quad = new THREE.PlaneGeometry(1, 1)
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.index = quad.index
  geometry.setAttribute('position', quad.attributes.position)
  geometry.setAttribute('uv', quad.attributes.uv)
  geometry.instanceCount = drops
  const attr = (name) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(drops * 4), 4).setUsage(THREE.DynamicDrawUsage)
    geometry.setAttribute(name, a)
    return a
  }
  // Names must not be WGSL keywords: 'from' is one.
  const from = attr('sprayFrom') // where, and when
  const throwing = attr('sprayThrow') // m/s, and seconds to live
  const look = attr('sprayLook') // size, seed, mist (1) or beads (0), drag
  from.array.fill(-1e3)
  throwing.array.fill(1)

  const material = plain()
  const born = attribute('sprayFrom', 'vec4')
  const go = attribute('sprayThrow', 'vec4')
  const kind = attribute('sprayLook', 'vec4')
  const soft = kind.z
  const age = max(time.sub(born.w), 0)
  const life = age.div(go.w)
  const alive = step(life, 1).mul(step(0.0001, age))
  // Thrown, slowed by the air and pulled down: mist hangs, beads fall.
  const slowed = exp(age.mul(kind.w).negate())
  const carried = slowed.oneMinus().div(kind.w)
  const pull = mix(float(G), float(1.1), soft)
  const centre = born.xyz.add(go.xyz.mul(carried)).sub(vec3(0, pull.mul(age.sub(carried)).div(kind.w), 0))
  const speed = go.xyz.mul(slowed).sub(vec3(0, pull.mul(carried), 0))
  const right = vec3(cameraViewMatrix[0].x, cameraViewMatrix[1].x, cameraViewMatrix[2].x)
  const up = vec3(cameraViewMatrix[0].y, cameraViewMatrix[1].y, cameraViewMatrix[2].y)
  // Beads stretch along their flight on screen. Mist lies any way round.
  const flight = vec2(speed.dot(right), speed.dot(up))
  const spin = kind.y.mul(6.283)
  const along = normalize(mix(flight, vec2(spin.cos(), spin.sin()), soft).add(vec2(0.0001, 0)))
  const stretch = length(flight).mul(0.07).min(0.9).mul(soft.oneMinus()).add(1)
  const grown = kind.x.mul(mix(float(0.55), float(1), life.sqrt())).mul(life.mul(soft).mul(1.1).add(1)).mul(alive)
  const corner = positionGeometry.xy.mul(vec2(stretch, stretch.reciprocal().sqrt())).mul(grown)
  const turned = vec2(corner.x.mul(along.x).sub(corner.y.mul(along.y)), corner.x.mul(along.y).add(corner.y.mul(along.x)))
  material.positionNode = centre.add(right.mul(turned.x)).add(up.mul(turned.y))

  const shapes = (sprayShapes ??= sprayTexture())
  const n = floor(kind.y.mul(ACROSS * ACROSS * 0.999))
  const tile = vec2(mod(n, ACROSS), floor(n.div(ACROSS)))
  const shape = texture(shapes, varying(uv().add(tile).div(ACROSS)))
  const spent = varying(life)
  const mist = varying(soft)
  // Lit from above, and thin water shows some sea color.
  const top = varying(turned.y.div(max(grown, 0.001)).add(0.5))
  // One close to the lens would cover the screen.
  const clear = varying(smoothstep(0.8, 3.5, length(cameraPosition.sub(centre))))
  const cut = mix(float(0.12), float(0.92), spent.mul(spent))
  const beads = smoothstep(cut, cut.add(0.14), shape.r).mul(0.95)
  const cloud = shape.g.mul(spent.oneMinus()).mul(smoothstep(0, 0.12, spent)).mul(0.5)
  material.colorNode = mix(SHADED, WHITE, smoothstep(0.05, 0.6, top.mul(0.6).add(shape.r.mul(0.35)).add(mist.mul(0.4))))
  material.opacityNode = mix(beads, cloud, mist).mul(clear)

  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = name
  mesh.renderOrder = 4
  mesh.frustumCulled = false

  let head = 0
  return {
    mesh,
    add(now, x, y, z, vx, vy, vz, seconds, size, soft, drag) {
      const o = head * 4
      head = (head + 1) % drops
      from.array.set([x, y, z, now], o)
      throwing.array.set([vx, vy, vz, seconds], o)
      look.array.set([size, Math.random(), soft, drag], o)
      from.needsUpdate = throwing.needsUpdate = look.needsUpdate = true
    },
  }
}

// ---------- The shores ----------

// The waterline at each meter: where it is, the way out to sea, and the ground above it.
function shoreColumns({ from, to, side }, out) {
  let line = []
  for (let s = from; s <= to; s++) {
    const p = pointAtS(s)
    const at = (m) => [p.x + p.fz * m * side, p.z - p.fx * m * side]
    let wet = 5
    while (wet < REACH_MAX && terrainHeight(...at(wet)) > WATER_LEVEL) wet += 1
    let dry = wet - 1
    for (let k = 0; k < 10; k++) {
      const mid = (dry + wet) / 2
      if (terrainHeight(...at(mid)) > WATER_LEVEL) dry = mid
      else wet = mid
    }
    const [x, z] = at(dry)
    line.push({ x, z, s })
  }
  // Evened out, so the foam does not zigzag with the ground's 2 m cells, then cut into even meters.
  for (let pass = 0; pass < 3; pass++) {
    line = line.map((p, i) => {
      const a = line[Math.max(0, i - 1)]
      const b = line[Math.min(line.length - 1, i + 1)]
      return { x: (a.x + p.x * 2 + b.x) / 4, z: (a.z + p.z * 2 + b.z) / 4, s: p.s }
    })
  }
  const spots = []
  let owed = 0
  for (let i = 1; i < line.length; i++) {
    const a = line[i - 1]
    const b = line[i]
    const gap = Math.hypot(b.x - a.x, b.z - a.z)
    for (; owed < gap; owed++) {
      const u = owed / gap
      spots.push({ x: a.x + (b.x - a.x) * u, z: a.z + (b.z - a.z) * u, s: a.s + u })
    }
    owed -= gap
  }
  const last = spots.length - 1
  return spots.map(({ x, z, s }, i) => {
    const a = spots[Math.max(0, i - 7)]
    const b = spots[Math.min(last, i + 7)]
    const length = Math.hypot(b.x - a.x, b.z - a.z) || 1
    const fx = (b.x - a.x) / length
    const fz = (b.z - a.z) / length
    const ox = fz * side
    const oz = -fx * side
    const surface = (m) => Math.max(WATER_LEVEL, terrainHeight(x + ox * m, z + oz * m))
    return {
      x, z, s, ox, oz, fx, fz,
      wetY: IN.map((m) => surface(-m)),
      foamY: out.map((m) => (m < 0.4 ? surface(m) : WATER_LEVEL)),
      ends: ease(i / FADE) * ease((last - i) / FADE),
      rough: 0.72 + 0.28 * Math.sin(i * 1.7) * Math.sin(i * 0.61 + 1),
      wet: 0,
    }
  })
}

function createShore(spec, { time, spray, materials }) {
  const kind = KINDS[spec.kind]
  const rock = spec.kind === 'rock'
  const columns = shoreColumns(spec, kind.out)
  const cols = columns.length
  const wet = strip(cols, IN.length, materials.wet, `${spec.name}Wet`, 0)
  const wash = strip(cols, kind.out.length, materials.wash, `${spec.name}Foam`, 1)
  const sheet = rock ? strip(cols, ROWS_UP, materials.sheet, `${spec.name}Sheet`, 3) : null
  const parts = [wet, wash, sheet].filter(Boolean)
  const group = new THREE.Group()
  group.name = `Surf${spec.name}`
  group.add(...parts.map((part) => part.mesh))

  // s: the middle of the break (columns). at: when it gets there. high: from KINDS. wide: half its width.
  const waves = []
  let nextAt = 0
  let count = 0
  const middle = columns[cols >> 1]

  function addWave(player) {
    count++
    const near = player && player.s > spec.from - 45 && player.s < spec.to - 8
    const big = count % 5 === 0
    const [low, top] = kind.high[big ? 2 : count % 2]
    const high = low + Math.random() * (top - low)
    const travel = REACH / kind.roll
    let s = Math.random() * cols
    if (near && (big || Math.random() < 0.7)) {
      const beside = player.s + player.speed * travel + AHEAD[0] + Math.random() * (AHEAD[1] - AHEAD[0])
      const found = columns.findIndex((c) => c.s >= beside)
      // Past the end by the time it lands: anywhere will do, or they would all pile up on the last meters.
      if (found >= 0) s = found
    }
    waves.push({
      s: Math.max(4, Math.min(cols - 5, s)), at: time.value + travel, high,
      wide: rock ? 3.5 + high * 1.1 + Math.random() * 2 : 9 + Math.random() * 6,
      run: Math.random() < 0.75 ? RUN : -RUN,
    })
  }

  // The hit: beads thrown up and in over the shore, and mist that drifts in after them.
  function burst(c, size) {
    const height = rock ? size : size * 0.3
    const lift = Math.sqrt(2 * G * height)
    const from = rock ? 0.4 : 1.4
    const throwOne = (soft) => {
      const jitter = Math.random() - 0.5
      const x = c.x + c.fx * jitter + c.ox * from
      const z = c.z + c.fz * jitter + c.oz * from
      const inland = (Math.random() * 1.5 - 0.45) * (0.5 + height * 0.28)
      const side = (Math.random() - 0.5) * 2.4
      const vx = -c.ox * inland + c.fx * side
      const vz = -c.oz * inland + c.fz * side
      if (soft) spray.add(time.value, x, WATER_LEVEL + 0.5, z, vx * 1.3, lift * (0.8 + Math.random() * 0.5), vz * 1.3, 1.5 + Math.random() * 1.1, 1.1 + height * 0.32, 1, 1.9)
      else {
        const up = lift * (0.62 + Math.random() * 0.56)
        spray.add(time.value, x, WATER_LEVEL + 0.15, z, vx, up, vz, Math.min(2.2, (2 * up) / G + 0.15), 0.7 + Math.random() * (0.5 + height * 0.3), 0, 0.35)
      }
    }
    const some = (n) => Math.floor(n + Math.random())
    for (let k = some(rock ? 0.8 + height * 1.1 : 0.5); k > 0; k--) throwOne(0)
    for (let k = some(height * 0.24); k > 0; k--) throwOne(1)
  }

  function shape(now, before) {
    const put = (part, i, r, x, y, z, a, b, c, d) => {
      const n = i * part.rows + r
      const p = part.position.array
      const e = part.data.array
      p[n * 3] = x
      p[n * 3 + 1] = y
      p[n * 3 + 2] = z
      e[n * 4] = a
      e[n * 4 + 1] = b
      e[n * 4 + 2] = c
      e[n * 4 + 3] = d
    }
    for (let i = 0; i < cols; i++) {
      const c = columns[i]
      let high = 0
      let torn = 1
      let left = 0
      let pulled = 0
      const slicks = []
      const runs = []
      const crests = []
      const fronts = []
      for (const wave of waves) {
        const off = (i - wave.s) / wave.wide
        if (Math.abs(off) > 2.2) continue
        const size = wave.high * Math.exp(-off * off) * c.rough * c.ends
        if (size < 0.25) continue
        const since = now - (wave.at + (i - wave.s) / wave.run)
        const out = -since * kind.roll
        if (since < 0) {
          if (out < REACH) crests.push([out, size * ease((REACH - out) / 5)])
          continue
        }
        if (since < now - before) {
          burst(c, size)
          c.wet = Math.min(1, c.wet + size * 0.34)
        }
        const slick = size * 0.3 * Math.exp(-since / 2.4)
        if (!rock) left += slick
        if (rock) {
          if (slick > 0.05) slicks.push([Math.min(0.9, slick), PULL.out * (1 - Math.exp(-since / PULL.slide))])
          pulled = Math.max(pulled, Math.min(1, size / kind.full) * Math.exp(-(((since - PULL.bare) / 1.3) ** 2)))
          // Up and down as thrown water does.
          const flight = 2 * Math.sqrt((2 * size) / G)
          const y = since < flight ? Math.sqrt(2 * G * size) * since - (G / 2) * since * since : 0
          if (y > high) {
            high = y
            torn = since / flight
          }
          if (since < PULL.drain) runs.push([size * 0.35 * Math.exp(-since / 0.9), 3.6 * (1 - ease(since / PULL.drain))])
        } else if (since < SWASH) {
          // Quick up the beach, slower back, thinning out as it goes.
          const u = (since / SWASH) ** 0.75
          fronts.push([size * RUN_UP * 4 * u * (1 - u), Math.min(1, size / kind.full) * (1 - u * u)])
        }
      }
      c.wet *= Math.exp(-(now - before) / DRIES)
      left = Math.min(0.9, left)
      // Between waves the wall is washed by a slow surge that comes and goes along it.
      const surge = rock ? (0.36 + 0.2 * Math.sin(now * 1.1 + i * 0.16)) * (1 - 0.9 * pulled) : 0.42

      for (let r = 0; r < kind.out.length; r++) {
        const out = kind.out[r]
        let y = 0
        let fresh = 0
        // Always some churn at the waterline; what a wave leaves spreads out from it.
        const breathe = 0.09 * Math.sin(now * 1.3 + i * 0.35) + 0.07 * Math.sin(now * 0.8 - i * 0.19)
        const churn = (surge + breathe * (1 - pulled)) * Math.exp(-Math.abs(out) / (out < 0 ? 0.3 : 1.5))
        let amount = churn + left * Math.exp(-((out / (out < 0 ? 0.6 : 5.6)) ** 2)) * 0.72
        let slid = 0
        for (const [thick, off] of slicks) {
          if (off - out > (0.6 + off * 0.3) * 2) continue
          // Thins out to sea, and lets go of the wall as it slides away from it.
          slid += thick * Math.exp(-(((out - off) / (out < off ? 0.6 + off * 0.3 : 5.6)) ** 2))
        }
        amount += Math.min(0.9, slid) * 0.72
        for (const [crest, size] of crests) {
          if (out < 0) break
          const d = out - crest
          const full = Math.min(1, size / kind.full)
          const ridge = Math.exp(-((d / (d > 0 ? 1.7 : 0.9)) ** 2)) * full
          y += ridge * (0.22 + size * 0.09)
          fresh = Math.max(fresh, ridge)
          amount += ridge * 0.72 + (d > 0 ? Math.exp(-d / 3.4) * 0.26 * full : 0)
        }
        for (const [front, thick] of fronts) {
          // The lip at the top of the run, and the thin sheet behind it.
          const behind = front + out
          if (behind < -0.5) continue
          amount += thick * (behind < 0 ? 1 + behind * 2 : Math.exp(-behind / 1.6)) * 0.85
        }
        const rim = 1 - ease((out - 9) / 3)
        put(wash, i, r, c.x + c.ox * out, c.foamY[r] + 0.06 + y * rim, c.z + c.oz * out, i, out, Math.min(0.9, amount) * rim * c.ends, fresh)
      }
      for (let r = 0; sheet && r < ROWS_UP; r++) {
        const v = r / (ROWS_UP - 1)
        // Bellies out over the sea, then the top curls in over the road.
        const out = 0.45 + high * (0.24 * Math.sin(v * 2) - 0.34 * v * v)
        put(sheet, i, r, c.x + c.ox * out, WATER_LEVEL + high * v, c.z + c.oz * out, i, high * v, v, torn)
      }
      for (let r = 0; r < IN.length; r++) {
        const far = 1 - (r / (IN.length - 1)) ** 2
        let run = 0
        for (const [thick, top] of runs) run += thick * ease((top - IN[r]) / 0.8 + 0.5)
        put(wet, i, r, c.x - c.ox * IN[r], c.wetY[r] + 0.05, c.z - c.oz * IN[r], i, IN[r], clamp01(0.3 + c.wet) * far * c.ends, Math.min(1, run) * far)
      }
    }
    for (const part of parts) part.position.needsUpdate = part.data.needsUpdate = true
  }
  shape(0, 0)

  return {
    group,
    // Whether it is near enough to show, and does so.
    look(camera) {
      return group.visible = Math.hypot(camera.position.x - middle.x, camera.position.z - middle.z) < SEEN_FROM
    },
    advance(before, player) {
      const now = time.value
      if (now >= nextAt) {
        addWave(player)
        nextAt = now + (kind.each / cols) * (0.7 + Math.random() * 0.6)
      }
      while (waves.length && now - waves[0].at > 12) waves.shift()
      shape(now, before)
    },
  }
}

export function createSurf(scene) {
  const time = uniform(0)
  const foam = foamTexture()
  const spray = createSpray(time)
  const materials = { wet: wetMaterial(foam, time), wash: washMaterial(foam, time), sheet: sheetMaterial(foam, time) }
  const shores = SHORES.map((spec) => createShore(spec, { time, spray, materials }))
  const root = new THREE.Group()
  root.name = 'Surf'
  root.add(...shores.map((shore) => shore.group), spray.mesh)
  scene.add(root)

  return {
    // player: { s, speed }, meters along the lap and m/s. dt 0 holds everything still.
    update(dt, camera, player) {
      const near = shores.filter((shore) => shore.look(camera))
      spray.mesh.visible = near.length > 0
      if (dt <= 0) return
      const before = time.value
      time.value += dt
      for (const shore of near) shore.advance(before, player)
    },
    // Spray from something else on the water, such as a jetski. Velocity in m/s.
    splash(x, y, z, vx, vy, vz, size, mist = false) {
      if (spray.mesh.visible) spray.add(time.value, x, y, z, vx, vy, vz, mist ? 0.9 : 0.75, size, mist ? 1 : 0, mist ? 1.9 : 0.35)
    },
  }
}

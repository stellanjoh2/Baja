// Marks the tires leave while a truck brakes or drifts: black rubber on asphalt, brown scuffs on dirt and sand.
// Wet tires print too (puddleSplash.js), in a set of their own that dries off the road.
// One mesh and one draw for every truck. The CPU writes a piece of a mark once, as the tire lays it, and the
// shader fades it, so marks on the ground cost no work per frame.
import * as THREE from 'three/webgpu'
import { abs, attribute, float, mix, positionGeometry, positionView, smoothstep, texture, uniform, varying, vec2, vec3 } from 'three/tsl'
import { groundFace, WATER_LEVEL } from './track.js'
import { BRIDGE_END, BRIDGE_INNER, bridgeAlong, bridgeOf, BRIDGES, DECK_LIFT } from './track/bridges.js'
import { clamp } from './track/math.js'
import { closest } from './track/nearest.js'

// Pieces kept at once, for all trucks. When they run out the oldest fade early instead of vanishing.
const POOL = 6000
// Seconds a mark stays whole, and when it is gone.
const HOLD = 9
const GONE = 17
// Longest piece (m). Short, because each one is flat and the ground under it bends.
const PIECE = 0.4
// Over the drawn ground (m). The rest of the clearance is the material's depth offset.
const LIFT = 0.02
// Half the width a tire (0.48 m) prints, rolling straight and dragged sideways.
const HALF_WIDTH = 0.21
const HALF_LENGTH = 0.17
const RADIUS = 0.564 // of the tire
// Sideways speed of the truck (m/s) where a drift starts to mark, and where it marks fully. As the tire smoke in
// juice.js: the hardest corner without drifting reaches about 2.
const DRIFT = [2.5, 5.5]
// The same for the brake pedal, and for the truck's speed (m/s).
const PEDAL = [0.25, 0.7]
const SPEED = [1.5, 5]
// Seconds a mark takes to get dark, and to run out.
const RISE = 0.07
const FALL = 0.16
// A tire that moves further than this in one frame was put there (m).
const JUMP = 4

// What the ground under a mark is multiplied by, so sun, shade and the ground's own grain stay in it.
const RUBBER = [0.13, 0.13, 0.14]
const SCUFF = [0.44, 0.33, 0.25]
// How much of that shows, on both. 1 looked too dark.
const DARKNESS = 0.8
// Water on the road, and how long it stays whole and until it has dried (s).
const WATER = [0.36, 0.35, 0.36]
const DRY_HOLD = 3.5
const DRY_GONE = 11

const ramp = (v, [from, to]) => {
  const t = clamp((v - from) / (to - from), 0, 1)
  return t * t * (3 - 2 * t)
}

// The surface a tire at height y stands on: the drawn ground triangle, or a bridge deck. Null off the map.
export function surfaceAt(x, z, y) {
  const face = groundFace(x, z)
  if (!BRIDGES.some(({ pt }) => Math.hypot(x - pt.x, z - pt.z) < BRIDGE_END + BRIDGE_INNER)) return face
  const q = closest(x, z)
  if (bridgeAlong(q) < BRIDGE_END && Math.abs(q.lateral) < BRIDGE_INNER + 0.3) {
    const deck = bridgeOf(q).h + DECK_LIFT
    if (y > deck - 1 && !(face?.y > deck)) return { y: deck, nx: 0, ny: 1, nz: 0 }
  }
  return face
}

// How strongly the front and rear tires mark, 0 to 1. All four do, the ones that slide most a little more.
export function markStrength({ velocity, heading, brake, handbrake }) {
  const speed = Math.hypot(velocity.x, velocity.z)
  const moving = ramp(speed, SPEED)
  const drift = ramp(Math.abs(heading.z * velocity.x - heading.x * velocity.z), DRIFT)
  const pedal = ramp(brake, PEDAL)
  const locked = handbrake ? 1 : 0
  return {
    front: moving * Math.max(pedal, drift * 0.8, locked * 0.65),
    rear: moving * Math.max(pedal * 0.85, drift, locked),
  }
}

// Repeats along the mark (y). Red: fine rubber streaks that run along it. Green: clods and crumbs.
function grainTexture() {
  const W = 32
  const H = 128
  const noise = (cols, rows) => {
    const cells = Float32Array.from({ length: cols * rows }, Math.random)
    const at = (i, j) => cells[(j % rows) * cols + (i % cols)]
    return (x, y) => {
      const u = (x / W) * cols
      const v = (y / H) * rows
      const [i, j] = [Math.floor(u), Math.floor(v)]
      const [fx, fy] = [u - i, v - j]
      const a = at(i, j) + (at(i + 1, j) - at(i, j)) * fx
      const b = at(i, j + 1) + (at(i + 1, j + 1) - at(i, j + 1)) * fx
      return a + (b - a) * fy
    }
  }
  const [streaks, patches, clods, crumbs] = [noise(16, 3), noise(4, 10), noise(6, 24), noise(16, 64)]
  const data = new Uint8Array(W * H * 4)
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const p = (y * W + x) * 4
      data[p] = 255 * (streaks(x, y) * 0.65 + patches(x, y) * 0.35)
      data[p + 1] = 255 * (clods(x, y) * 0.6 + crumbs(x, y) * 0.4)
      data[p + 3] = 255
    }
  }
  const map = new THREE.DataTexture(data, W, H)
  map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.anisotropy = 8
  map.needsUpdate = true
  return map
}

function markMaterial(clock, laid, fogRange, { wet, hold, gone }) {
  // Multiplies what is drawn already, and leaves the frame's alpha alone: that carries the ambient
  // occlusion marks (aoMarks.js).
  const material = new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, fog: false, lights: false, side: THREE.DoubleSide,
    blending: THREE.CustomBlending,
    blendSrc: THREE.DstColorFactor, blendDst: THREE.ZeroFactor,
    blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4,
  })
  const mark = attribute('mark', 'vec4')
  const born = attribute('born', 'vec2')
  const age = clock.sub(born.x)
  // Gone ones shrink to nothing, so they cost no pixels.
  material.positionNode = age.greaterThan(gone + 1).select(vec3(0), positionGeometry)
  const left = smoothstep(hold, gone, age).oneMinus()
    .mul(smoothstep(POOL * 0.75, POOL * 0.97, laid.sub(born.y)).oneMinus())
  const strength = varying(mark.z.mul(left))
  const paved = varying(mark.w)
  const side = varying(mark.x)
  const grain = texture(grainTexture(), vec2(side.mul(0.5).add(0.5), varying(mark.y).div(2.6)))
  const out = abs(side)

  // Rubber: streaky, darkest under the tire's shoulders, with a clean edge.
  const rubber = smoothstep(1, 0.86, out)
    .mul(mix(float(0.72), float(1), smoothstep(0.25, 0.75, out)))
    .mul(grain.r.mul(0.75).add(0.5).min(1))
  // Dirt: pushed about, so its edge is ragged and patches stay bare.
  const scuff = smoothstep(1, 0.6, out.add(grain.g.sub(0.5).mul(0.55)))
    .mul(grain.g.mul(0.9).add(0.45).min(1))
  // Water: the tire's blocks in rows, slanting out from the middle, run together where there is plenty.
  const row = varying(mark.y).div(0.17).add(out.mul(0.7)).fract().sub(0.5).abs().mul(2)
  const blocks = smoothstep(0.12, 0.45, row).mul(smoothstep(0.03, 0.14, abs(out.sub(0.42))))
  const print = smoothstep(1, 0.8, out.add(grain.g.sub(0.5).mul(0.2)))
    .mul(mix(blocks.mul(0.75).add(0.25), float(1), smoothstep(0.55, 1, strength)))
    .mul(grain.g.mul(0.6).add(0.6).min(1))
  // Fades with the fog, which is in the ground's color already.
  const clear = smoothstep(fogRange.x, fogRange.y, positionView.z.negate()).oneMinus()
  const cover = (wet ? print : mix(scuff, rubber, paved)).mul(strength).mul(clear).mul(DARKNESS)
  material.colorNode = mix(vec3(1), wet ? vec3(...WATER) : mix(vec3(...SCUFF), vec3(...RUBBER), paved), cover)
  return material
}

// wet: the prints of wet tires, for which lay() is told how wet each one is.
export function createSkidmarks(scene, trucks, { wet = false } = {}) {
  const hold = wet ? DRY_HOLD : HOLD
  const gone = wet ? DRY_GONE : GONE
  const clock = uniform(0)
  const laid = uniform(0)
  const fogRange = uniform(new THREE.Vector2(90, 240))
  const make = (size, fill = 0) => new THREE.BufferAttribute(new Float32Array(POOL * 4 * size).fill(fill), size).setUsage(THREE.DynamicDrawUsage)
  // Across (-1 to 1), meters along, strength, on asphalt. Then when it was laid, and its number.
  const position = make(3)
  const mark = make(4)
  const born = make(2, -999)
  const index = new Uint16Array(POOL * 6)
  for (let i = 0; i < POOL; i++) index.set([0, 1, 2, 2, 1, 3].map((v) => i * 4 + v), i * 6)
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', position)
  geometry.setAttribute('mark', mark)
  geometry.setAttribute('born', born)
  geometry.setIndex(new THREE.BufferAttribute(index, 1))
  const mesh = new THREE.Mesh(geometry, markMaterial(clock, laid, fogRange, { wet, hold, gone }))
  mesh.name = wet ? 'WetTracks' : 'Skidmarks'
  mesh.frustumCulled = false
  mesh.renderOrder = -2 // on the ground: under the water, the dust and everything else see-through
  // Visible until the first update, so its shader compiles behind the loading screen.
  scene.add(mesh)

  // Pieces laid so far. A piece's number, wrapped, is its place in the buffers.
  let count = 0
  let dirtyFrom = Infinity
  let restAt = 0
  const tires = Array.from({ length: trucks }, () => Array.from({ length: 4 }, () => ({ level: 0, edge: null, live: -1, tip: null, before: -1 })))

  // Across the mark at a point, on the ground: { x, z, left, right, along, level, paved, at }. Null where no mark can lie.
  function edgeAt(x, z, y, dx, dz, half, along, level, paved) {
    const sides = []
    for (const side of [-1, 1]) {
      const px = x - dz * half * side
      const pz = z + dx * half * side
      const on = surfaceAt(px, pz, y)
      // Under water, or over a drop beside the tire.
      if (!on || on.y < WATER_LEVEL || Math.abs(on.y - y) > 0.35) return null
      sides.push(px, on.y + LIFT, pz)
    }
    return { x, y, z, sides, along, level, paved, at: clock.value }
  }

  function writeEdge(slot, first, edge, number) {
    for (let k = 0; k < 2; k++) {
      const v = slot * 4 + first + k
      position.setXYZ(v, edge.sides[k * 3], edge.sides[k * 3 + 1], edge.sides[k * 3 + 2])
      mark.setXYZW(v, k * 2 - 1, edge.along, edge.level, edge.paved)
      born.setXY(v, edge.at, number)
    }
  }

  function writePiece(tire, edge) {
    if (tire.live < 0) tire.live = count++
    const slot = tire.live % POOL
    writeEdge(slot, 0, tire.edge, tire.live)
    writeEdge(slot, 2, edge, tire.live)
    tire.tip = edge
    dirtyFrom = Math.min(dirtyFrom, tire.live)
  }

  // A piece is flat, so where the ground folds up under it, it would cut through. Lifts it clear, along with the
  // end of the piece before, which shares its edge.
  function clearGround(tire) {
    const [from, to] = [tire.edge, tire.tip]
    const [a, b] = [from.sides, to.sides]
    let short = 0
    for (const across of [0, 0.5, 1]) {
      for (const t of [0.17, 0.33, 0.5, 0.67, 0.83]) {
        const point = (n) => {
          const start = a[n] + (a[n + 3] - a[n]) * across
          return start + (b[n] + (b[n + 3] - b[n]) * across - start) * t
        }
        const y = point(1)
        const on = surfaceAt(point(0), point(2), y)
        if (on) short = Math.max(short, on.y + LIFT / 2 - y)
      }
    }
    if (short <= 0) return
    for (const edge of [from, to]) {
      edge.sides[1] += short
      edge.sides[4] += short
    }
    if (tire.before >= 0) {
      writeEdge(tire.before % POOL, 2, from, tire.before)
      dirtyFrom = Math.min(dirtyFrom, tire.before)
    }
    writePiece(tire, to)
  }

  // Ends the mark where the tire last touched, thinning out over its last two pieces, as the very last can be tiny.
  function lift(tire) {
    if (tire.edge && tire.before >= 0) {
      const { edge, tip } = tire
      const long = tire.live >= 0 ? Math.hypot(tip.x - edge.x, tip.z - edge.z) / PIECE : 0
      edge.level *= Math.min(0.5, long)
      writeEdge(tire.before % POOL, 2, edge, tire.before)
      dirtyFrom = Math.min(dirtyFrom, tire.before)
    }
    if (tire.live >= 0) {
      writePiece(tire, { ...tire.tip, level: 0 })
      clearGround(tire)
    }
    tire.live = tire.before = -1
    tire.edge = tire.tip = null
    tire.level = 0
  }

  function layTire(dt, tire, contact, target, heading) {
    if (!contact.grounded) return lift(tire)
    tire.level += (target - tire.level) * (1 - Math.exp(-dt / (target > tire.level ? RISE : FALL)))
    if (tire.level < 0.03) {
      if (tire.edge) lift(tire)
      return
    }
    // On a slope the tire touches uphill of the point under its hub.
    const under = surfaceAt(contact.x, contact.z, contact.y)
    if (!under) return lift(tire)
    const x = contact.x - under.nx * RADIUS
    const z = contact.z - under.nz * RADIUS
    const on = surfaceAt(x, z, contact.y)
    // Up on a prop, or hanging over the ground.
    if (!on || Math.abs(on.y - contact.y) > 0.35) return lift(tire)

    const last = tire.edge
    if (!last) {
      tire.edge = edgeAt(x, z, on.y, heading.x, heading.z, HALF_WIDTH, 0, 0, contact.paved ? 1 : 0)
      return
    }
    const gone = Math.hypot(x - last.x, z - last.z)
    if (gone > JUMP) return lift(tire)
    // Too short to have a direction.
    if (gone < 0.05) return
    const dx = (x - last.x) / gone
    const dz = (z - last.z) / gone
    const straight = Math.min(1, Math.abs(dx * heading.x + dz * heading.z) / (Math.hypot(heading.x, heading.z) || 1))
    const half = HALF_WIDTH * straight + HALF_LENGTH * Math.sqrt(1 - straight * straight)
    const pieces = Math.ceil(gone / PIECE)
    for (let k = 1; k <= pieces; k++) {
      const t = k / pieces
      const px = last.x + (x - last.x) * t
      const pz = last.z + (z - last.z) * t
      const level = last.level + (tire.level - last.level) * t
      const paved = last.paved + ((contact.paved ? 1 : 0) - last.paved) * t
      const edge = edgeAt(px, pz, last.y + (on.y - last.y) * t, dx, dz, half, last.along + gone * t, level, paved)
      if (!edge) return lift(tire)
      writePiece(tire, edge)
      // The last one follows the tire until it is long enough.
      if (k < pieces || gone / pieces > PIECE * 0.75) {
        clearGround(tire)
        tire.edge = edge
        tire.before = tire.live
        tire.live = -1
      }
    }
  }

  return {
    mesh,
    // One truck for one frame. contacts: its four wheels, with x, y, z where each touches, grounded, paved and front.
    // brake: the pedal, 0 to 1. levels: how strongly each wheel marks, instead of working it out.
    lay(dt, truck, state) {
      if (dt <= 0) return
      const { front, rear } = state.levels ? {} : markStrength(state)
      state.contacts.forEach((contact, i) => layTire(dt, tires[truck][i], contact, state.levels?.[i] ?? (contact.front ? front : rear), state.heading))
    },
    // Once a frame, after every truck.
    update(dt) {
      if (scene.fog) fogRange.value.set(scene.fog.near, scene.fog.far)
      if (count > dirtyFrom) {
        const pieces = Math.min(count - dirtyFrom, POOL)
        const start = dirtyFrom % POOL
        const head = Math.min(pieces, POOL - start)
        for (const buffer of [position, mark, born]) {
          const each = 4 * buffer.itemSize
          buffer.addUpdateRange(start * each, head * each)
          if (pieces > head) buffer.addUpdateRange(0, (pieces - head) * each)
          buffer.needsUpdate = true
        }
        laid.value = count
        dirtyFrom = Infinity
        restAt = clock.value + gone + 1
      }
      clock.value += dt
      mesh.visible = clock.value < restAt
    },
  }
}

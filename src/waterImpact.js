// The sea giving way where the truck lands in it: a hole punched in the surface, the water heaping up as it closes
// again, and a ring of waves running out. The sheet's cells are 10 m, far too coarse to bend, so a fine patch takes
// the place of a block of them while it lasts. It draws the same water. Nothing is drawn or worked out otherwise.
import * as THREE from 'three/webgpu'
import { abs, attribute, clamp, cos, dot, exp, floor, Fn, length, max, min, positionGeometry, select, sin, smoothstep, uniform, vec2, vec3, vec4 } from 'three/tsl'

// The patch: this many of the sheet's cells either way from its middle, each cut in this many. SPLIT must be a power
// of two, so the vertices on the patch's rim land exactly on the sheet's own.
const CELLS = 3
const SPLIT = 32
// Seconds of world time until the sea is as before, and when it starts to settle for good.
const LIFE = 5.2
const SETTLE = 3.2
// The hole: depth (m) for a hard landing, width, and the seconds until it has filled in and heaps up instead.
const HOLE = 2.13
const HOLE_WIDTH = 2.3
const HOLE_FILLED = 0.5
// The waves running out: height (m), length crest to crest, where they start and how fast they go.
const RING = 0.94
const RING_LENGTH = 3.5
const RING_FROM = 2.6
const RING_SPEED = 5.5
// Meters the rings stray from round.
const UNEVEN = 0.15
// The truck drags the hole along with it for this long, and no further than this.
const DRAG_SECONDS = 0.5
const DRAG_MOST = 7

// Trucks whose waves can run at once, all inside one patch. One that lands closer than EDGE to the rim gets none, unless
// it is the player's: that one moves the patch to itself. A rival further than SEEN from the lens gets none either.
const HITS = 3
const EDGE = 13
const SEEN = 160

// People knocked into the sea: the same in small, and a cheaper sum (round, no trench, no foam). They share the patch,
// and a truck's splash may take it from them.
const BODIES = 6
const BODY_LIFE = 2.8
const BODY_SETTLE = 1.6
const BODY_HOLE = 0.75
const BODY_HOLE_WIDTH = 0.85
const BODY_FILLED = 0.3
// The patch's vertices stand 0.31 m apart, so much shorter waves would break up.
const BODY_RING = 0.27
const BODY_RING_LENGTH = 1.6
const BODY_RING_FROM = 0.9
const BODY_RING_SPEED = 3
const BODY_EDGE = 10
const BODY_SEEN = 90
// Shallower than this it gets no waves. Two landing this close together (m, s) share one, or their holes would add up.
const BODY_DEPTH = 0.3
const BODY_NEAR = 1.5
const BODY_SOON = 0.4

const smooth = THREE.MathUtils.smoothstep

// cell: the sheet's cell size. amountAt(x, z): how much of the swell there is at a spot of the sheet.
export function createWaterImpact(cell, amountAt) {
  const half = CELLS * cell
  const count = CELLS * 2 * SPLIT + 1
  const origin = uniform(new THREE.Vector2())
  // Each hit's hole is a trench from where the truck hit to where it has got to.
  const hits = Array.from({ length: HITS }, () => ({
    age: LIFE,
    deepest: 0,
    highest: 0,
    truck: null,
    from: uniform(new THREE.Vector2()),
    along: uniform(new THREE.Vector2()),
    seed: uniform(0),
    hole: uniform(0),
    ring: uniform(0),
    ringAt: uniform(0),
    ringWide: uniform(1),
    foam: uniform(0),
    foamWide: uniform(1),
  }))
  // spot: where, how deep the hole is and how high the ring. ring: how far out it is and how wide.
  const bodies = Array.from({ length: BODIES }, () => ({
    age: BODY_LIFE,
    deepest: 0,
    highest: 0,
    spot: uniform(new THREE.Vector4()),
    ring: uniform(new THREE.Vector2(0, 1)),
  }))

  const position = new Float32Array(count * count * 3)
  const amounts = new THREE.BufferAttribute(new Float32Array(count * count * 3), 3)
  const index = []
  for (let j = 0; j < count; j++) {
    for (let i = 0; i < count; i++) {
      const n = j * count + i
      position[n * 3] = (i / SPLIT) * cell - half
      position[n * 3 + 2] = (j / SPLIT) * cell - half
      if (i + 1 < count && j + 1 < count) index.push(n, n + count, n + 1, n + 1, n + count, n + count + 1)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(count * count * 3).map((_, i) => (i % 3 === 1 ? 1 : 0)), 3))
  geometry.setAttribute('swellAmounts', amounts)
  geometry.setIndex(index)

  // Meters from the trench, a little uneven. shapeAt() below is the same sum for the camera: keep them in step.
  const distance = (p, { from, along, seed }) => {
    const off = p.sub(from)
    const k = clamp(dot(off, along).div(max(dot(along, along), 0.0001)), 0, 1)
    return length(off.sub(along.mul(k))).add(sin(p.x.mul(0.83).add(seed)).mul(sin(p.y.mul(0.71).sub(seed))).mul(UNEVEN))
  }
  const bodyLift = (p, { spot, ring }) => {
    const d = length(p.sub(spot.xy))
    const q = d.div(BODY_HOLE_WIDTH)
    const r = d.sub(ring.x)
    const s = r.div(ring.y)
    return cos(r.mul((Math.PI * 2) / BODY_RING_LENGTH)).mul(exp(s.mul(s).negate())).mul(spot.w)
      .sub(exp(q.mul(q).negate()).mul(spot.z))
  }
  const lift = (p) => {
    const local = abs(p.sub(origin))
    const rim = smoothstep(half - 9, half - 1, max(local.x, local.y)).oneMinus()
    return hits.map((hit) => {
      const d = distance(p, hit)
      const q = d.div(HOLE_WIDTH)
      const r = d.sub(hit.ringAt)
      const s = r.div(hit.ringWide)
      return cos(r.mul((Math.PI * 2) / RING_LENGTH)).mul(exp(s.mul(s).negate())).mul(hit.ring)
        .sub(exp(q.mul(q).negate()).mul(hit.hole))
    }).concat(bodies.map((body) => bodyLift(p, body))).reduce((sum, one) => sum.add(one)).mul(rim)
  }

  // At a spot of the sea: lift in meters, slope along x and z, and how churned the water is.
  const bend = Fn(([at]) => {
    const p = at.toVar()
    const h = lift(p).toVar()
    const step = 0.3
    const churn = hits.map((hit) => {
      const d = distance(p, hit).div(hit.foamWide)
      return exp(d.mul(d).negate()).mul(hit.foam)
    }).reduce((sum, one) => sum.add(one))
      .add(smoothstep(0.2, 0.75, h).mul(hits.map((hit) => hit.foam).reduce((most, one) => max(most, one))).mul(0.75))
    return vec4(h, lift(p.add(vec2(step, 0))).sub(h).div(step), lift(p.add(vec2(0, step))).sub(h).div(step), churn)
  })

  // For WaterMesh. swellOf(p, amount): the sheet's swell at one of its own vertices.
  const nodes = {
    at: positionGeometry.xz.add(origin),
    // The sheet is flat between its vertices, so the patch follows those triangles and not the true swell:
    // that way its rim meets the sheet without a crack.
    swell: (swellOf) => {
      const corner = min(floor(positionGeometry.xz.div(cell)), CELLS - 1)
      const f = positionGeometry.xz.div(cell).sub(corner)
      const base = corner.mul(cell).add(origin)
      const lower = f.x.add(f.y).lessThanEqual(1)
      const share = select(lower, vec3(f.x.add(f.y).oneMinus(), f.x, f.y), vec3(f.x.add(f.y).sub(1), f.y.oneMinus(), f.x.oneMinus()))
      const amount = attribute('swellAmounts', 'vec3')
      return swellOf(base.add(select(lower, vec2(0), vec2(cell))), amount.x).mul(share.x)
        .add(swellOf(base.add(vec2(cell, 0)), amount.y).mul(share.y))
        .add(swellOf(base.add(vec2(0, cell)), amount.z).mul(share.z))
    },
    impact: bend(positionGeometry.xz.add(origin)),
  }

  let sheet = null
  let patch = null
  let level = 0
  let cut = null
  // The sheet's own triangles under the patch, folded away or put back.
  function setSheet(open) {
    const { index: list, first, across } = sheet
    const i0 = first((open ? origin.value.x : cut.x) - half)
    const j0 = first((open ? origin.value.y : cut.y) - half)
    const n = across
    for (let j = j0; j < j0 + CELLS * 2; j++) {
      for (let i = i0; i < i0 + CELLS * 2; i++) {
        const v = j * n + i
        const a = (j * (n - 1) + i) * 6
        list.array.set(open ? [v, v, v, v, v, v] : [v, v + n, v + 1, v + 1, v + n, v + n + 1], a)
      }
    }
    list.needsUpdate = true
    cut = open ? origin.value.clone() : null
  }

  const truckLive = () => hits.some((hit) => hit.age < LIFE)
  const live = () => truckLive() || bodies.some((body) => body.age < BODY_LIFE)

  function close() {
    if (cut) setSheet(false)
    patch.visible = false
  }

  function pose(hit) {
    const { age } = hit
    const settle = 1 - smooth(age, SETTLE, LIFE)
    // Punched open at once, filled in, heaped up, and rocking to rest.
    hit.hole.value = hit.deepest * (1 - Math.exp(-age / 0.05)) * Math.cos((age * Math.PI) / 2 / HOLE_FILLED) * Math.exp(-age / 0.75) * settle
    hit.ring.value = hit.highest * (1 - Math.exp(-age / 0.09)) * Math.exp(-age / 2.2) * settle
    hit.ringAt.value = RING_FROM + RING_SPEED * age
    // Longer and longer behind the first one: ring after ring, as round a drop.
    hit.ringWide.value = 2 + 3 * age
    hit.foam.value = 0.85 * Math.min(1, age / 0.08) * (1 - smooth(age, 0.15, 1.5))
    hit.foamWide.value = 2.6 + 2.6 * (1 - Math.exp(-age * 1.6))
  }

  function poseBody(body) {
    const { age } = body
    const settle = 1 - smooth(age, BODY_SETTLE, BODY_LIFE)
    body.spot.value.z = body.deepest * (1 - Math.exp(-age / 0.04)) * Math.cos((age * Math.PI) / 2 / BODY_FILLED) * Math.exp(-age / 0.45) * settle
    body.spot.value.w = body.highest * (1 - Math.exp(-age / 0.07)) * Math.exp(-age / 1.3) * settle
    body.ring.value.set(BODY_RING_FROM + BODY_RING_SPEED * age, 0.9 + 1.4 * age)
  }

  // All still at once, before the patch goes elsewhere.
  function clear() {
    for (const hit of hits) {
      hit.age = LIFE
      pose(hit)
    }
    for (const body of bodies) {
      body.age = BODY_LIFE
      poseBody(body)
    }
  }

  // How far from the patch's middle, the longer way.
  const fromMiddle = (x, z) => Math.max(Math.abs(x - origin.value.x), Math.abs(z - origin.value.y))

  // Puts the patch round a spot of the sheet.
  function open(at) {
    if (cut) setSheet(false)
    const middle = (n) => THREE.MathUtils.clamp(Math.round(n / cell) * cell, -sheet.reach + half, sheet.reach - half)
    origin.value.set(middle(at.x), middle(at.z))
    const side = CELLS * 2 + 1
    const grid = []
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) grid.push(amountAt(origin.value.x - half + i * cell, origin.value.y - half + j * cell))
    for (let j = 0; j < count; j++) {
      for (let i = 0; i < count; i++) {
        const ci = Math.min(Math.floor(i / SPLIT), CELLS * 2 - 1)
        const cj = Math.min(Math.floor(j / SPLIT), CELLS * 2 - 1)
        const c = cj * side + ci
        const lower = i / SPLIT - ci + (j / SPLIT - cj) <= 1
        amounts.setXYZ(j * count + i, grid[lower ? c : c + side + 1], grid[c + 1], grid[c + side])
      }
    }
    amounts.needsUpdate = true
    setSheet(true)
    patch.position.y = level
  }

  return {
    geometry,
    nodes,
    // The same waves for the surface seen from below (underwater.js), and the middle of the patch.
    bend,
    middle: origin.value,
    // index: the sheet's. first(x): which of its lines runs through x. across: its vertices a row.
    connect(options) {
      ({ sheet, patch, level } = options)
    },
    // at: where a truck hit. v: its velocity. depth: meters of water there. truck: its position, followed as it goes.
    // lens: where the camera is, for a rival's; null for the player's truck, which always gets its waves.
    hit(at, v, depth, truck, lens = null) {
      if (lens && Math.hypot(at.x - lens.x, at.z - lens.z) > SEEN) return
      if (!live()) open(at)
      else if (fromMiddle(at.x, at.z) > half - EDGE) {
        if (lens && truckLive()) return
        clear()
        open(at)
      }
      const hit = hits.reduce((oldest, one) => (one.age > oldest.age ? one : oldest))
      hit.from.value.set(at.x, at.z)
      hit.along.value.set(0, 0)
      hit.seed.value = Math.random() * 6
      hit.truck = truck
      const size = Math.min(1.35, Math.max(0.55, Math.hypot(v.x, v.y, v.z) / 20))
      // Never down to the bed in the shallows.
      hit.deepest = Math.min(HOLE * size, Math.max(0, depth) * 0.6)
      hit.highest = Math.min(RING * size, Math.max(0, depth) * 0.35)
      hit.age = 0
      pose(hit)
    },
    // A person falling in at x, z. speed: how hard (m/s). lens: where the camera is.
    // Returns whether the water moves for them; if not, the caller shows it some other way.
    hitBody(x, z, speed, depth, lens) {
      if (depth < BODY_DEPTH || Math.hypot(x - lens.x, z - lens.z) > BODY_SEEN) return false
      if (!live()) open({ x, z })
      else if (fromMiddle(x, z) > half - BODY_EDGE) return false
      if (bodies.some(({ age, spot }) => age < BODY_SOON && Math.hypot(x - spot.value.x, z - spot.value.y) < BODY_NEAR)) return true
      // One still running high would vanish in one frame.
      const body = bodies.reduce((oldest, one) => (one.age > oldest.age ? one : oldest))
      if (body.age < BODY_SETTLE) return false
      const size = Math.min(1.3, Math.max(0.6, speed / 9))
      body.deepest = Math.min(BODY_HOLE * size, depth * 0.6)
      body.highest = Math.min(BODY_RING * size, depth * 0.35)
      body.spot.value.set(x, z, 0, 0)
      body.age = 0
      poseBody(body)
      return true
    },
    // dt: world time. Before anything asks shapeAt(), or the lens is a frame behind the wave.
    update(dt) {
      for (const hit of hits) {
        if (hit.age >= LIFE) continue
        hit.age = Math.min(LIFE, hit.age + dt)
        if (hit.age < DRAG_SECONDS) hit.along.value.set(hit.truck.x - hit.from.value.x, hit.truck.z - hit.from.value.y).clampLength(0, DRAG_MOST)
        pose(hit)
      }
      for (const body of bodies) {
        if (body.age >= BODY_LIFE) continue
        body.age = Math.min(BODY_LIFE, body.age + dt)
        poseBody(body)
      }
      // Visible until now, so the loading screen built its shader.
      if (!live() && (cut || patch.visible)) close()
    },
    // on: false while the lens is under water, where this side isn't seen.
    show(on) {
      if (!live()) return
      patch.visible = on
      if (on) patch.follow(sheet.water)
    },
    get live() { return live() },
    // Meters the water stands over the swell there right now.
    shapeAt(x, z) {
      const edge = fromMiddle(x, z)
      if (edge >= half || !live()) return 0
      let sum = 0
      for (const { age, from, along, seed, ringAt, ringWide, ring, hole } of hits) {
        if (age >= LIFE) continue
        const ox = x - from.value.x
        const oz = z - from.value.y
        const { x: ax, y: az } = along.value
        const k = Math.min(1, Math.max(0, (ox * ax + oz * az) / Math.max(ax * ax + az * az, 0.0001)))
        const d = Math.hypot(ox - ax * k, oz - az * k) + Math.sin(x * 0.83 + seed.value) * Math.sin(z * 0.71 - seed.value) * UNEVEN
        const r = d - ringAt.value
        sum += Math.cos((r * Math.PI * 2) / RING_LENGTH) * Math.exp(-((r / ringWide.value) ** 2)) * ring.value
          - Math.exp(-((d / HOLE_WIDTH) ** 2)) * hole.value
      }
      for (const { age, spot: { value: at }, ring: { value: ring } } of bodies) {
        if (age >= BODY_LIFE) continue
        const d = Math.hypot(x - at.x, z - at.y)
        const r = d - ring.x
        sum += Math.cos((r * Math.PI * 2) / BODY_RING_LENGTH) * Math.exp(-((r / ring.y) ** 2)) * at.w
          - Math.exp(-((d / BODY_HOLE_WIDTH) ** 2)) * at.z
      }
      return sum * (1 - smooth(edge, half - 9, half - 1))
    },
  }
}

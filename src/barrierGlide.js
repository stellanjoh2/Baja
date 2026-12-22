// Trucks slide along the orange and white roadside barriers like stock cars along the wall.
// It is made to feel good, not to be exact. There is no solid wall: that caught the truck on the
// blocks or tipped it over. A truck that reaches the face loses only its speed into it, its nose is
// eased along the wall, and nothing ever rolls it. A really hard, square hit hops over.
import { roadBarrierFaces } from './roadBarriers.js'
import { clamp } from './track/math.js'

// Corners of the visible truck, seen from above.
const HALF_W = 1.2
const NOSE = 2.35
const TAIL = -2.35
const CORNERS = [[HALF_W, NOSE], [-HALF_W, NOSE], [HALF_W, TAIL], [-HALF_W, TAIL]]
// Speed straight into the wall (m/s) that takes the truck over: 85 km/h head on, 130 km/h at 40°.
export const OVER_SPEED = 23.5
const OVER_HOP = 6.2
const OVER_KEEP = 0.75
// A truck that ended up behind the wall hops back when it drives at it, so it is never shut out.
const BACK_HOP = 4.5
// How far behind the face the blocks still reach, with some room, and how high the wheels must be to
// clear them.
const DEPTH = 1.6
const CLEAR_HEIGHT = 1
// Already sliding, a crest that lifts the truck does not let it slip over.
const HELD_HEIGHT = 2.2
// Breaks in the contact shorter than this (s) are still the same scrape.
const SCRAPE_HOLD = 0.3
// How hard a scrape is, 0 to 1, for the sparks: the push against the wall (m/s²), averaged over about
// 1 / GRIND_RATE seconds, and how much of it counts in full.
const GRIND_RATE = 4
const GRIND_FULL = 45
// This close to the face, a truck between two touches is still scraping (m).
const GRIND_NEAR = 0.3
// How fast (m/s per m) an overlap is pushed out, and at most.
const PUSH = 7
const PUSH_MAX = 2.5
// Turning along the wall: rad/s per rad off, the most, and how quickly it gets there.
const TURN = 7
const TURN_MAX = 2.6
const TURN_RATE = 20
// Aims a touch away from the wall, so letting go of the steering peels the truck off it.
const TURN_AWAY = 0.03
// Speed lost while scraping, m/s². Enough to want off the wall.
const SCRAPE_DRAG = 1.6
// The most a scrape may cost with the pedal down. Tires steered into the wall scrub off far more.
const SCRAPE_MOST = 3
// Share of the speed into the wall that carries on along it instead of being lost.
const REDIRECT = 0.3

export function createBarrierGlide() {
  const faces = roadBarrierFaces().map((points) => {
    const x = points.reduce((sum, p) => sum + p.x, 0) / points.length
    const z = points.reduce((sum, p) => sum + p.z, 0) / points.length
    return { points, x, z, r: Math.max(...points.map((p) => Math.hypot(p.x - x, p.z - z))) + 4 }
  })
  const states = new WeakMap()

  // The spot on the face beside (x, z), or null past either end. d is how far in front of it.
  function beside(points, x, z) {
    let best = null
    let near = Infinity
    for (const p of points) {
      const d = (x - p.x) ** 2 + (z - p.z) ** 2
      if (d < near) {
        near = d
        best = p
      }
    }
    const along = (x - best.x) * best.tx + (z - best.z) * best.tz
    if (Math.abs(along) > 1) return null
    return { p: best, d: (x - best.x) * best.nx + (z - best.z) * best.nz }
  }

  function stepBody(body, dt, driving) {
    let state = states.get(body)
    if (!state) states.set(body, (state = { scraping: 0, hopping: false, behind: false, slide: 0, grind: 0, face: null, touch: null }))
    state.touch = null
    const pos = body.translation()
    let face = null
    let middle = null
    for (const f of faces) {
      if (Math.hypot(pos.x - f.x, pos.z - f.z) > f.r) continue
      const at = beside(f.points, pos.x, pos.z)
      if (at && (!middle || Math.abs(at.d) < Math.abs(middle.d))) {
        face = f
        middle = at
      }
    }
    if (face !== state.face) {
      state.face = face
      state.scraping = 0
      state.hopping = state.behind = false
    }
    // Alongside no wall. A nose already past the end is picked up when the middle gets there.
    if (!face) return state
    state.scraping = Math.max(0, state.scraping - dt)
    const q = body.rotation()
    const rx = 1 - 2 * (q.y * q.y + q.z * q.z)
    const rz = 2 * (q.x * q.z - q.w * q.y)
    const hx = 2 * (q.x * q.z + q.w * q.y)
    const hz = 1 - 2 * (q.x * q.x + q.y * q.y)
    let near = null
    let front = -Infinity
    for (const [side, along] of CORNERS) {
      const x = pos.x + rx * side + hx * along
      const z = pos.z + rz * side + hz * along
      const at = beside(face.points, x, z)
      if (at) front = Math.max(front, at.d)
      if (at && (!near || at.d < near.d)) near = { ...at, x, z }
    }
    state.grind = state.scraping ? state.grind * Math.exp(-dt * GRIND_RATE) : 0
    const hit = near && near.d < 0 ? near : null
    if (!hit) {
      if (state.scraping && near && near.d < GRIND_NEAR) {
        const v = body.linvel()
        state.touch = { x: near.x, y: pos.y + 0.8, z: near.z, nx: near.p.nx, nz: near.p.nz, vx: v.x, vz: v.z, into: 0, grind: state.grind, first: false, over: false }
      }
      state.hopping = state.behind = false
      return state
    }
    // Landed on the far side.
    if (front < -DEPTH) state.hopping = false
    if (middle.d < -DEPTH / 2) state.behind = true
    if (pos.y - hit.p.y > (state.scraping ? HELD_HEIGHT : CLEAR_HEIGHT) || state.hopping) {
      state.scraping = 0
      return state
    }

    const { p } = hit
    const v = body.linvel()
    const into = -(v.x * p.nx + v.z * p.nz)
    if (state.behind) {
      if (into < -2 && front > -DEPTH) {
        state.hopping = true
        body.setLinvel({ x: v.x, y: Math.max(v.y, BACK_HOP), z: v.z }, true)
      }
      return state
    }
    if (into > OVER_SPEED) {
      state.hopping = true
      const lost = into * (1 - OVER_KEEP)
      body.setLinvel({ x: v.x + p.nx * lost, y: Math.max(v.y, OVER_HOP), z: v.z + p.nz * lost }, true)
      state.touch = { x: hit.x, y: pos.y + 0.8, z: hit.z, nx: p.nx, nz: p.nz, vx: v.x, vz: v.z, into, grind: 1, first: true, over: true }
      return state
    }

    // Lose the speed into the wall, and be nudged out of any overlap.
    const out = Math.max(-into, Math.min(-hit.d * PUSH, PUSH_MAX))
    const slide = v.x * p.tx + v.z * p.tz
    let speed = Math.max(0, Math.abs(slide) - SCRAPE_DRAG * dt)
    speed = Math.min(Math.hypot(v.x, v.z), speed + Math.max(0, into) * REDIRECT)
    if (state.scraping && driving && slide * state.slide > 0) speed = Math.max(speed, Math.abs(state.slide) - SCRAPE_MOST * dt)
    const kept = Math.sign(slide) * speed
    state.slide = kept
    body.setLinvel({ x: p.tx * kept + p.nx * out, y: v.y, z: p.tz * kept + p.nz * out }, true)

    // Whichever way along the wall the nose is closest to.
    const dir = hx * p.tx + hz * p.tz >= 0 ? 1 : -1
    const ax = p.tx * dir + p.nx * TURN_AWAY
    const az = p.tz * dir + p.nz * TURN_AWAY
    const off = Math.atan2(ax * hz - az * hx, ax * hx + az * hz)
    // Slower when crawling, so a truck nosed into the wall is turned out of it gently.
    const most = TURN_MAX * clamp(Math.abs(slide) / 10, 0.5, 1)
    const w = body.angvel()
    const turn = clamp(off * TURN, -most, most)
    body.setAngvel({ x: w.x, y: w.y + (turn - w.y) * (1 - Math.exp(-dt * TURN_RATE)), z: w.z }, true)

    const pushed = Math.max(0, into)
    state.grind = Math.min(1, state.grind + (pushed * GRIND_RATE) / GRIND_FULL)
    state.touch = { x: hit.x, y: pos.y + 0.8, z: hit.z, nx: p.nx, nz: p.nz, vx: p.tx * kept, vz: p.tz * kept, into: pushed, grind: state.grind, first: !state.scraping, over: false }
    state.scraping = SCRAPE_HOLD
    return state
  }

  return {
    // Before world.step. driving(who) says if that truck is on the throttle and off the brakes. touched(who, touch) is called for each truck on a wall: where, how fast it slides
    // (vx, vz), how fast it came in (into, m/s), how hard it grinds (0 to 1), and whether it just got there (first).
    step(bodies, dt, driving, touched) {
      for (let i = 0; i < bodies.length; i++) {
        const { touch } = stepBody(bodies[i], dt, driving(i))
        if (touch && touched) touched(i, touch)
      }
    },
  }
}

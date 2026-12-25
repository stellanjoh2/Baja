// A driver's head on a loose neck: thrown outward in turns, forward under braking and in crashes, down on landings, and
// light in the air. Only what is seen from outside: the driver's-view camera has its own head (cameras/fps.js).
// Plain numbers in the truck's frame, so scripts/head-sway.test.mjs can run it: x to his left, y up, z ahead.

const GRAVITY = 9.81
// Lean in radians for every m/s2 he feels, once the head has settled. This is the strength of it all.
const LEAN = 0.024
// How much of an up or down push becomes a nod, next to what a push ahead does.
const NOD = 0.55
// Lift in meters for every m/s2.
const BOB = 0.0035
// How fast it swings, and how soon that dies out (1 would not swing at all).
const LEAN_OMEGA = 7.5
const LEAN_ZETA = 0.36
const BOB_OMEGA = 13
const BOB_ZETA = 0.34
// The most it goes: radians, and meters. The headrest is right behind the helmet and the seat's wings beside it, so there
// is little room back, and a lean to the side also comes forward. scripts/race-driver.test.mjs checks the neck and the roof.
export const SWAY = { side: 0.26, ahead: 0.36, back: 0.05, sideAhead: 0.5, up: 0.03, down: 0.03 }
// The hardest single knock counted, in m/s.
const MOST_KNOCK = 9
// And the fastest the head goes, in rad/s and m/s, or a hard landing would snap it down within a frame.
const LEAN_RATE = 3.6
const BOB_RATE = 0.6
const STEP = 1 / 60

const soft = (v, most) => most * Math.tanh(v / most)
const limit = (v, most) => Math.max(-most, Math.min(most, v))

export function createSway() {
  // Angles (toward his left, and forward) and lift, each with its speed.
  const s = { side: 0, sideV: 0, ahead: 0, aheadV: 0, lift: 0, liftV: 0 }
  // What to draw.
  const out = { side: 0, ahead: 0, lift: 0 }

  function reset() {
    for (const key in s) s[key] = 0
    out.side = out.ahead = out.lift = 0
  }

  // dv: how the truck's velocity changed over this dt. up: the world's up. Both in the truck's frame.
  function update(dt, dv, up) {
    // The push he feels, as a change of speed: against the truck's own, plus gravity, less what sitting still feels like.
    const x = limit(-dv.x, MOST_KNOCK) - GRAVITY * up.x * dt
    const y = limit(-dv.y, MOST_KNOCK) + GRAVITY * (1 - up.y) * dt
    const z = limit(-dv.z, MOST_KNOCK) - GRAVITY * up.z * dt
    const n = Math.max(1, Math.ceil(dt / STEP - 1e-6))
    const h = dt / n
    const lean = LEAN * LEAN_OMEGA * LEAN_OMEGA / n
    const bob = BOB * BOB_OMEGA * BOB_OMEGA / n
    for (let i = 0; i < n; i++) {
      s.sideV += x * lean - (LEAN_OMEGA * LEAN_OMEGA * s.side + 2 * LEAN_ZETA * LEAN_OMEGA * s.sideV) * h
      s.aheadV += (z - y * NOD) * lean - (LEAN_OMEGA * LEAN_OMEGA * s.ahead + 2 * LEAN_ZETA * LEAN_OMEGA * s.aheadV) * h
      s.liftV += y * bob - (BOB_OMEGA * BOB_OMEGA * s.lift + 2 * BOB_ZETA * BOB_OMEGA * s.liftV) * h
      s.sideV = limit(s.sideV, LEAN_RATE)
      s.aheadV = limit(s.aheadV, LEAN_RATE)
      s.liftV = limit(s.liftV, BOB_RATE)
      s.side += s.sideV * h
      s.ahead += s.aheadV * h
      s.lift += s.liftV * h
    }
    out.side = soft(s.side, SWAY.side)
    out.ahead = soft(s.ahead, s.ahead > 0 ? SWAY.ahead : SWAY.back) + Math.abs(out.side) * SWAY.sideAhead
    out.lift = soft(s.lift, s.lift > 0 ? SWAY.up : SWAY.down)
    return out
  }

  return { out, update, reset }
}

// The bursts for nitro rewards. For the big one a black hole snaps open in the middle of the screen, sucks the picture in,
// and blows out as a cyan wave past every edge. Part of the last full-screen pass in grade.js, so it adds no pass
// of its own, and both halves are skipped while nothing is going on.
import { atan, exp, float, Fn, If, mix, screenSize, sin, smoothstep, uniform, vec2, vec3 } from 'three/tsl'

// Seconds: the whole burst, how long the hole takes to open, when the wave leaves it, and when the hole is shut.
const LIFE = 1.2
const OPEN = 0.13
const BLAST = 0.16
const SHUT = 0.42
// The boost's blue grade (acid in grade.js) comes in with the wave and outlasts it: how much of a full boost's,
// and the seconds it takes to arrive, starts to fade, and is gone.
const TINT = 0.9
const TINT_IN = 0.14
const TINT_FADE = 0.7
const TINT_END = 2.2
// The small wave for the lesser rewards: no hole, just the first flash of a boost running out over the screen.
// Seconds to cross it and to be gone, its light, its share of the blue grade, and when that is gone.
const PULSE = { run: 0.7, life: 0.75, light: 0.55, tint: 0.55, end: 0.9 }
// The hole's radius and how far the wave runs. 1 is the corner of the screen.
const HOLE = 0.3
const REACH = 1.1
// Seconds the black hole's wave takes to get there. Both waves shoot out and glide to a stop at the edges.
const RUN = 0.95
// Linear light would be tone mapped, but this is painted on the finished picture: plain screen colours.
const CYAN = [0.05, 0.86, 1]
const DEEP = [0, 0.26, 0.85]
const HOT = [0.62, 0.98, 1]
const GLOW = [0, 0.39, 0.7]
// What the wave leaves of the picture behind it. Cyan light alone turns our orange sand pink, so the warm
// colors have to go.
const FILTER = [0.02, 0.5, 0.85]

const clamp01 = (x) => Math.min(1, Math.max(0, x))
const ease = (x) => 1 - (1 - clamp01(x)) ** 3

export function createNitroPortal() {
  const u = {
    // 0 while idle.
    on: uniform(0),
    time: uniform(0),
    hole: uniform(0),
    front: uniform(0),
    // Light in the wave, light round the hole, and how far the picture bends.
    wave: uniform(0),
    ring: uniform(0),
    bend: uniform(0),
  }
  let age = Infinity
  let power = 0
  let tint = 0
  let small = false

  // From the middle: distance (1 at the corners, round on any screen) and the direction in uv.
  const polar = (at) => {
    const wide = vec2(screenSize.x.div(screenSize.y), 1)
    const p = at.sub(0.5).mul(wide)
    const r = p.length().max(0.0001)
    return { p, d: r.div(wide.length().mul(0.5)), out: p.div(r).div(wide) }
  }

  // Where to read the picture from. The hole pulls it in and twists it; the wave's edge kicks it outward.
  const warp = Fn(([at]) => {
    const to = at.toVar()
    If(u.on.greaterThan(0), () => {
      const { d, out } = polar(at)
      const side = vec2(out.y.negate(), out.x)
      const pull = exp(d.mul(-3)).mul(smoothstep(float(0), float(0.22), d)).mul(u.ring).mul(0.2)
      const x = u.front.sub(d).div(0.13)
      const kick = exp(x.mul(x).negate()).mul(u.wave).mul(-0.1)
      to.addAssign(out.mul(pull.add(kick)).add(side.mul(pull).mul(0.9)).mul(u.bend))
      to.assign(to.clamp(0.001, 0.999))
    })
    return to
  })

  // Paints the hole and the wave over the finished picture (0 to 1).
  const paint = Fn(([rgb, at]) => {
    const c = rgb.toVar()
    If(u.on.greaterThan(0), () => {
      const { p, d } = polar(at)
      const around = atan(p.y, p.x)
      const t = u.time
      // Plasma: three swirls of whole turns, so they meet behind the back.
      const n = sin(around.mul(3).add(d.mul(11)).sub(t.mul(9))).mul(0.5)
        .add(sin(around.mul(7).sub(d.mul(19)).add(t.mul(15))).mul(0.3))
        .add(sin(around.mul(16).add(d.mul(34)).sub(t.mul(24))).mul(0.2))
      // How far behind the wave's ragged edge: positive once it has passed.
      const x = u.front.add(n.mul(0.045)).sub(d)
      // The picture darkens just ahead of the wave, which makes the edge hit harder.
      const ahead = x.add(0.07).div(0.08)
      c.mulAssign(float(1).sub(exp(ahead.mul(ahead).negate()).mul(u.wave).mul(0.55)))
      const edge = x.div(0.02)
      const rim = exp(edge.mul(edge).negate())
      const body = smoothstep(float(0), float(0.05), x).mul(exp(x.max(0).mul(-1))).mul(n.mul(0.4).add(0.72))
      // The hole: near black inside, with a burning ring round it.
      const h = u.hole.mul(n.mul(0.05).add(1))
      c.mulAssign(float(1).sub(float(1).sub(smoothstep(h.mul(0.75), h.add(0.001), d)).mul(u.ring).clamp(0, 1).mul(0.94)))
      const q = d.sub(h).div(0.016)
      const halo = exp(d.sub(h).max(0).mul(-9)).mul(smoothstep(h.mul(0.8), h.add(0.001), d))
      const cover = body.mul(u.wave).add(halo.mul(u.ring).mul(0.8)).clamp(0, 1)
      const luma = c.dot(vec3(0.2126, 0.7152, 0.0722)).toVar()
      // The rim too, and at full: a faint wave has too little light of its own to hide the sand.
      c.mulAssign(mix(vec3(1), vec3(...FILTER), cover.max(rim.mul(u.wave.mul(2).min(1))).mul(1.5).min(1)))
      // Added, not screened, and mostly where the picture is bright: the road blazes cyan and its shadows stay
      // black, like the boost's light in grade.js. The rim throws a glow to both sides.
      c.addAssign(mix(vec3(...DEEP), vec3(...CYAN), n.mul(0.5).add(0.6).clamp(0, 1)).mul(cover).mul(luma.mul(1.15).add(0.12)))
      c.addAssign(vec3(...HOT).mul(rim.mul(u.wave).add(exp(q.mul(q).negate()).mul(u.ring))).mul(1.3))
      c.addAssign(vec3(...GLOW).mul(exp(x.abs().div(-0.07)).mul(u.wave)))
      c.assign(c.clamp(0, 1))
    })
    return c
  })

  function posePulse(s) {
    const left = 1 - clamp01((s - 0.12) / (PULSE.end - 0.12))
    tint = PULSE.tint * power * clamp01(s / 0.07) * left * left
    const live = s < PULSE.life
    u.on.value = live ? 1 : 0
    if (!live) return
    const run = clamp01(s / PULSE.run)
    const fade = 1 - clamp01((s - 0.1) / (PULSE.life - 0.1))
    u.time.value = s
    u.hole.value = 0
    u.ring.value = 0
    u.front.value = REACH * ease(run)
    u.wave.value = PULSE.light * power * clamp01(s / 0.05) * fade
  }

  // The burst at `s` seconds. Everything per frame is worked out here, once, instead of for every pixel.
  function pose(s) {
    if (small) return posePulse(s)
    const left = 1 - clamp01((s - TINT_FADE) / (TINT_END - TINT_FADE))
    tint = TINT * power * clamp01((s - BLAST) / TINT_IN) * left * left * (3 - 2 * left)
    const live = s < LIFE
    u.on.value = live ? 1 : 0
    if (!live) return
    const shut = clamp01((s - BLAST) / (SHUT - BLAST))
    // The cyan the wave leaves behind drains away as it slows down.
    const run = clamp01((s - BLAST) / RUN)
    const fade = 1 - clamp01((s - 0.35) / (LIFE - 0.35))
    u.time.value = s
    u.hole.value = HOLE * (0.6 + 0.4 * power) * ease(s / OPEN) * (1 - shut * shut)
    u.ring.value = clamp01(s / 0.05) * (1 - shut) * power
    u.front.value = s < BLAST ? -1 : 0.06 + REACH * ease(run)
    u.wave.value = s < BLAST ? 0 : fade ** 1.5 * power
  }

  return {
    warp,
    paint,
    // How much of the boost's blue grade to show, 0 to 1. For setNitro in grade.js.
    get tint() {
      return tint
    },
    // strength: 0 to 1. bend: 0 leaves the picture still, for reduced camera motion.
    fire(strength = 1, bend = 1) {
      age = 0
      small = false
      power = strength
      u.bend.value = bend
    },
    // The small wave. It never cuts a black hole short.
    pulse(strength = 1, bend = 1) {
      if (!small && age < LIFE) return
      age = 0
      small = true
      power = strength
      u.bend.value = bend
    },
    // Every frame. show: false hides it without stopping its clock.
    update(dt, show) {
      age += dt
      pose(show ? age : Infinity)
    },
    // Dev: hold it at one moment.
    pose(s, strength = 1, pulse = false) {
      small = pulse
      power = strength
      u.bend.value = 1
      pose(s)
    },
  }
}

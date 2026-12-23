// The lens under water: the picture bends like liquid, its colors split, daylight falls in from above, and it
// goes dark at the end. Part of the last full-screen pass in grade.js, like nitroPortal.js, and skipped while dry.
import { atan, cos, float, Fn, If, mix, screenSize, screenUV, sin, smoothstep, uniform, vec2, vec3 } from 'three/tsl'

// How far the picture bends (share of the screen), and how much further red and blue go.
const BEND = 0.0085
const SPLIT = 0.45
// What water leaves of red, green and blue, and the light it adds.
const FILTER = [0.66, 0.9, 1]
const GLOW = [0, 0.035, 0.05]
const RAYS = [0.2, 0.62, 0.62]
// The bent and split picture reads one time instead of the eleven of the nitro streaks, whose sum lifts it by this.
const LIFT = 1.1

export function createUnderwaterLens() {
  const u = {
    // 0 while dry: the bend, in shares of BEND. Over 1 while water runs over the glass.
    bend: uniform(0),
    // Water running down the glass, on top of the slow swaying.
    run: uniform(0),
    // Color and rays: 1 under the surface.
    under: uniform(0),
    dark: uniform(0),
    time: uniform(0),
  }

  const offset = Fn(([at]) => {
    const t = u.time
    const wide = screenSize.x.div(screenSize.y)
    const x = at.x.mul(wide).toVar()
    const y = screenUV.y.toVar()
    // Each wave is bent by another, so no straight ripples show.
    const a = sin(y.mul(7).add(t.mul(1.5))).add(x.mul(5)).toVar()
    const b = cos(x.mul(6).sub(t.mul(1.2))).add(y.mul(8)).toVar()
    const slow = vec2(sin(b.mul(1.7).add(t)).add(sin(a.mul(3.1).sub(t.mul(1.9))).mul(0.45)),
      cos(a.mul(1.5).sub(t.mul(0.8))).add(cos(b.mul(3.3).add(t.mul(2.2))).mul(0.45)))
    // Sheets sliding down: long in y, narrow in x.
    const sheet = sin(x.mul(26).add(sin(y.mul(5).sub(t.mul(6))).mul(2.4))).mul(sin(y.mul(9).sub(t.mul(11)).add(x.mul(9))))
    const fast = vec2(sheet, sheet.mul(0.5).add(sin(y.mul(17).sub(t.mul(14)).add(x.mul(6))).mul(0.6)))
    return slow.add(fast.mul(u.run)).mul(u.bend).mul(BEND).div(vec2(wide, 1))
  })

  // frame: the picture. at: where to read it, before any bend.
  const read = Fn(([frame, at]) => {
    const off = offset(at).toVar()
    // Pulled in a little, so the bend rarely reaches past the edge.
    const mid = at.sub(0.5).mul(float(1).sub(u.bend.min(1).mul(0.03))).add(0.5).toVar()
    const tap = (k) => frame.sample(mid.add(off.mul(k)).clamp(0.001, 0.999))
    return vec3(tap(1 + SPLIT).r, tap(1).g, tap(1 - SPLIT).b).mul(LIFT)
  })

  const paint = Fn(([rgb]) => {
    const c = rgb.toVar()
    If(u.under.greaterThan(0), () => {
      const t = u.time
      const p = screenUV.sub(vec2(0.5, 0)).mul(vec2(screenSize.x.div(screenSize.y), 1)).toVar()
      // Shafts fanning out from the sun, well over the top of the picture.
      const turn = atan(p.x.add(0.25), p.y.add(0.55)).toVar()
      const shaft = sin(turn.mul(19).add(t.mul(0.5))).mul(0.5).add(0.5)
        .mul(sin(turn.mul(33).sub(t.mul(0.8))).mul(0.5).add(0.5)).toVar()
      const rays = shaft.mul(shaft).add(0.12).mul(smoothstep(float(0.95), float(0), p.y))
      const edge = smoothstep(float(0.3), float(0.95), screenUV.sub(0.5).length())
      const wet = c.mul(vec3(...FILTER)).add(vec3(...GLOW)).add(vec3(...RAYS).mul(rays).mul(0.5)).mul(float(1).sub(edge.mul(0.6)))
      c.assign(mix(c, wet, u.under))
      c.mulAssign(float(1).sub(u.dark))
    })
    return c.clamp(0, 1)
  })

  return {
    u,
    read,
    paint,
    // Every frame. dt: real seconds.
    set(dt, { bend = 0, run = 0, under = 0, dark = 0 }) {
      u.time.value = bend > 0 ? u.time.value + dt : 0
      u.bend.value = bend
      u.run.value = run
      u.under.value = under
      u.dark.value = dark
    },
  }
}

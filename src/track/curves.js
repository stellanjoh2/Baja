// Curve tools that buildLine (centerline.js) draws the lap with.
import { clamp, lerp, lerpT } from './math.js'

export function basePoint(t) {
  const angle = t * Math.PI * 2 - Math.PI / 2
  return {
    t,
    x: Math.cos(angle) * 150 + Math.sin(angle * 2) * 16,
    z: Math.sin(angle) * 100 + Math.sin(angle * 3) * 10,
  }
}

export function centripetal(p0, p1, p2, p3, samples) {
  const span = (pi, pj, ti) => Math.hypot(pj.x - pi.x, pj.z - pi.z) ** 0.5 + ti
  const mix = (a, b, t) => ({ x: lerp(a.x, b.x, t), z: lerp(a.z, b.z, t) })
  const t0 = 0
  const t1 = span(p0, p1, t0)
  const t2 = span(p1, p2, t1)
  const t3 = span(p2, p3, t2)
  const out = []
  for (let i = 0; i < samples; i++) {
    const t = t1 + (t2 - t1) * (i / samples)
    const a1 = mix(p0, p1, (t - t0) / (t1 - t0 || 1))
    const a2 = mix(p1, p2, (t - t1) / (t2 - t1 || 1))
    const a3 = mix(p2, p3, (t - t2) / (t3 - t2 || 1))
    const b1 = mix(a1, a2, (t - t0) / (t2 - t0 || 1))
    const b2 = mix(a2, a3, (t - t1) / (t3 - t1 || 1))
    out.push(mix(b1, b2, (t - t1) / (t2 - t1 || 1)))
  }
  return out
}

function chaikinClosed(pts) {
  const out = []
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i]
    const b = pts[(i + 1) % pts.length]
    out.push({
      x: 0.75 * a.x + 0.25 * b.x,
      z: 0.75 * a.z + 0.25 * b.z,
      t: lerpT(a.t, b.t, 0.25),
    })
    out.push({
      x: 0.25 * a.x + 0.75 * b.x,
      z: 0.25 * a.z + 0.75 * b.z,
      t: lerpT(a.t, b.t, 0.75),
    })
  }
  return out
}

// One S: +12 m then -12 m along X, flat at both ends so the join does not kink.
export function sOffset(u) {
  if (u >= 0.86) return 0
  const v = u / 0.86
  const bump = (x) => Math.sin(Math.PI * x) ** 2
  return (v < 0.5 ? bump(v * 2) : -bump((v - 0.5) * 2)) * 12
}
const CHICANE_STEP = 3.5

export function arcPoints(cx, cz, r, a0, a1, count) {
  const out = []
  for (let i = 0; i <= count; i++) {
    const a = ((a0 + ((a1 - a0) * i) / count) * Math.PI) / 180
    out.push({ x: cx + Math.cos(a) * r, z: cz + Math.sin(a) * r })
  }
  return out
}

// Replaces pts[c0..c1] with the curve through the guides, every CHICANE_STEP meters.
export function respline(pts, guides, a, b, c0, c1) {
  const fine = []
  for (let i = 1; i < guides.length - 2; i++) {
    fine.push(...centripetal(guides[i - 1], guides[i], guides[i + 1], guides[i + 2], 16))
  }
  fine.push({ x: b.x, z: b.z })
  const along = [0]
  for (let i = 1; i < fine.length; i++) {
    along.push(along[i - 1] + Math.hypot(fine[i].x - fine[i - 1].x, fine[i].z - fine[i - 1].z))
  }
  const total = along[along.length - 1]
  const count = Math.max(2, Math.round(total / CHICANE_STEP))
  const out = []
  let j = 0
  for (let k = 1; k < count; k++) {
    const target = (k / count) * total
    while (j < along.length - 2 && along[j + 1] < target) j++
    const w = clamp((target - along[j]) / (along[j + 1] - along[j] || 1), 0, 1)
    out.push({
      x: lerp(fine[j].x, fine[j + 1].x, w),
      z: lerp(fine[j].z, fine[j + 1].z, w),
      t: a.t + (b.t - a.t) * (k / count),
    })
  }
  pts.splice(c0, c1 - c0 + 1, ...out)
}

// Corner-cut twice, and turned so the lap starts at the first point past the line.
export function smoothLap(pts) {
  const smooth = chaikinClosed(chaikinClosed(pts))
  while (smooth[smooth.length - 1].t >= 1) {
    const p = smooth.pop()
    p.t -= 1
    smooth.unshift(p)
  }
  return smooth
}

export function lapLength(pts) {
  const lap = smoothLap(pts)
  return lap.reduce((sum, p, i) => {
    const q = lap[(i + 1) % lap.length]
    return sum + Math.hypot(q.x - p.x, q.z - p.z)
  }, 0)
}

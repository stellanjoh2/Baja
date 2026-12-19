// The line cars wear into the inside of turns.
import { clamp, lerp, smoothstep } from './math.js'
import { LENGTH, line } from './centerline.js'
import { BRIDGE_END, bridgeAlong, bridgeOf } from './bridges.js'

// Driven-in line on the inside of turns (Ground089 in the shader). Signed curvature,
// positive toward +lateral, Gaussian-smoothed along s so the stripe eases in well before
// each turn and out after it. A chicane's opposite bends partly cancel, as the line does.
const WEAR_SIGMA = 14
const WEAR_CURVE = [0.006, 0.032]
const lineCurve = (() => {
  const n = line.length
  const raw = new Float32Array(n)
  const len = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const a = line[(i - 1 + n) % n]
    const b = line[(i + 1) % n]
    let turn = b.yaw - a.yaw
    turn -= Math.round(turn / (2 * Math.PI)) * 2 * Math.PI
    len[i] = Math.hypot(b.x - a.x, b.z - a.z) / 2
    raw[i] = turn / (2 * len[i] || 1)
  }
  const out = new Float32Array(n)
  const reach = WEAR_SIGMA * 3
  for (let i = 0; i < n; i++) {
    let sum = 0
    let wsum = 0
    for (let j = 0; j < n; j++) {
      let d = Math.abs(line[j].s - line[i].s)
      d = Math.min(d, LENGTH - d)
      if (d > reach) continue
      const w = Math.exp(-0.5 * (d / WEAR_SIGMA) ** 2) * len[j]
      sum += raw[j] * w
      wsum += w
    }
    out[i] = sum / wsum
  }
  return out
})()

function curveAtS(s) {
  let lo = 0
  let hi = line.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (line[mid].s <= s) lo = mid
    else hi = mid - 1
  }
  const a = line[lo]
  const next = (lo + 1) % line.length
  const s1 = next === 0 ? LENGTH : line[next].s
  const w = clamp((s - a.s) / (s1 - a.s || 1), 0, 1)
  return lerp(lineCurve[lo], lineCurve[next], w)
}

// 0..1 weight of the worn stripe. Its inner rim stays inside the road and it never
// spans more than half of the 11.5 m strip; tighter turns get the wider, darker line.
// The ramp is soft because the 2 m grid stair-steps a narrow band; the shader cuts the
// visible edge at about half weight, frayed by noise.
export function turnWear(x, z, q, h) {
  const k = curveAtS(q.s)
  const strength = smoothstep((Math.abs(k) - WEAR_CURVE[0]) / (WEAR_CURVE[1] - WEAR_CURVE[0]))
  if (strength <= 0) return 0
  const inside = q.lateral * Math.sign(k)
  const wobble = Math.sin(q.s * 0.07 + 1.1) * 0.35 + Math.sin(x * 0.19 - z * 0.23) * 0.2
  const center = lerp(1.4, 2.5, strength) + wobble
  const half = lerp(0.6, 1.5, strength)
  const band = 1 - smoothstep((Math.abs(inside - center) - half) / 1.5)
  const sunk = smoothstep((bridgeOf(q).h - 1 - h) / 2) * (1 - smoothstep((bridgeAlong(q) - BRIDGE_END) / 6))
  return band * strength * (1 - sunk)
}

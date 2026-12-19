// The inland lake and its banks.
import { clamp, lerp, smoothstep, softBank } from './math.js'
import { inChicane } from './detours.js'
import { closest } from './nearest.js'
import { PADDOCK_BLEND, paddockInside } from './paddockGround.js'

// Inland lake east of the bridge. Radii are the old waterline, meters from
// LAKE_AT, every 15° from east. Twice that radius is the new shore. The
// south-west wedge is the outlet under the bridge, so it stays put. Where the
// shoulder is far enough, a low apron runs out from the rim so the waterline
// can hold a beach. Tight shores still climb back before the road, but the
// toe of that bank is softer than the old sand-angle wall.
export const LAKE_AT = { x: -90, z: 5 }
const LAKE_SCALE = 2
const LAKE_BED = -3.8
const LAKE_RIM = 0.32
const LAKE_BEACH_SLOPE = 0.11
const LAKE_BEACH_MAX = 28
const LAKE_HILL_SOFT = 0.3
const LAKE_HILL_STEEP = 0.62
const LAKE_SHORE = [
  38, 40, 46, 40, 32, 30, 32, 32, 30, 26, 20, 16, 28, 0, 0, 0, 20, 18, 20, 22, 24, 28, 32, 36,
]

export function lakeShore(dx, dz) {
  let ang = Math.atan2(dz, dx)
  if (ang < 0) ang += Math.PI * 2
  const u = (ang / (Math.PI * 2)) * LAKE_SHORE.length
  const i = Math.floor(u) % LAKE_SHORE.length
  const f = u - Math.floor(u)
  const a = LAKE_SHORE[i]
  const b = LAKE_SHORE[(i + 1) % LAKE_SHORE.length]
  return lerp(a, b, f) * LAKE_SCALE
}

// Meters from the shore radius out to where the shoulder must stay up.
// Measured once per shore sample; the bank uses it so a beach is only laid
// where the climb back still fits before the road.
let lakeGap = null

function lakeBankGap(dx, dz) {
  if (!lakeGap) {
    lakeGap = LAKE_SHORE.map((radius, i) => {
      const shore = radius * LAKE_SCALE
      if (shore < 8) return 0
      const ang = ((i + 0.5) / LAKE_SHORE.length) * Math.PI * 2
      const c = Math.cos(ang)
      const s = Math.sin(ang)
      for (let r = 2; r <= 150; r += 2) {
        const q = closest(LAKE_AT.x + c * (shore + r), LAKE_AT.z + s * (shore + r))
        // The chicane runs well up the bank on the mesa; the shore keeps the beach it had.
        if (q.dist <= 24 && !inChicane(q.t)) return r
      }
      return 150
    })
  }
  let ang = Math.atan2(dz, dx)
  if (ang < 0) ang += Math.PI * 2
  const u = (ang / (Math.PI * 2)) * lakeGap.length
  const i = Math.floor(u) % lakeGap.length
  const f = u - Math.floor(u)
  return lerp(lakeGap[i], lakeGap[(i + 1) % lakeGap.length], f)
}

// Set while sampling the pre-lake height under the center rocks, so that
// sample does not recurse back into the bowl.
let skipLake = false
let rockShelf = null

function lakeBowl(x, z, h, q) {
  const dx = x - LAKE_AT.x
  const dz = z - LAKE_AT.z
  const dist = Math.hypot(dx, dz)
  const shore = lakeShore(dx, dz)
  if (shore < 8) return h
  const rise = Math.max(0, h - LAKE_RIM)
  const gap = lakeBankGap(dx, dz)
  // Where the shoulder is close, the old rim was the wall. Pull that rim in
  // so the same climb has a beach in front of it instead of starting at the road.
  const inset = gap >= 44 ? 0 : Math.min(16, Math.max(0, 40 - gap))
  const rim = Math.max(shore * 0.72, shore - inset)
  const open = gap + (shore - rim)
  const beachRun = Math.min(LAKE_BEACH_MAX, Math.max(10, open * 0.4))
  const beachRise = Math.min(rise, beachRun * LAKE_BEACH_SLOPE)
  const beachLen = beachRise > 0 ? beachRise / LAKE_BEACH_SLOPE : 0
  const hill = rise - beachRise
  const room = Math.max(open - beachLen, 8)
  const slope = clamp(hill / room, LAKE_HILL_SOFT, LAKE_HILL_STEEP)
  const hillRun = hill > 0.05 ? hill / slope : 0
  const bankEnd = rim + beachLen + hillRun
  if (dist >= bankEnd && dist > rim) return h

  let target
  if (dist <= rim) {
    const t = dist / rim
    const u = t * t * (3 - 2 * t)
    target = lerp(LAKE_BED, LAKE_RIM, u * u * u)
  } else {
    const out = dist - rim
    if (out <= beachLen || hillRun <= 0) target = LAKE_RIM + Math.min(rise, out * LAKE_BEACH_SLOPE)
    else target = lerp(LAKE_RIM + beachRise, h, softBank((out - beachLen) / hillRun))
  }
  const lowered = Math.min(h, target)
  // Full depth once the point is clear of the shoulder. The asphalt stays up.
  // The chicane's run south sits high on the mesa, so its bank to the lake eases over a longer run.
  const roadKeep = smoothstep((q.dist - 13) / (inChicane(q.t) ? 18 : 10))
  if (roadKeep <= 0) return h
  return lerp(h, lowered, roadKeep)
}

// The center rocks sit on the new bank. A flat shelf keeps the stack from
// straddling the slope; the hillside picks up again a few meters out.
export function centerLake(x, z, h, q, heightFrom) {
  if (skipLake) return h
  const carved = lakeBowl(x, z, h, q)
  const od = Math.hypot(x, z)
  let y = carved
  if (od < 11) {
    if (rockShelf == null) {
      const q0 = closest(0, 0)
      skipLake = true
      const h0 = heightFrom(0, 0, q0)
      skipLake = false
      rockShelf = lakeBowl(0, 0, h0, q0)
    }
    const pad = smoothstep((od - 3.2) / 6)
    y = lerp(rockShelf, carved, pad)
  }
  // The bowl's bank reaches the finish apron and was cutting the graded pit
  // back into a slope, so the tents sat above the mesh. Hold the pad and its
  // blend, then let the hillside fall toward the lake over the next run.
  const pit = paddockInside(x, z)
  const hold = PADDOCK_BLEND + 24
  if (pit > -hold) {
    const keep = pit >= -PADDOCK_BLEND ? 1 : 1 - smoothstep((-pit - PADDOCK_BLEND) / 24)
    y = lerp(y, h, keep)
  }
  return y
}

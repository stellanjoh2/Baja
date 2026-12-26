// Makes src/ultraLine.js, the line ULTRA-PRO's rivals drive, from the player's races in recordings/ (src/driveLog.js).
// It takes the room the player used and the speeds they drove on the fastest passes of every stretch, and searches for the
// quickest line inside that room.
// Run again after new recordings, or when the track changes: node scripts/ultra_line.mjs
import { writeFileSync } from 'node:fs'
import { RUNS } from '../src/roadBarriers.js'
import { PLAN } from '../src/ai.js'
import { TRACK_LENGTH as L } from '../src/track.js'
import { listLogs, passTimes, readLog } from './drive_log.mjs'

const STRETCHES = 30
const BEST = 6 // fastest passes per stretch that count
const NEAR = 6 // m of road before and after that a spot learns from
const MOST = 8.5 // m from the middle at most
const BY_BARRIER = 4.25 // and beside a barrier
const { samples: N, step, limit, cx, cz, tx, tz } = PLAN
// The truck the line is made for: side grip, braking, pull (m/s²) and top speed (m/s).
const TRUCK = { side: 13, brake: 8, pull: 5, top: 33 }
const TRIES = 30000
// Where the player's way is quicker for the rivals too, m along the lap. Everywhere else they keep the plain line:
// the whole lap this way put them off the road at the first crest and after the tall bridge.
const PARTS = [[130, 300], [400, 520]]
const spots = Array.from({ length: N }, (_, i) => i).filter((i) => PARTS.some(([from, to]) => i * step >= from && i * step <= to))
const inPart = new Set(spots)

const passes = listLogs().map((id) => readLog(id)).filter((log) => log.count > 400 && Math.abs(log.info.trackLength - L) < 0.5).flatMap((log) => {
  const t = passTimes(log, '', L / STRETCHES)
  return t.slice(1).map((end, k) => ({ log, from: t[k], end, part: k % STRETCHES })).filter((x) => x.end > x.from)
})
const seen = Array.from({ length: N }, () => [])
for (let part = 0; part < STRETCHES; part++) {
  for (const { log, from, end } of passes.filter((x) => x.part === part).sort((a, b) => a.end - a.from - b.end + b.from).slice(0, BEST)) {
    for (let i = 0; i < log.count; i++) {
      const time = log.at(i, 'time')
      if (time >= from && time <= end && !log.at(i, 'held')) seen[Math.floor(log.at(i, 's') / step) % N].push([log.at(i, 'lat'), log.at(i, 'speed')])
    }
  }
}
const low = new Float64Array(N), high = new Float64Array(N), speed = new Float64Array(N)
for (let i = 0; i < N; i++) {
  const near = []
  for (let d = -Math.round(NEAR / step); d <= Math.round(NEAR / step); d++) near.push(...seen[(i + d + N) % N])
  const lats = near.map((x) => x[0]).sort((a, b) => a - b)
  const speeds = near.map((x) => x[1]).sort((a, b) => a - b)
  speed[i] = inPart.has(i) ? speeds[Math.floor(speeds.length * 0.6)] ?? 0 : 0
  low[i] = -limit[i]
  high[i] = limit[i]
  // The bridges and the jump keep their narrow way.
  if (limit[i] < 4 || !lats.length || !inPart.has(i)) continue
  const at = (share) => lats[Math.round((lats.length - 1) * share)]
  const s = i * step
  const barrier = (side) => RUNS.some((w) => w.side === side && s > w.s0 - 6 && s < w.s1 + 6)
  low[i] = Math.min(low[i], Math.max(at(0.05), barrier(-1) ? -BY_BARRIER : -MOST))
  high[i] = Math.max(high[i], Math.min(at(0.95), barrier(1) ? BY_BARRIER : MOST))
}

// Seconds round the lap on a line: as fast as the bends allow, with time to brake and to pick up speed.
const v = new Float64Array(N), px = new Float64Array(N), pz = new Float64Array(N), ds = new Float64Array(N)
function lapTime(line) {
  for (let i = 0; i < N; i++) {
    px[i] = cx[i] + tz[i] * line[i]
    pz[i] = cz[i] - tx[i] * line[i]
  }
  for (let i = 0; i < N; i++) {
    const a = (i - 3 + N) % N, b = (i + 3) % N, c = (i + 1) % N
    const ux = px[i] - px[a], uz = pz[i] - pz[a], wx = px[b] - px[i], wz = pz[b] - pz[i]
    const bend = Math.abs(2 * (ux * wz - uz * wx)) / Math.max(Math.hypot(ux, uz) * Math.hypot(wx, wz) * Math.hypot(px[b] - px[a], pz[b] - pz[a]), 1e-6)
    v[i] = Math.min(TRUCK.top, Math.sqrt(TRUCK.side / Math.max(bend, 1e-4)))
    ds[i] = Math.hypot(px[c] - px[i], pz[c] - pz[i])
  }
  for (let k = 2 * N - 1; k >= 0; k--) v[k % N] = Math.min(v[k % N], Math.sqrt(v[(k + 1) % N] ** 2 + 2 * TRUCK.brake * ds[k % N]))
  let t = 0
  for (let k = 0; k < 2 * N; k++) {
    const i = k % N, j = (k + 1) % N
    v[j] = Math.min(v[j], Math.sqrt(v[i] ** 2 + 2 * TRUCK.pull * ds[i]))
    if (k >= N) t += ds[i] / Math.max(v[i], 1)
  }
  return t
}
// Nudges the line in random places and keeps what is quicker. Seeded, so the same races give the same line.
let seed = 7
const random = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296
const line = Float64Array.from(PLAN.line, (lat, i) => Math.max(low[i], Math.min(high[i], lat)))
let best = lapTime(line)
const before = best
for (let n = 0; n < TRIES; n++) {
  const at = spots[Math.floor(random() * spots.length)], wide = 4 + Math.floor(random() * 26), by = (random() * 2 - 1) * 2.5 * (1 - 0.8 * n / TRIES)
  if (!inPart.has((at - wide + N) % N) || !inPart.has((at + wide) % N)) continue
  const old = []
  for (let d = -wide; d <= wide; d++) {
    const i = (at + d + N) % N
    old.push(line[i])
    line[i] = Math.max(low[i], Math.min(high[i], line[i] + by * (0.5 + 0.5 * Math.cos(Math.PI * d / wide))))
  }
  const t = lapTime(line)
  if (t < best) best = t
  else for (let d = -wide; d <= wide; d++) line[(at + d + N) % N] = old[d + wide]
}
console.log(`line: ${before.toFixed(1)} s to ${best.toFixed(1)} s on paper`)
const row = (a) => `[${Array.from(a, (v) => +v.toFixed(2)).join(', ')}]`
writeFileSync(new URL('../src/ultraLine.js', import.meta.url), `// Made by scripts/ultra_line.mjs from the player's own races. Do not edit by hand.
// Every ${step.toFixed(2)} m of the lap, in m from the middle of the road: the room to each side, the line through it,
// and how fast the player goes there, m/s.
export const ULTRA_LOW = ${row(low)}
export const ULTRA_HIGH = ${row(high)}
export const ULTRA_LINE = ${row(line)}
export const ULTRA_SPEED = ${row(speed)}
`)
console.log(`${passes.length} passes, widest ${Math.min(...low).toFixed(1)} to ${Math.max(...high).toFixed(1)} m`)

// The nitro wave's own sound, made from nothing: a charge that climbs and pulses faster as the light runs over the truck,
// lets go in a soft thump as it leaves the tail, and rings out like glass. Worked out once into a buffer and played like
// a recording.

// Seconds the light takes from nose to tail (truckSweep.js): stretched by the pit stop's time ramps (RAMPS in
// cameras/drama.js), and without them. A take for each, so the charge peaks with the light and is never bent in pitch.
export const CHARGE = { ramped: 1.64, plain: 1.05 }
const RING_OUT = 1.1
// The climb (Hz), and the pulses in it (per second).
const CLIMB = [196, 881]
const PULSE = [7, 27]
// The voices of the climb: times its pitch, and how loud. Slightly off, so they shimmer against each other.
const VOICES = [[0.5, 0.28], [1, 0.6], [1.006, 0.6], [1.5, 0.32], [2.009, 0.26]]
// The glass at the end (Hz, how loud, how long in s): open tones around the top of the climb.
const GLASS = [[587, 0.3, 0.42], [881, 0.24, 0.36], [1174, 0.2, 0.32], [1764, 0.13, 0.24], [2637, 0.08, 0.17]]

const SIZE = 4096
const TABLE = Float32Array.from({ length: SIZE }, (_, i) => Math.sin((2 * Math.PI * i) / SIZE))
// phase: in turns, 0 or more.
const wave = (phase) => TABLE[((phase - Math.floor(phase)) * SIZE) | 0]

// rise: seconds up to the peak. Stops for breath every CHUNK samples, so it can be spread over many frames.
const CHUNK = 6000
function* working(rate, rise) {
  const data = new Float32Array(Math.round(rate * (rise + RING_OUT)))
  const top = Math.round(rate * rise)
  const phases = VOICES.map((_, i) => i * 0.23)
  let pulse = 0
  let thump = 0
  let low = 0
  let band = 0
  let seed = 7
  for (let i = 0; i < data.length; i++) {
    if (i % CHUNK === CHUNK - 1) yield
    const t = i / rate
    const u = Math.min(1, t / rise)
    // Seconds since the peak.
    const after = Math.max(0, t - rise)
    const body = Math.min(1, t / 0.06) * (0.3 + 0.7 * u) * Math.exp(-after / 0.05)
    let out = 0
    if (body > 1e-4) {
      const hz = CLIMB[0] * (CLIMB[1] / CLIMB[0]) ** (u * u * 0.6 + u * 0.4)
      pulse += (PULSE[0] + (PULSE[1] - PULSE[0]) * u * u) / rate
      const beat = 1 - (0.6 - 0.3 * u) * (0.5 + 0.5 * wave(pulse))
      // Each voice bends its own phase, more and more: dull at first, bright and electric at the top.
      const bright = 0.1 + 0.15 * u * u
      let sum = 0
      for (let v = 0; v < VOICES.length; v++) {
        phases[v] += (hz * VOICES[v][0]) / rate
        sum += wave(phases[v] + 1 + bright * wave(phases[v])) * VOICES[v][1]
      }
      out += sum * beat * body * 0.62
    }
    // Air that rushes along with the light, and falls away behind it.
    seed = (Math.imul(seed, 1664525) + 1013904223) | 0
    const cut = after > 0 ? 500 + 4200 * Math.exp(-after / 0.16) : 350 + 4350 * u * u
    const f = 2 * TABLE[Math.min(SIZE / 4, ((cut / rate) * 0.5 * SIZE) | 0)]
    low += f * band
    band += f * (seed / 2147483648 - low - 0.7 * band)
    out += band * 0.34 * u * (0.25 + 0.75 * u) * Math.exp(-after / 0.24)
    if (i >= top) {
      const soft = Math.min(1, after / 0.006)
      thump += (44 + 95 * Math.exp(-after / 0.07)) / rate
      out += wave(thump) * 0.62 * soft * Math.exp(-after / 0.17)
      for (const [hz, level, long] of GLASS) out += wave(hz * after) * level * soft * Math.exp(-after / long)
    }
    data[i] = out
  }
  let most = 1e-6
  for (let i = 0; i < data.length; i++) {
    data[i] = Math.tanh(data[i] * 1.2)
    most = Math.max(most, Math.abs(data[i]))
  }
  const fade = rate * 0.08
  for (let i = 0; i < data.length; i++) data[i] *= (0.9 / most) * Math.min(1, (data.length - i) / fade)
  return data
}

export function chargeWave(rate, rise) {
  const work = working(rate, rise)
  for (;;) {
    const { done, value } = work.next()
    if (done) return value
  }
}

// Both takes as audio buffers, made bit by bit a little after the sound starts, so they are never felt.
export function createChargeWave(ctx) {
  const takes = {}
  const jobs = Object.keys(CHARGE)
  let work = null
  const make = () => {
    work ??= working(ctx.sampleRate, CHARGE[jobs[0]])
    const { done, value } = work.next()
    if (done) {
      const buffer = ctx.createBuffer(1, value.length, ctx.sampleRate)
      buffer.copyToChannel(value, 0)
      takes[jobs.shift()] = buffer
      work = null
    }
    if (jobs.length > 0) setTimeout(make, 30)
  }
  setTimeout(make, 1000)
  return { pick: (kind) => takes[kind] ?? null }
}

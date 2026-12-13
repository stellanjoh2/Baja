// Synthesizes placeholder impact sounds into public/sounds. Run: node scripts/make_placeholder_sfx.mjs
import { writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const RATE = 44100
const OUT = fileURLToPath(new URL('../public/sounds/', import.meta.url))

function makeRandom(seed) {
  let s = seed >>> 0
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 2147483648 - 1
  }
}

function lowpass(signal, cutoff) {
  const a = 1 - Math.exp((-2 * Math.PI * cutoff) / RATE)
  let y = 0
  return signal.map((x) => (y += a * (x - y)))
}

function highpass(signal, cutoff) {
  const low = lowpass(signal, cutoff)
  return signal.map((x, i) => x - low[i])
}

function bandpass(signal, center, q) {
  const w = (2 * Math.PI * center) / RATE
  const alpha = Math.sin(w) / (2 * q)
  const a0 = 1 + alpha
  const b0 = alpha / a0
  const b2 = -alpha / a0
  const a1 = (-2 * Math.cos(w)) / a0
  const a2 = (1 - alpha) / a0
  let x1 = 0, x2 = 0, y1 = 0, y2 = 0
  return signal.map((x) => {
    const y = b0 * x + b2 * x2 - a1 * y1 - a2 * y2
    x2 = x1; x1 = x; y2 = y1; y1 = y
    return y
  })
}

function noise(length, seed) {
  const random = makeRandom(seed)
  return Array.from({ length }, random)
}

function envelope(t, attack, decay) {
  return Math.min(1, t / attack) * Math.exp(-t / decay)
}

function mixInto(out, signal, gain, offset = 0) {
  for (let i = 0; i < signal.length && i + offset < out.length; i++) out[i + offset] += signal[i] * gain
}

function finish(samples, peak = 0.9) {
  const fade = Math.floor(RATE * 0.02)
  for (let i = 0; i < fade; i++) samples[samples.length - 1 - i] *= i / fade
  const max = samples.reduce((m, x) => Math.max(m, Math.abs(x)), 0) || 1
  return samples.map((x) => Math.tanh((x / max) * 1.4) * peak)
}

function writeWav(name, samples) {
  const data = Buffer.alloc(samples.length * 2)
  samples.forEach((x, i) => data.writeInt16LE(Math.round(Math.max(-1, Math.min(1, x)) * 32767), i * 2))
  const header = Buffer.alloc(44)
  header.write('RIFF', 0)
  header.writeUInt32LE(36 + data.length, 4)
  header.write('WAVE', 8)
  header.write('fmt ', 12)
  header.writeUInt32LE(16, 16)
  header.writeUInt16LE(1, 20)
  header.writeUInt16LE(1, 22)
  header.writeUInt32LE(RATE, 24)
  header.writeUInt32LE(RATE * 2, 28)
  header.writeUInt16LE(2, 32)
  header.writeUInt16LE(16, 34)
  header.write('data', 36)
  header.writeUInt32LE(data.length, 40)
  writeFileSync(OUT + name, Buffer.concat([header, data]))
  console.log(`wrote ${name} (${(samples.length / RATE).toFixed(2)} s)`)
}

// Body panel clunk: low thud, crunchy mid noise and a few inharmonic metal ring modes.
function carBump(seed, modes, thudHz) {
  const length = Math.floor(RATE * 0.7)
  const out = new Array(length).fill(0)
  const thud = Array.from({ length }, (_, i) => {
    const t = i / RATE
    const f = thudHz * (1 + 0.6 * Math.exp(-t / 0.02))
    return Math.sin(2 * Math.PI * f * t) * envelope(t, 0.002, 0.07)
  })
  mixInto(out, thud, 1)
  const crunch = bandpass(noise(length, seed), 900, 0.8).map((x, i) => x * envelope(i / RATE, 0.001, 0.035))
  mixInto(out, crunch, 2.2)
  const rattle = highpass(noise(length, seed + 7), 2500).map((x, i) => {
    const t = i / RATE
    return x * envelope(t, 0.004, 0.06) * (0.6 + 0.4 * Math.sin(2 * Math.PI * 38 * t))
  })
  mixInto(out, rattle, 0.5)
  for (const [hz, decay, gain] of modes) {
    const ring = Array.from({ length }, (_, i) => {
      const t = i / RATE
      return Math.sin(2 * Math.PI * hz * t + seed) * envelope(t, 0.001, decay)
    })
    mixInto(out, ring, gain)
  }
  return finish(out)
}

// Suspension bottoming out: pitched-down boom, dirt slap, gravel spray and a short spring rattle.
function landing() {
  const length = Math.floor(RATE * 0.95)
  const out = new Array(length).fill(0)
  let phase = 0
  const boom = Array.from({ length }, (_, i) => {
    const t = i / RATE
    phase += (2 * Math.PI * (48 + 70 * Math.exp(-t / 0.05))) / RATE
    return Math.sin(phase) * envelope(t, 0.003, 0.16)
  })
  mixInto(out, boom, 1.3)
  const slap = lowpass(noise(length, 11), 600).map((x, i) => x * envelope(i / RATE, 0.001, 0.05))
  mixInto(out, slap, 3)
  const gravel = bandpass(noise(length, 23), 2600, 0.7).map((x, i) => {
    const t = i / RATE
    const grains = Math.max(0, Math.sin(2 * Math.PI * 61 * t) * Math.sin(2 * Math.PI * 23 * t))
    return x * envelope(t, 0.03, 0.22) * (0.4 + grains)
  })
  mixInto(out, gravel, 0.9, Math.floor(RATE * 0.01))
  const spring = Array.from({ length }, (_, i) => {
    const t = i / RATE
    return (Math.sin(2 * Math.PI * 410 * t) + 0.5 * Math.sin(2 * Math.PI * 1130 * t)) * envelope(t, 0.005, 0.09)
  })
  mixInto(out, spring, 0.12, Math.floor(RATE * 0.04))
  return finish(out)
}

writeWav('car-bump-1.wav', carBump(3, [[310, 0.12, 0.35], [517, 0.09, 0.25], [883, 0.07, 0.18], [1390, 0.05, 0.1]], 85))
writeWav('car-bump-2.wav', carBump(9, [[270, 0.14, 0.3], [455, 0.1, 0.28], [760, 0.08, 0.16], [1610, 0.04, 0.12]], 72))
writeWav('landing.wav', landing())

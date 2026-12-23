// Procedural thuds for rammed wooden fences: one for every rail and post knocked loose.
// A handful of takes is baked once when the sound starts; a hit only plays them back.

// Free-bar overtones (ratios to the lowest note), how loud each is, and how long it rings
// next to the lowest. The quick fade of the high ones is what makes it wood and not metal.
const MODES = [
  { ratio: 1, level: 1, ring: 1 },
  { ratio: 2.76, level: 0.75, ring: 0.62 },
  { ratio: 5.4, level: 0.42, ring: 0.36 },
  { ratio: 8.93, level: 0.18, ring: 0.2 },
]
// note: lowest overtone, Hz. ring: its decay, s. thump: the dull weight under it, falling from
// this many Hz. knock: the contact itself, a few ms of dull noise.
const RAIL = { takes: 5, note: 165, spread: 0.22, ring: 0.055, thump: 135, weight: 0.7, knock: 0.6, length: 0.32 }
const POST = { takes: 3, note: 98, spread: 0.14, ring: 0.085, thump: 95, weight: 1.1, knock: 0.45, length: 0.45 }

// Into the sfx bus: it has to come out over the engine and the truck's own bump.
const LEVEL = 2.6
// Truck speed (m/s) for a full-strength thud, and the share a slow push gets.
const FULL_SPEED = 24
const SOFT = 0.4
// Pieces of one crash land this far apart (s), so each is heard as its own thud.
const GAP_MIN = 0.035
const GAP_MAX = 0.07
// A long run of fence can't queue thuds further ahead than this (s): the rest are dropped.
const MAX_LAG = 0.3

// One take as samples, peak at 1. random: 0..1 generator.
export function bakeThud(rate, kind, random = Math.random) {
  const out = new Float32Array(Math.ceil(rate * kind.length))
  const note = kind.note * (1 + (random() - 0.5) * 2 * kind.spread)
  const fall = (seconds) => Math.exp(-1 / (rate * seconds))
  // Each overtone as a two-step recurrence (a decaying sine without calling sin or exp per sample).
  const modes = MODES.map((m) => {
    // No two boards are cut alike, so the overtones sit a little off.
    const w = (2 * Math.PI * note * m.ratio * (0.96 + random() * 0.08)) / rate
    const r = fall(kind.ring * m.ring)
    return { a: 2 * r * Math.cos(w), b: r * r, y1: 0, y2: (-m.level * (0.7 + random() * 0.6) * Math.sin(w)) / r }
  })
  const smooth = 1 - Math.exp((-2 * Math.PI * 1500) / rate)
  const drop = fall(0.03)
  const fade = fall(kind.ring * 1.1)
  const click = fall(0.009)
  let bend = 1
  let weight = kind.weight
  let knock = kind.knock * 3
  let dull = 0
  let phase = 0
  let peak = 0
  for (let i = 0; i < out.length; i++) {
    const t = i / rate
    let v = 0
    for (const m of modes) {
      v += m.y1
      const y = m.a * m.y1 - m.b * m.y2
      m.y2 = m.y1
      m.y1 = y
    }
    phase += (2 * Math.PI * kind.thump * (0.55 + 0.45 * bend)) / rate
    v += weight * Math.sin(phase)
    dull += (random() * 2 - 1 - dull) * smooth
    v += knock * dull
    bend *= drop
    weight *= fade
    knock *= click
    // A hard hit flattens the wave a little, which small speakers need to play it at all.
    v = Math.tanh(v * 1.3) * Math.min(1, t / 0.0008) * Math.min(1, (kind.length - t) / 0.03)
    out[i] = v
    peak = Math.max(peak, Math.abs(v))
  }
  for (let i = 0; i < out.length; i++) out[i] /= peak
  return out
}

export function createWoodThuds(context, out) {
  const bake = (kind) => Array.from({ length: kind.takes }, () => {
    const samples = bakeThud(context.sampleRate, kind)
    const buffer = context.createBuffer(1, samples.length, context.sampleRate)
    buffer.copyToChannel(samples, 0)
    return buffer
  })
  const rails = bake(RAIL)
  const posts = bake(POST)
  // The player's crash and the rivals' queue apart, so a rival never delays the player's thuds.
  const next = { player: 0, rival: 0 }
  let last = null

  function thud(takes, level, pan, at) {
    let buffer = takes[(Math.random() * takes.length) | 0]
    if (buffer === last) buffer = takes[(takes.indexOf(buffer) + 1) % takes.length]
    last = buffer
    const source = context.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = 0.92 + Math.random() * 0.16
    const gain = context.createGain()
    gain.gain.value = level * (0.8 + Math.random() * 0.2)
    const panner = context.createStereoPanner()
    panner.pan.value = Math.max(-0.8, Math.min(0.8, pan + (Math.random() - 0.5) * 0.5))
    source.connect(gain)
    gain.connect(panner)
    panner.connect(out)
    source.onended = () => {
      source.disconnect()
      gain.disconnect()
      panner.disconnect()
    }
    source.start(at)
  }

  // broke: { planks, posts } knocked loose at once. speed: the truck's, m/s. hear: 0..1.
  function hit(broke, speed, hear, pan, isPlayer) {
    const now = context.currentTime
    const who = isPlayer ? 'player' : 'rival'
    const level = LEVEL * hear * (SOFT + (1 - SOFT) * Math.min(1, speed / FULL_SPEED))
    let at = Math.max(now, next[who])
    for (let i = 0; i < broke.posts + broke.planks && at <= now + MAX_LAG; i++) {
      thud(i < broke.posts ? posts : rails, level, pan, at)
      at += GAP_MIN + Math.random() * (GAP_MAX - GAP_MIN)
    }
    next[who] = at
  }

  return { hit }
}

export const KINDS = { RAIL, POST }

// Slow motion for every sound in the game. Each system runs its own AudioContext,
// so each routes its output through outputFor(ctx) for the muffle, and every
// buffer source and oscillator made anywhere is detuned while slow motion is on.
// detune multiplies with playbackRate, so engines that steer their own rate keep working.

const LOWEST_HZ = 420
// The radio ('radio' channel) stays readable: only a little duller, and at its own pitch (keepPitch).
const LOWEST_RADIO_HZ = 1900
// Pitch at full slow motion, as a playback rate. 0.5 is one octave down.
const LOWEST_RATE = 0.5
const GLIDE = 0.05

const outputs = new Map()
// Volume settings: master scales every sound, world scales the systems that ask for the 'world' channel
// (crowd, helicopter, seagulls). The game's own channels are in juice.js (setVolumes).
const volume = { master: 1, world: 1 }
const levels = new Map()

function levelFor(channel) {
  return volume.master * (channel === 'world' ? volume.world : 1)
}
const sources = new Set()
let amount = 0
let cents = 0

function cutoff(channel) {
  return 20000 * Math.pow((channel === 'radio' ? LOWEST_RADIO_HZ : LOWEST_HZ) / 20000, amount)
}

function track(proto, name) {
  const make = proto[name]
  if (!make) return
  proto[name] = function (...args) {
    const node = make.apply(this, args)
    node.detune.value = cents
    sources.add(node)
    node.addEventListener('ended', () => sources.delete(node))
    return node
  }
}

const Base = globalThis.BaseAudioContext || globalThis.AudioContext || globalThis.webkitAudioContext
if (Base) {
  track(Base.prototype, 'createBufferSource')
  track(Base.prototype, 'createOscillator')
}

// Keeps a source at its own pitch in slow motion. Returns it.
export function keepPitch(node) {
  sources.delete(node)
  node.detune.value = 0
  return node
}

// Connect to this instead of ctx.destination. channel: 'world' for scenery sounds, 'radio' for talk, else left out.
export function outputFor(ctx, channel = 'game') {
  let out = outputs.get(ctx)
  if (out) return out
  out = ctx.createBiquadFilter()
  out.type = 'lowpass'
  out.frequency.value = cutoff(channel)
  out.Q.value = 0.9
  const level = ctx.createGain()
  level.gain.value = levelFor(channel)
  out.connect(level)
  level.connect(ctx.destination)
  outputs.set(ctx, out)
  levels.set(ctx, { level, channel })
  return out
}

// master and world, 0 to 1. Either may be left out.
export function setVolume(next) {
  if (next.master != null) volume.master = Math.max(0, Math.min(1, next.master))
  if (next.world != null) volume.world = Math.max(0, Math.min(1, next.world))
  for (const [ctx, { level, channel }] of levels) {
    if (ctx.state === 'closed') {
      levels.delete(ctx)
      continue
    }
    level.gain.setTargetAtTime(levelFor(channel), ctx.currentTime, 0.03)
  }
}

// 0 is normal, 1 is fully slowed: an octave down and under water.
export function setSlowmo(next) {
  next = Math.max(0, Math.min(1, next))
  if (Math.abs(next - amount) < 1e-3) return
  amount = next
  cents = 1200 * Math.log2(1 - (1 - LOWEST_RATE) * amount)
  for (const [ctx, out] of outputs) {
    if (ctx.state === 'closed') {
      outputs.delete(ctx)
      continue
    }
    out.frequency.setTargetAtTime(cutoff(levels.get(ctx)?.channel), ctx.currentTime, GLIDE)
  }
  for (const node of sources) {
    try {
      node.detune.setTargetAtTime(cents, node.context.currentTime, GLIDE)
    } catch (err) {
      sources.delete(node)
    }
  }
}

// The time ramps of the pit stop are short and go both ways. Bending everything would make the song, the engine and the
// crowd wail, so only sounds that must stay with a movement on the screen follow them, at exactly the world's speed.
const ramped = new Set()
let rampCents = 0

export function followRamp(node) {
  ramped.add(node)
  node.addEventListener('ended', () => ramped.delete(node))
  node.detune.value = cents + rampCents
  return node
}

// speed: the world's, 1 is normal.
export function setTimeRamp(speed) {
  const next = 1200 * Math.log2(speed)
  if (next === rampCents) return
  rampCents = next
  for (const node of ramped) node.detune.setTargetAtTime(cents + rampCents, node.context.currentTime, GLIDE)
}

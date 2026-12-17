// Slow motion for every sound in the game. Each system runs its own AudioContext,
// so each routes its output through outputFor(ctx) for the muffle, and every
// buffer source and oscillator made anywhere is detuned while slow motion is on.
// detune multiplies with playbackRate, so engines that steer their own rate keep working.

const LOWEST_HZ = 420
// Pitch at full slow motion, as a playback rate. 0.5 is one octave down.
const LOWEST_RATE = 0.5
const GLIDE = 0.05

const outputs = new Map()
const sources = new Set()
let amount = 0
let cents = 0

function cutoff() {
  return 20000 * Math.pow(LOWEST_HZ / 20000, amount)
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

// Connect to this instead of ctx.destination.
export function outputFor(ctx) {
  let out = outputs.get(ctx)
  if (out) return out
  out = ctx.createBiquadFilter()
  out.type = 'lowpass'
  out.frequency.value = cutoff()
  out.Q.value = 0.9
  out.connect(ctx.destination)
  outputs.set(ctx, out)
  return out
}

// 0 is normal, 1 is fully slowed: an octave down and under water.
export function setSlowmo(next) {
  next = Math.max(0, Math.min(1, next))
  if (Math.abs(next - amount) < 1e-3) return
  amount = next
  cents = 1200 * Math.log2(1 - (1 - LOWEST_RATE) * amount)
  const hz = cutoff()
  for (const [ctx, out] of outputs) {
    if (ctx.state === 'closed') {
      outputs.delete(ctx)
      continue
    }
    out.frequency.setTargetAtTime(hz, ctx.currentTime, GLIDE)
  }
  for (const node of sources) {
    try {
      node.detune.setTargetAtTime(cents, node.context.currentTime, GLIDE)
    } catch (err) {
      sources.delete(node)
    }
  }
}

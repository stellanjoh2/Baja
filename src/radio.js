// A helmet radio, worked out live, so the recordings stay clean: a narrow nasal band, crunch from a small overdriven
// speaker, static under the words, and a click when the button is pressed and let go.
// It keeps its pitch in slow motion and under water, so that it can always be understood.
// Strength runs from clean (0) to barely readable (1). Everything between is in set().

import { keepPitch } from './slowmoAudio.js'

const mix = (a, b, k) => a + (b - a) * k
const STEPS = 2048

// Overdrive, then rounding to a few loudness steps, which is the cheap digital grit.
function crunch(k) {
  const drive = mix(1, 9, k)
  const steps = mix(400, 14, Math.sqrt(k))
  return Float32Array.from({ length: STEPS }, (_, i) => {
    const x = (i / (STEPS - 1)) * 2 - 1
    const y = Math.tanh(x * drive) / Math.tanh(drive)
    return mix(y, Math.round(y * steps) / steps, 0.6)
  })
}
// What the drive adds in loudness, taken back out, so strength changes the sound and not the volume.
const makeup = (k) => 1 / mix(1, 3.4, k ** 0.7)

export function createRadio(ctx, strength) {
  const filter = (type, q = 0.8) => {
    const f = ctx.createBiquadFilter()
    f.type = type
    f.Q.value = q
    return f
  }
  const input = ctx.createGain()
  const output = ctx.createGain()
  const lows = [filter('highpass'), filter('highpass')]
  const highs = [filter('lowpass', 0.9), filter('lowpass', 0.9)]
  const nose = filter('peaking', 1.1)
  nose.frequency.value = 1700
  const shaper = ctx.createWaveShaper()
  shaper.oversample = '2x'
  const level = ctx.createGain()
  const hold = ctx.createDynamicsCompressor()
  hold.threshold.value = -20
  hold.knee.value = 8
  hold.ratio.value = 6
  hold.attack.value = 0.003
  hold.release.value = 0.12
  // The crunch makes new highs, so one low-pass comes after it.
  const chain = [input, lows[0], lows[1], highs[0], nose, shaper, level, highs[1], hold, output]
  chain.reduce((from, to) => from.connect(to))

  const hiss = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
  const data = hiss.getChannelData(0)
  for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
  // Static crackles: now and then a grain is far louder than the rest.
  for (let i = 0; i < 40; i++) data[Math.floor(Math.random() * data.length)] *= 9
  const air = filter('bandpass', 0.6)
  air.frequency.value = 2300
  air.connect(output)

  let k = 0
  function set(next) {
    k = Math.max(0, Math.min(1, next))
    for (const f of lows) f.frequency.value = mix(120, 520, k)
    for (const f of highs) f.frequency.value = mix(9000, 2900, k ** 0.6)
    nose.gain.value = mix(0, 9, k)
    shaper.curve = crunch(k)
    level.gain.value = makeup(k)
  }
  set(strength)

  // The button goes down: a click, then static for as long as the talk lasts. Returns { close, cut }.
  function open(at = ctx.currentTime) {
    const noise = keepPitch(ctx.createBufferSource())
    noise.buffer = hiss
    noise.loop = true
    const gain = ctx.createGain()
    const under = 0.045 * k
    gain.gain.setValueAtTime(0, at)
    gain.gain.linearRampToValueAtTime(0.5 * k, at + 0.004)
    gain.gain.exponentialRampToValueAtTime(under + 1e-4, at + 0.06)
    noise.connect(gain).connect(air)
    noise.start(at, Math.random())
    return {
      // Let go: the burst of static before the line goes dead.
      close(end = ctx.currentTime) {
        gain.gain.cancelScheduledValues(end)
        gain.gain.setValueAtTime(under, end)
        gain.gain.linearRampToValueAtTime(0.38 * k, end + 0.012)
        gain.gain.setValueAtTime(0.38 * k, end + 0.07)
        gain.gain.linearRampToValueAtTime(0, end + 0.085)
        noise.stop(end + 0.1)
      },
      cut() { try { noise.stop() } catch {} },
    }
  }
  return { input, output, set, open }
}

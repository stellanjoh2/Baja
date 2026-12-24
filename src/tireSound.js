// Procedural tire sound for the player's truck. On sand, gravel and grass: groundSound.js. On asphalt:
// a rubber screech when the tires slide, and nothing while they roll cleanly.
import { createGroundVoice } from './groundSound.js'

// Loop length of the baked noise, s. Long enough that the repeat doesn't show.
const LOOP = 7
// Bursts per second in the scrub of the rubber.
const BURSTS = 280

// Screech pitch from a light slide to a full one, Hz.
const SCREECH_LOW = 640
const SCREECH_HIGH = 930
// Slip (m/s at the tire) a wheel has without sliding. The undriven front ones lag behind the ground
// even dead straight, by about a quarter of the truck's speed, so theirs grows with it.
const FRONT_SLIP = 3
const FRONT_LAG = 0.26
const REAR_SLIP = 4.5
// Slip beyond that (m/s) for a full slide.
const FRONT_SPAN = 6
const REAR_SPAN = 8

// Water under the tires: loud in a puddle, and a thin hiss off wet tires after it.
const WATER_LEVEL = 1.5
const WET_LEVEL = 0.3
const WATER_SPEED = 20

// Into the sfx bus. A full screech cuts through the engine around its own pitch.
const SKID_LEVEL = 1.8 * 10 ** (10 / 20)

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v))
}

// Scales to a peak of 1.
function normalize(data) {
  let peak = 1e-6
  for (const v of data) peak = Math.max(peak, Math.abs(v))
  for (let i = 0; i < data.length; i++) data[i] /= peak
}

// Deep noise that shakes the pitch of the screech.
function rumbleBuffer(ctx) {
  const buffer = ctx.createBuffer(1, ctx.sampleRate * LOOP, ctx.sampleRate)
  const data = buffer.getChannelData(0)
  const white = Float32Array.from(data, () => Math.random() * 2 - 1)
  // Two rounds over the same noise, so the end runs into the start without a click.
  let b = 0
  for (let round = 0; round < 2; round++) {
    for (let i = 0; i < data.length; i++) {
      b = 0.985 * b + white[i] * 0.2
      data[i] = b
    }
  }
  normalize(data)
  return buffer
}

// Rubber letting go in patches: short bursts of soft noise at random times and sizes.
function scrubBuffer(ctx) {
  const rate = ctx.sampleRate
  const buffer = ctx.createBuffer(1, rate * LOOP, rate)
  const data = buffer.getChannelData(0)
  for (let n = 0; n < BURSTS * LOOP; n++) {
    const at = Math.floor(Math.random() * data.length)
    const decay = 0.003 + Math.random() * 0.007
    const size = 0.3 + Math.random() ** 2 * 0.7
    // A bigger one sounds duller.
    const dull = 1 - Math.exp((-2 * Math.PI * (2200 - 1500 * size)) / rate)
    const length = Math.floor(decay * 6 * rate)
    let low = 0
    for (let i = 0; i < length; i++) {
      low += (Math.random() * 2 - 1 - low) * dull
      data[(at + i) % data.length] += low * Math.exp(-i / rate / decay) * size
    }
  }
  normalize(data)
  return buffer
}

function filter(ctx, type, hz, q) {
  const node = ctx.createBiquadFilter()
  node.type = type
  node.frequency.value = hz
  node.Q.value = q
  return node
}

function gain(ctx, value) {
  const node = ctx.createGain()
  node.gain.value = value
  return node
}

function loop(ctx, buffer) {
  const node = ctx.createBufferSource()
  node.buffer = buffer
  node.loop = true
  return node
}

// How hard one tire slides, 0..1. The tire smoke in juice.js follows it too.
export function sliding(w, speed) {
  const s = w.front
    ? clamp((w.slip - FRONT_SLIP - FRONT_LAG * speed) / FRONT_SPAN, 0, 1)
    : clamp((w.slip - REAR_SLIP) / REAR_SPAN, 0, 1)
  return s * s * (3 - 2 * s)
}

// How loud the screech is, 0..1. Slip decides it, so a clean fast corner stays quiet and wheelspin or a drift sings.
function screech(wheels, speed) {
  let skid = 0
  for (const w of wheels) if (w.grounded && w.paved) skid += sliding(w, speed)
  // Two sliding tires are already a full screech.
  return clamp(skid / 2, 0, 1)
}

// Builds the voice into ctx, silent. `out` is not connected anywhere.
export function createTireVoice(ctx) {
  const out = ctx.createStereoPanner()

  const ground = createGroundVoice(ctx)
  ground.out.connect(out)

  // Screech: two rough tones a little apart, their pitch shaken by noise, ringing in the rubber.
  const shake = loop(ctx, rumbleBuffer(ctx))
  const shakeLow = filter(ctx, 'lowpass', 90, 0.5)
  const shakeDepth = gain(ctx, 260)
  shake.connect(shakeLow).connect(shakeDepth)
  const ring = filter(ctx, 'bandpass', SCREECH_LOW * 1.1, 1.6)
  const tones = [1, 1.27].map((ratio, i) => {
    const osc = ctx.createOscillator()
    osc.type = 'sawtooth'
    osc.frequency.value = SCREECH_LOW * ratio
    shakeDepth.connect(osc.frequency)
    osc.connect(gain(ctx, i ? 0.35 : 0.6)).connect(ring)
    return { osc, ratio }
  })
  // The scrub of rubber under the tone.
  const scrub = loop(ctx, scrubBuffer(ctx))
  scrub.playbackRate.value = 2.2
  scrub.connect(gain(ctx, 0.5)).connect(ring)
  const soft = filter(ctx, 'lowpass', 4200, 0.5)
  const skid = gain(ctx, 0)
  ring.connect(soft).connect(skid).connect(out)

  // Water: the same patchy noise played faster, wide and bright.
  const wash = loop(ctx, scrub.buffer)
  wash.playbackRate.value = 1.7
  const washBand = filter(ctx, 'bandpass', 1800, 0.35)
  const water = gain(ctx, 0)
  wash.connect(washBand).connect(water).connect(out)

  const t = ctx.currentTime
  wash.start(t, 2)
  shake.start(t)
  scrub.start(t)
  for (const tone of tones) tone.osc.start(t)

  return {
    out,
    // hear 0..1 is how well the camera hears the truck.
    update(now, wheels, speed, hear, pan) {
      const loud = screech(wheels, speed)
      ground.update(now, wheels, speed, hear, (w) => sliding(w, speed))
      // Bites quickly, lets go a little slower.
      skid.gain.setTargetAtTime(SKID_LEVEL * loud * hear, now, loud > 0 ? 0.04 : 0.07)
      if (loud > 0) {
        const hz = SCREECH_LOW + (SCREECH_HIGH - SCREECH_LOW) * loud
        for (const { osc, ratio } of tones) osc.frequency.setTargetAtTime(hz * ratio, now, 0.09)
        ring.frequency.setTargetAtTime(hz * 1.1, now, 0.09)
      }
      const pace = clamp(speed / WATER_SPEED, 0, 1)
      let deep = 0
      let damp = 0
      for (const w of wheels) {
        if (!w.grounded) continue
        deep = Math.max(deep, w.water ?? 0)
        damp += (w.wet ?? 0) / 4
      }
      const splashing = Math.max(WATER_LEVEL * deep, WET_LEVEL * damp) * pace * hear
      water.gain.setTargetAtTime(splashing, now, deep ? 0.02 : 0.12)
      washBand.frequency.setTargetAtTime(deep ? 1100 + 900 * pace : 3200, now, 0.08)
      out.pan.setTargetAtTime(pan, now, 0.08)
    },
    silence(now) {
      ground.silence(now)
      skid.gain.setTargetAtTime(0, now, 0.015)
      water.gain.setTargetAtTime(0, now, 0.015)
    },
  }
}

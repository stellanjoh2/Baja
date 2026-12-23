// Procedural tire sound for the player's truck. On gravel and dirt: a low rumble with stones
// crunching in it, under the recorded gravel in juice.js. On asphalt: a rubber screech when the
// tires slide, and nothing while they roll cleanly.

// Loop length of the baked noise, s. Long enough that the repeat doesn't show.
const LOOP = 7
// Gravel rumble: lowpass from a slow roll to full speed, Hz.
const RUMBLE_LOW = 300
const RUMBLE_HIGH = 700
// How much higher gravel sounds in a full drift: 0.25 is about four semitones.
const DRIFT_PITCH = 0.25
// Kept well under the stones: on its own the rumble is just deep noise.
const RUMBLE_GAIN = 0.5
const CRUNCH_GAIN = 0.75
const CRUNCH_TOP = 1800
// Stones per second in the baked loop. Its playback rate follows the speed.
const STONES = 280
// Ground speed (m/s) where gravel starts and where it is full.
const GRAVEL_SLOW = 1
const GRAVEL_FAST = 24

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

// Into the sfx bus. Full gravel is about 3 dB under the engine on full gas, so the engine leads.
// A full screech cuts through the engine around its own pitch.
const GRAVEL_LEVEL = 2.3 * 10 ** (10 / 20)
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

// Stones knocked loose: short bursts of soft noise at random times and sizes. Noise, never a tone:
// pitched knocks blur into a gobbling voice.
function crunchBuffer(ctx) {
  const rate = ctx.sampleRate
  const buffer = ctx.createBuffer(1, rate * LOOP, rate)
  const data = buffer.getChannelData(0)
  for (let n = 0; n < STONES * LOOP; n++) {
    const at = Math.floor(Math.random() * data.length)
    const decay = 0.003 + Math.random() * 0.007
    const size = 0.3 + Math.random() ** 2 * 0.7
    // A bigger stone sounds duller.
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

// Loudness of each part from the wheels: { gravel, dig, skid }, each 0..1.
// Slip decides the skid, so a clean fast corner stays quiet and wheelspin or a drift sings.
export function tireMix(wheels, speed) {
  let dirt = 0
  let dig = 0
  let skid = 0
  for (const w of wheels) {
    if (!w.grounded) continue
    if (w.paved) {
      skid += sliding(w, speed)
    } else {
      dirt++
      dig += sliding(w, speed)
    }
  }
  const count = wheels.length || 1
  const roll = clamp((speed - GRAVEL_SLOW) / (GRAVEL_FAST - GRAVEL_SLOW), 0, 1)
  return {
    // Digging in is heard even from a standstill.
    gravel: (dirt / count) * clamp(roll ** 1.3 * 0.8 + (dig / count) * 0.45, 0, 1),
    dig: dig / count,
    // Two sliding tires are already a full screech.
    skid: clamp(skid / 2, 0, 1),
  }
}

// Builds the voice into ctx, silent. `out` is not connected anywhere.
export function createTireVoice(ctx) {
  const out = ctx.createStereoPanner()

  // Gravel.
  const rumble = loop(ctx, rumbleBuffer(ctx))
  const rumbleLow = filter(ctx, 'lowpass', RUMBLE_LOW, 0.7)
  // Below this it only booms and eats headroom.
  const rumbleHigh = filter(ctx, 'highpass', 150, 0.7)
  const rumbleGain = gain(ctx, RUMBLE_GAIN)
  const crunch = loop(ctx, crunchBuffer(ctx))
  const crunchGain = gain(ctx, CRUNCH_GAIN)
  const gravel = gain(ctx, 0)
  rumble.connect(rumbleHigh).connect(rumbleLow).connect(rumbleGain).connect(gravel)
  // Keeps the gravel low-pitched.
  const crunchLow = filter(ctx, 'lowpass', CRUNCH_TOP, 0.6)
  crunch.connect(crunchLow).connect(crunchGain).connect(gravel)
  gravel.connect(out)

  // Screech: two rough tones a little apart, their pitch shaken by noise, ringing in the rubber.
  const shake = loop(ctx, rumble.buffer)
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
  const scrub = loop(ctx, crunch.buffer)
  scrub.playbackRate.value = 2.2
  scrub.connect(gain(ctx, 0.5)).connect(ring)
  const soft = filter(ctx, 'lowpass', 4200, 0.5)
  const skid = gain(ctx, 0)
  ring.connect(soft).connect(skid).connect(out)

  const t = ctx.currentTime
  rumble.start(t)
  crunch.start(t)
  // Offset, so the shake doesn't follow the rumble.
  shake.start(t, LOOP / 2)
  scrub.start(t)
  for (const tone of tones) tone.osc.start(t)

  return {
    out,
    // hear 0..1 is how well the camera hears the truck.
    update(now, wheels, speed, hear, pan) {
      const mix = tireMix(wheels, speed)
      const pace = clamp(speed / 34, 0, 1)
      const lift = 1 + DRIFT_PITCH * mix.dig
      gravel.gain.setTargetAtTime(GRAVEL_LEVEL * mix.gravel * hear, now, 0.07)
      rumbleLow.frequency.setTargetAtTime((RUMBLE_LOW + (RUMBLE_HIGH - RUMBLE_LOW) * pace) * lift, now, 0.1)
      crunchLow.frequency.setTargetAtTime(CRUNCH_TOP * lift, now, 0.1)
      rumble.playbackRate.setTargetAtTime((0.75 + 0.4 * pace) * lift, now, 0.1)
      crunch.playbackRate.setTargetAtTime((0.6 + 0.5 * pace + 0.15 * mix.dig) * lift, now, 0.1)
      // Bites quickly, lets go a little slower.
      skid.gain.setTargetAtTime(SKID_LEVEL * mix.skid * hear, now, mix.skid > 0 ? 0.04 : 0.07)
      if (mix.skid > 0) {
        const hz = SCREECH_LOW + (SCREECH_HIGH - SCREECH_LOW) * mix.skid
        for (const { osc, ratio } of tones) osc.frequency.setTargetAtTime(hz * ratio, now, 0.09)
        ring.frequency.setTargetAtTime(hz * 1.1, now, 0.09)
      }
      out.pan.setTargetAtTime(pan, now, 0.08)
    },
    silence(now) {
      gravel.gain.setTargetAtTime(0, now, 0.015)
      skid.gain.setTargetAtTime(0, now, 0.015)
    },
  }
}

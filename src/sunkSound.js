// The truck driven under water in the sinking scene (cameras/sink.js): a drowned engine growling low, and the tires
// thrashing the water. Procedural. It exists only while the pedals are used down there.
//
// Under water every source plays an octave down (slowmoAudio.js), so the pitches here are doubled to be heard as
// written. The whole mix is also cut off softly above 420 Hz there, which is most of the muffle.
const OCTAVE = 2

// Engine firing rate, Hz, idling and flat out. What a laptop speaker plays of it is the upper harmonics.
const FIRE_LOW = 43
const FIRE_HIGH = 102
const FIRE_HARMONICS = [0.8, 1, 0.75, 0.7, 0.5, 0.42, 0.3, 0.22, 0.15, 0.1]
// Tread blocks slapping the water, a second.
const SLAP_LOW = 5
const SLAP_HIGH = 17
const ENGINE_GAIN = 0.34
const WASH_GAIN = 1.7
// Both together, into the engine bus.
const LEVEL = 1.6

function wave(ctx, harmonics, cosine) {
  const real = new Float32Array(harmonics.length + 1)
  const imag = new Float32Array(harmonics.length + 1)
  harmonics.forEach((a, i) => { (cosine ? real : imag)[i + 1] = a })
  return ctx.createPeriodicWave(real, imag, { disableNormalization: true })
}

// noise: a loop of white noise. Starts silent; `out` is not connected anywhere.
export function createSunkMotor(ctx, noise) {
  const osc = (shape) => {
    const node = ctx.createOscillator()
    if (shape) node.setPeriodicWave(shape)
    return node
  }
  const gain = (value) => {
    const node = ctx.createGain()
    node.gain.value = value
    return node
  }
  const filter = (type, hz, q) => {
    const node = ctx.createBiquadFilter()
    node.type = type
    node.frequency.value = hz
    node.Q.value = q
    return node
  }
  const out = gain(0)

  // The growl, its beat uneven like cylinders missing.
  const fire = osc(wave(ctx, FIRE_HARMONICS))
  const muffle = filter('lowpass', 260, 1)
  const growl = gain(ENGINE_GAIN)
  const lope = osc()
  const lopeDepth = gain(ENGINE_GAIN * 0.45)
  fire.connect(muffle).connect(growl).connect(out)
  lope.connect(lopeDepth).connect(growl.gain)

  // The wash: dull noise in short whops with a gap after each.
  const water = ctx.createBufferSource()
  water.buffer = noise
  water.loop = true
  const band = filter('bandpass', 240, 0.9)
  const wash = gain(WASH_GAIN)
  const slap = osc(wave(ctx, [-0.4375, 0.21875, -0.0625, 0.0078125], true))
  const slapDepth = gain(WASH_GAIN * 1.2)
  water.connect(band).connect(wash).connect(out)
  slap.connect(slapDepth).connect(wash.gain)

  const sources = [fire, lope, water, slap]
  for (const node of sources) node.start()

  return {
    out,
    // drive: how hard the tires spin, 0 to 1.
    update(now, drive) {
      // Never a flat tone: the water loads it unevenly.
      const strain = 1 + 0.03 * Math.sin(now * 9.1) + 0.022 * Math.sin(now * 23.7 + 1)
      const hz = (FIRE_LOW + (FIRE_HIGH - FIRE_LOW) * drive) * strain * OCTAVE
      fire.frequency.setTargetAtTime(hz, now, 0.05)
      lope.frequency.setTargetAtTime(hz / 4, now, 0.05)
      muffle.frequency.setTargetAtTime(290 + 410 * drive, now, 0.08)
      band.frequency.setTargetAtTime(230 + 160 * drive, now, 0.08)
      slap.frequency.setTargetAtTime((SLAP_LOW + (SLAP_HIGH - SLAP_LOW) * drive) * strain * OCTAVE, now, 0.05)
      out.gain.setTargetAtTime(LEVEL * Math.min(1, drive * 1.6) ** 1.3, now, 0.06)
    },
    stop(now) {
      out.gain.setTargetAtTime(0, now, 0.05)
      for (const node of sources) node.stop(now + 0.4)
      fire.onended = () => out.disconnect()
    },
  }
}

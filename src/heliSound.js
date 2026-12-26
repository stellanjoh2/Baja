import { createGimbalSound } from './gimbalSound.js'
import { outputFor } from './slowmoAudio.js'

// Procedural helicopter, modelled on a close recorded pass (freesound 49483, lorenzosu):
// the main rotor's blade pass at ~21.4 Hz chops a band of rotor-wash noise (most of it
// between 120 Hz and 1 kHz, falling steeply above 2 kHz), over a steady tail/turbine
// tone at ~55 Hz with a strong octave. The blade pass also sounds on its own as a low
// thump with its 2nd and 3rd harmonics. Same build as the drone's whizz in drone.js.

// Blade-pass rate at cruise, Hz.
const BLADE_HZ = 21.4
// Tail rotor / turbine tone, Hz, and its harmonics (fundamental first).
const TAIL_HZ = 54.8
const TAIL_HARMONICS = [1, 0.8, 0, 0.22]
// The blade pass heard as a tone: 21.4, 42.8, 64.2 Hz.
const THUMP_HARMONICS = [1, 0.55, 0.5, 0.2]
// Levels of the three layers, relative to one another.
const TAIL_GAIN = 0.32
const THUMP_GAIN = 0.2
const WASH_GAIN = 1
// Rotor wash noise band, Hz.
const WASH_LOW = 230
const WASH_HIGH = 1600
// How hard the blades chop the wash: 0 steady, higher is a harder whop. More under load.
const CHOP_DEPTH = 1.25
const CHOP_LOAD = 0.3
// Voice RMS ~0.2 at full gain: about 9 dB over the old recorded loop, which was too quiet to notice.
const VOICE_TRIM = 0.34

// Hearing range, metres: full inside FULL, gone past HEAR. He spends most of the lap 40 to 60 m from the
// camera, so the fade is steep: a murmur up there, and loud only when he comes down for a pass.
const HEAR_DIST = 140
const FULL_DIST = 20
const FADE_POWER = 4
// Close pass, still under the music.
export const HELI_LEVEL = 0.22 * 10 ** (8 / 20)
// Above this his blades are rounded off, up to the most they can reach, so a boosted close-up doesn't crackle. His
// ordinary close pass peaks just under it and goes through untouched.
const ROUND_FROM = 0.6
const ROUND_TO = 0.85
// How fast his level moves, and for a moment after a cut, so the sound cuts with the picture. Seconds.
const EASE = 0.18
const CUT_EASE = 0.03
const CUT_FOR = 0.15
// Brightness: a muffled thud at the edge of hearing, the full wash close by.
const FAR_CUTOFF = 700
const NEAR_CUTOFF = 7000
// Doppler, a little exaggerated so a low flyby bends audibly.
const DOPPLER = 1.6
const SOUND_SPEED = 343
// Cruise speed for the load, m/s.
const CRUISE = 30
// Suspend the audio clock after this long silent.
const IDLE = 2

function periodic(ctx, harmonics, cosine = false) {
  const real = new Float32Array(harmonics.length + 1)
  const imag = new Float32Array(harmonics.length + 1)
  harmonics.forEach((a, i) => {
    if (cosine) real[i + 1] = a
    else imag[i + 1] = a
  })
  return ctx.createPeriodicWave(real, imag, { disableNormalization: true })
}

// Builds the voice into ctx. Returns its nodes; `out` is not connected anywhere.
export function buildHeliVoice(ctx) {
  const out = ctx.createGain()
  out.gain.value = VOICE_TRIM

  // Tail/turbine tone.
  const tail = ctx.createOscillator()
  tail.setPeriodicWave(periodic(ctx, TAIL_HARMONICS))
  tail.frequency.value = TAIL_HZ
  const tailGain = ctx.createGain()
  tailGain.gain.value = TAIL_GAIN
  tail.connect(tailGain)
  tailGain.connect(out)

  // Blade pass as a tone.
  const thump = ctx.createOscillator()
  thump.setPeriodicWave(periodic(ctx, THUMP_HARMONICS))
  thump.frequency.value = BLADE_HZ
  const thumpGain = ctx.createGain()
  thumpGain.gain.value = THUMP_GAIN
  thump.connect(thumpGain)
  thumpGain.connect(out)

  // Rotor wash, chopped by the blades.
  const noise = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate)
  const data = noise.getChannelData(0)
  // Brown above ~140 Hz (-6 dB an octave), like the recording's wash.
  let b = 0
  for (let i = 0; i < data.length; i++) {
    b = 0.98 * b + (Math.random() * 2 - 1) * 0.2
    data[i] = b
  }
  const wash = ctx.createBufferSource()
  wash.buffer = noise
  wash.loop = true
  const low = ctx.createBiquadFilter()
  low.type = 'highpass'
  low.frequency.value = WASH_LOW
  low.Q.value = 0.7
  const high = ctx.createBiquadFilter()
  high.type = 'lowpass'
  high.frequency.value = WASH_HIGH
  high.Q.value = 0.5
  const chop = ctx.createGain()
  chop.gain.value = WASH_GAIN
  wash.connect(low)
  low.connect(high)
  high.connect(chop)
  chop.connect(out)
  // Slap shape: a raised cosine to the 4th, a short whop with a gap after it, as a zero-mean
  // wave (it swings between -0.27 and 0.73) that swings the wash's gain around WASH_GAIN.
  const slap = ctx.createOscillator()
  slap.setPeriodicWave(periodic(ctx, [-0.4375, 0.21875, -0.0625, 0.0078125], true))
  slap.frequency.value = BLADE_HZ
  const slapDepth = ctx.createGain()
  slapDepth.gain.value = WASH_GAIN * CHOP_DEPTH
  slap.connect(slapDepth)
  slapDepth.connect(chop.gain)

  const t = ctx.currentTime
  tail.start(t)
  thump.start(t)
  slap.start(t)
  wash.start(t)
  return { out, tail, thump, slap, slapDepth, high }
}

// A straight line up to ROUND_FROM, then a bend that never passes ROUND_TO. The curve covers -1 to 1, so what goes in
// is scaled down first and louder peaks still land on it.
const ROUND_IN = 4
export function createRounder(ctx) {
  const curve = new Float32Array(4097)
  const room = ROUND_TO - ROUND_FROM
  for (let i = 0; i < curve.length; i++) {
    const x = ((i / (curve.length - 1)) * 2 - 1) * ROUND_IN
    const a = Math.abs(x)
    curve[i] = Math.sign(x) * (a < ROUND_FROM ? a : ROUND_FROM + room * Math.tanh((a - ROUND_FROM) / room))
  }
  const input = ctx.createGain()
  input.gain.value = 1 / ROUND_IN
  const output = ctx.createWaveShaper()
  output.curve = curve
  input.connect(output)
  return { input, output }
}

export function createHeliAudio() {
  let ctx = null
  let failed = false
  let nodes = null
  let quietFor = 0
  let clock = 0
  let have = false
  let lastX = 0
  let lastY = 0
  let lastZ = 0
  let lastLX = 0
  let lastLY = 0
  let lastLZ = 0
  // Steps left to start the velocities over: his jump and the camera's come a frame apart.
  let cutSteps = 0
  let cutAt = -Infinity
  // Heli and listener velocities, smoothed, for the Doppler shift and rotor load.
  let vx = 0
  let vy = 0
  let vz = 0
  let lvx = 0
  let lvy = 0
  let lvz = 0

  function build() {
    const voice = buildHeliVoice(ctx)
    const tone = ctx.createBiquadFilter()
    tone.type = 'lowpass'
    tone.frequency.value = NEAR_CUTOFF
    tone.Q.value = 0.7
    const pan = ctx.createStereoPanner()
    const level = ctx.createGain()
    level.gain.value = 0
    voice.out.connect(tone)
    tone.connect(pan)
    pan.connect(level)
    const rounder = createRounder(ctx)
    level.connect(rounder.input)
    rounder.output.connect(outputFor(ctx, 'world'))
    return { ...voice, tone, pan, level, gimbal: createGimbalSound(ctx, rounder.input) }
  }

  return {
    resume() {
      if (failed) return
      const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext
      if (!Ctor) {
        failed = true
        return
      }
      try {
        if (!ctx) ctx = new Ctor()
        if (!nodes) nodes = build()
        if (ctx.state === 'suspended' && quietFor < IDLE) ctx.resume().catch(() => {})
      } catch (err) {
        try {
          ctx?.close()
        } catch (closeErr) {}
        ctx = null
        nodes = null
        failed = true
      }
    },
    // The picture cuts to him somewhere else: no Doppler from the jump, however short.
    cut() {
      cutSteps = 2
      cutAt = clock
    },
    // The motors of the camera under his nose: seconds into the shots of it, or null outside them. `cues`: the menu's,
    // or else the intro's.
    camera(t, cues) {
      nodes?.gimbal.at(t, cues)
    },
    // dt in real seconds. l: listener { x, y, z, rx, rz } with rx, rz its right vector. boost: times his usual level.
    update(dt, x, y, z, l, silent, boost = 1) {
      if (!nodes || !ctx || !(dt > 0)) return
      clock += dt
      // Velocities from movement. A jump means a camera cut or a reset: start over.
      const hx = x - lastX
      const hy = y - lastY
      const hz = z - lastZ
      const jx = l.x - lastLX
      const jy = l.y - lastLY
      const jz = l.z - lastLZ
      lastX = x
      lastY = y
      lastZ = z
      lastLX = l.x
      lastLY = l.y
      lastLZ = l.z
      if (cutSteps > 0) {
        cutSteps--
        have = false
      }
      const k = 1 - Math.exp(-dt / 0.12)
      if (!have || hx * hx + hy * hy + hz * hz > 900) {
        vx = vy = vz = 0
      } else {
        vx += (hx / dt - vx) * k
        vy += (hy / dt - vy) * k
        vz += (hz / dt - vz) * k
      }
      if (!have || jx * jx + jy * jy + jz * jz > 400) {
        lvx = lvy = lvz = 0
      } else {
        lvx += (jx / dt - lvx) * k
        lvy += (jy / dt - lvy) * k
        lvz += (jz / dt - lvz) * k
      }
      have = true

      const dx = x - l.x
      const dy = y - l.y
      const dz = z - l.z
      const d = Math.hypot(dx, dy, dz) || 1e-3
      const fade = silent ? 0 : clamp((HEAR_DIST - d) / (HEAR_DIST - FULL_DIST), 0, 1)
      const near = fade ** FADE_POWER
      const now = ctx.currentTime
      if (fade <= 0) {
        quietFor += dt
        if (quietFor < IDLE) {
          try {
            nodes.level.gain.setTargetAtTime(0, now, 0.18)
          } catch (err) {}
        } else if (ctx.state === 'running') ctx.suspend().catch(() => {})
        return
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {})
      quietFor = 0

      // Closing speed along the line between them, positive when he comes at the camera.
      const closing = -((vx - lvx) * dx + (vy - lvy) * dy + (vz - lvz) * dz) / d
      const doppler = clamp(SOUND_SPEED / (SOUND_SPEED - clamp(closing * DOPPLER, -90, 90)), 0.8, 1.3)
      // Rotor load: faster and climbing works the blades harder. A slow drift keeps it alive.
      const load = clamp(Math.hypot(vx, vz) / CRUISE + Math.max(0, vy) * 0.08, 0, 1.4)
      const drift = 1 + 0.012 * Math.sin(clock * 0.7) + 0.006 * Math.sin(clock * 1.9)
      const blade = BLADE_HZ * (0.97 + 0.05 * load) * drift * doppler
      const side = clamp((dx * l.rx + dz * l.rz) / d, -1, 1)
      try {
        nodes.thump.frequency.setTargetAtTime(blade, now, 0.08)
        nodes.slap.frequency.setTargetAtTime(blade, now, 0.08)
        nodes.tail.frequency.setTargetAtTime(TAIL_HZ * (0.98 + 0.04 * load) * doppler, now, 0.08)
        nodes.slapDepth.gain.setTargetAtTime(WASH_GAIN * (CHOP_DEPTH + CHOP_LOAD * Math.min(load, 1)), now, 0.12)
        nodes.high.frequency.setTargetAtTime(WASH_HIGH * doppler, now, 0.08)
        nodes.tone.frequency.setTargetAtTime(FAR_CUTOFF + (NEAR_CUTOFF - FAR_CUTOFF) * near, now, 0.12)
        nodes.pan.pan.setTargetAtTime(side * 0.6 * fade, now, 0.12)
        nodes.level.gain.setTargetAtTime(HELI_LEVEL * near * boost, now, clock - cutAt < CUT_FOR ? CUT_EASE : EASE)
      } catch (err) {}
    },
  }
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v))
}

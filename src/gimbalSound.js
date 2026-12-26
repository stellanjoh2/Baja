// The motors of the camera under the helicopter's nose, for the race intro's close-up of it (cameras/introLens.js) and
// the start menu's (cameras/menuWatch.js): the one that turns and tips it, a finer one that zooms its lens, and the beeps
// when it has focus. They are little brothers of the pit crew's wheel guns, made of the same parts (wheelGunSound.js) but
// calm. Each holds one pitch: a whine that climbs and falls sounded like a cartoon, and noise alone like hiss. Each cue is
// worked out once into a buffer and played like a recording. Listen at /sounds.html.
import { LENS_CUES } from './cameras/introLens.js'
import { MENU_CUES } from './cameras/menuWatch.js'
import { smallMotor } from './wheelGunSound.js'

// Loudness of a running motor (RMS, of full scale), and of a beep.
const MOTOR_LEVEL = 0.063
const BEEP_LEVEL = 0.068
const BEEP_HZ = 1900
const BEEP_FOR = 0.05
// `gimbal` turns and tips the camera, `lens` zooms it. Above `muffle` (Hz) the sound fades away, as if heard through
// the camera's housing: lower is duller.
const MOTORS = {
  gimbal: { hz: 700, breath: 0.24, ticks: 38, tick: 0.24, muffle: 2200 },
  lens: { hz: 1080, breath: 0.18, ticks: 64, tick: 0.08, muffle: 2800 },
}
// A cue this far gone when the sound comes on is left out.
const LATE = 0.1

// Two gentle low-passes in a row, 12 dB an octave.
function muffled(data, rate, hz) {
  const k = 1 - Math.exp((-2 * Math.PI * hz) / rate)
  let a = 0
  let b = 0
  return data.map((v) => {
    a += (v - a) * k
    b += (a - b) * k
    return b
  })
}

function motorTurn(length, rate, motor) {
  const data = muffled(smallMotor(length, rate, motor), rate, motor.muffle)
  const level = MOTOR_LEVEL / Math.sqrt(data.reduce((sum, v) => sum + v * v, 0) / data.length)
  return data.map((v) => v * level)
}

function focusBeep(rate) {
  const data = new Float32Array(Math.round(BEEP_FOR * rate))
  for (let i = 0; i < data.length; i++) {
    const t = i / rate
    const edge = Math.min(1, t / 0.002, (BEEP_FOR - t) / 0.02)
    data[i] = Math.sin(2 * Math.PI * BEEP_HZ * t) * edge * BEEP_LEVEL * Math.SQRT2
  }
  return data
}

export const samples = (cue, rate) => (cue.for ? motorTurn(cue.for, rate, MOTORS[cue.motor]) : focusBeep(rate)).map((v) => v * (cue.level ?? 1))

// Plays into `out`. The buffers are made one at a time after the sound starts, so none of them is felt.
export function createGimbalSound(ctx, out) {
  // By cue. The menu's turns are all alike and share one.
  const buffers = new Map()
  const jobs = [MENU_CUES[0], ...LENS_CUES]
  const playing = new Set()
  let last = null
  let lastCues = null

  const make = () => {
    const cue = jobs.shift()
    const data = samples(cue, ctx.sampleRate)
    const buffer = ctx.createBuffer(1, data.length, ctx.sampleRate)
    buffer.copyToChannel(data, 0)
    for (const each of cue === MENU_CUES[0] ? MENU_CUES : [cue]) buffers.set(each, buffer)
    if (jobs.length > 0) setTimeout(make, 60)
  }
  setTimeout(make, 400)

  function play(buffer) {
    const source = ctx.createBufferSource()
    const gain = ctx.createGain()
    source.buffer = buffer
    source.connect(gain).connect(out)
    const voice = { source, gain }
    playing.add(voice)
    source.onended = () => playing.delete(voice)
    source.start()
  }

  return {
    // `t`: seconds since the picture cut to the camera, every frame, or null when it is not on it.
    at(t, cues = LENS_CUES) {
      if (t === null) {
        // Skipped, paused or muted mid-turn.
        for (const { source, gain } of playing) {
          gain.gain.setTargetAtTime(0, ctx.currentTime, 0.01)
          source.stop(ctx.currentTime + 0.06)
        }
        playing.clear()
        last = null
        return
      }
      const from = last === null || t < last || cues !== lastCues ? t - LATE : last
      last = t
      lastCues = cues
      // A clock standing still would save them up and play them all at once.
      if (ctx.state !== 'running') return
      for (const cue of cues) {
        if (cue.at > from && cue.at <= t && buffers.has(cue)) play(buffers.get(cue))
      }
    },
  }
}

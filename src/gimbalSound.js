// The motors of the camera under the helicopter's nose, for the race intro's close-up of it (cameras/introLens.js): the
// one that turns and tips it, a finer one that zooms its lens, and the beeps when it has focus. They are little brothers
// of the pit crew's wheel guns, made of the same parts (wheelGunSound.js) but calm. Each holds one pitch: a whine that
// climbs and falls sounded like a cartoon, and noise alone like hiss. Each cue is worked out once into a buffer and
// played like a recording. Listen at /sounds.html.
import { LENS_CUES } from './cameras/introLens.js'
import { smallMotor } from './wheelGunSound.js'

// Loudness of a running motor (RMS, of full scale), and of a beep.
const MOTOR_LEVEL = 0.063
const BEEP_LEVEL = 0.068
const BEEP_HZ = 1900
const BEEP_FOR = 0.05
// `gimbal` turns and tips the camera, `lens` zooms it.
const MOTORS = {
  gimbal: { hz: 700, breath: 0.24, ticks: 38, tick: 0.24 },
  lens: { hz: 1080, breath: 0.18, ticks: 64, tick: 0.08 },
}
// A cue this far gone when the sound comes on is left out.
const LATE = 0.1

function motorTurn(length, rate, motor) {
  const data = smallMotor(length, rate, motor)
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
  const buffers = []
  const playing = new Set()
  let last = null

  const make = () => {
    const data = samples(LENS_CUES[buffers.length], ctx.sampleRate)
    const buffer = ctx.createBuffer(1, data.length, ctx.sampleRate)
    buffer.copyToChannel(data, 0)
    buffers.push(buffer)
    if (buffers.length < LENS_CUES.length) setTimeout(make, 60)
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
    at(t) {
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
      const from = last === null || t < last ? t - LATE : last
      last = t
      LENS_CUES.forEach((cue, i) => {
        if (cue.at > from && cue.at <= t && buffers[i]) play(buffers[i])
      })
    },
  }
}

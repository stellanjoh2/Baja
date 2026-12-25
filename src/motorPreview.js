// Dev page for the motors of the helicopter's camera (sounds.html): each alone, or the whole intro cut as the game times
// it, with or without his rotor. And the pit crew's wheel gun, which they take after, to compare.
import { LOOK_ROTOR } from './cameras/introFlight.js'
import { LENS_CUES, WAKE_FOR, WATCH_FOR } from './cameras/introLens.js'
import { samples } from './gimbalSound.js'
import { buildHeliVoice, createRounder, HELI_LEVEL } from './heliSound.js'
import { CLOSE_BOOST } from './helicopter.js'
import { LENS_CUT } from './race.js'
import { wheelGun } from './wheelGunSound.js'

const rotor = document.getElementById('rotor')
let ctx = null

// `only`: one motor, or the gun, by itself. Otherwise the whole cut.
function play(only) {
  ctx?.close()
  ctx = new AudioContext()
  const at = ctx.currentTime + 0.1
  const out = createRounder(ctx)
  out.output.connect(ctx.destination)
  const cues = only === 'gun' ? [{ at: 0 }] : only ? [0, 0.8].map((t) => ({ at: t, for: 0.5, motor: only, level: 2.7 })) : LENS_CUES
  for (const cue of cues) {
    const data = only === 'gun' ? wheelGun('off', ctx.sampleRate).map((v) => v * 0.5) : samples(cue, ctx.sampleRate)
    const source = ctx.createBufferSource()
    source.buffer = ctx.createBuffer(1, data.length, ctx.sampleRate)
    source.buffer.copyToChannel(data, 0)
    source.connect(out.input)
    source.start(at + cue.at)
  }
  if (only || rotor.getAttribute('aria-pressed') !== 'true') return
  const level = ctx.createGain()
  level.gain.setValueAtTime(HELI_LEVEL * CLOSE_BOOST, 0)
  level.gain.setValueAtTime(HELI_LEVEL * CLOSE_BOOST * LOOK_ROTOR, at + WAKE_FOR)
  // About as the game has it in the view through the lens.
  level.gain.setValueAtTime(HELI_LEVEL * 0.7, at + WATCH_FOR)
  level.gain.setValueAtTime(0, at + LENS_CUT)
  buildHeliVoice(ctx).out.connect(level).connect(out.input)
}

for (const kind of ['gimbal', 'lens', 'gun']) document.getElementById(kind).addEventListener('click', () => play(kind))
document.getElementById('cut').addEventListener('click', () => play())
rotor.addEventListener('click', () => rotor.setAttribute('aria-pressed', String(rotor.getAttribute('aria-pressed') !== 'true')))

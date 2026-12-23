// Controller vibration: what is sent to the pad for hits, landings, nitro and ground.
// Run: node scripts/rumble.test.mjs
import assert from 'node:assert/strict'
import { previewRumbleOn, rumbleHit, rumbleScrape, updateRumble } from '../src/game/rumble.js'
import { setSetting } from '../src/settings.js'

const sent = []
let resets = 0
const pad = { vibrationActuator: {
  playEffect: (type, e) => { assert.equal(type, 'dual-rumble'); sent.push(e); return Promise.resolve('complete') },
  reset: () => { resets++; return Promise.resolve('complete') },
} }
const wheels = (paved, grounded = true) => Array.from({ length: 4 }, () => ({ paved, grounded }))
const calm = { impact: 0, frontSlam: 0, nitro: 0, speed: 30, slip: 0, wheels: wheels(true) }
// Runs at 60 fps; `first` is the sample of the first frame. Returns what was sent.
function run(seconds, sample = calm, first = sample, { live = true, on = pad } = {}) {
  sent.length = 0
  const frames = Math.round(seconds * 60)
  for (let i = 0; i < frames; i++) updateRumble(1 / 60, on, live, i ? sample : first)
  return [...sent]
}

assert.equal(run(1).length, 0, 'silent on smooth asphalt')

const soft = run(1, calm, { ...calm, impact: 4 })
const hard = run(1, calm, { ...calm, impact: 13 })
assert.ok(hard[0].strongMagnitude > soft[0].strongMagnitude + 0.3, 'a harder landing is stronger')
assert.ok(hard[0].strongMagnitude <= 1 && hard.at(-1).strongMagnitude < 0.1, 'and fades out')
assert.ok(resets > 0, 'then the motors are stopped')

run(0.5, { ...calm, nitro: 1 })
rumbleHit(1)
assert.ok(run(1 / 60, { ...calm, nitro: 1 })[0].strongMagnitude > 0.9, 'a hit goes out on the next frame')
run(1)

const burn = run(2, { ...calm, nitro: 1 })
assert.ok(burn[0].strongMagnitude > 0.5 && burn.at(-1).strongMagnitude < 0.1, 'nitro kicks, then settles')
assert.ok(burn.at(-1).weakMagnitude > 0.15 && burn.length <= 41, 'hums on, at most 20 sends a second')
run(1)

const gravel = run(1, { ...calm, wheels: wheels(false) })
assert.ok(gravel.at(-1).weakMagnitude > 0.08 && gravel.at(-1).weakMagnitude < 0.2, 'gravel is light')
assert.equal(run(1, { ...calm, wheels: wheels(false, false) }).length, 0, 'nothing from the ground in the air')

rumbleScrape()
assert.ok(run(0.2)[0].weakMagnitude > 0.3, 'scraping a barrier buzzes')

rumbleHit(1)
assert.equal(run(0.2, calm, calm, { live: false }).length, 0, 'silent while paused')
assert.equal(run(0.2).length, 0, 'and the hit does not come out afterwards')
run(0.2, calm, { ...calm, impact: 13 }, { on: null })
run(0.2, calm, { ...calm, impact: 13 }, { on: {} })

previewRumbleOn(() => pad)
sent.length = 0
setSetting('rumble', 50)
assert.equal(sent[0].strongMagnitude, 0.3, 'the slider plays a pulse')
assert.ok(Math.abs(run(1, calm, { ...calm, impact: 13 })[0].strongMagnitude - 0.5) < 0.01, 'half strength')
sent.length = 0
setSetting('rumble', 0)
assert.equal(run(1, calm, { ...calm, impact: 13 }).length, 0, 'off is off')
console.log('rumble: all passed')

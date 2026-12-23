// When the race messages fire: laps remaining, OVERTAKE on a pass, a rival finishing, WRONG WAY.
// Run: node scripts/callouts.test.mjs
import assert from 'node:assert/strict'
import { createRaceCallouts } from '../src/game/raceCallouts.js'

function setup() {
  const said = []
  let warning = null
  let clears = 0
  let passes = 0
  const update = createRaceCallouts({
    callout: (text) => said.push(text),
    setWarning: (text) => { warning = text },
    clearCallouts: () => { clears++; warning = null },
  }, () => passes++)
  const rival = (value) => ({ racer: { progress: { value } } })
  const s = {
    race: { phase: 'racing', lap: 1, raceTime: 0 },
    view: { fwd: { x: 0, z: 1 }, tfx: 0, tfz: 1, vAlong: 20, dist: 0 },
    progress: 0,
    rivals: [rival(20), rival(22)],
    autoRace: false,
  }
  const run = (seconds, change = {}) => {
    Object.assign(s, change)
    for (let t = 0; t < seconds; t += 0.1) { s.race.raceTime += 0.1; update(s) }
  }
  return { s, said, run, update, warning: () => warning, clears: () => clears, passes: () => passes }
}
const back = { fwd: { x: 0, z: -1 }, tfx: 0, tfz: 1, vAlong: -10, dist: 0 }

{ // Laps
  const t = setup()
  t.run(1)
  t.s.race.lap = 2; t.run(1)
  t.s.race.lap = 3; t.run(1)
  assert.deepEqual(t.said, ['TWO LAPS REMAINING', 'ONE LAP REMAINING'])
  t.s.race.phase = 'finished'; t.run(1)
  assert.equal(t.clears(), 1)
  // A new race starts clean.
  Object.assign(t.s.race, { phase: 'racing', lap: 1, raceTime: 0 }); t.run(1)
  assert.equal(t.said.length, 2)
}
{ // Best lap: only when there was a time to beat, and the lap beat it
  const t = setup()
  t.s.race.bestLap = null; t.run(1)
  Object.assign(t.s.race, { lap: 2, bestLap: 60 }); t.run(1)
  assert.deepEqual(t.said, ['TWO LAPS REMAINING'])
  Object.assign(t.s.race, { lap: 3, bestLap: 58 }); t.run(1)
  assert.deepEqual(t.said.slice(1), ['ONE LAP REMAINING', 'NEW BEST LAP'])
}
{ // Passing
  const t = setup()
  t.run(5)
  t.run(1, { progress: 21 })
  assert.deepEqual(t.said, [], 'side by side is not a pass')
  t.run(1, { progress: 30 })
  assert.deepEqual(t.said, ['OVERTAKE'], 'two in one move is one OVERTAKE')
  t.run(3)
  t.run(1, { progress: 21 }); t.run(1, { progress: 30 })
  assert.equal(t.said.length, 1, 'still side by side')
  t.run(1, { progress: 0 }); t.run(1, { progress: 30 })
  assert.equal(t.said.length, 2, 'lost and taken back')
  assert.equal(t.passes(), 2, 'nitro once per OVERTAKE')
}
{ // Off the line, and a friend leaving
  const t = setup()
  t.run(1); t.run(5, { progress: 40 })
  assert.deepEqual(t.said, [])
  const u = setup()
  u.run(5); u.run(1, { rivals: [] })
  assert.deepEqual(u.said, [])
}
{ // An AI rival finishing: once each, again in the next race, never for a friend's truck
  const t = setup()
  const [vega, friend] = t.s.rivals
  vega.spec = { name: 'Vega' }
  friend.remote = {}
  t.run(5)
  vega.racer.finished = friend.racer.finished = true; t.run(2)
  assert.deepEqual(t.said, ['VEGA FINISHED'])
  t.s.race.phase = 'finished'; t.run(1)
  vega.racer.finished = false
  Object.assign(t.s.race, { phase: 'racing', raceTime: 0 }); t.run(1)
  assert.equal(t.said.length, 1)
  vega.racer.finished = true; t.run(1)
  assert.equal(t.said.length, 2)
}
{ // Wrong way
  const t = setup()
  t.run(1)
  t.run(0.5, { view: back }); assert.equal(t.warning(), null, 'a spin is not yet the wrong way')
  t.run(1); assert.equal(t.warning(), 'WRONG WAY')
  t.run(1, { view: { ...back, vAlong: 0 } }); assert.equal(t.warning(), 'WRONG WAY', 'stopping does not clear it')
  t.run(0.1, { view: { ...back, fwd: { x: 0, z: 1 } } }); assert.equal(t.warning(), null)
  t.run(3); assert.equal(t.warning(), null, 'backing up while facing the right way')
  t.run(3, { view: { ...back, dist: 30 } }); assert.equal(t.warning(), null)
  t.run(3, { view: back, autoRace: true }); assert.equal(t.warning(), null)
}
console.log('callouts ok')

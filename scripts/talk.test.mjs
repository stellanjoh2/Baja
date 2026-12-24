// When the rivals and Buzz speak, one at a time: the start, passes, big hits, the lead, banter, praise, big gaps, the crowd, water,
// fire, pit stops, explosions, the end.
// Also that every line in the script has its file, and every file its line.
// Run: node scripts/talk.test.mjs
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { createTalkCues } from '../src/game/talkCues.js'
import { CUES, FILES } from '../src/game/voiceLines.js'

const every = Object.values(CUES).flatMap((c) => (Array.isArray(c) ? c : Object.values(c).flat())).flatMap((c) => c.lines ?? c)
{
  const onDisk = readdirSync(new URL('../public/sounds/voices/', import.meta.url)).filter((f) => f.endsWith('.m4a')).map((f) => f.slice(0, -4))
  assert.equal(FILES.length, 154)
  assert.deepEqual([...onDisk].sort(), [...FILES].sort())
  assert.deepEqual([...new Set(every.map((l) => l.file))].sort(), [...FILES].sort(), 'every file is used')
  for (const l of every) assert.ok(l.level > 0 && ['Vega', 'Rook', 'Moss', 'Buzz'].includes(l.who), l.file)
}

// roll: what random() gives. 0 always talks, and always takes the first take.
function setup(gaps, roll = () => 0) {
  const said = []
  let until = 0
  let time = 100
  const update = createTalkCues(CUES, (line) => { said.push(line.file); until = time + 2; return true }, roll)
  const rivals = Object.entries(gaps).map(([name, progress]) => ({ name, progress, health: 1, finished: false }))
  // stopped: nobody remarks on a big gap, so the other rules can be tested with trucks far apart.
  const s = { phase: 'racing', raceTime: 0, progress: 0, rivals, outs: 0, stopped: true }
  const run = (seconds) => {
    for (let t = 0; t < seconds; t += 0.05) {
      time += 0.05
      if (s.phase === 'racing') s.raceTime += 0.05
      update({ ...s, time, talking: time < until })
    }
  }
  const skipStart = () => { run(6); assert.deepEqual(said.splice(0), ['vega_start_1']) }
  return { s, said, run, skipStart, of: (name) => rivals.find((r) => r.name === name) }
}
const FAR = { Vega: 300, Rook: 200, Moss: 100 }

{ // Passed, then the lead, one after the other. Passed back, they say so.
  const t = setup(FAR)
  t.skipStart()
  t.s.progress = 110; t.run(6); assert.deepEqual(t.said.splice(0), ['moss_passed_1'])
  t.s.progress = 90; t.run(6); assert.deepEqual(t.said.splice(0), ['moss_passes_you_1'])
  t.s.progress = 210; t.run(1); t.s.progress = 310; t.run(12)
  assert.deepEqual(t.said.splice(0), ['buzz_streak_1', 'buzz_lead_1'], 'two at once is a streak')
}
{ // Two passed in a row: praise, and neither of them complains. Too far apart, or one of them in the pits: no streak.
  const pass = (wait, change = () => {}) => {
    const t = setup(FAR); t.skipStart(); change(t)
    t.s.progress = 110; t.run(wait); t.s.progress = 210; t.run(5)
    return t.said
  }
  assert.deepEqual(pass(0.05), ['moss_passed_1', 'buzz_streak_1'], 'the first had already spoken')
  assert.deepEqual(pass(7), ['moss_passed_1', 'buzz_streak_1'])
  assert.deepEqual(pass(9), ['moss_passed_1', 'rook_passed_1'])
  assert.ok(!pass(7, (t) => { t.of('Moss').pitting = true }).includes('buzz_streak_1'))
  const u = setup(FAR); u.skipStart()
  u.s.progress = 210; u.run(8); assert.deepEqual(u.said, ['buzz_streak_1'], 'both at once')
}
{ // Far behind or far ahead (8 s at race pace, here 20 m/s) for a while: a word about it, then a long rest.
  const far = (progress, gaps, change = {}) => {
    const t = setup(gaps); t.skipStart(); t.run(10); t.said.length = 0
    Object.assign(t.s, { raceTime: 100, progress, stopped: false }, change)
    for (const r of t.s.rivals) r.progress = gaps[r.name]
    return t
  }
  const talk = (t, seconds) => { t.run(seconds); return t.said.filter((f) => /behind|ahead/.test(f)) }
  const FIELD = { Vega: 2000, Rook: 1950, Moss: 1900 }
  const t = far(1600, FIELD)
  assert.deepEqual(talk(t, 3), [], 'not at once')
  assert.deepEqual(talk(t, 35), ['buzz_behind_1'])
  assert.equal(talk(t, 25).length, 2, 'and once more after the rest')
  assert.deepEqual(talk(far(1800, FIELD), 20), [], 'close enough')
  assert.deepEqual(talk(far(1600, FIELD, { wet: true }), 20), [])
  assert.deepEqual(talk(far(1600, FIELD, { stopped: true }), 20), [])
  assert.deepEqual(talk(far(2000, { Vega: 1700, Rook: 1650, Moss: 1600 }), 20), ['buzz_ahead_1'])
  assert.deepEqual(talk(far(2000, { Vega: 1900, Rook: 1500, Moss: 1400 }), 20), [], 'one is close')
  assert.deepEqual(talk(far(1700, { Vega: 2000, Rook: 1400, Moss: 1300 }), 20), [], 'neither last nor leading')
}
{ // A nailed powerslide is praised, now and then in silence, and not again right away.
  const t = setup({ Vega: 600 }); t.skipStart()
  t.s.slides = 1; t.run(5); assert.deepEqual(t.said, ['buzz_drift_1'])
  t.s.slides = 2; t.run(5); assert.equal(t.said.length, 1)
  t.run(5); t.s.slides = 3; t.run(5); assert.deepEqual(t.said, ['buzz_drift_1', 'buzz_drift_2'])
  const u = setup({ Vega: 60 }, () => 0.9); u.run(6); u.said.length = 0
  u.s.slides = 1; u.run(5); assert.deepEqual(u.said, [])
  const v = setup({ Vega: 60 }, () => 0.6); v.run(6); v.said.length = 0
  v.s.slides = 1; v.run(5); assert.deepEqual(v.said, ['vega_drift_1'])
}
{ // Some passes go by in silence. Side by side is no pass.
  const t = setup(FAR, () => 0.9)
  t.run(6); t.said.length = 0
  t.s.progress = 110; t.run(5); assert.deepEqual(t.said, [])
  const u = setup({ Vega: 100 }); u.skipStart()
  u.s.progress = 102; u.run(3); assert.deepEqual(u.said, [])
}
{ // The same person and kind waits, and never the same take twice in a row.
  const t = setup({ ...FAR, Moss: 50 })
  t.skipStart()
  for (let i = 0; i < 4; i++) { t.s.progress = 60; t.run(16); t.s.progress = 40; t.run(16) }
  const passed = t.said.filter((f) => f.startsWith('moss_passed'))
  assert.equal(passed.length, 4)
  for (let i = 1; i < 4; i++) assert.notEqual(passed[i], passed[i - 1])
}
{ // A big hit speaks, spread over a few steps or not. A scratch, a slow burn and a crash far away do not.
  const t = setup({ Rook: 50 })
  t.skipStart()
  const rook = t.of('Rook')
  rook.health = 0.98; t.run(1); assert.deepEqual(t.said, [])
  for (let i = 0; i < 40; i++) { rook.health -= 0.002; t.run(0.05) }
  assert.deepEqual(t.said, [], 'burning')
  rook.health -= 0.03; t.run(0.05); rook.health -= 0.03; t.run(0.1); assert.deepEqual(t.said, ['rook_hit_1'])
  const u = setup({ Rook: 300 }); u.skipStart()
  u.of('Rook').health = 0.8; u.run(1); assert.deepEqual(u.said, [])
}
{ // Vega only blames a wall that was there.
  const t = setup({ Vega: 50 }); t.skipStart()
  t.of('Vega').health = 0.8; t.run(1); assert.deepEqual(t.said, ['vega_hit_3'])
  const u = setup({ Vega: 50 }); u.skipStart()
  Object.assign(u.of('Vega'), { health: 0.8, hitWall: true }); u.run(1); assert.deepEqual(u.said, ['vega_hit_1'])
}
{ // Banter needs two close together, and the player near. "You hit me" needs a hit.
  const t = setup({ Vega: 60, Rook: 55, Moss: 400 }); t.skipStart()
  t.run(14); assert.deepEqual(t.said, ['vega_rook_2_vega', 'vega_rook_2_rook'])
  t.run(12); assert.equal(t.said.length, 2, 'a rest after it')
  const u = setup({ Vega: 60, Rook: 55, Moss: 400 }); u.skipStart()
  u.of('Vega').hitTruck = u.of('Rook').hitTruck = true
  u.run(14); assert.deepEqual(u.said, ['vega_rook_1_rook', 'vega_rook_1_vega'])
  const v = setup({ Vega: 260, Rook: 255 }); v.skipStart(); v.run(20); assert.deepEqual(v.said, [])
}
{ // Run into the crowd: a few people at once, not one. Seen by whoever is near, and always by Buzz.
  const t = setup({ Vega: 60, Rook: 600 }); t.skipStart()
  t.s.bumped = 1; t.run(3); t.s.bumped = 2; t.run(3); assert.deepEqual(t.said, [])
  t.s.bumped = 4; t.run(0.1); t.s.bumped = 6; t.run(6); assert.deepEqual(t.said, ['buzz_crowd_1'])
  const names = (gaps, roll) => { const u = setup(gaps, roll); u.run(6); u.said.length = 0; u.s.bumped = 5; u.run(4); return u.said }
  assert.deepEqual(names({ Vega: 60 }, () => 0.99), ['vega_crowd_3'])
  assert.deepEqual(names({ Vega: 600 }, () => 0.99), ['buzz_crowd_2'], 'too far off to see it')
}
{ // In the water: once a dive, soon after the splash, before anything else that was waiting.
  const t = setup({ Vega: 600 }); t.skipStart()
  t.s.wet = true; t.run(0.5); assert.deepEqual(t.said, [])
  t.run(0.5); assert.deepEqual(t.said, ['buzz_water_1'])
  t.run(5); t.s.wet = false; t.run(12); assert.equal(t.said.length, 1)
  t.s.wet = true; t.run(2); assert.deepEqual(t.said, ['buzz_water_1', 'buzz_water_2'])
}
{ // On fire, once. A rival on the way into the pits says so, or Buzz does.
  const t = setup({ Vega: 600 }); t.skipStart()
  t.s.burning = true; t.run(20); assert.deepEqual(t.said, ['buzz_fire_1'])
  const pit = (roll) => { const u = setup({ Moss: 400 }, () => roll); u.run(6); u.said.length = 0; u.of('Moss').pitting = true; u.run(20); return u.said }
  assert.deepEqual(pit(0), ['buzz_pit_1'])
  assert.deepEqual(pit(0.5), ['moss_pit_2'])
}
{ // Someone blows up, the player too.
  const t = setup(FAR); t.skipStart()
  Object.assign(t.s, { outs: 1, phase: 'out' }); t.run(20); assert.deepEqual(t.said, ['buzz_explosion_1'])
}
{ // After the race: by who came first, then Buzz. Now and then the friends scene, only if all three are left.
  const end = (rolls, change = {}) => {
    const t = setup(FAR); t.skipStart()
    const later = setup(FAR, () => rolls.length > 1 ? rolls.shift() : rolls[0])
    Object.assign(later.of('Vega'), change)
    later.s.phase = 'finished'; later.run(25)
    return later.said
  }
  assert.deepEqual(end([0.5, 0, 0]), ['vega_you_beat_her_1', 'buzz_finish_1'])
  assert.deepEqual(end([0.5, 0, 0], { finished: true }), ['vega_she_beats_you_1', 'buzz_finish_1'])
  assert.deepEqual(end([0]), ['finale_moss', 'finale_vega', 'finale_rook'])
}
{ // A line that can't be heard has no answer.
  let asked = 0
  const update = createTalkCues(CUES, () => { asked++; return false }, () => 0)
  const rivals = [{ name: 'Vega', progress: 60, health: 1 }, { name: 'Rook', progress: 55, health: 1 }]
  for (let t = 0; t < 18; t += 0.05) update({ phase: 'racing', time: t, raceTime: t, progress: 0, rivals, stopped: true, talking: false })
  assert.equal(asked, 2, 'the start and the first line of the banter')
}
console.log('talk ok')

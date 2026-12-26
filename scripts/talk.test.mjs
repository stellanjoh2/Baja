// When the rivals and Buzz speak, one at a time: the start, passes, big hits, the lead, banter, praise, big gaps, the crowd, water,
// fire, pit stops, explosions, the end.
// Also that every line in the script has its file, and every file its line.
// Run: node scripts/talk.test.mjs
import assert from 'node:assert/strict'
import { readdirSync } from 'node:fs'
import { createTalkCues } from '../src/game/talkCues.js'
import { CUES, FILES } from '../src/game/voiceLines.js'
import { MOODS } from '../src/game/voiceMoods.js'

const every = Object.values(CUES).flatMap((c) => (Array.isArray(c) ? c : Object.values(c).flat())).flatMap((c) => c.lines ?? c)
{
  const onDisk = readdirSync(new URL('../public/sounds/voices/', import.meta.url)).filter((f) => f.endsWith('.m4a')).map((f) => f.slice(0, -4))
  assert.equal(FILES.length, 253)
  assert.deepEqual([...onDisk].sort(), [...FILES].sort())
  assert.deepEqual([...new Set(every.map((l) => l.file))].sort(), [...FILES].sort(), 'every file is used')
  for (const l of every) assert.ok(l.level > 0 && ['Vega', 'Rook', 'Moss', 'Nico', 'Buzz'].includes(l.who), l.file)
  for (const f of MOODS.keys()) assert.ok(FILES.includes(f), `a mood for a line that is gone: ${f}`)
  const pictures = readdirSync(new URL('../public/textures/UI/', import.meta.url))
  for (const l of every) {
    const picture = `${l.who.toLowerCase()}${l.mood === 'neutral' ? '' : `-${l.mood}`}.webp`
    assert.ok(pictures.includes(picture), `${l.file}: no ${picture}`)
  }
}

// roll: what random() gives. 0 always talks, and always takes the first take.
function setup(gaps, roll = () => 0) {
  const said = []
  let until = 0
  let time = 100
  const update = createTalkCues(CUES, (line) => { said.push(line.file); until = time + 2; return true }, roll)
  const rivals = Object.entries(gaps).map(([name, progress]) => ({ name, progress, health: 1, finished: false }))
  // stopped: nobody remarks on a big gap, so the other rules can be tested with trucks far apart.
  const s = { phase: 'racing', raceTime: 0, progress: 0, rivals, player: 'Nico', outs: [], stopped: true }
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

{ // Buzz over the opening: a welcome, and a word at the grid. Still loading: he tries again, but not so late that he is cut off.
  const fly = (loadedAt) => {
    const said = []
    let t = 0
    const update = createTalkCues(CUES, (l) => t >= loadedAt && !!said.push([l.file, t]), () => 0)
    const flight = () => { for (t = 0; t < 20; t += 0.05) update({ phase: 'intro', introTime: t, time: t, rivals: [] }) }
    flight(); update({ phase: null }); flight()
    return said
  }
  const both = fly(0)
  assert.deepEqual(both.map(([f]) => f), ['buzz_welcome_1', 'buzz_ready_1', 'buzz_welcome_1', 'buzz_ready_1'], 'every race')
  assert.ok(both[0][1] < 1.3 && both[1][1] > 14 && both[1][1] < 14.2)
  assert.ok(fly(2)[0][1] < 2.1)
  assert.equal(fly(3)[0][0], 'buzz_ready_1', 'too late for the welcome, not for this')
}

{ // The rivals answer him before GO, one at a time, in the lengths of the recordings. Not if his question didn't load.
  const LENGTH = { buzz_welcome_1: 6.9, buzz_ready_1: 4.77, vega_ready_1: 1.31, rook_ready_1: 1.24, moss_ready_1: 1.91 }
  const open = (loaded = () => true) => {
    const said = []
    const ends = []
    let t = 0
    let until = 0
    const update = createTalkCues(CUES, (l) => {
      if (!loaded(l.file, t)) return false
      assert.ok(t >= until, `${l.file} cuts someone off`)
      said.push(l.file)
      until = t + LENGTH[l.file]
      ends.push(until)
      return true
    }, () => 0)
    for (t = 0; t < 25.1; t += 1 / 60) update({ phase: 'intro', introTime: t, time: 50 + t, rivals: [], talking: t < until })
    return { said, ends }
  }
  const { said, ends } = open()
  assert.deepEqual(said, ['buzz_welcome_1', 'buzz_ready_1', 'vega_ready_1', 'rook_ready_1', 'moss_ready_1'])
  assert.ok(ends[3] < 22.1 && ends[4] < 24.8, `clear of the first light and of GO: ${ends}`)
  console.log('opening lines end at', ends.map((e) => e.toFixed(1)).join(', '))
  assert.deepEqual(open((f) => f !== 'buzz_ready_1').said, ['buzz_welcome_1'])
  assert.deepEqual(open((f) => f !== 'rook_ready_1').said.slice(2), ['vega_ready_1', 'moss_ready_1'])
}

{ // Passed, then the lead, one after the other. Passed back, they say so.
  const t = setup(FAR)
  t.skipStart()
  t.s.progress = 110; t.run(6); assert.deepEqual(t.said.splice(0), ['moss_passed_1'])
  t.s.progress = 90; t.run(6); assert.deepEqual(t.said.splice(0), ['moss_passes_you_1'])
  t.s.progress = 210; t.run(1); t.s.progress = 310; t.run(12)
  assert.deepEqual(t.said.splice(0), ['buzz_streak_1', 'buzz_lead_1'], 'two at once is a streak')
}
{ // Two laps left, the final lap, and halfway round it: Buzz calls each once, before anything else that waits, but cuts nobody off.
  const t = setup({ Vega: 600 }); t.skipStart()
  Object.assign(t.s, { lapsLeft: 2, lapShare: 0.9 }); t.run(8); assert.deepEqual(t.said.splice(0), ['buzz_two_laps_1'])
  t.s.slides = 1; t.run(0.1); assert.deepEqual(t.said.splice(0), ['buzz_drift_1'])
  Object.assign(t.s, { lapsLeft: 1, lapShare: 0, bumped: 5 }); t.run(1); assert.deepEqual(t.said, [], 'waits for the one speaking')
  t.run(1.5); assert.deepEqual(t.said.splice(0), ['buzz_final_lap_1'], 'no quiet before it, and ahead of the crowd')
  t.s.lapShare = 0.49; t.run(10); assert.ok(!t.said.splice(0).some((f) => /lap|stretch/.test(f)))
  t.s.lapShare = 0.5; t.s.wet = true; t.run(3); assert.equal(t.said.splice(0)[0], 'buzz_last_stretch_1')
  t.s.lapShare = 0.9; t.run(20); assert.ok(!t.said.some((f) => /lap|stretch/.test(f)), 'once each')
  const u = setup({ Vega: 600 }); u.skipStart()
  Object.assign(u.s, { lapsLeft: 1, lapShare: 0, outs: ['Nico'], phase: 'out' }); u.run(12)
  assert.ok(!u.said.some((f) => /final_lap/.test(f)), 'not once the player has blown up')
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
  assert.deepEqual(talk(far(2000, { Vega: 1820, Rook: 1650, Moss: 1600 }), 20), ['buzz_ahead_1'])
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
  v.s.slides = 1; v.run(5); assert.deepEqual(v.said, ['vega_drift_2'])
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
{ // Vega and Nico answer each other at once, with nobody in between, and not once one of them has blown up.
  // 0 lets every pass be spoken of; after that, the last take.
  let rolls = [0]
  const v = setup({ Vega: 50 }, () => rolls.shift() ?? 0.99); v.run(8); v.said.length = 0
  rolls = [0]
  v.s.progress = 60; v.run(9)
  assert.deepEqual(v.said, ['vega_nico_passed_nico', 'vega_nico_passed_vega', 'vega_nico_passed_nico_2'])
  v.run(10); v.said.length = 0; rolls = [0]
  v.s.progress = 40; v.run(1); assert.deepEqual(v.said, ['vega_nico_passes_vega'])
  v.s.outs = ['Vega']; v.s.rivals = []; v.run(12)
  assert.ok(!v.said.includes('vega_nico_passes_nico'), 'nobody answers the dead')
}
{ // Vega asks what he does after the race: a huge lead, or a very long powerslide she can see. Once a race, in some races.
  const VEGA_1 = ['vega_nico_after_1_vega', 'vega_nico_after_1_nico', 'vega_nico_after_1_vega_2']
  const VEGA_2 = ['vega_nico_after_2_vega', 'vega_nico_after_2_nico', 'vega_nico_after_2_vega_2']
  const asked = (t) => t.said.filter((f) => f.includes('_after_'))
  const slide = (t, slideTime) => { t.s.slideTime = slideTime; t.s.slides = (t.s.slides ?? 0) + 1; t.run(13) }
  const drift = (gaps, roll, ...times) => { const t = setup(gaps, roll); t.run(6); for (const s of times) slide(t, s); return asked(t) }
  assert.deepEqual(drift({ Vega: 60 }, () => 0, 9), [], 'not long enough')
  assert.deepEqual(drift({ Vega: 60 }, () => 0, 9, 11, 15), VEGA_2, 'once')
  assert.deepEqual(drift({ Vega: 600 }, () => 0, 11), [], 'she did not see it')
  assert.deepEqual(drift({ Moss: 60 }, () => 0, 11), [], 'she is out')
  assert.deepEqual(drift({ Vega: 60 }, () => 0.5, 11, 11), [], 'not every race')
  const lead = (gap, roll = () => 0) => {
    const t = setup({ Vega: 1000 }, roll); t.run(6); t.said.length = 0
    Object.assign(t.s, { raceTime: 100, progress: 1000 + gap, stopped: false })
    t.run(30)
    return t
  }
  assert.deepEqual(asked(lead(100)), [], 'a big lead, not a huge one')
  const t = lead(400)
  assert.deepEqual(asked(t), VEGA_1)
  slide(t, 20); assert.deepEqual(asked(t), VEGA_1, 'not again for the slide')
  assert.deepEqual(asked(lead(400, () => 0.5)), [])
}
{ // Run into the crowd: a few people at once, not one. Seen by whoever is near, and always by Buzz.
  const t = setup({ Vega: 60, Rook: 600 }); t.skipStart()
  t.s.bumped = 1; t.run(3); t.s.bumped = 2; t.run(3); assert.deepEqual(t.said, [])
  t.s.bumped = 4; t.run(0.1); t.s.bumped = 6; t.run(6); assert.deepEqual(t.said, ['buzz_crowd_1'])
  const names = (gaps, roll) => { const u = setup(gaps, roll); u.run(6); u.said.length = 0; u.s.bumped = 5; u.run(4); return u.said }
  assert.deepEqual(names({ Vega: 60 }, () => 0.99), ['vega_nico_crowd_vega', 'vega_nico_crowd_nico'])
  assert.deepEqual(names({ Rook: 60 }, () => 0.99), ['rook_crowd_3', 'rook_crowd_3_nico'])
  assert.deepEqual(names({ Vega: 600 }, () => 0.99), ['buzz_crowd_2'], 'too far off to see it')
}
{ // Very close past the hens: after their squawks, once a lap. Rook asks Moss only if he is there.
  const pass = (t) => { t.s.hens = (t.s.hens ?? 0) + 1; t.run(0.4); const early = t.said.length; t.run(20); return early }
  const t = setup({ Vega: 600 }); t.s.lapsLeft = 3; t.run(6); t.said.length = 0
  assert.equal(pass(t), 0, 'not over the squawks'); assert.deepEqual(t.said, ['buzz_chicken_1'])
  pass(t); assert.equal(t.said.length, 1, 'once a lap')
  const heard = (gaps) => {
    const all = new Set()
    for (let i = 0; i < 60; i++) {
      const u = setup(gaps, Math.random); u.s.lapsLeft = 3; u.run(8); u.said.length = 0
      u.s.hens = 1; u.run(8); u.said.filter((f) => /chicken|rook_moss_4/.test(f)).forEach((f) => all.add(f))
    }
    return [...all].sort()
  }
  assert.deepEqual(heard({ Vega: 600, Rook: 60, Moss: 600 }), ['buzz_chicken_1', 'rook_chicken_1'])
  assert.deepEqual(heard({ Vega: 600, Rook: 60, Moss: 90 }), ['buzz_chicken_1', 'moss_chicken_1', 'rook_chicken_1', 'rook_moss_4_moss', 'rook_moss_4_rook'])
  // Behind a long talker and with other calls waiting: still heard, and first. Unheard: the next flock gets a call.
  const busy = setup({ Vega: 600 }); busy.s.lapsLeft = 3; busy.run(8); busy.said.length = 0
  busy.s.bumped = 5; busy.run(0.2); busy.s.hens = 1; busy.s.slides = 1; busy.run(8)
  assert.deepEqual(busy.said.slice(0, 2), ['buzz_crowd_1', 'buzz_chicken_1'])
  t.s.lapsLeft = 2; t.run(12); t.said.length = 0
  pass(t); assert.deepEqual(t.said, [], 'Buzz has only one, and has said it')
  t.of('Vega').progress = 60
  pass(t); assert.deepEqual(t.said, ['vega_chicken_1'], 'again the next lap, by someone else')
}
{ // Beach balls: after the bloop, all three voices of it, once a lap, each exchange once a race, only with Vega near.
  const HARD = ['vega_nico_ball_hard_vega', 'vega_nico_ball_hard_nico', 'vega_nico_ball_hard_vega_2']
  const SOFT = ['vega_nico_ball_soft_vega', 'vega_nico_ball_soft_nico', 'vega_nico_ball_soft_vega_2']
  const HERS = ['vega_nico_ball_hers_nico', 'vega_nico_ball_hers_vega']
  const race = (gaps = { Vega: 60 }) => { const t = setup(gaps); t.s.lapsLeft = 5; t.run(8); t.said.length = 0; return t }
  const hit = (t, ...kinds) => {
    for (const k of kinds) t.s[k] = (t.s[k] ?? 0) + 1
    t.run(0.4); assert.deepEqual(t.said, [], 'not over the bloop')
    t.run(20); return t.said.splice(0).filter((f) => f.includes('_ball_'))
  }
  const t = race()
  assert.deepEqual(hit(t, 'ballHard'), HARD); assert.deepEqual(hit(t, 'ballSoft'), [], 'once a lap')
  t.s.lapsLeft = 4; assert.deepEqual(hit(t, 'ballHard'), [], 'once a race'); assert.deepEqual(hit(t, 'ballSoft'), SOFT)
  t.s.lapsLeft = 3; assert.deepEqual(hit(t, 'ballHard', 'ballHers'), HERS)
  assert.deepEqual(hit(race(), 'ballHard', 'ballHers'), HERS, 'her own ball comes first')
  assert.deepEqual(hit(race({ Vega: 600 }), 'ballHard'), [], 'too far off to see it')
  assert.deepEqual(hit(race({ Rook: 60 }), 'ballHard'), [], 'she is out of the race')
  // Hits from before the race are old news.
  const old = setup({ Vega: 60 }); Object.assign(old.s, { lapsLeft: 5, ballHard: 7, ballSoft: 3, ballHers: 1 }); old.run(12)
  assert.ok(!old.said.some((f) => f.includes('_ball_')))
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
{ // Someone blows up: dry last words, over whoever is talking, then one or two of the others, and none of the dead.
  const die = (gaps, names, roll, seconds = 12) => {
    const t = setup(gaps, roll); t.run(6); t.said.length = 0
    t.s.outs = names
    t.s.rivals = t.s.rivals.filter((r) => !names.includes(r.name))
    if (names.includes('Nico')) t.s.phase = 'out'
    t.run(seconds)
    return t.said
  }
  assert.deepEqual(die(FAR, ['Nico'], () => 0), ['nico_exploded_1', 'vega_shock_no', 'rook_shock_he'])
  assert.deepEqual(die(FAR, ['Vega'], () => 0), ['vega_exploded_1', 'nico_shock_no', 'rook_shock_he'].map((f) => f.replace('_he', '_she')))
  assert.equal(die(FAR, ['Moss'], () => 0.99).length, 2, 'often only one of them')
  assert.deepEqual(die(FAR, ['Vega', 'Moss'], () => 0).slice(0, 2), ['vega_exploded_1', 'moss_exploded_2'], 'one after the other, not both "I guess I died"')
  assert.deepEqual(die({}, ['Nico'], () => 0), ['nico_exploded_1', 'buzz_shock_no'], 'only Buzz is left')
  const u = setup(FAR); u.run(0.7); assert.deepEqual(u.said, ['vega_start_1'])
  u.s.outs = ['Moss']; u.run(1); assert.deepEqual(u.said, ['vega_start_1', 'moss_exploded_1'], 'cuts in')
  let seed = 7
  const rough = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  for (let i = 0; i < 400; i++) {
    const name = ['Vega', 'Rook', 'Moss', 'Nico'][i % 4]
    const [words, ...rest] = die(FAR, [name], rough, 8)
    assert.ok(words.startsWith(`${name.toLowerCase()}_exploded`))
    assert.ok(rest.length === 1 || rest.length === 2)
    const wrong = ['Vega', 'Rook'].includes(name) ? '_he' : '_she'
    for (const f of rest) assert.ok(!f.startsWith(name.toLowerCase()) && !f.endsWith(wrong), `${name}: ${f}`)
    if (rest.length === 2) {
      assert.notEqual(rest[0].split('_')[0], rest[1].split('_')[0])
      assert.notEqual(rest[0].split('_').pop(), rest[1].split('_').pop())
    }
  }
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
{ // Never the same line twice in a race, nor the same words twice in a row, whatever happens and whoever says it. Silence instead, if there is nothing else.
  const t = setup({ Vega: 50 }); t.skipStart()
  for (let i = 0; i < 3; i++) { t.s.progress = 60; t.run(16); t.s.progress = 40; t.run(16) }
  const lead = setup({ Moss: 50 }, () => 0.8); lead.run(6); lead.said.length = 0
  for (let i = 0; i < 3; i++) { lead.s.progress = 60; lead.run(16); lead.s.progress = 40; lead.run(16) }
  assert.deepEqual(lead.said, ['buzz_lead_1'], 'only one take')
  // Vega's hits on a wall and on anything else share takes.
  const v = setup({ Vega: 50 }); v.skipStart()
  const vega = v.of('Vega')
  for (let i = 0; i < 8; i++) { vega.health -= 0.1; vega.hitWall = i % 2 === 1; v.run(16) }
  const hits = v.said.filter((f) => /^vega_hit|^vega_nico_hit_nico/.test(f))
  assert.equal(hits.length, 5, 'all five takes, then silence')
  assert.equal(new Set(hits).size, 5)
  // Restarted during the welcome.
  const said = []
  const update = createTalkCues(CUES, (l) => !!said.push(l.file), () => 0)
  const fly = (to) => { for (let s = 0; s < to; s += 0.05) update({ phase: 'intro', introTime: s, time: s, rivals: [] }) }
  fly(3); update({ phase: null }); fly(14.2)
  assert.deepEqual(said, ['buzz_welcome_1', 'buzz_ready_1'])

  // Long rough races, one after another, with everything going on.
  let seed = 11
  const rough = () => (seed = (seed * 16807) % 2147483647) / 2147483647
  const says = new Map(every.map((l) => [l.file, l.says]))
  const r = setup(FAR, rough)
  const field = r.s.rivals
  let reactions = 0
  let most = 0
  for (let race = 0; race < 150; race++) {
    Object.assign(r.s, { phase: null, raceTime: 0, progress: 0, rivals: field, outs: [], bumped: 0, slides: 0, wet: false, burning: false })
    for (const x of field) x.health = 1
    r.run(0.1)
    const from = r.said.length
    r.s.phase = 'racing'
    // Every tenth race is a very long one, to run out of lines.
    for (let i = 0; i < (race % 10 ? 60 : 600); i++) {
      r.s.progress = i * 20
      for (const x of r.s.rivals) {
        x.progress = r.s.progress + (rough() - 0.5) * 60
        x.hitTruck = rough() < 0.2; x.hitWall = rough() < 0.2; x.pitting = rough() < 0.05
        if (rough() < 0.1) x.health -= 0.1
      }
      if (rough() < 0.1) r.s.slides++
      if (rough() < 0.1) r.s.bumped += 4
      if (rough() < 0.1) r.s.hens = (r.s.hens ?? 0) + 1
      for (const k of ['ballHard', 'ballSoft', 'ballHers']) if (rough() < 0.05) r.s[k] = (r.s[k] ?? 0) + 1
      r.s.wet = rough() < 0.1; r.s.burning = rough() < 0.1; r.s.stopped = rough() < 0.5
      if (rough() < (race % 10 ? 0.04 : 0.003) && r.s.rivals.length) {
        const [out] = r.s.rivals.slice(-1)
        r.s.outs = [...r.s.outs, out.name]; r.s.rivals = r.s.rivals.filter((x) => x !== out)
      }
      r.run(1)
    }
    r.s.phase = 'finished'; r.run(15)
    const heard = r.said.slice(from)
    assert.equal(new Set(heard).size, heard.length, `a line twice in one race: ${heard.filter((f, i) => heard.indexOf(f) < i)}`)
    most = Math.max(most, heard.length)
  }
  r.said.forEach((f, i) => assert.notEqual(says.get(f), says.get(r.said[i - 1]), `${r.said[i - 1]}, then ${f}`))
  assert.ok(r.said.length > 1500, `still talking: ${r.said.length}`)
  // Every reply comes right after its question.
  const replies = r.said.map((f, i) => [f, r.said[i - 1]]).filter(([f]) => /^vega_nico_(start|passes|drift|streak|crowd|water|fire)_nico$/.test(f))
  assert.ok(replies.length > 50, `${replies.length} replies`)
  for (const [f, before] of replies) assert.equal(before, f.replace(/nico$/, 'vega'))
  // Nor two explosions in a row with the same last words, or a reaction like the one before it.
  for (const kind of [/_exploded_/, /_shock_|_explosion_/]) {
    const those = r.said.filter((f) => kind.test(f))
    those.forEach((f, i) => assert.notEqual(says.get(f), says.get(those[i - 1]), `${those[i - 1]}, then ${f}`))
    reactions += those.length
  }
  assert.ok(reactions > 200)
  console.log(`${r.said.length} lines in 150 rough races, none twice in a race, at most ${most} in one`)
}
{ // Heard once a race, and again in the next one.
  const t = setup({ Vega: 600 }); t.skipStart()
  const slide = () => { t.s.slides = (t.s.slides ?? 0) + 1; t.run(20) }
  for (let i = 0; i < 4; i++) slide()
  assert.deepEqual(t.said.splice(0), ['buzz_drift_1', 'buzz_drift_2'], 'then silence')
  t.s.phase = null; t.run(1); Object.assign(t.s, { phase: 'racing', raceTime: 0 }); t.run(6); t.said.length = 0
  slide(); slide(); assert.equal(t.said.length, 2, 'a new race')
}
{ // A line that can't be heard has no answer.
  let asked = 0
  const update = createTalkCues(CUES, () => { asked++; return false }, () => 0)
  const rivals = [{ name: 'Vega', progress: 60, health: 1 }, { name: 'Rook', progress: 55, health: 1 }]
  for (let t = 0; t < 18; t += 0.05) update({ phase: 'racing', time: t, raceTime: t, progress: 0, rivals, stopped: true, talking: false })
  assert.equal(asked, 2, 'the start and the first line of the banter')
}
console.log('talk ok')

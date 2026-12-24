// Decides when a rival, or Buzz in the TV helicopter, has something to say. Only the rules: the lines are in
// voiceLines.js, and rivalTalk.js plays them and shows the bubble. Tested by scripts/talk.test.mjs.

// A pass counts from this far ahead to this far behind (m), as OVERTAKE does (raceCallouts.js)...
const PASS_GAP = 4
// ...and not in the scramble off the line (s on the race clock).
const FROM = 3
// Some passes go by in silence, so the calls stay special.
const PASS_TALK = 0.7
const START_AT = 0.6
// Two rivals passed within this long (s) is a streak: praise, in place of what those two would have said.
const STREAK = 8
// Last by this much, or leading by it (s at race pace), and for this long: somebody has something to say about it.
// Then not again for a good while.
const BIG_GAP = 8
const GAP_HOLD = 4
const GAP_REST = 45
// Some good powerslides get no praise either.
const DRIFT_TALK = 0.7
// Health lost at once that makes a big hit. One crash can take a few steps, so a loss is forgotten at FORGET a
// second: a burning engine loses less than that and says nothing.
const BIG_HIT = 0.05
const FORGET = 0.06
// Only a crash or banter this near the player (m along the lap) is worth hearing.
const NEAR = 80
// Quiet between two calls, between the lines of one banter, and before the same person says the same kind again (s).
const QUIET = 2.5
const REPLY = 0.15
const AGAIN = 12
// Two rivals this close (m along the lap) may start to banter, this long after the last time (s).
const CLOSE = 14
const BANTER_FIRST = 14
const BANTER_REST = [22, 40]
// This many spectators run into at once is more than a small bump. They are forgotten at so many a second.
const CROWD = 3
const CROWD_FORGET = 1.5
// Whoever is this near (m along the lap) can see what the player is up to. Buzz always can.
const SEES = 160
// From the splash to the first word: the lens is going under by then.
const WATER_AT = 0.7
// Buzz tells of a rival's pit stop this often, instead of the rival.
const PIT_BUZZ = 0.2
// After the race: a breath, then a rival, and sometimes Buzz. Now and then the whole friends scene instead.
const FINISH_AT = 1.4
const WRAP = 0.5
const FINALE = 1 / 8

// say(line) starts a line and returns whether it could.
export function createTalkCues(cues, say, random = Math.random) {
  let live = false
  let over = false
  let lastTime = 0
  let freeAt = 0
  let banterAt = 0
  let started = false
  let wasOut = 0
  // Rival -> whether they are ahead of the player, and the health a new loss is measured from.
  let ahead = new Map()
  let hurt = new Map()
  let led = false
  let bumpedWas = 0
  let slidesWas = 0
  // Whether the player is far 'behind' or 'ahead', since when, and when that may be spoken of again.
  let far = null
  let farSince = 0
  let farAt = 0
  // Rival -> when the player passed them, for a streak.
  let passedAt = new Map()
  let crowd = 0
  let wetWas = false
  let burningWas = false
  let pitting = new Set()
  let queue = []
  // Lines left of the cue that is playing.
  let script = []
  let speaking = false
  const askedAt = new Map()
  // The last take of each kind, kept from race to race: never the same twice in a row.
  const last = new Map()

  function pick(key, takes) {
    const choice = takes.length > 1 ? takes.filter((take) => take !== last.get(key)) : takes
    const take = choice[Math.floor(random() * choice.length)]
    last.set(key, take)
    return take
  }

  // wait: how long the call may wait for its turn before it is old news (s). from: not before then.
  function ask(key, takes, now, wait, from = now) {
    if (!takes?.length || now - (askedAt.get(key) ?? -Infinity) < AGAIN) return
    askedAt.set(key, now)
    queue.push({ key, takes, from, until: from + wait })
  }

  function start(time, { bumped = 0, slides = 0 }) {
    bumpedWas = bumped
    slidesWas = slides
    passedAt = new Map()
    far = null
    farAt = time
    crowd = 0
    wetWas = false
    burningWas = false
    pitting = new Set()
    live = true
    over = false
    lastTime = time
    freeAt = time
    banterAt = time + BANTER_FIRST
    started = false
    wasOut = 0
    ahead = new Map()
    hurt = new Map()
    led = false
    queue = []
    script = []
    speaking = false
    askedAt.clear()
  }

  // The lines of everyone who can see the player.
  function seen(kind, progress, rivals) {
    return ['Buzz', ...rivals.filter((r) => Math.abs(r.progress - progress) < SEES).map((r) => r.name)]
      .flatMap((name) => cues[kind][name] ?? [])
  }

  // Whether passing this one makes it two in a row. A truck in the pits is no feat, nor is the same one twice.
  function isStreak(time, r) {
    if (r.pitting) return false
    passedAt.set(r.name, time)
    for (const [name, at] of passedAt) if (time - at > STREAK) passedAt.delete(name)
    if (passedAt.size < 2) return false
    passedAt.clear()
    return true
  }

  function watchRivals(time, dt, raceTime, progress, rivals) {
    const wasAhead = ahead
    ahead = new Map()
    for (const r of rivals) {
      const gap = r.progress - progress
      const was = wasAhead.get(r.name) ?? gap > 0
      const is = was ? gap > -PASS_GAP : gap > PASS_GAP
      ahead.set(r.name, is)
      const passed = was && !is && raceTime >= FROM
      if (is) passedAt.delete(r.name)
      if (passed && isStreak(time, r)) {
        queue = queue.filter((q) => !q.key.startsWith('passed '))
        ask('streak', seen('streak', progress, rivals), time, 5)
      } else if (was !== is && raceTime >= FROM && random() < PASS_TALK) {
        const kind = is ? 'passes' : 'passed'
        ask(`${kind} ${r.name}`, cues[kind][r.name], time, 3)
      }
      const before = Math.max(r.health, (hurt.get(r.name) ?? r.health) - FORGET * dt)
      const big = before - r.health >= BIG_HIT
      hurt.set(r.name, big ? r.health : before)
      if (big && Math.abs(gap) < NEAR) ask(`hit ${r.name}`, (r.hitWall && cues.hitWall[r.name]) || cues.hit[r.name], time, 3)
    }
    const leads = rivals.length > 0 && ![...ahead.values()].some(Boolean)
    if (leads && !led && raceTime >= FROM) ask('lead', cues.lead, time, 9)
    led = leads
  }

  // What the player gets into. One of those who see it says something.
  function watchPlayer(time, dt, { progress, rivals, bumped = 0, slides = 0, wet = false, burning = false }) {
    if (slides > slidesWas && random() < DRIFT_TALK) ask('drift', seen('drift', progress, rivals), time, 3)
    slidesWas = slides
    crowd = Math.max(0, crowd - CROWD_FORGET * dt) + Math.max(0, bumped - bumpedWas)
    bumpedWas = bumped
    if (crowd >= CROWD) {
      crowd = 0
      ask('crowd', seen('crowd', progress, rivals), time, 3)
    }
    if (wet && !wetWas) {
      // Nothing else is worth saying now.
      queue = []
      ask('water', seen('water', progress, rivals), time, 3.5, time + WATER_AT)
    }
    wetWas = wet
    if (burning && !burningWas) ask('fire', seen('fire', progress, rivals), time, 5, time + 0.5)
    burningWas = burning
  }

  // Everyone hears it over the radio, however far off. Under water or in the pits the player knows.
  function watchGap(time, { raceTime, progress, rivals, wet, stopped, talking }) {
    const gaps = rivals.filter((r) => !r.finished).map((r) => r.progress - progress)
    // The nearest truck, if they are all on the same side of the player.
    const near = Math.min(...gaps.map(Math.abs))
    const pace = Math.max(progress, ...rivals.map((r) => r.progress)) / raceTime
    const alone = gaps.length === rivals.length && gaps.length > 0 && !wet && !stopped && near > BIG_GAP * pace && pace > 0
    const now = !alone ? null : gaps.every((g) => g > 0) ? 'behind' : gaps.every((g) => g < 0) ? 'ahead' : null
    if (now !== far) farSince = time
    far = now
    if (!far || time - farSince < GAP_HOLD || time < farAt) return
    // It can wait until the radio is free.
    if (talking || speaking || time < freeAt || queue.length || script.length) return
    ask(far, ['Buzz', ...rivals.map((r) => r.name)].flatMap((name) => cues[far][name] ?? []), time, 3)
    farAt = time + GAP_REST
  }

  function watchPits(time, rivals) {
    for (const r of rivals) {
      if (r.pitting && !pitting.has(r.name)) ask(`pit ${r.name}`, cues.pit[random() < PIT_BUZZ ? 'Buzz' : r.name], time, 5)
    }
    pitting = new Set(rivals.filter((r) => r.pitting).map((r) => r.name))
  }

  function watchBanter(time, progress, rivals) {
    if (time < banterAt || queue.length || script.length) return
    const find = (name) => rivals.find((r) => r.name === name && Math.abs(r.progress - progress) < NEAR)
    const fits = cues.banter.filter(({ pair, touched }) => {
      const [a, b] = pair.map(find)
      if (!a || !b || Math.abs(a.progress - b.progress) > CLOSE) return false
      return !touched || (a.hitTruck && b.hitTruck)
    })
    if (!fits.length) return
    // A knock that has just happened is what they would talk about.
    const knocks = fits.filter((f) => f.touched)
    ask('banter', (knocks.length ? knocks : fits).map((f) => f.lines), time, 2)
    banterAt = time + BANTER_REST[0] + random() * (BANTER_REST[1] - BANTER_REST[0])
  }

  function finish(time, rivals) {
    over = true
    queue = []
    if (rivals.length === 3 && random() < FINALE) return ask('finale', cues.finale, time, 8, time + FINISH_AT)
    const r = rivals[Math.floor(random() * rivals.length)]
    if (r) ask('after', (r.finished ? cues.won : cues.beaten)[r.name], time, 8, time + FINISH_AT)
    if (!r || random() < WRAP) ask('wrap', cues.wrap, time, 14, time + FINISH_AT + 0.1)
  }

  function speak(time, talking) {
    if (talking) return
    if (speaking) {
      speaking = false
      freeAt = time + (script.length ? REPLY : QUIET)
    }
    if (time < freeAt) return
    if (!script.length) {
      queue = queue.filter((q) => q.until > time)
      const i = queue.findIndex((q) => q.from <= time)
      if (i < 0) return
      const [next] = queue.splice(i, 1)
      script = [...pick(next.key, next.takes)]
    }
    speaking = say(script.shift())
    // Nobody answers a line that wasn't heard.
    if (!speaking) script = []
  }

  // Every frame that isn't paused. phase: 'racing', 'finished', 'out' once the player has blown up, or null.
  // time: any clock that keeps going after the finish. talking: a line is playing now.
  // rivals: [{ name, progress, health, finished, hitWall, hitTruck }] still in the race, the last two true for a
  // moment after such a hit, and pitting: on its way through the pit lane. outs: how many trucks have blown up, the
  // player's too. The player: bumped, how many spectators they have run into this race; slides,
  // how many powerslides they have nailed; wet, in deep water; burning;
  // stopped, being mended in the pits.
  return function update(now) {
    const { phase, time, raceTime, progress, rivals, outs = 0, talking } = now
    if (!phase) {
      live = false
      return
    }
    if (!live) start(time, now)
    const dt = Math.max(0, time - lastTime)
    lastTime = time
    if (outs > wasOut) ask('explosion', cues.explosion, time, 6, time + 0.8)
    wasOut = outs
    if (phase === 'racing') {
      if (!started && raceTime >= START_AT) {
        started = true
        ask('start', cues.start, time, 2)
      }
      watchPlayer(time, dt, now)
      watchPits(time, rivals)
      watchRivals(time, dt, raceTime, progress, rivals)
      watchGap(time, now)
      watchBanter(time, progress, rivals)
    } else if (phase === 'finished' && !over) finish(time, rivals)
    speak(time, talking)
  }
}

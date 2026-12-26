// Decides when a rival, or Buzz in the TV helicopter, has something to say. Only the rules: the lines are in
// voiceLines.js, and rivalTalk.js plays them and shows the bubble. Tested by scripts/talk.test.mjs.

// A pass counts from this far ahead to this far behind (m), as OVERTAKE does (raceCallouts.js)...
const PASS_GAP = 4
// ...and not in the scramble off the line (s on the race clock).
const FROM = 3
// Some passes go by in silence, so the calls stay special.
const PASS_TALK = 0.7
const START_AT = 0.6
// What Buzz says over the opening (s into it): from here, or a little later if it is still loading. His welcome takes 7 s,
// and the picture cuts away from the flight at 9.5 s. He speaks again just before the view through his camera, which
// zooms in on the grid from 15 to 16.6 s (cameras/introLens.js). The rivals answer him, this long after one another
// (s). The first two are done before the first red light beeps at 22.1 s, and the last one before GO at 25.1 s.
const OPENING = [{ cue: 'welcome', from: 1.2, by: 2.4 }, { cue: 'ready', from: 14.1, by: 15.1, answers: 'readyToo' }]
const ANSWER = 0.25
// Two rivals passed within this long (s) is a streak: praise, in place of what those two would have said.
const STREAK = 8
// Last by this much, or leading by it (s at race pace), and for this long: somebody has something to say about it.
// Then not again for a good while.
const BIG_GAP = 8
const GAP_HOLD = 4
const GAP_REST = 45
// Vega asks Nico what he does after the race: when he leads by this much (s at race pace), or nails a powerslide this
// long (s) where she can see it. In this share of the races where he earns it, and once a race at most. Of the
// user's own powerslides, a third are longer than this.
const HUGE_LEAD = 12
const LONG_SLIDE = 10
const VEGA_ASKS = 1 / 3
// Some good powerslides get no praise either.
const DRIFT_TALK = 0.7
// Buzz calls laps two and three as they start, and the last stretch this far round the final one. These go before all other talk, and wait
// this long at most for whoever is speaking (s).
const STRETCH = 0.5
const CALL_WAIT = 8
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
// A close pass by the hens is spoken of once a lap, this long after it (s): their squawks first. It goes before other calls
// and may wait this long for whoever is speaking. If it still goes unheard, the next flock gets a call.
const HENS_AT = 0.5
const HENS_WAIT = 6
// The same for a hit on a beach ball: after its bloop.
const BALL_AT = 0.5
const BALL_WAIT = 6
// These cues, named as what counts them. The first one that fits is said: her own ball before how hard the player hit it.
const BALLS = ['ballHers', 'ballHard', 'ballSoft']
const ballsNow = (now) => Object.fromEntries(BALLS.map((k) => [k, now[k] ?? 0]))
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
// A truck blows up: a beat after the bang its driver has some dry last words, and cuts off whoever is talking. Then,
// after a breath, one of the others says something, and often a second one too (s).
const LAST_WORDS_AT = 0.9
const GASP = 0.5
const SECOND = 0.6

// say(line) starts a line and returns whether it could.
export function createTalkCues(cues, say, random = Math.random) {
  let live = false
  let over = false
  // How many of the opening's lines have had their turn.
  let opened = 0
  // Who is still to answer him, and from when.
  let answers = []
  let answerAt = Infinity
  let lastTime = 0
  let freeAt = 0
  let banterAt = 0
  let started = false
  // Everyone who has blown up this race.
  let dead = new Set()
  let dying = false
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
  // Whether Vega may still ask what he does after the race. Null until he first earns it.
  let vegaMay = null
  // Rival -> when the player passed them, for a streak.
  let passedAt = new Map()
  let hensWas = 0
  // What the player and Vega have said of the beach balls this race, and the lap it was last spoken of.
  let ballsWas = {}
  let ballSaid = new Set()
  let ballLap = null
  // Laps left now, and when the hens were last spoken of.
  let lapNow = null
  let henLap = null
  let crowd = 0
  let wetWas = false
  let burningWas = false
  let twoLeft = false
  let finalLap = false
  let lastStretch = false
  let pitting = new Set()
  let queue = []
  // Lines left of the cue that is playing.
  let script = []
  let speaking = false
  const askedAt = new Map()
  // Never the same line twice in a row, not even in another's mouth. All kept from race to race: what was said last,
  // what was said last of each kind, by anyone, and the last take of each key.
  let latest = []
  const heard = new Map()
  const last = new Map()
  const kindOf = (key) => key.split(' ')[0]
  const isNew = (take) => !take.some((l) => latest.includes(l.says))
  // Every recording heard this race. None is played twice in one race: once a kind has run out, it stays silent.
  const used = new Set()
  const isUnused = (take) => !take.some((l) => used.has(l.file))

  // Rather not what this kind said last time either, if there is anything else. Nothing at all if there are no takes.
  function pick(key, takes) {
    const before = [...(last.get(key) ?? []), ...(heard.get(kindOf(key)) ?? [])]
    const other = takes.filter((take) => !take.some((l) => before.includes(l.says)))
    const choice = other.length ? other : takes
    const take = choice[Math.floor(random() * choice.length)]
    if (take) last.set(key, take.map((l) => l.says))
    return take
  }

  // Says a line and remembers it if it was heard. key: given with the first line of a take.
  function tell(l, key) {
    if (!say(l)) return false
    if (key) heard.set(kindOf(key), latest = [])
    if (key === 'chickens') henLap = lapNow
    if (BALLS.includes(key)) {
      ballSaid.add(key)
      ballLap = lapNow
    }
    latest.push(l.says)
    used.add(l.file)
    return true
  }

  // wait: how long the call may wait for its turn before it is old news (s). from: not before then.
  function ask(key, takes, now, wait, from = now) {
    if (!takes?.some(isUnused) || now - (askedAt.get(key) ?? -Infinity) < AGAIN) return
    askedAt.set(key, now)
    queue.push({ key, takes, from, until: from + wait })
  }

  // First in the queue, and nothing but an explosion comes before it.
  function call(key, time) {
    queue = queue.filter((q) => !q.urgent)
    queue.unshift({ key, takes: cues[key], from: time, until: time + CALL_WAIT, urgent: true })
  }

  // lapsLeft: the one being driven counts too. lapShare: how far round it the player is, 0 to 1.
  function watchLap(time, { lapsLeft, lapShare }) {
    if (lapsLeft === 2 && !twoLeft) {
      twoLeft = true
      call('twoLeft', time)
    }
    if (lapsLeft !== 1) return
    if (!finalLap) {
      finalLap = true
      call('finalLap', time)
    } else if (!lastStretch && lapShare >= STRETCH) {
      lastStretch = true
      call('lastStretch', time)
    }
  }

  function start(time, now) {
    const { bumped = 0, slides = 0, hens = 0 } = now
    hensWas = hens
    henLap = null
    ballsWas = ballsNow(now)
    ballSaid = new Set()
    ballLap = null
    bumpedWas = bumped
    slidesWas = slides
    passedAt = new Map()
    far = null
    farAt = time
    vegaMay = null
    crowd = 0
    wetWas = false
    burningWas = false
    twoLeft = false
    finalLap = false
    lastStretch = false
    pitting = new Set()
    live = true
    over = false
    lastTime = time
    freeAt = time
    banterAt = time + BANTER_FIRST
    started = false
    dead = new Set()
    dying = false
    ahead = new Map()
    hurt = new Map()
    led = false
    queue = []
    script = []
    speaking = false
    askedAt.clear()
    used.clear()
  }

  // The lines of everyone who can see the player.
  function seen(kind, progress, rivals) {
    return ['Buzz', ...rivals.filter((r) => Math.abs(r.progress - progress) < SEES).map((r) => r.name)]
      .flatMap((name) => cues[kind][name] ?? [])
  }

  // Whether she asks.
  function vegaAsks(key, time, rivals) {
    if (!rivals.some((r) => r.name === 'Vega' && !r.finished)) return false
    vegaMay ??= random() < VEGA_ASKS
    if (!vegaMay) return false
    vegaMay = false
    ask(key, cues[key], time, 5)
    return true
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

  // The player hits a beach ball, and Vega is near enough to see it. The three exchanges are heard once a race each.
  function watchBalls(time, now) {
    const was = ballsWas
    ballsWas = ballsNow(now)
    if (now.lapsLeft === ballLap) return
    const near = now.rivals.some((r) => r.name === 'Vega' && !r.finished && Math.abs(r.progress - now.progress) < SEES)
    const key = near && BALLS.find((k) => ballsWas[k] > was[k] && !ballSaid.has(k))
    if (!key) return
    queue = queue.filter((q) => !BALLS.includes(q.key))
    queue.unshift({ key, takes: cues[key], from: time + BALL_AT, until: time + BALL_AT + BALL_WAIT })
  }

  // What the player gets into. One of those who see it says something.
  function watchPlayer(time, dt, { progress, rivals, bumped = 0, slides = 0, slideTime = 0, hens = 0, lapsLeft, wet = false, burning = false }) {
    if (slides > slidesWas) {
      const near = rivals.filter((r) => Math.abs(r.progress - progress) < SEES)
      const asks = slideTime >= LONG_SLIDE && vegaAsks('afterDrift', time, near)
      if (!asks && random() < DRIFT_TALK) ask('drift', seen('drift', progress, rivals), time, 3)
    }
    slidesWas = slides
    crowd = Math.max(0, crowd - CROWD_FORGET * dt) + Math.max(0, bumped - bumpedWas)
    bumpedWas = bumped
    if (crowd >= CROWD) {
      crowd = 0
      ask('crowd', seen('crowd', progress, rivals), time, 3)
    }
    lapNow = lapsLeft
    if (hens > hensWas && lapsLeft !== henLap) {
      // Whoever is asked something has to be there too.
      const there = ['Buzz', 'Nico', ...rivals.filter((r) => Math.abs(r.progress - progress) < SEES).map((r) => r.name)]
      const takes = seen('chickens', progress, rivals).filter((take) => take.every((l) => there.includes(l.who)) && isUnused(take))
      queue = queue.filter((q) => q.key !== 'chickens')
      if (takes.length) queue.unshift({ key: 'chickens', takes, from: time + HENS_AT, until: time + HENS_AT + HENS_WAIT })
    }
    hensWas = hens
    if (wet && !wetWas) {
      // Nothing else is worth saying now.
      queue = queue.filter((q) => q.urgent)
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
    if (!far || time - farSince < GAP_HOLD) return
    const huge = far === 'ahead' && near > HUGE_LEAD * pace && vegaMay !== false
    if (time < farAt && !huge) return
    // It can wait until the radio is free.
    if (talking || speaking || time < freeAt || queue.length || script.length) return
    if (huge && vegaAsks('afterLead', time, rivals)) {
      farAt = time + GAP_REST
      return
    }
    if (time < farAt) return
    ask(far, ['Buzz', ...rivals.map((r) => r.name)].flatMap((name) => cues[far][name] ?? []), time, 3)
    farAt = time + GAP_REST
  }

  function watchPits(time, rivals) {
    for (const r of rivals) {
      if (!r.pitting || pitting.has(r.name)) continue
      const buzz = random() < PIT_BUZZ && cues.pit.Buzz.some(isUnused)
      ask(`pit ${r.name}`, cues.pit[buzz ? 'Buzz' : r.name], time, 5)
    }
    pitting = new Set(rivals.filter((r) => r.pitting).map((r) => r.name))
  }

  // What the others say of whoever blew up: one of them, or two who don't say the same. Nor does the first repeat the
  // last thing said of the truck before.
  function shock(name, witnesses) {
    const left = witnesses.filter((w) => cues.shock[w])
    const lines = []
    let before = heard.get('reactions')?.at(-1)
    while (left.length && lines.length < 2 && (!lines.length || random() < SECOND)) {
      const [who] = left.splice(Math.floor(random() * left.length), 1)
      const fits = cues.shock[who].filter(([l]) => (!l.about || l.about.includes(name)) && l.says !== before && !used.has(l.file))
      if (!fits.length) continue
      lines.push(...pick(`shock ${who}`, fits))
      before = lines.at(-1).says
    }
    return lines
  }

  function watchDeaths(time, { outs, rivals, player }) {
    for (const name of outs) {
      if (dead.has(name)) continue
      dead.add(name)
      // Nothing else is worth saying now, but for another's last words.
      queue = queue.filter((q) => q.key.startsWith('exploded ') || (q.urgent && name !== player))
      script = []
      ask(`exploded ${name}`, cues.exploded[name], time, 4, time + LAST_WORDS_AT)
      const lines = shock(name, [player, ...rivals.map((r) => r.name), 'Buzz'].filter((w) => !outs.includes(w)))
      if (lines.length) ask(`reactions ${name}`, [lines], time, 8, time + LAST_WORDS_AT + 0.1)
    }
  }

  function watchBanter(time, progress, rivals) {
    if (time < banterAt || queue.length || script.length) return
    const find = (name) => rivals.find((r) => r.name === name && Math.abs(r.progress - progress) < NEAR)
    const fits = cues.banter.filter(({ pair, touched, lines }) => {
      if (!isUnused(lines)) return false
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

  // Last words wait for nobody but another's last words.
  function lastWords(time, talking) {
    if (talking && dying) return false
    const i = queue.findIndex((q) => q.key.startsWith('exploded ') && q.from <= time)
    if (i < 0) return false
    const [next] = queue.splice(i, 1)
    script = []
    const take = pick(next.key, next.takes.filter(isNew).filter(isUnused))
    speaking = dying = !!take && tell(take[0], next.key)
    return speaking
  }

  function speak(time, talking) {
    if (lastWords(time, talking) || talking) return
    if (speaking) {
      speaking = false
      freeAt = time + (script.length ? REPLY : dying ? GASP : QUIET)
      dying = false
    }
    if (time < freeAt && (script.length || !queue[0]?.urgent)) return
    let key
    if (!script.length) {
      queue = queue.filter((q) => q.until > time)
      const i = queue.findIndex((q) => q.from <= time)
      if (i < 0) return
      const [next] = queue.splice(i, 1)
      // Better silent than the same again.
      const take = pick(next.key, next.takes.filter(isNew).filter(isUnused))
      if (!take) return
      key = next.key
      script = [...take]
    }
    speaking = tell(script.shift(), key)
    // Nobody answers a line that wasn't heard.
    if (!speaking) script = []
  }

  function opening({ introTime, time, talking }) {
    const next = OPENING[opened]
    if (next && introTime >= next.from) {
      const take = cues[next.cue][0]
      // Restarted while he was saying it: not again.
      const again = !isNew(take)
      const said = !again && tell(take[0], next.cue)
      if (said) answers = [...(cues[next.answers] ?? [])]
      if (said || again || introTime >= next.by) opened++
      answerAt = Infinity
    } else if (answers.length) {
      if (talking) answerAt = time + ANSWER
      else if (time >= answerAt) tell(answers.shift()[0], 'answer')
    }
  }

  // Every frame that isn't paused. phase: 'intro' until GO, unless it was skipped, introTime seconds into it, 'racing',
  // 'finished', 'out' once the player has blown up, or null.
  // time: any clock that keeps going after the finish. talking: a line is playing now.
  // rivals: [{ name, progress, health, finished, hitWall, hitTruck }] still in the race, the last two true for a
  // moment after such a hit, and pitting: on its way through the pit lane. outs: the names of everyone who has
  // blown up, the player's too. player: the name of the player's character. The player: bumped, how many spectators they have run into this race; slides,
  // how many powerslides they have nailed, and slideTime, how long the last one was (s); hens,
  // how many times they have driven very close past the hens; ballHard, ballSoft and ballHers, how many beach balls they have hit
  // hard, nudged, and been hit by after Vega sent them; wet, in deep water; burning;
  // stopped, being mended in the pits; lapsLeft and lapShare, see watchLap.
  return function update(now) {
    const { phase, time, raceTime, progress, rivals, outs = [], talking } = now
    if (phase !== 'intro') {
      opened = 0
      answers = []
    }
    if (!phase || phase === 'intro') {
      live = false
      if (phase) opening(now)
      return
    }
    if (!live) start(time, now)
    const dt = Math.max(0, time - lastTime)
    lastTime = time
    watchDeaths(time, { ...now, outs })
    if (phase === 'racing') {
      if (!started && raceTime >= START_AT) {
        started = true
        ask('start', cues.start, time, 2)
      }
      watchLap(time, now)
      watchBalls(time, now)
      watchPlayer(time, dt, now)
      watchPits(time, rivals)
      watchRivals(time, dt, raceTime, progress, rivals)
      watchGap(time, now)
      watchBanter(time, progress, rivals)
    } else if (phase === 'finished' && !over) finish(time, rivals)
    speak(time, talking)
  }
}

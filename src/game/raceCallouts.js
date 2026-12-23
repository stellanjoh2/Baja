// Watches the race and decides when to say OVERTAKE, how many laps are left, a new best lap, which AI rival has
// finished, and WRONG WAY.
// How the messages look and take turns is in callouts.js. Tested by scripts/callouts.test.mjs.

const LAPS = 3
// A pass counts once the rival has gone from this far ahead to this far behind (meters along the lap), so
// two trucks side by side don't set it off over and over.
const PASS_GAP = 4
// The scramble off the line, under the start lights, says nothing (seconds).
const PASS_FROM = 3
// Two trucks taken in one move are one OVERTAKE (seconds).
const PASS_REST = 2.5
// Facing back down the road (cosine to the road's direction) and rolling that way (m/s) for this long.
// Turning past square to the road takes the warning away. Further off the road than WRONG_DIST (meters),
// the nearest stretch may be another one, so it says nothing.
const WRONG_FACING = -0.3
const WRONG_SPEED = 2
const WRONG_AFTER = 1
const WRONG_DIST = 15

const LEFT = { 1: 'ONE LAP REMAINING', 2: 'TWO LAPS REMAINING' }

// hud: callout, setWarning and clearCallouts from hud.js. onPass() runs with every OVERTAKE.
export function createRaceCallouts(hud, onPass = () => {}) {
  let live = false
  let lap = 1
  let best = null
  let nicedAt = -Infinity
  let wrongFrom = null
  let wrong = false
  // Rival -> true while they are ahead of the player.
  let ahead = new Map()
  // AI rivals whose finish has been said.
  const finished = new Set()

  function stop() {
    if (!live) return
    live = false
    hud.clearCallouts()
  }

  function start(race) {
    live = true
    lap = race.lap
    best = race.bestLap
    nicedAt = -Infinity
    wrongFrom = null
    wrong = false
    ahead = new Map()
    finished.clear()
  }

  function watchLaps(race) {
    if (race.lap === lap) return
    lap = race.lap
    const left = LEFT[LAPS + 1 - lap]
    if (left) hud.callout(left, 2)
    // Only a time that was there to beat. The last lap's is on the results card.
    if (best != null && race.bestLap < best) hud.callout('NEW BEST LAP', 2)
    best = race.bestLap
  }

  function watchPasses(race, progress, rivals) {
    let passed = false
    const now = new Map()
    // Rebuilt from who is here, so a friend leaving is never a pass.
    for (const r of rivals) {
      const gap = r.racer.progress.value - progress
      const was = ahead.get(r) ?? gap > 0
      const is = was ? gap > -PASS_GAP : gap > PASS_GAP
      if (was && !is) passed = true
      now.set(r, is)
    }
    ahead = now
    if (!passed || race.raceTime < PASS_FROM || race.raceTime - nicedAt < PASS_REST) return
    nicedAt = race.raceTime
    hud.callout('OVERTAKE', 1, true)
    onPass()
  }

  // Friends say theirs in net/friendRace.js, from the time they send.
  function watchFinishes(rivals) {
    for (const r of rivals) {
      if (r.remote || !r.racer.finished || finished.has(r)) continue
      finished.add(r)
      hud.callout(`${r.spec.name.toUpperCase()} FINISHED`, 2)
    }
  }

  function watchDirection(race, view, autoRace, prompt) {
    const facing = view.fwd.x * view.tfx + view.fwd.z * view.tfz
    if (autoRace || view.dist > WRONG_DIST || facing > 0) {
      wrong = false
      wrongFrom = null
    } else if (!wrong) {
      if (facing < WRONG_FACING && view.vAlong < -WRONG_SPEED) {
        wrongFrom ??= race.raceTime
        wrong = race.raceTime - wrongFrom >= WRONG_AFTER
      } else wrongFrom = null
    }
    hud.setWarning(wrong ? 'WRONG WAY' : prompt)
  }

  // Every frame. Timed on the race clock, which stands still while the game is paused.
  // prompt: what the pits have to say (truckLife.js), shown while nothing is wrong with the way.
  // view: the player's, from observe() in ai.js. progress: meters driven since the start line.
  return function update({ race, view, progress, rivals, autoRace, prompt = null }) {
    if (race.phase !== 'racing') return stop()
    if (!live) start(race)
    watchLaps(race)
    watchPasses(race, progress, rivals)
    watchFinishes(rivals)
    watchDirection(race, view, autoRace, prompt)
  }
}

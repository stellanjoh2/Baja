// Judges the player's power drifts. A good one is long, sideways, carried round a real bend, kept on the road,
// free of hits, and driven out of with speed. Then the way out has to hold too: a crash, a spin or leaving the
// road right afterwards and it was never nailed, so nothing is said until that is over.
// Tested by scripts/powerslide.test.mjs.
export const GOOD_SLIDE = {
  // Seconds sideways, not counting the corrections in between.
  time: 2,
  // Radians the truck's path turned while sliding (about 50°). Fishtailing down a straight stays under it.
  turned: 0.87,
  // Average slide angle (rad, about 15°).
  angle: 0.26,
  // Seconds the truck may spend off the road.
  off: 0.4,
  // Share of the speed it went in with that must be left, and the slowest way out (m/s).
  keep: 0.6,
  speed: 8,
}
// From here on it is a slide the driver means, so ruining it is a failure worth telling: seconds sideways and
// radians turned. Anything less, or a slide that just ends early, passes in silence.
const MEANT = { time: 1, turned: 0.35 }
// Slower than this (m/s) after the way out: it spun to a stop.
const STOPPED = 3
// Seconds the truck has to be straight before a slide that is already good counts as over: soon, so it is paid soon.
const OVER = 0.25
// One that is not good yet waits this long, so a countersteer in the middle does not cut a long slide in two.
const BRIDGE = 0.65
// Seconds after that in which the way out can still spoil a good one. Short, so the reward lands on the slide.
const EXIT = 0.2
// A slide that earns nothing is watched for longer, only to tell that it was ruined.
const EXIT_MEANT = 0.9
// Pointing further than this (rad) from where it goes at the end of that is a spin, not a way out.
const EXIT_ANGLE = 0.35

function fresh() {
  return { time: 0, straight: 0, turned: 0, angle: 0, off: 0, entry: 0, hit: false, failed: false, lost: false, course: null }
}

export function isGoodSlide(slide, speed) {
  return !slide.hit && slide.time >= GOOD_SLIDE.time && slide.turned >= GOOD_SLIDE.turned
    && slide.angle / slide.time >= GOOD_SLIDE.angle && slide.off <= GOOD_SLIDE.off
    && speed >= Math.max(GOOD_SLIDE.speed, slide.entry * GOOD_SLIDE.keep)
}

// How close a slide is to paying, 0 to 1, for the meter: the time and the bend, whichever is behind, held back
// while it is too shallow or too slow. 1 means it would pay if it ended cleanly now.
function slideCharge(slide, speed) {
  if (slide.time === 0 || slide.failed) return 0
  const done = Math.min(slide.time / GOOD_SLIDE.time, slide.turned / GOOD_SLIDE.turned, 1)
  const angle = Math.min(slide.angle / slide.time / GOOD_SLIDE.angle, 1)
  const pace = Math.min(speed / Math.max(GOOD_SLIDE.speed, slide.entry * GOOD_SLIDE.keep), 1)
  return Math.max(0, done) * angle * pace
}

function isMeant(slide) {
  return slide.time >= MEANT.time && slide.turned >= MEANT.turned
}

// onEnd(good, slide, speed) runs once for every slide, after its way out if it was good or meant.
// onFail() runs at once when a slide that was meant is ruined: a crash, a spin or off the road.
// onLost() runs once when a slide that was meant can't pay any more: with onFail, or when it ends too early.
export function createPowerslide(onEnd, onFail = () => {}, onLost = () => {}) {
  let slide = fresh()
  let pace = 0
  // A slide on its way out, and whether it was good. The next slide may already have started.
  let leaving = null

  function lose(slide) {
    if (slide.lost) return
    slide.lost = true
    onLost()
  }

  function fail(slide) {
    if (slide.failed) return
    slide.failed = true
    onFail()
    lose(slide)
  }

  function watchExit(dt, sliding, angle, offRoad, hit, speed) {
    if (offRoad) leaving.slide.off += dt
    leaving.left -= dt
    const spoiled = hit || leaving.slide.off > GOOD_SLIDE.off
    if (!spoiled && leaving.left > 0) return
    const { slide: done, good } = leaving
    leaving = null
    const nailed = !spoiled && (sliding || (angle < EXIT_ANGLE && speed > STOPPED))
    if (!nailed) fail(done)
    onEnd(good && nailed, done, speed)
  }

  return {
    // For the meter: 0 to 1, and it stays full while a good one is on its way out.
    get charge() {
      return leaving?.good ? 1 : slideCharge(slide, pace)
    },
    // Every physics step. sliding: in a power drift now. dir: 1 for a right-hand drift, -1 for a left.
    // angle: rad between nose and path. vx, vz: m/s. offRoad and hit: during this step.
    step(dt, { sliding, dir, angle, vx, vz, offRoad, hit }) {
      const speed = Math.hypot(vx, vz)
      pace = speed
      if (leaving) watchExit(dt, sliding, angle, offRoad, hit, speed)
      if (!sliding && slide.time === 0) return
      const course = Math.atan2(vx, vz)
      if (slide.time === 0) slide.entry = speed
      if (hit) slide.hit = true
      if (offRoad) slide.off += dt
      // The path's heading grows to the left. Each way of an S counts, as dir turns with it.
      if (slide.course !== null) {
        slide.turned -= dir * Math.atan2(Math.sin(course - slide.course), Math.cos(course - slide.course))
      }
      slide.course = course
      if ((slide.hit || slide.off > GOOD_SLIDE.off) && isMeant(slide)) fail(slide)
      if (sliding) {
        slide.time += dt
        slide.angle += angle * dt
        slide.straight = 0
        return
      }
      slide.straight += dt
      if (slide.straight < (isGoodSlide(slide, speed) ? OVER : BRIDGE)) return
      const done = slide
      slide = fresh()
      const good = isGoodSlide(done, speed)
      if (!good && isMeant(done)) lose(done)
      if (good || (isMeant(done) && !done.failed)) leaving = { slide: done, good, left: good ? EXIT : EXIT_MEANT }
      else onEnd(false, done, speed)
    },
    // A respawn or a new race: whatever was going on doesn't count.
    reset() {
      slide = fresh()
      leaving = null
    },
  }
}

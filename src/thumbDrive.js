// One-thumb driving for upright phones: what a finger's movement means. No DOM here, so
// scripts/thumb-drive.test.mjs can drive it. touchControls.js feeds it the finger, thumbView.js draws it.
//
// Hold to drive, slide to steer, flick up to boost, pull down to reverse, let go to coast.

// Every number of the controller. Lengths are points on the screen (CSS px of the window), times are ms.
export const THUMB = {
  // Where a finger may land: this share of the screen, from the bottom.
  area: 0.45,

  // ---------- Steering ----------
  dead: 6, // ignored each side of where the finger landed
  full: 65, // full lock
  fullMin: 24, // near a screen edge the slide shrinks to the room there is, but never below this
  edgeGap: 4, // a finger can't reach the last points of the screen
  // The curve from the dead zone to full lock: 1 is a straight line, higher is gentler near the middle.
  // Full slide is always full lock.
  curveSlow: 1.25,
  curveFast: 1.7,
  slowKmh: 40, // curveSlow up to here, curveFast from there, a blend in between
  fastKmh: 130,

  // ---------- Boost ----------
  flick: 45, // this far up...
  flickMs: 180, // ...within this long
  // The finger must also rise at least this many times as far as it moves sideways meanwhile, or a quick
  // left-right sweep of the thumb would boost.
  flickSteep: 1.2,
  burstMs: 1000, // nitro per flick: a third of a tank
  tankNeeded: 0.2, // the same as NITRO.minStart in vehicle.js: below it the nitro doesn't start
  // After a flick or a reverse, the next flick counts once the finger has moved less than settle for settleMs.
  settle: 8,
  settleMs: 90,
  // A finger that lands this close to the bottom may be swiping the app away: it settles first too.
  homeStrip: 24,

  // ---------- Reverse ----------
  pull: 55, // this far down...
  pullMs: 150, // ...for this long
  pullMin: 30, // near the bottom the pull shrinks to the room there is, but never below this
  release: 30, // back within this of where the finger landed: gas again. Shrinks with the pull

  // ---------- Learning ----------
  // Seconds of steering before its labels go. How far the wheel has to be turned to count.
  learnSteer: 1.5,
  learnTurn: 0.25,

  // ---------- Vibration, where the phone has it ----------
  buzzBoost: 18,
  buzzReverse: 10,
}

// A finger that sends nothing is still: after this long without a move, that is written down (ms).
const STILL = 24
// How much of the finger's past is kept (ms).
const KEPT = 400

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n))

// onReverse: reverse engaged in the race. onDenied: a flick with too little in the tank.
export function createThumbDrive({ tune = THUMB, onReverse = () => {}, onDenied = () => {} } = {}) {
  // For the truck. nitro is on for as long as a burst is wanted.
  const out = { steer: 0, gas: false, brake: false, nitro: false }
  // For the drawing. left, right, pull and release are this touch's own distances.
  const touch = { held: false, originX: 0, originY: 0, x: 0, y: 0, left: 0, right: 0, pull: 0, release: 0 }

  let id = null
  // The finger's recent past, oldest first: when, x, y, and whether it was only found still there.
  let past = []
  let armed = true
  let pullSince = null
  let burstEnd = 0
  let tank = 1
  let speed = 0
  let live = true

  const latest = () => past[past.length - 1]

  function note(x, y, now, still = false) {
    // Events carry the time the finger moved. After a hitch that is before steps already taken, which then
    // found it still where it wasn't: left in, a slow drift would look like a jump, and boost.
    if (!still) while (past.length > 1 && latest().still && latest().t > now) past.pop()
    const t = past.length ? Math.max(now, latest().t) : now
    past.push({ t, x, y, still })
    while (past.length > 2 && past[1].t < t - KEPT) past.shift()
    touch.x = x
    touch.y = y
    return t
  }

  // Calls fn(x, y) for where the finger was, newest first, back to `span` ms ago. The far end falls between
  // two notes and is worked out from both. fn returns true to stop.
  function look(now, span, fn) {
    const from = now - span
    for (let i = past.length - 1; i >= 0; i--) {
      const p = past[i]
      if (p.t >= from) {
        if (fn(p.x, p.y)) return true
        continue
      }
      const next = past[i + 1]
      if (!next) return fn(p.x, p.y) === true
      const k = (from - p.t) / (next.t - p.t)
      return fn(p.x + (next.x - p.x) * k, p.y + (next.y - p.y) * k) === true
    }
    return false
  }

  // Below the height that ends reverse, every height counts as that one, so coming back up isn't a flick.
  const lifted = (y) => Math.min(y, touch.originY + touch.release)

  function flicked(now) {
    const { x, y } = latest()
    const top = lifted(y)
    let lo = x
    let hi = x
    return look(now, tune.flickMs, (px, py) => {
      lo = Math.min(lo, px)
      hi = Math.max(hi, px)
      const rise = lifted(py) - top
      return rise >= tune.flick && rise >= tune.flickSteep * (hi - lo)
    })
  }

  function settled(now) {
    if (now - past[0].t < tune.settleMs) return false
    let lo = Infinity
    let hi = -Infinity
    look(now, tune.settleMs, (_, py) => {
      lo = Math.min(lo, py)
      hi = Math.max(hi, py)
      return false
    })
    return hi - lo <= tune.settle
  }

  function steer() {
    const dx = touch.x - touch.originX
    const full = dx < 0 ? touch.left : touch.right
    const t = clamp((Math.abs(dx) - tune.dead) / (full - tune.dead), 0, 1)
    const fast = clamp((speed - tune.slowKmh) / (tune.fastKmh - tune.slowKmh), 0, 1)
    out.steer = t === 0 ? 0 : Math.sign(dx) * t ** (tune.curveSlow + (tune.curveFast - tune.curveSlow) * fast)
  }

  function stopBurst() {
    out.nitro = false
    burstEnd = 0
  }

  // Everything that depends on the clock. Any number of calls a frame is fine.
  function advance(now) {
    if (out.nitro && now >= burstEnd) stopBurst()
    if (id === null) return
    const down = touch.y - touch.originY
    if (out.brake) {
      if (down <= touch.release) {
        out.brake = false
        out.gas = true
        pullSince = null
      }
    } else if (down < touch.pull) pullSince = null
    else {
      pullSince ??= latest().t
      if (now - pullSince >= tune.pullMs) {
        out.brake = true
        out.gas = false
        stopBurst()
        if (live) onReverse()
      }
    }
    if (out.brake) armed = false
    else if (!armed && settled(now)) {
      armed = true
      // The next flick starts from here.
      past = [latest()]
    }
    steer()
  }

  function cancel() {
    id = null
    touch.held = false
    past = []
    pullSince = null
    out.steer = 0
    out.gas = out.brake = false
    stopBurst()
  }

  return {
    out,
    touch,
    // view: the screen's width and height.
    down(finger, x, y, now, view) {
      if (id !== null) return false
      id = finger
      past = []
      note(x, y, now)
      const side = (room) => clamp(room - tune.edgeGap, tune.fullMin, tune.full)
      touch.left = side(x)
      touch.right = side(view.width - x)
      touch.pull = clamp(view.height - y - tune.edgeGap, tune.pullMin, tune.pull)
      touch.release = (tune.release * touch.pull) / tune.pull
      touch.originX = x
      touch.originY = y
      touch.held = true
      armed = view.height - y > tune.homeStrip
      pullSince = null
      out.gas = true
      out.brake = false
      out.steer = 0
      return true
    },
    move(finger, x, y, now) {
      if (finger !== id) return
      // Before the finger's new place: what the wait up to now has done.
      const t = note(x, y, now)
      advance(t)
      if (!armed || out.brake || !live || !flicked(t)) return
      armed = false
      if (out.nitro) return
      if (tank < tune.tankNeeded) onDenied()
      else {
        out.nitro = true
        burstEnd = t + tune.burstMs
      }
    },
    up(finger) {
      if (finger === id) cancel()
    },
    cancel,
    step(now) {
      if (id !== null && now - latest().t > STILL) note(touch.x, touch.y, now, true)
      advance(now)
    },
    // The nitro tank, 0 to 1.
    setTank(amount) { tank = amount },
    setSpeed(kmh) { speed = kmh },
    // False before GO: gas and steering may be held already, but a flick would do nothing there.
    setLive(on) {
      live = on
      if (!on) stopBurst()
    },
    canBoost: () => tank >= tune.tankNeeded,
  }
}

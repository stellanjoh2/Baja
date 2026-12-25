// The big messages of a race, just above the speed number: STUCK IT, OVERTAKE, laps remaining, WRONG WAY, who left.
// One look and one move in and out for all of them, done with GSAP (hud.css, .co). One shows at a time; the
// rest wait their turn, or are dropped once they are old news. Which one to say and when is decided in
// game/raceCallouts.js, simulate.js and net/friendRace.js.
import { gsap } from 'gsap'
import { onScreen, uiSound } from './uiSound.js'

// Seconds on screen, the way in included: longer for a longer text.
const showFor = (text) => 1.1 + 0.06 * text.length
// Seconds a message may spend in line before it is dropped, by priority.
const WAIT = { 1: 2.5, 2: 5, 3: Infinity }
// Seconds the leaving message has to itself before the next one starts in: they use the same side.
const HANDOVER = 0.36
// A nitro reward's letters wait for the black hole to open and come up as its wave blows out (nitroPortal.js).
const REWARD_DELAY = 0.13
// A message of priority 2 that a reward pushed off sooner than this comes back after it.
const READ = 0.9
// The way in: how oversized the letters start, how long they stay white (seconds), and the glow around the white.
const PUNCH = 1.45
const FLASH_HOLD = 0.28
const FLASH_GLOW = '0 0 0.22em rgba(255, 255, 255, 0.9)'

// Optical kerning: how much closer a pair of capitals stands, in em, so all gaps look alike. The font has almost
// none of its own. Measured on the letter shapes by scripts/optical_kerning.py.
const KERN = new Map([
  [-0.03, `AT AY BY CY EA EQ ES EW EX EY EZ FB FC FD FE FF FG FH FI FK FL FM FN FO FP FQ FR FU FZ GY KS LC LG
    LO LS LU PB PD PE PF PH PI PK PL PM PN PP PR PS PT PV PW RY SS SY TA TJ TS TZ YS`],
  [-0.04, `FA FJ FS LB LD LE LF LH LI LK LL LM LN LP LQ LR LV LW PA PJ PX PY PZ`],
  [-0.05, `LT`],
  [-0.06, `LY`],
].flatMap(([em, pairs]) => pairs.split(/\s+/).map((pair) => [pair, em])))

// Each letter is drawn three times, in layers that move as one: all outlines at the back, so no letter's
// outline covers its neighbour, then the colour, then a white copy for the glint.
function build(parent, text, kind) {
  const root = document.createElement('div')
  root.className = kind ? `co ${kind}` : 'co'
  // Beyond Latin a name stays whole: some scripts join their letters.
  const parts = /[^\u0000-\u024f]/.test(text) ? [text] : [...text]
  const gaps = parts.map((part, i) => (parts[i + 1] ? `calc(var(--track) + ${KERN.get(part + parts[i + 1]) ?? 0}em)` : '0'))
  const [ink, fill, shine] = ['co-ink', 'co-fill', 'co-shine'].map((className) => {
    const layer = document.createElement('div')
    layer.className = className
    layer.append(...parts.map((part, i) => {
      const letter = document.createElement('span')
      letter.textContent = part === ' ' ? '\u00a0' : part
      letter.style.letterSpacing = gaps[i]
      return letter
    }))
    root.append(layer)
    return [...layer.children]
  })
  const streaks = document.createElement('div')
  streaks.className = 'co-streaks'
  streaks.append(...[0, 1, 2].map(() => document.createElement('i')))
  root.prepend(streaks)
  parent.append(root)
  // A long message shrinks to the room hud.css gives it.
  const room = parent.clientWidth
  if (room && root.offsetWidth > room) root.style.zoom = room / root.offsetWidth
  // How far right it has to go to be off the screen, in its own pixels.
  return { root, ink, fill, shine, streaks: [...streaks.children], away: root.offsetWidth + 200 }
}

// It races in from the right edge and brakes hard above the speed number. The letters arrive one after the other,
// thrown back by the speed, and sway to a stop like a truck on soft springs. They come in oversized and white-hot,
// slam down to size, and the white burns off into the colour, letter by letter.
function enter(tl, { root, ink, fill, shine, streaks, away }) {
  // The start pose is set at once: with from(), one tween's start undid the other's.
  gsap.set(root, { x: away })
  gsap.set([...ink, ...fill, ...shine], { x: 170, skewX: -42, scale: PUNCH, transformOrigin: '50% 100%' })
  gsap.set(shine, { opacity: 1, textShadow: FLASH_GLOW })
  tl.to(root, { x: 0, duration: 0.42, ease: 'power3.out' }, 0)
  for (const layer of [ink, fill, shine]) {
    tl.to(layer, { x: 0, duration: 0.5, stagger: { amount: 0.16 }, ease: 'back.out(1.5)' }, 0)
    tl.to(layer, { skewX: 0, duration: 0.95, stagger: { amount: 0.16 }, ease: 'elastic.out(1.1, 0.42)' }, 0.14)
    tl.to(layer, { scale: 0.9, duration: 0.24, stagger: { amount: 0.16 }, ease: 'power2.in' }, 0)
    tl.to(layer, { scale: 1, duration: 0.3, stagger: { amount: 0.16 }, ease: 'back.out(3)' }, 0.24)
  }
  tl.fromTo(streaks, { scaleX: 1 }, { scaleX: 0, duration: 0.4, stagger: 0.05, ease: 'power2.inOut' }, 0.1)
  tl.to(shine, { opacity: 0, duration: 0.3, stagger: { amount: 0.16 }, ease: 'power2.in' }, FLASH_HOLD)
  // The later glints of a warning are plain white, without the glow.
  tl.set(shine, { textShadow: 'none' }, FLASH_HOLD + 0.5)
}

// The white copy of the letters lights up and fades, one after the other.
function glint(tl, shine, across, strength, at) {
  tl.to(shine, { opacity: strength, duration: 0.09, stagger: { amount: across }, ease: 'sine.out' }, at)
  tl.to(shine, { opacity: 0, duration: 0.16, stagger: { amount: across }, ease: 'sine.in' }, at + 0.12)
}

// A message that stays because it wants something done: the menu buttons' glint keeps running through it, and each
// letter swells as it passes. Quicker than on a button (3.6 s), as it is urgent.
function signal(tl, { ink, fill, shine }) {
  const loop = gsap.timeline({ repeat: -1, repeatDelay: 1.1 })
  glint(loop, shine, 0.4, 0.8, 0)
  for (const layer of [ink, fill, shine]) {
    loop.to(layer, { scale: 1.1, duration: 0.13, stagger: { amount: 0.4 }, ease: 'sine.out' }, 0)
    loop.to(layer, { scale: 1, duration: 0.32, stagger: { amount: 0.4 }, ease: 'back.out(2)' }, 0.13)
  }
  tl.add(loop, 1.7)
}

// It crouches back a little and launches off the way it came, the last letter first. All in one curve: in two steps
// it hung still in between.
function exit(tl, { root, ink, fill, shine, streaks, away }) {
  const letters = [ink, fill, shine]
  tl.set(streaks, { scaleX: 0 }, 0)
  tl.to(shine, { opacity: 0, duration: 0.1 }, 0)
  tl.to(root, { x: away, duration: 0.44, ease: 'back.in(1)' }, 0)
  for (const layer of letters) {
    tl.to(layer, { scale: 1, transformOrigin: '50% 100%', duration: 0.14, ease: 'power2.out' }, 0)
    tl.to(layer, { skewX: 30, duration: 0.36, stagger: { amount: 0.08, from: 'end' }, ease: 'back.in(3)' }, 0)
    tl.to(layer, { x: 150, duration: 0.3, stagger: { amount: 0.08, from: 'end' }, ease: 'power2.in' }, 0.06)
  }
}

// Something more important takes its place: it is knocked up and out of the way.
function bump(tl, { root, streaks }) {
  tl.set(streaks, { scaleX: 0 }, 0)
  tl.to(root, { y: -150, rotation: -5, transformOrigin: '100% 100%', duration: 0.3, ease: 'back.out(1.4)' }, 0.06)
  tl.to(root, { opacity: 0, duration: 0.16, ease: 'power1.in' }, 0.2)
}

// calm(): true when interface animations are off, and messages just appear and go.
export function createCallouts(parent, calm) {
  let current = null
  let waiting = []
  let timer = 0
  let warning = null
  // When the message on its way out has left the road to the next one.
  let clearAt = 0
  const drawn = new Set()

  function remove(m) {
    m.tl?.kill()
    m.root.remove()
    drawn.delete(m)
  }

  function leave(m, bumped = false) {
    clearTimeout(timer)
    current = null
    m.tl?.kill()
    if (calm()) return remove(m)
    m.tl = gsap.timeline({ onComplete: () => remove(m) })
    if (bumped) return bump(m.tl, m)
    clearAt = performance.now() + HANDOVER * 1000
    exit(m.tl, m)
  }

  function next() {
    clearTimeout(timer)
    const now = performance.now()
    waiting = waiting.filter((w) => now - w.at <= WAIT[w.priority] * 1000)
    // Highest priority first; the order they came in otherwise (sort is stable).
    waiting.sort((a, b) => b.reward - a.reward || b.priority - a.priority)
    if (!waiting.length) return
    // A reward doesn't wait, or it would miss its wave.
    if (!current && now < clearAt && !waiting[0].reward) {
      timer = setTimeout(next, clearAt - now)
      return
    }
    if (current) {
      // A reward cuts in on anything but a warning, or it would miss its wave.
      const cuts = waiting[0].reward ? current.priority < 3 : waiting[0].priority > current.priority
      if (!cuts) return arm()
      if (current.priority === 2 && now - current.from < READ * 1000) {
        waiting.push({ text: current.text, priority: 2, reward: false, bad: current.bad, at: now })
      }
      leave(current, true)
    }
    const { text, priority, reward, bad } = waiting.shift()
    const delay = reward && !calm() ? REWARD_DELAY : 0
    const until = priority === 3 ? Infinity : now + (delay + showFor(text)) * 1000
    const kind = priority === 3 || bad ? 'is-warning' : ''
    current = { ...build(parent, text, kind), text, priority, bad, from: now, until, tl: null }
    drawn.add(current)
    // No sound for a message the player can't see: callouts or the HUD off, crash and helicopter shots.
    if (onScreen(current.root)) {
      if (priority === 3) uiSound.warn()
      else if (bad) uiSound.fail()
      else if (reward) uiSound.reward(delay)
      else if (/\bLAPS?\b/.test(text)) uiSound.lap()
      else uiSound.callout()
    }
    if (!calm()) {
      current.tl = gsap.timeline({ delay })
      enter(current.tl, current)
      if (priority === 3) signal(current.tl, current)
    }
    arm()
  }

  // Wakes when the message on screen has had its time.
  function arm() {
    clearTimeout(timer)
    if (current.until === Infinity) return
    timer = setTimeout(() => {
      leave(current)
      next()
    }, Math.max(0, current.until - performance.now()))
  }

  // priority: 2 cuts in on 1, and waits longer for its turn. 3 is for setWarning.
  // reward: it paid nitro. Shown at once, together with the burst on the screen.
  // bad: something went wrong. Red like a warning, but it goes by itself.
  function say(text, priority = 1, reward = false, bad = false) {
    if (waiting.some((w) => w.text === text)) return
    waiting.push({ text, priority, reward, bad, at: performance.now() })
    next()
  }

  return {
    say,
    // A message that stays while it is true. Null takes it away. Safe to call every frame.
    setWarning(text) {
      text = text || null
      if (text === warning) return
      warning = text
      waiting = waiting.filter((w) => w.priority !== 3)
      if (current?.priority === 3) leave(current)
      if (text) say(text, 3)
      else if (!current) next()
    },
    // Everything gone at once: the race is over or left.
    clear() {
      clearTimeout(timer)
      waiting = []
      warning = null
      clearAt = 0
      current = null
      for (const m of [...drawn]) remove(m)
    },
  }
}

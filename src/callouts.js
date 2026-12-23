// The big messages in the upper middle of a race: STUCK IT, OVERTAKE, laps remaining, WRONG WAY, who left.
// One look and one move in and out for all of them, done with GSAP (hud.css, .co). One shows at a time; the
// rest wait their turn, or are dropped once they are old news. Which one to say and when is decided in
// game/raceCallouts.js, simulate.js and net/friendRace.js.
import { gsap } from 'gsap'
import { uiSound } from './uiSound.js'

// Seconds on screen, the way in included: longer for a longer text.
const showFor = (text) => 0.9 + 0.06 * text.length
// Seconds a message may spend in line before it is dropped, by priority.
const WAIT = { 1: 2.5, 2: 5, 3: Infinity }
// Seconds the leaving message has to itself before the next one starts in.
const HANDOVER = 0.18
// A nitro reward's letters wait for the black hole to open and come up as its wave blows out (nitroPortal.js).
const REWARD_DELAY = 0.13
// A message of priority 2 that a reward pushed off sooner than this comes back after it.
const READ = 0.9

// Each letter is drawn three times, in layers that move as one: all outlines at the back, so no letter's
// outline covers its neighbour, then the colour, then a white copy for the glint.
function build(parent, text, kind) {
  const root = document.createElement('div')
  root.className = kind ? `co ${kind}` : 'co'
  // Beyond Latin a name stays whole: some scripts join their letters.
  const parts = /[^\u0000-\u024f]/.test(text) ? [text] : [...text]
  const [ink, fill, shine] = ['co-ink', 'co-fill', 'co-shine'].map((className) => {
    const layer = document.createElement('div')
    layer.className = className
    layer.append(...parts.map((part) => {
      const letter = document.createElement('span')
      letter.textContent = part === ' ' ? '\u00a0' : part
      return letter
    }))
    root.append(layer)
    return [...layer.children]
  })
  parent.append(root)
  // Set once, never tweened: an overshoot past zero would make the whole transform invalid.
  gsap.set([...ink, ...fill, ...shine], { transformPerspective: 500 })
  return { root, ink, fill, shine }
}

// The letters flip up from the middle outwards, then a glint runs along them.
function enter(tl, { ink, fill, shine }) {
  const move = {
    y: 60, rotationX: -100, transformOrigin: '50% 100%', opacity: 0,
    duration: 0.45, stagger: { amount: 0.2, from: 'center' }, ease: 'back.out(2.2)',
  }
  for (const layer of [ink, fill, shine]) tl.from(layer, { ...move }, 0)
  // On the colour of the white copy, as the move has its opacity.
  tl.to(shine, { color: '#ffffff', duration: 0.09, stagger: { amount: 0.25 }, ease: 'sine.out' }, 0.5)
  tl.to(shine, { color: 'rgba(255, 255, 255, 0)', duration: 0.14, stagger: { amount: 0.25 }, ease: 'sine.in' }, 0.62)
}

// The same turn carried on over the top, from the ends inwards.
function exit(tl, { ink, fill, shine }) {
  const move = {
    y: -46, rotationX: 95, transformOrigin: '50% 0%', opacity: 0,
    duration: 0.26, stagger: { amount: 0.1, from: 'edges' }, ease: 'power2.in',
  }
  for (const layer of [ink, fill, shine]) tl.to(layer, { ...move }, 0)
}

// calm(): true when interface animations are off, and messages just appear and go.
export function createCallouts(parent, calm) {
  let current = null
  let waiting = []
  let timer = 0
  let warning = null
  const drawn = new Set()

  function remove(m) {
    m.tl?.kill()
    m.root.remove()
    drawn.delete(m)
  }

  function leave(m, speed = 1) {
    clearTimeout(timer)
    current = null
    m.tl?.kill()
    if (calm()) return remove(m)
    m.tl = gsap.timeline({ onComplete: () => remove(m) }).timeScale(speed)
    exit(m.tl, m)
  }

  function next() {
    clearTimeout(timer)
    const now = performance.now()
    waiting = waiting.filter((w) => now - w.at <= WAIT[w.priority] * 1000)
    // Highest priority first; the order they came in otherwise (sort is stable).
    waiting.sort((a, b) => b.reward - a.reward || b.priority - a.priority)
    if (!waiting.length) return
    if (current) {
      // A reward cuts in on anything but a warning, or it would miss its wave.
      const cuts = waiting[0].reward ? current.priority < 3 : waiting[0].priority > current.priority
      if (!cuts) return arm()
      if (current.priority === 2 && now - current.from < READ * 1000) {
        waiting.push({ text: current.text, priority: 2, reward: false, bad: current.bad, at: now })
      }
      leave(current, 2)
    }
    const { text, priority, reward, bad } = waiting.shift()
    const delay = reward && !calm() ? REWARD_DELAY : 0
    const until = priority === 3 ? Infinity : now + (delay + showFor(text)) * 1000
    const kind = priority === 3 || bad ? 'is-warning' : reward ? 'is-nitro' : ''
    current = { ...build(parent, text, kind), text, priority, bad, from: now, until, tl: null }
    drawn.add(current)
    // No sound for a message the player can't see: callouts or the HUD off, crash and helicopter shots.
    if (current.root.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true) {
      if (priority === 3) uiSound.warn()
      else uiSound.callout()
    }
    if (!calm()) {
      current.tl = gsap.timeline({ delay })
      enter(current.tl, current)
    }
    arm()
  }

  // Wakes when the message on screen has had its time.
  function arm() {
    clearTimeout(timer)
    if (current.until === Infinity) return
    timer = setTimeout(() => {
      leave(current)
      timer = setTimeout(next, calm() ? 0 : HANDOVER * 1000)
    }, Math.max(0, current.until - performance.now()))
  }

  // priority: 2 cuts in on 1, and waits longer for its turn. 3 is for setWarning.
  // reward: it paid nitro. Cyan, and shown at once, together with the burst on the screen.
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
      current = null
      for (const m of [...drawn]) remove(m)
    },
  }
}

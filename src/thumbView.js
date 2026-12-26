// Draws the one-thumb controller of upright phones (touchControls.js): the rail, the puck and what the
// gestures are called until the player knows them. Styles in hud.css, Thumb. All sizes are points on the screen.

const PUCK = 32 // radius, without the ring round it
const CHEVRONS = 40 // the rail's room for the arrows at each end
const MARGIN = 8 // nothing is drawn closer to a screen edge
// Where the picture rests before the first touch, up from the bottom: room for all of it and the home indicator.
const REST = 170
// From the puck's middle down: what REVERSE and SLIDE TO STEER need. With less, they stay away.
const BACK_ROOM = 100
const CAPTION_ROOM = 150
const LABEL_HALF = 38
const CAPTION_HALF = 88
const FADE = 260 // ms, as in hud.css

const clamp = (n, lo, hi) => Math.max(lo, Math.min(hi, n))

// Arrowheads pointing up, one over the other, with an ink edge. Turned in hud.css.
function chevrons(count) {
  const lines = Array.from({ length: count }, (_, i) => `M5 ${17 + i * 12}L18 ${6 + i * 12}L31 ${17 + i * 12}`).join('')
  const h = 11 + count * 12
  return `<svg viewBox="0 0 36 ${h}" width="36" height="${h}" aria-hidden="true"><path class="edge" d="${lines}"/><path d="${lines}"/></svg>`
}

export function createThumbView(parent) {
  const add = (className, into, text) => {
    const node = document.createElement('div')
    node.className = className
    if (text != null) node.textContent = text
    into.append(node)
    return node
  }
  const el = add('thumb-ui', parent)
  const rail = add('thumb-rail', el)
  for (const side of ['left', 'right']) add(`thumb-side is-${side}`, rail).innerHTML = chevrons(2)
  const boost = add('thumb-boost', el)
  add('thumb-label', boost, 'BOOST')
  add('thumb-arrow', boost).innerHTML = chevrons(2)
  const back = add('thumb-back', el)
  add('thumb-arrow', back).innerHTML = chevrons(1)
  add('thumb-label', back, 'REVERSE')
  add('thumb-caption', el, 'SLIDE TO STEER')
  const puck = add('thumb-puck', el)
  const ring = add('thumb-ring', puck)
  const face = add('thumb-face', puck)
  add('thumb-hold', face, 'HOLD')
  add('thumb-down', face).innerHTML = chevrons(1)

  let learned = { steer: false, boost: false, reverse: false }
  let resting = false
  let held = false
  let restTimer = 0
  let at = { x: 0, y: 0, left: 65, right: 65 }
  let puckAt = ''

  function movePuck(x, y) {
    const next = `translate(${x.toFixed(1)}px, ${y.toFixed(1)}px)`
    if (next !== puckAt) puck.style.transform = puckAt = next
  }

  // Everything round the puck's resting point. Near an edge the rail and the words give way; the middle doesn't.
  function place(x, y, left, right) {
    at = { x, y, left, right }
    const w = window.innerWidth
    const below = window.innerHeight - y
    const ends = learned.steer ? 6 : CHEVRONS
    const long = (full, room) => clamp(full + PUCK + ends, PUCK + 4, Math.max(PUCK + 4, room - MARGIN))
    const l = long(left, x)
    const r = long(right, w - x)
    el.style.transform = `translate(${x}px, ${y}px)`
    rail.style.left = `${-l}px`
    rail.style.width = `${l + r}px`
    // No room beside the puck for the arrows of a short side.
    rail.classList.toggle('no-left', l < PUCK + CHEVRONS)
    rail.classList.toggle('no-right', r < PUCK + CHEVRONS)
    const inside = (half) => `${clamp(x, half + MARGIN, w - half - MARGIN) - x}px`
    el.style.setProperty('--label-x', inside(LABEL_HALF))
    el.style.setProperty('--caption-x', inside(CAPTION_HALF))
    el.classList.toggle('no-back', below < BACK_ROOM)
    el.classList.toggle('no-caption', below < CAPTION_ROOM)
  }

  function rest() {
    if (held) return
    movePuck(0, 0)
    el.classList.toggle('on', resting)
    if (resting) place(window.innerWidth / 2, window.innerHeight - REST, 65, 65)
  }

  return {
    // The parts that show the nitro charge (touchControls.js).
    charge: el,
    ring,
    hold(touch) {
      clearTimeout(restTimer)
      held = true
      place(touch.originX, touch.originY, touch.left, touch.right)
      movePuck(0, 0)
      el.classList.add('on', 'is-held')
    },
    // The puck goes where the finger goes, along the rail, and down with a pull.
    follow(touch, out) {
      if (!held) return
      const dx = clamp(touch.x - touch.originX, -touch.left, touch.right)
      const dy = clamp(touch.y - touch.originY, 0, touch.pull)
      // A small slip down is not a pull.
      movePuck(dx, dy > 12 ? dy - 12 : 0)
      el.classList.toggle('is-back', out.brake)
    },
    drop() {
      if (!held) return
      held = false
      movePuck(0, 0)
      el.classList.remove('on', 'is-held', 'is-back')
      // Gone from under the finger first, then back at its resting place for a player still learning.
      clearTimeout(restTimer)
      restTimer = setTimeout(rest, FADE)
    },
    // Shown before the first touch and between touches.
    setResting(on) {
      if (on === resting) return
      resting = on
      if (!held) rest()
    },
    setLearned(next) {
      learned = next
      for (const key of ['steer', 'boost', 'reverse']) el.classList.toggle(`knows-${key}`, learned[key])
      if (held || resting) place(at.x, at.y, at.left, at.right)
    },
    refit() {
      if (!held) rest()
    },
    // A flick with too little in the tank.
    deny() {
      el.classList.remove('is-denied')
      void el.offsetWidth
      el.classList.add('is-denied')
    },
  }
}

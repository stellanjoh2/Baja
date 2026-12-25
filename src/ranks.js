// The race order, top left: a card for every driver, their portrait with their place beside it. When the order changes the cards swap: the one that gains lunges out, flies up past the others and slams
// in with a white flash, and the one that loses is knocked aside and drops a place. Only transforms and opacity move,
// so a swap repaints next to nothing, and nothing runs between swaps.
import { gsap } from 'gsap'
import { assetUrl } from './assetUrl.js'
import { BLUE, GREEN, RED, YELLOW, css } from './palette.js'
import { onScreen, uiSound } from './uiSound.js'

// Who sits in the truck of each paint. Friends get the driver of the truck they race.
const FACES = new Map([[YELLOW, 'nico'], [BLUE, 'vega'], [GREEN, 'rook'], [RED, 'moss']])
// Sizes in pixels at the baseline, in step with .rank in hud.css: from one card to the next, and how much larger the
// card of the truck being followed is.
const STEP = 72
const FOCUS = 1.25
// A new order has to hold this long (s) before the cards move, or two trucks side by side would make them flicker.
const HOLD = 0.16
// The least time (s) between two swaps, so each can be read.
const APART = 0.42

const SUFFIX = ['st', 'nd', 'rd']

function add(tag, className, parent) {
  const el = document.createElement(tag)
  el.className = className
  parent.append(el)
  return el
}

// calm(): true when interface animations are off, and the cards just change places.
export function createRanks(parent, calm) {
  const root = add('div', 'ranks', parent)
  const cards = new Map()
  // The order on screen, the one waiting to be shown, and since when.
  let shownKey = ''
  let waitingKey = ''
  let waitingAt = 0
  let changedAt = 0
  let live = false

  function build(id) {
    const el = add('div', 'rank', root)
    const body = add('div', 'rank-body', el)
    const streaks = add('div', 'rank-streaks', body)
    const lines = [0, 1, 2].map(() => add('i', '', streaks))
    const ring = add('div', 'rank-ring', body)
    const frame = add('div', 'rank-frame', body)
    const face = add('img', '', frame)
    face.alt = ''
    const flash = add('div', 'rank-flash', frame)
    const place = add('span', 'rank-n', body)
    const number = add('span', '', place)
    const suffix = add('small', '', place)
    const card = { id, el, body, lines, ring, face, flash, place, number, suffix, tl: null, at: -1, y: 0, size: 1, paint: null, focus: null, out: null }
    cards.set(id, card)
    return card
  }

  function dress(card, { paint, focus, out }) {
    if (paint !== card.paint) {
      card.paint = paint
      card.el.style.setProperty('--paint', css(paint))
      card.face.src = assetUrl(`/textures/UI/${FACES.get(paint) ?? 'nico'}.webp`)
    }
    if (focus !== card.focus) {
      card.focus = focus
      card.el.classList.toggle('is-focus', focus)
    }
    if (out !== card.out) {
      card.out = out
      card.el.classList.toggle('is-out', out)
    }
  }

  // Where a card stands and what it says, without a move.
  function rest(card) {
    card.tl?.kill()
    card.tl = null
    gsap.set(card.el, { x: 0, y: card.y, scale: card.size, opacity: 1, zIndex: card.focus ? 2 : 1 })
    gsap.set([card.body, card.face, card.place], { x: 0, y: 0, scale: 1, skewX: 0, rotation: 0 })
    gsap.set([card.flash, card.ring], { opacity: 0 })
    gsap.set(card.lines, { scaleX: 0 })
  }

  // On GO they race in one after the other, the leader first, brake and sway like the big messages (callouts.js).
  function enter(card, i) {
    rest(card)
    const tl = card.tl = gsap.timeline({ delay: 0.12 + i * 0.09 })
    gsap.set(card.body, { x: -340, skewX: 26 })
    gsap.set(card.flash, { opacity: 1 })
    tl.to(card.body, { x: 0, duration: 0.4, ease: 'back.out(1.4)' }, 0)
    tl.to(card.body, { skewX: 0, duration: 0.85, ease: 'elastic.out(1.1, 0.42)' }, 0.14)
    tl.fromTo(card.lines, { scaleX: 1 }, { scaleX: 0, duration: 0.36, stagger: 0.05, ease: 'power2.inOut' }, 0.1)
    tl.to(card.flash, { opacity: 0, duration: 0.3, ease: 'power2.in' }, 0.2)
  }

  // Up: out to the side, past the others and back in with a slam.
  function gain(card) {
    const tl = card.tl = gsap.timeline()
    gsap.set(card.el, { zIndex: 4 })
    gsap.set(card.flash, { backgroundColor: '#fff' })
    tl.to(card.body, { x: 58, scale: 1.16, skewX: -16, duration: 0.17, ease: 'power3.out' }, 0)
    tl.fromTo(card.lines, { scaleX: 1 }, { scaleX: 0, duration: 0.34, stagger: 0.05, ease: 'power2.in' }, 0.04)
    tl.to(card.el, { y: card.y, scale: card.size, duration: 0.34, ease: 'back.inOut(1.5)' }, 0.05)
    tl.to(card.flash, { opacity: 1, duration: 0.08 }, 0.26)
    tl.to(card.body, { x: 0, duration: 0.2, ease: 'power3.in' }, 0.24)
    // The slam: squashed for a moment, then it springs out.
    tl.to(card.body, { scale: 0.92, duration: 0.07, ease: 'power2.out' }, 0.42)
    tl.to(card.body, { scale: 1, duration: 0.5, ease: 'elastic.out(1.2, 0.45)' }, 0.49)
    tl.to(card.body, { skewX: 0, duration: 0.75, ease: 'elastic.out(1.2, 0.4)' }, 0.4)
    tl.to(card.flash, { opacity: 0, duration: 0.34, ease: 'power2.in' }, 0.46)
    tl.to(card.face, { scale: 1.22, rotation: -6, duration: 0.16, ease: 'power2.out' }, 0.44)
    tl.to(card.face, { scale: 1, rotation: 0, duration: 0.45, ease: 'power2.inOut' }, 0.62)
    if (card.focus) {
      tl.fromTo(card.ring, { scaleX: 1, scaleY: 1, opacity: 1 }, { scaleX: 1.7, scaleY: 1.7, opacity: 0, duration: 0.5, ease: 'power2.out' }, 0.44)
    }
    tl.set(card.el, { zIndex: card.focus ? 2 : 1 })
    count(card, tl, 0.42)
  }

  // Down: knocked back by the one that comes past, then it drops and bounces.
  function lose(card) {
    const tl = card.tl = gsap.timeline()
    gsap.set(card.el, { zIndex: 0 })
    gsap.set(card.lines, { scaleX: 0 })
    gsap.set(card.flash, { backgroundColor: '#ff3b2b', opacity: 0 })
    tl.to(card.body, { x: -20, scale: 0.88, skewX: 12, duration: 0.16, ease: 'power3.out' }, 0.08)
    tl.to(card.el, { y: card.y, scale: card.size, duration: 0.52, ease: 'bounce.out' }, 0.16)
    if (card.focus) {
      tl.to(card.flash, { opacity: 0.8, duration: 0.08 }, 0.1)
      tl.to(card.flash, { opacity: 0, duration: 0.4, ease: 'power1.in' }, 0.2)
    }
    tl.to(card.body, { x: 0, scale: 1, duration: 0.4, ease: 'back.out(2)' }, 0.36)
    tl.to(card.body, { skewX: 0, duration: 0.7, ease: 'elastic.out(1.1, 0.42)' }, 0.36)
    tl.set(card.el, { zIndex: card.focus ? 2 : 1 })
    count(card, tl, 0.3)
  }

  // Same place, but the cards round it changed size or it was knocked aside halfway: ease to where it belongs.
  function settle(card) {
    const tl = card.tl = gsap.timeline()
    tl.to(card.el, { y: card.y, scale: card.size, duration: 0.35, ease: 'back.out(1.4)' }, 0)
    tl.to([card.body, card.face, card.place], { x: 0, y: 0, scale: 1, skewX: 0, rotation: 0, duration: 0.3, ease: 'power2.out' }, 0)
    tl.to([card.flash, card.ring], { opacity: 0, duration: 0.2 }, 0)
    tl.to(card.lines, { scaleX: 0, duration: 0.1 }, 0)
    tl.set(card.el, { zIndex: card.focus ? 2 : 1 })
  }

  // The new number is written at once, so a move cut short never leaves the old one, and pops as the card lands.
  function count(card, tl, at) {
    tl.fromTo(card.place, { scale: 0.5 }, { scale: 1.45, duration: 0.1, ease: 'power2.out', immediateRender: false }, at)
    tl.to(card.place, { scale: 1, duration: 0.45, ease: 'back.out(2.5)' }, at + 0.1)
  }

  function leave(card) {
    cards.delete(card.id)
    card.tl?.kill()
    if (calm() || !live) return card.el.remove()
    gsap.to(card.el, { x: -340, duration: 0.36, ease: 'back.in(1.2)', onComplete: () => card.el.remove() })
  }

  // One sound for a swap: the followed truck's own if it moved, else a soft flick for the others.
  function sound(order, fresh) {
    if (fresh) {
      // The HUD is still fading in on GO, so whether it shows is asked as the first card lands.
      setTimeout(() => {
        if (!live || !onScreen(root)) return
        if (calm()) uiSound.card()
        else order.forEach((_, i) => uiSound.card(0.5, i * 0.09))
      }, 300)
      return
    }
    if (!onScreen(root)) return
    let swapped = false
    for (const [i, driver] of order.entries()) {
      const was = cards.get(driver.id)?.at ?? i
      if (was === i) continue
      swapped = true
      // The explosion is sound enough.
      if (driver.focus && !driver.out) return i < was ? uiSound.rankUp() : uiSound.rankDown()
    }
    if (swapped) uiSound.card(0.35, calm() ? 0 : 0.2)
  }

  function show(order, fresh) {
    sound(order, fresh)
    for (const card of [...cards.values()]) if (!order.some((d) => d.id === card.id)) leave(card)
    let y = 0
    order.forEach((driver, i) => {
      const known = cards.get(driver.id)
      const card = known ?? build(driver.id)
      const was = card.at
      const { y: wasY, size: wasSize } = card
      dress(card, driver)
      card.at = i
      card.y = y
      card.size = driver.focus ? FOCUS : 1
      y += STEP * card.size
      const number = driver.out ? 'OUT' : String(i + 1)
      if (card.number.textContent !== number) {
        card.number.textContent = number
        card.suffix.textContent = driver.out ? '' : SUFFIX[i] ?? 'th'
      }
      if (calm()) return rest(card)
      if (fresh || !known) return enter(card, fresh ? i : 0)
      if (was === i && wasY === card.y && wasSize === card.size) return
      card.tl?.kill()
      if (i < was) gain(card)
      else if (i > was) lose(card)
      else settle(card)
    })
  }

  return {
    // Every frame. order: the drivers, leader first: { id, paint, focus, out }, where focus is the truck being followed
    // and out one that has blown up. on: whether the race HUD is up; the cards come in as it turns true.
    update(order, on) {
      if (!on || !order?.length) {
        live = false
        return
      }
      let key = ''
      for (const d of order) key += `${d.id}/${d.paint}/${d.focus ? 1 : 0}${d.out ? 1 : 0} `
      const now = performance.now() / 1000
      if (!live) {
        live = true
        shownKey = waitingKey = key
        changedAt = now
        show(order, true)
        return
      }
      if (key === shownKey) {
        waitingKey = key
        return
      }
      if (key !== waitingKey) {
        waitingKey = key
        waitingAt = now
      }
      if (now - waitingAt < HOLD || now - changedAt < APART) return
      shownKey = key
      changedAt = now
      show(order, false)
    },
    // The faces aren't needed on the menu; they are asked for as the countdown starts.
    load() {
      if (this.loaded) return
      this.loaded = true
      for (const name of FACES.values()) new Image().src = assetUrl(`/textures/UI/${name}.webp`)
    },
  }
}

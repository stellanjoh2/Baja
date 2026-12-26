// Who is talking, over the minimap: the driver's picture in a card. It moves like the big messages (callouts.js),
// but from the left: it races in, brakes hard and sways to a stop like a truck on soft springs. A glint runs over it,
// then a slow, faint one again and again while they talk. One at a time: the next driver's card waits until the last one is off the screen.
import { gsap } from 'gsap'
import { assetUrl } from './assetUrl.js'
import { onScreen, uiSound } from './uiSound.js'

// Every driver has a picture for each mood. The file is vega-excited.webp beside vega.webp, which is the neutral one.
// Which line has which mood: game/voiceMoods.js.
const DRIVERS = ['Vega', 'Rook', 'Moss', 'Nico', 'Buzz']
const MOODS = ['neutral', 'excited', 'mad']

function add(tag, className, parent) {
  const el = document.createElement(tag)
  if (className) el.className = className
  parent.append(el)
  return el
}

// calm(): true when interface animations are off, and the card just appears and goes.
// onShown(on): before it comes on the screen, and once it is off again.
export function createDriverCard(parent, calm, onShown) {
  const root = add('div', 'driver-card', parent)
  root.hidden = true
  const streaks = add('div', 'driver-streaks', root)
  const lines = [0, 1, 2].map(() => add('i', '', streaks))
  const frame = add('div', 'driver-frame', root)
  const pics = DRIVERS.flatMap((name) => MOODS.map((mood) => {
    const pic = add('img', '', frame)
    pic.alt = ''
    return { name, mood, pic }
  }))
  const glint = add('div', 'driver-glint', frame)
  const label = add('span', 'driver-name', root)
  // Who should be on the card, who is, and whether it is on its way out.
  let wanted = null
  let shown = null
  let face = null
  let leaving = false
  let tl = null
  // Far enough left to be off the screen, in its own pixels.
  let away = 0

  // The same driver may say the next line in another mood: only the picture changes, the card stays.
  // The old picture stays until the new one is unpacked, or the card would blink empty in between.
  function look({ name, mood = 'neutral' }) {
    const next = pics.find((p) => p.name === name && p.mood === mood)
    if (next === face) return
    const swap = face?.name === name
    face = next
    const put = () => {
      if (next !== face) return
      for (const p of pics) p.pic.hidden = p !== face
    }
    if (swap) next.pic.decode().then(put, put)
    else put()
  }

  function enter() {
    away = -(root.offsetWidth + 160)
    gsap.set(root, { x: away, skewX: 26, transformOrigin: '50% 100%' })
    gsap.set(label, { x: -90, opacity: 0 })
    gsap.set(glint, { xPercent: 0, opacity: 1 })
    tl = gsap.timeline()
    tl.to(root, { x: 0, duration: 0.42, ease: 'back.out(1.3)' }, 0)
    tl.to(root, { skewX: 0, duration: 0.95, ease: 'elastic.out(1.1, 0.42)' }, 0.14)
    tl.fromTo(lines, { scaleX: 1 }, { scaleX: 0, duration: 0.4, stagger: 0.05, ease: 'power2.inOut' }, 0.1)
    tl.to(label, { x: 0, opacity: 1, duration: 0.4, ease: 'back.out(1.7)' }, 0.2)
    tl.to(glint, { xPercent: 400, duration: 0.5, ease: 'sine.inOut' }, 0.5)
    tl.fromTo(glint, { xPercent: 0, opacity: 0.6 }, { xPercent: 400, duration: 1.7, ease: 'sine.inOut', repeat: -1, repeatDelay: 0.5, immediateRender: false }, 1.4)
  }

  function gone() {
    leaving = false
    shown = null
    root.hidden = true
    onShown(false)
    turn()
  }

  // It crouches a little and launches off the way it came, in one curve: in two steps it hung still in between.
  function exit() {
    leaving = true
    tl?.kill()
    tl = gsap.timeline({ onComplete: gone })
    tl.set(lines, { scaleX: 0 }, 0)
    tl.to(glint, { opacity: 0, duration: 0.12 }, 0)
    tl.to(root, { x: away, duration: 0.36, ease: 'back.in(1.05)' }, 0)
    tl.to(root, { skewX: -20, duration: 0.36, ease: 'back.in(2.5)' }, 0)
  }

  function turn() {
    if (leaving) return
    if ((wanted?.name ?? null) === shown) {
      if (wanted) look(wanted)
      return
    }
    if (shown) return calm() ? gone() : exit()
    shown = wanted.name
    look(wanted)
    label.textContent = shown
    root.style.setProperty('--paint', wanted.paint)
    root.hidden = false
    onShown(true)
    if (onScreen(root)) uiSound.card()
    if (calm()) gsap.set([root, label], { clearProps: 'transform,opacity' })
    else enter()
  }

  return {
    // The pictures aren't needed on the menu, so they are asked for with the voices (game/rivalTalk.js).
    load() {
      for (const { name, mood, pic } of pics) {
        if (!pic.src) pic.src = assetUrl(`/textures/UI/${name.toLowerCase()}${mood === 'neutral' ? '' : `-${mood}`}.webp`)
      }
    },
    // { name, mood, paint } while they talk, null when nobody does. Safe to call every frame.
    show(next) {
      wanted = next
      turn()
    },
  }
}

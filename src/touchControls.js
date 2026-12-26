// Touch controls, built by hud.js and read by readInput() in game/input.js.
// Upright phones: one thumb anywhere in the lower part of the screen. thumbDrive.js holds its rules and tuning,
// thumbView.js draws it. Sideways and on tablets: a steering stick under the left thumb, GAS, BRAKE, NITRO and
// DRIFT under the right. PAUSE and CAMERA at the top on both.
// Shown while racing when Touch controls in the settings is On, or Auto on a touch screen (hud.css, Touch).
import { settings } from './settings.js'
import { createThumbDrive, THUMB } from './thumbDrive.js'
import { createThumbView } from './thumbView.js'

// Phones held upright, the same as in hud.css.
export const UPRIGHT = '(max-width: 600px) and (orientation: portrait)'

// Which gestures of the one-thumb controller the player has used, so that its labels can go.
const LEARNED_KEY = 'bounce-club-thumb-v1'

export function createTouchControls(parent) {
  const add = (tag, className, into, text) => {
    const node = document.createElement(tag)
    node.className = className
    if (text != null) node.textContent = text
    into.append(node)
    return node
  }

  // What the thumbs are doing now. steer is -1 (left) to 1 (right).
  const state = { steer: 0, gas: false, brake: false, drift: false, nitro: false }
  const handlers = { pause: () => {}, camera: () => {}, gas: () => {} }

  const el = add('div', 'touch', parent)
  // Steering: put a thumb down anywhere in the left part of the screen; the stick centres there and steers by
  // how far the thumb slides sideways. Lifted, it goes back to its resting spot.
  const zone = add('div', 'stick-zone', el)
  const stick = add('div', 'stick', zone)
  const knob = add('div', 'stick-knob', stick)
  // How far the thumb slides for full lock: less on the smaller stick of an upright phone.
  const reach = () => Math.min(56, stick.offsetWidth * 0.47)
  let stickId = null
  let originX = 0

  // CSS pixels of the zone per screen pixel: the interface is zoomed (hud.css, --ui).
  const scale = () => zone.offsetWidth / (zone.getBoundingClientRect().width || 1)

  zone.addEventListener('pointerdown', (event) => {
    if (stickId !== null) return
    stickId = event.pointerId
    zone.setPointerCapture(event.pointerId)
    const box = zone.getBoundingClientRect()
    const k = scale()
    originX = event.clientX
    stick.style.left = `${(event.clientX - box.left) * k}px`
    stick.style.top = `${(event.clientY - box.top) * k}px`
    stick.classList.add('is-held')
    event.preventDefault()
  })
  zone.addEventListener('pointermove', (event) => {
    if (event.pointerId !== stickId) return
    const full = reach()
    const dx = Math.max(-full, Math.min(full, (event.clientX - originX) * scale()))
    knob.style.transform = `translateX(${dx}px)`
    const t = dx / full
    // A small dead zone, then a slightly eased curve: fine corrections near the middle, full lock at the edge.
    state.steer = Math.abs(t) < 0.08 ? 0 : Math.sign(t) * ((Math.abs(t) - 0.08) / 0.92) ** 1.3
  })
  const releaseStick = (event) => {
    if (event.pointerId !== stickId) return
    stickId = null
    state.steer = 0
    knob.style.transform = ''
    stick.style.left = ''
    stick.style.top = ''
    stick.classList.remove('is-held')
  }
  zone.addEventListener('pointerup', releaseStick)
  zone.addEventListener('pointercancel', releaseStick)
  zone.addEventListener('lostpointercapture', releaseStick)

  // Hold buttons: down while a finger is on them, even if it slides off.
  function holdButton(className, label, key, onPress) {
    const btn = add('button', `tbtn ${className}`, el, label)
    btn.type = 'button'
    btn.tabIndex = -1
    const ids = new Set()
    btn.addEventListener('pointerdown', (event) => {
      ids.add(event.pointerId)
      btn.setPointerCapture(event.pointerId)
      state[key] = true
      btn.classList.add('is-down')
      onPress?.()
      event.preventDefault()
    })
    const up = (event) => {
      if (!ids.delete(event.pointerId) || ids.size) return
      state[key] = false
      btn.classList.remove('is-down')
    }
    btn.addEventListener('pointerup', up)
    btn.addEventListener('pointercancel', up)
    btn.addEventListener('lostpointercapture', up)
    btn.addEventListener('contextmenu', (event) => event.preventDefault())
    return btn
  }
  holdButton('t-gas', 'GAS', 'gas', () => handlers.gas())
  holdButton('t-brake', 'BRAKE', 'brake')
  const nitroBtn = holdButton('t-nitro', 'NITRO', 'nitro')
  holdButton('t-drift', 'DRIFT', 'drift')

  // ---------- One thumb, on upright phones ----------
  const upright = matchMedia(UPRIGHT)
  const thumbEl = add('div', 'thumb', el)
  const thumbZone = add('div', 'thumb-zone', thumbEl)
  const view = createThumbView(thumbEl)
  // Android vibrates; iPhones have nothing for web pages. Off with the vibration in the settings.
  const buzz = (ms) => {
    if (settings.rumble > 0) navigator.vibrate?.(ms)
  }
  const drive = createThumbDrive({
    onReverse() {
      buzz(THUMB.buzzReverse)
      learn('reverse')
    },
    onDenied: () => view.deny(),
  })

  let learned = { steer: false, boost: false, reverse: false }
  try {
    learned = { ...learned, ...JSON.parse(localStorage.getItem(LEARNED_KEY)) }
  } catch {}
  view.setLearned(learned)
  let steeredFor = 0
  let steppedAt = 0
  // The burst under way has reached the engine.
  let burning = false
  // Where in the race: 'closed' (nothing to drive), 'intro' (a tap anywhere skips it) or 'open'.
  let stage = 'closed'
  let blocked = false
  let live = false

  function setLearned(next, save) {
    learned = next
    view.setLearned(learned)
    showRest()
    if (save) try { localStorage.setItem(LEARNED_KEY, JSON.stringify(learned)) } catch {}
  }
  function learn(...gestures) {
    if (gestures.every((key) => learned[key])) return
    setLearned({ ...learned, ...Object.fromEntries(gestures.map((key) => [key, true])) }, true)
  }
  // REVERSE alone is not worth the space: it still shows under a finger until it was used.
  const showRest = () => view.setResting(stage === 'open' && !blocked && !(learned.steer && learned.boost))

  // The time the finger moved, which after a hitch is a while ago.
  const timeOf = (event) => {
    const now = performance.now()
    return now - event.timeStamp < 1000 ? Math.min(now, event.timeStamp) : now
  }
  function fill() {
    state.steer = drive.out.steer
    state.gas = drive.out.gas
    state.brake = drive.out.brake
    state.nitro = drive.out.nitro
    view.follow(drive.touch, drive.out)
  }
  function dropThumb() {
    if (!drive.touch.held) return
    drive.cancel()
    fill()
    view.drop()
  }
  thumbZone.style.setProperty('--area', `${THUMB.area * 100}%`)
  thumbZone.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    handlers.gas()
    // Over the intro the zone is the whole screen, but only its lower part drives.
    if (event.clientY < window.innerHeight * (1 - THUMB.area)) return
    const size = { width: window.innerWidth, height: window.innerHeight }
    if (!drive.down(event.pointerId, event.clientX, event.clientY, timeOf(event), size)) return
    // Not for the made-up fingers of the preview page.
    try { thumbZone.setPointerCapture(event.pointerId) } catch {}
    view.hold(drive.touch)
    fill()
  })
  // On the window, so the finger is followed wherever it goes.
  window.addEventListener('pointermove', (event) => {
    if (!drive.touch.held) return
    drive.move(event.pointerId, event.clientX, event.clientY, timeOf(event))
    fill()
  })
  const liftThumb = (event) => {
    if (!drive.touch.held) return
    drive.up(event.pointerId)
    if (drive.touch.held) return
    fill()
    view.drop()
  }
  window.addEventListener('pointerup', liftThumb)
  window.addEventListener('pointercancel', liftThumb)
  thumbZone.addEventListener('lostpointercapture', liftThumb)
  // Holding still must not bring up the phone's own menu, magnifier or zoom.
  thumbZone.addEventListener('contextmenu', (event) => event.preventDefault())
  thumbZone.addEventListener('touchstart', (event) => event.preventDefault(), { passive: false })
  window.addEventListener('blur', dropThumb)
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) dropThumb()
  })
  window.addEventListener('resize', () => view.refit())
  upright.addEventListener?.('change', () => release())

  // Tap buttons along the top.
  const top = add('div', 'touch-top', el)
  function tapButton(className, label, name, aria) {
    const btn = add('button', `tbtn-sm ${className}`, top, label)
    btn.type = 'button'
    btn.setAttribute('aria-label', aria)
    // A second finger gets no click while a thumb drives, so a touch acts as it lifts. Its own click is stopped,
    // or it could land on the card that just opened.
    btn.addEventListener('pointerup', (event) => {
      if (event.pointerType !== 'mouse' && btn.contains(document.elementFromPoint(event.clientX, event.clientY))) handlers[name]()
    })
    btn.addEventListener('touchend', (event) => event.preventDefault(), { passive: false })
    btn.addEventListener('click', () => handlers[name]())
    return btn
  }
  tapButton('t-pause', 'II', 'pause', 'Pause')
  tapButton('t-cam', 'CAM', 'camera', 'Next camera')

  // Lets go of everything, for when the controls are hidden mid-press (pause, results).
  function release() {
    state.steer = 0
    state.gas = state.brake = state.drift = state.nitro = false
    stickId = null
    knob.style.transform = ''
    stick.style.left = ''
    stick.style.top = ''
    stick.classList.remove('is-held')
    for (const btn of el.querySelectorAll('.is-down')) btn.classList.remove('is-down')
    dropThumb()
  }
  // What shows the nitro charge and the powerslide: NITRO's ring, or the one round the puck.
  const charges = [nitroBtn, view.charge]
  const setCharge = (name, amount) => {
    const angle = `${Math.round(amount * 72) * 5}deg`
    for (const node of charges) node.style.setProperty(name, angle)
  }
  const toggleCharge = (name, on) => {
    for (const node of charges) node.classList.toggle(name, on)
  }

  return {
    state,
    release,
    // Everything that goes by the clock, with a finger that may be still. Called by readInput(), any number of
    // times a frame.
    step(now = performance.now()) {
      if (!drive.touch.held) return
      drive.step(now)
      fill()
      const dt = Math.min(100, now - steppedAt)
      steppedAt = now
      if (learned.steer || !live || Math.abs(state.steer) < THUMB.learnTurn) return
      steeredFor += dt / 1000
      if (steeredFor >= THUMB.learnSteer) learn('steer')
    },
    // Each frame, from setRace. lights: the start lights are up. watching: auto-race or spectating.
    setPhase(phase, lights, watching) {
      live = phase === 'racing'
      drive.setLive(live)
      const next = watching || (phase !== 'countdown' && !live) ? 'closed' : live || lights ? 'open' : 'intro'
      if (next === stage) return
      stage = next
      thumbZone.hidden = stage === 'closed'
      thumbZone.classList.toggle('is-intro', stage === 'intro')
      if (stage === 'closed') dropThumb()
      showRest()
    },
    // While the chat has the keyboard up.
    setBlocked(on) {
      blocked = on
      thumbEl.classList.toggle('is-blocked', on)
      if (on) release()
      showRest()
    },
    setSpeed: drive.setSpeed,
    // All of the gestures known, or none. save: also for the next visit.
    setLearned(on, save = true) {
      if (on && learned.steer && learned.boost && learned.reverse) return
      steeredFor = 0
      setLearned({ steer: on, boost: on, reverse: on }, save)
    },
    // The charge as a ring round NITRO or the puck, as an upright phone has no bar for it (hud.css). amount: 0 to 1.
    setNitro(amount, on, low) {
      drive.setTank(amount)
      setCharge('--charge', amount)
      toggleCharge('is-on', on)
      toggleCharge('is-low', low)
      view.charge.classList.toggle('is-empty', !on && !drive.canBoost())
      if (!drive.out.nitro) burning = false
      else if (on && !burning) {
        burning = true
        buzz(THUMB.buzzBoost)
        learn('boost')
      }
    },
    // The powerslide's part of the ring, from and to in shares of it. 0, 0 takes it away.
    setSlide(from, to) {
      setCharge('--slide-from', from)
      setCharge('--slide-to', to)
      if (to === 0) for (const how of ['is-won', 'is-lost']) toggleCharge(how, false)
    },
    // how: 'won' or 'lost', until the next setSlide(0, 0).
    setSlideEnd(how) {
      toggleCharge(`is-${how}`, true)
    },
    // name: 'pause', 'camera' or 'gas' (GAS pressed or a thumb put down, for skipping the intro flight).
    on(name, fn) {
      handlers[name] = fn
    },
  }
}

// Touch controls for phones and tablets: a steering stick under the left thumb, GAS, BRAKE, NITRO and DRIFT
// under the right, and PAUSE and CAMERA at the top. Built by hud.js, read by readInput() in game/input.js.
// Shown while racing when Touch controls in the settings is On, or Auto on a touch screen (hud.css, Touch).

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

  // Tap buttons along the top.
  const top = add('div', 'touch-top', el)
  function tapButton(className, label, name, aria) {
    const btn = add('button', `tbtn-sm ${className}`, top, label)
    btn.type = 'button'
    btn.setAttribute('aria-label', aria)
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
  }

  return {
    state,
    release,
    // The charge as a ring round NITRO, where an upright phone has no bar for it (hud.css). amount: 0 to 1.
    setNitro(amount, on, low) {
      nitroBtn.style.setProperty('--charge', `${Math.round(amount * 72) * 5}deg`)
      nitroBtn.classList.toggle('is-on', on)
      nitroBtn.classList.toggle('is-low', low)
    },
    // The powerslide's part of the ring, from and to in shares of it. 0, 0 takes it away.
    setSlide(from, to) {
      nitroBtn.style.setProperty('--slide-from', `${Math.round(from * 72) * 5}deg`)
      nitroBtn.style.setProperty('--slide-to', `${Math.round(to * 72) * 5}deg`)
      if (to === 0) nitroBtn.classList.remove('is-won', 'is-lost')
    },
    // how: 'won' or 'lost', until the next setSlide(0, 0).
    setSlideEnd(how) {
      nitroBtn.classList.add(`is-${how}`)
    },
    // name: 'pause', 'camera' or 'gas' (pressed, for skipping the intro flight).
    on(name, fn) {
      handlers[name] = fn
    },
  }
}

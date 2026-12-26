// Keyboard, gamepad and pointer lock. Listens from the moment it loads, before the game is built.
import { clamp } from '../track/math.js'
import { setSetting, settings } from '../settings.js'
import { trackAfter } from '../tracks.js'
import { UPRIGHT } from '../touchControls.js'
import { uiSound } from '../uiSound.js'
import { game, PLAY_CAMS, PLAY_LABELS, REPLAY_CAMS, replayLabel, setPaused } from './state.js'

export const keys = new Set()
const upright = matchMedia(UPRIGHT)

// C, the gamepad's Y (Triangle) and the touch camera button: the next driving camera, or in auto-race
// Broadcast (cuts between them all), then each of its cameras held. The choice stays until the player changes it.
export function cycleCamera() {
  // Nothing to see change there, and the next race would start on a camera nobody chose.
  if (onStartMenu()) return
  // After the end, behind another truck: high or close.
  if (game.watching) {
    game.playCam = PLAY_CAMS.indexOf(PLAY_CAMS[game.playCam] === 'close' ? 'high' : 'close')
    game.cameraSnap = true
    game.hud?.showCamera(PLAY_LABELS[PLAY_CAMS[game.playCam]])
    return
  }
  if (game.autoRace) {
    const next = game.replayPicked ? game.replayCam + 1 : 0
    game.replayPicked = next < REPLAY_CAMS.length
    game.replayCam = next % REPLAY_CAMS.length
    game.replayCamT = 0
  } else {
    game.playCam = (game.playCam + 1) % PLAY_CAMS.length
    if (PLAY_CAMS[game.playCam] === 'high' || PLAY_CAMS[game.playCam] === 'close') game.cameraSnap = true
  }
  // Held or cutting between them all: the legend says which, without the shot Broadcast happens to be on.
  game.hud?.showCamera(!game.autoRace ? PLAY_LABELS[PLAY_CAMS[game.playCam]] : game.replayPicked ? replayLabel() : 'BROADCAST')
}

// Left on the d-pad, or Q: the next song on the radio, as in GTA. The choice is saved with the settings.
export function nextTrack() {
  if (onStartMenu()) return
  if (!settings.sound || !settings.music) {
    game.hud?.showTrack('MUSIC IS OFF')
    return
  }
  const next = trackAfter(settings.track)
  setSetting('track', next.id)
  game.hud?.showTrack(next.name)
}
let tunerToggledAt = -Infinity
let unlockPausedAt = -Infinity

// Pause is for a race. The start menu is not one.
function onStartMenu() {
  return !!document.querySelector('.hud.in-menu')
}

// Filled in as the game is built, so a key pressed while loading does nothing.
export const actions = {
  cycleDebugView: null,
  toggleStats: null,
  toggleInspector: null,
  armFreeCam: null,
  closePanel: null,
  stowPanel: null,
  // Driving off the menu starts a race, so the rivals have one to run.
  startFromMenu: null,
  skipRaceIntro: null,
  // Spectating: 1 for the next truck, -1 for the one before.
  watch: null,
}

window.addEventListener('keydown', (event) => {
  padLast = false
  // The settings screen takes the keys while it is open: Esc goes back, the rest work its controls
  // (arrows move a slider) and none of them drive or start a race.
  if (game.hud?.settingsOpen()) {
    if (event.code === 'Escape' && !event.repeat) game.hud.closeSettings()
    return
  }
  // With a friend: T writes to them, V mutes the microphone.
  if (game.online?.named && !event.repeat && !event.metaKey && !event.ctrlKey) {
    if (event.code === 'KeyT') {
      // Or the t lands in the box it opens.
      event.preventDefault()
      // The key that lets go of the gas would land in the box too, and leave it held down.
      keys.clear()
      game.hud.openChat()
      return
    }
    if (event.code === 'KeyV') game.online.toggleMic()
  }
  // The waiting screen: the keys work its buttons and drive nothing. Esc leaves, same as LEAVE.
  if (game.hud?.lobbyOpen()) {
    if (event.code === 'Escape' && !event.repeat) game.hud.closeLobby()
    return
  }
  keys.add(event.code)
  if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault()
  if (game.placeMode && (event.code === 'F3' || event.code === 'F4' || event.code === 'Escape')) {
    event.preventDefault()
    return
  }
  // Photo mode has its own keys. P and H hide its panel, Esc leaves, and the placer must not open on top.
  if (game.photo?.on) {
    if (['F3', 'F5', 'Tab'].includes(event.code)) event.preventDefault()
    if (event.code === 'KeyM') event.stopImmediatePropagation()
    if (event.repeat) return
    if (event.code === 'KeyH') actions.stowPanel()
    // The first Esc gives back the mouse or leaves fullscreen. Only the next one leaves photo mode.
    if (event.code === 'Escape' && !game.photo.escTaken()) actions.closePanel()
    return
  }
  if (event.code === 'KeyH' && !event.repeat) game.hud?.toggle()
  // Leave the browser's own find shortcut alone.
  if (event.code === 'KeyF' && !event.repeat && !event.metaKey && !event.ctrlKey) actions.toggleStats?.()
  if (event.code === 'KeyC' && !event.repeat) cycleCamera()
  if (event.code === 'KeyP') tunerToggledAt = performance.now()
  if (event.code === 'F3') {
    event.preventDefault()
    if (!event.repeat && !game.online) {
      const entering = !document.body.classList.contains('hud-free')
      setPaused(entering, true)
      if (entering) actions.armFreeCam?.()
    }
    return
  }
  if (event.code === 'F4') {
    event.preventDefault()
    if (!event.repeat) actions.cycleDebugView?.()
    return
  }
  if (event.code === 'F5') {
    event.preventDefault()
    if (!event.repeat) actions.toggleInspector?.()
    return
  }
  if (event.code === 'Escape' && !event.repeat) {
    if (document.pointerLockElement) return
    // Some browsers still deliver the Esc that just released pointer lock.
    if (performance.now() - unlockPausedAt < 300) return
    if (onStartMenu() && !game.paused) {
      game.hud?.closeMenuPage()
      return
    }
    setPaused(!game.paused)
  }
  if (game.paused) return
  if (event.code === 'KeyQ' && !event.repeat && !event.metaKey && !event.ctrlKey && !game.placeMode) nextTrack()
  if (game.watching && !event.repeat && (event.code === 'ArrowLeft' || event.code === 'ArrowRight')) actions.watch?.(event.code === 'ArrowRight' ? 1 : -1)
  // Before the menu check below, so the press that starts a race doesn't also skip its intro.
  if ((event.code === 'Space' || event.code === 'KeyW') && !event.repeat && !game.placeMode) actions.skipRaceIntro?.()
  if (game.hud && ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(event.code)) {
    // The race start hides the menu, under the screen wipe.
    actions.startFromMenu?.()
  }
})
// While the mouse is captured the browser keeps Esc for itself and only reports the
// unlock. The tuner (P) also releases the mouse, and that must not pause.
document.addEventListener('pointerlockchange', () => {
  if (game.placeMode || game.hud?.chatOpen()) return
  if (document.pointerLockElement || !document.hasFocus()) return
  if (performance.now() - tunerToggledAt < 300) return
  if (document.body.classList.contains('hud-free')) return
  if (onStartMenu()) return
  setPaused(true)
  unlockPausedAt = performance.now()
})
window.addEventListener('keyup', (event) => keys.delete(event.code))

// ---------- Gamepad outside the driving ----------
// Start pauses and resumes, Y (Triangle) changes camera, left on the d-pad the song on the radio, A skips the intro flight.
// On a menu, card or the settings, the d-pad or left stick moves
// between buttons, A presses, B goes back, and the bumpers change settings tabs. Driving itself is in readInput.
const PAD = { a: 0, b: 1, lb: 4, rb: 5, y: 3, view: 8, start: 9, up: 12, down: 13, left: 14, right: 15 }
const held = new Set()
let repeatAt = 0
// The gamepad, and whether it was touched after the keyboard. Vibration goes only to one being played on.
let connected = null
let padLast = false
let padDown = false
export function padInUse() {
  return padLast ? connected : null
}
function padKind({ id }) {
  if (/054c|playstation|dualsense|dualshock|^wireless controller/i.test(id)) return 'sony'
  if (/057e|nintendo|joy-con|^pro controller/i.test(id)) return 'nintendo'
  return 'xbox'
}
// The legend while spectating: [keys, what they do] for what was touched last, the keyboard or the gamepad.
const WATCH_KEYS = {
  keyboard: [[['←', '→'], 'SWITCH TRUCK'], [['C'], 'CAMERA'], [['ESC'], 'MENU']],
  sony: [[['L1', 'R1'], 'SWITCH TRUCK'], [['TRIANGLE'], 'CAMERA'], [['OPTIONS'], 'MENU']],
  nintendo: [[['L', 'R'], 'SWITCH TRUCK'], [['X'], 'CAMERA'], [['+'], 'MENU']],
  xbox: [[['LB', 'RB'], 'SWITCH TRUCK'], [['Y'], 'CAMERA'], [['MENU'], 'MENU']],
}
export function watchKeys() {
  const pad = padInUse()
  return WATCH_KEYS[pad ? padKind(pad) : 'keyboard']
}
// What skips the intro flight, as printed on whatever is plugged in. On a pad it is always the bottom face button.
export function skipKey() {
  if (connected) return { sony: 'X', nintendo: 'B', xbox: 'A' }[padKind(connected)]
  if (!document.documentElement.classList.contains('is-touch')) return 'SPACEBAR'
  // Upright there are no buttons: a tap anywhere does it.
  return upright.matches ? 'TAP' : 'GAS'
}
function padTouched(pad) {
  return pad.buttons.some((b) => b.pressed || b.value > 0.1)
    || Math.abs(pad.axes[0] ?? 0) > 0.3 || Math.abs(pad.axes[1] ?? 0) > 0.3
}
let lastDir = ''

// The layer on top, if one is up: its root element.
function topLayer() {
  return document.querySelector('.settings.on:not(.is-leaving)')
    ?? document.querySelector('.pause.on:not(.is-leaving)')
    ?? document.querySelector('.finish.on:not(.is-leaving)')
    ?? document.querySelector('.menu:not(.is-hidden):not(.is-leaving)')
}
// Up and down skip the tabs that aren't chosen: left and right change tab.
function choices(layer) {
  return [...layer.querySelectorAll('button, input[type=range]')].filter((el) => el.offsetParent !== null && !el.disabled && !el.closest('[inert]')
    && !el.matches('.settings-tab:not([aria-selected="true"])'))
}
function moveFocus(layer, step) {
  const list = choices(layer)
  if (!list.length) return
  const at = list.indexOf(document.activeElement)
  const next = at < 0 ? list[0] : list[(at + step + list.length) % list.length]
  if (next !== document.activeElement) uiSound.hover()
  next.focus({ preventScroll: true })
  next.scrollIntoView({ block: 'nearest' })
  document.documentElement.classList.add('pad-nav')
}
function nudge(layer, dir) {
  const el = document.activeElement
  if (layer.contains(el) && el.matches('input[type=range]')) {
    if (dir > 0) el.stepUp()
    else el.stepDown()
    el.dispatchEvent(new Event('input', { bubbles: true }))
    return
  }
  if (layer.contains(el) && el.matches('.settings-tab')) {
    const tabs = [...layer.querySelectorAll('.settings-tab')]
    const tab = tabs[(tabs.indexOf(el) + dir + tabs.length) % tabs.length]
    tab.click()
    tab.focus({ preventScroll: true })
    return
  }
  moveFocus(layer, dir)
}
function switchTab(layer, dir) {
  const tabs = [...layer.querySelectorAll('.settings-tab')]
  if (!tabs.length) return
  const at = tabs.findIndex((t) => t.getAttribute('aria-selected') === 'true')
  tabs[(at + dir + tabs.length) % tabs.length].click()
}

// The mouse cursor (public/cursor/cursor.css) is for screens with something to click. It hides from the intro
// flight on, and is back with the pause card, the results, the menu and the developer's panels.
const CURSOR_STEP = 100 // ms between looks
let cursorAt = 0
function updateCursor(now) {
  if (!game.hud || now - cursorAt < CURSOR_STEP) return
  cursorAt = now
  const needed = onStartMenu() || topLayer() || game.photo?.on || game.placeMode
    || document.querySelector('.tuner:not([hidden]):not(.is-stowed)')
  document.documentElement.classList.toggle('no-cursor', !needed)
}

function pollPad(now) {
  requestAnimationFrame(pollPad)
  updateCursor(now)
  let pad = null
  for (const candidate of navigator.getGamepads?.() ?? []) if (candidate) pad = candidate
  connected = pad
  if (pad && !padLast) padLast = padTouched(pad)
  // A pad sends no events of its own. Everything that waits for the first key or click listens for this too,
  // sound above all, and it comes before the press does anything.
  const down = !!pad?.buttons.some((b) => b.pressed)
  if (down && !padDown) window.dispatchEvent(new Event('padpress'))
  padDown = down
  if (!pad || !game.hud) return
  const pressed = (i) => !!pad.buttons[i]?.pressed
  const tapped = (i) => {
    const on = pressed(i)
    const was = held.has(i)
    if (on) held.add(i)
    else held.delete(i)
    return on && !was
  }
  const ax = pad.axes[0] ?? 0
  const ay = pad.axes[1] ?? 0
  const dir = pressed(PAD.up) || ay < -0.6 ? 'up' : pressed(PAD.down) || ay > 0.6 ? 'down'
    : pressed(PAD.left) || ax < -0.6 ? 'left' : pressed(PAD.right) || ax > 0.6 ? 'right' : ''
  // A direction fires once, then repeats while held.
  let step = ''
  if (dir && (dir !== lastDir || now >= repeatAt)) {
    step = dir
    repeatAt = now + (dir !== lastDir ? 380 : 110)
  }
  lastDir = dir
  const a = tapped(PAD.a)
  const b = tapped(PAD.b)
  const lb = tapped(PAD.lb)
  const rb = tapped(PAD.rb)
  const start = tapped(PAD.start)
  const y = tapped(PAD.y)
  const left = tapped(PAD.left)
  if (game.photo?.on || game.placeMode) return

  const layer = topLayer()
  const inSettings = !!game.hud.settingsOpen?.()
  if (start) {
    if (inSettings) game.hud.closeSettings()
    else if (!game.hud.lobbyOpen() && !(onStartMenu() && !game.paused)) setPaused(!game.paused)
    return
  }
  if (!layer) {
    if (y) cycleCamera()
    if (left && !game.paused) nextTrack()
    if (game.watching && (lb || rb)) actions.watch?.(rb ? 1 : -1)
    // As Space does. The press that starts the race is spent on the menu, so it takes a new one.
    if (a) actions.skipRaceIntro?.()
    return
  }
  if (step === 'up') moveFocus(layer, -1)
  else if (step === 'down') moveFocus(layer, 1)
  else if (step === 'left') nudge(layer, -1)
  else if (step === 'right') nudge(layer, 1)
  if (inSettings && (lb || rb)) switchTab(layer, rb ? 1 : -1)
  if (a) {
    const el = document.activeElement
    if (layer.contains(el) && !el.matches('input[type=range]')) el.click()
    else moveFocus(layer, 0)
  }
  if (b) {
    if (inSettings) game.hud.closeSettings()
    else if (game.hud.lobbyOpen()) game.hud.closeLobby()
    else if (game.paused || (game.online && !game.hud.lobbyOpen())) setPaused(false)
    else if (onStartMenu()) game.hud.closeMenuPage()
  }
}
requestAnimationFrame(pollPad)
// The pad's focus ring goes away once the mouse is back.
window.addEventListener('pointermove', () => document.documentElement.classList.remove('pad-nav'))
window.addEventListener('blur', () => keys.clear())

export function readInput() {
  let steer = 0
  let throttle = 0
  let brake = 0
  let handbrake = false
  let nitro = false
  let pitch = 0
  let reset = false
  let padName = ''

  if (keys.has('KeyA') || keys.has('ArrowLeft')) steer -= 1
  if (keys.has('KeyD') || keys.has('ArrowRight')) steer += 1
  if (keys.has('KeyW')) throttle = 1
  if (keys.has('KeyS')) brake = 1
  if (keys.has('Space')) handbrake = true
  if (keys.has('ShiftLeft') || keys.has('ShiftRight')) nitro = true
  if (keys.has('KeyR')) reset = true

  const pads = navigator.getGamepads?.() ?? []
  let pad = null
  for (const candidate of pads) if (candidate) pad = candidate
  if (pad) {
    padName = pad.id.replace(/\s*\(.*?\)\s*/g, '').slice(0, 42)
    const dead = 0.15
    if (Math.abs(pad.axes[0]) > dead) steer = pad.axes[0]
    const trigger = (button, axisIndex) => {
      const fromButton = pad.buttons[button]?.value ?? 0
      const axis = pad.axes[axisIndex]
      const fromAxis = axis === undefined ? 0 : clamp((axis + 1) / 2, 0, 1)
      return Math.max(fromButton, fromAxis > 0.05 ? fromAxis : 0)
    }
    throttle = Math.max(throttle, trigger(7, 5))
    brake = Math.max(brake, trigger(6, 4))
    if (Math.abs(pad.axes[1]) > dead) pitch = pad.axes[1]
    if (pad.buttons[2]?.pressed) handbrake = true
    if (pad.buttons[PAD.view]?.pressed) reset = true
    if (pad.buttons[0]?.pressed || pad.buttons[5]?.pressed) nitro = true
  }

  // Touch controls (touchControls.js). NITRO also drives, since one thumb can't hold both. An upright phone's
  // one-thumb controller goes by the clock too, so it is brought up to now first.
  game.hud?.touch?.step()
  const touch = game.hud?.touch?.state
  if (touch) {
    if (touch.steer) steer = touch.steer
    if (touch.gas || touch.nitro) throttle = 1
    if (touch.brake) brake = 1
    if (touch.drift) handbrake = true
    if (touch.nitro) nitro = true
  }

  if (keys.has('KeyW') || touch?.gas || touch?.nitro) pitch = -1
  if (keys.has('KeyS') || touch?.brake) pitch = 1

  return { steer: clamp(steer, -1, 1), throttle, brake, handbrake, nitro, pitch: clamp(pitch, -1, 1), reset, padName }
}

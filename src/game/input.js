// Keyboard, gamepad and pointer lock. Listens from the moment it loads, before the game is built.
import { clamp } from '../track/math.js'
import { game, PLAY_CAMS, REPLAY_CAMS, setPaused } from './state.js'

export const keys = new Set()
let tunerToggledAt = -Infinity
let unlockPausedAt = -Infinity

// Filled in as the game is built, so a key pressed while loading does nothing.
export const actions = {
  toggleWireframe: null,
  toggleStats: null,
  toggleInspector: null,
  armFreeCam: null,
  closePanel: null,
  stowPanel: null,
  // Driving off the menu starts a race, so the rivals have one to run.
  startFromMenu: null,
  skipRaceIntro: null,
}

window.addEventListener('keydown', (event) => {
  // The settings screen takes the keys while it is open: Esc goes back, the rest work its controls
  // (arrows move a slider) and none of them drive or start a race.
  if (game.hud?.settingsOpen()) {
    if (event.code === 'Escape' && !event.repeat) game.hud.closeSettings()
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
  if (event.code === 'KeyC' && !event.repeat) {
    if (game.autoRace) {
      game.replayCam = (game.replayCam + 1) % REPLAY_CAMS.length
      game.replayCamT = 0
    } else {
      game.playCam = (game.playCam + 1) % PLAY_CAMS.length
      if (PLAY_CAMS[game.playCam] === 'high' || PLAY_CAMS[game.playCam] === 'close') game.cameraSnap = true
    }
  }
  if (event.code === 'KeyP') tunerToggledAt = performance.now()
  if (event.code === 'F3') {
    event.preventDefault()
    if (!event.repeat) {
      const entering = !document.body.classList.contains('hud-free')
      setPaused(entering, true)
      if (entering) actions.armFreeCam?.()
    }
    return
  }
  if (event.code === 'F4') {
    event.preventDefault()
    if (!event.repeat) actions.toggleWireframe?.()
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
    setPaused(!game.paused)
  }
  if (game.paused) return
  // Before the menu check below, so the press that starts a race doesn't also skip its intro.
  if (event.code === 'KeyW' && !event.repeat && !game.placeMode) actions.skipRaceIntro?.()
  if (game.hud && ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(event.code)) {
    // The race start hides the menu, under the screen wipe.
    actions.startFromMenu?.()
  }
})
// While the mouse is captured the browser keeps Esc for itself and only reports the
// unlock. The tuner (P) also releases the mouse, and that must not pause.
document.addEventListener('pointerlockchange', () => {
  if (game.placeMode) return
  if (document.pointerLockElement || !document.hasFocus()) return
  if (performance.now() - tunerToggledAt < 300) return
  if (document.body.classList.contains('hud-free')) return
  setPaused(true)
  unlockPausedAt = performance.now()
})
window.addEventListener('keyup', (event) => keys.delete(event.code))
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
    if (pad.buttons[3]?.pressed) reset = true
    if (pad.buttons[0]?.pressed || pad.buttons[5]?.pressed) nitro = true
  }

  if (keys.has('KeyW')) pitch = -1
  if (keys.has('KeyS')) pitch = 1

  return { steer: clamp(steer, -1, 1), throttle, brake, handbrake, nitro, pitch: clamp(pitch, -1, 1), reset, padName }
}

// Dev page for the game interface (ui.html): every screen of the HUD with made-up race data, no 3D world.
// Buttons along the bottom switch screens; B hides the buttons for a clean screenshot.
// Keep it in step with hud.js: a new screen or HUD call gets a state here. See docs/ui-guide.md.
import { createHud } from './hud.js'
import { BLUE, GREEN, RED, css } from './palette.js'
import { SECTIONS } from './settings.js'

const hud = createHud(['Chicane', 'Ocean drive', 'Waterfront', 'Bridge', 'Beach loop'])
hud.setOff(false)

// A made-up lap for the minimap, with the three rivals on it.
const lap = Array.from({ length: 160 }, (_, i) => {
  const a = (i / 160) * Math.PI * 2
  return { x: Math.cos(a) * 200 + Math.sin(a * 3) * 40, z: Math.sin(a) * 130 }
})
const rivals = [
  { x: -120, z: 100, color: css(BLUE) },
  { x: 190, z: -30, color: css(GREEN) },
  { x: 0, z: -130, color: css(RED) },
]

function racing(extra = {}) {
  hud.setMenuVisible(false)
  hud.setPaused(false)
  hud.setFinished(null)
  hud.setRace({
    phase: 'racing', lights: null, lap: 'LAP 2 / 3', raceTime: '1:42.18', lapTime: '0:38.04',
    bestText: '1:01.77', position: '2nd / 4', ...extra,
  })
  hud.setSpeed(87)
  hud.setNitro(0.64, false)
  hud.setBars([0.4, 0.55, 0.7, 0.3])
  hud.setMinimap(lap, 150, 90, 0.8, rivals)
}

const STATES = {
  Menu: () => {
    racing({ phase: 'menu' })
    hud.setMenuVisible(true)
  },
  'Red 1': () => racing({ phase: 'countdown', lights: { red: 1, go: false } }),
  'Red 3': () => racing({ phase: 'countdown', lights: { red: 3, go: false } }),
  Go: () => racing({ lights: { red: 0, go: true } }),
  Racing: () => racing(),
  'Nitro on': () => {
    racing()
    hud.setNitro(0.4, true)
  },
  'Nitro low': () => {
    racing()
    hud.setNitro(0.12, false)
  },
  Callout: () => {
    racing()
    hud.callout('STUCK IT')
  },
  Paused: () => {
    racing()
    hud.setPaused(true)
  },
  // The settings screen, one state per tab, over the pause card. Changes here are the real saved settings.
  ...Object.fromEntries(SECTIONS.map((section, i) => [`Settings: ${section.label}`, () => {
    racing()
    hud.setPaused(true)
    hud.openSettings(i)
  }])),
  Finished: () => {
    racing({ phase: 'finished', position: '1st / 4' })
    hud.setFinished('3:07.42', '1st place · New best lap')
  },
  // Plays the screen wipe that covers race starts, restarts and the way back to the menu.
  Wipe: () => {
    racing()
    hud.transition(() => {})
  },
  // Touch controls, forced on for the preview (the setting is left alone).
  'Touch: racing': () => {
    racing()
    forceTouch(true)
  },
  'Touch: lights': () => {
    racing({ phase: 'countdown', lights: { red: 2, go: false } })
    forceTouch(true)
  },
  'HUD off': () => {
    racing()
    hud.setOff(true)
  },
}

let touchForced = false
function forceTouch(on) {
  if (on) document.documentElement.classList.add('is-touch')
  else if (touchForced) document.documentElement.classList.remove('is-touch')
  touchForced = on
}

const bar = document.createElement('div')
bar.className = 'preview-bar'
document.body.append(bar)
const buttons = Object.keys(STATES).map((name) => {
  const button = document.createElement('button')
  button.textContent = name
  button.addEventListener('click', () => show(name))
  bar.append(button)
  return button
})

function show(name) {
  hud.closeSettings()
  forceTouch(false)
  hud.setOff(false)
  STATES[name]()
  buttons.forEach((b) => b.setAttribute('aria-pressed', String(b.textContent === name)))
  history.replaceState(null, '', `#${encodeURIComponent(name)}`)
}

window.addEventListener('hashchange', () => {
  const name = decodeURIComponent(location.hash.slice(1))
  if (name in STATES) show(name)
})
window.addEventListener('keydown', (event) => {
  if (event.code === 'KeyB' && !hud.settingsOpen()) bar.classList.toggle('is-hidden')
  if (event.code === 'Escape') hud.closeSettings()
})
// For scripted recordings (scripts/record_ui_video.cjs): the HUD and the helpers above.
globalThis.__preview = { hud, show, racing, lap, rivals }
show(decodeURIComponent(location.hash.slice(1)) in STATES ? decodeURIComponent(location.hash.slice(1)) : 'Menu')

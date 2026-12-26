// Dev page for the game interface (ui.html): every screen of the HUD with made-up race data, no 3D world.
// Buttons along the bottom switch screens; B hides the buttons for a clean screenshot.
// Keep it in step with hud.js: a new screen or HUD call gets a state here. See docs/ui-guide.md.
import { createHud } from './hud.js'
import { BLUE, CREAM, GREEN, RED, YELLOW, css } from './palette.js'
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

// The race order with the player in this place: '2nd / 4'. Out of '3rd / 3' there are three left, and the player is out.
function order(place, watched = false) {
  const [at, field] = place.split(' / ').map((n) => parseInt(n, 10))
  const list = [BLUE, GREEN, RED].map((paint) => ({ id: css(paint), paint, focus: false, out: false }))
  if (field < 4) {
    list[at - 1].focus = watched
    return [...list, { id: 'player', paint: YELLOW, focus: !watched, out: true }]
  }
  list.splice(at - 1, 0, { id: 'player', paint: YELLOW, focus: true, out: false })
  return list
}

function racing({ position = '2nd / 4', watched = false, ...extra } = {}) {
  hud.setMenuVisible(false)
  hud.setPaused(false)
  hud.setFinished(null)
  hud.setWatching(null)
  hud.setRace({
    phase: 'racing', lights: null, raceTime: '1:42.18', lapTime: '0:38.04',
    bestText: '1:01.77', order: order(position, watched), ...extra,
  })
  hud.setMotion()
  hud.setSpeed(87)
  hud.setHealth(1)
  hud.setNitro(0.64, false)
  hud.setMinimap(lap, 150, 90, 0.8, rivals)
}

// The lobby buttons and chat are wired once for the page, as in the game.
let lobbyReady = false
function wireLobby() {
  if (lobbyReady) return
  const nothing = () => {}
  hud.onLobby({
    join: nothing, ready: nothing, leave: () => hud.setLobby(null), mic: nothing,
    link: '', maxName: 12, maxChat: 120, chat: (text) => hud.chatLine('Rosa', text, true),
  })
  lobbyReady = true
}

function previewChat() {
  wireLobby()
  hud.setOnline(true)
  hud.setMic('on')
  hud.chatLine('Maximilian', 'nice jump!', false)
  hud.chatLine('Rosa', 'wait until you see the next one', true)
  hud.openChat()
}

function lobby(extra = {}) {
  wireLobby()
  racing({ phase: 'menu' })
  hud.setMenuVisible(true)
  hud.setLobby({
    link: 'https://example.com/?race=K7MPX2QD', status: 'Send the link to your friend', ready: false,
    friend: 'waiting', ping: null, name: 'Rosa', friendName: '', ...extra,
  })
}

// A slide from nothing to `most`, then how it ended.
let slideTimer = 0
function slideRun(most, won) {
  racing()
  let slide = 0
  slideTimer = setInterval(() => {
    slide += 0.01
    if (slide < most) return hud.setNitro(0.3, false, slide)
    clearInterval(slideTimer)
    hud.setNitro(0.3, false, most)
    hud.endSlide(won)
    hud.setNitro(won ? 1 : 0.3, false, 0)
    if (won) hud.callout('POWERSLIDE!', 1, true)
  }, 16)
}

// Each order for a while, given again every frame as the game does.
let orderTimer = 0
function orderRun(places) {
  const from = performance.now()
  const step = () => racing({ position: places[Math.min(places.length - 1, Math.floor((performance.now() - from) / 1600))] })
  step()
  orderTimer = setInterval(step, 16)
}

const STATES = {
  Menu: () => {
    racing({ phase: 'menu' })
    hud.setMenuVisible(true)
  },
  'Menu: difficulty': () => {
    racing({ phase: 'menu' })
    hud.setMenuVisible(true)
    hud.openDifficulty()
  },
  'Menu: friend race': () => {
    racing({ phase: 'menu' })
    hud.setMenuVisible(true)
    hud.openFriends()
  },
  'Intro: keyboard': () => {
    racing({ phase: 'countdown' })
    hud.setSkip('SPACEBAR TO SKIP')
  },
  'Intro: controller': () => {
    racing({ phase: 'countdown' })
    hud.setSkip('X TO SKIP')
  },
  'Red 1': () => racing({ phase: 'countdown', lights: { red: 1, go: false } }),
  'Red 3': () => racing({ phase: 'countdown', lights: { red: 3, go: false } }),
  Go: () => racing({ lights: { red: 0, go: true } }),
  Racing: () => racing(),
  // The cards trade places: up to the lead, down to last, and one of the others out.
  'Order: gain': () => orderRun(['3rd / 4', '2nd / 4', '1st / 4']),
  'Order: lose': () => orderRun(['1st / 4', '2nd / 4', '4th / 4']),
  'Order: out': () => orderRun(['3rd / 4', '3rd / 3']),
  'Auto-race: broadcast': () => racing({ camera: 'BROADCAST · CHASE' }),
  'Auto-race: camera': () => racing({ camera: 'DRIVER' }),
  'Auto-race: aerial': () => racing({ camera: 'DRONE', aerial: true }),
  'Camera switched': () => {
    racing()
    hud.showCamera('DRIVER')
  },
  'Song switched': () => {
    racing()
    hud.showTrack('Arcade Action')
  },
  'Nitro on': () => {
    racing()
    hud.setNitro(0.4, true)
  },
  'Nitro low': () => {
    racing()
    hud.setNitro(0.12, false)
  },
  // Health, over the nitro bar: smoking, on fire with the way to the pits, and what a hit takes.
  'Health: hurt': () => {
    racing()
    hud.setHealth(0.38)
  },
  'Health: on fire': () => {
    racing()
    hud.setHealth(0.07, true, 640)
    hud.setWarning('PIT LANE RIGHT')
  },
  'Health: hit': () => {
    racing()
    hud.setHealth(0.9)
    setTimeout(() => hud.setHealth(0.62), 600)
  },
  // The powerslide's part of the nitro bar: growing, full (would pay now), on a full tank, paid and lost.
  'Slide: growing': () => {
    racing()
    hud.setNitro(0.3, false, 0.5)
  },
  'Slide: ready': () => {
    racing()
    hud.setNitro(0.3, false, 1)
  },
  'Slide: full tank': () => {
    racing()
    hud.setNitro(1, false, 0.6)
  },
  'Slide: won': () => slideRun(1, true),
  'Slide: lost': () => slideRun(0.7, false),
  // The furthest the driving moves the HUD (game/hudMotion.js): full lock on nitro, and the same over a big
  // jump. Nothing may leave the screen.
  'Moved: nitro': () => {
    racing()
    hud.setMotion({ x: -18, roll: -1.17, yaw: 2.6, boost: 0.65 })
  },
  'Moved: right': () => {
    racing()
    hud.setMotion({ x: -18, y: 16, roll: -1.17, yaw: 2.6, pitch: 1.6, boost: 0 })
  },
  'Moved: left': () => {
    racing()
    hud.setMotion({ x: 18, y: -16, roll: 1.17, yaw: -2.6, pitch: -1.6, boost: 0 })
  },
  Callout: () => {
    racing()
    hud.callout('STUCK IT', 1, true)
  },
  'Callout: pass': () => {
    racing()
    hud.callout('OVERTAKE', 1, true)
  },
  'Callout: powerslide': () => {
    racing()
    hud.callout('POWERSLIDE!', 1, true)
  },
  'Callout: powerslide failed': () => {
    racing()
    hud.callout('POWERSLIDE FAILED', 1, false, true)
  },
  'Callout: two laps': () => {
    racing()
    hud.callout('TWO LAPS REMAINING', 2)
  },
  'Callout: one lap': () => {
    racing()
    hud.callout('ONE LAP REMAINING', 2)
  },
  // Stays until another screen is chosen.
  'Callout: wrong way': () => {
    racing()
    hud.setWarning('WRONG WAY')
  },
  'Callout: best lap': () => {
    racing()
    hud.callout('ONE LAP REMAINING', 2)
    hud.callout('NEW BEST LAP', 2)
  },
  'Callout: finished': () => {
    racing()
    hud.callout('MAXIMILIAN FINISHED', 2)
  },
  'Callout: left': () => {
    racing()
    hud.callout('MAXIMILIAN LEFT', 2)
  },
  // Taking turns: OVERTAKE comes when STUCK IT has gone.
  'Callout: queue': () => {
    racing()
    hud.callout('STUCK IT', 1, true)
    setTimeout(() => hud.callout('OVERTAKE', 1, true), 300)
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
    hud.setFinished('3:07.42', 'New best lap', 'YOU WON')
  },
  'Finished: 2nd': () => {
    racing({ phase: 'finished', position: '2nd / 4' })
    hud.setFinished('3:07.42', 'Best lap 1:01.77', 'YOU CAME 2ND')
  },
  Eliminated: () => {
    racing({ phase: 'finished', position: '3rd / 3' })
    hud.setHealth(0)
    hud.setFinished('ELIMINATED', 'Lap 2 / 3 · 1:42.18', 'ROSA', true)
  },
  'Eliminated: spectate': () => {
    racing({ phase: 'finished', position: '3rd / 3' })
    hud.setHealth(0)
    hud.setFinished('ELIMINATED', 'Lap 2 / 3 · 1:42.18', 'ROSA', true, true)
  },
  Spectating: () => {
    racing({ phase: 'finished', position: '1st / 3', watched: true })
    hud.setWatching({ name: 'Diego', paint: 0x2f7fd6, keys: [[['←', '→'], 'SWITCH TRUCK'], [['C'], 'CAMERA'], [['ESC'], 'MENU']] })
  },
  'Spectating: gamepad': () => {
    racing({ phase: 'finished', position: '1st / 3', watched: true })
    hud.setWatching({ name: 'Diego', paint: 0x2f7fd6, keys: [[['L1', 'R1'], 'SWITCH TRUCK'], [['TRIANGLE'], 'CAMERA'], [['OPTIONS'], 'MENU']] })
  },
  // The waiting screen of a race against a friend.
  'Lobby: name': () => lobby({ asking: true, name: '' }),
  'Lobby: create': () => lobby({ asking: true, name: '', host: true, pickingSlots: true, slots: 2 }),
  'Lobby: create saved': () => lobby({ asking: true, name: 'Rosa', host: true, pickingSlots: true, slots: 2 }),
  'Lobby: paste': () => lobby({ asking: true, pasting: true, name: 'Rosa' }),
  'Lobby: paste name': () => lobby({ asking: true, pasting: true, name: '' }),
  'Lobby: waiting': () => lobby(),
  'Lobby: friend here': () => lobby({ friend: 'here', friendName: 'Maximilian', status: 'Maximilian is here', ping: 34 }),
  'Lobby: both ready': () => lobby({ friend: 'ready', ready: true, friendName: 'Maximilian', status: 'Maximilian is ready', ping: 34 }),
  'Lobby: 3 drivers': () => lobby({
    slots: 3, status: 'Send the link to your friends',
    seats: [
      { name: 'Rosa', state: 'you', paint: YELLOW, mine: true },
      { name: 'Maximilian', state: 'here', paint: BLUE, mine: false },
      { name: '', state: 'waiting', paint: GREEN, mine: false },
    ],
  }),
  'Lobby: 4 drivers waiting': () => lobby({
    slots: 4, status: 'Send the link to your friends',
    seats: [
      { name: 'Rosa', state: 'you', paint: YELLOW, mine: true },
      { name: 'Maximilian', state: 'here', paint: BLUE, mine: false },
      { name: '', state: 'waiting', paint: GREEN, mine: false },
      { name: '', state: 'waiting', paint: RED, mine: false },
    ],
  }),
  'Lobby: AI fill': () => lobby({
    slots: 4, canReady: true, ping: 34, status: 'Press ready, or wait for more friends',
    seats: [
      { name: 'Rosa', state: 'you', paint: YELLOW, mine: true },
      { name: 'Maximilian', state: 'here', paint: BLUE, mine: false },
      { name: 'Rook', state: 'ai', paint: GREEN, mine: false },
      { name: 'Moss', state: 'ai', paint: RED, mine: false },
    ],
  }),
  'Lobby: 4 ready': () => lobby({
    slots: 4, ready: true, ping: 34, status: 'Everyone is ready',
    seats: [
      { name: 'Rosa', state: 'ready', paint: YELLOW, mine: true },
      { name: 'Maximilian', state: 'ready', paint: BLUE, mine: false },
      { name: 'Jules', state: 'ready', paint: GREEN, mine: false },
      { name: 'Nico', state: 'ready', paint: RED, mine: false },
    ],
  }),
  'Lobby: settings': () => {
    lobby()
    hud.openSettings()
  },
  Chat: () => {
    racing()
    previewChat()
  },
  Nametag: () => {
    racing()
    hud.setNametags([
      { name: 'Maximilian', x: innerWidth * 0.38, y: innerHeight * 0.42, size: 1 },
      { name: 'Jules', x: innerWidth * 0.52, y: innerHeight * 0.48, size: 0.85 },
      { name: 'Nico', x: innerWidth * 0.66, y: innerHeight * 0.42, size: 0.7 },
    ])
  },
  // Someone talking: over a friend's name, and alone over a rival or the helicopter.
  'Nametag: talking': () => {
    racing()
    hud.setNametags([
      { name: 'Maximilian', x: innerWidth * 0.38, y: innerHeight * 0.42, size: 1, talking: true, paint: css(GREEN) },
      { name: '', x: innerWidth * 0.52, y: innerHeight * 0.48, size: 0.85, talking: true, paint: css(BLUE) },
      { name: '', x: innerWidth * 0.66, y: innerHeight * 0.42, size: 0.55, talking: true, paint: css(RED) },
    ])
  },
  // Who is talking, over the minimap. Going from one to another shows the swap.
  ...Object.fromEntries([['Vega', BLUE], ['Rook', GREEN], ['Moss', RED], ['Nico', YELLOW], ['Buzz', CREAM]].flatMap(([name, paint]) => (
    ['neutral', 'excited', 'mad'].map((mood) => [`Driver: ${name}${mood === 'neutral' ? '' : `, ${mood}`}`, () => {
      racing()
      hud.loadDrivers()
      hud.setTalker({ name, mood, paint: css(paint) })
    }])
  ))),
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
  // One thumb, for an upright window (ui-guide.md, Touch controls). It can be driven with a finger or the mouse;
  // the states below hold it with a made-up one.
  'Thumb: first drive': () => thumb({ knows: false }),
  'Thumb: first touch': () => {
    thumb({ knows: false })
    finger(0.5, 0.79, [[34, 0]])
  },
  'Thumb: learned': () => {
    thumb()
    finger(0.68, 0.8, [[-40, 0]])
  },
  'Thumb: boost': () => {
    thumb()
    finger(0.5, 0.8, [[30, 0], [30, -30], [30, -62]])
  },
  'Thumb: tank low': () => {
    thumb({ tank: 0.1 })
    finger(0.5, 0.8)
  },
  'Thumb: powerslide': () => {
    thumb({ tank: 0.3, slide: 0.7 })
    finger(0.4, 0.8, [[60, 0]])
  },
  'Thumb: reverse': () => {
    thumb({ knows: false })
    finger(0.5, 0.75, [[-25, 62]])
  },
  'Thumb: left edge': () => {
    thumb({ knows: false })
    finger(0.1, 0.8)
  },
  'Thumb: right edge, low': () => {
    thumb({ knows: false })
    finger(0.93, 0.94)
  },
  'Thumb: callout': () => {
    thumb({ knows: false })
    hud.callout('POWERSLIDE!', 1, true)
    hud.setStatus('Missed a checkpoint')
  },
  'Thumb: menu': () => {
    forceTouch(true)
    STATES.Menu()
  },
  'Thumb: lights': () => {
    thumb({ knows: false })
    hud.setRace({ phase: 'countdown', lights: { red: 2, go: false } })
  },
  'Thumb: intro': () => {
    thumb({ knows: false })
    hud.setRace({ phase: 'countdown', lights: null })
    hud.setSkip('TAP TO SKIP')
  },
  'Touch: watching': () => {
    racing({ camera: 'BROADCAST · CHASE' })
    forceTouch(true)
  },
  'Touch: intro': () => {
    racing({ phase: 'countdown' })
    hud.setSkip('GAS TO SKIP')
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

// The one-thumb controller goes by the clock and the tank, which the game gives it. Here a pretend tank does.
let thumbTimer = 0
function thumb({ knows = true, tank = 0.64, slide = 0 } = {}) {
  forceTouch(true)
  racing()
  hud.touch.setLearned(knows, false)
  thumbTimer = setInterval(() => {
    hud.touch.step()
    const burning = hud.touch.state.nitro && tank > 0
    tank = Math.max(0, Math.min(1, tank + (burning ? -1 / 3 : slide ? 0 : 1 / 30) * 0.016))
    hud.setNitro(tank, burning, slide)
  }, 16)
}
// Puts a finger down at this share of the window and moves it by each [dx, dy] in turn, 30 ms apart.
function finger(x, y, moves = []) {
  const zone = document.querySelector('.thumb-zone')
  const send = (type, dx = 0, dy = 0) => zone.dispatchEvent(new PointerEvent(type, {
    pointerId: 99, button: 0, bubbles: true, cancelable: true, clientX: innerWidth * x + dx, clientY: innerHeight * y + dy,
  }))
  send('pointerdown')
  moves.forEach(([dx, dy], i) => setTimeout(() => send('pointermove', dx, dy), 30 * (i + 1)))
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
  clearInterval(slideTimer)
  clearInterval(orderTimer)
  clearInterval(thumbTimer)
  hud.touch.release()
  hud.closeSettings()
  hud.setLobby(null)
  hud.setNametags(null)
  hud.setTalker(null)
  hud.clearCallouts()
  hud.setSkip('')
  hud.setStatus('')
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
  if (event.code === 'KeyB' && !hud.settingsOpen()) {
    // Out of the way of a thumb too.
    bar.style.pointerEvents = bar.classList.toggle('is-hidden') ? 'none' : ''
  }
  if (event.code === 'Escape') {
    if (hud.settingsOpen()) hud.closeSettings()
    else if (hud.lobbyOpen()) hud.closeLobby()
    else hud.closeMenuPage()
  }
})
// For scripted recordings (scripts/record_ui_video.cjs): the HUD and the helpers above.
globalThis.__preview = { hud, show, racing, order, lap, rivals }
show(decodeURIComponent(location.hash.slice(1)) in STATES ? decodeURIComponent(location.hash.slice(1)) : 'Menu')

import './hud.css'
import { assetUrl } from './assetUrl.js'
import { createCallouts } from './callouts.js'
import { createDriverCard } from './driverCard.js'
import { createRanks } from './ranks.js'
import { createDevMenu } from './devMenu.js'
import { BLUE, CREAM, GREEN, RED, YELLOW, css } from './palette.js'
import { onSettings, resetSettings, SECTIONS, setSetting, settings } from './settings.js'
import { createTouchControls, UPRIGHT } from './touchControls.js'
import { onScreen, uiSound } from './uiSound.js'

const DIFFICULTY_KEY = 'bounce-club-difficulty'
// The outline colour of the interface (--ink in index.html).
const INK = '#141210'
// Phosphor's chat-centered-dots (license.md), with its dots as shapes of their own so that they can move.
const TALK_SHAPE = 'M216,40H40A16,16,0,0,0,24,56V184a16,16,0,0,0,16,16h60.43l13.68,23.94a16,16,0,0,0,27.78,0L155.57,200H216a16,16,0,0,0,16-16V56A16,16,0,0,0,216,40Z'
const TALK_ICON = `<svg viewBox="0 0 256 256" aria-hidden="true"><path class="talk-drop" d="${TALK_SHAPE}"/><path class="talk-shape" d="${TALK_SHAPE}"/><circle cx="80" cy="120" r="15"/><circle cx="128" cy="120" r="15"/><circle cx="176" cy="120" r="15"/></svg>`

// startNames: debug start points for the developer's window beside the menu (devMenu.js).
export function createHud(startNames = []) {
  const add = (tag, className, parent, text) => {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text != null) node.textContent = text
    parent.append(node)
    return node
  }

  // Writes text only when it changed: setting the same text again still makes the browser repaint it, and
  // outlined, shadowed text is dear to paint over the 3D picture. For elements written nowhere else.
  const setText = (el, value) => {
    const text = String(value ?? '')
    if (el.shownText === text) return
    el.shownText = text
    el.textContent = text
  }

  const setStyle = (el, name, value) => {
    if (el.shownStyle === value) return
    el.shownStyle = value
    el.style[name] = value
  }

  // ---------- Motion ----------
  // Screens play in and out (hud.css, Motion). Interface animations off in the settings, or the system's
  // reduced motion, makes every change instant.
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)')
  const calm = () => !settings.uiMotion || reducedMotion.matches
  // Restarts a CSS animation by taking its class off and putting it back.
  function replay(el, cls) {
    el.classList.remove(cls)
    void el.offsetWidth
    el.classList.add(cls)
  }
  // A layer shown with .on. Hiding plays its exit (is-leaving) for ms before it goes.
  function layer(el, show, ms) {
    clearTimeout(el.leaveTimer)
    if (show) {
      el.classList.remove('is-leaving')
      el.classList.add('on')
      return
    }
    if (!el.classList.contains('on')) return
    if (calm()) {
      el.classList.remove('on', 'is-leaving')
      return
    }
    el.classList.add('is-leaving')
    el.leaveTimer = setTimeout(() => el.classList.remove('on', 'is-leaving'), ms)
  }
  // Children of a staggered group get their place in line, for their delay in hud.css.
  const stagger = (parent) => [...parent.children].forEach((child, i) => child.style.setProperty('--i', i))

  const root = add('div', 'hud is-off', document.body)

  // Darkens the world behind the menu while its camera cuts (cameras/menu.js).
  const menuDip = add('div', 'menu-dip', root)
  const menu = add('div', 'menu is-in', root)
  const logo = add('img', null, add('h1', null, menu))
  logo.src = assetUrl('/textures/logo.webp')
  logo.alt = 'BOUNCE CLUB™'
  add('div', 'accent', menu)
  // The control hint changes on touch screens (hud.css, Touch).
  const tagline = add('p', null, menu, 'Three laps. Three rivals. ')
  add('span', 'tag-keys', tagline, 'Shift for nitro.')
  add('span', 'tag-touch', tagline, 'Hold NITRO to boost.')
  add('span', 'tag-thumb', tagline, 'Flick up to boost.')
  // Pages of buttons in one place, one shown at a time: the menu itself, and what SOLO RACE and FRIEND RACE open.
  const menuPages = add('div', 'menu-pages', menu)
  const mainPage = add('div', 'menu-page on', menuPages)
  const playBtn = add('button', 'btn btn-go', mainPage, 'SOLO RACE')
  playBtn.type = 'button'
  const friendBtn = add('button', 'btn btn-alt', mainPage, 'FRIEND RACE')
  friendBtn.type = 'button'
  const autoBtn = add('button', 'btn btn-alt', mainPage, 'AUTO-RACE')
  autoBtn.type = 'button'
  const menuSettingsBtn = add('button', 'btn btn-alt', mainPage, 'SETTINGS')
  menuSettingsBtn.type = 'button'
  const levelPage = add('div', 'menu-page', menuPages)
  levelPage.inert = true
  add('div', 'menu-label', levelPage, 'Difficulty')
  // What the player reads for each level of DIFFICULTY in ai.js.
  const levelBtns = [['easy', 'NOOB'], ['hard', 'PRO'], ['ultra', 'ULTRA-PRO']].map(([level, name]) => {
    const btn = add('button', 'btn', levelPage, name)
    btn.type = 'button'
    btn.dataset.level = level
    return btn
  })
  const levelBackBtn = add('button', 'btn btn-alt', levelPage, 'BACK')
  levelBackBtn.type = 'button'
  const friendPage = add('div', 'menu-page', menuPages)
  friendPage.inert = true
  add('div', 'menu-label', friendPage, 'Friend race')
  const createBtn = add('button', 'btn btn-go', friendPage, 'CREATE LOBBY')
  createBtn.type = 'button'
  const joinMenuBtn = add('button', 'btn btn-alt', friendPage, 'JOIN LOBBY')
  joinMenuBtn.type = 'button'
  const friendBackBtn = add('button', 'btn btn-alt', friendPage, 'BACK')
  friendBackBtn.type = 'button'
  // The last choice is kept. It is the yellow button, and what driving off the menu starts.
  let difficulty = 'hard'
  try {
    const kept = localStorage.getItem(DIFFICULTY_KEY)
    if (levelBtns.some((btn) => btn.dataset.level === kept)) difficulty = kept
  } catch {}
  function setDifficulty(level) {
    difficulty = level
    for (const btn of levelBtns) {
      btn.classList.toggle('btn-go', btn.dataset.level === level)
      btn.classList.toggle('btn-alt', btn.dataset.level !== level)
    }
    try { localStorage.setItem(DIFFICULTY_KEY, level) } catch {}
  }
  setDifficulty(difficulty)
  let menuPage = mainPage
  function showPage(page) {
    if (menuPage === page) return
    // Swapped by hand, the buttons don't wait for the logo as they do when the whole menu plays in.
    menuPages.style.setProperty('--after', 0)
    menuPage = page
    for (const each of menuPages.children) {
      each.classList.toggle('on', each === page)
      each.inert = each !== page
    }
  }
  function openLevels() {
    showPage(levelPage)
    levelBtns.find((btn) => btn.dataset.level === difficulty).focus({ preventScroll: true })
  }
  function openFriends() {
    showPage(friendPage)
    createBtn.focus({ preventScroll: true })
  }
  // Back to the first page, onto the button that opened this one.
  function closePage() {
    if (menuPage === mainPage) return
    const opener = menuPage === friendPage ? friendBtn : playBtn
    showPage(mainPage)
    opener.focus({ preventScroll: true })
  }
  // Space presses the button in focus here. Left to the game it would drive off on the last choice (input.js).
  for (const page of [levelPage, friendPage]) page.addEventListener('keydown', (event) => {
    if (event.code !== 'Space') return
    event.preventDefault()
    event.stopPropagation()
    if (!event.repeat) event.target.click()
  })

  // Start options for testing. Builds never have it, so they always start at the line with full health.
  const devMenu = import.meta.env.DEV ? createDevMenu(root, startNames) : null
  stagger(menu)
  stagger(mainPage)
  stagger(levelPage)
  stagger(friendPage)
  // The menu plays in again as the loading screen leaves (loading.js), so it isn't spent behind it.
  window.addEventListener('bounce:ready', () => {
    if (!menu.classList.contains('is-hidden')) replay(menu, 'is-in')
  })

  const countdown = add('div', 'countdown', root)
  const gantry = add('div', 'lights', countdown)
  const lamps = [0, 1, 2].map(() => add('span', 'lamp', gantry))
  // Race readout, split as racing games do: the race order top left, times top right.
  // Everything that moves with the driving (setMotion) sits on this pane. The start lights, the nametag, the
  // touch controls and the cards stay still, outside it.
  const pane = add('div', 'hud-pane', root)
  const race = add('div', 'race', pane)
  const raceLeft = add('div', 'race-left', race)
  const raceRight = add('div', 'race-right', race)
  const ranks = createRanks(raceLeft, calm)
  const raceTimeEl = add('div', 'race-time', raceRight)
  const lapTimeEl = add('div', 'lap-time', raceRight)
  const bestEl = add('div', 'best', raceRight)
  add('span', 'best-k', bestEl, 'BEST')
  const bestV = add('span', 'best-v', bestEl, '—')
  // Auto-race only: which camera is on.
  const camEl = add('div', 'cam', raceRight)
  add('span', 'best-k', camEl, 'CAMERA')
  const camV = add('span', 'cam-v', camEl)
  camEl.hidden = true

  const finish = add('div', 'finish', root)
  add('div', 'finish-ribbon', finish)
  const confetti = add('div', 'confetti', finish)
  const finishCard = add('div', 'finish-card', finish)
  add('div', 'accent', finishCard)
  const finishKicker = add('div', 'finish-kicker', finishCard)
  const finishTitle = add('div', 'finish-title', finishCard)
  const finishSub = add('div', 'finish-sub', finishCard)
  const againBtn = add('button', 'btn btn-go', finishCard, 'DRIVE AGAIN')
  againBtn.type = 'button'
  // Only when the player is out and others still race.
  const spectateBtn = add('button', 'btn btn-alt', finishCard, 'SPECTATE')
  spectateBtn.type = 'button'
  spectateBtn.hidden = true
  let spectateFn = null
  spectateBtn.addEventListener('click', () => {
    spectateBtn.blur()
    spectateFn?.()
  })
  // Only when the player is out. Online the first button already leads back to the lobby.
  const outMenuBtn = add('button', 'btn btn-alt', finishCard, 'MAIN MENU')
  outMenuBtn.type = 'button'
  outMenuBtn.hidden = true
  let againOnline = false

  // Spectating: whose truck it is, with a button to each side, and the legend of what the keys do.
  const watch = add('div', 'watch', root)
  watch.hidden = true
  const watchRow = add('div', 'watch-row', watch)
  let watchFn = null
  const watchBtn = (text, label, dir) => {
    const btn = add('button', 'watch-btn', watchRow, text)
    btn.type = 'button'
    btn.setAttribute('aria-label', label)
    btn.addEventListener('click', () => {
      // Or Space and Enter would press it again.
      btn.blur()
      watchFn?.(dir)
    })
  }
  watchBtn('◀', 'Previous truck', -1)
  const watchWho = add('div', 'watch-who', watchRow)
  add('span', 'watch-k', watchWho, 'SPECTATING')
  const watchDot = add('span', 'watch-dot', watchWho)
  const watchName = add('span', 'watch-name', watchWho)
  watchBtn('▶', 'Next truck', 1)
  const watchLegend = add('div', 'watch-legend', watch)
  let watchKeysShown = null

  // Outside the HUD root so it still shows while the HUD is switched off.
  const pause = add('div', 'pause', document.body)
  const pauseCard = add('div', 'pause-card', pause)
  add('div', 'pause-title', pauseCard, 'PAUSED')
  add('div', 'accent', pauseCard)
  const resumeBtn = add('button', 'btn btn-go', pauseCard, 'RESUME')
  resumeBtn.type = 'button'
  const pauseSettingsBtn = add('button', 'btn btn-alt', pauseCard, 'SETTINGS')
  pauseSettingsBtn.type = 'button'
  const resetBtn = add('button', 'btn btn-alt', pauseCard, 'RESET CAR')
  resetBtn.type = 'button'
  const restartBtn = add('button', 'btn btn-alt', pauseCard, 'RESTART RACE')
  restartBtn.type = 'button'
  const menuBtn = add('button', 'btn btn-alt', pauseCard, 'MAIN MENU')
  menuBtn.type = 'button'
  add('div', 'pause-hint', pauseCard, 'ESC\u00a0resume · R\u00a0reset\u00a0car · H\u00a0hud · F\u00a0fps · Q\u00a0next\u00a0song · F3\u00a0hide · F4\u00a0wire')
  stagger(pauseCard)

  // The waiting screen of a race against a friend (net/friendRace.js). A card like the pause card, over the menu.
  const lobby = add('div', 'pause lobby', document.body)
  // SETTINGS is not a lobby control: it floats at the top right, outside the card, while the lobby is open.
  const lobbySettingsBtn = add('button', 'btn btn-alt lobby-settings', lobby, 'SETTINGS')
  lobbySettingsBtn.type = 'button'
  const lobbyCard = add('div', 'pause-card', lobby)
  add('div', 'pause-title', lobbyCard, 'FRIEND RACE')
  add('div', 'accent', lobbyCard)
  // First the player's name, then the seats.
  const nameForm = add('form', 'name-form', lobbyCard)
  const nameLabel = add('label', 'name-label', nameForm, 'YOUR NAME')
  nameLabel.htmlFor = 'driver-name'
  const nameInput = add('input', 'name-input', nameForm)
  nameInput.id = 'driver-name'
  nameInput.type = 'text'
  nameInput.autocomplete = 'off'
  nameInput.spellcheck = false
  const pasteLabel = add('label', 'name-label', nameForm, 'PASTE LINK')
  pasteLabel.htmlFor = 'lobby-invite'
  const pasteInput = add('input', 'name-input paste-input', nameForm)
  pasteInput.id = 'lobby-invite'
  pasteInput.type = 'text'
  pasteInput.autocomplete = 'off'
  pasteInput.spellcheck = false
  pasteInput.placeholder = 'https://…/?race=…'
  // Letters typed here are not the game's keys (P opens the tuner, M the placer).
  // Esc still leaves, same as the LEAVE button.
  for (const field of [nameInput, pasteInput]) {
    for (const kind of ['keydown', 'keyup']) field.addEventListener(kind, (event) => {
      event.stopPropagation()
      if (kind === 'keydown' && event.code === 'Escape' && !event.repeat) closeLobby()
    })
  }
  // Host create screen: 2, 3 or 4 drivers, including the host. Default 2. Join and paste never show this.
  const slotPick = add('div', 'slot-pick', nameForm)
  add('div', 'name-label', slotPick, 'DRIVERS')
  const slotRow = add('div', 'slot-row', slotPick)
  const slotBtns = [2, 3, 4].map((n) => {
    const btn = add('button', 'start-opt', slotRow, String(n))
    btn.type = 'button'
    btn.addEventListener('click', () => setChosenSlots(n))
    return btn
  })
  let chosenSlots = 2
  let lobbyPicking = false
  // AI drivers take the seats no friend has joined.
  const fillRow = add('div', 'fill-row', slotPick)
  const fillLabel = add('label', 'name-label', fillRow, 'FILL WITH AI')
  fillLabel.htmlFor = 'lobby-fill'
  const fillBtn = add('button', 'switch', fillRow)
  fillBtn.type = 'button'
  fillBtn.id = 'lobby-fill'
  add('span', 'switch-knob', fillBtn)
  const fillWord = add('span', 'switch-word', fillBtn)
  let chosenFill = false
  const setChosenFill = (on) => {
    chosenFill = on
    fillBtn.setAttribute('aria-pressed', String(on))
    fillWord.textContent = on ? 'ON' : 'OFF'
  }
  // Two drivers leave no seat to fill: switching on makes it a full grid, and picking 2 switches off.
  fillBtn.addEventListener('click', () => {
    if (!chosenFill && chosenSlots === 2) setChosenSlots(4)
    setChosenFill(!chosenFill)
  })
  const setChosenSlots = (n) => {
    chosenSlots = n === 3 || n === 4 ? n : 2
    slotBtns.forEach((btn, i) => btn.setAttribute('aria-pressed', String([2, 3, 4][i] === chosenSlots)))
    if (chosenSlots === 2) setChosenFill(false)
  }
  setChosenSlots(2)
  slotPick.hidden = true
  const joinBtn = add('button', 'btn btn-go', nameForm, 'JOIN LOBBY')
  joinBtn.type = 'submit'
  const lobbyNote = add('div', 'lobby-note', nameForm, 'Voice is optional. Press MIC in the lobby if you want it.')
  const syncJoin = () => {
    const needName = !nameInput.hidden
    const needPaste = !pasteInput.hidden
    joinBtn.disabled = (needName && !nameInput.value.trim()) || (needPaste && !pasteInput.value.trim())
  }
  nameInput.addEventListener('input', syncJoin)
  pasteInput.addEventListener('input', syncJoin)
  const SLOT_PAINTS = [YELLOW, BLUE, GREEN, RED]
  const seats = add('div', 'seats', lobbyCard)
  const seatEls = Array.from({ length: 4 }, () => {
    const el = add('div', 'seat', seats)
    add('span', 'seat-dot', el)
    return { el, name: add('span', 'seat-name', el), state: add('span', 'seat-state', el) }
  })
  const lobbyLink = add('div', 'lobby-link', lobbyCard)
  const copyBtn = add('button', 'btn btn-alt', lobbyCard, 'COPY LINK')
  copyBtn.type = 'button'
  const lobbyStatus = add('div', 'lobby-status', lobbyCard)
  lobbyStatus.setAttribute('role', 'status')
  const readyBtn = add('button', 'btn btn-go', lobbyCard, 'READY')
  readyBtn.type = 'button'
  const talkRow = add('div', 'talk-row', lobbyCard)
  const lobbyMicBtn = add('button', 'start-opt', talkRow, 'MIC')
  lobbyMicBtn.type = 'button'
  const lobbyChatBtn = add('button', 'start-opt', talkRow, 'CHAT (T)')
  lobbyChatBtn.type = 'button'
  const leaveBtn = add('button', 'btn btn-alt', lobbyCard, 'LEAVE')
  leaveBtn.type = 'button'
  nameForm.hidden = true
  // On the pause card too, shown only online.
  const pauseMicBtn = add('button', 'btn btn-alt', pauseCard, 'MIC')
  pauseMicBtn.type = 'button'
  pauseMicBtn.hidden = true
  pauseSettingsBtn.after(pauseMicBtn)
  stagger(pauseCard)
  stagger(lobbyCard)

  // Chat with a friend: the last lines bottom left, over the lobby and the race alike, and a box to write in.
  const chat = add('div', 'chat', document.body)
  chat.hidden = true
  const chatLog = add('div', 'chat-log', chat)
  chatLog.setAttribute('role', 'log')
  const chatForm = add('form', 'chat-form', chat)
  const chatInput = add('input', 'chat-input', chatForm)
  chatInput.type = 'text'
  chatInput.autocomplete = 'off'
  chatInput.placeholder = 'Enter to send, Esc to close'
  chatInput.setAttribute('aria-label', 'Message to your friend')
  chatForm.hidden = true
  const CHAT_LINES = 6
  const CHAT_STAYS = 9000
  // How long the name of a newly chosen camera stays up, in ms.
  const CAM_NOTE_STAYS = 1600
  // The song on the radio, which takes longer to read.
  const TRACK_NOTE_STAYS = 2400
  function closeChat() {
    if (chatForm.hidden) return
    chatForm.hidden = true
    touch.setBlocked(false)
    chat.classList.remove('is-open')
    chatInput.value = ''
    chatInput.blur()
  }
  for (const kind of ['keydown', 'keyup']) chatInput.addEventListener(kind, (event) => {
    event.stopPropagation()
    if (kind === 'keydown' && event.code === 'Escape') closeChat()
  })
  chatInput.addEventListener('blur', closeChat)
  let lobbyShown = false
  // Other drivers' names over their trucks. In the HUD, so H hides them with the rest. Own truck has none.
  const tags = Array.from({ length: 3 }, () => {
    const el = add('div', 'nametag', root)
    const bubble = add('div', 'talk', el)
    bubble.innerHTML = TALK_ICON
    el.hidden = true
    return { el, bubble, name: add('span', '', el) }
  })

  // The screen wipe between menu and race: an ink band with chequered edges sweeps across, the logo
  // shows while it covers, and the band carries on off the other side.
  const wipe = add('div', 'wipe', document.body)
  add('div', 'wipe-band', wipe)
  const wipeLogo = add('img', 'wipe-logo', wipe)
  wipeLogo.src = assetUrl('/textures/logo.webp')
  wipeLogo.alt = ''
  let wiping = false
  // Runs fn once the screen is covered, so the cut it makes (a camera jump, a menu) is never seen.
  function transition(fn) {
    if (wiping) return
    if (calm()) {
      fn()
      return
    }
    wiping = true
    document.body.classList.add('ui-wiping')
    wipe.classList.remove('is-out')
    replay(wipe, 'is-in')
    uiSound.whoosh()
    setTimeout(() => {
      try {
        fn()
      } finally {
        setTimeout(() => {
          wipe.classList.remove('is-in')
          replay(wipe, 'is-out')
          document.body.classList.remove('ui-wiping')
          setTimeout(() => {
            wipe.classList.remove('is-out')
            wiping = false
          }, 560)
        }, 160)
      }
    }, 360)
  }

  // Bottom of the screen: minimap left, speedometer and nitro right.
  const dock = add('div', 'dock is-hidden', pane)
  const dockLeft = add('div', 'dock-left', dock)
  const gauges = add('div', 'gauges', dock)
  const speed = add('div', 'speed', gauges)
  const speedNum = add('span', 'speed-num', speed, '0')
  const speedUnit = add('span', 'speed-unit', speed, 'km/h')
  // What the truck can still take. The line under it: how far to the pits while the engine burns.
  const health = add('div', 'health', gauges)
  const healthPit = add('span', 'health-pit', health)
  const healthTrack = add('div', 'nitro-track', add('div', 'health-bar', health))
  const healthGhost = add('div', 'health-ghost', healthTrack)
  const healthFill = add('div', 'nitro-fill', healthTrack)
  const healthLabel = add('span', 'nitro-label', health, 'HEALTH')
  let healthShown = 1
  let ghostTimer = 0
  const nitro = add('div', 'nitro', gauges)
  add('span', 'nitro-key', nitro, 'SHIFT')
  const nitroTrack = add('div', 'nitro-track', nitro)
  const nitroFill = add('div', 'nitro-fill', nitroTrack)
  // What a pit stop puts on top of a full tank, as a second layer over the first.
  const nitroExtra = add('div', 'nitro-extra', nitroTrack)
  // The powerslide's part of the same bar: it grows from the end of the charge towards full while you slide.
  const slidePart = add('div', 'nitro-slide', nitroTrack)
  const nitroLabel = add('span', 'nitro-label', nitro, 'NITRO')
  // On a full tank it still needs room, so it never starts further along than this and covers the charge.
  const SLIDE_FROM = 0.6
  // How long the end of a slide stays on the bar, ms (the animations in hud.css).
  const SLIDE_LOST = 750
  const SLIDE_WON = 450
  let slideShown = false
  let doubled = false
  let slideEnding = 0
  let slideReady = false
  function clearSlide() {
    clearTimeout(slideEnding)
    slideEnding = 0
    slideShown = false
    slideReady = false
    nitro.classList.remove('is-sliding', 'is-ready', 'is-lost', 'is-won')
    setText(nitroLabel, doubled ? '2X' : 'NITRO')
    touch.setSlide(0, 0)
  }
  function showSlide(amount, slide) {
    // While the last one blinks or lands, it keeps the bar.
    if (slideEnding) return
    if (slide < 0.02) {
      if (slideShown) clearSlide()
      return
    }
    const from = Math.min(amount, SLIDE_FROM)
    const to = from + (1 - from) * Math.min(slide, 1)
    setStyle(slidePart, 'left', `${Math.round(from * 200) / 2}%`)
    setStyle(slidePart, 'width', `${Math.round((to - from) * 200) / 2}%`)
    touch.setSlide(from, to)
    const ready = slide >= 0.999
    if (ready !== slideReady) {
      slideReady = ready
      nitro.classList.toggle('is-ready', ready)
      if (ready && onScreen(nitro)) uiSound.toggle(true)
    }
    if (slideShown) return
    slideShown = true
    nitro.classList.add('is-sliding')
    setText(nitroLabel, 'DRIFT')
  }

  const upright = matchMedia(UPRIGHT)
  const map = add('canvas', 'minimap', dockLeft)
  const MAP = 168
  const driverCard = createDriverCard(dockLeft, calm, (on) => root.classList.toggle('has-talker', on))
  const ctx = map.getContext('2d')
  // Canvas pixels per CSS pixel: the screen's density times the interface scale, so the map stays sharp.
  let mapPx = 1
  // The road, drawn once and copied under the markers, and the key it was drawn for.
  const road = document.createElement('canvas')
  const roadCtx = road.getContext('2d')
  let roadKey = ''
  let mapBounds = null
  // The clock and the minimap change every frame, so they are redrawn at most this often (ms).
  const READOUT_STEP = 32
  let mapAt = -Infinity
  let timesAt = -Infinity
  // The pane's size at rest (the same as .hud-pane in hud.css); nitro brings it up to 1.
  const PANE_REST = 0.95
  // How far setMotion may go: slide is for small windows, tilt for wide ones, where a corner swings
  // further (yaw twice over: it also brings that corner nearer).
  let slideReach = 1
  let tiltReach = 1

  // One scale for the whole interface (--ui in hud.css): 1 at 1600×900, growing with the window up to 4K
  // and down to 0.8 on small laptops. Phones held sideways (500 px high or less) keep 1: hud.css has
  // their own sizes.
  function fitUi() {
    const w = window.innerWidth
    const h = window.innerHeight
    // Phones held upright: 1 at 390 px wide, with their own sizes in hud.css too.
    const ui = upright.matches ? Math.min(1.4, Math.max(0.8, w / 390)) : h <= 500 ? 1 : Math.min(3, Math.max(0.8, Math.min(h / 900, w / 1600)))
    document.documentElement.style.setProperty('--ui', ui.toFixed(3))
    slideReach = Math.min(1, h / ui / 900)
    tiltReach = Math.min(1, 1600 / (w / ui))
    mapPx = Math.min((window.devicePixelRatio || 1) * ui, 4)
    map.width = Math.round(MAP * mapPx)
    map.height = Math.round(MAP * mapPx)
    road.width = map.width
    road.height = map.height
    roadKey = ''
    mapAt = -Infinity
  }
  fitUi()
  window.addEventListener('resize', fitUi)

  // Touch controls: inside the HUD so they share its scale, shown by hud.css only while racing in touch mode.
  const touch = createTouchControls(root)
  const coarse = matchMedia('(pointer: coarse)')
  coarse.addEventListener?.('change', () => applyHudSettings())

  const status = add('div', 'status', pane)
  // The camera or song just switched to. Outside the pane, so it also shows over the helicopter and drone shots.
  const camNote = add('div', 'cam-note', root)
  camNote.setAttribute('role', 'status')
  let camNoteTimer = 0
  function showNote(text, isTrack, stays) {
    if (onScreen(root)) uiSound.card()
    setText(camNote, text)
    camNote.classList.toggle('is-track', isTrack)
    camNote.classList.add('on')
    clearTimeout(camNoteTimer)
    camNoteTimer = setTimeout(() => camNote.classList.remove('on'), stays)
  }
  const skipNote = add('div', 'skip-note', root)
  const callouts = createCallouts(add('div', 'callout', pane), calm)
  const flashEl = add('div', 'flash', root)

  let playFn = () => {}
  let autoFn = () => {}
  let againFn = () => {}
  let resumeFn = () => {}
  let resetFn = () => {}
  let restartFn = () => {}
  let friendFn = () => {}
  let joinFn = () => {}
  let leaveFn = () => {}
  let menuFn = () => {}
  let flashGen = 0
  playBtn.addEventListener('click', () => { if (!wiping) openLevels() })
  for (const btn of levelBtns) btn.addEventListener('click', () => {
    if (wiping) return
    setDifficulty(btn.dataset.level)
    playFn()
  })
  friendBtn.addEventListener('click', () => { if (!wiping) openFriends() })
  for (const btn of [levelBackBtn, friendBackBtn]) btn.addEventListener('click', () => { if (!wiping) closePage() })
  // Not while a race is already on its way in under the wipe.
  createBtn.addEventListener('click', () => { if (!wiping) friendFn() })
  joinMenuBtn.addEventListener('click', () => { if (!wiping) joinFn() })
  autoBtn.addEventListener('click', () => autoFn())
  againBtn.addEventListener('click', () => againFn())
  resumeBtn.addEventListener('click', () => resumeFn())
  resetBtn.addEventListener('click', () => resetFn())
  restartBtn.addEventListener('click', () => restartFn())
  menuBtn.addEventListener('click', () => menuFn())
  outMenuBtn.addEventListener('click', () => menuFn())
  menuSettingsBtn.addEventListener('click', () => openSettings())
  pauseSettingsBtn.addEventListener('click', () => openSettings())
  lobbySettingsBtn.addEventListener('click', () => openSettings())

  // Sounds for every control, in one place: hover over anything pressable, and a click by its kind.
  const PRESSABLE = '.btn, .start-opt, .settings-tab, .switch, .set-range, .watch-btn'
  let hovered = null
  document.addEventListener('pointerover', (event) => {
    const el = event.target.closest?.(PRESSABLE)
    if (el === hovered) return
    hovered = el
    if (el && el.closest('.hud, .pause, .settings')) uiSound.hover()
  })
  document.addEventListener('click', (event) => {
    const el = event.target.closest?.(PRESSABLE)
    if (!el || !el.closest('.hud, .pause, .settings')) return
    if (el === backBtn || el === levelBackBtn || el === friendBackBtn) uiSound.back()
    else if (el.classList.contains('btn-go') || el.dataset.level) uiSound.confirm()
    else if (el.classList.contains('switch')) uiSound.toggle(el.getAttribute('aria-pressed') !== 'true')
    else if (el.classList.contains('btn')) uiSound.select()
    else if (!el.matches('.set-range, .watch-btn')) uiSound.tick()
  }, { capture: true })

  // ---------- Settings screen ----------
  // Built from SECTIONS in settings.js: a tab per section, a row per setting. Outside the HUD root, like
  // the pause card, so it opens from the main menu, from pause and from the friend-race lobby alike.
  const panel = add('div', 'settings', document.body)
  const panelCard = add('div', 'settings-card', panel)
  panelCard.setAttribute('role', 'dialog')
  panelCard.setAttribute('aria-label', 'Settings')
  const panelHead = add('div', 'settings-head', panelCard)
  add('div', 'settings-title', panelHead, 'SETTINGS')
  const tabs = add('div', 'settings-tabs', panelHead)
  tabs.setAttribute('role', 'tablist')
  // The yellow pill behind the chosen tab, sliding from one to the next.
  const tabInk = add('div', 'tab-ink', tabs)
  const panelBody = add('div', 'settings-body', panelCard)
  const panelFoot = add('div', 'settings-foot', panelCard)
  const resetTabBtn = add('button', 'btn btn-alt btn-sm', panelFoot, 'RESET TAB')
  resetTabBtn.type = 'button'
  add('span', 'settings-hint', panelFoot, 'Saved as you change them · ESC back')
  const backBtn = add('button', 'btn btn-go btn-sm', panelFoot, 'BACK')
  backBtn.type = 'button'

  let settingsOpen = false
  // key -> a function that shows the setting's current value in its control.
  const syncers = new Map()
  const rows = []
  const tabBtns = []
  const pages = SECTIONS.map((section, i) => {
    const tab = add('button', 'settings-tab', tabs, section.label)
    tab.type = 'button'
    tab.setAttribute('role', 'tab')
    tab.addEventListener('click', () => showTab(i))
    tabBtns.push(tab)
    const page = add('div', 'settings-page', panelBody)
    page.setAttribute('role', 'tabpanel')
    for (const item of section.items) {
      const row = add('div', 'set-row', page)
      const text = add('div', 'set-text', row)
      const id = `set-${item.key}`
      const label = add('label', 'set-label', text, item.label)
      label.htmlFor = id
      if (item.hint) add('div', 'set-hint', text, item.hint)
      rows.push({ row, item })
      if (item.type === 'toggle') {
        const btn = add('button', 'switch', row)
        btn.type = 'button'
        btn.id = id
        add('span', 'switch-knob', btn)
        const word = add('span', 'switch-word', btn)
        btn.addEventListener('click', () => setSetting(item.key, !settings[item.key]))
        syncers.set(item.key, () => {
          const on = settings[item.key]
          btn.setAttribute('aria-pressed', String(on))
          word.textContent = on ? 'ON' : 'OFF'
        })
      } else if (item.type === 'slider') {
        const wrap = add('div', 'set-slider', row)
        const input = add('input', 'set-range', wrap)
        input.type = 'range'
        input.id = id
        input.min = item.min
        input.max = item.max
        input.step = item.step
        const out = add('output', 'set-value', wrap)
        input.addEventListener('input', () => {
          setSetting(item.key, Number(input.value))
          uiSound.tick((input.value - item.min) / (item.max - item.min))
          if (!calm()) replay(out, 'pop')
        })
        syncers.set(item.key, () => {
          const v = settings[item.key]
          input.value = String(v)
          input.style.setProperty('--fill', `${((v - item.min) / (item.max - item.min)) * 100}%`)
          out.textContent = `${v > 0 && item.min < 0 ? '+' : ''}${v}${item.unit ?? ''}`
        })
      } else {
        const group = add('div', 'set-choice', row)
        group.setAttribute('role', 'radiogroup')
        group.id = id
        const btns = item.options.map(([value, name]) => {
          const btn = add('button', 'start-opt', group, name)
          btn.type = 'button'
          btn.addEventListener('click', () => setSetting(item.key, value))
          return [value, btn]
        })
        syncers.set(item.key, () => {
          for (const [value, btn] of btns) btn.setAttribute('aria-pressed', String(settings[item.key] === value))
        })
      }
    }
    stagger(page)
    return page
  })

  let tabIndex = 0
  function placeTabInk(animate) {
    const tab = tabBtns[tabIndex]
    tabInk.classList.toggle('is-still', !animate)
    tabInk.style.transform = `translate(${tab.offsetLeft}px, ${tab.offsetTop}px)`
    tabInk.style.width = `${tab.offsetWidth}px`
    tabInk.style.height = `${tab.offsetHeight}px`
  }
  function showTab(i) {
    // The new page slides in from the side of the tab it came from.
    panel.style.setProperty('--dir', i >= tabIndex ? 1 : -1)
    tabIndex = i
    pages.forEach((page, j) => page.classList.toggle('on', j === i))
    tabBtns.forEach((tab, j) => tab.setAttribute('aria-selected', String(j === i)))
    panelBody.scrollTop = 0
    if (settingsOpen) placeTabInk(true)
  }
  showTab(0)
  window.addEventListener('resize', () => {
    if (settingsOpen) placeTabInk(false)
  })

  function syncPanel() {
    for (const sync of syncers.values()) sync()
    // A setting that only matters while another one is on is dimmed while it is off.
    for (const { row, item } of rows) row.classList.toggle('is-dim', !!item.needs && !settings[item.needs])
  }

  let reopenFocus = null
  // tab: which section to open on, by index into SECTIONS; left out, the last one shown.
  function openSettings(tab) {
    settingsOpen = true
    reopenFocus = document.activeElement
    if (Number.isInteger(tab)) showTab(tab)
    syncPanel()
    layer(panel, true)
    pause.classList.add('has-settings')
    lobby.classList.add('has-settings')
    lobby.classList.remove('settings-hiding')
    clearTimeout(lobby.settingsHideTimer)
    menu.classList.add('has-settings')
    menu.inert = true
    placeTabInk(false)
    tabBtns[tabIndex].focus({ preventScroll: true })
  }
  function closeSettings() {
    if (!settingsOpen) return
    settingsOpen = false
    layer(panel, false, 220)
    pause.classList.remove('has-settings')
    lobby.classList.remove('has-settings')
    // Keep the floating SETTINGS hidden until the settings layer has left: its backdrop is only 55% opaque.
    if (lobbyShown && !calm()) {
      lobby.classList.add('settings-hiding')
      clearTimeout(lobby.settingsHideTimer)
      lobby.settingsHideTimer = setTimeout(() => lobby.classList.remove('settings-hiding'), 220)
    } else lobby.classList.remove('settings-hiding')
    // The lobby still covers the menu, so the menu stays hidden until the lobby itself leaves.
    menu.classList.toggle('has-settings', lobbyShown)
    menu.inert = lobbyShown
    reopenFocus?.focus?.({ preventScroll: true })
  }
  backBtn.addEventListener('click', closeSettings)
  // Esc goes back too (input.js), with the same sound as BACK.
  const escSettings = () => {
    if (!settingsOpen) return
    uiSound.back()
    closeSettings()
  }
  // Esc on the friend-race card leaves, same as LEAVE (input.js).
  function closeLobby() {
    if (!lobbyShown || settingsOpen) return
    uiSound.back()
    leaveFn()
    // JOIN/CREATE can show the card a tick before friend-race wires LEAVE.
    if (!lobbyShown) return
    lobbyShown = false
    layer(lobby, false, 200)
    clearTimeout(lobby.blurTimer)
    lobby.classList.remove('is-blur')
    menu.classList.remove('has-settings')
    menu.inert = false
  }
  resetTabBtn.addEventListener('click', () => resetSettings(SECTIONS[tabIndex].id))
  // A click on the dimmed backdrop, outside the card, closes it too.
  panel.addEventListener('click', (event) => {
    if (event.target === panel) closeSettings()
  })

  // ---------- What the HUD settings change ----------
  // Each HUD part can be switched off on its own: a no-<part> class on the root hides it (hud.css).
  const PARTS = {
    hudPosition: 'no-pos',
    hudTimes: 'no-times',
    hudBest: 'no-best',
    hudMinimap: 'no-minimap',
    hudSpeed: 'no-speed',
    hudHealth: 'no-health',
    hudNitro: 'no-nitro',
    hudLights: 'no-lights',
    hudCallouts: 'no-callouts',
    hudStatus: 'no-status',
  }
  let lastKmh = 0
  function applyHudSettings() {
    document.documentElement.classList.toggle('ui-calm', !settings.uiMotion)
    const touchOn = settings.touchControls === 'on' || (settings.touchControls === 'auto' && coarse.matches)
    document.documentElement.classList.toggle('is-touch', touchOn)
    if (!touchOn) touch.release()
    root.classList.toggle('is-off', !settings.hud)
    for (const [key, cls] of Object.entries(PARTS)) root.classList.toggle(cls, !settings[key])
    document.documentElement.style.setProperty('--hud-size', String(settings.hudScale / 100))
    speedUnit.textContent = settings.units === 'mph' ? 'mph' : 'km/h'
    showSpeed()
  }
  function showSpeed() {
    const shown = settings.units === 'mph' ? lastKmh * 0.621371 : lastKmh
    setText(speedNum, Math.max(0, Math.round(shown)))
  }
  applyHudSettings()
  onSettings(() => {
    applyHudSettings()
    if (settingsOpen) syncPanel()
  })

  // ---------- Results ----------
  // The card lands in steps (hud.css): a chequered ribbon unrolls, the card drops and slams, the time counts
  // up from zero, then the place line and DRIVE AGAIN. Confetti on the landing.
  let finishTarget = ''
  let countRaf = 0
  const finishTimers = []
  const parseTime = (text) => {
    const m = /^(\d+):(\d{2})\.(\d{2})$/.exec(text ?? '')
    return m ? Number(m[1]) * 60 + Number(m[2]) + Number(m[3]) / 100 : null
  }
  const showTime = (sec) => {
    const total = Math.round(sec * 100)
    return `${Math.floor(total / 6000)}:${String(Math.floor((total % 6000) / 100)).padStart(2, '0')}.${String(total % 100).padStart(2, '0')}`
  }
  function countUp() {
    cancelAnimationFrame(countRaf)
    const end = parseTime(finishTarget)
    countRaf = 0
    if (end == null || calm()) {
      finishTitle.textContent = finishTarget
      return
    }
    const start = performance.now()
    const DURATION = 950
    const step = (now) => {
      const t = Math.min(1, (now - start) / DURATION)
      // Fast at first, settling onto the real time (ease out cubic).
      const k = 1 - (1 - t) ** 3
      finishTitle.textContent = t < 1 ? showTime(end * k) : finishTarget
      if (t < 1) {
        uiSound.tick(k)
        countRaf = requestAnimationFrame(step)
      } else {
        countRaf = 0
        replay(finishTitle, 'pop')
        uiSound.ding()
      }
    }
    countRaf = requestAnimationFrame(step)
  }
  const CONFETTI = ['var(--gold)', 'var(--cream)', '#ee8a0e', '#fff27a', 'var(--ink)']
  function burstConfetti() {
    confetti.replaceChildren()
    for (let i = 0; i < 36; i++) {
      const bit = add('i', null, confetti)
      const a = (i / 36) * Math.PI * 2 + Math.random() * 0.3
      const r = 220 + Math.random() * 260
      bit.style.setProperty('--x', `${Math.cos(a) * r}px`)
      bit.style.setProperty('--y', `${Math.sin(a) * r * 0.7 - 80}px`)
      bit.style.setProperty('--r', `${Math.round(Math.random() * 720 - 360)}deg`)
      bit.style.setProperty('--d', `${Math.round(Math.random() * 120)}ms`)
      bit.style.background = CONFETTI[i % CONFETTI.length]
    }
  }
  function startFinish() {
    finishTimers.forEach(clearTimeout)
    finishTimers.length = 0
    layer(finish, true)
    const result = finish.classList.contains('is-out') ? 'out' : finishKicker.textContent === 'YOU WON' ? 'win' : 'finish'
    if (calm()) {
      finishTitle.textContent = finishTarget
      uiSound.result(result)
      return
    }
    if (finish.classList.contains('is-out')) {
      finishTitle.textContent = finishTarget
      finishTimers.push(setTimeout(() => {
        uiSound.slam()
        uiSound.result(result, 0.12)
      }, 520))
      return
    }
    finishTitle.textContent = '0:00.00'
    finishTimers.push(setTimeout(() => {
      uiSound.slam()
      uiSound.result(result, 0.12)
      burstConfetti()
    }, 520))
    finishTimers.push(setTimeout(countUp, 560))
  }

  // Race readout bumps: the best lap pops when it changes, the nitro bar when it is full.
  const last = { best: '', camera: '', live: false, full: true, hurt: 0 }
  let pauseShown = false
  // Auto-race, as of the last setRace.
  let watchingReplay = false

  root.classList.add('in-menu')

  return {
    transition,
    // The touch controls' state (read by game/input.js) and their buttons' handlers.
    touch,
    // Index into startNames, or -1 for the start line.
    startIndex() {
      return devMenu?.startIndex() ?? -1
    },
    // The health the player's truck starts with, 0 to 1.
    startHealth() {
      return devMenu?.startHealth() ?? 1
    },
    // 'easy' (NOOB), 'hard' (PRO) or 'ultra' (ULTRA-PRO): the last one picked under SOLO RACE.
    difficulty() {
      return difficulty
    },
    openDifficulty: openLevels,
    openFriends,
    friendsOpen: () => menuPage === friendPage,
    // Esc and the gamepad's B go back too (input.js), with the same sound as BACK.
    closeMenuPage() {
      if (menuPage === mainPage || wiping) return
      uiSound.back()
      closePage()
    },
    onResume(fn) {
      resumeFn = fn
    },
    onResetCar(fn) {
      resetFn = fn
    },
    onRestart(fn) {
      restartFn = fn
    },
    onMenu(fn) {
      menuFn = fn
    },
    onPlay(fn) {
      playFn = fn
    },
    onFriend(fn) {
      friendFn = fn
    },
    onJoin(fn) {
      joinFn = fn
    },
    onAuto(fn) {
      autoFn = fn
    },
    onAgain(fn) {
      againFn = fn
    },
    onSpectate(fn) {
      spectateFn = fn
    },
    // fn(1) for the next truck, fn(-1) for the one before.
    onWatch(fn) {
      watchFn = fn
    },
    openSettings,
    closeSettings: escSettings,
    settingsOpen() {
      return settingsOpen
    },
    openChat() {
      if (chat.hidden) return
      chatForm.hidden = false
      touch.setBlocked(true)
      chat.classList.add('is-open')
      chatInput.focus({ preventScroll: true })
    },
    chatOpen() {
      return !chatForm.hidden
    },
    // name '' is a line from the game itself.
    chatLine(name, text, mine) {
      const line = add('div', 'chat-line', chatLog)
      if (name) add('span', mine ? 'chat-name is-mine' : 'chat-name', line, name)
      add('span', null, line, text)
      while (chatLog.children.length > CHAT_LINES) chatLog.firstChild.remove()
      setTimeout(() => line.classList.add('is-old'), CHAT_STAYS)
      if (!mine && name) uiSound.chat()
    },
    // state: 'asking', 'on', 'muted' or 'blocked' (net/voice.js).
    setMic(state) {
      const word = { asking: 'ALLOW MIC…', on: 'MIC ON', muted: 'MIC MUTED', blocked: 'MIC BLOCKED' }[state]
      setText(lobbyMicBtn, `${word}${state === 'on' || state === 'muted' ? ' (V)' : ''}`)
      setText(pauseMicBtn, word)
      lobbyMicBtn.setAttribute('aria-pressed', String(state === 'on'))
    },
    lobbyOpen() {
      return lobbyShown
    },
    closeLobby,
    // The pause card and the chat as they are in a race against a friend, or back to the plain game's.
    setOnline(on) {
      chat.hidden = pauseMicBtn.hidden = !on
      restartBtn.hidden = on
      pauseCard.querySelector('.pause-title').textContent = on ? 'MENU' : 'PAUSED'
      menuBtn.textContent = on ? 'BACK TO LOBBY' : 'MAIN MENU'
      againOnline = on
      againBtn.textContent = on ? 'BACK TO LOBBY' : 'DRIVE AGAIN'
    },
    // Once, before the waiting screen is first shown: its buttons.
    onLobby({ join, ready, leave, link, maxName, mic, chat: sendChat, maxChat }) {
      chatInput.maxLength = maxChat
      chatForm.addEventListener('submit', (event) => {
        event.preventDefault()
        const text = chatInput.value
        closeChat()
        sendChat(text)
      })
      lobbyMicBtn.addEventListener('click', mic)
      pauseMicBtn.addEventListener('click', mic)
      lobbyChatBtn.addEventListener('click', () => this.openChat())
      nameInput.maxLength = maxName
      nameForm.addEventListener('submit', (event) => {
        event.preventDefault()
        if (!nameInput.hidden && !nameInput.value.trim()) return
        if (!pasteInput.hidden && !pasteInput.value.trim()) return
        nameInput.blur()
        pasteInput.blur()
        const payload = {
          name: nameInput.hidden ? '' : nameInput.value,
          link: pasteInput.hidden ? '' : pasteInput.value,
        }
        // slots is 2, 3 or 4 on create, fill whether AI takes the empty ones; join and paste omit both.
        if (lobbyPicking) Object.assign(payload, { slots: chosenSlots, fill: chosenFill })
        join(payload)
      })
      readyBtn.addEventListener('click', ready)
      leaveFn = leave
      leaveBtn.addEventListener('click', leave)
      copyBtn.addEventListener('click', async () => {
        let done = true
        try {
          await navigator.clipboard.writeText(lobbyLink.textContent)
        } catch {
          // Not allowed: select it, so it can be copied by hand.
          done = false
          getSelection().selectAllChildren(lobbyLink)
        }
        setText(copyBtn, done ? 'COPIED' : 'PRESS COPY')
        if (done) uiSound.toggle(true)
        setTimeout(() => setText(copyBtn, 'COPY LINK'), 1600)
      })
    },
    // x, y: window pixels of the point the tag stands on. name null hides it.
    // One-tag wrapper so current netcode still runs until it switches to setNametags.
    setNametag(name, x = 0, y = 0, size = 1) {
      this.setNametags(name == null ? null : [{ name, x, y, size }])
    },
    // Who is talking, over the minimap (driverCard.js): { name, paint }, or null when nobody does.
    loadDrivers: driverCard.load,
    setTalker: driverCard.show,
    // list: [{ name, x, y, size, talking, paint }, ...] in window pixels. Empty or null hides every tag.
    // talking shows the speech bubble over the name, in the truck's paint (a CSS colour). An empty name is a bubble alone.
    setNametags(list) {
      const items = Array.isArray(list) ? list : []
      const ui = Number(document.documentElement.style.getPropertyValue('--ui')) || 1
      tags.forEach((tag, i) => {
        const item = items[i]
        const hide = !item || item.name == null
        if (tag.el.hidden !== hide) tag.el.hidden = hide
        const talking = !hide && !!item.talking
        if (tag.talking !== talking) {
          tag.talking = talking
          tag.el.classList.toggle('is-talking', talking)
        }
        if (hide) return
        setText(tag.name, item.name)
        if (item.paint) setStyle(tag.bubble, 'color', item.paint)
        const x = item.x ?? 0
        const y = item.y ?? 0
        const size = item.size ?? 1
        // The HUD is zoomed as a whole, so window pixels are divided by it.
        setStyle(tag.el, 'transform', `translate(${(x / ui).toFixed(1)}px, ${(y / ui).toFixed(1)}px) translate(-50%, -100%) scale(${size.toFixed(2)})`)
      })
    },
    // First screen: { asking, pasting, pasteError, name, host, pickingSlots, slots }.
    // Room: { slots, seats: [{ name, state: 'you'|'waiting'|'here'|'ready'|'ai', paint, mine }],
    //   link, status, ready, canReady, ping, name }. canReady left out means every seat is filled. Old fields friend, friendName, paint, friendPaint still work.
    // null hides it.
    setLobby(state) {
      const opening = !!state && !lobbyShown
      if (!!state !== lobbyShown) {
        lobbyShown = !!state
        layer(lobby, lobbyShown, 200)
        menu.classList.toggle('has-settings', lobbyShown)
        menu.inert = lobbyShown
        clearTimeout(lobby.blurTimer)
        lobby.classList.remove('is-blur')
        if (lobbyShown) {
          touch.release()
          lobby.blurTimer = setTimeout(() => lobby.classList.add('is-blur'), 250)
        }
        // A race can start, or the player can leave, while settings is open over the lobby.
        else if (settingsOpen) closeSettings()
      }
      if (!state) {
        for (const seat of seatEls) seat.was = null
        lobbyPicking = false
        return
      }
      const asking = !!state.asking
      const pasting = !!state.pasting
      // pickingSlots is the host create screen, which always asks YOUR NAME so a saved name can be changed.
      // host && asking && !pasting covers that card until netcode sends pickingSlots; join and paste never pick slots.
      const picking = !!state.pickingSlots || (!!state.host && asking && !pasting)
      const first = asking || picking
      const needName = asking && !(pasting && state.name)
      if (opening && picking) setChosenSlots(2)
      lobbyPicking = picking
      if (nameForm.hidden === first) {
        nameForm.hidden = !first
        if (first) {
          nameInput.value = state.name ?? ''
          pasteInput.value = ''
        }
      }
      slotPick.hidden = !picking
      if (first) {
        nameLabel.hidden = nameInput.hidden = !needName
        pasteLabel.hidden = pasteInput.hidden = !pasting
        if (state.pasteError && lobbyNote.textContent !== state.pasteError) uiSound.fail()
        setText(lobbyNote, state.pasteError || 'Voice is optional. Press MIC in the lobby if you want it.')
        setText(joinBtn, state.host || picking ? 'CREATE LOBBY' : 'JOIN LOBBY')
        syncJoin()
      }
      seats.hidden = lobbyStatus.hidden = readyBtn.hidden = talkRow.hidden = first
      if (first) {
        seats.dataset.slots = ''
        lobbyLink.hidden = copyBtn.hidden = true
        if (opening) {
          const field = pasting ? pasteInput : needName ? nameInput : picking ? slotBtns[0] : joinBtn
          // Focus after the fade has started, so the first frame of the menu leaving is not held up.
          requestAnimationFrame(() => {
            if (lobbyShown) field.focus({ preventScroll: true })
          })
        }
        return
      }
      const slots = Math.min(4, Math.max(2, Number(state.slots) || (Array.isArray(state.seats) ? state.seats.length : 2) || 2))
      const list = Array.isArray(state.seats) && state.seats.length
        ? state.seats
        : [
          { name: state.name, state: state.ready ? 'ready' : 'you', paint: state.paint ?? YELLOW, mine: true },
          {
            name: state.friendName || '',
            state: state.friend === 'ready' ? 'ready' : state.friend === 'here' ? 'here' : 'waiting',
            paint: state.friendPaint ?? BLUE,
            mine: false,
          },
        ]
      seats.dataset.slots = String(slots)
      let filled = 0
      seatEls.forEach((seat, i) => {
        const show = i < slots
        seat.el.hidden = !show
        if (!show) return
        const data = list[i] || { state: 'waiting' }
        const away = data.state === 'waiting' || data.state == null
        const ai = data.state === 'ai'
        if (!away && !ai) filled += 1
        const ready = data.state === 'ready' || (data.mine && state.ready)
        // Somebody else comes, goes or gets ready. The player's own buttons have their sounds.
        const now = away ? 'away' : ai ? 'ai' : ready ? 'ready' : 'here'
        if (seat.was && seat.was !== now && !ai && !data.mine) {
          if (away) uiSound.back()
          else if (seat.was === 'away') uiSound.join()
          else uiSound.toggle(ready)
        }
        seat.was = now
        setText(seat.name, away ? 'WAITING' : (data.name || (data.mine ? state.name : '…')))
        setText(seat.state, away ? 'WAITING' : ai ? 'AI' : ready ? 'READY' : 'NOT READY')
        seat.el.classList.toggle('is-ready', !away && ready)
        seat.el.classList.toggle('is-away', away)
        seat.el.querySelector('.seat-dot').style.background = away ? '' : css(data.paint ?? SLOT_PAINTS[i] ?? BLUE)
      })
      const allHere = filled >= slots
      setText(lobbyLink, state.link)
      setText(lobbyStatus, state.ping == null ? state.status : `${state.status} · ping ${state.ping} ms`)
      setText(readyBtn, state.ready ? 'NOT READY' : 'READY')
      readyBtn.disabled = !(state.canReady ?? allHere)
      // The link stays until a person sits in every seat, not merely until the first friend arrives.
      lobbyLink.hidden = copyBtn.hidden = allHere
    },
    setMenuDip(amount) {
      setStyle(menuDip, 'opacity', amount.toFixed(3))
    },
    setMenuVisible(visible) {
      dock.classList.toggle('is-hidden', !!visible)
      root.classList.toggle('in-menu', !!visible)
      if (visible) touch.release()
      clearTimeout(menu.leaveTimer)
      if (visible) {
        if (!menu.classList.contains('is-hidden') && !menu.classList.contains('is-leaving')) return
        menu.classList.remove('is-hidden', 'is-leaving')
        showPage(mainPage)
        menuPages.style.removeProperty('--after')
        replay(menu, 'is-in')
        return
      }
      if (menu.classList.contains('is-hidden')) return
      if (calm()) {
        menu.classList.add('is-hidden')
        return
      }
      menu.classList.add('is-leaving')
      menu.leaveTimer = setTimeout(() => {
        menu.classList.remove('is-leaving')
        menu.classList.add('is-hidden')
      }, 300)
    },
    // Shows or hides the race HUD for now, without changing the saved setting. For the preview page.
    setOff(off) {
      root.classList.toggle('is-off', !!off)
    },
    // H: flips the Show HUD setting, which is kept.
    toggle() {
      setSetting('hud', !settings.hud)
    },
    // Called every frame while the race is finished; only the first call plays the results in.
    // headline: how the player did, on the chip.
    // out: the truck blew up. No confetti, the button says RESTART, and MAIN MENU comes last.
    // spectate: offers SPECTATE under it.
    setFinished(title, sub, headline = 'FINISH', out = false, spectate = false) {
      const show = title != null
      const was = root.classList.contains('is-finished')
      root.classList.toggle('is-finished', show)
      if (!show) {
        if (!was) return
        cancelAnimationFrame(countRaf)
        finishTimers.forEach(clearTimeout)
        layer(finish, false, 260)
        return
      }
      if (spectateBtn.hidden === spectate) spectateBtn.hidden = !spectate
      const toMenu = out && !againOnline
      if (outMenuBtn.hidden === toMenu) outMenuBtn.hidden = !toMenu
      finishSub.textContent = sub ?? ''
      setText(finishKicker, headline)
      finish.classList.toggle('is-out', out)
      if (!againOnline) setText(againBtn, out ? 'RESTART' : 'DRIVE AGAIN')
      const changed = title !== finishTarget
      finishTarget = title
      if (!was) {
        touch.release()
        startFinish()
      }
      else if (changed && !countRaf) finishTitle.textContent = title
    },
    setPaused(visible) {
      visible = !!visible
      if (visible !== pauseShown) (visible ? uiSound.open : uiSound.close)()
      pauseShown = visible
      if (visible) touch.release()
      layer(pause, visible, 200)
    },
    // Always in km/h; shown in the unit the settings ask for.
    setSpeed(kmhNumber) {
      lastKmh = kmhNumber
      touch.setSpeed(kmhNumber)
      showSpeed()
    },
    // amount: 1 is a whole truck. pit: meters to the pit lane, or null while it isn't needed.
    setHealth(amount, burning = false, pit = null) {
      // In steps of one percent. Never empty while the truck still runs.
      const shown = amount <= 0 ? 0 : Math.max(0.02, Math.round(amount * 100) / 100)
      if (shown !== healthShown) {
        const hit = healthShown - shown
        healthShown = shown
        setStyle(healthFill, 'width', `${Math.round(shown * 100)}%`)
        if (hit < 0) setStyle(healthGhost, 'width', `${Math.round(shown * 100)}%`)
        else {
          // What a hit took stays pale for a moment, then drains.
          clearTimeout(ghostTimer)
          ghostTimer = setTimeout(() => setStyle(healthGhost, 'width', `${Math.round(healthShown * 100)}%`), 380)
          if (hit >= 0.03 && !calm()) replay(health, 'is-hit')
        }
      }
      const hurt = burning ? 2 : amount < 0.5 ? 1 : 0
      if (hurt > last.hurt && onScreen(health)) uiSound.warn()
      last.hurt = hurt
      health.classList.toggle('is-hurt', !burning && amount < 0.5)
      health.classList.toggle('is-burning', burning)
      setText(healthLabel, burning ? 'FIRE!' : 'HEALTH')
      setText(healthPit, pit == null ? '' : `PIT ${settings.units === 'mph' ? `${Math.round((pit * 1.0936) / 10) * 10} YD` : `${pit} M`}`)
    },
    // slide: how close a powerslide is to paying, 0 to 1.
    setNitro(amount, active, slide = 0) {
      // In steps of half a percent, about a pixel.
      setStyle(nitroFill, 'width', `${Math.round(Math.max(0, Math.min(1, amount)) * 200) / 2}%`)
      setStyle(nitroExtra, 'width', `${Math.round(Math.max(0, Math.min(1, amount - 1)) * 200) / 2}%`)
      if (doubled !== amount > 1.005) {
        doubled = !doubled
        nitro.classList.toggle('is-double', doubled)
        if (!slideShown) setText(nitroLabel, doubled ? '2X' : 'NITRO')
      }
      const full = amount >= 0.999
      if (full && !last.full) {
        if (!calm()) replay(nitro, 'is-full')
        if (onScreen(nitro)) uiSound.full()
      }
      last.full = full
      nitro.classList.toggle('is-on', !!active)
      showSlide(Math.max(0, Math.min(1, amount)), slide)
      const low = !active && amount < 0.2 && !slideShown
      nitro.classList.toggle('is-low', low)
      touch.setNitro(Math.max(0, Math.min(1, amount)), !!active, low)
    },
    // The slide on the bar is over: won turns its part into nitro, lost blinks it red and takes it away.
    endSlide(won) {
      if (!slideShown || slideEnding) return
      slideReady = false
      nitro.classList.remove('is-ready')
      nitro.classList.add(won ? 'is-won' : 'is-lost')
      touch.setSlideEnd(won ? 'won' : 'lost')
      if (won && !calm()) replay(nitro, 'is-full')
      slideEnding = setTimeout(clearSlide, won ? SLIDE_WON : SLIDE_LOST)
    },
    setRace({ phase, lights, raceTime, lapTime, bestText, order, camera = '', aerial = false }) {
      root.classList.toggle('is-aerial', aerial)
      watchingReplay = !!camera
      root.classList.toggle('is-watching', watchingReplay || !watch.hidden)
      touch.setPhase(phase, !!lights, watchingReplay || !watch.hidden)
      countdown.classList.toggle('on', !!lights)
      countdown.classList.toggle('is-go', !!lights?.go)
      lamps.forEach((lamp, i) => {
        lamp.classList.toggle('red', !!lights && !lights.go && i < lights.red)
        lamp.classList.toggle('green', !!lights?.go)
      })
      const live = phase === 'racing' || phase === 'finished'
      race.classList.toggle('on', live)
      // The minimap, speed and nitro come in with the rest on GO, not over the intro flight (hud.css, is-live).
      root.classList.toggle('is-live', live)
      if (phase === 'countdown') ranks.load()
      ranks.update(order, live)
      if (!live) {
        last.live = false
        return
      }
      const now = performance.now()
      if (phase === 'finished' || now - timesAt >= READOUT_STEP) {
        timesAt = now
        setText(raceTimeEl, raceTime)
        setText(lapTimeEl, lapTime)
      }
      setText(bestV, bestText ?? '—')
      if (camera !== last.camera) {
        camEl.hidden = !camera
        setText(camV, camera)
        last.camera = camera
      }
      // Only changes during a race pop, not the first values as the HUD comes in.
      if (last.live && !calm()) {
        if (bestText !== last.best) replay(bestEl, 'bump')
      }
      Object.assign(last, { best: bestText, live: true })
    },
    // How the driving moves the race HUD this frame (game/hudMotion.js): x and y in baseline pixels, roll, yaw
    // and pitch in degrees, boost from 0 (at rest) to 1 (full size). One transform, so nothing is repainted.
    setMotion({ x = 0, y = 0, roll = 0, yaw = 0, pitch = 0, boost = 0 } = {}) {
      if (calm()) {
        setStyle(pane, 'transform', '')
        return
      }
      // A smaller HUD size also has smaller edge gaps to move in.
      const size = Math.min(1, settings.hudScale / 100)
      const slide = slideReach * size
      const tilt = tiltReach * size
      const zoom = PANE_REST + (1 - PANE_REST) * boost
      setStyle(pane, 'transform', `perspective(1600px) translate(${(x * slide).toFixed(2)}px, ${(y * slide).toFixed(2)}px) `
        + `rotateX(${(pitch * tilt).toFixed(3)}deg) rotateY(${(yaw * tilt * tiltReach).toFixed(3)}deg) rotate(${(roll * tilt).toFixed(3)}deg) scale(${zoom.toFixed(4)})`)
    },
    // Spectating after the player's truck blew up: { name, paint, keys: [[['←', '→'], 'SWITCH TRUCK'], ...] }, or null.
    setWatching(state) {
      if (watch.hidden === !!state) {
        watch.hidden = !state
        root.classList.toggle('is-spectating', !!state)
        root.classList.toggle('is-watching', watchingReplay || !!state)
      }
      if (!state) return
      const name = state.name.toUpperCase()
      if (watchName.textContent !== name) uiSound.card(0.6)
      setText(watchName, name)
      setStyle(watchDot, 'background', css(state.paint))
      if (state.keys === watchKeysShown) return
      watchKeysShown = state.keys
      watchLegend.replaceChildren()
      for (const [caps, does] of state.keys) {
        const item = add('span', 'watch-item', watchLegend)
        for (const cap of caps) add('kbd', 'watch-key', item, cap)
        add('span', null, item, does)
      }
    },
    showCamera(name) {
      showNote(name, false, CAM_NOTE_STAYS)
    },
    // The song the radio was just switched to, in the same chip with a music note.
    showTrack(name) {
      showNote(name.toUpperCase(), true, TRACK_NOTE_STAYS)
    },
    // How to skip the intro flight. Empty hides it; the words stay while it fades.
    setSkip(text) {
      if (text === last.skip) return
      last.skip = text
      if (text) {
        setText(skipNote, text)
        skipNote.dataset.text = text // for the glint (hud.css)
      }
      skipNote.classList.toggle('on', !!text)
    },
    setStatus(text) {
      setText(status, text)
    },
    // Big messages above the speed (callouts.js): callout(text, priority, reward, bad), setWarning(text or null).
    callout: callouts.say,
    setWarning: callouts.setWarning,
    clearCallouts: callouts.clear,
    setMinimap(points, x, z, yaw, others = [], selfColor = YELLOW) {
      const now = performance.now()
      if (!root.classList.contains('is-live') || root.classList.contains('is-aerial') || now - mapAt < READOUT_STEP) return
      mapAt = now
      const n = points.length
      if (!n) return
      if (mapBounds?.points !== points) {
        const xs = points.map((p) => p.x)
        const zs = points.map((p) => p.z)
        mapBounds = { points, minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) }
        roadKey = ''
      }
      let { minX, maxX, minZ, maxZ } = mapBounds
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
      // Drawn small on phones, so the lines and markers are drawn bolder there.
      const bold = upright.matches || innerHeight <= 500 ? 1.6 : 1
      const margin = 10 * bold
      const scale = Math.min(
        (MAP - margin * 2) / Math.max(maxX - minX, 1e-3),
        (MAP - margin * 2) / Math.max(maxZ - minZ, 1e-3),
      )
      const ox = (minX + maxX) / 2
      const oz = (minZ + maxZ) / 2
      // World +z is north. Canvas Y grows down, so +z plots upward. Yaw 0 points up.
      const X = (wx) => MAP / 2 + (wx - ox) * scale
      const Y = (wz) => MAP / 2 - (wz - oz) * scale
      // The road as on the logo: cream with a thick ink outline.
      // Redrawn only when the fit changes: a resize, or a truck outside the lap's own bounds.
      const key = `${scale} ${ox} ${oz}`
      if (key !== roadKey) {
        roadKey = key
        roadCtx.setTransform(mapPx, 0, 0, mapPx, 0, 0)
        roadCtx.clearRect(0, 0, MAP, MAP)
        roadCtx.beginPath()
        roadCtx.moveTo(X(points[0].x), Y(points[0].z))
        for (let i = 1; i < n; i++) roadCtx.lineTo(X(points[i].x), Y(points[i].z))
        roadCtx.lineJoin = 'round'
        roadCtx.lineCap = 'round'
        roadCtx.strokeStyle = INK
        roadCtx.lineWidth = 8 * bold
        roadCtx.stroke()
        roadCtx.strokeStyle = css(CREAM)
        roadCtx.lineWidth = 4 * bold
        roadCtx.stroke()
        // The finish line, where the points start: a checkered strip across the road.
        const [from, to] = points
        roadCtx.save()
        roadCtx.translate(X(from.x), Y(from.z))
        roadCtx.rotate(Math.atan2(to.x - from.x, to.z - from.z))
        roadCtx.scale(bold, bold)
        const check = 3.5
        roadCtx.fillStyle = INK
        roadCtx.fillRect(-2.5 * check - 1.5, -check - 1.5, 5 * check + 3, 2 * check + 3)
        roadCtx.fillStyle = css(CREAM)
        for (let i = 0; i < 10; i += 2) {
          roadCtx.fillRect(((i % 5) - 2.5) * check, i < 5 ? -check : 0, check, check)
        }
        roadCtx.restore()
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0)
      ctx.clearRect(0, 0, map.width, map.height)
      ctx.drawImage(road, 0, 0)
      ctx.setTransform(mapPx, 0, 0, mapPx, 0, 0)
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      for (const o of others) {
        ctx.beginPath()
        ctx.arc(X(o.x), Y(o.z), 5 * bold, 0, Math.PI * 2)
        ctx.fillStyle = o.color
        ctx.fill()
        ctx.lineWidth = 2.5 * bold
        ctx.strokeStyle = INK
        ctx.stroke()
      }
      ctx.save()
      ctx.translate(X(x), Y(z))
      ctx.rotate(yaw)
      ctx.scale(bold, bold)
      ctx.beginPath()
      ctx.moveTo(0, -10)
      ctx.lineTo(6.5, 7)
      ctx.lineTo(-6.5, 7)
      ctx.closePath()
      ctx.lineWidth = 5
      ctx.strokeStyle = INK
      ctx.stroke()
      ctx.fillStyle = css(selfColor)
      ctx.fill()
      ctx.restore()
    },
    flash() {
      const gen = ++flashGen
      flashEl.style.transition = 'none'
      flashEl.style.opacity = '1'
      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          if (gen !== flashGen) return
          flashEl.style.transition = 'opacity 0.4s ease'
          flashEl.style.opacity = '0'
        })
      })
    },
  }
}

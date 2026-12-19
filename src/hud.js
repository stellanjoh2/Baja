import './hud.css'
import { CREAM, YELLOW, css } from './palette.js'
import { onSettings, resetSettings, SECTIONS, setSetting, settings } from './settings.js'
import { createTouchControls } from './touchControls.js'
import { uiSound } from './uiSound.js'

const START_KEY = 'madcup-debug-start'
// The outline colour of the interface (--ink in index.html).
const INK = '#141210'

// startNames: debug start points offered in the menu, after the start line itself.
export function createHud(startNames = []) {
  const add = (tag, className, parent, text) => {
    const node = document.createElement(tag)
    if (className) node.className = className
    if (text != null) node.textContent = text
    parent.append(node)
    return node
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

  const menu = add('div', 'menu is-in', root)
  const logo = add('img', null, add('h1', null, menu))
  logo.src = '/textures/logo.webp'
  logo.alt = 'BOUNCE CLUB™'
  add('div', 'accent', menu)
  // The control hint changes on touch screens (hud.css, Touch).
  const tagline = add('p', null, menu, 'Three laps. Three rivals. ')
  add('span', 'tag-keys', tagline, 'Shift for nitro.')
  add('span', 'tag-touch', tagline, 'Hold NITRO to boost.')
  const playBtn = add('button', 'btn btn-go', menu, 'RACE')
  playBtn.type = 'button'
  const autoBtn = add('button', 'btn btn-alt', menu, 'AUTO-RACE')
  autoBtn.type = 'button'
  const menuSettingsBtn = add('button', 'btn btn-alt', menu, 'SETTINGS')
  menuSettingsBtn.type = 'button'

  // Index into startNames, or -1 for the start line. Kept through reloads of this tab.
  // The picker is a developer tool: builds always start at the line.
  let startIndex = -1
  if (import.meta.env.DEV) try { startIndex = startNames.indexOf(sessionStorage.getItem(START_KEY)) } catch {}
  const devStarts = import.meta.env.DEV ? startNames : []
  if (devStarts.length) add('div', 'starts-label', menu, 'Start from (debug)')
  const starts = add('div', 'starts', menu)
  starts.hidden = !devStarts.length
  const startBtns = ['Start line', ...devStarts].map((name, i) => {
    const btn = add('button', 'start-opt', starts, name)
    btn.type = 'button'
    btn.addEventListener('click', () => pickStart(i - 1))
    return btn
  })
  function pickStart(index) {
    startIndex = index
    startBtns.forEach((btn, i) => btn.setAttribute('aria-pressed', String(i - 1 === index)))
    if (import.meta.env.DEV) try { sessionStorage.setItem(START_KEY, startNames[index] ?? '') } catch {}
  }
  pickStart(startIndex)
  stagger(menu)
  // The menu plays in again as the loading screen leaves (loading.js), so it isn't spent behind it.
  window.addEventListener('bounce:ready', () => {
    if (!menu.classList.contains('is-hidden')) replay(menu, 'is-in')
  })

  const countdown = add('div', 'countdown', root)
  const gantry = add('div', 'lights', countdown)
  const lamps = [0, 1, 2].map(() => add('span', 'lamp', gantry))
  // Race readout, split as racing games do: place and lap top left, times top right.
  const race = add('div', 'race', root)
  const raceLeft = add('div', 'race-left', race)
  const raceRight = add('div', 'race-right', race)
  const posEl = add('div', 'pos', raceLeft)
  const posN = add('span', 'pos-n', posEl)
  const posOf = add('span', 'pos-of', posEl)
  const lapEl = add('div', 'lap', raceLeft)
  const raceTimeEl = add('div', 'race-time', raceRight)
  const lapTimeEl = add('div', 'lap-time', raceRight)
  const bestEl = add('div', 'best', raceRight)
  add('span', 'best-k', bestEl, 'BEST')
  const bestV = add('span', 'best-v', bestEl, '—')

  const finish = add('div', 'finish', root)
  add('div', 'finish-ribbon', finish)
  const confetti = add('div', 'confetti', finish)
  const finishCard = add('div', 'finish-card', finish)
  add('div', 'accent', finishCard)
  add('div', 'finish-kicker', finishCard, 'FINISH')
  const finishTitle = add('div', 'finish-title', finishCard)
  const finishSub = add('div', 'finish-sub', finishCard)
  const againBtn = add('button', 'btn btn-go', finishCard, 'DRIVE AGAIN')
  againBtn.type = 'button'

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
  add('div', 'pause-hint', pauseCard, 'ESC\u00a0resume · R\u00a0reset\u00a0car · H\u00a0hud · F\u00a0fps · F3\u00a0hide · F4\u00a0wire')
  stagger(pauseCard)

  // The screen wipe between menu and race: an ink band with chequered edges sweeps across, the logo
  // shows while it covers, and the band carries on off the other side.
  const wipe = add('div', 'wipe', document.body)
  add('div', 'wipe-band', wipe)
  const wipeLogo = add('img', 'wipe-logo', wipe)
  wipeLogo.src = '/textures/logo.webp'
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

  // Bottom of the screen: minimap left, speedometer and nitro right. The suspension gauges are a
  // developer readout, shown beside the minimap in dev builds only.
  const dock = add('div', 'dock is-hidden', root)
  const dockLeft = add('div', 'dock-left', dock)
  const gauges = add('div', 'gauges', dock)
  const speed = add('div', 'speed', gauges)
  const speedNum = add('span', 'speed-num', speed, '0')
  const speedUnit = add('span', 'speed-unit', speed, 'km/h')
  const nitro = add('div', 'nitro', gauges)
  add('span', 'nitro-key', nitro, 'SHIFT')
  const nitroTrack = add('div', 'nitro-track', nitro)
  const nitroFill = add('div', 'nitro-fill', nitroTrack)
  add('span', 'nitro-label', nitro, 'NITRO')
  const bars = add('div', 'bars', dockLeft)
  bars.hidden = !import.meta.env.DEV
  const fills = ['FL', 'FR', 'RL', 'RR'].map((name) => {
    const col = add('div', 'bar-col', bars)
    const bar = add('div', 'bar', col)
    const fill = add('div', 'fill', bar)
    add('span', 'bar-label', col, name)
    return fill
  })

  const map = add('canvas', 'minimap', dockLeft)
  const MAP = 168
  const ctx = map.getContext('2d')
  // Canvas pixels per CSS pixel: the screen's density times the interface scale, so the map stays sharp.
  let mapPx = 1

  // One scale for the whole interface (--ui in hud.css): 1 at 1600×900, growing with the window up to 4K
  // and down to 0.8 on small laptops. Phones held sideways (500 px high or less) keep 1: hud.css has
  // their own sizes.
  function fitUi() {
    const w = window.innerWidth
    const h = window.innerHeight
    const ui = h <= 500 ? 1 : Math.min(3, Math.max(0.8, Math.min(h / 900, w / 1600)))
    document.documentElement.style.setProperty('--ui', ui.toFixed(3))
    mapPx = Math.min((window.devicePixelRatio || 1) * ui, 4)
    map.width = Math.round(MAP * mapPx)
    map.height = Math.round(MAP * mapPx)
  }
  fitUi()
  window.addEventListener('resize', fitUi)

  // Touch controls: inside the HUD so they share its scale, shown by hud.css only while racing in touch mode.
  const touch = createTouchControls(root)
  const coarse = matchMedia('(pointer: coarse)')
  coarse.addEventListener?.('change', () => applyHudSettings())

  const status = add('div', 'status', root)
  const calloutEl = add('div', 'callout', root)
  const flashEl = add('div', 'flash', root)

  let playFn = () => {}
  let autoFn = () => {}
  let againFn = () => {}
  let resumeFn = () => {}
  let resetFn = () => {}
  let restartFn = () => {}
  let menuFn = () => {}
  let flashGen = 0
  let calloutGen = 0
  playBtn.addEventListener('click', () => playFn())
  autoBtn.addEventListener('click', () => autoFn())
  againBtn.addEventListener('click', () => againFn())
  resumeBtn.addEventListener('click', () => resumeFn())
  resetBtn.addEventListener('click', () => resetFn())
  restartBtn.addEventListener('click', () => restartFn())
  menuBtn.addEventListener('click', () => menuFn())
  menuSettingsBtn.addEventListener('click', () => openSettings())
  pauseSettingsBtn.addEventListener('click', () => openSettings())

  // Sounds for every control, in one place: hover over anything pressable, and a click by its kind.
  const PRESSABLE = '.btn, .start-opt, .settings-tab, .switch, .set-range'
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
    if (el === backBtn) uiSound.back()
    else if (el.classList.contains('btn-go')) uiSound.confirm()
    else if (el.classList.contains('switch')) uiSound.toggle(el.getAttribute('aria-pressed') !== 'true')
    else if (el.classList.contains('btn')) uiSound.select()
    else if (!el.classList.contains('set-range')) uiSound.tick()
  }, { capture: true })

  // ---------- Settings screen ----------
  // Built from SECTIONS in settings.js: a tab per section, a row per setting. Outside the HUD root, like
  // the pause card, so it opens from the main menu and from pause alike.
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
          uiSound.tick()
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
    menu.classList.add('has-settings')
    placeTabInk(false)
    tabBtns[tabIndex].focus({ preventScroll: true })
  }
  function closeSettings() {
    if (!settingsOpen) return
    settingsOpen = false
    layer(panel, false, 220)
    pause.classList.remove('has-settings')
    menu.classList.remove('has-settings')
    reopenFocus?.focus?.({ preventScroll: true })
  }
  backBtn.addEventListener('click', closeSettings)
  // Esc goes back too (input.js), with the same sound as BACK.
  const escSettings = () => {
    if (!settingsOpen) return
    uiSound.back()
    closeSettings()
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
    hudLap: 'no-lap',
    hudTimes: 'no-times',
    hudBest: 'no-best',
    hudMinimap: 'no-minimap',
    hudSpeed: 'no-speed',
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
    speedNum.textContent = String(Math.max(0, Math.round(shown)))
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
        uiSound.tick()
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
    if (calm()) {
      finishTitle.textContent = finishTarget
      return
    }
    finishTitle.textContent = '0:00.00'
    finishTimers.push(setTimeout(() => {
      uiSound.slam()
      burstConfetti()
    }, 520))
    finishTimers.push(setTimeout(countUp, 560))
  }

  // Race readout bumps: the place, lap and best lap pop when they change, the nitro bar when it is full.
  const last = { place: '', lap: '', best: '', live: false, full: true }
  let pauseShown = false

  root.classList.add('in-menu')

  return {
    transition,
    // The touch controls' state (read by game/input.js) and their buttons' handlers.
    touch,
    startIndex() {
      return startIndex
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
    onAuto(fn) {
      autoFn = fn
    },
    onAgain(fn) {
      againFn = fn
    },
    openSettings,
    closeSettings: escSettings,
    settingsOpen() {
      return settingsOpen
    },
    setMenuVisible(visible) {
      dock.classList.toggle('is-hidden', !!visible)
      root.classList.toggle('in-menu', !!visible)
      if (visible) touch.release()
      clearTimeout(menu.leaveTimer)
      if (visible) {
        if (!menu.classList.contains('is-hidden') && !menu.classList.contains('is-leaving')) return
        menu.classList.remove('is-hidden', 'is-leaving')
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
    setFinished(title, sub) {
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
      finishSub.textContent = sub ?? ''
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
      showSpeed()
    },
    setBars(travels) {
      for (let i = 0; i < 4; i++) {
        let t = +travels[i]
        if (!(t > 0)) t = 0
        else if (t > 1) t = 1
        fills[i].style.height = `${t * 100}%`
      }
    },
    setNitro(amount, active) {
      nitroFill.style.width = `${Math.max(0, Math.min(1, amount)) * 100}%`
      const full = amount >= 0.999
      if (full && !last.full && !calm()) replay(nitro, 'is-full')
      last.full = full
      nitro.classList.toggle('is-on', !!active)
      nitro.classList.toggle('is-low', !active && amount < 0.2)
    },
    setRace({ phase, lights, lap, raceTime, lapTime, bestText, position }) {
      // "2nd / 4": the place large, the field small.
      const [place = '', field = ''] = (position ?? '').split(' / ')
      posN.textContent = place
      posOf.textContent = field ? `/ ${field}` : ''
      countdown.classList.toggle('on', !!lights)
      countdown.classList.toggle('is-go', !!lights?.go)
      lamps.forEach((lamp, i) => {
        lamp.classList.toggle('red', !!lights && !lights.go && i < lights.red)
        lamp.classList.toggle('green', !!lights?.go)
      })
      const live = phase === 'racing' || phase === 'finished'
      race.classList.toggle('on', live)
      if (!live) {
        last.live = false
        return
      }
      lapEl.textContent = lap ?? ''
      raceTimeEl.textContent = raceTime ?? ''
      lapTimeEl.textContent = lapTime ?? ''
      bestV.textContent = bestText ?? '—'
      // Only changes during a race pop, not the first values as the HUD comes in.
      if (last.live && !calm()) {
        if (place !== last.place) replay(posEl, 'bump')
        if (lap !== last.lap) replay(lapEl, 'bump')
        if (bestText !== last.best) replay(bestEl, 'bump')
      }
      Object.assign(last, { place, lap, best: bestText, live: true })
    },
    setStatus(text) {
      status.textContent = text ?? ''
    },
    callout(text) {
      const gen = ++calloutGen
      calloutEl.textContent = text
      replay(calloutEl, 'on')
      setTimeout(() => {
        if (gen !== calloutGen) return
        calloutEl.classList.remove('on')
      }, 1100)
    },
    setMinimap(points, x, z, yaw, others = []) {
      ctx.setTransform(mapPx, 0, 0, mapPx, 0, 0)
      ctx.clearRect(0, 0, MAP, MAP)
      const n = points.length
      if (!n) return
      let minX = points[0].x
      let maxX = minX
      let minZ = points[0].z
      let maxZ = minZ
      for (let i = 1; i < n; i++) {
        const p = points[i]
        if (p.x < minX) minX = p.x
        if (p.x > maxX) maxX = p.x
        if (p.z < minZ) minZ = p.z
        if (p.z > maxZ) maxZ = p.z
      }
      if (x < minX) minX = x
      if (x > maxX) maxX = x
      if (z < minZ) minZ = z
      if (z > maxZ) maxZ = z
      const margin = 18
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
      ctx.beginPath()
      ctx.moveTo(X(points[0].x), Y(points[0].z))
      for (let i = 1; i < n; i++) ctx.lineTo(X(points[i].x), Y(points[i].z))
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.strokeStyle = INK
      ctx.lineWidth = 7
      ctx.stroke()
      ctx.strokeStyle = css(CREAM)
      ctx.lineWidth = 3
      ctx.stroke()
      for (const o of others) {
        ctx.beginPath()
        ctx.arc(X(o.x), Y(o.z), 5, 0, Math.PI * 2)
        ctx.fillStyle = o.color
        ctx.fill()
        ctx.lineWidth = 2.5
        ctx.strokeStyle = INK
        ctx.stroke()
      }
      ctx.save()
      ctx.translate(X(x), Y(z))
      ctx.rotate(yaw)
      ctx.beginPath()
      ctx.moveTo(0, -10)
      ctx.lineTo(6.5, 7)
      ctx.lineTo(-6.5, 7)
      ctx.closePath()
      ctx.lineWidth = 5
      ctx.strokeStyle = INK
      ctx.stroke()
      ctx.fillStyle = css(YELLOW)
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

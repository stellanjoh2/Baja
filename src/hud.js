import './hud.css'
import { CREAM, YELLOW, css } from './palette.js'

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

  const root = add('div', 'hud is-off', document.body)

  const menu = add('div', 'menu', root)
  const logo = add('img', null, add('h1', null, menu))
  logo.src = '/textures/logo.webp'
  logo.alt = 'BOUNCE CLUB™'
  add('div', 'accent', menu)
  add('p', null, menu, 'Three laps. Three rivals. Shift for nitro.')
  const playBtn = add('button', 'btn btn-go', menu, 'RACE')
  playBtn.type = 'button'
  const autoBtn = add('button', 'btn btn-alt', menu, 'AUTO-RACE')
  autoBtn.type = 'button'

  // Index into startNames, or -1 for the start line. Kept through reloads of this tab.
  let startIndex = -1
  try { startIndex = startNames.indexOf(sessionStorage.getItem(START_KEY)) } catch {}
  add('div', 'starts-label', menu, 'Start from (debug)')
  const starts = add('div', 'starts', menu)
  const startBtns = ['Start line', ...startNames].map((name, i) => {
    const btn = add('button', 'start-opt', starts, name)
    btn.type = 'button'
    btn.addEventListener('click', () => pickStart(i - 1))
    return btn
  })
  function pickStart(index) {
    startIndex = index
    startBtns.forEach((btn, i) => btn.setAttribute('aria-pressed', String(i - 1 === index)))
    try { sessionStorage.setItem(START_KEY, startNames[index] ?? '') } catch {}
  }
  pickStart(startIndex)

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
  const muteBtn = add('button', 'btn btn-alt', pauseCard, 'SOUND: ON')
  muteBtn.type = 'button'
  const musicBtn = add('button', 'btn btn-alt', pauseCard, 'MUSIC: ON')
  musicBtn.type = 'button'
  const resetBtn = add('button', 'btn btn-alt', pauseCard, 'RESET CAR')
  resetBtn.type = 'button'
  const restartBtn = add('button', 'btn btn-alt', pauseCard, 'RESTART RACE')
  restartBtn.type = 'button'
  const menuBtn = add('button', 'btn btn-alt', pauseCard, 'MAIN MENU')
  menuBtn.type = 'button'
  add('div', 'pause-hint', pauseCard, 'ESC\u00a0resume · R\u00a0reset\u00a0car · H\u00a0hud · F\u00a0fps · F3\u00a0hide · F4\u00a0wire')

  // Bottom of the screen: minimap left, speedometer and nitro right. The suspension gauges are a
  // developer readout, shown beside the minimap in dev builds only.
  const dock = add('div', 'dock is-hidden', root)
  const dockLeft = add('div', 'dock-left', dock)
  const gauges = add('div', 'gauges', dock)
  const speed = add('div', 'speed', gauges)
  const speedNum = add('span', 'speed-num', speed, '0')
  add('span', 'speed-unit', speed, 'km/h')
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
  let muteFn = () => {}
  let musicFn = () => {}
  let muted = false
  let musicOn = true
  let flashGen = 0
  let calloutGen = 0
  playBtn.addEventListener('click', () => playFn())
  autoBtn.addEventListener('click', () => autoFn())
  againBtn.addEventListener('click', () => againFn())
  resumeBtn.addEventListener('click', () => resumeFn())
  resetBtn.addEventListener('click', () => resetFn())
  restartBtn.addEventListener('click', () => restartFn())
  menuBtn.addEventListener('click', () => menuFn())
  muteBtn.addEventListener('click', () => muteFn())
  musicBtn.addEventListener('click', () => musicFn())

  function syncMuteLabel() {
    muteBtn.textContent = muted ? 'SOUND: OFF' : 'SOUND: ON'
    muteBtn.classList.toggle('is-off', muted)
  }

  function syncMusicLabel() {
    musicBtn.textContent = musicOn ? 'MUSIC: ON' : 'MUSIC: OFF'
    musicBtn.classList.toggle('is-off', !musicOn)
  }

  return {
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
    onMute(fn) {
      muteFn = fn
    },
    onMusic(fn) {
      musicFn = fn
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
    setMuted(value) {
      muted = !!value
      syncMuteLabel()
    },
    isMuted() {
      return muted
    },
    setMusicOn(value) {
      musicOn = !!value
      syncMusicLabel()
    },
    isMusicOn() {
      return musicOn
    },
    setMenuVisible(visible) {
      menu.classList.toggle('is-hidden', !visible)
      dock.classList.toggle('is-hidden', !!visible)
    },
    setOff(off) {
      root.classList.toggle('is-off', !!off)
    },
    toggle() {
      root.classList.toggle('is-off')
    },
    setFinished(title, sub) {
      const show = title != null
      finish.classList.toggle('on', show)
      root.classList.toggle('is-finished', show)
      if (!show) return
      finishTitle.textContent = title
      finishSub.textContent = sub ?? ''
    },
    setPaused(visible) {
      pause.classList.toggle('on', !!visible)
    },
    setSpeed(kmhNumber) {
      speedNum.textContent = String(Math.max(0, Math.round(kmhNumber)))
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
      if (!live) return
      lapEl.textContent = lap ?? ''
      raceTimeEl.textContent = raceTime ?? ''
      lapTimeEl.textContent = lapTime ?? ''
      bestV.textContent = bestText ?? '—'
    },
    setStatus(text) {
      status.textContent = text ?? ''
    },
    callout(text) {
      const gen = ++calloutGen
      calloutEl.textContent = text
      calloutEl.classList.add('on')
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

import * as THREE from 'three/webgpu'
import { terrainHeight, WATER_LEVEL } from './track.js'
import { swellAt } from './water.js'
import { makeGroup, makeRow } from './tuner.js'

const RAD = Math.PI / 180
const ASPECTS = { Window: 0, '21:9': 21 / 9, '16:9': 16 / 9, '3:2': 3 / 2, '1:1': 1, '4:5': 4 / 5, '9:16': 9 / 16 }
// Output pixels on the picture's short side. 0 saves what is on screen.
const SIZES = { Screen: 0, '1080p': 1080, '1440p': 1440, '4K': 2160 }
const GUIDES = ['None', 'Thirds', 'Center']
const FORMATS = ['PNG', 'JPG']
const FREE = 'Free fly'
const ORBIT = 'Orbit truck'
// Keeps the lens out of the sand and the sea.
const CLEARANCE = 0.25
// The resized passes get one frame to settle before the picture is read back.
const CAPTURE_FRAMES = 2
// The loading screen's still, also used by the share cards. Taken larger, then scaled down.
const LOADING = { width: 1920, height: 1080, quality: 0.85, size: '1440p' }
// Free-flight feel, per second: how fast the camera picks up and sheds speed, and how closely
// the view follows the mouse. Lower is floatier.
const FLY_EASE = 3.5
const LOOK_EASE = 14

// Groups as in tuner.js: [headline, [[section, [fields]]]].
const GROUPS = [
  ['Camera', [
    ['Movement', [
      ['mode', 'Mode', [FREE, ORBIT]],
      ['subject', 'Truck', null],
      ['distance', 'Distance', 2, 80, 0.1, 'm'],
      ['height', 'Aim height', -1, 6, 0.05, 'm'],
      ['speed', 'Fly speed', 1, 120, 1],
    ]],
    ['Lens and angle', [
      ['fov', 'Field of view', 8, 120, 1, '°'],
      ['pan', 'Pan', -180, 180, 0.5, '°'],
      ['tilt', 'Tilt', -89, 89, 0.5, '°'],
      ['roll', 'Roll', -90, 90, 0.5, '°'],
    ]],
  ]],
  ['Scene', [
    ['Show', [
      ['player', 'Your truck', true],
      ['rivals', 'Rivals', true],
      ['aircraft', 'Aircraft', true],
    ]],
  ]],
  ['Picture', [
    ['Frame', [
      ['aspect', 'Aspect ratio', Object.keys(ASPECTS)],
      ['guides', 'Guides', GUIDES],
    ]],
    ['File', [
      ['size', 'Size', Object.keys(SIZES)],
      ['format', 'Format', FORMATS],
    ]],
  ]],
]

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v))
}

function wrapDeg(v) {
  return ((v + 180) % 360 + 360) % 360 - 180
}

function button(label, onClick) {
  const node = document.createElement('button')
  node.type = 'button'
  node.className = 'btn'
  node.textContent = label
  node.addEventListener('click', () => {
    // A focused button would also fire on Space, which flies the camera up.
    node.blur()
    onClick?.(node)
  })
  return node
}

// Photomode tab of the P panel. The race is frozen while it is on, and stays frozen on the Post and Env
// tabs so the grade can be tuned on the composed shot.
// trucks: [{ name, model }], the player first. fit() resizes the renderer to frame().
// onActive(on) freezes and releases the game. showPanel() brings a hidden panel back.
export function createPhotoMode({ camera, canvas, trucks, fit, showPanel, onActive }) {
  const state = {
    mode: FREE,
    subject: trucks[0].name,
    distance: 9,
    height: 1,
    speed: 22,
    fov: 50,
    pan: 0,
    tilt: 0,
    roll: 0,
    aspect: 'Window',
    guides: 'None',
    player: true,
    rivals: true,
    aircraft: true,
    size: '1440p',
    format: 'PNG',
  }
  const home = { position: new THREE.Vector3(), pan: 0, tilt: 0, roll: 0, fov: 50 }
  const euler = new THREE.Euler(0, 0, 0, 'YXZ')
  const target = new THREE.Vector3()
  const dir = new THREE.Vector3()
  let on = false
  let rolling = false
  let stepQueued = false
  let capture = null
  let resized = false
  let dragId = null
  let stowed = false
  let shown = ''
  let releasedAt = -Infinity
  // Momentum: fly velocity (m/s), orbit and roll rates, and mouse input still to be played out.
  const velocity = new THREE.Vector3()
  const wish = new THREE.Vector3()
  const rate = { ahead: 0, side: 0, rise: 0, turn: 0 }
  const pending = { pan: 0, tilt: 0, zoom: 0 }
  const settle = () => {
    velocity.set(0, 0, 0)
    for (const key in rate) rate[key] = 0
    for (const key in pending) pending[key] = 0
  }

  const overlay = document.createElement('div')
  overlay.className = 'photo-frame'
  overlay.hidden = true
  document.body.append(overlay)

  const page = document.createElement('div')
  page.className = 'tuner-page'
  const body = document.createElement('div')
  body.className = 'tuner-body'
  page.append(body)
  const rows = new Map()
  const sync = () => { for (const { sync: update } of rows.values()) update() }

  const roll = button('HOLD TO ROLL TIME')
  roll.addEventListener('pointerdown', (event) => {
    roll.setPointerCapture(event.pointerId)
    rolling = true
    stepQueued = true
  })
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    roll.addEventListener(type, () => { rolling = false })
  }
  // Buttons at the end of a group.
  const TOOLS = {
    Camera: [button('AIM AT TRUCK', aim), button('RESET CAMERA', goHome)],
    Scene: [roll],
  }
  for (const group of GROUPS) {
    const node = makeGroup(group, (key, label, range) => {
      if (key === 'subject') range[0] = trucks.map((t) => t.name)
      const made = makeRow(state, key, label, range, () => changed(key))
      rows.set(key, made)
      return made.row
    })
    const buttons = TOOLS[group[0]]
    if (buttons) {
      const tools = document.createElement('div')
      tools.className = 'photo-tools'
      tools.append(...buttons)
      node.append(tools)
    }
    body.append(node)
  }

  const help = document.createElement('p')
  help.className = 'photo-help'
  body.append(help)

  const status = document.createElement('div')
  status.className = 'photo-status'
  const actions = document.createElement('div')
  actions.className = 'tuner-actions'
  actions.append(button('SAVE PHOTO', () => shoot(save)), button('COPY', copy), button('FULL', toggleFullscreen))
  page.append(status, actions)
  // Dev only: the dev server writes the file (scripts/vite-loading-screen.js). Never in a build.
  if (import.meta.env.DEV) {
    const devTools = document.createElement('div')
    devTools.className = 'tuner-actions'
    devTools.style.paddingTop = 0
    devTools.append(button('USE AS LOADING SCREEN', () => shoot(useAsLoadingScreen, 'PNG', LOADING.size)))
    page.append(devTools)
  }
  // A focused slider would also take the flying keys.
  page.addEventListener('change', (event) => event.target.blur())

  function subject() {
    const truck = trucks.find((t) => t.name === state.subject) ?? trucks[0]
    return target.copy(truck.model.position).setY(truck.model.position.y + state.height)
  }

  function forward() {
    const pan = state.pan * RAD
    const tilt = state.tilt * RAD
    return dir.set(-Math.sin(pan) * Math.cos(tilt), Math.sin(tilt), -Math.cos(pan) * Math.cos(tilt))
  }

  function aim() {
    settle()
    dir.subVectors(subject(), camera.position)
    const length = dir.length()
    if (length < 0.01) return
    state.pan = Math.atan2(-dir.x, -dir.z) / RAD
    state.tilt = clamp(Math.asin(clamp(dir.y / length, -1, 1)) / RAD, -89, 89)
    state.distance = clamp(length, 2, 80)
    sync()
  }

  function goHome() {
    settle()
    state.mode = FREE
    camera.position.copy(home.position)
    state.pan = home.pan
    state.tilt = home.tilt
    state.roll = home.roll
    state.fov = home.fov
    changed('mode')
    sync()
  }

  function changed(key) {
    const orbit = state.mode === ORBIT
    if (key === 'mode') {
      // Orbit starts from where the camera already is.
      if (orbit) aim()
      rows.get('distance').row.hidden = !orbit
      rows.get('speed').row.hidden = orbit
      settle()
      help.textContent = `P hide this panel and ${orbit ? 'orbit' : 'fly'} with the mouse\nF fullscreen · Enter save · Esc exit\n`
        + `Drag ${orbit ? 'orbit' : 'look'} · scroll ${orbit ? 'distance' : 'zoom'}\n`
        + (orbit ? 'W S distance · A D orbit · Q E aim height\n' : 'W A S D fly · Q E down and up · Shift fast\n')
        + 'Z X roll · T hold to roll time'
    }
    if (key === 'aspect') refit()
    if (key === 'guides') overlay.dataset.guides = state.guides
    if (key === 'size' || key === 'format' || key === 'aspect') describe()
  }

  function frame() {
    const ratio = ASPECTS[state.aspect]
    if (!on || !ratio) return { w: innerWidth, h: innerHeight }
    return ratio > innerWidth / innerHeight
      ? { w: innerWidth, h: innerWidth / ratio }
      : { w: innerHeight * ratio, h: innerHeight }
  }

  function refit() {
    fit()
    const { w, h } = frame()
    Object.assign(overlay.style, {
      left: `${(innerWidth - w) / 2}px`,
      top: `${(innerHeight - h) / 2}px`,
      width: `${w}px`,
      height: `${h}px`,
    })
  }

  // Extra resolution only while a picture is being taken. The sliver keeps the floor() in the
  // renderer from dropping a pixel.
  function captureRatio(w, h, size = state.size) {
    const short = SIZES[size]
    return short ? (short + 0.01) / Math.min(w, h) : null
  }

  function describe(note) {
    if (note) {
      status.textContent = note
      return
    }
    const { w, h } = frame()
    const ratio = captureRatio(w, h)
    const [pw, ph] = ratio ? [Math.floor(w * ratio), Math.floor(h * ratio)] : [canvas.width, canvas.height]
    status.textContent = `${pw} × ${ph} ${state.format}`
  }

  function shoot(deliver, format = state.format, size = state.size) {
    if (!on || capture) return
    capture = { deliver, format, size, frames: CAPTURE_FRAMES, started: false }
  }

  function save(blob, format) {
    const now = new Date()
    const pad = (n) => String(n).padStart(2, '0')
    const stamp = [now.getFullYear(), now.getMonth() + 1, now.getDate()].map(pad).join('-')
    const clock = [now.getHours(), now.getMinutes(), now.getSeconds()].map(pad).join('')
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `bounce-club-${stamp}-${clock}.${format.toLowerCase()}`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 10000)
    describe(`Saved ${link.download}`)
  }

  // Dev only. Fills 16:9 from the middle of the shot, whatever its shape.
  async function useAsLoadingScreen(blob) {
    try {
      const shot = await createImageBitmap(blob)
      const { width, height, quality } = LOADING
      const scale = Math.max(width / shot.width, height / shot.height)
      const w = shot.width * scale
      const h = shot.height * scale
      const picture = document.createElement('canvas')
      picture.width = width
      picture.height = height
      const ctx = picture.getContext('2d', { alpha: false })
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(shot, (width - w) / 2, (height - h) / 2, w, h)
      shot.close()
      const jpg = await new Promise((resolve) => picture.toBlob(resolve, 'image/jpeg', quality))
      const answer = await fetch('/__dev/loading-screen', { method: 'POST', body: jpg })
      if (!answer.ok) throw new Error(await answer.text() || 'restart the dev server')
      const cropped = w - width > 2 || h - height > 2
      describe(`Now the loading screen${cropped ? ', cropped to 16:9' : ''}. Reload to see it`)
    } catch (error) {
      describe(`Loading screen not saved: ${error.message}`)
    }
  }

  function copy() {
    if (capture) return
    if (!navigator.clipboard?.write || !globalThis.ClipboardItem) {
      describe('This browser cannot copy pictures')
      return
    }
    // The clipboard only takes PNG, and wants the promise while the click is still fresh.
    const picture = new Promise((resolve, reject) => {
      shoot(resolve, 'PNG')
      if (capture) capture.fail = reject
    })
    navigator.clipboard.write([new ClipboardItem({ 'image/png': picture })])
      .then(() => describe('Copied to the clipboard'), () => describe('Copy failed. Use Save photo'))
  }

  function finishCapture() {
    const { deliver, fail, format } = capture
    capture = null
    resized = true
    // Read back in the same task as the render: the canvas is cleared once it has been shown.
    const picture = document.createElement('canvas')
    picture.width = canvas.width
    picture.height = canvas.height
    picture.getContext('2d', { alpha: false }).drawImage(canvas, 0, 0)
    picture.toBlob((blob) => {
      if (blob) deliver(blob, format)
      else {
        fail?.(new Error('empty picture'))
        describe('The picture could not be saved')
      }
    }, format === 'JPG' ? 'image/jpeg' : 'image/png', 0.95)
    overlay.animate([{ backgroundColor: 'rgba(255,255,255,0.5)' }, { backgroundColor: 'rgba(255,255,255,0)' }], 220)
  }

  function enter() {
    if (on) return
    on = true
    euler.setFromQuaternion(camera.quaternion, 'YXZ')
    home.position.copy(camera.position)
    home.pan = state.pan = euler.y / RAD
    home.tilt = state.tilt = clamp(euler.x / RAD, -89, 89)
    home.roll = state.roll = clamp(euler.z / RAD, -90, 90)
    home.fov = state.fov = clamp(camera.fov, 8, 120)
    state.mode = FREE
    stowed = false
    overlay.hidden = false
    onActive(true)
    refit()
    changed('mode')
    changed('guides')
    describe()
    sync()
  }

  function exit() {
    if (!on) return
    on = false
    capture?.fail?.(new Error('photo mode closed'))
    capture = null
    resized = false
    rolling = false
    stepQueued = false
    dragId = null
    overlay.hidden = true
    // Back to where it was taken over, for the cameras that ease from their last position.
    camera.position.copy(home.position)
    fit()
    onActive(false)
  }

  const locked = () => document.pointerLockElement === canvas

  // With the panel away the mouse steers directly, like the driving view.
  function grabMouse() {
    Promise.resolve(canvas.requestPointerLock()).catch(() => {})
  }

  function setStowed(next) {
    stowed = next
    if (!stowed) sync()
    dragId = null
    if (stowed) grabMouse()
    else if (locked()) document.exitPointerLock()
  }

  function toggleFullscreen() {
    const done = document.fullscreenElement ? document.exitFullscreen() : document.documentElement.requestFullscreen?.()
    done?.catch(() => describe('Fullscreen is not available here'))
  }

  document.addEventListener('pointerlockchange', () => {
    if (!on || document.pointerLockElement) return
    releasedAt = performance.now()
    // Esc let go of the mouse: bring the panel back, so there is something to click.
    if (stowed) showPanel()
  })
  document.addEventListener('fullscreenchange', () => {
    if (!document.fullscreenElement) releasedAt = performance.now()
  })

  window.addEventListener('pointerdown', (event) => {
    if (!on || event.button !== 0 || event.target.closest?.('.tuner')) return
    if (stowed && !locked()) grabMouse()
    dragId = event.pointerId
  })
  for (const type of ['pointerup', 'pointercancel', 'blur']) {
    window.addEventListener(type, () => { dragId = null })
  }
  window.addEventListener('pointermove', (event) => {
    if (!on || (!locked() && event.pointerId !== dragId)) return
    // A long lens turns slower, so the picture keeps pace with the hand.
    const gain = state.mode === ORBIT ? 0.3 : 0.14 * clamp(state.fov / 60, 0.1, 1.5)
    pending.pan -= event.movementX * gain
    pending.tilt -= event.movementY * gain
  })
  window.addEventListener('wheel', (event) => {
    if (!on || event.target.closest?.('.tuner')) return
    pending.zoom += clamp(event.deltaY, -120, 120) * 0.0015
  }, { passive: true })
  window.addEventListener('keydown', (event) => {
    if (!on || event.repeat) return
    if (event.code === 'KeyT') stepQueued = true
    if (event.code === 'KeyF') toggleFullscreen()
    if (event.code === 'Enter') {
      event.preventDefault()
      shoot(save)
    }
  })

  function move(dt, keys) {
    const held = (code) => (keys.has(code) ? 1 : 0)
    const ahead = held('KeyW') - held('KeyS')
    const side = held('KeyD') - held('KeyA')
    const rise = Math.max(held('KeyE'), held('Space')) - Math.max(held('KeyQ'), held('ControlLeft'))
    const turn = held('KeyX') - held('KeyZ')
    const fast = keys.has('ShiftLeft') || keys.has('ShiftRight') ? 3 : 1
    const orbit = state.mode === ORBIT
    const ease = 1 - Math.exp(-FLY_EASE * dt)
    const look = 1 - Math.exp(-LOOK_EASE * dt)

    const pan = pending.pan * look
    const tilt = pending.tilt * look
    const zoom = pending.zoom * look
    pending.pan -= pan
    pending.tilt -= tilt
    pending.zoom -= zoom
    rate.turn += (turn * 35 - rate.turn) * ease
    state.roll = clamp(state.roll + rate.turn * dt, -90, 90)
    state.tilt = clamp(state.tilt + tilt, -89, 89)

    if (orbit) {
      rate.ahead += (ahead * fast * 0.9 - rate.ahead) * ease
      rate.side += (side * fast * 35 - rate.side) * ease
      rate.rise += (rise * fast * 1.2 - rate.rise) * ease
      state.pan = wrapDeg(state.pan + pan + rate.side * dt)
      state.distance = clamp(state.distance * Math.exp(zoom - rate.ahead * dt), 2, 80)
      state.height = clamp(state.height + rate.rise * dt, -1, 6)
    } else {
      state.pan = wrapDeg(state.pan + pan)
      state.fov = clamp(state.fov * Math.exp(zoom), 8, 120)
      // Along the lens, pitch included. Combined keys don't add up to extra speed.
      const yaw = state.pan * RAD
      wish.copy(forward()).multiplyScalar(ahead)
      wish.x += Math.cos(yaw) * side
      wish.z -= Math.sin(yaw) * side
      wish.y += rise
      wish.clampLength(0, 1).multiplyScalar(state.speed * fast)
      velocity.lerp(wish, ease)
      if (velocity.lengthSq() < 1e-4) velocity.set(0, 0, 0)
      camera.position.addScaledVector(velocity, dt)
    }
    // Only when something moved, so an open dropdown is left alone.
    const now = [state.pan, state.tilt, state.roll, state.fov, state.distance, state.height].join()
    if (!stowed && now !== shown) sync()
    shown = now
  }

  return {
    page,
    enter,
    exit,
    setStowed,
    // Esc was just spent on the mouse or on fullscreen. Some browsers still deliver the key.
    escTaken: () => !!document.pointerLockElement || !!document.fullscreenElement || performance.now() - releasedAt < 300,
    refit,
    frame,
    get on() { return on },
    get show() { return state },
    // Set only while a picture is being rendered.
    pixelRatio(w, h) {
      return capture?.started ? captureRatio(w, h, capture.size) : null
    },
    // True when this frame should move the world on by one physics step.
    takeStep(keys) {
      const go = on && (stepQueued || rolling || keys.has('KeyT'))
      stepQueued = false
      return go
    },
    update(dt, keys) {
      if (resized || (capture && !capture.started)) {
        if (capture) capture.started = true
        resized = false
        fit()
      }
      // The shot holds still while it is being taken.
      if (!capture) move(dt, keys)
      const orbit = state.mode === ORBIT
      if (orbit) camera.position.copy(subject()).addScaledVector(forward(), -state.distance)
      const { x, y, z } = camera.position
      const floor = Math.max(terrainHeight(x, z), WATER_LEVEL + swellAt(x, z)) + CLEARANCE
      camera.up.set(0, 1, 0)
      camera.position.y = Math.max(y, floor)
      if (orbit && y < floor) {
        camera.lookAt(target)
        camera.rotateZ(state.roll * RAD)
      } else {
        camera.quaternion.setFromEuler(euler.set(state.tilt * RAD, state.pan * RAD, state.roll * RAD))
      }
      camera.fov = state.fov
      camera.updateProjectionMatrix()
    },
    afterRender() {
      if (capture?.started && --capture.frames <= 0) finishCapture()
    },
  }
}

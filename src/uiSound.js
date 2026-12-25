// Interface sounds, arcade style: menus, switches, the race order, messages, start lights, results and the lobby.
// All in one file, public/sounds/ui.opus, packed by scripts/ui_sounds.py, which is also where to swap a take.
// Follows Sound, Master volume, Effects volume and Interface sounds in the settings. The start lights ignore the last.
import { assetUrl } from './assetUrl.js'
import { settings } from './settings.js'
import { keepPitch } from './slowmoAudio.js'
import { UI_SOUNDS } from './uiSoundMap.js'

let ctx = null
let out = null
let sheet = null
const lastAt = new Map()

// Decoded before the first click, so that click is heard. Without the file the interface is silent.
async function load() {
  const Offline = window.OfflineAudioContext || window.webkitOfflineAudioContext
  const reply = await fetch(assetUrl('/sounds/ui.opus'), { priority: 'low' })
  if (!reply.ok) throw new Error(`HTTP ${reply.status}`)
  sheet = await new Offline(1, 1, 48000).decodeAudioData(await reply.arrayBuffer())
}
load().catch((err) => console.warn('Interface sounds did not load', err))

// The browser only allows audio after a click or key, so the context is made on the first one.
// Hover sounds before that stay silent.
function wake() {
  if (!ctx) {
    const Ctx = window.AudioContext || window.webkitAudioContext
    if (!Ctx) return
    ctx = new Ctx()
    out = ctx.createGain()
    const comp = ctx.createDynamicsCompressor()
    comp.threshold.value = -12
    out.connect(comp)
    comp.connect(ctx.destination)
  }
  if (ctx.state === 'suspended') ctx.resume()
}
window.addEventListener('pointerdown', wake, { capture: true })
window.addEventListener('keydown', wake, { capture: true })
window.addEventListener('padpress', wake)

// gain: how loud, as the takes are all equally loud. rate: speed and pitch. vary: how much the pitch differs from one
// time to the next, so quick repeats don't sound like a machine. at: seconds from now. gap: at most one of a kind in
// this many seconds, so dragging a slider or sweeping the mouse doesn't buzz. always: also with Interface sounds off.
function play(name, { gain = 1, rate = 1, vary = 0, at = 0, gap = 0.05, always = false } = {}) {
  if (!sheet || !ctx || ctx.state !== 'running' || !settings.sound || !(always || settings.uiSounds)) return
  const level = (settings.masterVolume / 100) * (settings.sfxVolume / 100) * 0.55 * gain
  const t = ctx.currentTime + at
  if (level <= 0 || Math.abs(t - (lastAt.get(name) ?? -9)) < gap) return
  lastAt.set(name, t)
  // The interface keeps its own pace in slow motion, and so its pitch.
  const src = keepPitch(ctx.createBufferSource())
  src.buffer = sheet
  src.playbackRate.value = rate * (1 + (Math.random() * 2 - 1) * vary)
  const volume = ctx.createGain()
  volume.gain.value = level
  src.connect(volume)
  volume.connect(out)
  const [start, length] = UI_SOUNDS[name]
  src.start(t, start, length)
  src.onended = () => volume.disconnect()
}

// Whether a kind played within the last `seconds`.
const justPlayed = (name, seconds) => !!ctx && ctx.currentTime - (lastAt.get(name) ?? -9) < seconds

export const uiSound = {
  hover: () => play('hover', { gain: 0.16, vary: 0.03 }),
  // The main buttons.
  confirm: () => play('confirm', { gain: 0.9 }),
  // Second buttons.
  select: () => play('select', { gain: 0.6 }),
  back: () => play('back', { gain: 0.6 }),
  toggle: (on) => play(on ? 'on' : 'off', { gain: 0.5 }),
  // Sliders, tabs, chips and the results count-up. k: how far along, 0 to 1, which raises the pitch.
  tick: (k = 0.3) => play('tick', { gain: 0.3, rate: 0.85 + k * 0.5, gap: 0.035 }),
  // Pause opening and closing.
  open: () => play('pause', { gain: 0.8 }),
  close: () => play('resume', { gain: 0.7 }),
  // The screen wipe passing over.
  whoosh: () => play('wipe', { gain: 0.75, gap: 0.2 }),
  // The results card landing.
  slam: () => play('slam', { gain: 1.4, gap: 0.2 }),
  // Count-up finished.
  ding: () => play('ding', { gain: 0.6, gap: 0.2 }),
  // The results: 'win', 'finish' or 'out'.
  result: (kind, at = 0) => play(kind, { gain: 1, at, gap: 1 }),
  // The big messages in the race (callouts.js).
  callout: () => play('callout', { gain: 0.85, gap: 0.2 }),
  reward: (at = 0) => play('reward', { gain: 0.85, at, gap: 0.2 }),
  lap: () => play('lap', { gain: 0.9, gap: 0.2 }),
  fail: () => play('fail', { gain: 0.8, gap: 0.2 }),
  warn: () => play('warn', { gain: 0.8, gap: 0.6 }),
  // A card flicking in or landing: the race order, the driver talking, the notes at the top.
  card: (gain = 0.45, at = 0) => play('card', { gain, at, vary: 0.06, gap: 0.07 }),
  // The followed truck gains or loses a place. Lower beside OVERTAKE, which has a sound of its own.
  rankUp() {
    play('rankUp', { gain: justPlayed('reward', 0.6) ? 0.5 : 0.85, gap: 0.2 })
    play('card', { gain: 0.7, at: 0.42 })
  },
  rankDown: () => play('rankDown', { gain: 0.75, at: 0.06, gap: 0.2 }),
  // The nitro bar is full. A reward that filled it has said so already.
  full() {
    if (!justPlayed('reward', 0.9)) play('full', { gain: 0.55, gap: 1 })
  },
  // The start lights: each red, then green.
  light: (go) => play(go ? 'go' : 'count', { gain: go ? 1.1 : 0.9, always: true }),
  // The lobby: somebody takes a seat, or writes.
  join: () => play('join', { gain: 0.8, gap: 0.2 }),
  chat: () => play('chat', { gain: 0.6 }),
}

// Whether the player can see it: not with the HUD off, or in the crash and helicopter shots.
export function onScreen(el) {
  return el.checkVisibility?.({ opacityProperty: true, visibilityProperty: true }) ?? true
}

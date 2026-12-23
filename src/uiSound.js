// Interface sounds: hover, confirm, back, switches, ticks, the screen wipe and the results slam.
// All made here from oscillators and noise, nothing to load. Quiet by design: they sit under the game.
// Follows Sound, Master volume, Effects volume and Menu sounds in the settings.
import { settings } from './settings.js'

let ctx = null
let out = null
let noiseBuf = null
const lastAt = new Map()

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
    noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 0.5, ctx.sampleRate)
    const d = noiseBuf.getChannelData(0)
    for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1
  }
  if (ctx.state === 'suspended') ctx.resume()
}
window.addEventListener('pointerdown', wake, { capture: true })
window.addEventListener('keydown', wake, { capture: true })
window.addEventListener('padpress', wake)

function level() {
  if (!settings.sound || !settings.uiSounds) return 0
  return (settings.masterVolume / 100) * (settings.sfxVolume / 100) * 0.55
}

// At most one of a kind every `gap` seconds, so dragging a slider or sweeping the mouse doesn't buzz.
function ready(kind, gap) {
  if (!ctx || ctx.state !== 'running' || level() <= 0) return false
  const now = ctx.currentTime
  if (now - (lastAt.get(kind) ?? -1) < gap) return false
  lastAt.set(kind, now)
  return true
}

// One pitched blip: from one frequency to another, a fast attack and an exponential tail.
function tone({ type = 'triangle', from, to = from, at = 0, dur, gain }) {
  const t = ctx.currentTime + at
  const osc = ctx.createOscillator()
  const g = ctx.createGain()
  osc.type = type
  osc.frequency.setValueAtTime(from, t)
  osc.frequency.exponentialRampToValueAtTime(to, t + dur)
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(gain * level(), t + 0.006)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  osc.connect(g)
  g.connect(out)
  osc.start(t)
  osc.stop(t + dur + 0.02)
}

// Filtered noise, its band swept from one frequency to another.
function hiss({ from, to = from, q = 1.2, at = 0, dur, gain, attack = 0.01 }) {
  const t = ctx.currentTime + at
  const src = ctx.createBufferSource()
  src.buffer = noiseBuf
  src.loop = true
  const f = ctx.createBiquadFilter()
  f.type = 'bandpass'
  f.Q.value = q
  f.frequency.setValueAtTime(from, t)
  f.frequency.exponentialRampToValueAtTime(to, t + dur)
  const g = ctx.createGain()
  g.gain.setValueAtTime(0.0001, t)
  g.gain.exponentialRampToValueAtTime(gain * level(), t + attack)
  g.gain.exponentialRampToValueAtTime(0.0001, t + dur)
  src.connect(f)
  f.connect(g)
  g.connect(out)
  src.start(t)
  src.stop(t + dur + 0.02)
}

export const uiSound = {
  hover() {
    if (!ready('hover', 0.045)) return
    tone({ type: 'sine', from: 1650, to: 2100, dur: 0.05, gain: 0.07 })
  },
  // The main buttons: a bright pop with a click on top.
  confirm() {
    if (!ready('confirm', 0.05)) return
    tone({ from: 520, to: 1040, dur: 0.11, gain: 0.22 })
    tone({ type: 'sine', from: 1560, to: 2080, at: 0.04, dur: 0.12, gain: 0.1 })
    hiss({ from: 5000, dur: 0.03, gain: 0.1, attack: 0.002 })
  },
  // Second buttons and chips.
  select() {
    if (!ready('select', 0.04)) return
    tone({ from: 780, to: 1180, dur: 0.07, gain: 0.15 })
  },
  back() {
    if (!ready('back', 0.05)) return
    tone({ from: 760, to: 380, dur: 0.12, gain: 0.18 })
  },
  toggle(on) {
    if (!ready('toggle', 0.04)) return
    const [a, b] = on ? [660, 990] : [990, 590]
    tone({ type: 'square', from: a, dur: 0.05, gain: 0.05 })
    tone({ type: 'square', from: b, at: 0.055, dur: 0.07, gain: 0.05 })
  },
  // Sliders, tabs and the results count-up.
  tick() {
    if (!ready('tick', 0.035)) return
    tone({ type: 'square', from: 2400, dur: 0.018, gain: 0.035 })
  },
  // Pause opening and closing: a soft whomp down, or up.
  open() {
    if (!ready('open', 0.08)) return
    tone({ type: 'sine', from: 300, to: 140, dur: 0.22, gain: 0.25 })
    hiss({ from: 1800, to: 400, dur: 0.2, gain: 0.08 })
  },
  close() {
    if (!ready('close', 0.08)) return
    tone({ type: 'sine', from: 160, to: 320, dur: 0.16, gain: 0.2 })
    hiss({ from: 500, to: 2200, dur: 0.15, gain: 0.06 })
  },
  // The screen wipe passing over.
  whoosh() {
    if (!ready('whoosh', 0.2)) return
    hiss({ from: 300, to: 2600, q: 0.9, dur: 0.32, gain: 0.22, attack: 0.18 })
    hiss({ from: 2600, to: 500, q: 0.9, at: 0.3, dur: 0.45, gain: 0.16, attack: 0.04 })
  },
  // The results card landing.
  slam() {
    if (!ready('slam', 0.2)) return
    tone({ type: 'sine', from: 150, to: 48, dur: 0.32, gain: 0.5 })
    hiss({ from: 900, to: 200, q: 0.7, dur: 0.18, gain: 0.25, attack: 0.002 })
    tone({ from: 880, to: 1320, at: 0.06, dur: 0.18, gain: 0.08 })
  },
  // A big message arriving in the race (callouts.js): a short whoosh into a hit.
  callout() {
    if (!ready('callout', 0.2)) return
    hiss({ from: 500, to: 3200, q: 0.9, dur: 0.16, gain: 0.16, attack: 0.1 })
    tone({ type: 'sine', from: 190, to: 70, at: 0.13, dur: 0.2, gain: 0.34 })
    tone({ from: 740, to: 1110, at: 0.14, dur: 0.14, gain: 0.12 })
  },
  // WRONG WAY: two low buzzes.
  warn() {
    if (!ready('warn', 0.5)) return
    for (const at of [0, 0.22]) tone({ type: 'square', from: 330, to: 262, at, dur: 0.17, gain: 0.13 })
  },
  // Count-up finished: a small two-note sting.
  ding() {
    if (!ready('ding', 0.2)) return
    tone({ type: 'sine', from: 1320, dur: 0.25, gain: 0.14 })
    tone({ type: 'sine', from: 1980, at: 0.08, dur: 0.4, gain: 0.12 })
  },
}

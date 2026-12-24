// Dev page for the tire sounds (sounds.html): pick the ground, speed and slide without loading the game.
import { createTireVoice } from './tireSound.js'

const GROUNDS = { Sand: [1, 0, 0], Gravel: [0, 1, 0], Grass: [0, 0, 1], Asphalt: null }
const $ = (id) => document.getElementById(id)
const state = { ground: 'Sand', engine: false, playing: false }

// Four tires as the game describes them (truckVisuals.js). slide: 0..1.
export function tires(ground, speed, slide) {
  return [true, true, false, false].map((front) => ({
    front, grounded: true, paved: !GROUNDS[ground], ground: GROUNDS[ground] ?? [0, 1, 0],
    slip: front ? 3 + 0.26 * speed + 6 * slide : 4.5 + 8 * slide,
  }))
}

const load = async (ctx, url) => ctx.decodeAudioData(await (await fetch(url)).arrayBuffer())

// The engine, at the level juice.js plays it.
async function motorOf(ctx, out) {
  const source = ctx.createBufferSource()
  const gain = ctx.createGain()
  gain.gain.value = 0
  source.buffer = await load(ctx, '/sounds/engine-run.opus')
  source.loop = true
  source.connect(gain).connect(out)
  source.start()
  return (now, { engine }, speed) => {
    const pace = Math.min(1, speed / 34)
    gain.gain.setTargetAtTime(engine ? 2.2 + 4.05 * pace : 0, now, 0.08)
    source.playbackRate.setTargetAtTime(0.76 + 0.8 * pace, now, 0.08)
  }
}

// Renders seconds of one setting offline, for measuring.
globalThis.renderTires = async (setting, speed, slide, seconds = 4) => {
  const ctx = new OfflineAudioContext(2, 48000 * seconds, 48000)
  const voice = createTireVoice(ctx)
  voice.out.connect(ctx.destination)
  const motor = await motorOf(ctx, ctx.destination)
  voice.update(0, tires(setting.ground, speed, slide), speed, setting.tires === false ? 0 : 1, 0)
  motor(0, setting, speed)
  return ctx.startRendering()
}

let live = null
async function start() {
  const ctx = new AudioContext()
  const master = ctx.createGain()
  master.gain.value = 0.3
  master.connect(ctx.destination)
  const voice = createTireVoice(ctx)
  voice.out.connect(master)
  live = { ctx, voice, motor: await motorOf(ctx, master) }
  apply()
}

function apply() {
  const kmh = Number($('speed').value)
  const slide = Number($('slide').value) / 100
  $('speedOut').textContent = `${kmh} km/h`
  $('slideOut').textContent = `${Math.round(slide * 100)}%`
  for (const button of document.querySelectorAll('[data-key]')) {
    button.setAttribute('aria-pressed', String(state[button.dataset.key] === button.textContent))
  }
  $('engine').setAttribute('aria-pressed', String(state.engine))
  $('play').setAttribute('aria-pressed', String(state.playing))
  $('play').textContent = state.playing ? 'Stop' : 'Play'
  if (!live) return
  const now = live.ctx.currentTime
  live.voice.update(now, tires(state.ground, kmh / 3.6, slide), kmh / 3.6, 1, 0)
  live.motor(now, state, kmh / 3.6)
}

function choices(id, key, names) {
  for (const name of names) {
    const button = document.createElement('button')
    button.dataset.key = key
    button.textContent = name
    button.addEventListener('click', () => { state[key] = name; apply() })
    $(id).append(button)
  }
}
choices('ground', 'ground', Object.keys(GROUNDS))
$('speed').addEventListener('input', apply)
$('slide').addEventListener('input', apply)
$('engine').addEventListener('click', () => { state.engine = !state.engine; apply() })
$('play').addEventListener('click', () => {
  state.playing = !state.playing
  if (!live) start()
  else if (state.playing) live.ctx.resume()
  else live.ctx.suspend()
  apply()
})
apply()

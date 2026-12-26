// The rivals' voices, the player's own driver's and Buzz's in the TV helicopter, over a helmet radio, with a speech bubble over whoever is
// talking. The lines are in voiceLines.js, when they speak is decided in talkCues.js, and the radio is radio.js.
import { LAP_COUNT } from '../ai.js'
import { assetUrl } from '../assetUrl.js'
import { CREAM, css, YELLOW } from '../palette.js'
import { MAP_INTRO } from '../race.js'
import { createRadio, CUT, fadeOut } from '../radio.js'
import { settings } from '../settings.js'
import { keepPitch, outputFor } from '../slowmoAudio.js'
import { TAG_UP, talkSpot } from '../tagSpot.js'
import { TRACK_LENGTH } from '../track.js'
import { game } from './state.js'
import { createTalkCues } from './talkCues.js'
import { CUES, FILES } from './voiceLines.js'

// How much helmet radio: 0 is the clean recording, 1 is barely readable. Try it in the console with
// __baja.talk.radio(0.4), then __baja.talk.say('vega_hit_3').
const RADIO = 0.6
// Puts talk in front of the engines and the song. As loud as the first four lines were before the radio.
const TALK_LEVEL = 1.15
// From the click of the button to the first word (s).
const KEY_DOWN = 0.09
// The bubble stays this long after the last word (s), for its way out.
const LEAVE = 0.25
// Over the helicopter's root (m).
const HELI_UP = 2.5
// Files fetched at once, so that they never hold up anything the race needs.
const FETCHES = 3
// Who the player is.
const PLAYER = 'Nico'
// How long a hit counts as just now (s).
const JUST = 1

export function createRivalTalk({ race, car, rivals, life, heli, hens, beachBalls }) {
  let ctx = null
  let radio = null
  let strength = RADIO
  let playing = null
  let clock = 0
  let asked = false
  const raw = new Map()

  // The first race asks for the files, not the menu. Kept packed, as all of them unpacked take 40 MB.
  function load() {
    asked = true
    game.hud.loadDrivers()
    const left = [...FILES]
    const next = async () => {
      for (let file = left.shift(); file; file = left.shift()) {
        try {
          const r = await fetch(assetUrl(`/sounds/voices/${file}.m4a`))
          if (!r.ok) throw new Error(r.status)
          raw.set(file, await r.arrayBuffer())
        } catch (error) {
          console.warn(`Voice line ${file} did not load`, error)
        }
      }
    }
    for (let i = 0; i < FETCHES; i++) next()
  }

  function wake() {
    if (ctx) return
    const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!Ctor) return
    ctx = new Ctor()
    radio = createRadio(ctx, strength)
    radio.output.connect(outputFor(ctx, 'radio'))
  }

  function stop() {
    if (!playing) return
    if (playing.source && playing.talking) {
      fadeOut(ctx, playing.gain.gain)
      playing.source.stop(ctx.currentTime + CUT)
    }
    playing.key?.cut()
    playing = null
  }

  function say(line) {
    const data = raw.get(line.file)
    if (!data || !ctx || ctx.state !== 'running' || !settings.sound || !settings.rivalVoices || !settings.voiceVolume) return false
    stop()
    const mine = { who: line.who, mood: line.mood, file: line.file, talking: true, left: LEAVE, source: null, gain: null, key: null }
    playing = mine
    ctx.decodeAudioData(data.slice(0)).then((buffer) => {
      if (playing !== mine) return
      const source = keepPitch(ctx.createBufferSource())
      source.buffer = buffer
      const gain = ctx.createGain()
      gain.gain.value = line.level
      source.connect(gain).connect(radio.input)
      mine.key = radio.open()
      mine.source = source
      mine.gain = gain
      source.onended = () => {
        mine.talking = false
        if (playing === mine) mine.key.close()
        gain.disconnect()
      }
      source.start(ctx.currentTime + KEY_DOWN)
    }).catch(() => { mine.talking = false })
    return true
  }

  const cues = createTalkCues(CUES, say)
  // Her number among the trucks: the player's is 0.
  const vegaTruck = rivals.list.findIndex((r) => r.spec.name === 'Vega') + 1
  const truckOf = new Map(life.trucks.map((t) => [t.source, t]))
  const justHit = (health, kind) => !!health.last[kind] && health.clock - health.last[kind].at < JUST

  function rivalNow(r) {
    const { health, lane } = truckOf.get(r)
    return {
      name: r.spec.name,
      progress: r.racer.progress.value,
      finished: r.racer.finished,
      health: health.health,
      hitWall: justHit(health, 'wall'),
      hitTruck: justHit(health, 'truck'),
      pitting: lane.on,
    }
  }

  function phaseNow() {
    if (game.autoRace) return null
    // Skipping goes straight to the lights: he stops, and nobody answers him.
    if (race.phase === 'countdown') return race.skipped ? null : 'intro'
    if (race.out) return 'out'
    return race.phase === 'racing' || race.phase === 'finished' ? race.phase : null
  }

  return {
    // For the console in dev: plays a line now, by its file name.
    say(file) {
      wake()
      const line = Object.values(CUES).flatMap((c) => (Array.isArray(c) ? c : Object.values(c).flat()))
        .flatMap((c) => c.lines ?? c).find((l) => l.file === file)
      return !!line && say(line)
    },
    radio(next) {
      strength = next
      radio?.set(next)
    },
    get playing() { return playing?.file ?? null },
    // Every frame of a race without friends, once the camera has its place. `bare`: a shot no card may lie over; whoever
    // talks is only heard.
    update(dt, camera, bare = false) {
      const on = settings.rivalVoices
      if (on && !asked && race.phase !== 'menu') load()
      const phase = phaseNow()
      // Switched off, the cues below still run, so that switching it on mid-race doesn't start with old news.
      if (!phase || !on) stop()
      else wake()
      if (ctx) {
        const level = settings.sound ? (settings.voiceVolume / 100) * TALK_LEVEL : 0
        if (radio.output.gain.value !== level) radio.output.gain.value = level
        if (game.paused && ctx.state === 'running') ctx.suspend().catch(() => {})
        else if (!game.paused && ctx.state === 'suspended') ctx.resume().catch(() => {})
      }
      if (!game.paused) {
        clock += dt
        cues({
          phase,
          time: clock,
          introTime: MAP_INTRO - race.intro + (race.intro > 0 ? 0 : 5 - race.countdown),
          raceTime: race.raceTime,
          progress: car.progress.value,
          lapsLeft: LAP_COUNT + 1 - race.lap,
          lapShare: car.progress.value / TRACK_LENGTH - (race.lap - 1),
          rivals: phase ? rivals.running().map(rivalNow) : [],
          player: PLAYER,
          outs: life.trucks.filter((t) => t.source.out).map((t) => (t.isPlayer ? PLAYER : t.source.spec.name)),
          talking: !!playing?.talking,
          bumped: life.player.bumped,
          slides: car.slides,
          slideTime: car.slideTime,
          hens: hens.closePasses,
          ballHard: beachBalls.hits.hard,
          ballSoft: beachBalls.hits.soft,
          ballHers: beachBalls.hits.by[vegaTruck] ?? 0,
          wet: !!car.wet,
          stopped: life.player.pit.on,
          burning: life.player.health.burning,
        })
      }
      game.talking = !!playing?.talking
      if (playing && !playing.talking && (playing.left -= dt) <= 0) playing = null
      if (!playing || bare) {
        game.hud.setTalker(null)
        return game.hud.setNametags(null)
      }
      const rival = rivals.list.find((r) => r.spec.name === playing.who)
      const mine = playing.who === PLAYER
      const paint = css(rival?.spec.color ?? (mine ? car.paint ?? YELLOW : CREAM))
      game.hud.setTalker({ name: playing.who, mood: playing.mood, paint })
      const root = rival?.model ?? (mine ? car.model : heli.root)
      // The opening stays a clean picture: his card says enough.
      const seen = root.visible && phase !== 'intro'
      camera.updateMatrixWorld()
      const spot = seen && talkSpot(camera, root.position, root === heli.root ? HELI_UP : TAG_UP)
      game.hud.setNametags(spot ? [{ ...spot, name: '', talking: playing.talking, paint }] : null)
    },
  }
}

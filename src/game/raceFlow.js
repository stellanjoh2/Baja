// Starting, restarting and leaving a race, the menu buttons, and the race readout.
import { observe, resetProgress, startRacer } from '../ai.js'
import { begin, countdownLabel, formatTime, skipIntro, startLights } from '../race.js'
import { PLAYER_SLOT } from '../rivals.js'
import { CENTERLINE, gridPose, nearestOnTrack, START_POINTS } from '../track.js'
import { settings } from '../settings.js'
import { startCam } from './applySettings.js'
import { actions, cycleCamera } from './input.js'
import { game, REPLAY_CAMS, REPLAY_LABELS, setPaused } from './state.js'

const MAP_LINE = [...CENTERLINE, CENTERLINE[0]]

function ordinal(n) {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'
  return `${n}${tail}`
}

export function createRaceFlow({ race, car, rivals, props, juice, intro, crashCam, sim, backend }) {
  const { model, body, vehicle, nitro, forward } = car
  const playerRacer = car.racer
  const playerView = car.view
  const playerProgress = car.progress
  const { fences, heli, drone } = props
  const { endCrash } = crashCam
  const { respawn, resetCar } = sim
  let lastStartLabel = ''

  function startRace(asAuto = false) {
    endCrash()
    game.autoRace = asAuto
    game.replayCam = 0
    game.replayCamT = 0
    game.hud.setMenuVisible(false)
    game.hud.setFinished(null)
    car.startPoint = START_POINTS[game.hud.startIndex()] ?? null
    const grid = gridPose(PLAYER_SLOT, car.startPoint?.s)
    begin(race, car.startPoint ? nearestOnTrack(grid.x, grid.z).s : null)
    respawn(null, grid)
    rivals.reset(car.startPoint)
    fences.reset()
    nitro.amount = 1
    nitro.active = false
    car.finishPlace = 0
    resetProgress(playerProgress, observe(body, vehicle, playerView).s, !!car.startPoint)
    if (!game.autoRace) {
      game.playCam = startCam()
      game.cameraSnap = true
    }
    if (game.autoRace) {
      game.cameraHigh = true
      startRacer(playerRacer, grid, !!car.startPoint)
      playerRacer.input.padName = 'Auto-race'
    }
    intro.arm()
    // Race intro flight off in the settings: straight to the grid, as if W had been pressed.
    if (!settings.intro) skipIntro(race)
    heli.reset(playerProgress.value || 0)
    drone.reset()
    juice.engineStart()
  }
  // Starting, restarting and leaving go through the screen wipe (hud.js transition), which hides the cut.
  const wipeTo = (fn) => game.hud.transition(fn)
  game.hud.onPlay(() => wipeTo(() => startRace(false)))
  game.hud.onAuto(() => wipeTo(() => startRace(true)))
  game.hud.onAgain(() => wipeTo(() => startRace(game.autoRace)))
  game.hud.onResume(() => setPaused(false))
  game.hud.onResetCar(() => {
    endCrash()
    resetCar('Reset')
    setPaused(false)
  })
  game.hud.onRestart(() => wipeTo(() => {
    const again = game.autoRace
    race.phase = 'menu'
    startRace(again)
    setPaused(false)
  }))
  function returnToMenu() {
    endCrash()
    game.autoRace = false
    race.phase = 'menu'
    intro.disarm()
    lastStartLabel = ''
    car.finishPlace = 0
    nitro.amount = 1
    nitro.active = false
    game.hud.setFinished(null)
    game.hud.setMenuVisible(true)
    setPaused(false)
    respawn(null, gridPose(PLAYER_SLOT))
    rivals.reset()
    fences.reset()
    resetProgress(playerProgress, observe(body, vehicle, playerView).s)
    heli.reset(playerProgress.value || 0)
    drone.reset()
    juice.stopMusic()
  }
  game.hud.onMenu(() => wipeTo(returnToMenu))
  actions.startFromMenu = () => {
    if (race.phase !== 'menu') return
    wipeTo(() => {
      if (race.phase === 'menu') startRace(false)
    })
  }
  actions.skipRaceIntro = () => skipIntro(race)
  game.hud.setMenuVisible(true)
  // Touch buttons: pause, the next camera, and GAS skips the intro flight as W does.
  game.hud.touch.on('pause', () => setPaused(true))
  game.hud.touch.on('camera', cycleCamera)
  game.hud.touch.on('gas', () => actions.skipRaceIntro?.())

  function updateReadout({ hudFree, replayLive }) {
    const pad = car.input.padName ? `Controller: ${car.input.padName}` : 'No controller — click the page, then press a button'
    const air = car.grounded === 0 ? 'In the air' : `${car.grounded}/4 wheels down`
    const replayLabel = REPLAY_LABELS[REPLAY_CAMS[game.replayCam]]
    const view = hudFree
      ? 'freecam (WASD QE, shift fast)'
      : game.autoRace && replayLive
        ? `auto · ${replayLabel} · C next`
        : game.autoRace
          ? 'auto-race'
          : `${['race camera', 'close camera', 'fps', 'top down'][game.playCam]} · C next`
    const lookHint = document.pointerLockElement ? '' : ' · click to look around'
    const placeHint = import.meta.env.DEV ? ' · M move' : ''
    const note = performance.now() < car.resetNoteUntil ? `\n${car.resetNote}` : ''
    // Players see only messages meant for them (a reset); the full readout is for developers.
    if (!hudFree) game.hud.setStatus(import.meta.env.DEV ? `${pad}\n${air} · ${view} · ${backend}${lookHint}${placeHint}${note}` : note.trim())
    const startLabel = countdownLabel(race)
    if (startLabel !== lastStartLabel) {
      if (startLabel) juice.beep(startLabel === 'GO')
      if (startLabel === 'GO') {
        juice.startMusic()
        juice.startLine()
      }
      lastStartLabel = startLabel
    }
    game.hud.setRace({
      phase: race.phase,
      countdownLabel: startLabel,
      lights: startLights(race),
      lap: `LAP ${race.lap} / 3`,
      raceTime: formatTime(race.raceTime),
      lapTime: formatTime(race.lapTime),
      bestText: formatTime(race.bestLap),
      position: `${ordinal(race.phase === 'finished' ? car.finishPlace : rivals.placeOf(playerProgress.value))} / ${rivals.list.length + 1}`,
    })
    game.hud.setMinimap(MAP_LINE, model.position.x, model.position.z, Math.atan2(forward.x, forward.z), rivals.markers())
    if (race.phase === 'finished') {
      game.hud.setFinished(
        formatTime(race.raceTime),
        `${ordinal(car.finishPlace)} place · ${race.improved ? 'New best lap' : `Best ${formatTime(race.bestLap)}`}`,
      )
    }
  }

  return { updateReadout }
}

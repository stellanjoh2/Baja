// Starting, restarting and leaving a race, the menu buttons, and the race readout.
import { observe, resetProgress, startRacer } from '../ai.js'
import { begin, canSkipIntro, countdownLabel, formatTime, skipIntro, startLights } from '../race.js'
import { PLAYER_SLOT } from '../rivals.js'
import { CENTERLINE, gridPose, nearestOnTrack, START_POINTS } from '../track.js'
import { settings } from '../settings.js'
import { uiSound } from '../uiSound.js'
import { actions, cycleCamera, skipKey, watchKeys } from './input.js'
import { REWARD, rewardNitro } from './nitroReward.js'
import { createRaceCallouts } from './raceCallouts.js'
import { leads } from './spectate.js'
import { game, replayLabel, setPaused } from './state.js'

const MAP_LINE = [...CENTERLINE, CENTERLINE[0]]

function ordinal(n) {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'
  return `${n}${tail}`
}

export function createRaceFlow({ race, car, rivals, props, juice, intro, crashCam, sim, life, dramaCam, victoryCam, spectate }) {
  const { model, body, vehicle, nitro, forward } = car
  const playerRacer = car.racer
  const playerView = car.view
  const playerProgress = car.progress
  const { fences, looseCacti, beachBalls, cones, startBarriers, heli, drone } = props
  const { endCrash } = crashCam
  const { respawn, resetCar } = sim
  let lastStartLabel = ''
  // A pass is worth a sip of nitro, half of what STUCK IT gives (simulate.js).
  const updateCallouts = createRaceCallouts(game.hud, () => rewardNitro(car, REWARD.overtake))

  // The race order for the HUD's cards (ranks.js), leader first. The player stands among the rivals as one of them.
  const player = {
    racer: {
      progress: playerProgress,
      get finished() { return race.phase === 'finished' && !race.out },
      get finishTime() { return race.raceTime },
    },
    get out() { return !!race.out },
  }
  // Who is out, the first one first: the last to go stands above the ones before.
  const gone = []
  const ahead = (a, b) => {
    if (a.out && b.out) return gone.indexOf(b) - gone.indexOf(a)
    if (a.out || b.out) return a.out ? 1 : -1
    return leads(a, b) ? -1 : leads(b, a) ? 1 : 0
  }
  function raceOrder(watching) {
    const all = [player, ...rivals.list]
    for (let i = gone.length - 1; i >= 0; i--) if (!gone[i].out) gone.splice(i, 1)
    for (const r of all) if (r.out && !gone.includes(r)) gone.push(r)
    return all.sort(ahead).map((r) => ({
      id: r === player ? 'player' : r.spec.name,
      paint: r === player ? car.paint : r.paint ?? r.spec.color,
      focus: r === (watching ?? player),
      out: !!r.out,
    }))
  }

  // slot: the player's place on the grid in a race against a friend; left out, the plain race.
  // level: how the AI trucks drive there, the host's difficulty.
  function startRace(asAuto = false, slot = null, level = 'hard') {
    endCrash()
    spectate.stop()
    dramaCam.stop()
    victoryCam.stop()
    life.reset()
    game.autoRace = asAuto
    if (!game.replayPicked) game.replayCam = 0
    game.replayCamT = 0
    game.hud.setMenuVisible(false)
    game.hud.setFinished(null)
    const online = slot != null
    if (!online) life.player.health.health = game.hud.startHealth()
    car.slot = slot ?? PLAYER_SLOT
    car.startPoint = online ? null : START_POINTS[game.hud.startIndex()] ?? null
    const grid = gridPose(car.slot, car.startPoint?.s)
    begin(race, car.startPoint ? nearestOnTrack(grid.x, grid.z).s : null)
    respawn(null, grid)
    // Auto-race always shows the rivals as on PRO.
    rivals.reset(car.startPoint, online ? level : asAuto ? 'hard' : game.hud.difficulty())
    fences.reset()
    looseCacti.reset()
    beachBalls.reset()
    cones.reset()
    startBarriers.reset()
    nitro.amount = 1
    nitro.active = false
    car.finishPlace = 0
    resetProgress(playerProgress, observe(body, vehicle, playerView).s, !!car.startPoint)
    // game.playCam stays as it is: the Starting camera setting, or what the player last chose with C.
    if (!game.autoRace) game.cameraSnap = true
    if (game.autoRace) {
      game.cameraHigh = true
      startRacer(playerRacer, grid, !!car.startPoint)
      playerRacer.input.padName = 'Auto-race'
    }
    intro.arm()
    // Race intro flight off in the settings: straight to the grid, as if it had been skipped.
    if (!settings.intro) skipIntro(race)
    // Online the start is a moment both players share (net/friendRace.js), so there is no flight to wait for.
    if (online) race.intro = 0
    heli.reset(playerProgress.value || 0)
    drone.reset()
    // A song still playing from the last race fades out here, so GO starts it from the top again.
    juice.stopMusic()
    juice.engineStart()
  }
  // Starting, restarting and leaving go through the screen wipe (hud.js transition), which hides the cut.
  const wipeTo = (fn) => game.hud.transition(fn)
  game.hud.onPlay(() => wipeTo(() => startRace(false)))
  game.hud.onAuto(() => wipeTo(() => startRace(true)))
  function backToLobby() {
    race.phase = 'menu'
    returnToMenu()
    game.online.openLobby()
  }
  game.hud.onAgain(() => wipeTo(() => (game.online ? backToLobby() : startRace(game.autoRace))))
  // After the player's truck blew up: the rest of the race, from behind the others.
  game.hud.onSpectate(() => {
    if (!spectate.canStart()) return
    game.hud.setFinished(null)
    spectate.start()
  })
  game.hud.onWatch(spectate.step)
  actions.watch = spectate.step
  game.hud.onResume(() => setPaused(false))
  game.hud.onResetCar(() => {
    endCrash()
    // A wreck stays where it is.
    if (!life.holds(0)) resetCar('Reset')
    setPaused(false)
  })
  game.hud.onRestart(() => wipeTo(() => {
    if (game.online) return
    const again = game.autoRace
    race.phase = 'menu'
    startRace(again)
    setPaused(false)
  }))
  function returnToMenu() {
    endCrash()
    spectate.stop()
    dramaCam.stop()
    victoryCam.stop()
    life.reset()
    game.autoRace = false
    game.replayPicked = false
    race.phase = 'menu'
    intro.disarm()
    lastStartLabel = ''
    car.finishPlace = 0
    nitro.amount = 1
    nitro.active = false
    game.hud.setFinished(null)
    game.hud.setMenuVisible(true)
    setPaused(false)
    respawn(null, gridPose(car.slot))
    rivals.reset()
    fences.reset()
    looseCacti.reset()
    beachBalls.reset()
    cones.reset()
    startBarriers.reset()
    resetProgress(playerProgress, observe(body, vehicle, playerView).s)
    heli.reset(playerProgress.value || 0)
    drone.reset()
    juice.stopMusic()
  }
  game.hud.onMenu(() => wipeTo(() => (game.online ? backToLobby() : returnToMenu())))
  actions.startFromMenu = () => {
    // On the FRIEND RACE page the gas must not start a race alone.
    if (race.phase !== 'menu' || game.online || game.hud.friendsOpen()) return
    wipeTo(() => {
      if (race.phase === 'menu') startRace(false)
    })
  }
  actions.skipRaceIntro = () => {
    if (!game.online && skipIntro(race)) uiSound.select()
  }
  game.hud.setMenuVisible(true)
  // Touch: pause, the next camera, and GAS or a tap on an upright phone skips the intro flight as Space does.
  game.hud.touch.on('pause', () => setPaused(true))
  game.hud.touch.on('camera', cycleCamera)
  game.hud.touch.on('gas', () => actions.skipRaceIntro?.())

  // aerial: auto-race is on the helicopter or the drone, which show no HUD.
  function updateReadout({ hudFree, aerial = false }) {
    // Only messages meant for the player, such as a reset.
    if (!hudFree) game.hud.setStatus(performance.now() < car.resetNoteUntil ? car.resetNote : game.online?.note(performance.now()) ?? '')
    game.hud.setSkip(!game.online && canSkipIntro(race) ? `${skipKey()} TO SKIP` : '')
    const startLabel = countdownLabel(race)
    if (startLabel !== lastStartLabel) {
      // Two local windows share one pair of speakers; skip the start-light tones there.
      if (startLabel && !game.online?.local) uiSound.light(startLabel === 'GO')
      if (startLabel === 'GO') {
        juice.startMusic()
        juice.startLine()
      }
      lastStartLabel = startLabel
    }
    updateCallouts({ race, view: playerView, progress: playerProgress.value, rivals: rivals.running(), autoRace: game.autoRace, prompt: life.prompt() })
    // The friend's finish time can arrive after this player's own.
    if (game.online && race.phase === 'finished' && !race.out) car.finishPlace = game.online.place()
    const { watching } = game
    game.hud.setRace({
      phase: race.phase,
      countdownLabel: startLabel,
      lights: startLights(race),
      raceTime: formatTime(race.raceTime),
      lapTime: formatTime(race.lapTime),
      bestText: formatTime(race.bestLap),
      camera: game.autoRace && !watching ? replayLabel() : '',
      aerial,
      order: race.phase === 'racing' || race.phase === 'finished' ? raceOrder(watching) : null,
    })
    const onMap = watching ?? car
    const facing = watching?.heading ?? forward
    const paint = watching ? watching.paint ?? watching.spec.color : car.paint
    game.hud.setMinimap(MAP_LINE, onMap.model.position.x, onMap.model.position.z, Math.atan2(facing.x, facing.z), rivals.markers(watching), paint)
    game.hud.setWatching(spectate.live ? { name: life.nameOfRival(watching), paint, keys: watchKeys() } : null)
    if (race.out) {
      if (spectate.live) game.hud.setFinished(null)
      else if (dramaCam.cardReady()) {
        const winner = watching && spectate.winner()
        const sub = winner ? `${life.nameOfRival(winner)} won` : `Lap ${race.lap} / 3 · ${formatTime(race.outTime)}`
        game.hud.setFinished('ELIMINATED', sub, life.nameOf(life.player).toUpperCase(), true, !watching && spectate.canStart())
      }
    } else if (race.phase === 'finished' && victoryCam.cardReady()) {
      // A whole race driven: an upright phone needs no more labels on its controls.
      if (!game.autoRace) game.hud.touch.setLearned(true)
      game.hud.setFinished(
        formatTime(race.raceTime),
        race.improved ? 'New best lap' : `Best lap ${formatTime(race.bestLap)}`,
        car.finishPlace === 1 ? 'YOU WON' : `YOU CAME ${ordinal(car.finishPlace).toUpperCase()}`,
      )
    }
  }

  return { updateReadout, startOnline: (slot, level) => startRace(false, slot, level) }
}

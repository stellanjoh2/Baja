// Starts the game: builds everything in order, then runs the frame loop. The parts are in game/ and cameras/.
import './assetUrl.js'
import * as THREE from 'three/webgpu'
import RAPIER from '@dimforge/rapier3d-compat'
import { createCuriousFish } from './curiousFish.js'
import { createLook } from './grade.js'
import { createHud } from './hud.js'
import { createJuice } from './juice.js'
import { createPhotoMode } from './photoMode.js'
import { createPlacer } from './placer.js'
import { createGridInLens } from './gridInLens.js'
import { createPuddles } from './puddles.js'
import { createPuddleSplash } from './puddleSplash.js'
import { preloadAssets, releasePreload } from './preload.js'
import { createRace } from './race.js'
import { PLAYER_SLOT } from './rivals.js'
import { gridPose, START_POINTS } from './track.js'
import { settings } from './settings.js'
import { createSkidmarks } from './skidmarks.js'
import { createTrailerPass } from './cameras/trailerPass.js'
import { createTuner } from './tuner.js'
import { createVfxPage } from './vfxPanel.js'
import { connectReward } from './game/nitroReward.js'
import { actions, keys, readInput } from './game/input.js'
import { game, PLAY_CAMS, REPLAY_CAMS, setPaused } from './game/state.js'
import { clamp } from './track/math.js'
import { createChase } from './cameras/chase.js'
import { createCrashCam } from './cameras/crash.js'
import { createDramaCam } from './cameras/drama.js'
import { createFpsCam } from './cameras/fps.js'
import { createIntro } from './cameras/intro.js'
import { createMenuCam } from './cameras/menu.js'
import { createReplay } from './cameras/replay.js'
import { createSinkCam } from './cameras/sink.js'
import { createVictoryCam } from './cameras/victory.js'
import { createFreeCam, createTopCam } from './cameras/views.js'
import { connectSettings } from './game/applySettings.js'
import { createContacts } from './game/contacts.js'
import { createDebugView } from './game/debugView.js'
import { createFire } from './fire/index.js'
import { createHudMotion } from './game/hudMotion.js'
import { hideLoading, showCompiled, showLoadError, showLoading, showProgress } from './game/loading.js'
import { buildProps } from './game/props.js'
import { createDriveLog, RECORD_RACES } from './driveLog.js'
import { createRaceFlow } from './game/raceFlow.js'
import { createRivalTalk } from './game/rivalTalk.js'
import { createRenderer, fallBackToWebGL } from './game/renderer.js'
import { createFriendRace, friendRaceWanted } from './net/friendRace.js'
import { createTruckLife } from './game/truckLife.js'
import { createLampFlares } from './lampFlares.js'
import { createNitroWave } from './nitroWave.js'
import { SUNK_FLARES } from './lampShafts.js'
import { createSimulation } from './game/simulate.js'
import { createSpectate } from './game/spectate.js'
import { createSinking, floorAt, seaAt } from './game/sinking.js'
import { createSky } from './game/sky.js'
import { createTrucks } from './game/trucks.js'
import { createTruckVisuals } from './game/truckVisuals.js'
import { warmPipelines } from './game/warmup.js'
import { skipSoftBodyUpkeep } from './physicsUpkeep.js'
import { createStillScenery } from './stillScenery.js'

async function main() {
  preloadAssets(showProgress)
  showLoading('Starting physics')
  await RAPIER.init()
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })
  skipSoftBodyUpkeep(world)

  const { renderer, fitRenderer, lost } = await createRenderer()
  const scene = new THREE.Scene()
  scene.fog = new THREE.Fog(0xd5c2a4, 90, 240)
  const debug = createDebugView({
    renderer,
    scene,
    getCamera: () => camera,
    onView: () => {
      // Wireframe and unlit are raw: no tone mapping here, and no post chain in the frame loop.
      renderer.toneMapping = debug.raw ? THREE.NoToneMapping : THREE.ACESFilmicToneMapping
      applyLook(tuner.settings)
      grade?.invalidate()
    },
  })
  showLoading('Loading sky')
  const sky = await createSky({ renderer, scene, debug })
  const { camera, flareDir, skyAt, applyLook } = sky

  const juice = createJuice(scene)
  sky.made.juice = juice
  const tuner = createTuner(applyLook, {
    onClose: () => game.photo?.exit(),
    keepOpen: () => game.photo?.on,
    onStow: (stowed) => game.photo?.setStowed(stowed),
  })
  applyLook(tuner.settings)
  const grade = createLook(renderer, scene, camera, tuner.settings)
  sky.made.grade = grade
  connectReward({ portal: grade.portal, juice })
  // Dev only: lets profiling tools read renderer.info and walk the scene. Stripped from builds.
  if (import.meta.env.DEV) globalThis.__baja = { renderer, scene, camera, world, grade, skyAt, race: () => race }
  const props = await buildProps({ world, scene, camera, sky, juice, refreshLook: () => applyLook(tuner.settings) })

  showLoading('Loading truck')
  const { car, rivals, racers, truckBodies, driverHeads } = await createTrucks({ world, scene, sky, tuner })
  const { model, forward } = car
  const puddles = createPuddles(scene, { renderer, sun: sky.sun, sunDir: flareDir, skyAt })
  const gridInLens = createGridInLens({ renderer, scene, sun: sky.sun, heli: props.heli })
  puddles.tagForMirror(racers.map((r) => r.model))
  sky.made.lampFlares = createLampFlares(scene, [car.truck, ...rivals.list.map((r) => r.rig)])
  applyLook(tuner.settings)
  const race = createRace()
  game.hud = createHud(START_POINTS.map((p) => p.name))

  const canvas = renderer.domElement
  const freeCam = createFreeCam({ camera, canvas })
  const topCam = createTopCam({ car, camera })
  const chase = createChase({ race, car, camera, canvas, freeCam })
  const intro = createIntro({ race, car, rivals, camera })
  const menuCam = createMenuCam({ camera, heli: props.heli })
  if (import.meta.env.DEV) globalThis.__baja.menuCam = menuCam
  const fpsCam = createFpsCam({ car, racers, camera })
  const replay = createReplay({ race, car, crowd: props.crowd, heli: props.heli, drone: props.drone, camera })
  const trailerPass = createTrailerPass({ race, car, camera, heli: props.heli })
  const crashCam = createCrashCam({ race, car, rivals, truckBodies, crowd: props.crowd, heli: props.heli, camera })
  const fish = await createCuriousFish(scene, { floorAt, seaAt })
  const sinkCam = createSinkCam({ scene, car, camera, sky, grade, juice, heli: props.heli, fish, controls: () => (game.autoRace ? null : readInput()) })
  const sinking = createSinking({
    body: car.body,
    // A truck about to blow up does so on the surface instead.
    canSink: () => settings.crashCam && !life.doomed(),
    viewSide: () => sinkCam.side,
    pace: sinkCam.scale,
    onSplash(...hit) {
      sinkCam.hit(...hit)
      life.hitWater()
    },
    onSink() {
      crashCam.endCrash()
      sinkCam.start()
    },
  })
  rivals.connectWater(sinkCam.rivalHit)
  const hudMotion = createHudMotion({ car, landCam: chase.landCam })
  const dramaCam = createDramaCam({ world, car, camera, heli: props.heli })
  const victoryCam = createVictoryCam({ world, race, car, crowd: props.crowd, heli: props.heli, plane: props.plane, balloons: props.balloons, camera })
  const life = createTruckLife({
    world, scene, race, car, rivals, truckBodies, props, juice, chase, sinking,
    fire: createFire(scene),
    onCinema(name, truck) {
      crashCam.endCrash()
      dramaCam.start(name, truck)
    },
  })
  rivals.connectLife(life)
  const contacts = createContacts({ world, car, truckBodies, juice, chase, fpsCam, hudMotion, report: life.report })
  const skidmarks = createSkidmarks(scene, 1 + rivals.list.length)
  const puddleSplash = createPuddleSplash(scene, { trucks: 1 + rivals.list.length, puddles, juice })
  const nitroWave = createNitroWave(scene, [car.truck, ...rivals.list.map((r) => r.rig)])
  const visuals = createTruckVisuals({ car, race, rivals, racers, driverHeads, camera, juice, props, skidmarks, puddleSplash, nitroWave })
  const sim = createSimulation({ world, race, car, rivals, truckBodies, props, juice, chase, crashCam, contacts, visuals, sinking, life })
  if (import.meta.env.DEV) Object.assign(globalThis.__baja, { car, rivals, skidmarks, puddles, puddleSplash, sinking, sinkCam, fish, life, dramaCam, victoryCam, nitroWave })
  const spectate = createSpectate({ race, rivals, life, chase, dramaCam })
  if (import.meta.env.DEV) globalThis.__baja.spectate = spectate
  const talk = createRivalTalk({ race, car, rivals, life, heli: props.heli, hens: props.hens, beachBalls: props.beachBalls })
  if (import.meta.env.DEV) globalThis.__baja.talk = talk
  const flow = createRaceFlow({ race, car, rivals, props, juice, intro, crashCam, sim, life, dramaCam, victoryCam, spectate })

  const driveLog = import.meta.env.DEV && RECORD_RACES ? createDriveLog({ race, car, rivals, life, game }) : null

  let still = null
  const placer = import.meta.env.DEV
    ? createPlacer(scene, camera, renderer.domElement, (on) => {
      if (on) still?.thaw()
      else still?.freeze()
      game.placeMode = on
      setPaused(on, true)
      if (on) {
        if (document.pointerLockElement) document.exitPointerLock()
      } else {
        game.cameraSnap = true
      }
    })
    : null
  const fitView = () => {
    const { w, h } = game.photo?.frame() ?? { w: innerWidth, h: innerHeight }
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    fitRenderer()
  }
  // What the game was doing when photo mode froze it.
  let beforePhoto = null
  game.photo = createPhotoMode({
    camera,
    canvas: renderer.domElement,
    trucks: [{ name: 'You', model }, ...rivals.list.map((r) => ({ name: r.spec.name, model: r.model }))],
    fit: fitView,
    showPanel: () => tuner.toggleStowed(),
    onActive(on) {
      keys.clear()
      tuner.setHint(on ? 'P to hide' : 'P to close')
      if (on) {
        placer?.close()
        beforePhoto = { paused: game.paused, hudFree: document.body.classList.contains('hud-free') }
        setPaused(true, true)
      } else {
        setPaused(beforePhoto.paused, beforePhoto.hudFree)
        model.visible = true
        for (const r of rivals.list) r.model.visible = true
        game.cameraSnap = true
      }
    },
  })
  // Effects need the world to run, and the panel opens on photo mode, which freezes it.
  tuner.addTab('VFX', createVfxPage({ car, life, grade, juice, sinkCam, chase, hens: props.hens, beachBalls: props.beachBalls }), () => game.photo.exit())
  tuner.addTab('PHOTOMODE', game.photo.page, () => {
    // It freezes the world, which a race against a friend can't do.
    if (!game.online) game.photo.enter()
  })
  // The player's settings, now that everything they reach is built. Applies the saved ones once.
  connectSettings({ sun: sky.sun, juice, refreshLook: () => applyLook(tuner.settings), fitView, debug })
  actions.closePanel = tuner.close
  actions.stowPanel = tuner.toggleStowed
  chase.listen()

  let last = performance.now()
  let accumulator = 0
  car.input = readInput()
  const shadowAt = new THREE.Vector3()

  // The slowest shot decides. Only the pit stop's time ramps run faster than 1, and only while nothing else slows time.
  function worldSpeed() {
    const others = Math.min(crashCam.crashScale(), sinkCam.scale(), victoryCam.scale())
    const drama = dramaCam.scale()
    return others < 1 ? Math.min(others, drama) : drama
  }

  // The order matters: every camera starts from where the one before it left the lens.
  function frame(now) {
    const dt = Math.min((now - last) / 1000, 0.05)
    last = now
    // Photo mode can let the frozen world run for a frame: exactly one physics step.
    const photoStep = game.photo.takeStep(keys)
    if (photoStep) game.paused = false
    game.online?.tick(now)
    const timeScale = game.paused ? 0 : worldSpeed()
    // World time. Cameras and the HUD stay on the real clock.
    const simDt = photoStep ? 1 / 60 + 1e-6 : dt * timeScale
    if (!game.paused) {
      crashCam.advance(dt, simDt, timeScale)
      sinkCam.advance(dt, sinking)
      dramaCam.advance(dt)
      victoryCam.advance(dt)
    }
    // Slow motion steps physics less often than frames: blend flying props between steps then.
    const slowMo = !photoStep && timeScale > 0 && timeScale < 1
    if (!game.paused) {
      accumulator += simDt
      let steps = 0
      while (accumulator >= 1 / 60 && steps < 4) {
        visuals.rememberStep()
        if (slowMo) {
          props.startBarriers.rememberStep()
          props.cones.rememberStep()
          props.looseCacti.rememberStep()
          props.beachBalls.rememberStep()
          props.fences.rememberStep()
        }
        game.online?.beginStep(now - (accumulator - 1 / 60) * 1000)
        try {
          car.input = sim.simulate(1 / 60)
          driveLog?.step()
        } catch (error) {
          game.hud.setStatus(error.message || String(error))
          crashCam.endCrash()
          accumulator = 0
          break
        }
        accumulator -= 1 / 60
        steps++
      }
      if (steps === 4) accumulator = Math.min(accumulator, 1 / 60)
    } else {
      accumulator = 0
    }
    const stepAlpha = clamp(accumulator * 60, 0, 1)
    const propAlpha = slowMo ? stepAlpha : null
    props.startBarriers.sync(propAlpha)
    props.cones.sync(propAlpha)
    props.looseCacti.sync(propAlpha)
    props.beachBalls.sync(propAlpha)
    props.fences.sync(propAlpha)
    // F3 holds the race but not the scenery, so its animation can be watched up close.
    const hudFree = document.body.classList.contains('hud-free')
    const sceneryLive = game.paused && hudFree && !game.photo.on && !game.placeMode
    const ambientDt = sceneryLive ? dt : simDt
    visuals.update(dt, simDt, ambientDt, stepAlpha)
    life.update(dt, game.paused ? 0 : simDt, propAlpha)
    spectate.update(game.paused ? 0 : simDt)
    const { watching } = game

    const shots = intro.read(simDt)
    const { counting, introBlend, cineShot, landing, landed } = shots
    props.updateAir(dt, ambientDt, { car, race, rivals, racers, shots })

    const facing = watching?.heading ?? forward
    const targetYaw = Math.atan2(facing.x, facing.z)
    const menuView = race.phase === 'menu' && !game.placeMode && !game.photo.on && !hudFree
    if (game.placeMode) {
      placer.update(dt, keys)
    } else if (game.photo.on) {
      game.photo.update(dt, keys)
    } else if (hudFree) {
      freeCam.update(dt)
    } else {
      freeCam.release()
      chase.update(dt, targetYaw)
      intro.update(shots, targetYaw)
      if (menuView) menuCam.update(dt)
    }
    if (!menuView) menuCam.leave()
    props.updateDrone(dt, ambientDt, { car, race, counting })

    const replayLive = !watching && replay.advance(dt, { hudFree, counting, crashOn: crashCam.crash.on })
    const replayMode = replayLive ? REPLAY_CAMS[game.replayCam] : 'game'
    // Watching has the two chase cameras.
    const playMode = watching ? (game.cameraHigh ? 'high' : 'close') : PLAY_CAMS[game.playCam]
    const playView = !replayLive && !game.placeMode && !hudFree && !introBlend && !menuView ? playMode : null
    const { heli, drone, plane } = props
    fpsCam.shake(dt)
    // Not in his own picture.
    heli.root.visible = replayMode !== 'heli' && !introBlend?.throughLens
    // Every fps cut starts from a plain forward gaze and eases onto the truck ahead.
    if (replayMode !== 'fps') fpsCam.resetGaze()
    if (replayMode === 'drone') drone.root.visible = false
    if (car.driverActor) car.driverActor.visible = replayMode !== 'fps' && (playView !== 'fps' || landed < 0.97)
    if (replayMode !== 'crowd') replay.leaveCrowd()
    if (replayMode === 'heli' || replayMode === 'drone') replay.fromAir(dt, replayMode)
    else if (replayMode === 'crowd') replay.fromCrowd(dt)
    else if (replayMode === 'fps' || playView === 'fps') fpsCam.update(dt, replayMode)
    else if (playView === 'top') topCam.update(dt)
    // From the grid down into the camera that was just set.
    if (playView) intro.land(shots, targetYaw)
    trailerPass(!game.paused && (replayMode === 'fps' || playView === 'fps'))
    const victoryView = victoryCam.update(dt, hudFree)
    const crashView = crashCam.update(dt, hudFree, sinkCam.filming(hudFree) || dramaCam.hidesHud(hudFree) || (victoryView && !victoryCam.cardReady()))
    const sinkView = sinkCam.update(dt, simDt, sinking, hudFree)
    const dramaView = dramaCam.update(dt, hudFree)
    if (playView !== 'top') topCam.leave()
    plane.root.visible = !game.photo.on || game.photo.show.aircraft
    if (game.photo.on) {
      model.visible = game.photo.show.player
      for (const r of rivals.list) r.model.visible = game.photo.show.rivals
      heli.root.visible = game.photo.show.aircraft
      if (!game.photo.show.aircraft) drone.root.visible = false
    }

    // On the opening flight the shadows follow what the camera looks at, not the parked truck.
    if (introBlend || (landing && playView)) shadowAt.set(intro.cine.lx, model.position.y, intro.cine.lz)
    else if (menuView) shadowAt.copy(menuCam.shadow)
    // A rival's crash can be further off than the shadow map reaches.
    else if (crashView && crashCam.crash.w > 0.5) shadowAt.copy(crashCam.crashTruck.pos)
    else if (victoryView) shadowAt.copy(victoryCam.shadow)
    else shadowAt.copy((watching?.model ?? model).position)
    sky.followShadows(shadowAt)

    flow.updateReadout({ hudFree, aerial: replayMode === 'heli' || replayMode === 'drone' })
    // After the chase camera, whose landing thump it shares.
    if (watching) game.hud.setMotion()
    else hudMotion.update(dt)

    props.lensFlare.update(dt)
    if (sinkCam.under) props.lensFlare.root.visible = false
    sky.made.lampFlares.update(camera, sinkCam.under ? SUNK_FLARES : 1)
    // Radial blur and the cool tint are the driving lens. Broadcast cuts, freecam, and the start shots stay clean.
    const playerCam = !game.placeMode && !hudFree && replayMode === 'game' && !introBlend && cineShot < 2 && !crashView && !sinkView && !dramaView && !victoryView && !menuView
    grade.portal.update(game.paused ? 0 : dt, playerCam && !watching && !game.paused)
    grade.setNitro(game.paused || !playerCam || !settings.nitroBlur ? 0 : (watching ?? car).nitroVisual)
    // Field of view in the settings: added to the driving cameras for this render only, as each sets its own every frame.
    const fovAdd = playView && (playerCam || landing) ? settings.fov * landed : 0
    if (fovAdd) {
      camera.fov += fovAdd
      camera.updateProjectionMatrix()
    }
    if (game.online) game.online.placeTag(camera)
    else talk.update(dt, camera, !!introBlend?.gridInGlass)
    try {
      gridInLens.update(!!introBlend?.gridInGlass && settings.reflections && !debug.raw, camera)
      puddles.update(ambientDt, camera, settings.reflections && !debug.raw)
      if (debug.raw) renderer.render(scene, camera)
      else {
        grade.setSun(flareDir)
        grade.setDefocus(introBlend?.soft ?? 0)
        grade.render()
      }
      game.photo.afterRender()
    } catch (error) {
      game.hud.setStatus(error.message || String(error))
      return
    } finally {
      if (fovAdd) {
        camera.fov -= fovAdd
        camera.updateProjectionMatrix()
      }
    }
    if (photoStep) game.paused = true
    debug.refreshStats()
    requestAnimationFrame(frame)
  }

  window.addEventListener('resize', () => {
    if (game.photo.on) game.photo.refit()
    else fitView()
  })

  sim.respawn(null, gridPose(PLAYER_SLOT))
  rivals.reset()
  // Build every pipeline behind the overlay so the first frames don't stall on shader compiles.
  showLoading('Compiling shaders')
  const warm = await warmPipelines({ renderer, scene, grade, lost, onProgress: showCompiled, more: () => { puddles.warm(camera); gridInLens.warm() } })
  if (!warm) {
    // The page is on its way out and starts over; stay behind the loading screen until it does.
    if (fallBackToWebGL(renderer)) return
    throw new Error('Your device ran out of graphics power while loading. Close other tabs and apps, then reload.')
  }
  // After the whole scene has been drawn once, in view or not.
  still = createStillScenery(scene)
  if (import.meta.env.DEV) globalThis.__baja.still = still
  releasePreload()
  hideLoading()
  juice.loadBeds()
  let friendRace = null
  let friendOpenTimer = 0
  // Let the menu fade finish before friend-race setup. That work hitches the first frames of the fade.
  const afterFade = (fn) => {
    clearTimeout(friendOpenTimer)
    friendOpenTimer = setTimeout(fn, 260)
  }
  const savedFriendName = () => {
    try { return localStorage.getItem('bounce-club-name') || '' } catch { return '' }
  }
  const primeLobby = (paste) => {
    game.hud.setLobby({
      // CREATE always shows YOUR NAME, filled with the saved one, so the host can change it.
      asking: true,
      pasting: paste,
      pickingSlots: !paste,
      slots: 2,
      name: savedFriendName(),
      host: !paste,
    })
  }
  const openFriendRace = () => {
    if (friendRace) {
      primeLobby(false)
      afterFade(() => {
        if (game.hud.lobbyOpen()) friendRace.openCreate()
      })
      return
    }
    primeLobby(false)
    afterFade(() => {
      if (!game.hud.lobbyOpen()) return
      if (!friendRace) friendRace = createFriendRace({ race, car, rivals, flow, props })
    })
  }
  const joinFriendRace = () => {
    if (friendRace) {
      if (!friendRace.named) primeLobby(true)
      afterFade(() => {
        if (game.hud.lobbyOpen()) friendRace.beginJoin()
      })
      return
    }
    primeLobby(true)
    afterFade(() => {
      if (!game.hud.lobbyOpen()) return
      if (!friendRace) friendRace = createFriendRace({ race, car, rivals, flow, props, paste: true })
    })
  }
  game.hud.onFriend(openFriendRace)
  game.hud.onJoin(joinFriendRace)
  if (friendRaceWanted()) friendRace = createFriendRace({ race, car, rivals, flow, props })
  requestAnimationFrame(frame)
}

main().catch(showLoadError)

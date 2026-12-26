// Everything that stands, floats or flies around the track: built once here, in this order, and moved each frame.
import RAPIER from '@dimforge/rapier3d-compat'
import { createAmbientDust } from '../ambientDust.js'
import { createBalloons } from '../balloons.js'
import { addStartBarriers } from '../barriers.js'
import { createBeach } from '../beach.js'
import { createBeachBalls } from '../beachBall.js'
import { createBeachfront } from '../beachfront.js'
import { createBillboards } from '../billboards.js'
import { createButterflies } from '../butterflies.js'
import { createChurchHens } from '../churchHens.js'
import { addCones } from '../cones.js'
import { createCrowd } from '../crowd.js'
import { createDocks } from '../dock.js'
import { createDrone } from '../drone.js'
import { addFences } from '../fences.js'
import { createFishingBoats } from '../fishingBoat.js'
import { createFlag } from '../flag.js'
import { advanceWind, createFlora } from '../flora.js'
import { createFoodTruck } from '../foodTruck.js'
import { updateGrass } from '../grass.js'
import { createHelicopter } from '../helicopter.js'
import { createJetskis } from '../jetski.js'
import { createSunLensFlare } from '../lensFlare.js'
import { createLooseCacti } from '../looseCacti.js'
import { createLighthouse } from '../lighthouse.js'
import { addMission } from '../mission.js'
import { addPaddock } from '../paddock.js'
import { createParkedCars } from '../parkedCars.js'
import { createPlane } from '../plane.js'
import { createPowerLine } from '../powerline.js'
import { MAP_INTRO } from '../race.js'
import { createRings } from '../rings.js'
import { addRoadBarriers } from '../roadBarriers.js'
import { createSeagulls } from '../seagulls.js'
import { buildWorld } from '../track.js'
import { createSurf } from '../surf.js'
import { createTvCrew } from '../tvCrew.js'
import { createTvVan } from '../tvVan.js'
import { addVillas } from '../villas.js'
import { createVistas } from '../vistas.js'
import { createYacht } from '../yacht.js'
import { createCruiseShip } from '../cruiseShip.js'
import { showLoading } from './loading.js'
import { depthAt, seaAt } from './sinking.js'
import { clamp } from '../track/math.js'
import { game, REPLAY_CAMS } from './state.js'
import { introHeli } from '../cameras/introFlight.js'
import { settings } from '../settings.js'

export async function buildProps({ world, scene, camera, sky, juice, refreshLook }) {
  const { skyAt, flareDir, water } = sky
  showLoading('Building track')
  buildWorld(world, scene, RAPIER)
  addPaddock(world, scene, RAPIER)
  addVillas(world, scene, RAPIER)
  addMission(world, scene, RAPIER)
  const startBarriers = addStartBarriers(world, scene, RAPIER)
  addRoadBarriers(world, scene, RAPIER)
  const fences = addFences(world, scene, RAPIER)
  const cones = addCones(world, scene, RAPIER)
  showLoading('Placing crowd')
  const crowd = await createCrowd(scene, (x, z, speed, depth) => water.impact.hitBody(x, z, speed, depth, camera.position))
  showLoading('Planting')
  const looseCacti = createLooseCacti(world, RAPIER, scene)
  createFlora(scene, crowd.spots, { world, RAPIER }, looseCacti)
  const beachBalls = createBeachBalls({
    world,
    scene,
    crowd,
    cacti: looseCacti,
    seaAt,
    onBounce: juice.ballHit,
    onSplash: (speed, x, z) => {
      water.impact.hitBody(x, z, speed, depthAt(x, z), camera.position)
      juice.splash(speed, { x, z })
    },
  })
  if (import.meta.env.DEV) globalThis.__baja.beachBalls = beachBalls
  showLoading('Loading props')
  const heli = await createHelicopter(scene, skyAt)
  if (import.meta.env.DEV) Object.assign(globalThis.__baja, { heli, looseCacti, crowd, water })
  const drone = await createDrone(scene)
  const plane = await createPlane(scene)
  const balloons = await createBalloons(scene)
  const seagulls = await createSeagulls(scene)
  const butterflies = await createButterflies(scene)
  const hens = await createChurchHens(scene, juice.scuff)
  if (import.meta.env.DEV) globalThis.__baja.hens = hens
  const ambientDust = createAmbientDust(scene, flareDir)
  createLighthouse(scene)
  await createBeach(scene)
  const rings = await createRings(scene)
  await createPowerLine(scene)
  sky.made.lensFlare = await createSunLensFlare({ camera, RAPIER, world, sunDir: flareDir, meter: sky.made.grade.sunMeter })
  sky.made.vistas = createVistas(scene, skyAt)
  water.addFarShores(sky.made.vistas.userData.seaMeters)
  refreshLook()
  createYacht(scene)
  createCruiseShip(scene)
  await createDocks(scene)
  const beachfront = await createBeachfront(scene)
  await createFishingBoats(scene)
  const surf = createSurf(scene)
  const jetskis = await createJetskis(scene, surf)
  const flag = await createFlag(scene, world, RAPIER)
  await createFoodTruck(scene, world, RAPIER)
  await createBillboards(scene, world, RAPIER)
  await createParkedCars(scene, world, RAPIER)
  await createTvVan(scene, world, RAPIER)
  const tvCrew = createTvCrew(scene, crowd)
  const armAudio = () => {
    juice.resume()
    crowd.resume()
    heli.resume()
    drone.resume()
    seagulls.resume()
    hens.resume()
  }
  window.addEventListener('pointerdown', armAudio)
  window.addEventListener('keydown', armAudio)
  window.addEventListener('padpress', armAudio)

  // ambientDt: scenery time. It is 0 in a pause, but keeps running in F3, where the trucks stand still.
  function updateShore(ambientDt) {
    beachfront.update(ambientDt)
    rings.update(ambientDt)
  }

  const grassTrucks = []
  const henTrucks = []
  let introTime = null
  // Camera position and right vector, for the heli's distance, pan and Doppler.
  const heliListen = { x: 0, y: 0, z: 0, rx: 1, rz: 0 }
  function updateAir(dt, ambientDt, { car, race, rivals, racers, shots }) {
    const { model, velocity, forward } = car
    const { counting, introBlend } = shots
    // Seconds into his flight up to the grid and over it, or null. In the countdown the race clock moves in physics
    // steps, so he keeps his own and leans it toward that one.
    if (introBlend) introTime = introBlend.u * MAP_INTRO
    else if (counting) {
      const at = MAP_INTRO + clamp(5 - race.countdown, 0, 5)
      introTime = introTime === null || Math.abs(introTime - at) > 1 ? at : introTime + ambientDt + (at - introTime - ambientDt) * Math.min(1, ambientDt * 3)
    } else introTime = null
    balloons.update(ambientDt)
    plane.update(ambientDt)
    tvCrew.update(ambientDt, model.position)
    const driver = { s: car.view.s ?? 0, speed: Math.hypot(velocity.x, velocity.z) }
    surf.update(ambientDt, camera, driver)
    jetskis.update(ambientDt, driver, camera.position)
    butterflies.update(ambientDt)
    henTrucks.length = 0
    henTrucks.push(car, ...rivals.list, ...beachBalls.asTrucks)
    hens.update(ambientDt, camera, henTrucks)
    ambientDust.update(ambientDt, camera)
    seagulls.show(!introBlend?.closeOn)
    seagulls.update(ambientDt, {
      listenX: camera.position.x,
      listenZ: camera.position.z,
      silent: !settings.sound,
    })
    flag.update(ambientDt)
    advanceWind(ambientDt)
    // The player and the three rivals nearest the camera bend the grass.
    grassTrucks.length = 0
    for (const r of rivals.list) grassTrucks.push(r.model.position)
    grassTrucks.sort((a, b) => a.distanceToSquared(camera.position) - b.distanceToSquared(camera.position))
    grassTrucks.splice(3)
    grassTrucks.unshift(model.position)
    updateGrass(camera, grassTrucks)
    water.advance(ambientDt)
    const cm = camera.matrixWorld.elements
    heliListen.x = camera.position.x
    heliListen.y = camera.position.y
    heliListen.z = camera.position.z
    heliListen.rx = cm[0]
    heliListen.rz = cm[2]
    const still = ambientDt === 0
    heli.update(still ? dt : ambientDt, {
      paused: still,
      silent: !settings.sound || game.paused,
      follow: race.phase === 'racing' || race.phase === 'countdown' || race.phase === 'finished',
      racing: race.phase === 'racing',
      // Until the player goes on to watch the others.
      wreck: !!race.out && !game.watching,
      filming: game.autoRace && REPLAY_CAMS[game.replayCam] === 'heli',
      progress: car.progress.value,
      racers,
      speed: game.paused ? 0 : Math.hypot(velocity.x, velocity.z),
      s: car.view.s,
      carX: model.position.x,
      carY: model.position.y,
      carZ: model.position.z,
      listen: heliListen,
      approach: introTime === null ? null : introHeli(introTime),
      yaw: Math.atan2(forward.x, forward.z),
    })
  }

  // Camera position and right vector, so the drone is only heard when it passes the lens.
  const droneListen = { x: 0, y: 0, z: 0, rx: 1, rz: 0 }
  function updateDrone(dt, ambientDt, { car, race, counting }) {
    const { model, velocity, forward } = car
    const m = camera.matrixWorld.elements
    droneListen.x = camera.position.x
    droneListen.y = camera.position.y
    droneListen.z = camera.position.z
    droneListen.rx = m[0]
    droneListen.rz = m[2]
    const still = ambientDt === 0
    drone.update(still ? dt : ambientDt, {
      paused: still,
      // Riding on the drone itself, or hidden in photo mode.
      silent: !settings.sound || game.paused || (game.autoRace && REPLAY_CAMS[game.replayCam] === 'drone')
        || (game.photo.on && !game.photo.show.aircraft),
      listen: droneListen,
      live: (race.phase === 'racing' || race.phase === 'finished') && !counting,
      carX: model.position.x,
      carY: model.position.y,
      carZ: model.position.z,
      velX: game.paused ? 0 : velocity.x,
      velY: game.paused ? 0 : velocity.y,
      velZ: game.paused ? 0 : velocity.z,
      yaw: Math.atan2(forward.x, forward.z),
    })
  }

  return { startBarriers, fences, cones, looseCacti, beachBalls, crowd, heli, drone, plane, balloons, hens, lensFlare: sky.made.lensFlare, updateShore, updateAir, updateDrone }
}

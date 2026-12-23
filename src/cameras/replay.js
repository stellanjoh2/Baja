// Auto-race coverage: cuts between the game camera, the helicopter, the drone and the driver's view.
import * as THREE from 'three/webgpu'
import { nearestOnTrack, pointAtS, terrainHeight, TRACK_LENGTH } from '../track.js'
import { game, REPLAY_CAMS } from '../game/state.js'
import { settings } from '../settings.js'
import { clamp } from '../track/math.js'
import { motionShare } from './spring.js'

const REPLAY_HOLD = 5
// Spectator angle ends this long after the truck passes, instead of sitting in the dust.
const REPLAY_AFTER_PASS = 2
// Heli shot opens wide, then the operator pushes in on the truck like a news chopper.
// FOV in degrees; the push starts and ends at these seconds into the shot.
const HELI_FOV_WIDE = 44
const HELI_FOV_TIGHT = 18.8
const HELI_ZOOM_START = 0.8
const HELI_ZOOM_END = 1.05
// Aerial replay cams (heli, drone) hold a slight Dutch angle, in degrees. The drone leans the other way.
const AERIAL_DUTCH = 3
// Handheld shake on the aerial cams, as a share of the picture's height. 0 is a locked-off gimbal.
const AERIAL_SHAKE = 0.009

export function createReplay({ race, car, crowd, heli, drone, camera }) {
  const { model, velocity, forward } = car
  const playerView = car.view
  const look = new THREE.Vector3()
  // Planted in the crowd, ahead of the truck, for one drive-by. Position stays put.
  const spec = { on: false, x: 0, y: 2, z: 0, lx: 0, ly: 1, lz: 0, fov: 42, s: 0, passed: 0 }
  let craftCamT = 0
  function plantSpectator() {
    const s = playerView.s || 0
    const speed = Math.max(8, Math.hypot(velocity.x, velocity.z))
    const ahead = clamp(speed * 1.35, 22, 58)
    const near = []
    for (const spot of crowd.spots) {
      const hit = nearestOnTrack(spot.x, spot.z)
      if (hit.dist < 4.2 || hit.dist > 14) continue
      const gap = ((hit.s - s) % TRACK_LENGTH + TRACK_LENGTH) % TRACK_LENGTH
      if (gap < 16 || gap > 78) continue
      near.push({ x: spot.x, z: spot.z, dist: hit.dist, gap, side: Math.sign(hit.lateral) || 1, bin: Math.floor(hit.s / 10) })
    }
    // Front rank only: the people closest to the road in each short stretch.
    const frontDist = new Map()
    for (const c of near) {
      const key = `${c.side}:${c.bin}`
      const prev = frontDist.get(key)
      if (prev == null || c.dist < prev) frontDist.set(key, c.dist)
    }
    let best = null
    let bestScore = Infinity
    for (const c of near) {
      // Neighboring slices too, so a person just behind the lip isn't treated as front row.
      let lip = c.dist
      for (let b = c.bin - 1; b <= c.bin + 1; b++) {
        const d = frontDist.get(`${c.side}:${b}`)
        if (d != null && d < lip) lip = d
      }
      if (c.dist > lip + 0.4) continue
      const score = Math.abs(c.gap - ahead) + (c.dist - lip) * 3
      if (score < bestScore) {
        bestScore = score
        best = c
      }
    }
    let x
    let z
    if (best) {
      x = best.x
      z = best.z
    } else {
      const road = pointAtS(s + ahead)
      const side = Math.random() < 0.5 ? 1 : -1
      x = road.x + road.fz * side * 5.2
      z = road.z - road.fx * side * 5.2
    }
    const stand = nearestOnTrack(x, z)
    const side = Math.sign(stand.lateral) || 1
    // Closest person to the road nearby. The lens stands in front of that rank.
    let lip = stand.dist
    for (const spot of crowd.spots) {
      const dx = spot.x - x
      const dz = spot.z - z
      if (dx * dx + dz * dz > 64) continue
      const hit = nearestOnTrack(spot.x, spot.z)
      if ((Math.sign(hit.lateral) || 1) !== side) continue
      if (hit.dist < lip) lip = hit.dist
    }
    const dist = Math.max(3.8, lip - 1.35)
    x = stand.x + stand.fz * side * dist
    z = stand.z - stand.fx * side * dist
    spec.x = x
    spec.z = z
    spec.y = terrainHeight(x, z) + 1.62
    spec.lx = model.position.x
    spec.ly = model.position.y + 0.9
    spec.lz = model.position.z
    spec.fov = 42
    spec.s = nearestOnTrack(x, z).s
    spec.passed = 0
    spec.on = true
  }

  // Auto-race cuts the chase cam with the helicopter and the drone. The craft
  // the lens sits on is hidden so its body doesn't fill the frame.
  function advance(dt, { hudFree, counting, crashOn }) {
    const replayLive = game.autoRace && !game.placeMode && !hudFree && !counting
      && (race.phase === 'racing' || race.phase === 'finished')
    // The crash shot leaves from the live camera and returns to it, so no cut while it runs.
    if (replayLive && !game.paused && !crashOn) {
      game.replayCamT += dt
      let due = game.replayCamT >= REPLAY_HOLD
      if (!due && REPLAY_CAMS[game.replayCam] === 'crowd' && spec.on) {
        let ds = spec.s - (playerView.s || 0)
        ds = ((ds % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH
        if (ds > TRACK_LENGTH / 2) ds -= TRACK_LENGTH
        if (ds < 0) spec.passed += dt
        if (spec.passed >= REPLAY_AFTER_PASS) due = true
      }
      if (due && !game.replayPicked) {
        game.replayCamT = 0
        game.replayCam = (game.replayCam + 1) % REPLAY_CAMS.length
      }
    }
    // Off on a flyby he is far from the truck, with hills in between. Skip his shot.
    if (replayLive && !crashOn && REPLAY_CAMS[game.replayCam] === 'heli' && heli.flyby) {
      game.replayCamT = 0
      game.replayCam = (game.replayCam + 1) % REPLAY_CAMS.length
    }
    return replayLive
  }

  function leaveCrowd() {
    spec.on = false
  }

  function fromAir(dt, replayMode) {
    if (replayMode === 'heli') {
      // Through the camera under his nose: its glass, and the point it is aimed at.
      look.copy(heli.gimbal.aim)
      camera.position.copy(heli.gimbal.lens)
    } else {
      const lead = clamp(Math.hypot(velocity.x, velocity.z) * 0.28, 2.5, 14)
      look.set(
        model.position.x + forward.x * lead,
        model.position.y + 1.15,
        model.position.z + forward.z * lead,
      )
      camera.position.copy(drone.root.position)
    }
    camera.up.set(0, 1, 0)
    camera.lookAt(look)
    if (!game.paused) craftCamT += dt
    const t = craftCamT
    const buzz = replayMode === 'drone'
    // Slow operator drift first; the lighter handheld shake goes on last, once the zoom is known.
    const amp = 1.2
    const sway = (buzz ? 0.11 : 0.32) * amp
    const wave = (f, phase) => Math.sin(t * f + phase)
    camera.translateX((wave(1.3, 0.4) * 0.7 + wave(2.4, 1.7) * 0.3) * sway)
    camera.translateY((wave(1.7, 1.1) * 0.65 + wave(3.1, 0.2) * 0.35) * sway * 0.65)
    camera.translateZ((wave(0.9, 2) * 0.6 + wave(2.2, 0.8) * 0.4) * sway * 0.45)
    camera.rotateZ((wave(0.8, 0.5) * 0.6 + wave(1.9, 1.4) * 0.4) * (buzz ? 0.02 : 0.016) * amp)
    camera.rotateZ(THREE.MathUtils.degToRad(AERIAL_DUTCH) * (buzz ? -1 : 1))
    // Pitch around the lens's horizontal axis, above the 20% lift.
    const tilt = amp * 1.55
    camera.rotateX(
      (wave(1.4, 0.9) * 0.7 + wave(2.7, 0.3) * 0.3) * (buzz ? 0.01 : 0.007) * tilt
      + wave(buzz ? 0.62 : 0.4, 2.2) * (buzz ? 0.01 : 0.016),
    )
    if (buzz) camera.fov = 52
    else {
      // One smooth push in, then hold.
      const z = clamp((game.replayCamT - HELI_ZOOM_START) / (HELI_ZOOM_END - HELI_ZOOM_START), 0, 1)
      const zoom = z * z * (3 - 2 * z)
      camera.fov = HELI_FOV_WIDE + (HELI_FOV_TIGHT - HELI_FOV_WIDE) * zoom
    }
    // Handheld shake: the operator's small corrections (about 1 Hz) with a finer tremble (2 to 4 Hz) on top.
    // Sized by the field of view, so it looks the same on screen zoomed in or out. It swells and
    // eases like gusts, and follows the camera shake and reduced motion settings.
    const gust = 0.7 + 0.3 * wave(0.53, 0.6) * wave(0.31, 1.9)
    const shake = THREE.MathUtils.degToRad(camera.fov) * AERIAL_SHAKE * gust
      * (settings.shake / 100) * motionShare()
    camera.rotateY((wave(5.3, 0.7) * 0.5 + wave(8.9, 2.1) * 0.3 + wave(17.3, 0.2) * 0.2) * shake)
    camera.rotateX((wave(6.1, 1.8) * 0.5 + wave(10.7, 0.4) * 0.3 + wave(21.1, 1.3) * 0.2) * shake * 0.8)
    camera.rotateZ((wave(4.7, 2.6) * 0.6 + wave(13.1, 0.9) * 0.4) * shake * 0.5)
    camera.updateProjectionMatrix()
  }

  function fromCrowd(dt) {
    if (!spec.on) plantSpectator()
    const dist = Math.hypot(model.position.x - spec.x, model.position.z - spec.z)
    const along = Math.hypot(velocity.x, velocity.z)
    const lead = clamp(along * 0.18, 0, 7) * clamp(dist / 22, 0, 1)
    const tx = model.position.x + forward.x * lead
    const ty = model.position.y + 0.9
    const tz = model.position.z + forward.z * lead
    const k = 1 - Math.exp(-(dist < 18 ? 8 : 3.1) * dt)
    spec.lx += (tx - spec.lx) * k
    spec.ly += (ty - spec.ly) * k
    spec.lz += (tz - spec.lz) * k
    const fovT = dist < 12 ? 58 : 42
    spec.fov += (fovT - spec.fov) * (1 - Math.exp(-3 * dt))
    camera.position.set(spec.x, spec.y, spec.z)
    look.set(spec.lx, spec.ly, spec.lz)
    camera.up.set(0, 1, 0)
    camera.lookAt(look)
    camera.fov = spec.fov
    camera.updateProjectionMatrix()
  }

  return { advance, leaveCrowd, fromAir, fromCrowd }
}

// The opening: the camera follows the TV helicopter in over the villas and lets him go over the grid, then an overview of it, then the countdown shots.
import * as THREE from 'three/webgpu'
import { MAP_INTRO } from '../race.js'
import { terrainHeight } from '../track.js'
import { game } from '../game/state.js'
import { clamp } from '../track/math.js'
import { introChase } from './introFlight.js'
import { damp, smooth01 } from './spring.js'

function mapIntroBlend(intro) {
  return { u: clamp((MAP_INTRO - intro) / MAP_INTRO, 0, 1) }
}
// Seconds 5 and 4 share one overview. 3, 2, and 1 stay a second each.
function countdownShot(countdown) {
  const sec = Math.max(1, Math.ceil(countdown))
  if (sec >= 4) return { shot: 4, u: clamp((5 - countdown) / 2, 0, 1) }
  return { shot: sec, u: clamp(sec - countdown, 0, 1) }
}

// 4 = overview of the grid and the start, 3 = high push-in, 2 = rake into the player.
function startCineShot(shot, u, pack, yaw, player) {
  const t = smooth01(u)
  const fx = Math.sin(yaw)
  const fz = Math.cos(yaw)
  const rx = fz
  const rz = -fx
  if (shot === 4) {
    // Elevated three-quarter. The cars, the arch, and the straight all stay in frame.
    const back = 30 - t * 6
    const rise = 14 - t * 2
    const side = -18 + t * 5
    const lead = 14 - t * 4
    return {
      x: pack.x - fx * back + rx * side,
      y: pack.y + rise,
      z: pack.z - fz * back + rz * side,
      lx: pack.x + fx * lead,
      ly: pack.y + 1.6,
      lz: pack.z + fz * lead,
      fov: 48 - t * 4,
      roll: 0.02 - t * 0.028,
      tilt: 0.025 - t * 0.05,
    }
  }
  if (shot === 3) {
    const back = 22 - t * 7
    const rise = 22 - t * 4
    const side = 8 - t * 3
    return {
      x: pack.x - fx * back + rx * side,
      y: pack.y + rise,
      z: pack.z - fz * back + rz * side,
      lx: pack.x + fx * 1.5,
      ly: pack.y + 0.4,
      lz: pack.z + fz * 1.5,
      fov: 46 - t * 8,
      roll: -0.05 + t * 0.11,
      tilt: 0.045 - t * 0.1,
    }
  }
  const back = 8 - t * 2.5
  const rise = 5.2 - t * 0.8
  const side = -14 + t * 5
  return {
    x: pack.x - fx * back + rx * side,
    y: pack.y + rise,
    z: pack.z - fz * back + rz * side,
    lx: player.x + fx * 0.8,
    ly: player.y + 1.05,
    lz: player.z + fz * 0.8,
    fov: 40 - t * 7,
    roll: 0.07 - t * 0.13,
    tilt: -0.03 + t * 0.08,
  }
}

export function createIntro({ race, car, rivals, camera }) {
  const { model } = car
  const cine = {
    armed: false,
    shot: 0,
    x: 0, y: 5, z: -12,
    lx: 0, ly: 1, lz: 0,
    fov: 42,
    roll: 0,
    tilt: 0,
    introT: 0,
    vx: 0, vy: 0, vz: 0,
    lvx: 0, lvy: 0, lvz: 0,
    fovV: 0,
    rollV: 0,
    tiltV: 0,
  }
  const look = new THREE.Vector3()
  const up = new THREE.Vector3()
  const tmpA = new THREE.Vector3()
  const tmpB = new THREE.Vector3()

  function arm() {
    cine.armed = true
    cine.shot = 0
    cine.introT = 0
    cine.vx = cine.vy = cine.vz = 0
    cine.lvx = cine.lvy = cine.lvz = 0
    cine.fovV = 0
    cine.rollV = 0
    cine.tiltV = 0
  }

  function disarm() {
    cine.armed = false
  }

  // Which part of the opening this frame is in.
  function read(simDt) {
    // Villa flight, then one grid overview, then countdown shots on 3/2. The last second eases into the chase cam.
    const counting = race.phase === 'countdown' && cine.armed
    let introBlend = null
    if (counting && race.intro > 0) {
      // The race clock moves in physics steps. Run the flight on frame time and lean it
      // toward that clock, so it stays smooth and still ends on the cut.
      cine.introT += simDt
      cine.introT += (MAP_INTRO - race.intro - cine.introT) * Math.min(1, simDt * 3)
      introBlend = mapIntroBlend(MAP_INTRO - cine.introT)
    }
    const cineShot = counting && !introBlend ? Math.max(1, Math.ceil(race.countdown)) : 0
    if (counting && cineShot === 1 && cine.shot !== 1) {
      cine.shot = 1
      game.cameraSnap = true
    } else if (!counting) {
      cine.armed = false
      cine.shot = 0
    }
    return { counting, introBlend, cineShot }
  }

  // Takes the camera over during the flight and the shots before the last second.
  function update(dt, { counting, introBlend, cineShot }, targetYaw) {
    if (introBlend || (counting && cineShot >= 2)) {
      let px = model.position.x
      let py = model.position.y
      let pz = model.position.z
      let n = 1
      for (const r of rivals.list) {
        px += r.model.position.x
        py += r.model.position.y
        pz += r.model.position.z
        n++
      }
      const pack = { x: px / n, y: py / n, z: pz / n }
      const view = introBlend ? null : countdownShot(race.countdown)
      const u = introBlend ? introBlend.u : view.u
      const shotId = introBlend ? 11 : view.shot
      const target = introBlend
        ? introChase(u * MAP_INTRO, startCineShot(4, 0, pack, targetYaw, model.position))
        : startCineShot(view.shot, u, pack, targetYaw, model.position)
      const clearance = target.clearance ?? 3.2
      const floorY = terrainHeight(target.x, target.z) + clearance
      target.y = Math.max(target.y, floorY)
      // The flight is already a smooth curve. Springs would only trail behind it.
      if (introBlend || cine.shot !== shotId) {
        cine.x = target.x
        cine.y = target.y
        cine.z = target.z
        cine.lx = target.lx
        cine.ly = target.ly
        cine.lz = target.lz
        cine.fov = target.fov
        cine.roll = target.roll
        cine.tilt = target.tilt
        cine.vx = cine.vy = cine.vz = 0
        cine.lvx = cine.lvy = cine.lvz = 0
        cine.fovV = 0
        cine.rollV = 0
        cine.tiltV = 0
        cine.shot = shotId
      } else {
        const glide = 5.2
        const lookGlide = 5.8
        ;[cine.x, cine.vx] = damp(cine.x, cine.vx, target.x, glide, 0.92, dt)
        ;[cine.y, cine.vy] = damp(cine.y, cine.vy, target.y, glide, 0.92, dt)
        ;[cine.z, cine.vz] = damp(cine.z, cine.vz, target.z, glide, 0.92, dt)
        ;[cine.lx, cine.lvx] = damp(cine.lx, cine.lvx, target.lx, lookGlide, 0.9, dt)
        ;[cine.ly, cine.lvy] = damp(cine.ly, cine.lvy, target.ly, lookGlide, 0.9, dt)
        ;[cine.lz, cine.lvz] = damp(cine.lz, cine.lvz, target.lz, lookGlide, 0.9, dt)
        ;[cine.fov, cine.fovV] = damp(cine.fov, cine.fovV, target.fov, 4.4, 0.9, dt)
        ;[cine.roll, cine.rollV] = damp(cine.roll, cine.rollV, target.roll, 3.6, 0.95, dt)
        ;[cine.tilt, cine.tiltV] = damp(cine.tilt, cine.tiltV, target.tilt, 4.6, 0.95, dt)
      }
      cine.y = Math.max(cine.y, terrainHeight(cine.x, cine.z) + clearance)
      camera.position.set(cine.x, cine.y, cine.z)
      look.set(cine.lx, cine.ly, cine.lz)
      camera.up.set(0, 1, 0)
      tmpA.subVectors(look, camera.position)
      if (tmpA.lengthSq() > 1e-6) {
        tmpA.normalize()
        tmpB.set(0, 1, 0).cross(tmpA)
        if (tmpB.lengthSq() > 1e-6) {
          tmpB.normalize()
          up.crossVectors(tmpA, tmpB).multiplyScalar(Math.cos(cine.roll)).addScaledVector(tmpB, Math.sin(cine.roll))
          camera.up.copy(up)
        }
      }
      camera.lookAt(look)
      camera.rotateX(cine.tilt)
      camera.fov = cine.fov
      camera.updateProjectionMatrix()
    }
  }

  return { cine, arm, disarm, read, update }
}

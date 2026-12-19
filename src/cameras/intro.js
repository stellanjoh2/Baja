// The opening: a flight in over the villas, an overview of the grid, then the countdown shots.
import * as THREE from 'three/webgpu'
import { MAP_INTRO } from '../race.js'
import { gridPose, terrainHeight } from '../track.js'
import { game } from '../game/state.js'
import { clamp } from '../track/math.js'
import { damp, smooth01 } from './spring.js'

// The opening flight. In low off the sea with the beachfront ahead, west along the
// boardwalk, then a long left turn over the end villas that opens onto the grid.
// Position and aim share one parameter, so each aim point belongs to the position beside it.
// The last point hangs off the pole truck, high enough to see the grid over the bank and cacti.
const INTRO_PATH = [
  [32, 11, -229],
  [6, 13, -224],
  [-24, 17, -217],
  [-62, 22, -202],
  [-84, 26, -176],
  [-80, 27, -144],
]
const INTRO_AIM = [
  [-16, 6, -176],
  [-18, 6, -172],
  [-22, 7, -160],
  [-24, 8, -148],
  [-18, 8, -132],
  [-8, 10, -108],
]
let introFlight = null

function mapIntroShot(u, truck) {
  if (!introFlight) {
    const fx = Math.sin(truck.yaw)
    const fz = Math.cos(truck.yaw)
    const end = new THREE.Vector3(truck.x - fx * 48 + fz * 32, truck.y + 20, truck.z - fz * 48 - fx * 32)
    const aim = new THREE.Vector3(truck.x - fx * 2, truck.y + 1.5, truck.z - fz * 2)
    const curve = (points, last) => new THREE.CatmullRomCurve3([...points.map((p) => new THREE.Vector3(...p)), last], false, 'centripetal')
    introFlight = { path: curve(INTRO_PATH, end), aim: curve(INTRO_AIM, aim), p: new THREE.Vector3(), l: new THREE.Vector3() }
  }
  const { path, aim, p, l } = introFlight
  // Already moving on the first frame, and easing down to a drift by the last.
  const s = u * (1.3 - 0.3 * u * u)
  const t = path.getUtoTmapping(clamp(s, 0, 1))
  path.getPoint(t, p)
  aim.getPoint(t, l)
  // Leans out on the approach, banks into the turn, then levels. The sway on top keeps it
  // alive like a hand-flown craft, and dies away so the cut to the grid lands level.
  const bank = Math.sin(Math.PI * smooth01((u - 0.12) / 0.8))
  const loose = 1 - smooth01((u - 0.7) / 0.3)
  return {
    x: p.x,
    y: p.y + Math.sin(u * 9) * 0.5 * loose,
    z: p.z,
    lx: l.x,
    ly: l.y,
    lz: l.z,
    fov: 50 - smooth01((u - 0.45) / 0.55) * 12,
    roll: bank * 0.17 - 0.07 * (1 - smooth01(u / 0.35)) + Math.sin(u * 13) * 0.018 * loose + 0.01 * (1 - loose),
    tilt: 0.05 * (1 - smooth01(u / 0.3)) - 0.03 * smooth01((u - 0.6) / 0.4) + Math.sin(u * 10 + 1) * 0.016 * loose,
  }
}

function mapIntroBlend(intro) {
  return { u: clamp((MAP_INTRO - intro) / MAP_INTRO, 0, 1) }
}
// Seconds 5 and 4 share one overview. 3, 2, and 1 stay a second each.
function countdownShot(countdown) {
  const sec = Math.max(1, Math.ceil(countdown))
  if (sec >= 4) return { shot: 4, u: clamp((5 - countdown) / 2, 0, 1) }
  return { shot: sec, u: clamp(sec - countdown, 0, 1) }
}

export function poleSubject(list) {
  const pole = list.find((r) => r.slot === 0) || list[0]
  if (!pole) return null
  const p = pole.model.position
  return { x: p.x, y: p.y, z: p.z, yaw: gridPose(0).yaw }
}

// Helicopter clock. Zero is five seconds before the countdown, where his pass was timed from.
export function cineClock(race) {
  return race.intro > 0 ? 5 - race.intro : 5 + (5 - race.countdown)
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
      const pole = introBlend ? poleSubject(rivals.list) : null
      const view = introBlend ? null : countdownShot(race.countdown)
      const u = introBlend ? introBlend.u : view.u
      const shotId = introBlend ? 11 : view.shot
      const target = introBlend && pole
        ? mapIntroShot(u, pole)
        : startCineShot(view ? view.shot : 4, u, pack, targetYaw, model.position)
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

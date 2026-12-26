// The opening: the camera follows the TV helicopter in over the villas, cuts to the camera under his nose as he reaches the
// grid, lets him go over it and settles behind the trucks, then glides down into the game's own camera as the lights count.
import * as THREE from 'three/webgpu'
import { MAP_INTRO } from '../race.js'
import { terrainHeight } from '../track.js'
import { game } from '../game/state.js'
import { clamp } from '../track/math.js'
import { closeOn, gridInGlass, introChase, introSoftness, introWind, throughLens } from './introFlight.js'
import { smooth01 } from './spring.js'

// The countdown's length, and how far into it the glide has arrived: just before GO.
const COUNT = 5
const LANDED = 4.85
// Least height over the ground on the way.
const CLEARANCE = 3.2
// How far down the game camera's view its aim point is taken, in meters: about where the truck is.
const AIM = 9

function mapIntroBlend(intro) {
  const u = clamp((MAP_INTRO - intro) / MAP_INTRO, 0, 1)
  const t = u * MAP_INTRO
  return { u, throughLens: throughLens(t), closeOn: closeOn(t), gridInGlass: gridInGlass(t), soft: introSoftness(t) }
}

// Where the flight ends and the glide begins: a high three-quarter view with the trucks, the arch and the straight in it.
function gridView(pack, yaw) {
  const fx = Math.sin(yaw)
  const fz = Math.cos(yaw)
  const x = pack.x - fx * 30 - fz * 18
  const z = pack.z - fz * 30 + fx * 18
  return {
    x,
    y: Math.max(pack.y + 14, terrainHeight(x, z) + CLEARANCE),
    z,
    lx: pack.x + fx * 14,
    ly: pack.y + 1.6,
    lz: pack.z + fz * 14,
    fov: 48,
    roll: 0.02,
    tilt: 0.025,
  }
}

export function createIntro({ race, car, rivals, camera }) {
  const { model } = car
  // lx, lz: what the camera looks at, for the shadows. landed: 0 to 1, how much of the picture is the game camera's.
  const cine = { armed: false, landing: false, landed: 1, introT: 0, landT: 0, lx: 0, lz: 0 }
  const look = new THREE.Vector3()
  const up = new THREE.Vector3()
  const gameUp = new THREE.Vector3()
  const tmpA = new THREE.Vector3()
  const tmpB = new THREE.Vector3()

  function arm() {
    cine.armed = true
    cine.landing = false
    cine.introT = 0
  }

  function disarm() {
    cine.armed = false
    cine.landing = false
    cine.landed = 1
  }

  // Which part of the opening this frame is in.
  function read(simDt) {
    const counting = race.phase === 'countdown' && cine.armed
    let introBlend = null
    if (counting && race.intro > 0) {
      // The race clock moves in physics steps. Run the flight on frame time and lean it
      // toward that clock, so it stays smooth and still ends on time.
      cine.introT += simDt
      cine.introT += (MAP_INTRO - race.intro - cine.introT) * Math.min(1, simDt * 3)
      introBlend = mapIntroBlend(MAP_INTRO - cine.introT)
    }
    if (counting && !introBlend) {
      const at = COUNT - race.countdown
      if (!cine.landing) {
        // The game camera starts from rest under the glide.
        game.cameraSnap = true
        cine.landT = at
      } else {
        cine.landT += simDt
        // A skip is a jump; anything less is eased out, as in the flight.
        const gap = at - cine.landT
        cine.landT += Math.abs(gap) > 0.5 ? gap : gap * Math.min(1, simDt * 3)
      }
      cine.landing = true
      cine.landed = smooth01(cine.landT / LANDED)
    } else {
      cine.landing = false
      cine.landed = 1
      if (!counting) cine.armed = false
    }
    const cineShot = counting && !introBlend ? Math.max(1, Math.ceil(race.countdown)) : 0
    return { counting, introBlend, cineShot, landing: cine.landing, landed: cine.landed }
  }

  function middle() {
    let { x, y, z } = model.position
    let n = 1
    for (const r of rivals.list) {
      x += r.model.position.x
      y += r.model.position.y
      z += r.model.position.z
      n++
    }
    return { x: x / n, y: y / n, z: z / n }
  }

  // Up for a camera at its place looking at `look`, leaning by `roll`.
  function leanUp(roll) {
    tmpA.subVectors(look, camera.position).normalize()
    tmpB.set(0, 1, 0).cross(tmpA).normalize()
    return up.crossVectors(tmpA, tmpB).multiplyScalar(Math.cos(roll)).addScaledVector(tmpB, Math.sin(roll))
  }

  // Takes the camera over during the flight.
  function update({ introBlend }, targetYaw) {
    if (!introBlend) return
    const at = introChase(introBlend.u * MAP_INTRO, gridView(middle(), targetYaw))
    camera.position.set(at.x, Math.max(at.y, terrainHeight(at.x, at.z) + CLEARANCE), at.z)
    look.set(at.lx, at.ly, at.lz)
    cine.lx = at.lx
    cine.lz = at.lz
    camera.up.copy(leanUp(at.roll))
    camera.lookAt(look)
    camera.rotateX(at.tilt)
    camera.fov = at.fov
    introWind(camera, introBlend.u * MAP_INTRO)
    camera.updateProjectionMatrix()
  }

  // The glide. Call it once the player's own camera, whichever it is, has set the lens: it goes from the grid view to
  // there, wherever that is this frame, so the race starts in it with no cut.
  function land({ landing, landed }, targetYaw) {
    if (!landing || landed >= 1) return
    const from = gridView(middle(), targetYaw)
    const mix = (a, b) => a + (b - a) * landed
    camera.getWorldDirection(tmpA)
    look.copy(camera.position).addScaledVector(tmpA, AIM)
    look.set(mix(from.lx, look.x), mix(from.ly, look.y), mix(from.lz, look.z))
    gameUp.set(0, 1, 0).applyQuaternion(camera.quaternion)
    camera.position.set(mix(from.x, camera.position.x), mix(from.y, camera.position.y), mix(from.z, camera.position.z))
    cine.lx = look.x
    cine.lz = look.z
    camera.up.copy(leanUp(from.roll).lerp(gameUp, landed).normalize())
    camera.lookAt(look)
    camera.rotateX(from.tilt * (1 - landed))
    camera.fov = mix(from.fov, camera.fov)
    camera.updateProjectionMatrix()
  }

  return { cine, arm, disarm, read, update, land }
}

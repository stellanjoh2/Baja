// The slow-motion crash shot: what sets it off, how far time slows, and the lens swinging round the truck.
import * as THREE from 'three/webgpu'
import { setSlowmo } from '../slowmoAudio.js'
import { terrainHeight } from '../track.js'
import { game } from '../game/state.js'
import { settings } from '../settings.js'
import { clamp } from '../track/math.js'
import { smooth01 } from './spring.js'

// Slow-motion crash cam: CRASH_HITS spectators thrown within CRASH_WINDOW seconds.
// Afterwards it rests for CRASH_REST seconds of driving. Each crash also leaves a
// little fatigue that raises the next count; that drains over CRASH_DRAIN.
const CRASH_HITS = 10
// In auto-race any truck can set it off. The AI only clips the crowd, so fewer will do, and the
// truck has to be this close to the live camera for the lens to travel there.
const CRASH_HITS_AUTO = 3
const CRASH_RANGE_AUTO = 95
const CRASH_WINDOW = 1.2
const CRASH_REST = 10
const CRASH_DRAIN = 45
const CRASH_FATIGUE_HITS = 2
// Ignore crawling bumps — those read as a freeze, not a crash.
const CRASH_MIN_SPEED = 8
// Real seconds on the crash cam, and the time scale it holds.
const CRASH_LENGTH = 3.4
const CRASH_SCALE = 0.2
const CRASH_INTO = 0.1
// Real seconds the lens takes to travel out from the current camera to the crash shot,
// and back again before the shot ends. Ends sit exactly on the live camera, so no cut.
const CRASH_TRAVEL_IN = 0.64
const CRASH_TRAVEL_OUT = 0.88
// Where the crash shot swings to: this far off the truck's nose (radians), and how fast it gets there.
const CRASH_FRONT_ANGLE = 0.35
const CRASH_SWING_RATE = 0.95
// The orbit never starts further round than this, so a shot from behind is already past the
// flank when the lens arrives and the swing plays out across the front.
const CRASH_START_ANGLE = 1.35
// How much the shot centers on the thrown bodies; the rest is the truck. Centered on the bodies
// alone, the front of the orbit can still be the truck's side.
const CRASH_BODY_WEIGHT = 0.4

export function createCrashCam({ race, car, rivals, truckBodies, crowd, heli, camera }) {
  const { model, velocity, driverActor } = car
  const look = new THREE.Vector3()
  const crash = {
    on: false,
    placed: false,
    t: 0,
    rest: 0,
    fatigue: 0,
    hits: [],
    who: 0,
    // Travel weight of the last frame: 0 on the live camera, 1 on the crash shot.
    w: 0,
    focus: { n: 0, x: 0, y: 0, z: 0, r: 0 },
    px: 0, py: 0, pz: 0,
    angle: 0, goal: 0, spin: 0, radius: 0, rise: 0,
    lx: 0, ly: 0, lz: 0,
    fov: 40,
  }

  function crashNeeded() {
    if (game.autoRace) return CRASH_HITS_AUTO
    return Math.round(CRASH_HITS + crash.fatigue * CRASH_FATIGUE_HITS)
  }

  // who is the truck's index in truckBodies; 0 is the player's.
  function noteCrowdHit(n, who, clock) {
    if (crash.on || race.phase === 'countdown' || !settings.crashCam) return
    // Time can't slow for one player while the other races on.
    if (game.online) return
    if (who > 0 && !game.autoRace) return
    const v = truckBodies[who].linvel()
    if (Math.hypot(v.x, v.z) < CRASH_MIN_SPEED) return
    // Keep counting through the rest period so a plow that spans the cooldown
    // can fire the moment rest expires, instead of feeling like a missed trigger.
    crash.hits.push({ t: clock, n, who })
    while (crash.hits.length && clock - crash.hits[0].t > CRASH_WINDOW) crash.hits.shift()
    if (crash.rest > 0) return
    let total = 0
    for (const h of crash.hits) if (h.who === who) total += h.n
    if (total < crashNeeded()) return
    if (who > 0 && camera.position.distanceTo(rivals.list[who - 1].model.position) > CRASH_RANGE_AUTO) return
    crash.who = who
    crash.on = true
    crash.placed = false
    // Start already inside the hold so the first frame is slow, not a full-speed tease.
    crash.t = CRASH_INTO
    crash.hits.length = 0
    crash.fatigue += 1
    setSlowmo(1)
  }

  function endCrash() {
    if (!crash.on) return
    crash.on = false
    crash.rest = CRASH_REST
    crash.hits.length = 0
    setSlowmo(0)
    document.body.classList.remove('crash-cam')
  }

  // Snaps into slow motion, holds, then eases back to full speed just before the cut home.
  function crashScale() {
    if (!crash.on) return 1
    const into = smooth01(crash.t / CRASH_INTO)
    const out = smooth01((CRASH_LENGTH - crash.t) / 0.8)
    return 1 - (1 - CRASH_SCALE) * Math.min(into, out)
  }

  // The shot sits on the same side of the bodies as the live camera, so the travel out is short
  // and the angle reads like the one you were just driving with, only closer and lifted.
  const crashBasePos = new THREE.Vector3()
  const crashBaseQuat = new THREE.Quaternion()
  const crashBaseLook = new THREE.Vector3()
  const crashPos = new THREE.Vector3()
  const crashLook = new THREE.Vector3()
  const crashQuat = new THREE.Quaternion()
  // The truck the shot is about: the player's, or the rival that did it in auto-race.
  const crashTruck = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), fwd: new THREE.Vector3() }
  function aimCrashTruck() {
    const rival = crash.who > 0 ? rivals.list[crash.who - 1] : null
    crashTruck.pos.copy(rival ? rival.model.position : model.position)
    crashTruck.vel.copy(rival ? rival.body.linvel() : velocity)
    crashTruck.fwd.set(0, 0, 1).applyQuaternion((rival ?? { model }).model.quaternion)
  }
  const crashMid = new THREE.Vector3()
  function crashCenter(f) {
    crashMid.copy(crashTruck.pos)
    crashMid.y += 0.9
    return f.n ? crashMid.lerp(f, CRASH_BODY_WEIGHT) : crashMid
  }
  function placeCrashCam(f) {
    const { x: cx, y: cy, z: cz } = crashCenter(f)
    let ox = crashBasePos.x - cx
    let oz = crashBasePos.z - cz
    let len = Math.hypot(ox, oz)
    if (len < 1) {
      ox = -crashTruck.vel.x
      oz = -crashTruck.vel.z
      len = Math.hypot(ox, oz)
      if (len < 1) {
        ox = -crashTruck.fwd.x
        oz = -crashTruck.fwd.z
        len = Math.hypot(ox, oz) || 1
      }
    }
    crash.px = cx
    crash.py = cy
    crash.pz = cz
    crash.angle = Math.atan2(ox / len, oz / len)
    // Back and above the bodies: they fly the way the truck is going, so straight at a lens in front.
    crash.radius = clamp(9 + f.r * 0.8, 9, 13)
    crash.rise = 3 + Math.random() * 0.6
    // Gimbal around to the front: aim for a spot CRASH_FRONT_ANGLE off the truck's nose,
    // on the side the camera started on, so it swings past the flank instead of through the truck.
    let hx = crashTruck.vel.x
    let hz = crashTruck.vel.z
    let hl = Math.hypot(hx, hz)
    if (hl < 1) {
      hx = crashTruck.fwd.x
      hz = crashTruck.fwd.z
      hl = Math.hypot(hx, hz) || 1
    }
    hx /= hl
    hz /= hl
    const side = Math.sign(ox * hz - oz * hx) || 1
    const sx = hz * side
    const sz = -hx * side
    const ca = Math.cos(CRASH_FRONT_ANGLE)
    const sa = Math.sin(CRASH_FRONT_ANGLE)
    crash.goal = Math.atan2(hx * ca + sx * sa, hz * ca + sz * sa)
    const nose = Math.atan2(hx, hz)
    const off = Math.atan2(Math.sin(crash.angle - nose), Math.cos(crash.angle - nose))
    crash.angle = nose + clamp(off, -CRASH_START_ANGLE, CRASH_START_ANGLE)
    const swing = Math.atan2(Math.sin(crash.goal - crash.angle), Math.cos(crash.goal - crash.angle))
    crash.spin = Math.sign(swing) || 1
    crash.lx = crashBaseLook.x
    crash.ly = crashBaseLook.y
    crash.lz = crashBaseLook.z
    crash.fov = camera.fov
    crash.placed = true
  }

  function crashCam(dt) {
    // Whatever camera ran this frame (chase, heli, fps…) is where the move starts and ends.
    crashBasePos.copy(camera.position)
    crashBaseQuat.copy(camera.quaternion)
    const baseFov = camera.fov
    aimCrashTruck()
    const reach = Math.max(4, crashBasePos.distanceTo(crashTruck.pos))
    crashBaseLook.set(0, 0, -1).applyQuaternion(crashBaseQuat).multiplyScalar(reach).add(crashBasePos)

    const f = crowd.thrownFocus(crash.focus, crash.who)
    if (!crash.placed) placeCrashCam(f)
    const { x: tx, y: ty, z: tz } = crashCenter(f)
    const follow = 1 - Math.exp(-3 * dt)
    crash.px += (tx - crash.px) * follow
    crash.py += (ty - crash.py) * follow
    crash.pz += (tz - crash.pz) * follow
    const swing = Math.atan2(Math.sin(crash.goal - crash.angle), Math.cos(crash.goal - crash.angle))
    crash.angle += swing * (1 - Math.exp(-CRASH_SWING_RATE * dt))
    crash.radius = Math.max(8, crash.radius - 0.4 * dt)
    const x = crash.px + Math.sin(crash.angle) * crash.radius
    const z = crash.pz + Math.cos(crash.angle) * crash.radius
    crashPos.set(x, Math.max(crash.py - 0.4 + crash.rise, terrainHeight(x, z) + 1.2), z)
    const aim = 1 - Math.exp(-4 * dt)
    crash.lx += (tx - crash.lx) * aim
    crash.ly += (ty - crash.ly) * aim
    crash.lz += (tz - crash.lz) * aim
    crashLook.set(crash.lx, crash.ly, crash.lz)
    crash.fov += (40 - crash.fov) * (1 - Math.exp(-1.5 * dt))

    // Travel weight: 0 on the live camera, 1 on the crash shot.
    // Ease in-out (cubic) on both legs: slow off the live camera, fast through the middle, soft landing.
    const easeInOut = (u) => {
      const c = clamp(u, 0, 1)
      return c < 0.5 ? 4 * c * c * c : 1 - (-2 * c + 2) ** 3 / 2
    }
    const w = easeInOut((crash.t - CRASH_INTO) / CRASH_TRAVEL_IN) * easeInOut((CRASH_LENGTH - crash.t) / CRASH_TRAVEL_OUT)
    camera.position.lerpVectors(crashBasePos, crashPos, w)
    camera.position.y = Math.max(camera.position.y, terrainHeight(camera.position.x, camera.position.z) + 0.8)
    look.lerpVectors(crashBaseLook, crashLook, w)
    camera.up.set(0, 1, 0)
    camera.lookAt(look)
    camera.rotateZ(0.04 * Math.sign(crash.spin) * w)
    crashQuat.copy(camera.quaternion)
    camera.quaternion.copy(crashBaseQuat).slerp(crashQuat, w)
    camera.fov = baseFov + (crash.fov - baseFov) * w
    camera.updateProjectionMatrix()
    return w
  }

  // dt is real time, simDt the slowed world's.
  function advance(dt, simDt, timeScale) {
    if (crash.on) {
      crash.t += dt
      setSlowmo((1 - timeScale) / (1 - CRASH_SCALE))
      if (crash.t >= CRASH_LENGTH) endCrash()
    } else {
      crash.rest = Math.max(0, crash.rest - simDt)
      crash.fatigue = Math.max(0, crash.fatigue - simDt / CRASH_DRAIN)
    }
  }

  // Freecam / placer keep control; everything else yields to the crash shot —
  // including the start cine and replay cuts, which used to leave you on the
  // chase cam at 20% speed with no letterbox (reads as a stalled truck).
  // cinema: another shot is on (cameras/sink.js) that puts the HUD away too.
  function update(dt, hudFree, cinema = false) {
    const crashView = crash.on && !game.placeMode && !hudFree
    document.body.classList.toggle('crash-cam', (crashView || cinema) && !game.paused)
    if (crashView) {
      try {
        // Keep the craft/driver hidden while the lens is still near the camera that hid them.
        const w = crashCam(dt)
        crash.w = w
        if (w > 0.35) {
          if (driverActor) driverActor.visible = true
          heli.root.visible = true
        }
      } catch (error) {
        game.hud.setStatus(error.message || String(error))
      }
    }
    return crashView
  }

  return { crash, crashTruck, noteCrowdHit, endCrash, crashScale, advance, update }
}

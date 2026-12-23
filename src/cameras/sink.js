// The truck going under. The big splash and the lens diving in after it run at full speed. Time slows only once both the lens and
// the truck are under. The lens watches it sink, and the picture goes dark. Then it is put back on the road.
// Shallow water gets the splash alone, seen from the live camera with water over the lens.
import * as THREE from 'three/webgpu'
import { setSlowmo } from '../slowmoAudio.js'
import { createTruckSplash } from '../truckSplash.js'
import { createUnderwater } from '../underwater.js'
import { terrainHeight, WATER_LEVEL } from '../track.js'
import { floorAt, seaAt } from '../game/sinking.js'
import { game } from '../game/state.js'
import { clamp } from '../track/math.js'
import { motionShare, smooth01 } from './spring.js'

// Everything here is in real seconds. How long the scene costs, and when it starts going dark.
const LENGTH = 4.8
const DARK = 0.75
// Under water time hangs at this scale, then the world runs on: the truck sinks slowly by itself, and the
// rivals drive away meanwhile. That is the price. In a race against a friend time never slows.
const SLOW = 0.2
// Slow motion waits for the water to close over the lens and the roof, never a timer. Then it drops in this
// fast. SLOW_UNTIL and SLOW_OUT count from there; everything else counts from the truck touching the water.
const ROOF = 2.65
const SLOW_IN = 0.12
const SLOW_UNTIL = 1.15
const SLOW_OUT = 0.7
// The lens leaves the live camera over TRAVEL, and goes under from DIP on.
const TRAVEL = 0.55
const DIP = 0.55
const DIP_TIME = 0.45
// How far round the lens goes, off the truck's nose (radians), and how fast.
const FRONT = 0.55
const START = 1.8
const SWING_RATE = 0.9
// Meters from the truck, the nearest it may come where the water is narrow, and what it needs under it.
const RADIUS = 7.6
const NEAREST = 4.6
const ROOM = 1.9
const FOV = 46

const turnTo = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from))

export function createSinkCam({ scene, car, camera, sky, grade, juice, heli, fish }) {
  const { model, velocity, driverActor } = car
  const splash = createTruckSplash(scene, seaAt)
  const underwater = createUnderwater(scene)
  const shot = { on: false, placed: false, deep: false, slow: 0, t: 0, angle: 0, goal: 0, radius: RADIUS, x: 0, y: 0, z: 0 }
  // Water on the glass, 1 as it hits. Runs off by itself.
  let wash = 0
  let under = false
  let nextGurgle = 0
  let bubbles = 0

  const basePos = new THREE.Vector3()
  const baseQuat = new THREE.Quaternion()
  const pos = new THREE.Vector3()
  const mid = new THREE.Vector3()
  const quat = new THREE.Quaternion()
  const nose = new THREE.Vector3()
  const up = new THREE.Vector3()

  // at: the truck. v: how it came. sinks: the scene follows, so the glass is wet later instead.
  function hit(at, v, sinks) {
    juice.splash(Math.hypot(v.x, v.y, v.z))
    splash.hit(at, v)
    if (!sinks) wash = 0.75
  }

  function start() {
    shot.on = true
    shot.placed = false
    shot.t = 0
    shot.deep = false
    shot.slow = 0
    under = false
  }

  function stop() {
    if (!shot.on) return
    shot.on = false
    // The road again, with the sea still running off the glass.
    if (under) wash = 1
    under = false
    setSlowmo(0)
  }

  function scale() {
    if (!shot.deep || !shot.on || game.online) return 1
    const slow = Math.min(smooth01(shot.slow / SLOW_IN), 1 - smooth01((shot.slow - SLOW_UNTIL) / SLOW_OUT))
    return 1 - (1 - SLOW) * slow
  }

  // Meters the lens can back away from the truck that way with water to be under.
  function room(angle) {
    let r = 2
    while (r < RADIUS && floorAt(shot.x + Math.sin(angle) * (r + 0.5), shot.z + Math.cos(angle) * (r + 0.5)) < WATER_LEVEL - ROOM) r += 0.5
    return r
  }

  function place() {
    shot.x = model.position.x
    shot.y = model.position.y + 1
    shot.z = model.position.z
    nose.copy(velocity).setY(0)
    if (nose.length() < 2) nose.set(0, 0, 1).applyQuaternion(model.quaternion).setY(0)
    const ahead = Math.atan2(nose.x, nose.z)
    const live = turnTo(ahead, Math.atan2(basePos.x - shot.x, basePos.z - shot.z))
    const side = Math.sign(live) || 1
    shot.angle = ahead + clamp(live, -START, START)
    // Round to the front, on the side the camera was, unless the bank is in the way there.
    let best = -Infinity
    for (let off = -2.8; off <= 2.81; off += 0.35) {
      const score = Math.min(room(ahead + off * side), RADIUS) - Math.abs(off - FRONT) * 0.8
      if (score <= best) continue
      best = score
      shot.goal = ahead + off * side
    }
    shot.radius = RADIUS
    shot.placed = true
  }

  function film(dt) {
    basePos.copy(camera.position)
    baseQuat.copy(camera.quaternion)
    const baseFov = camera.fov
    if (!shot.placed) place()
    const follow = 1 - Math.exp(-6 * dt)
    shot.x += (model.position.x - shot.x) * follow
    shot.y += (model.position.y + 1 - shot.y) * follow
    shot.z += (model.position.z - shot.z) * follow
    shot.angle += turnTo(shot.angle, shot.goal) * (1 - Math.exp(-SWING_RATE * dt))
    const down = smooth01((shot.t - DIP) / DIP_TIME)
    const near = clamp(room(shot.angle), NEAREST, RADIUS)
    shot.radius += (RADIUS + (near - RADIUS) * down - shot.radius) * (1 - Math.exp(-5 * dt))
    const x = shot.x + Math.sin(shot.angle) * shot.radius
    const z = shot.z + Math.cos(shot.angle) * shot.radius
    const sea = seaAt(x, z)
    const above = Math.max(sea + 1.7, terrainHeight(x, z) + 1.2)
    // A little under the truck, so it hangs against the bright surface.
    let below = Math.max(floorAt(x, z) + 0.8, Math.min(shot.y - 0.9, sea - 1.2))
    // High enough to see it over whatever floor lies between.
    if (down > 0) {
      for (const f of [0.15, 0.3, 0.45, 0.6]) {
        const between = floorAt(x + (shot.x - x) * f, z + (shot.z - z) * f) + 0.45
        below = Math.max(below, (between - shot.y * f) / (1 - f))
      }
      below = Math.min(below, Math.max(sea - 0.7, floorAt(x, z) + 0.8))
    }
    pos.set(x, above + (below - above) * down, z)

    const w = smooth01(shot.t / TRAVEL)
    camera.position.lerpVectors(basePos, pos, w)
    mid.set(shot.x, shot.y + 0.4 * (1 - down), shot.z)
    camera.up.set(0, 1, 0)
    camera.lookAt(mid)
    // Rocks with the water once it is in it.
    camera.rotateZ((0.05 + Math.sin(shot.t * 1.3) * 0.05 * down) * motionShare())
    quat.copy(camera.quaternion)
    camera.quaternion.copy(baseQuat).slerp(quat, w)
    camera.fov = baseFov + (FOV - baseFov) * w
    camera.updateProjectionMatrix()
    if (w > 0.35) {
      if (driverActor) driverActor.visible = true
      heli.root.visible = true
    }
  }

  // Before the world moves. dt: real time. Tells the truck's side when it is over.
  function advance(dt, sinking) {
    if (!shot.on) return
    if (!sinking.sinking) return stop()
    if (shot.deep) shot.slow += dt
    else if (under) {
      const { x, y, z } = model.position
      up.set(0, 1, 0).applyQuaternion(model.quaternion)
      shot.deep = y + Math.max(0.6, ROOF * up.y) < seaAt(x, z)
    }
    shot.t += dt
    if (shot.t >= LENGTH) sinking.finish()
  }

  // Whether the shot has the lens this frame.
  const filming = (hudFree) => shot.on && !game.placeMode && !hudFree

  // After every other camera. simDt: the slowed world's time.
  function update(dt, simDt, sinking, hudFree) {
    // Put back on the road, or a new race, since the frame began.
    if (shot.on && !sinking.sinking) stop()
    const view = filming(hudFree)
    if (view) film(dt)
    const sea = seaAt(camera.position.x, camera.position.z)
    // The live camera follows the truck down but stays dry.
    if (sinking.wet && !view && !hudFree && !game.placeMode) camera.position.y = Math.max(camera.position.y, sea + 0.7)
    const was = under
    under = view && camera.position.y < sea
    if (under && !was) {
      wash = 1
      nextGurgle = 0
      setSlowmo(1)
    }
    const live = game.paused ? 0 : dt
    if (under) {
      nextGurgle -= live
      if (nextGurgle <= 0) {
        juice.gurgle()
        nextGurgle = 0.03 + Math.random() * 0.16
      }
    }
    // A rush of air as it goes down, then a trickle.
    bubbles = shot.on && !hudFree ? 24 + 150 * Math.exp(-shot.t * 0.9) : 0
    underwater.update(simDt, { show: under, sea, rate: game.paused ? 0 : bubbles, camera, model, velocity })
    fish.update(simDt, { on: shot.on, show: under, model, camera })
    splash.update(simDt)
    sky.setUnderwater(under)
    wash = wash < 0.02 ? 0 : wash * Math.exp(-2.6 * live)
    const wet = view || (!hudFree && !game.placeMode)
    grade.water.set(live, wet ? {
      bend: ((under ? 1 : 0) + wash * 3.4) * motionShare(),
      run: Math.min(1, wash * 1.6),
      under: under ? 1 : 0,
      dark: view ? smooth01((shot.t - (LENGTH - DARK)) / (DARK * 0.9)) : 0,
    } : {})
    return view
  }

  return { shot, hit, start, scale, advance, update, filming, get under() { return under } }
}

// The truck going under. The big splash and the lens diving in after it run at full speed. Time slows only once both the lens and
// the truck are under. The lens watches it sink, and the picture goes dark. Then it is put back on the road.
// Shallow water gets the splash alone, seen from the live camera with water over the lens.
import * as THREE from 'three/webgpu'
import { setSlowmo } from '../slowmoAudio.js'
import { createLampShafts } from '../lampShafts.js'
import { createTruckSplash } from '../truckSplash.js'
import { createUnderwater } from '../underwater.js'
import { terrainHeight, WATER_LEVEL } from '../track.js'
import { floorAt, seaAt } from '../game/sinking.js'
import { CORNERS } from '../truck.js'
import { SUSPENSION } from '../vehicle.js'
import { game } from '../game/state.js'
import { clamp } from '../track/math.js'
import { motionShare, smooth01 } from './spring.js'

// Everything here is in real seconds. How long the scene costs, and when it starts going dark.
const LENGTH = 4.8
const DARK = 0.75
// Back on the road the glass stays covered this long, which hides the cut, and then the waterline runs down it.
const COVERED = 0.05
const CLEARS = 0.55
// Under water time hangs at this scale, then the world runs on: the truck sinks slowly by itself, and the
// rivals drive away meanwhile. That is the price. In a race against a friend time never slows.
const SLOW = 0.2
// Slow motion waits for the water to close over the lens and the roof, never a timer. Then it drops in this
// fast. SLOW_UNTIL and SLOW_OUT count from there; everything else counts from the truck touching the water.
const ROOF = 2.65
const SLOW_IN = 0.12
// And until the truck has rolled its good side to the lens, or slow motion would hang on its belly. At most this long.
const TURN_WAIT = 0.9
const SLOW_UNTIL = 1.15
const SLOW_OUT = 0.7
// The lens leaves the live camera over TRAVEL, and goes under from DIP on.
const TRAVEL = 0.55
const DIP = 0.55
const DIP_TIME = 0.45
// How far round the lens goes, off the truck's nose (radians), and how fast.
const FRONT = 0.85
const START = 1.8
const SWING_RATE = 0.9
// It gets round before it goes under, where nobody sees the hurry.
const SWING_DRY = 5
// How far over the truck's own floor line it looks (tangent), and how far under and over the truck's middle it may go.
const OVER = 0.14
const LOWEST = -0.9
const HIGHEST = 3.2
// Meters from the truck, the nearest it may come where the water is narrow, and what it needs under it.
const RADIUS = 7.6
const NEAREST = 4.6
const ROOM = 1.9
const FOV = 46
// Under water it drifts this far round the truck and up over it (radians), one slow way till the end: back and forth
// would look like the truck wobbling, and down would show its belly.
const ORBIT = 0.105
// The truck's outline in its own space: hood, tail, roof and the outsides of the wheels. The picture is centered on
// these as the lens sees them. The truck's middle won't do: the near end looks bigger and pulls it off to one side.
const OUTLINE = [
  [0.85, 1.15, 2.2], [0.85, 1.4, -2.1], [0.7, 2.3, -0.3], [1.1, 0, 1.45], [1.1, 0, -1.55], [1.1, 0.56, 2], [1.1, 0.56, -2.1],
].flatMap(([x, y, z]) => [new THREE.Vector3(x, y, z), new THREE.Vector3(-x, y, z)])
// Meters over a splash's waves that already count as under them.
const LAP = 0.15

// The player can still turn the front wheels, for fun: only the drawn wheels move, not the truck. How far
// (radians), how quickly they follow (1/s, real time), and the bubbles each tire sheds per radian.
const WHEEL_LOCK = 0.7
const WHEEL_RATE = 7
const WHEEL_BUBBLES = 70
// The pedals spin all four, against the water: slow to wind up, and backwards slower. Radians and bubbles a second
// at full, for each tire. The truck itself hardly moves (PADDLE in game/sinking.js).
const SPIN = 24
const SPIN_BACK = 0.6
const SPIN_UP = 3
const SPIN_DOWN = 1.6
const SPIN_BUBBLES = 150
// Hands off, all four turn at this one slow speed (radians a second), a hint that they are live.
const SPIN_IDLE = 0.5
const FRONTS = ['FL', 'FR']
const HANDS_OFF = { steer: 0, throttle: 0, brake: 0 }

const turnTo = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from))

// controls(): the player's steering (-1 left to 1 right) and pedals now, or null when nobody drives.
export function createSinkCam({ scene, car, camera, sky, grade, juice, heli, fish, controls = () => null }) {
  const { model, velocity, driverActor, truck } = car
  const { impact } = sky.water
  const splash = createTruckSplash(scene, seaAt)
  // The rivals', taken in turn, so all three can go in at once.
  const rivalSplashes = Array.from({ length: 3 }, () => createTruckSplash(scene, seaAt, 200))
  let nextSplash = 0
  const underwater = createUnderwater(scene, impact)
  const shafts = createLampShafts(scene, truck)
  const shot = { on: false, placed: false, deep: false, slow: 0, t: 0, dive: 0, turning: 0, aimAt: 0, angle: 0, goal: 0, ahead: 0, side: 1, next: 1, rise: 0, radius: RADIUS, x: 0, y: 0, z: 0, pan: 0, tilt: 0 }
  // Water on the glass, 1 as it hits. Runs off by itself.
  let wash = 0
  // How much of the glass is under water between the scene or a splash and the road, from how much it falls, and since when.
  let level = 0
  let levelFrom = 0
  let clearing = 0
  let dark = 0
  let under = false
  let nextGurgle = 0
  let bubbles = 0
  // Bubbles the turning and the spinning wheels still owe.
  let churned = 0
  let paddled = 0
  // The drowned engine and tires are being heard.
  let motor = false

  const basePos = new THREE.Vector3()
  const baseQuat = new THREE.Quaternion()
  const pos = new THREE.Vector3()
  const mid = new THREE.Vector3()
  const quat = new THREE.Quaternion()
  const nose = new THREE.Vector3()
  const up = new THREE.Vector3()
  const hubAt = new THREE.Vector3()
  const hubFacing = new THREE.Quaternion()

  // at: the truck. v: how it came. sinks: the scene follows, so the glass is wet later instead.
  function hit(at, v, sinks) {
    juice.splash(Math.hypot(v.x, v.y, v.z))
    splash.hit(at, v)
    impact.hit(at, v, WATER_LEVEL - floorAt(at.x, at.z), model.position)
    if (!sinks) wash = 0.75
  }

  // A rival going in: the splash and the waves alone, never the scene. truck: its position. Unheard from under water.
  function rivalHit(at, v, truck) {
    if (!under) juice.splash(Math.hypot(v.x, v.y, v.z), at)
    rivalSplashes[nextSplash].hit(at, v)
    nextSplash = (nextSplash + 1) % rivalSplashes.length
    impact.hit(at, v, WATER_LEVEL - floorAt(at.x, at.z), truck, camera.position)
  }

  function start() {
    shot.on = true
    shot.placed = false
    shot.t = 0
    shot.deep = false
    shot.slow = 0
    shot.dive = 0
    shot.turning = 0
    shot.aimAt = 0
    churned = 0
    paddled = 0
    car.sunkSteer = car.steerAngle ?? 0
    // From here the drawn wheels turn together, whatever each was doing on the way in.
    car.sunkSpins = CORNERS.map((_, i) => car.vehicle?.wheelRotation(i) ?? 0)
    car.sunkDrive = 0
    under = false
  }

  function stop() {
    if (!shot.on) return
    shot.on = false
    car.sunkSteer = null
    car.sunkSpins = null
    car.sunkDrive = 0
    // The road again, with the sea still running off the glass.
    if (under) wash = 1
    // Gone dark: the glass is as good as covered, and clears from there.
    if (dark > 0.5) cover(1)
    under = false
    setSlowmo(0)
  }

  function cover(amount) {
    level = levelFrom = amount
    clearing = 0
  }

  // The waterline on the glass: up as a splash ends, down again once the truck is on the road. dt: real seconds.
  // It meets the top at speed and leaves it at speed, so the picture is never plain water for long.
  function moveLevel(dt, covering) {
    if (covering) return cover(1 - Math.cos(covering * Math.PI / 2))
    if (!level) return
    // The sea running off the glass, after a splash too.
    if (!clearing) wash = Math.max(wash, 0.8 * levelFrom)
    clearing += dt
    level = levelFrom * (1 - Math.sin(clamp((clearing - COVERED) / CLEARS, 0, 1) * Math.PI / 2))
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

  // Off the truck's nose and never its belly: a front three-quarter view, on the side the camera was, unless the
  // bank is in the way there. Where the nose points and not where it was going, which differ after a tumble.
  function aim() {
    nose.set(0, 0, 1).applyQuaternion(model.quaternion).setY(0)
    if (nose.length() > 0.35) shot.ahead = Math.atan2(nose.x, nose.z)
    let best = -Infinity
    for (const side of shot.dive ? [shot.side] : [shot.side, -shot.side]) {
      for (let off = 0.3; off <= 1.4; off += 0.22) {
        const angle = shot.ahead + off * side
        const score = Math.min(room(angle), RADIUS) - Math.abs(off - FRONT) * 1.5 - (side === shot.side ? 0 : 1)
        if (score <= best) continue
        best = score
        shot.goal = angle
        shot.next = side
      }
    }
    shot.side = shot.next
  }

  // Meters over the truck's middle the lens needs, that way and that far out, to look down on the truck's own floor
  // however it leans.
  function rise(angle, r) {
    up.set(0, 1, 0).applyQuaternion(model.quaternion)
    const toward = up.x * Math.sin(angle) + up.z * Math.cos(angle)
    return clamp((r * (OVER - toward)) / Math.max(up.y, 0.35), LOWEST, HIGHEST)
  }

  function place() {
    shot.x = model.position.x
    shot.y = model.position.y + 1
    shot.z = model.position.z
    nose.copy(velocity).setY(0)
    if (nose.length() < 2) nose.set(0, 0, 1).applyQuaternion(model.quaternion).setY(0)
    shot.ahead = Math.atan2(nose.x, nose.z)
    const from = Math.atan2(basePos.x - shot.x, basePos.z - shot.z)
    nose.set(0, 0, 1).applyQuaternion(model.quaternion).setY(0)
    shot.side = Math.sign(turnTo(Math.atan2(nose.x, nose.z), from)) || 1
    shot.angle = shot.ahead + clamp(turnTo(shot.ahead, from), -START, START)
    shot.radius = RADIUS
    shot.pan = 0
    shot.tilt = 0
    shot.placed = true
  }

  // Turns the lens, already aimed at the truck, so its outline sits in the middle. Eased, so it never twitches.
  function center(dt, share) {
    let [left, right, low, high] = [Infinity, -Infinity, Infinity, -Infinity]
    quat.copy(camera.quaternion).invert()
    for (const point of OUTLINE) {
      up.copy(point).applyQuaternion(model.quaternion).add(model.position).sub(camera.position).applyQuaternion(quat)
      const deep = Math.max(0.5, -up.z)
      left = Math.min(left, up.x / deep)
      right = Math.max(right, up.x / deep)
      low = Math.min(low, up.y / deep)
      high = Math.max(high, up.y / deep)
    }
    const ease = 1 - Math.exp(-5 * dt)
    shot.pan += (-Math.atan((left + right) / 2) - shot.pan) * ease
    shot.tilt += (Math.atan((low + high) / 2) - shot.tilt) * ease
    camera.rotateY(shot.pan * share)
    camera.rotateX(shot.tilt * share)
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
    if (shot.t >= shot.aimAt) {
      shot.aimAt = shot.t + 0.1
      aim()
    }
    shot.angle += turnTo(shot.angle, shot.goal) * (1 - Math.exp(-(shot.dive ? SWING_RATE : SWING_DRY) * dt))
    const down = smooth01((shot.t - DIP) / DIP_TIME)
    const drift = ORBIT * smooth01((shot.t - DIP) / (LENGTH - DIP)) * motionShare()
    // Toward the nose, the way it is already swinging.
    const angle = shot.angle - drift * shot.side
    const near = clamp(room(angle), NEAREST, RADIUS)
    shot.radius += (RADIUS + (near - RADIUS) * down - shot.radius) * (1 - Math.exp(-5 * dt))
    const x = shot.x + Math.sin(angle) * shot.radius
    const z = shot.z + Math.cos(angle) * shot.radius
    const sea = seaAt(x, z)
    const above = Math.max(sea + 1.7, terrainHeight(x, z) + 1.2)
    shot.rise += (rise(angle, shot.radius) - shot.rise) * (1 - Math.exp(-(shot.dive ? 3 : 12) * dt))
    // As low as it can go without seeing the belly, so the truck hangs against the bright surface.
    let below = Math.max(floorAt(x, z) + 0.8, Math.min(shot.y + shot.rise + drift * shot.radius, sea - 0.8))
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
    center(dt, down)
    // Rocks with the water once it is in it.
    camera.rotateZ((0.05 + Math.sin(shot.t * 1.3) * 0.015 * down) * motionShare())
    quat.copy(camera.quaternion)
    camera.quaternion.copy(baseQuat).slerp(quat, w)
    camera.fov = baseFov + (FOV - baseFov) * w
    camera.updateProjectionMatrix()
    if (w > 0.35) {
      if (driverActor) driverActor.visible = true
      heli.root.visible = true
    }
  }

  function shed(corners, how, count) {
    for (const corner of corners) {
      const { hub, radius } = truck.wheels[corner]
      hub.getWorldPosition(hubAt)
      hub.getWorldQuaternion(hubFacing)
      underwater.churn(hubAt, hubFacing, radius, how, velocity, count)
    }
  }

  // Moves the drawn wheels on the real clock, so they answer at once in slow motion too.
  function moveWheels(dt) {
    // Null once the truck is back on the road.
    if (car.sunkSteer == null) return
    const { steer, throttle, brake } = controls() ?? HANDS_OFF
    turnWheels(dt, steer)
    spinWheels(dt, throttle - brake * SPIN_BACK)
  }

  function spinWheels(dt, pedal) {
    const rate = Math.abs(pedal) > 0.02 ? SPIN_UP : SPIN_DOWN
    car.sunkDrive += (pedal - car.sunkDrive) * (1 - Math.exp(-rate * dt))
    if (Math.abs(car.sunkDrive) < 0.01) car.sunkDrive = 0
    const turned = (car.sunkDrive * SPIN + SPIN_IDLE) * dt
    for (let i = 0; i < car.sunkSpins.length; i++) car.sunkSpins[i] += turned
    paddled += Math.abs(car.sunkDrive) * SPIN_BUBBLES * dt
    const count = Math.floor(paddled)
    paddled -= count
    if (count) shed(CORNERS, { spin: car.sunkDrive }, count)
  }

  function turnWheels(dt, steer) {
    const was = car.sunkSteer
    let angle = was + (-steer * WHEEL_LOCK - was) * (1 - Math.exp(-WHEEL_RATE * dt))
    if (Math.abs(angle) < 1e-4) angle = 0
    // A tire pushed up into its arch on the seabed has less room to turn.
    if (angle) {
      const { restLength, tireRoom } = SUSPENSION
      const rise = restLength - Math.min(car.vehicle.drawnLength(0), car.vehicle.drawnLength(1))
      while (Math.abs(angle) > 0.02 && tireRoom(angle) < rise) angle -= Math.sign(angle) * 0.02
    }
    car.sunkSteer = angle
    const turned = angle - was
    churned += Math.abs(turned) * WHEEL_BUBBLES
    const count = Math.floor(churned)
    if (!count) return
    churned -= count
    shed(FRONTS, { turning: Math.sign(turned) }, count)
  }

  // Before the world moves. dt: real time. Tells the truck's side when it is over.
  function advance(dt, sinking) {
    if (!shot.on) return
    if (!sinking.sinking) return stop()
    if (shot.deep) shot.slow += dt
    else if (under) {
      const { x, y, z } = model.position
      up.set(0, 1, 0).applyQuaternion(model.quaternion)
      const sunk = y + Math.max(0.6, ROOF * up.y) < seaAt(x, z)
      // How far over the truck's own floor line the lens is.
      const over = mid.set(x, y + 1, z).sub(camera.position).negate().normalize().dot(up)
      if (sunk) shot.turning += dt
      shot.deep = sunk && (over > 0 || shot.turning > TURN_WAIT)
    }
    moveWheels(dt)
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
    impact.update(simDt)
    // A wave from the splash can close over the lens before the sea does.
    const calm = seaAt(camera.position.x, camera.position.z)
    const sea = calm + Math.max(0, view ? impact.shapeAt(camera.position.x, camera.position.z) : 0)
    // The live camera follows the truck down but stays dry.
    if (sinking.wet && !view && !hudFree && !game.placeMode) camera.position.y = Math.max(camera.position.y, sea + 0.7)
    const was = under
    // While the waves run it counts a little early: a frame too late and the lens would look through a gap in the sea.
    under = view && camera.position.y < sea + (impact.live ? LAP : 0)
    if (under && !was) {
      wash = 1
      shot.dive ||= shot.t
      nextGurgle = 0
      setSlowmo(1)
      juice.cutSplash()
    }
    const live = game.paused ? 0 : dt
    if (under) {
      // Thrashing tires bubble faster.
      nextGurgle -= live * (1 + 1.5 * Math.abs(car.sunkDrive ?? 0))
      if (nextGurgle <= 0) {
        juice.gurgle()
        nextGurgle = 0.03 + Math.random() * 0.16
      }
    }
    if (under && car.sunkDrive) {
      motor = true
      juice.driveSunk(game.paused ? 0 : Math.abs(car.sunkDrive))
    } else if (motor) {
      motor = false
      juice.driveSunk(null)
    }
    shafts.update(simDt, { show: under, level: sea })
    // The slam churns up a cloud of bubbles, then a trickle, and one last rush as the cab fills.
    const breath = sinking.aired >= 0 ? 510 * Math.exp(-sinking.aired * 2.5) : 0
    bubbles = shot.on && !hudFree ? 72 + 450 * Math.exp(-shot.t * 0.9) + breath : 0
    underwater.update(simDt, { live, show: under, sea: calm, rate: game.paused ? 0 : bubbles, force: Math.exp(-shot.t * 0.9), camera, model, velocity })
    fish.update(simDt, { on: shot.on, show: under, model, camera })
    splash.update(simDt)
    for (const one of rivalSplashes) one.update(simDt)
    impact.show(!under)
    sky.setUnderwater(under)
    moveLevel(live, sinking.covering)
    dark = view ? 1 - Math.cos(clamp((shot.t - (LENGTH - DARK)) / (DARK * 0.95), 0, 1) * Math.PI / 2) : 0
    wash = wash < 0.02 ? 0 : wash * Math.exp(-2.6 * live)
    const wet = view || (!hudFree && !game.placeMode)
    grade.water.set(live, wet ? {
      bend: ((under ? 1 : 0) + wash * 3.4) * motionShare(),
      run: Math.min(1, wash * 1.6),
      under: under ? 1 : 0,
      dark,
      level,
    } : {})
    return view
  }

  return { shot, hit, rivalHit, start, scale, advance, update, filming, get under() { return under }, get side() { return shot.side } }
}

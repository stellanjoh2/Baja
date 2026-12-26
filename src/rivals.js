import * as THREE from 'three/webgpu'
import { DIFFICULTY, DRIVERS, RACE_DISTANCE, createRacer, driveRacer, settleRacer, startRacer } from './ai.js'
import { createSinking, depthAt, seaAt } from './game/sinking.js'
import { noteEarned, REWARD, STUCK_IT_DELAY, stuckIt } from './nitroEarned.js'
import { gridPose, groundColorAt, onPavement, pavedShare } from './track.js'
import { CORNERS, paintTruck, poseWheels, rigTruck } from './truck.js'
import { applyDrag, createTruckBody, createVehicle, fillNitro } from './vehicle.js'

// Last on the grid so the player has to chase.
export const PLAYER_SLOT = 3
const RIVAL_SLOTS = [0, 1, 2]
const tmp = new THREE.Vector3()
// Seconds a rival is left in the water: until it has all but gone under, so it isn't seen to vanish.
const SPLASH_SECONDS = 2.4
const DROWNED = { throttle: 0, brake: 0, steer: 0, pitch: 0, handbrake: false, nitro: 0 }

// AI trucks: physics bodies driven by ai.js, and the models that follow them.
export function createRivals(world, scene, template) {
  const list = DRIVERS.map((spec, i) => {
    const model = template.clone(true)
    paintTruck(model, spec.color)
    scene.add(model)
    const rig = rigTruck(model)
    const body = createTruckBody(world)
    const vehicle = createVehicle(world, body, rig.corners, pavedShare)
    const racer = createRacer(world, body, vehicle, spec)
    return {
      spec,
      slot: RIVAL_SLOTS[i],
      model,
      rig,
      body,
      vehicle,
      racer,
      view: { isPlayer: false, progress: 0 },
      // Set while a friend drives this truck (net/remoteTruck.js).
      remote: null,
      inWater: false,
      prevPos: new THREE.Vector3(),
      prevQuat: new THREE.Quaternion(),
      currPos: new THREE.Vector3(),
      currQuat: new THREE.Quaternion(),
      velocity: new THREE.Vector3(),
      heading: new THREE.Vector3(),
      emit: [0, 0, 0, 0],
      contacts: rig.corners.map((corner) => ({ x: 0, y: 0, z: 0, grounded: false, paved: false, slip: 0, front: corner.front, color: [0, 0, 0] })),
      grounded: 4,
      impact: 0,
      // Seconds left until a clean landing is paid. 0 when none is due.
      stuckItIn: 0,
      nitroVisual: 0,
      braking: false,
      reversing: false,
    }
  })
  const brakeListeners = new Set()
  // game/truckLife.js, which drives a rival itself through the pits and after it has blown up.
  let life = null

  // Told of every rival that hits the water: (at, velocity, its position).
  let onWater = null
  for (const r of list) {
    // The splash alone: the sinking scene is the player's.
    r.racer.water = createSinking({
      body: r.body,
      canSink: () => false,
      splashSeconds: SPLASH_SECONDS,
      onSplash(at, v) {
        onWater?.(at, v, r.model.position)
        life?.hitWater(r.racer)
      },
    })
  }

  // A friend's truck sinks on their screen and is only followed here, so its splash is set off by where it is.
  function watchWater(r) {
    const p = r.body.translation()
    const sea = seaAt(p.x, p.z)
    if (p.y > sea) r.inWater = false
    else if (!r.inWater && p.y < sea - 0.3 && depthAt(p.x, p.z) > 1) {
      r.inWater = true
      onWater?.(p, r.body.linvel(), r.model.position)
    }
  }

  function capture(r, pos, quat) {
    const t = r.body.translation()
    const q = r.body.rotation()
    pos.set(t.x, t.y, t.z)
    quat.set(q.x, q.y, q.z, q.w)
  }

  function payLanding(r) {
    r.stuckItIn = 0
    if (r.gone || r.out || r.remote) return
    fillNitro(r.racer.tank, REWARD.stuckIt)
    noteEarned(r.racer, REWARD.stuckIt)
  }

  function viewsFor(self, player) {
    const out = [player]
    for (const r of list) {
      if (r === self || r.gone) continue
      Object.assign(r.view, r.racer.me)
      r.view.progress = r.racer.progress.value
      // A friend drives it: on the computer that drives the rivals, only friends' trucks are remote.
      r.view.human = !!r.remote
      out.push(r.view)
    }
    return out
  }

  return {
    list,
    connectLife(made) { life = made },
    connectWater(listener) { onWater = listener },
    // `start` is one of START_POINTS, or null for the start line. `difficulty` is a key of DIFFICULTY in ai.js.
    reset(start = null, difficulty = 'hard') {
      for (const r of list) {
        r.racer.level = DIFFICULTY[difficulty] ?? DIFFICULTY.hard
        startRacer(r.racer, gridPose(r.slot, start?.s), !!start)
        capture(r, r.prevPos, r.prevQuat)
        r.grounded = 4
        r.stuckItIn = 0
        r.racer.earned = 0
      }
    },
    beforeStep() {
      for (const r of list) {
        capture(r, r.prevPos, r.prevQuat)
        r.vehicle.rememberStep()
      }
    },
    // phase: 'racing' drives; anything else holds them on the brakes.
    drive(dt, phase, player) {
      for (const r of list) {
        const before = r.vehicle.grounded
        const vy = r.body.linvel().y
        const { airTime } = r.racer
        if (r.stuckItIn > 0 && (r.stuckItIn -= dt) <= 0) payLanding(r)
        if (life?.drive(r.racer, dt, viewsFor(r, player), phase)) { /* The pits or the wreck have it. */ }
        else if (r.remote) r.remote.drive(dt, phase === 'countdown')
        else if (r.racer.water.wet) {
          Object.assign(r.racer.input, DROWNED)
          r.vehicle.step(dt, r.racer.input)
          r.racer.water.hold(dt)
          applyDrag(r.body, dt)
        } else {
          driveRacer(r.racer, dt, viewsFor(r, player), phase)
          // The player's rule, and the player's pay (simulate.js).
          if (phase === 'racing' && before === 0 && r.vehicle.grounded > 0 && vy < -2.5 && stuckIt(airTime, r.body.rotation(), r.body.angvel())) r.stuckItIn = STUCK_IT_DELAY
        }
        if (before === 0 && r.vehicle.grounded > 0 && vy < -2.5) r.impact = Math.max(r.impact, -vy)
        r.grounded = r.vehicle.grounded
        r.reversing = r.vehicle.reversing
        const braking = r.vehicle.braking
        if (braking !== r.braking) {
          r.braking = braking
          for (const listener of brakeListeners) listener(r, braking)
        }
      }
    },
    // listener(rival, braking) fires when a rival presses or releases the brake pedal.
    onBrake(listener) {
      brakeListeners.add(listener)
      return () => brakeListeners.delete(listener)
    },
    settle(dt, phase, player, raceTime) {
      for (const r of list) {
        if (r.remote) {
          watchWater(r)
          continue
        }
        if (life?.away(r.racer)) life.settle(r.racer, raceTime)
        else settleRacer(r.racer, dt, viewsFor(r, player), phase, raceTime)
      }
    },
    sync(alpha, dt, juice) {
      for (const r of list) {
        if (r.gone) continue
        capture(r, r.currPos, r.currQuat)
        r.model.position.lerpVectors(r.prevPos, r.currPos, alpha)
        r.model.quaternion.slerpQuaternions(r.prevQuat, r.currQuat, alpha)
        r.model.updateMatrixWorld()
        r.rig.cargo.update(dt, r.body)
        r.rig.antenna.update(dt, r.body)
        r.rig.tires.update(dt, r.vehicle)
        poseWheels(r.rig, r.vehicle, r.vehicle.drawnSteer(alpha), alpha, null)
        const v = r.body.linvel()
        r.velocity.set(v.x, v.y, v.z)
        r.heading.set(0, 0, 1).applyQuaternion(r.model.quaternion)
        const pace = Math.max(0, r.heading.x * r.velocity.x + r.heading.z * r.velocity.z)
        const boosting = r.racer.input.nitro > 0
        r.nitroVisual = r.rig.flame.update(boosting, dt, dt > 0 ? {
          throttle: r.racer.input.throttle ?? 0,
          speed: pace,
        } : null)
        if (r.rig.flame.bang) juice.crackle(r.model.position.x, r.model.position.z, r.rig.flame.bang, r.rig.flame.tip)
        if (r.rig.flame.soot > 0) {
          juice.exhaust(dt, r.rig.flame.pipes, r.rig.flame.sootEmit, r.rig.flame.soot, r.velocity, r.heading)
        }
        r.rig.lamps.update(r.braking, r.reversing, dt)
        r.rig.corners.forEach((_, i) => {
          const c = r.contacts[i]
          const wheel = r.rig.wheels[CORNERS[i]]
          wheel.wheel.getWorldPosition(tmp)
          c.x = tmp.x
          c.y = tmp.y - wheel.radius + r.rig.tires.drop(i)
          c.z = tmp.z
          c.grounded = r.vehicle.wheelIsInContact(i)
          c.slip = r.vehicle.wheelSlip(i)
          c.paved = c.grounded && onPavement(c.x, c.y, c.z)
          if (c.grounded) groundColorAt(c.x, c.z, c.color)
        })
        juice.trail(dt, {
          wheels: r.contacts,
          velocity: r.velocity,
          heading: r.heading,
          impact: r.impact,
          frontSlam: r.vehicle.takeFrontSlam(),
          slamShare: 0.5,
          position: r.model.position,
          nitro: r.nitroVisual,
          // Rival clouds fill the screen when you sit in their wake, so they emit at a quarter.
          rate: 0.25,
        }, r.emit)
        r.impact = 0
      }
    },
    // Rivals still in the race.
    running: () => list.filter((r) => !r.out),
    finishedCount() {
      let n = 0
      for (const r of list) if (r.racer.progress.value >= RACE_DISTANCE) n++
      return n
    },
    // except: the one drawn as the player's own, if any.
    markers(except = null) {
      return list.filter((r) => !r.out && r !== except).map((r) => {
        const hex = r.paint ?? r.spec.color
        return { x: r.model.position.x, z: r.model.position.z, color: `#${hex.toString(16).padStart(6, '0')}` }
      })
    },
  }
}

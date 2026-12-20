// One physics step of the race, and putting the truck back on the road when it needs it.
import * as THREE from 'three/webgpu'
import { advanceProgress, driveRacer, freePose, observe } from '../ai.js'
import { crossedGate, onGate, tick } from '../race.js'
import { GATES, gridPose, isOffLimits, pointAtT, TRACK_HALF, TRACK_LENGTH } from '../track.js'
import { AIR, airControl, applyDrag, placeBody, stepNitro } from '../vehicle.js'
import { clamp } from '../track/math.js'
import { readInput } from './input.js'
import { game } from './state.js'

// The truck is stuck after this long on the pedals without getting this many meters away.
const STUCK_SECONDS = 4
const STUCK_RADIUS = 3

// Roof within about 26° of upright, and not still tumbling. Yaw rate does not count.
function landingLevel(rotation, angvel) {
  const qx = rotation.x
  const qy = rotation.y
  const qz = rotation.z
  const qw = rotation.w
  const ux = 2 * (qx * qy - qz * qw)
  const uy = 1 - 2 * (qx * qx + qz * qz)
  const uz = 2 * (qw * qx + qy * qz)
  if (uy < 0.9) return false
  const yaw = angvel.x * ux + angvel.y * uy + angvel.z * uz
  const spin = angvel.x * angvel.x + angvel.y * angvel.y + angvel.z * angvel.z - yaw * yaw
  return spin < 1.35 * 1.35
}

export function createSimulation({ world, race, car, rivals, truckBodies, props, juice, chase, crashCam, contacts, visuals }) {
  const { model, truck, body, vehicle, nitro } = car
  const playerRacer = car.racer
  const playerView = car.view
  const playerProgress = car.progress
  const { fences, crowd, cones } = props
  const { landCam, kick: kickCam } = chase
  const { detectBumps, noteFenceBreak } = contacts
  let resetHeld = false
  let upsideTime = 0
  let stuckTime = 0
  // Where the stuck clock started. Getting STUCK_RADIUS away from it clears the clock.
  const stuckAt = { x: 0, z: 0 }
  // Set once the whole truck has been off the ground for a moment. Each axle clears its own
  // on touchdown, so it thuds once per jump and not over every ripple or wheelie.
  const JUMP_AIR = 0.15
  const axleInAir = [false, false]
  const up = new THREE.Vector3()
  const tmpA = new THREE.Vector3()

  // Back on the road where the truck last had it, or just before a checkpoint it missed.
  function resetCar(reason) {
    if (race.phase === 'countdown') {
      respawn(reason, gridPose(car.slot, car.startPoint?.s))
      return
    }
    let s = car.roadS - 3
    if (race.phase === 'racing') {
      const gateS = pointAtT(GATES[race.nextGate].t).s
      const past = (car.roadS - gateS + TRACK_LENGTH) % TRACK_LENGTH
      if (past < TRACK_LENGTH / 2) s = gateS - 6
    }
    respawn(reason, freePose(rivals.list.map((r) => r.racer.me), s))
  }

  function respawn(reason, pose) {
    placeBody(body, vehicle, pose)
    car.hasLanded = false
    car.grounded = 0
    car.airTime = 0
    car.steerAngle = 0
    upsideTime = 0
    stuckTime = 0
    chase.settle()
    car.landingImpact = 0
    axleInAir.fill(false)
    game.cameraSnap = true
    visuals.rememberStep()
    if (game.autoRace) {
      playerRacer.airTime = 0
      playerRacer.upsideTime = 0
      playerRacer.stuckTime = 0
      playerRacer.reverseTime = 0
      playerRacer.lostTime = 0
      playerRacer.wrongTime = 0
      playerRacer.danger = 0
      playerRacer.avoidW = 0
      playerRacer.nitroOn = false
    }
    if (!reason) return
    car.resetNote = reason
    car.resetNoteUntil = performance.now() + 2200
    game.hud.flash()
  }

  function simulate(dt) {
    // Photo mode borrows the driving keys, so time rolled on there keeps the pedals it was frozen with.
    let input = game.photo.on ? { ...car.input, reset: false } : readInput()
    const risingReset = input.reset && !resetHeld
    resetHeld = input.reset
    if (risingReset) resetCar('Reset')
    if (!game.autoRace) {
      if (race.phase === 'countdown' || race.phase === 'finished') {
        input.throttle = 0
        input.brake = 0
        input.steer = 0
        input.pitch = 0
        // Handbrake, not the pedal: holding the pedal at a stop is reverse.
        input.handbrake = true
        input.nitro = false
      }
      input.nitro = stepNitro(nitro, input.nitro && input.throttle > 0.1, dt)
    }

    // Rivals drive the same world, so they think and push forces before the shared step.
    const aiPhase = race.phase === 'finished' ? 'racing' : race.phase
    observe(body, vehicle, playerView)
    playerView.progress = advanceProgress(playerProgress, playerView.s)
    if (playerView.dist < TRACK_HALF) car.roadS = playerView.s
    rivals.beforeStep()
    rivals.drive(dt, aiPhase, playerView)

    const before = body.translation()
    const rotation = body.rotation()
    const velocity = body.linvel()
    model.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w)

    const leftGround = car.grounded === 0
    if (game.autoRace) {
      playerRacer.progress.value = playerProgress.value
      const others = rivals.list.map((r) => {
        Object.assign(r.view, r.racer.me)
        r.view.progress = r.racer.progress.value
        r.view.isPlayer = false
        return r.view
      })
      driveRacer(playerRacer, dt, others, race.phase)
      input = playerRacer.input
      input.padName = 'Auto-race'
      input.reset = false
      nitro.amount = playerRacer.tank.amount
      nitro.active = input.nitro > 0
    } else {
      vehicle.step(dt, input)
    }
    car.steerAngle = vehicle.steerAngle
    car.grounded = vehicle.grounded

    const fellFor = car.airTime
    car.airTime = car.grounded === 0 ? car.airTime + dt : 0
    if (!game.autoRace) {
      if (car.grounded === 0 && car.hasLanded && car.airTime > AIR.delay) {
        airControl(body, input.pitch, input.steer, dt)
        body.setGravityScale(AIR.gravity, true)
      } else {
        body.setGravityScale(1, true)
      }
      applyDrag(body, dt)
    }

    if (car.hasLanded && leftGround && car.grounded > 0 && velocity.y < -2.5) {
      const hit = -velocity.y
      car.landingImpact = Math.max(car.landingImpact, hit)
      // Harder landings dip the chase cam further. The spring returns it, overshooting once.
      const intensity = clamp((hit - 2.5) / 12, 0, 1.25)
      const rollSign = Math.abs(landCam.roll) + Math.abs(landCam.rollV) > 0.002
        ? Math.sign(landCam.rollV || landCam.roll)
        : (Math.random() < 0.5 ? -1 : 1)
      // A real jump held flat is a stick: a sip of nitro, and the camera only settles.
      // Crooked, or still rotating, keeps the full slam.
      const ang = body.angvel()
      const stuck = fellFor > 0.4 && landingLevel(model.quaternion, ang)
      kickCam(intensity, rollSign, stuck ? 0.42 : 1.25)
      if (stuck) {
        const tank = game.autoRace ? playerRacer.tank : nitro
        tank.amount = Math.min(1, tank.amount + 0.2)
        if (game.autoRace) nitro.amount = tank.amount
        game.hud.callout('STUCK IT')
      }
    }
    if (car.hasLanded && car.airTime > JUMP_AIR) axleInAir.fill(true)
    for (let axle = 0; axle < 2; axle++) {
      const left = axle * 2
      if (!axleInAir[axle] || !(vehicle.wheelIsInContact(left) || vehicle.wheelIsInContact(left + 1))) continue
      axleInAir[axle] = false
      // The axle's own drop, not the truck's: the rear slaps down as the body pitches over the front.
      tmpA.set(0, 0, truck.corners[left].z).applyQuaternion(model.quaternion)
      const at = body.velocityAtPoint({ x: before.x + tmpA.x, y: before.y + tmpA.y, z: before.z + tmpA.z })
      if (at.y < -1.5) juice.landing(-at.y, axle === 1)
    }
    if (car.grounded > 0) car.hasLanded = true

    contacts.beforeStep()
    fences.hit(truckBodies, dt, noteFenceBreak)
    world.step()
    detectBumps(dt)
    crowd.hit(truckBodies).forEach((n, who) => { if (n > 0) crashCam.noteCrowdHit(n, who, contacts.clock) })
    cones.hit(truckBodies)
    if (!game.online) {
      cones.takeKnocks()
      fences.takeKnocks()
      crowd.takeKnocks()
    }
    // Online races keep countdown and race time on the shared clock (net/friendRace.js).
    if (game.online) {
      if (race.gateLock > 0) race.gateLock -= dt
    } else {
      tick(race, dt)
    }
    rivals.settle(dt, aiPhase, playerView, race.raceTime)
    game.online?.settle(race.phase)
    if (race.phase === 'countdown') {
      body.setLinvel({ x: 0, y: 0, z: 0 }, true)
      body.setAngvel({ x: 0, y: 0, z: 0 }, true)
    } else if (race.phase === 'racing' || race.phase === 'menu') {
      const pos = body.translation()
      for (let i = 0; i < GATES.length; i++) {
        if (!crossedGate(before.x, before.z, pos.x, pos.z, GATES[i])) continue
        // HUD-free driving uses checkpoints without starting a timed race.
        if (race.phase === 'menu') race.lastGate = i
        else {
          const gate = onGate(race, i)
          if (gate.finished) {
            car.finishPlace = 1 + rivals.finishedCount()
            juice.startLine()
          }
        }
      }
    }

    const rotNow = body.rotation()
    model.quaternion.set(rotNow.x, rotNow.y, rotNow.z, rotNow.w)
    up.set(0, 1, 0).applyQuaternion(model.quaternion)
    if (up.y < 0.35) upsideTime += dt
    else upsideTime = 0
    if (upsideTime > 3) {
      resetCar('Flipped')
      return input
    }

    // Stuck is judged by ground covered, not speed or wheel contact, so rocking in a wedge
    // and hanging on an object with the wheels in the air both count. Parking doesn't,
    // and neither does a burnout on the handbrake.
    const pos = body.translation()
    const pedal = (input.throttle > 0.15 || input.brake > 0.15) && !input.handbrake
    const beached = car.grounded === 0 && race.phase !== 'countdown'
    if (Math.hypot(pos.x - stuckAt.x, pos.z - stuckAt.z) > STUCK_RADIUS) {
      stuckAt.x = pos.x
      stuckAt.z = pos.z
      stuckTime = 0
    } else if (pedal || beached) stuckTime += dt
    if (stuckTime > STUCK_SECONDS) {
      resetCar('Stuck')
      return input
    }

    if (isOffLimits(pos.x, pos.y, pos.z)) {
      resetCar('Off the track')
      return input
    }
    return input
  }

  return { simulate, respawn, resetCar }
}

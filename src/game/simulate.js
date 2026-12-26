// One physics step of the race, and putting the truck back on the road when it needs it.
import * as THREE from 'three/webgpu'
import { advanceProgress, driveRacer, freePose, observe } from '../ai.js'
import { crossedGate, nextGateOnRoad, onGate, tick } from '../race.js'
import { GATES, gridPose, isOffLimits, nearestOnTrack, pointAtS, pointAtT, TRACK_HALF, TRACK_LENGTH } from '../track.js'
import { createOwnStretch } from '../ownStretch.js'
import { createBarrierGlide } from '../barrierGlide.js'
import { createCrashBounce } from '../crashBounce.js'
import { AIR, airControl, applyDrag, createDriftNitro, inPowerDrift, placeBody, stepDriftNitro, stepNitro } from '../vehicle.js'
import { clamp } from '../track/math.js'
import { readInput } from './input.js'
import { STUCK_IT_DELAY, stuckIt } from '../nitroEarned.js'
import { REWARD, rewardNitro } from './nitroReward.js'
import { createPowerslide } from './powerslide.js'
import { game } from './state.js'

// The truck is stuck after this long on the pedals without getting this many meters away.
const STUCK_SECONDS = 4
const STUCK_RADIUS = 3

// The driver may run this far past the reset line (m), for this long (s), to steer back onto the road.
// Falling off a drop or into the water still counts at once.
const OFF_SLACK = 8
const OFF_SECONDS = 2.5

// A missed checkpoint only pulls the truck back if it has just slipped past.
const GATE_PULLBACK = 40
// Still beside this stretch, including the shoulder and a wide hairpin.
const STRETCH_DIST = 16

// A powerslide may run this far past the edge of the road (m), and a sideways jolt of this many m/s in one
// step is a hit.
const SLIDE_EDGE = 1
const SLIDE_HIT = 1.5

function wrapS(s) {
  return ((s % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH
}

function gapS(from, to) {
  let d = wrapS(to - from)
  if (d > TRACK_LENGTH / 2) d -= TRACK_LENGTH
  return d
}

// Distance to this stretch of road, ignoring a hairpin's other leg.
function stretchDist(x, z, roadS) {
  let best = Infinity
  for (let d = -8; d <= 16; d++) {
    const p = pointAtS(roadS + d)
    best = Math.min(best, Math.hypot(x - p.x, z - p.z))
  }
  return best
}

function finishGate(race, car, rivals, juice, gate) {
  if (!gate.finished) return
  car.finishPlace = 1 + rivals.finishedCount()
  juice.startLine()
}

export function createSimulation({ world, race, car, rivals, truckBodies, props, juice, chase, crashCam, contacts, visuals, sinking, life }) {
  const { model, truck, body, vehicle, nitro } = car
  const playerRacer = car.racer
  const playerView = car.view
  const playerProgress = car.progress
  const { fences, crowd, cones, looseCacti, beachBalls } = props
  const { landCam, kick: kickCam } = chase
  const { detectBumps, noteFenceBreak, noteScrape, noteCrash } = contacts
  const barrierGlide = createBarrierGlide()
  const crashBounce = createCrashBounce(world, body)
  const driftNitro = createDriftNitro()
  // A fence broken or a knock on a barrier in this step: a crash to the powerslide, even without a jolt.
  let knocked = false
  const powerslide = createPowerslide((good, slide) => {
    if (!good) return
    rewardNitro(car, REWARD.powerslide)
    // For what the rivals say (rivalTalk.js).
    car.slides = (car.slides ?? 0) + 1
    car.slideTime = slide.time
    game.hud.endSlide(true)
    game.hud.callout('POWERSLIDE!', 1, true)
  }, () => game.hud.callout('POWERSLIDE FAILED', 1, false, true), () => game.hud.endSlide(false))
  let resetHeld = false
  let upsideTime = 0
  let stuckTime = 0
  let offTime = 0
  // Seconds left until a clean landing gets its reward. 0 when none is due.
  let stuckItIn = 0
  // Where the stuck clock started. Getting STUCK_RADIUS away from it clears the clock.
  const stuckAt = { x: 0, z: 0 }
  // Set once the whole truck has been off the ground for a moment. Each axle clears its own
  // on touchdown, so it thuds once per jump and not over every ripple or wheelie.
  const JUMP_AIR = 0.15
  const axleInAir = [false, false]
  const up = new THREE.Vector3()
  const tmpA = new THREE.Vector3()
  // Last in-bounds spot, so shoulder progress can follow the truck's own motion.
  let roadPrev = null
  let lastIn = null
  const stretch = createOwnStretch()
  // The nearest spot on the lap one step ago, for the checkpoints. Null after a respawn.
  let gateFromS = null

  // Back on the road in the stretch the truck last had, a few meters behind.
  function resetCar(reason) {
    if (race.phase === 'countdown') {
      respawn(reason, gridPose(car.slot, car.startPoint?.s))
      return
    }
    let s = car.roadS
    // If tracking lagged on a hairpin, the last in-bounds spot still names this stretch.
    if (lastIn) {
      const hit = nearestOnTrack(lastIn.x, lastIn.z)
      const ahead = gapS(car.roadS, hit.s)
      if (ahead > -10 && ahead < 55) s = hit.s
    }
    s -= 3
    if (race.phase === 'racing') {
      const gateS = pointAtT(GATES[race.nextGate].t).s
      const past = wrapS(s - gateS)
      if (past < GATE_PULLBACK) s = gateS - 6
    }
    respawn(reason, freePose(rivals.list.map((r) => r.racer.me), s))
  }

  function respawn(reason, pose) {
    placeBody(body, vehicle, pose)
    powerslide.reset()
    stuckItIn = 0
    car.slideCharge = 0
    crashBounce.reset()
    sinking.reset()
    car.wet = false
    car.roadS = nearestOnTrack(pose.x, pose.z).s
    stretch.place(car.roadS)
    roadPrev = null
    gateFromS = null
    lastIn = { x: pose.x, z: pose.z }
    car.hasLanded = false
    car.grounded = 0
    car.airTime = 0
    car.steerAngle = 0
    car.sunkSteer = null
    car.sunkSpins = null
    car.sunkDrive = 0
    upsideTime = 0
    stuckTime = 0
    offTime = 0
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
    // Out of the water the glass is already covered, and clears by itself (cameras/sink.js).
    if (reason !== 'Sunk' && reason !== 'Splashdown') game.hud.flash()
  }

  function simulate(dt) {
    // Photo mode borrows the driving keys, so time rolled on there keeps the pedals it was frozen with.
    let input = game.photo.on ? { ...car.input, reset: false } : readInput()
    const risingReset = input.reset && !resetHeld
    resetHeld = input.reset
    // Going under costs its few seconds: no way out of the scene.
    // Nor out of the pits, nor back from the dead.
    if (risingReset && !sinking.sinking && !life.holds(0)) resetCar('Reset')
    // The pits have the truck, or it has blown up: nothing here may drive it or put it back on the road.
    life.step(dt, input.steer)
    const held = life.holds(0)
    if (stuckItIn > 0) {
      stuckItIn -= dt
      if (stuckItIn <= 0) {
        stuckItIn = 0
        rewardNitro(car, REWARD.stuckIt)
        game.hud.callout('STUCK IT', 1, true)
      }
    }
    if (!game.autoRace) {
      if (race.phase === 'countdown' || race.phase === 'finished' || held) {
        input.throttle = 0
        input.brake = 0
        input.steer = 0
        input.pitch = 0
        // Handbrake, not the pedal: holding the pedal at a stop is reverse.
        input.handbrake = true
        input.nitro = false
        // Driving off from the pits: the engine is heard and the wheels turn, but pitStop.js has the pedals.
        if (life.player.pit.stage === 'go') Object.assign(input, life.player.pit.pedals)
      }
      // The water has drowned the engine.
      if (sinking.wet) input = { ...input, throttle: 0, brake: 0, steer: 0, pitch: 0, nitro: false }
      // Thrown back off something: no push until the tires grip again, or it would drive straight back into it.
      crashBounce.tick(dt)
      input.loose = crashBounce.loose
      if (input.loose > 0) {
        input.throttle *= 1 - input.loose
        if (input.loose > 0.3) input.nitro = false
      }
      input.nitro = stepNitro(nitro, input.nitro && input.throttle > 0.1, dt)
    }

    // Rivals drive the same world, so they think and push forces before the shared step.
    const aiPhase = race.phase === 'finished' ? 'racing' : race.phase
    observe(body, vehicle, playerView)
    stretch.step(playerView, held ? 0 : dt)
    playerView.progress = advanceProgress(playerProgress, stretch.s)
    // Keep the last stretch while the truck is still in play, including the shoulder.
    // Asphalt-only tracking froze as soon as a truck ran wide, so a later fall
    // came back wherever it had last been on the racing surface.
    // Another leg of the lap is not in play: it goes back to the one it left.
    if (!stretch.strayed && !isOffLimits(playerView.x, playerView.y, playerView.z)) {
      if (playerView.dist < 6) {
        car.roadS = playerView.s
      } else if (roadPrev && stretchDist(playerView.x, playerView.z, car.roadS) < STRETCH_DIST) {
        // Off the asphalt, advance with the truck. Nearest-point tracking can
        // stick on a hairpin entry, or jump to the other leg.
        const along = pointAtS(car.roadS)
        const step = (playerView.x - roadPrev.x) * along.fx + (playerView.z - roadPrev.z) * along.fz
        car.roadS = wrapS(car.roadS + clamp(step, -3, 4))
      }
      roadPrev = { x: playerView.x, z: playerView.z }
      lastIn = roadPrev
    }
    rivals.beforeStep()
    rivals.drive(dt, aiPhase, playerView)

    const before = body.translation()
    const rotation = body.rotation()
    const velocity = body.linvel()
    model.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w)

    const leftGround = car.grounded === 0
    if (game.autoRace) {
      playerRacer.progress.value = playerProgress.value
      const others = rivals.list.filter((r) => !r.gone).map((r) => {
        Object.assign(r.view, r.racer.me)
        r.view.progress = r.racer.progress.value
        r.view.isPlayer = false
        return r.view
      })
      if (!life.drive(playerRacer, dt, others, race.phase)) driveRacer(playerRacer, dt, others, race.phase)
      input = playerRacer.input
      input.padName = 'Auto-race'
      input.reset = false
      nitro.amount = playerRacer.tank.amount
      nitro.active = input.nitro > 0
    } else if (!life.player.pit.on) {
      vehicle.step(dt, input)
      stepDriftNitro(driftNitro, nitro, vehicle, Math.hypot(velocity.x, velocity.z), dt)
    }
    car.steerAngle = vehicle.steerAngle
    car.grounded = vehicle.grounded

    const fellFor = car.airTime
    // The pits have the truck: a bump on the way into its box is no jump.
    car.airTime = car.grounded === 0 && !life.player.pit.on ? car.airTime + dt : 0
    if (!game.autoRace && !held) {
      if (car.grounded === 0 && car.hasLanded && car.airTime > AIR.delay) {
        airControl(body, input.pitch, input.steer, dt)
        body.setGravityScale(AIR.gravity, true)
      } else {
        body.setGravityScale(1, true)
      }
      if (sinking.wet) {
        sinking.hold(dt, car.sunkDrive)
        car.airTime = 0
        axleInAir.fill(false)
      }
      applyDrag(body, dt)
    }

    if (car.hasLanded && !sinking.wet && leftGround && car.grounded > 0 && velocity.y < -2.5) {
      const hit = -velocity.y
      car.landingImpact = Math.max(car.landingImpact, hit)
      // Harder landings dip the chase cam further. The spring returns it, overshooting once.
      const intensity = clamp((hit - 2.5) / 12, 0, 1.25)
      const rollSign = Math.abs(landCam.roll) + Math.abs(landCam.rollV) > 0.002
        ? Math.sign(landCam.rollV || landCam.roll)
        : (Math.random() < 0.5 ? -1 : 1)
      // A real jump held flat is a stick: half a tank of nitro, and the camera only settles.
      // Crooked, or still rotating, keeps the full slam.
      const ang = body.angvel()
      const stuck = !held && stuckIt(fellFor, model.quaternion, ang)
      kickCam(intensity, rollSign, stuck ? 0.42 : 1.25)
      if (stuck) stuckItIn = STUCK_IT_DELAY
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

    knocked = false
    // Ahead of beforeStep: what the barriers take is not a knock from something else.
    barrierGlide.step(
      truckBodies,
      dt,
      (who) => {
        const pedals = who === 0 ? input : rivals.list[who - 1].racer.input
        return pedals.throttle > 0.1 && !(pedals.brake > 0.1) && !pedals.handbrake
      },
      (who, touch) => {
        if (who === 0 && touch.first && touch.into >= SLIDE_HIT) knocked = true
        noteScrape(who, touch, dt)
        if (who === 0 && !game.autoRace && !held && crashBounce.wall(vehicle, touch, velocity)) noteCrash(touch, dt, true)
      },
    )
    contacts.beforeStep()
    fences.hit(truckBodies, dt, (who, ...at) => {
      if (who === 0) knocked = true
      noteFenceBreak(who, ...at)
    })
    // After the fences, so one that breaks is out of the way.
    if (!game.autoRace && !held) {
      const crash = crashBounce.step(vehicle, dt)
      if (crash) noteCrash(crash, dt)
    }
    world.step()
    detectBumps(dt)
    if (!game.autoRace && !held && (race.phase === 'racing' || race.phase === 'menu')) {
      const v = body.linvel()
      powerslide.step(dt, {
        sliding: inPowerDrift(vehicle, Math.hypot(v.x, v.z)),
        dir: vehicle.flowDir,
        angle: vehicle.slide,
        vx: v.x,
        vz: v.z,
        offRoad: playerView.dist > TRACK_HALF + SLIDE_EDGE,
        hit: knocked || Math.hypot(v.x - velocity.x, v.z - velocity.z) > SLIDE_HIT,
      })
    } else powerslide.reset()
    car.slideCharge = powerslide.charge
    crowd.hit(truckBodies).forEach((n, who) => {
      if (n === 0) return
      life.report.people(who, n)
      if (!sinking.wet) crashCam.noteCrowdHit(n, who, contacts.clock)
    })
    cones.hit(truckBodies)
    looseCacti.hit(truckBodies, (who, speed, x, z) => {
      juice.bump(speed * 0.4, x, z, who === 0)
      if (who === 0) kickCam(clamp(speed / 60, 0.1, 0.5), Math.random() < 0.5 ? -1 : 1)
    })
    beachBalls.step(dt, truckBodies, (who, speed) => {
      // Only a nudge to the camera: it is all air.
      if (who === 0 && speed > 4) kickCam(clamp(speed / 90, 0.08, 0.35), Math.random() < 0.5 ? -1 : 1)
    })
    if (!game.online) {
      cones.takeKnocks()
      looseCacti.takeKnocks()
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
        if (stretch.strayed || !crossedGate(before.x, before.z, pos.x, pos.z, GATES[i])) continue
        // HUD-free driving uses checkpoints without starting a timed race.
        if (race.phase === 'menu') race.lastGate = i
        else finishGate(race, car, rivals, juice, onGate(race, i))
      }
      // A truck that stays in bounds but runs wide clears the checkpoint too. Missing one would lose the
      // race without a word: the rest only count in order, the finish line included.
      if (race.phase === 'racing' && !stretch.strayed && !isOffLimits(pos.x, pos.y, pos.z)) {
        const s = stretch.s
        const gate = gateFromS == null ? null : nextGateOnRoad(race, gateFromS, s)
        gateFromS = s
        if (gate === 'passed') finishGate(race, car, rivals, juice, onGate(race, race.nextGate))
        else if (gate === 'cut') {
          const before = wrapS(pointAtT(GATES[race.nextGate].t).s - 6)
          respawn('Missed a checkpoint', freePose(rivals.list.map((r) => r.racer.me), before))
          return input
        }
      }
    }

    if (life.holds(0) || (game.autoRace && life.away(playerRacer))) {
      upsideTime = 0
      stuckTime = 0
      offTime = 0
      return input
    }

    const at = body.translation()
    const off = stretch.lost || isOffLimits(at.x, at.y, at.z)
    offTime = off ? offTime + dt : 0
    const spared = off && !stretch.lost && !game.autoRace && offTime < OFF_SECONDS && !isOffLimits(at.x, at.y, at.z, OFF_SLACK)

    // Past the reset line it may still reach the water, and in the water it stays until that has played out.
    if (!game.autoRace && race.phase !== 'countdown') {
      const water = sinking.step(dt, off)
      car.wet = sinking.wet
      if (water && !(spared && water === 'Off the track')) {
        if (water !== 'wait') resetCar(water)
        return input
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

    if (off && !spared) {
      resetCar('Off the track')
      return input
    }
    return input
  }

  return { simulate, respawn, resetCar }
}

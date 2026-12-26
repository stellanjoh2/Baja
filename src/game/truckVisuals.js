// What the trucks look and sound like each frame: their place between two physics steps, wheels,
// flames, dust, engine sound, and the gauges.
import * as THREE from 'three/webgpu'
import { groundColorAt, onPavement } from '../track.js'
import { CORNERS, poseWheels } from '../truck.js'
import { clamp } from '../track/math.js'
import { padInUse } from './input.js'
import { previewRumbleOn, updateRumble } from './rumble.js'
import { game } from './state.js'
import { addExhaustLight, addSweepLight, beginExhaustLights } from '../exhaustLights.js'
import { settings } from '../settings.js'
import { takeEarned } from '../nitroEarned.js'
import { createYachtHorns } from '../yachtHorn.js'

export function createTruckVisuals({ car, race, rivals, racers, driverHeads, camera, juice, props, skidmarks, puddleSplash, nitroWave }) {
  const { model, truck, body, vehicle, nitro, velocity, forward } = car
  const { crowd, heli } = props
  const wheels = truck.wheels
  // Friend races reorder the racers, so each head is matched to its truck and not to a place in the list.
  const seats = driverHeads.map((head, i) => ({
    head, model: racers[i].model, velocity: i ? rivals.list[i - 1].velocity : velocity,
  }))
  const hearDir = new THREE.Vector3()
  const passYachts = createYachtHorns(juice.horn)
  const tmpA = new THREE.Vector3()
  // Physics runs at a fixed 60 Hz but the display may not, so visuals blend the
  // last two physics states instead of showing whichever step happened to land.
  const prevPos = new THREE.Vector3()
  const prevQuat = new THREE.Quaternion()
  const prevVel = new THREE.Vector3()
  const currPos = new THREE.Vector3()
  const currQuat = new THREE.Quaternion()
  const currVel = new THREE.Vector3()
  const tireContacts = CORNERS.map((corner) => ({
    x: 0, y: 0, z: 0, grounded: false, paved: false, slip: 0, front: wheels[corner].front, color: [0, 0, 0],
    // Shares of [sand, gravel, grass] under the tire.
    ground: [0, 1, 0],
  }))

  previewRumbleOn(padInUse)

  function captureState(pos, quat, vel) {
    const t = body.translation()
    const r = body.rotation()
    const v = body.linvel()
    pos.set(t.x, t.y, t.z)
    quat.set(r.x, r.y, r.z, r.w)
    vel.set(v.x, v.y, v.z)
  }

  function syncVisuals(steerVisual, alpha) {
    captureState(currPos, currQuat, currVel)
    model.position.lerpVectors(prevPos, currPos, alpha)
    model.quaternion.slerpQuaternions(prevQuat, currQuat, alpha)
    velocity.lerpVectors(prevVel, currVel, alpha)
    poseWheels(truck, vehicle, steerVisual, alpha, null, car.sunkSpins)
  }

  // Called before every physics step, so there is something to blend from.
  function rememberStep() {
    captureState(prevPos, prevQuat, prevVel)
    vehicle.rememberStep()
  }

  function update(dt, simDt, ambientDt, alpha) {
    truck.cargo.update(game.paused ? 0 : simDt, body)
    truck.antenna.update(game.paused ? 0 : simDt, body)
    truck.tires.update(game.paused ? 0 : simDt, vehicle)
    syncVisuals(car.sunkSteer ?? vehicle.drawnSteer(alpha), alpha)
    rivals.sync(alpha, simDt, juice)
    for (const seat of seats) {
      const racer = racers.find((r) => r.model === seat.model)
      if (racer) seat.head.update(game.paused ? 0 : simDt, racer, racers, seat.velocity)
    }
    const watched = game.watching
    const seen = (watched ?? car).model.position
    crowd.update(ambientDt, seen.x, seen.z, game.paused || !settings.sound)
    props.updateShore(ambientDt)
    forward.set(0, 0, 1).applyQuaternion(model.quaternion)
    car.nitroVisual = truck.flame.update(!game.paused && nitro.active, game.paused ? dt : simDt, game.paused ? null : {
      throttle: car.input.throttle,
      speed: Math.max(0, forward.dot(velocity)),
    })
    beginExhaustLights(simDt)
    addExhaustLight(model.position, forward, car.nitroVisual, truck.flame.glow)
    for (const r of rivals.list) if (!r.gone) addExhaustLight(r.model.position, r.heading, r.nitroVisual, r.rig.flame.glow)
    addSweepLight(truck.sweep.at, truck.sweep.level)
    for (const r of rivals.list) if (!r.gone) addSweepLight(r.rig.sweep.at, r.rig.sweep.level)
    // Whoever has just earned nitro. In an auto-race the player's truck is paid as a rival for its drifts.
    nitroWave.fire(truck, Math.max(takeEarned(car), takeEarned(car.racer)))
    for (const r of rivals.list) nitroWave.fire(r.rig, r.gone ? 0 : takeEarned(r.racer))
    nitroWave.update(game.paused ? 0 : simDt)
    if (truck.flame.bang) juice.crackle(model.position.x, model.position.z, truck.flame.bang, truck.flame.tip)
    if (truck.flame.soot > 0) {
      juice.exhaust(simDt, truck.flame.pipes, truck.flame.sootEmit, truck.flame.soot, velocity, forward)
    }
    truck.lamps.update(vehicle.braking, vehicle.reversing, dt)
    car.kmh = Math.abs(forward.dot(velocity)) * 3.6
    truck.gauges.update(game.paused ? 0 : simDt, car.kmh, juice.engineRate)
    car.lateral = forward.z * velocity.x - forward.x * velocity.z
    CORNERS.forEach((corner, i) => {
      const spec = wheels[corner]
      const contact = tireContacts[i]
      spec.wheel.getWorldPosition(tmpA)
      contact.x = tmpA.x
      contact.y = tmpA.y - spec.radius + truck.tires.drop(i)
      contact.z = tmpA.z
      // No dust or tire noise off the seabed.
      contact.grounded = !car.wet && vehicle.wheelIsInContact(i)
      contact.slip = vehicle.wheelSlip(i)
      contact.paved = onPavement(contact.x, contact.y, contact.z)
      groundColorAt(contact.x, contact.z, contact.color, contact.ground)
    })
    skidmarks.lay(simDt, 0, { contacts: tireContacts, velocity, heading: forward, brake: vehicle.brakePedal, handbrake: car.input.handbrake })
    puddleSplash.drive(simDt, 0, { contacts: tireContacts, velocity, heading: forward, player: true })
    rivals.list.forEach((r, i) => {
      if (r.gone) return
      skidmarks.lay(simDt, i + 1, { contacts: r.contacts, velocity: r.velocity, heading: r.heading, brake: r.vehicle.brakePedal, handbrake: r.racer.input.handbrake })
      puddleSplash.drive(simDt, i + 1, { contacts: r.contacts, velocity: r.velocity, heading: r.heading })
    })
    skidmarks.update(simDt)
    puddleSplash.update(simDt)
    juice.rotorWash(simDt, heli)
    camera.getWorldDirection(hearDir)
    const replayHear = (game.autoRace || watched) && !game.placeMode && !document.body.classList.contains('hud-free')
      && (race.phase === 'racing' || race.phase === 'finished')
    const sample = {
      paused: game.paused,
      talking: game.talking,
      wheels: tireContacts,
      velocity,
      impact: car.landingImpact,
      frontSlam: vehicle.takeFrontSlam(),
      position: model.position,
      speed: game.paused ? 0 : forward.dot(velocity),
      slip: game.paused ? 0 : clamp(Math.abs(car.lateral) / 10, 0, 1),
      airborne: car.grounded === 0,
      heading: forward,
      throttle: game.paused ? 0 : car.input.throttle,
      handbrake: game.paused ? false : car.input.handbrake,
      nitro: game.paused ? 0 : car.nitroVisual,
      rivals: rivals.running(),
      dead: !!race.out,
      ear: watched?.model.position,
      earHeading: watched?.heading,
      spatial: replayHear,
      listen: { x: camera.position.x, z: camera.position.z, fx: hearDir.x, fz: hearDir.z },
    }
    juice.update(game.paused ? dt : simDt, sample)
    if (race.phase === 'racing' && !game.paused) passYachts(seen)
    updateRumble(dt, padInUse(), !game.paused && !game.autoRace && race.phase === 'racing', sample)
    car.landingImpact = 0
    if (watched) {
      game.hud.setNitro(watched.racer.tank.amount, watched.racer.input.nitro > 0)
      game.hud.setSpeed(watched.gone ? 0 : Math.abs(watched.heading.dot(watched.velocity)) * 3.6)
    } else {
      game.hud.setNitro(nitro.amount, nitro.active, car.slideCharge)
      game.hud.setSpeed(car.kmh)
    }
  }

  return { rememberStep, update }
}

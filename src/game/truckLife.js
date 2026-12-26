// Health, fire, pit stops and the end of a truck, for the player and the rivals alike. This is the one place that ties
// the parts together: the rules (damage.js), the stop itself (pit/pitStop.js), the way in and out (pit/laneDriver.js),
// the crew (pit/crew.js) and the fire (fire/index.js). simulate.js and contacts.js only report what happened to whom.
import * as THREE from 'three/webgpu'
import { RACE_DISTANCE, slipShare, trackRacer } from '../ai.js'
import { WAVE, waveAt } from '../blastWave.js'
import { createLooseWheels } from '../looseWheels.js'
import { createCrew } from '../pit/crew.js'
import { addSpareTires } from '../pit/dressing.js'
import { BAY_FWD, BOX_LAT, ENTRY_S, fromBox, PLAYER_BAY, toFrame, TURN_OFF_S } from '../pit/bays.js'
import { FUEL, FUEL_ONLY, FULL, SPRAY } from '../pit/crewMoves.js'
import { GUNS, hammering, WHEELS } from '../pit/guns.js'
import { createLaneDriver } from '../pit/laneDriver.js'
import { createPitMarker } from '../pit/marker.js'
import { createPitStop } from '../pit/pitStop.js'
import { terrainHeight, TRACK_LENGTH } from '../track.js'
import { clamp } from '../track/math.js'
import { setSoot, wheelPart } from '../truck.js'
import { DOUBLE_TANK, fillNitro, setShellSolid } from '../vehicle.js'
import { BLUE, GREEN, RED, YELLOW } from '../palette.js'
import { burnStep, createHealth, FIRE, hit, hitBlast, hitPeople, lastGasp, repair, resetHealth, SMOKE, smokeOf } from './damage.js'
import { rewardNitro } from './nitroReward.js'
import { seaAt } from './sinking.js'
import { game } from './state.js'
import { settings } from '../settings.js'

// A rival goes in for repairs below this health, when its engine starts to smoke.
const TIRED = SMOKE
// The player's truck is taken in from here (m from its box), if it has something to mend or has been this far (m) from
// the finish line since the last stop: then it is worth it for the nitro alone.
const REACH = 7.5
const WORN = 0.97
const AWAY = 70
// A rival that has not found its box in this long (s) gives up and drives on.
const LOST = 16
// The burnt truck of a rival lies this long before it goes (s).
const WRECK = 4.5
// Friction of a wreck on its belly.
const WRECK_GRIP = 0.9
// How the blast throws the truck itself. What it does to everything else is in blastWave.js.
const THROW = 7.4
// It costs the other trucks health this close (m). They are pushed from farther away.
const BLAST = 11
const DROWNED = -60
// A burning wreck going under steams this long (s), straight up from the surface.
const STEAM = 2.2
// Smoke still curls off the hood this long (s) after the fire is out.
const WISPS = 1.2
// A truck blinks red when it loses this much health at once: one percent, the least the health bar shows.
const BLINK = 0.01
// A friend's health comes in steps of 1/63 (net/remoteTruck.js). While it burns, one step is only the fire.
const BLINK_BURNING_FRIEND = 0.02
const LEVEL = { forward: { x: 0, y: 0, z: 0 }, left: { x: 1, y: 0, z: 0 }, up: { x: 0, y: 1, z: 0 } }
// The pit prompt shows from here (m before the lane).
const PROMPT = 300

const PAINT_BAY = new Map([[BLUE, 0], [GREEN, 1], [RED, 2], [YELLOW, PLAYER_BAY]])
const wrap = (s) => ((s % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH

// onCinema(name, truck): 'pit', 'out' as each starts, for the camera.
export function createTruckLife({ world, scene, race, car, rivals, truckBodies, props, juice, fire, chase, sinking, onCinema }) {
  const { crowd, cones, looseCacti, beachBalls, fences, startBarriers } = props
  const wheel = wheelPart(rivals.list[0].rig)
  const crew = createCrew(crowd.crew, scene, wheel)
  addSpareTires(scene, wheel)
  const marker = createPitMarker(scene)

  function make(source, isPlayer) {
    const truck = {
      isPlayer,
      source,
      body: source.body,
      vehicle: source.vehicle,
      racer: source.racer,
      model: source.model,
      // What water does to it (sinking.js).
      water: isPlayer ? sinking : source.racer.water,
      health: createHealth(),
      // Its health when the last frame was drawn.
      drawn: 1,
      debt: {},
      wantsIn: false,
      // Spectators it has run into this race, for what the rivals say (rivalTalk.js).
      bumped: 0,
      laneTime: 0,
      wreck: 0,
      gone: false,
      // Seconds since its fire went under water.
      steam: 0,
      // How many of the wheel guns' turns (pit/guns.js) have started.
      guns: 0,
      spraying: false,
      pumping: false,
      filled: false,
      // Whether it came in with something to mend.
      worn: false,
      // Straight from the grid or the pits: no new tank of nitro yet.
      fresh: true,
      axes: { forward: new THREE.Vector3(), left: new THREE.Vector3(), up: new THREE.Vector3() },
    }
    // A rival drives into things until it has to stop once (ai.js).
    source.racer.health = truck.health
    truck.lane = createLaneDriver(source.racer)
    truck.pit = createPitStop(source.body, source.vehicle, {
      start(bay) {
        crew.ready(bay, truck.health.burning)
        truck.guns = 0
        truck.spraying = false
        truck.pumping = false
        truck.filled = false
        truck.worn = truck.health.health < WORN
        if (!isPlayer) return
        // GET TO THE PIT may still be waiting its turn.
        game.hud?.clearCallouts?.()
        onCinema('pit', truck)
      },
      work(bay) {
        crew.work(bay, source.rig ?? source.truck, truck.pit.time)
        juice.pit('stop', truck.model.position.x, truck.model.position.z, isPlayer)
      },
      done(bay) {
        crew.done(bay)
        repair(truck.health)
        source.racer.mended = true
        truck.fresh = true
        if (!isPlayer) fillNitro(source.racer.tank, 1)
        juice.pit('go', truck.model.position.x, truck.model.position.z, isPlayer)
        if (isPlayer) {
          if (truck.worn) game.hud?.callout('GOOD AS NEW', 2)
          game.hud?.callout('DOUBLE NITRO', 2, true)
          rewardNitro(car, DOUBLE_TANK, DOUBLE_TANK)
          if (!game.autoRace) return
        }
        if (!source.remote) {
          truck.lane.leave(bay)
          truck.laneTime = 0
        }
      },
      // A rival waits for the truck in the box ahead, or it would drive into its tail. The player steers round it.
      steady: () => !isPlayer || game.autoRace,
      free: () => (isPlayer && !game.autoRace) || !trucks.some((o) => o !== truck && o.pit.on && o.pit.bay === truck.pit.bay + 1),
    })
    return truck
  }

  const player = make(car, true)
  const looseWheels = createLooseWheels({ world, scene, wheel, seaAt, trucks: 1 + rivals.list.length, onBounce: juice.tireBounce })
  // The truck's own wheels, on or off. Its hubs and arms stay.
  function wearWheels(truck, on) {
    truck.vehicle.shedWheels(!on)
    for (const { wheel: part } of Object.values(rigOf(truck).wheels)) part.scale.setScalar(on ? wheel.scale : 1e-4)
  }
  // For the packets of a friend race (net/remoteTruck.js).
  car.health = player.health
  const trucks = [player, ...rivals.list.map((r) => make(r, false))]
  const byBody = new Map(trucks.map((truck) => [truck.body.handle, truck]))
  const of = (who) => byBody.get(truckBodies[who]?.handle)
  const bayOf = (truck) => PAINT_BAY.get(truck.source.paint ?? truck.source.spec?.color) ?? PLAYER_BAY
  const sOf = (truck) => (truck.isPlayer ? car.view.s : truck.racer.me.s) ?? 0
  const rigOf = (truck) => truck.source.rig ?? truck.source.truck
  const nameOf = (truck) => {
    if (!truck.isPlayer) return truck.source.remote?.name || truck.source.spec.name
    try { return localStorage.getItem('bounce-club-name') || 'PLAYER' } catch { return 'PLAYER' }
  }
  // Damage counts from GO until this truck, or the player, is over the line. With the player out the race goes on.
  const live = (truck) => (race.phase === 'racing' || race.out) && !(truck.racer.finished && !truck.isPlayer)
  // A friend's health is their own computer's business (net/remoteTruck.js).
  const mine = (truck) => truck && !truck.source.remote && live(truck) && !truck.pit.on && !(truck.isPlayer && car.wet)
  const toPit = (truck) => wrap(ENTRY_S - sOf(truck))
  // Past the entry but not yet past its own box, the player can still get in: then it is meters to the box.
  function toTent() {
    const { x, z } = car.model.position
    const { f, l } = toFrame(x, z)
    const bay = BAY_FWD[bayOf(player)]
    return f > -60 && f < bay && Math.abs(l) < 40 ? Math.hypot(bay - f, BOX_LAT - l) : null
  }

  function reset() {
    fire.clear()
    crew.reset()
    looseWheels.reset()
    for (const truck of trucks) {
      truck.pit.cancel()
      rigOf(truck).sweep.stop()
      truck.lane.stop()
      resetHealth(truck.health)
      setSoot(truck.model, 0)
      if (truck.wreck > 0) {
        setShellSolid(truck.body, false)
        wearWheels(truck, true)
        rigOf(truck).lamps.kill(false)
      }
      if (truck.gone && (truck.isPlayer || rivals.list.includes(truck.source))) {
        truck.body.setEnabled(true)
        truck.model.visible = true
      }
      Object.assign(truck, { wantsIn: false, bumped: 0, laneTime: 0, wreck: 0, gone: false, steam: 0, debt: {}, fresh: true })
      truck.source.out = truck.source.gone = false
    }
    race.out = false
  }

  // What damage.js answered.
  function settle(truck, answer) {
    if (answer === 'fire') {
      juice.pit('ignite', truck.model.position.x, truck.model.position.z, truck.isPlayer)
      if (truck.isPlayer) {
        game.hud?.callout('ENGINE ON FIRE', 2, false, true)
        game.hud?.callout('GET TO THE PIT', 2, false, true)
      }
    }
    if (answer === 'out') blowUp(truck)
  }

  // For testing in the browser too: __baja.life.blowUp(__baja.life.player).
  function blowUp(truck) {
    const p = truck.body.translation()
    const v = truck.body.linvel()
    // Over water the surface is the floor.
    const floor = Math.max(terrainHeight(p.x, p.z), seaAt(p.x, p.z))
    truck.pit.cancel()
    truck.lane.stop()
    truck.health.out = true
    truck.health.health = 0
    truck.wreck = 1e-6
    truck.source.out = true
    setSoot(truck.model, 1)
    fire.explode(p.x, Math.max(p.y, floor), p.z, v, floor)
    juice.explode(p.x, p.z, truck.isPlayer)
    // The ground under the truck, so one that blows up in the air still throws what stands below it.
    const at = { x: p.x, y: Math.max(floor, p.y - 2), z: p.z }
    crowd.blast(at)
    cones.blast(at, truck.body)
    looseCacti.blast(at, truck.body)
    beachBalls.blast(at)
    fences.blast(at)
    startBarriers.blast(at)
    // Before its own come off: these are other trucks'.
    looseWheels.blast(at)
    wearWheels(truck, false)
    rigOf(truck).lamps.kill(true)
    looseWheels.pop(trucks.indexOf(truck), truck.body, rigOf(truck).corners, truck.isPlayer)
    for (const other of trucks) {
      if (other === truck || other.gone || other.source.remote) continue
      const o = other.body.translation()
      const wave = other.pit.on ? null : waveAt(at, o, WAVE.trucks, 0)
      if (!wave) continue
      const ov = other.body.linvel()
      const oa = other.body.angvel()
      other.body.setLinvel({ x: ov.x + wave.x, y: ov.y + wave.y, z: ov.z + wave.z }, true)
      // The near side is lifted first, so it leans away.
      const lean = 1.3 * wave.power
      other.body.setAngvel({ x: oa.x + wave.dz * lean, y: oa.y, z: oa.z - wave.dx * lean }, true)
      if (other.isPlayer) chase.kick(wave.power * 1.3, Math.random() < 0.5 ? -1 : 1)
      const near = 1 - Math.hypot(o.x - p.x, o.z - p.z) / BLAST
      if (near > 0 && live(other)) settle(other, hitBlast(other.health, near, toPit(other)))
    }
    if (!truck.source.remote) {
      setShellSolid(truck.body, true, WRECK_GRIP)
      const turn = Math.random() < 0.5 ? -1 : 1
      truck.body.setLinvel({ x: v.x * 0.45, y: THROW, z: v.z * 0.45 }, true)
      truck.body.setAngvel({ x: 2.2 * turn + v.z * 0.08, y: 1.6 * turn, z: -3.4 * turn - v.x * 0.08 }, true)
    }
    game.hud?.callout(`${nameOf(truck).toUpperCase()} ELIMINATED`, 2, false, true)
    if (!truck.isPlayer) return
    race.phase = 'finished'
    race.out = true
    race.outTime = race.raceTime
    onCinema('out', truck)
  }

  // For the VFX tab (vfxPanel.js): everything an explosion does to the picture, and to nobody's race.
  function showBlast(truck) {
    const { x, y, z } = truck.model.position
    const floor = Math.max(terrainHeight(x, z), seaAt(x, z))
    fire.explode(x, Math.max(y, floor), z, truck.body.linvel(), floor)
    juice.explode(x, z, truck.isPlayer)
    const at = { x, y: Math.max(floor, y - 2), z }
    crowd.blast(at)
    cones.blast(at, truck.body)
    looseCacti.blast(at, truck.body)
    beachBalls.blast(at)
    fences.blast(at)
    startBarriers.blast(at)
  }
  // The wave of a full tank in the pits, wherever the truck is.
  function showSweep(truck) {
    rigOf(truck).sweep.start()
    if (truck.isPlayer) juice.charge(false)
  }

  // The red blink of a truck that has taken damage.
  const showHit = (truck) => rigOf(truck).sweep.blink()

  // About to blow up anyway: then water is the end of it, on the surface, and not a dip it comes back from.
  const doomed = (truck) => truck.health.out || (live(truck) && lastGasp(truck.health))
  function hitWater(truck) {
    if (!truck.health.out && doomed(truck)) blowUp(truck)
  }
  const underSea = (truck) => {
    const { x, y, z } = truck.model.position
    return y + 1.7 * truck.axes.up.y < seaAt(x, z)
  }

  // A rival's burnt truck goes in a last puff. It is parked under the world, so nothing meets it or looks at it.
  function remove(truck) {
    const p = truck.body.translation()
    if (!underSea(truck)) for (let i = 0; i < 3; i++) fire.douse(truck.debt, 0.12, truck.model.position, truck.axes)
    truck.gone = truck.source.gone = true
    truck.model.visible = false
    truck.racer.progress.value = -1e6
    truck.body.setLinvel({ x: 0, y: 0, z: 0 }, true)
    truck.body.setAngvel({ x: 0, y: 0, z: 0 }, true)
    truck.body.setTranslation({ x: p.x, y: DROWNED, z: p.z }, true)
    truck.body.setEnabled(false)
    trackMe(truck)
  }
  function trackMe(truck) {
    Object.assign(truck.racer.me, { x: truck.body.translation().x, y: DROWNED, s: -1e5, lat: 1e3, vAlong: 0, speed: 0 })
  }

  // Heading in, if it needs to and this is the moment to leave the road.
  function turnOff(truck) {
    const { racer, health } = truck
    if (truck.lane.on || !(health.burning || health.health < TIRED)) return
    if (racer.progress.value > RACE_DISTANCE - 160) return
    const past = wrap(sOf(truck) - TURN_OFF_S)
    if (past > 16 || racer.me.dist > 9) return
    truck.lane.enter(bayOf(truck))
    truck.laneTime = 0
  }

  const STILL = { steer: 0, throttle: 0, brake: 0, pitch: 0, handbrake: true, nitro: 0 }

  // Before the shared physics step, in place of ai.js: whether this truck was driven from here.
  function drive(racer, dt, others, phase) {
    const truck = byBody.get(racer.body.handle)
    if (truck.gone) return true
    if (truck.health.out && !truck.source.remote) {
      Object.assign(racer.input, STILL)
      racer.vehicle.step(dt, racer.input)
      return true
    }
    // The stop itself moves the truck, in step().
    if (truck.pit.on) {
      Object.assign(racer.input, truck.pit.pedals)
      return true
    }
    if (phase !== 'racing' || truck.source.remote) return false
    turnOff(truck)
    if (!truck.lane.on) return false
    truck.laneTime += dt
    truck.lane.drive(dt, others.filter((o) => o.y > DROWNED / 2))
    if (truck.laneTime > LOST) truck.lane.stop()
    return truck.lane.on || true
  }

  // Rivals only stop to be mended.
  const worthIt = (truck) => truck.health.health < WORN || (truck.isPlayer && !truck.fresh)

  // Before world.step(). steer: the player's.
  const driving = []
  function step(dt, steer = 0) {
    driving.length = 0
    for (const truck of trucks) if (!truck.gone && !truck.health.out && !truck.pit.on) driving.push(truck.body)
    looseWheels.step(dt, driving)
    for (const truck of trucks) {
      if (truck.gone) continue
      const { health, pit, lane } = truck
      if (truck.source.remote) {
        followFriend(truck, dt)
        continue
      }
      if (health.out) {
        truck.wreck += dt
        if (truck.wreck > WRECK && !truck.isPlayer) remove(truck)
        else {
          // It may come down in water, and there it sinks.
          truck.water.step(dt, false)
          truck.water.hold(dt)
        }
        continue
      }
      if (pit.on) {
        pit.step(dt, truck.isPlayer && !game.autoRace ? steer : 0)
        if (pit.stage === 'work') health.health = Math.max(health.health, pit.done)
        if (pit.stage === 'work' && pit.time > SPRAY.until) health.burning = false
        continue
      }
      // A rival already in the lane when the player finishes still gets its stop.
      if (!live(truck) && !lane.on) continue
      const p = truck.body.translation()
      const f = toFrame(p.x, p.z)
      const sheltered = lane.on || (truck.isPlayer && car.wet) || (f.l < -7 && f.l > -36 && Math.abs(f.f) < 50)
      const driven = !truck.isPlayer || game.autoRace
      const bay = bayOf(truck)
      if (Math.abs(f.f) > AWAY) truck.fresh = false
      const wanted = worthIt(truck) && !lane.leaving && (!driven || lane.on)
      if (wanted && f.l < -7 && f.l > -36 && f.f > -48 && f.f < BAY_FWD[bay] + 4) crew.ready(bay, health.burning)
      if (wanted && fromBox(bay, p.x, p.z) < REACH) {
        lane.stop()
        pit.start(bay, health.burning)
        pit.step(dt)
        continue
      }
      settle(truck, burnStep(health, dt, sheltered))
    }
  }

  // On a friend's screen this truck is only what they tell us.
  function followFriend(truck, dt) {
    const { health } = truck
    const { remote } = truck.source
    if (health.out) {
      truck.wreck += dt
      if (truck.wreck > WRECK) remove(truck)
      return
    }
    if (remote.health === undefined) return
    health.health = remote.health
    health.burning = remote.health < FIRE
    if (remote.health <= 0) blowUp(truck)
  }

  // ---------- What happened to whom, from contacts.js and simulate.js ----------
  const report = {
    // closing: how fast two trucks met (m/s). Both pay, the one that was hit twice as much: ramming pays off.
    truck(i, j, closing, striker) {
      for (const who of [i, j]) {
        const truck = of(who)
        if (mine(truck)) settle(truck, hit(truck.health, 'truck', closing, toPit(truck), who === striker ? 0.6 : 1.2))
      }
    },
    wall(who, into, soft = false) {
      const truck = of(who)
      const share = truck ? slipShare(truck.racer) : 1
      if (mine(truck)) settle(truck, hit(truck.health, soft ? 'soft' : 'wall', into, toPit(truck), share))
    },
    fence(who, speed) {
      const truck = of(who)
      if (mine(truck)) settle(truck, hit(truck.health, 'fence', speed, toPit(truck)))
    },
    people(who, n) {
      const truck = of(who)
      if (truck) truck.bumped += n
      if (mine(truck)) settle(truck, hitPeople(truck.health, n, toPit(truck)))
    },
  }

  const zero = { x: 0, y: 0, z: 0 }
  // Every frame. simDt: world time. dt: real time. alpha: as in stepBlend.js.
  function update(dt, simDt, alpha = null) {
    looseWheels.sync(alpha)
    for (const truck of trucks) {
      if (truck.gone) continue
      const { health, model, axes, pit } = truck
      // The fire gives way to the extinguisher, and the smoke a little later.
      const working = pit.stage === 'work' && pit.fire ? pit.time : 0
      const fought = clamp((working - SPRAY.from) / (SPRAY.until - SPRAY.from), 0, 1)
      const cleared = clamp((working - SPRAY.from) / (SPRAY.until + WISPS - SPRAY.from), 0, 1)
      const smoke = health.out ? Math.max(0.35, 1 - truck.wreck * 0.05) : smokeOf(health) * (1 - cleared)
      if (!health.out) setSoot(model, health.health >= SMOKE ? 0 : Math.round((SMOKE - health.health) * 14) / 20)
      if (smoke === 0 && pit.stage !== 'work') continue
      axes.forward.set(0, 0, 1).applyQuaternion(model.quaternion)
      axes.left.set(1, 0, 0).applyQuaternion(model.quaternion)
      axes.up.set(0, 1, 0).applyQuaternion(model.quaternion)
      if (health.out && underSea(truck)) {
        truck.steam += simDt
        const { x, z } = model.position
        if (truck.steam < STEAM) fire.douse(truck.debt, simDt, { x, y: seaAt(x, z) - 1.6, z }, LEVEL)
        continue
      }
      const v = truck.isPlayer ? car.velocity : truck.source.velocity
      const flames = health.out ? clamp(1.3 - truck.wreck * 0.09, 0.45, 1.2) : health.burning ? (0.75 + 0.25 * clamp(1 - health.health / FIRE, 0, 1)) * (1 - fought) : 0
      fire.engine(truck.debt, simDt, model.position, axes, pit.on ? zero : v, smoke, flames)
      if (pit.stage === 'work') workshop(truck, simDt)
    }
    for (const truck of trucks) {
      const { health, drawn } = truck
      truck.drawn = health.health
      // Fire takes far less than this in a frame, so only a hit shows.
      const least = truck.source.remote && health.burning ? BLINK_BURNING_FRIEND : BLINK
      if (!health.out && drawn - health.health >= least) showHit(truck)
      rigOf(truck).sweep.update(simDt, game.paused ? 0 : dt)
    }
    if (simDt > 0) crew.update(simDt)
    fire.update(simDt)
    // The truck on screen: the player's, or the one they watch after their own is gone.
    const shown = trucks.find((truck) => truck.source === game.watching) ?? player
    const { health } = shown
    game.hud?.setHealth?.(health.health, health.burning, shown === player && needsPit() ? Math.round((toTent() ?? toPit(player)) / 10) * 10 : null)
    marker.update(simDt, (needsPit() || turnedIn()) && !player.pit.on, bayOf(player), car.model.position)
    juice.workshop?.(player.pit.stage === 'work')
    juice.fire?.(game.paused || shown.gone ? 0 : health.out ? (underSea(shown) ? 0 : 0.5) : health.burning && (race.phase === 'racing' || shown !== player) ? 1 : 0)
  }

  // Extinguisher first, and the wheel guns by their list, with sparks while they hammer.
  function workshop(truck, dt) {
    if (dt <= 0) return
    const { pit, model, axes, debt, isPlayer } = truck
    const jet = crew.jet(pit.bay)
    if (jet) {
      fire.spray(debt, dt, jet, model.position, axes)
      fire.douse(debt, dt, model.position, axes)
      if (!truck.spraying) juice.pit('spray', model.position.x, model.position.z, isPlayer)
    }
    truck.spraying = jet !== null
    const fuel = pit.fire ? FUEL : FUEL_ONLY
    if (pit.time >= fuel.from && !truck.pumping) {
      truck.pumping = true
      juice.pit('pump', model.position.x, model.position.z, isPlayer, fuel.until - fuel.from)
    }
    if (pit.time >= FULL && !truck.filled) {
      truck.filled = true
      rigOf(truck).sweep.start()
      if (isPlayer) juice.charge(!game.online && settings.crashCam)
    }
    const at = ({ x, z }) => [model.position.x + axes.left.x * x + axes.forward.x * z, model.position.z + axes.left.z * x + axes.forward.z * z]
    for (; truck.guns < GUNS.length && GUNS[truck.guns].at <= pit.time; truck.guns++) {
      const { kind, wheel } = GUNS[truck.guns]
      juice.wheelGun(kind, wheel, ...at(WHEELS[wheel]), isPlayer)
    }
    debt.gun = (debt.gun ?? 0) - dt
    if (debt.gun > 0) return
    debt.gun = 0.05
    for (const gun of GUNS) {
      if (!hammering(gun, pit.time)) continue
      const [x, z] = at(WHEELS[gun.wheel])
      const side = Math.sign(WHEELS[gun.wheel].x)
      fire.wrench(x, model.position.y + 0.58, z, axes.left.x * side, axes.left.z * side)
    }
  }

  // Off the road on the pits' side, not yet past its box, and with something to gain: the driver has chosen to stop.
  function turnedIn() {
    if (race.phase !== 'racing' || player.health.out || !worthIt(player)) return false
    const { f, l } = toFrame(car.model.position.x, car.model.position.z)
    return l < -8.5 && l > -36 && f > -60 && f < BAY_FWD[bayOf(player)] + 4
  }
  // It burns: then the way in shows from far off.
  const needsPit = () => race.phase === 'racing' && player.health.burning && !player.health.out

  return {
    reset, step, drive, update, report, player, trucks, nameOf, blowUp, showBlast, showSweep, showHit, looseWheels,
    nameOfRival: (rival) => nameOf({ isPlayer: false, source: rival }),
    doomed: () => doomed(player),
    hitWater: (racer) => hitWater(racer ? byBody.get(racer.body.handle) : player),
    // The pits or the wreck have the truck: nobody else may move it or put it back on the road.
    holds: (who) => {
      const truck = of(who)
      return truck.gone || truck.health.out || truck.pit.on
    },
    // The same, or it is on its way through the pit lane.
    away: (racer) => {
      const truck = byBody.get(racer.body.handle)
      return truck.gone || truck.health.out || truck.pit.on || truck.lane.on
    },
    // After world.step(), instead of settleRacer() in ai.js.
    settle(racer, raceTime) {
      if (!byBody.get(racer.body.handle).gone) trackRacer(racer, raceTime)
    },
    // A line for the middle of the screen as the lane comes up, or null.
    prompt() {
      if (!needsPit() || player.pit.on) return null
      const f = toFrame(car.model.position.x, car.model.position.z)
      if (f.l < -9 && Math.abs(f.f) < 50) return null
      return toTent() !== null || toPit(player) < PROMPT ? 'PIT LANE RIGHT' : null
    },
  }
}

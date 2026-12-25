// The five people of a pit crew. One runs out with an extinguisher as a truck comes in, and puts the fire out from in
// front of it. Once nothing burns they plug the nitro hose into its nose. The other four wait beside its box with a new wheel each until that is done, and change one wheel each.
// The two on each side then share one high five, and they all run home. They are ordinary spectators (crowd.js), moved by hand for as long as it
// lasts. How they move is in crewMoves.js, and what they carry is drawn by kit.js.
import * as THREE from 'three/webgpu'
import { terrainHeight } from '../track.js'
import { CORNERS } from '../truck.js'
import { BAY_LAT, BOX_LAT, boxPose, PUMP } from './bays.js'
import { bring, carry, change, CREW_SCALE, DOUSE, DROP, FAR, fetch, FIVE, FUEL, FUEL_ONLY, GRAB, HOLD, hold, holstered, LAID, LENGTH, MEET, NEW_AT, OLD_AT, PLUG, plug, PULL, SEAT, SPRAY, spray, standBy, SWEEP, WAITING, waitWithNozzle } from './crewMoves.js'
import { GAPS, WHEELS } from './guns.js'
import { createKit } from './kit.js'
import { advanceNitro } from './nitro.js'
import { WORK } from './pitStop.js'

const RUN = 7.5
// Late for a truck that already stands there.
const SPRINT = 15
// Half the room they leave a truck: beside it, and past its ends (m).
const SIDE = 1.9
const END = 3.4
// Seconds they stay after it drives off, enough for the high five, and how long the old wheels take to go.
const STAY = 1.7
const TIDY = 0.35
// How far from the truck's side they meet for the high five (m), clear of the old wheels on the ground.
const MEET_OUT = 2.15
// They go back if the truck they ran out for does not come (s).
const GIVE_UP = 2
// The old wheel's flight to the ground (s), and how high it lies.
const FLIGHT = 0.45
const LYING = 0.17
// Where the one with the extinguisher stands to use it, and out of the truck's way before and after, on the tents' side.
// In truck space (x is left), from the middle of the box.
const FRONT = { x: -0.5, z: 4.3 }
const ASIDE = { x: -2.05, z: 5.4 }
// Where the hose goes into the truck's nose, where they stand for it (at an angle, so the camera sees it), and where the hose leaves the pump (y: over the
// ground). The can is put down beside it.
const PORT = { x: -0.5, z: 2.4 }
const NOSE = { x: -1.27, z: 3.13 }
const OUTLET = { x: BAY_LAT + PUMP.l - BOX_LAT + 0.1, y: 1.07, z: PUMP.f }
const PUT_DOWN = { x: -3.35, z: 4.75 }
// How fast the liquid runs through the hose, and drains again (hoses/s).
const FLOW = 2.6
// Where the hose comes to the ground beside its holder: how far to the left (radians, 0 is straight ahead) and how far out
// (model m). Carried on the left, and on the road side at the truck, where the camera sees it. It swings over in front of
// them, at this rate (1/s).
const TRAIL = { left: 1.35, right: -0.75, out: 0.78 }
const SWING = 18
// The middle of the hood, and how far the horn's mouth is from the hand (model m).
const HOOD_Z = 1.35
const MOUTH = 0.34
const WALK = 2.6
const UP = new THREE.Vector3(0, 1, 0)

const turnTo = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from))

// wheel: from wheelPart in truck.js.
export function createCrew(crew, scene, wheel) {
  const kit = createKit(scene, wheel)
  // The wheel's own middle, and the size of the truck's wheel objects.
  wheel.geometry.computeBoundingBox()
  const middle = wheel.geometry.boundingBox.getCenter(new THREE.Vector3())
  const size = wheel.scale
  const reach = Math.abs(middle.x) * size
  const teams = crew.bays.map((people, bay) => ({
    bay, all: people, people: people.slice(0, 4), firefighter: people[4],
    // Where the extinguisher's mouth is and points, while it runs.
    jet: { on: false, x: 0, y: 0, z: 0, dx: 0, dy: 0, dz: 0 },
    // How far the liquid has come through the hose, 0 to 1, and seconds of pumping.
    full: 0, pumped: 0, swing: 0,
    fire: false, on: false, coming: 0, work: null, left: null, spots: null, truck: null,
  }))

  const matrix = new THREE.Matrix4()
  const offset = new THREE.Matrix4()
  const place = new THREE.Vector3()
  const from = new THREE.Vector3()
  const scale = new THREE.Vector3()
  const quat = new THREE.Quaternion()
  const lying = new THREE.Quaternion()
  const hubTurn = new THREE.Quaternion()
  const euler = new THREE.Euler(0, 0, 0, 'YXZ')
  const hub = new THREE.Vector3()

  // The wheel each person takes, so that together they run the least. x, z: the middle of that wheel. ox, oz: away
  // from the truck.
  function plan(team) {
    const pose = boxPose(team.bay)
    const sin = Math.sin(pose.yaw)
    const cos = Math.cos(pose.yaw)
    // The two on one side, for the high five: who has come over, and seconds into it.
    const pairs = { 1: { here: new Set(), five: 0 }, [-1]: { here: new Set(), five: 0 } }
    const spots = WHEELS.map((at, i) => {
      const side = Math.sign(at.x)
      const x = side * (1 + reach)
      const ox = side * cos
      const oz = -side * sin
      return { wheel: i, side, pair: pairs[side], x: pose.x + cos * x + sin * at.z, z: pose.z - sin * x + cos * at.z, ox, oz, yaw: Math.atan2(-ox, -oz), box: pose }
    })
    let best = null
    let least = Infinity
    const choose = (chosen, sum) => {
      if (sum >= least) return
      if (chosen.length === team.people.length) {
        best = chosen
        least = sum
        return
      }
      const person = team.people[chosen.length]
      for (const spot of spots) {
        if (!chosen.includes(spot)) choose([...chosen, spot], sum + Math.hypot(spot.x + spot.ox * WAITING - person.x, spot.z + spot.oz * WAITING - person.z))
      }
    }
    choose([], 0)
    return best
  }

  // One person this frame: goes to (x, z). Returns whether they have got there.
  function goTo(person, dt, x, z, pace) {
    const dx = x - person.wx
    const dz = z - person.wz
    const far = Math.hypot(dx, dz)
    if (far < 0.05) return true
    const step = Math.min(far, pace * dt)
    person.wx += (dx / far) * step
    person.wz += (dz / far) * step
    // A step or two sideways is not worth turning round for.
    if (far > 1.2) person.wyaw += turnTo(person.wyaw, Math.atan2(dx, dz)) * (1 - Math.exp(-14 * dt))
    return far <= pace * dt
  }

  // The same, but round the end of the truck in the box if it is in the way.
  function goRound(person, dt, spot, x, z) {
    const { box, ox, oz } = spot
    const ax = Math.sin(box.yaw)
    const az = Math.cos(box.yaw)
    const dx = person.wx - box.x
    const dz = person.wz - box.z
    const out = dx * ox + dz * oz
    const along = dx * ax + dz * az
    if (out > SIDE - 0.1) return goTo(person, dt, x, z, SPRINT)
    const end = along < 0 ? -END : END
    // First along the truck to its end, then across to their own side.
    const across = Math.abs(along) > END - 0.1 ? SIDE : Math.min(out, -SIDE)
    goTo(person, dt, box.x + ox * across + ax * end, box.z + oz * across + az * end, SPRINT)
    return false
  }

  function act(person, name, speed) {
    if (person.doing === name) return
    person.doing = name
    crew.act(person, name, speed)
  }
  function pose(person, name, seconds) {
    person.doing = ''
    crew.hold(person, name, seconds)
  }

  const footing = (person) => terrainHeight(person.wx, person.wz) - 0.03
  // From a person's own space (model meters) to the world.
  function toWorld(person, [x, y, z], out) {
    const sin = Math.sin(person.wyaw)
    const cos = Math.cos(person.wyaw)
    const s = CREW_SCALE
    return out.set(person.wx + (cos * x + sin * z) * s, footing(person) + y * s, person.wz + (cos * z - sin * x) * s)
  }

  function drawGun(person, [x, y, z, up, turn], grow = 1) {
    euler.set(-up, person.wyaw + turn, 0)
    kit.gun(matrix.compose(toWorld(person, [x, y, z], place), quat.setFromEuler(euler), scale.setScalar(CREW_SCALE * grow)))
  }
  // The can, the horn and the hose between them.
  const hoseFrom = new THREE.Vector3()
  function drawCan(person, { can, horn }, grow = 1) {
    const [x, y, z, up, turn] = horn
    quat.setFromEuler(euler.set(0, person.wyaw, 0))
    kit.can(matrix.compose(toWorld(person, can, hoseFrom), quat, scale.setScalar(CREW_SCALE * grow)))
    hoseFrom.y -= 0.05
    quat.setFromEuler(euler.set(-up, person.wyaw + turn, 0))
    kit.horn(matrix.compose(toWorld(person, [x, y, z], place), quat, scale.setScalar(CREW_SCALE * grow)))
    kit.hose(hoseFrom, place, grow)
  }
  // at: its middle. The outer face looks back at whoever holds it. spin: the way the truck's own wheel is turned.
  const facing = (yaw, spin, out) => out.setFromEuler(euler.set(0, yaw + Math.PI / 2, 0)).multiply(lying.setFromAxisAngle(place.set(1, 0, 0), spin))
  function drawWheel(at, turned, grow = 1) {
    offset.makeTranslation(-middle.x, -middle.y, -middle.z)
    kit.wheel(matrix.compose(at, turned, scale.setScalar(size * grow)).multiply(offset))
  }

  // Where the truck's wheel really is, now that it stands. Its own wheel shows until it is pulled off, and again from
  // when the new one is on.
  function meet(team, spot) {
    const part = team.truck.wheels[CORNERS[spot.wheel]].wheel
    part.updateWorldMatrix(true, false)
    hub.setFromMatrixPosition(part.matrixWorld)
    spot.x = hub.x + spot.ox * reach
    spot.z = hub.z + spot.oz * reach
    spot.y = hub.y
    spot.spin = part.rotation.x * spot.side
    return part
  }
  function showWheels(team, shown = () => true) {
    if (!team.truck) return
    WHEELS.forEach((_, i) => team.truck.wheels[CORNERS[i]].wheel.scale.setScalar(shown(i) ? size : 1e-4))
  }

  const standAt = (spot, away) => [spot.x + spot.ox * away, spot.z + spot.oz * away]

  // One person's wheel change, t seconds in.
  function changeWheel(person, spot, t, dt) {
    const now = change(Math.max(0, Math.min(t, LENGTH)))
    const [x, z] = standAt(spot, now.back)
    // Whoever is late runs the last bit, wheel in arms. t is negative until the fire is out.
    if (!person.there && !goRound(person, dt, spot, x, z)) {
      act(person, 'Carry', 1.5)
      drawGun(person, holstered)
      drawWheel(toWorld(person, carry().wheel, from), facing(person.wyaw, 0, quat))
      return
    }
    person.there = true
    person.wx = x
    person.wz = z
    person.wyaw += turnTo(person.wyaw, spot.yaw) * (1 - Math.exp(-22 * dt))
    if (t < 0) return standReady(person, spot, dt)
    pose(person, 'Change', t)
    drawGun(person, now.gun)
    if (now.wheel) {
      const turn = now.wheel[3]
      toWorld(person, now.wheel, from)
      // Close to the truck it meets the hub exactly, whatever the ground does.
      const meets = t < LAID ? 0 : Math.max(0, 1 - Math.hypot(from.x - spot.x, from.z - spot.z) / 0.3)
      from.lerp(place.set(spot.x, spot.y, spot.z), meets)
      drawWheel(from, facing(person.wyaw + turn, spot.spin, quat))
    }
  }

  // The new wheel standing ready, and the old one on its way to the ground and lying there.
  function looseWheels(spot, t, grow) {
    const [x, z] = standAt(spot, FAR)
    const stood = { wx: x, wz: z, wyaw: spot.yaw }
    if (t >= LAID && t < GRAB) drawWheel(toWorld(stood, [NEW_AT.x / CREW_SCALE, 0.565 / CREW_SCALE, NEW_AT.z / CREW_SCALE], from), facing(spot.yaw, spot.spin, quat))
    if (t < DROP) return
    const u = Math.min(1, (t - DROP) / FLIGHT)
    const thrown = change(DROP - 1e-4).wheel
    const turn = thrown[3]
    toWorld(stood, thrown, from)
    toWorld(stood, [OLD_AT.x / CREW_SCALE, 0, OLD_AT.z / CREW_SCALE], hub)
    hub.y = terrainHeight(hub.x, hub.z) + LYING
    from.lerp(hub, u)
    from.y += Math.sin(u * Math.PI) * 0.28
    facing(spot.yaw + turn, spot.spin, quat)
    // Lands flat, face up, and rocks a little.
    const rock = u < 1 ? 0 : Math.exp(-(t - DROP - FLIGHT) * 9) * Math.sin((t - DROP - FLIGHT) * 26) * 0.16
    lying.setFromAxisAngle(place.set(0, 0, 1), Math.PI / 2 + rock).premultiply(hubTurn.setFromAxisAngle(UP, spot.yaw + turn))
    quat.slerp(lying, u * u)
    if (grow > 0) drawWheel(from, quat, grow)
  }
  function work(team, dt) {
    team.spots.forEach((spot, i) => {
      if (team.left === null) meet(team, spot)
      const person = team.people[i]
      const t = team.work - DOUSE - GAPS[spot.wheel]
      looseWheels(spot, t, team.left === null ? 1 : Math.min(1, 1 + team.left / TIDY))
      if (t < LENGTH) changeWheel(person, spot, t, dt)
      else celebrate(team, person, spot, dt)
    })
    if (team.left === null) {
      showWheels(team, (wheel) => {
        const t = team.work - DOUSE - GAPS[wheel]
        return t < PULL || t >= SEAT
      })
    }
  }

  // Done: over to the other one on their side of the truck, one high five, and nothing more.
  function celebrate(team, person, spot, dt) {
    const { pair } = spot
    if (team.left !== null && team.left <= 0 && !(pair.five > 0 && pair.five < FIVE)) return goHome(person, dt)
    drawGun(person, holstered)
    const other = team.spots.find((o) => o.pair === pair && o !== spot)
    // The way to the other one.
    const far = Math.hypot(other.x - spot.x, other.z - spot.z)
    const ax = (other.x - spot.x) / far
    const az = (other.z - spot.z) / far
    const x = (spot.x + other.x) / 2 + spot.ox * MEET_OUT - ax * MEET.ahead + az * MEET.right
    const z = (spot.z + other.z) / 2 + spot.oz * MEET_OUT - az * MEET.ahead - ax * MEET.right
    if (!goTo(person, dt, x, z, WALK)) return act(person, 'Run', 0.75)
    person.wyaw += turnTo(person.wyaw, Math.atan2(ax, az)) * (1 - Math.exp(-16 * dt))
    pair.here.add(person)
    if (pair.here.size === 2) pair.five += dt / 2
    if (pair.five > 0 && pair.five < FIVE) pose(person, 'HighFive', pair.five)
    else act(person, 'Idle', 1)
  }

  function walkHome(person, dt, clip) {
    person.home = goTo(person, dt, person.x, person.z, WALK)
    if (person.home) {
      act(person, 'Idle', 1)
      person.wyaw += turnTo(person.wyaw, person.yaw) * (1 - Math.exp(-12 * dt))
    } else act(person, clip, 0.75)
  }
  function goHome(person, dt) {
    walkHome(person, dt, 'Run')
    drawGun(person, holstered)
  }

  // Beside the box with the new wheel in their arms.
  function standReady(person, spot, dt, grow = 1) {
    person.hop = ((person.hop ?? spot.wheel * 0.13) + dt) % HOLD
    pose(person, 'Hold', person.hop)
    const held = hold(person.hop)
    drawGun(person, held.gun, grow)
    drawWheel(toWorld(person, held.wheel, from), facing(person.wyaw, 0, quat), grow)
  }

  // A place in the truck's space, in the world.
  const besideBox = (box, { x, z }) => [box.x + Math.cos(box.yaw) * x + Math.sin(box.yaw) * z, box.z - Math.sin(box.yaw) * x + Math.cos(box.yaw) * z]

  const outlet = new THREE.Vector3()
  const ahead = new THREE.Vector3()
  const slack = new THREE.Vector3()
  const trail = new THREE.Vector3()
  const past = new THREE.Vector3()
  // The nozzle in their hands and the hose from the pump to it.
  function drawNozzle(team, person, [x, y, z, up, turn]) {
    euler.set(-up, person.wyaw + turn, 0)
    quat.setFromEuler(euler)
    kit.nozzle(matrix.compose(toWorld(person, [x, y, z], place), quat, scale.setScalar(CREW_SCALE)))
    ahead.set(0, 0, 1).applyQuaternion(quat)
    const [ox, oz] = besideBox(team.spots[0].box, OUTLET)
    outlet.set(ox, terrainHeight(ox, oz) + OUTLET.y, oz)
    // Its slack lies on the side of the road.
    const { yaw } = team.spots[0].box
    slack.set(Math.cos(yaw) + Math.sin(yaw) * 0.5, 0, Math.cos(yaw) * 0.5 - Math.sin(yaw))
    // Round their side to the pump, never through them.
    const angle = TRAIL.left + (TRAIL.right - TRAIL.left) * team.swing
    toWorld(person, [Math.sin(angle) * TRAIL.out, 0, Math.cos(angle) * TRAIL.out], trail)
    past.subVectors(outlet, trail).setY(0).normalize()
    past.x -= Math.cos(person.wyaw) * team.swing
    past.z += Math.sin(person.wyaw) * team.swing
    kit.nitro(outlet, place.addScaledVector(ahead, -0.16 * CREW_SCALE), ahead, trail, past.normalize(), slack, footing(person) + 0.03, team.full, team.pumped)
  }

  // The same person with the nitro hose: waits by the pump, plugs it into the truck's nose, and pulls it out in time.
  function fuel(team, dt) {
    const { firefighter: person, work: t, left } = team
    const { box } = team.spots[0]
    if (left !== null && left <= 0) return walkHome(person, dt, 'Run')
    const times = team.fire ? FUEL : FUEL_ONLY
    const atTruck = left === null && t !== null && t >= times.go && t < times.until
    const there = goTo(person, dt, ...besideBox(box, atTruck ? NOSE : ASIDE), RUN)
    let now = bring()
    let plugged = false
    if (there) {
      const [x, z] = besideBox(box, atTruck ? PORT : { x: 0, z: HOOD_Z })
      const off = turnTo(person.wyaw, Math.atan2(x - person.wx, z - person.wz))
      person.wyaw += off * (1 - Math.exp(-22 * dt))
      person.hop = (person.hop ?? 0) + dt
      const [name, move, length] = atTruck ? ['Plug', plug, PLUG] : ['WaitNozzle', waitWithNozzle, HOLD]
      now = move(person.hop % length)
      pose(person, name, person.hop % length)
      plugged = atTruck && Math.abs(off) < 0.2
    } else act(person, 'Bring', 1.4)
    team.swing += ((atTruck ? 1 : 0) - team.swing) * (1 - Math.exp(-SWING * dt))
    const flowing = plugged && t >= times.from
    if (flowing) team.pumped += dt
    team.full = Math.max(0, Math.min(1, team.full + (flowing ? FLOW : -FLOW) * dt))
    drawNozzle(team, person, now.horn)
  }

  // The can stands beside the pump until they go home.
  function drawPutDown(team) {
    const [x, z] = besideBox(team.spots[0].box, PUT_DOWN)
    const grow = team.left === null ? 1 : Math.max(0, Math.min(1, 1 + team.left / TIDY))
    if (grow === 0) return
    const stood = { wx: x, wz: z, wyaw: team.spots[0].box.yaw }
    drawCan(stood, { can: [0, 0.52, 0], horn: [0.17, 0.12, 0.05, 0, 1.2] }, grow)
  }

  // The one with the extinguisher, all the way from the tent and back.
  function helpOut(team, dt) {
    if (team.fire && !team.firefighter.empty) return fightFire(team, dt)
    team.jet.on = false
    if (team.fire) drawPutDown(team)
    fuel(team, dt)
  }
  function fightFire(team, dt) {
    const { firefighter: person, jet, work: t, left } = team
    const { box } = team.spots[0]
    jet.on = false
    person.grown = Math.min(1, person.grown + dt / 0.2)
    if (left !== null && left <= 0) {
      walkHome(person, dt, 'Fetch')
      drawCan(person, fetch())
      return
    }
    const inFront = t !== null && t < DOUSE
    if (!goTo(person, dt, ...besideBox(box, inFront ? FRONT : ASIDE), RUN)) {
      act(person, 'Fetch', 1.4)
      drawCan(person, fetch(), person.grown)
      return
    }
    // Back by the pump with the fire out: from here on it is the hose.
    if (t !== null && !inFront) person.empty = true
    const [hoodX, hoodZ] = besideBox(box, { x: 0, z: HOOD_Z })
    const toHood = turnTo(person.wyaw, Math.atan2(hoodX - person.wx, hoodZ - person.wz))
    person.wyaw += toHood * (1 - Math.exp(-18 * dt))
    person.hop = (person.hop ?? 0) + dt
    const spraying = inFront && Math.abs(toHood) < 0.25 && t >= SPRAY.from && t < SPRAY.until
    const [name, move, length] = spraying ? ['Spray', spray, SWEEP] : ['StandBy', standBy, HOLD]
    const now = move(person.hop % length)
    pose(person, name, person.hop % length)
    drawCan(person, now, person.grown)
    if (!spraying) return
    const [hx, hy, hz, up, turn] = now.horn
    const yaw = person.wyaw + turn
    const flat = Math.cos(up)
    Object.assign(jet, { on: true, dx: Math.sin(yaw) * flat, dy: Math.sin(up), dz: Math.cos(yaw) * flat })
    toWorld(person, [hx, hy, hz], place)
    jet.x = place.x + jet.dx * MOUTH * CREW_SCALE
    jet.y = place.y + jet.dy * MOUTH * CREW_SCALE
    jet.z = place.z + jet.dz * MOUTH * CREW_SCALE
  }

  // On their way out, and waiting.
  function comeOut(person, spot, dt) {
    const [x, z] = standAt(spot, WAITING)
    // Out of nothing, but quickly: they picked it up in the tent.
    person.grown = Math.min(1, person.grown + dt / 0.2)
    if (goTo(person, dt, x, z, RUN)) {
      person.wyaw += turnTo(person.wyaw, spot.yaw) * (1 - Math.exp(-14 * dt))
      return standReady(person, spot, dt, person.grown)
    }
    act(person, 'Carry', 1.4)
    const held = carry()
    drawGun(person, held.gun, person.grown)
    drawWheel(toWorld(person, held.wheel, from), facing(person.wyaw, 0, quat), person.grown)
  }

  function update(dt) {
    advanceNitro(dt)
    kit.start()
    for (const team of teams) {
      if (!team.on) continue
      if (team.work !== null) team.work = team.left === null ? Math.min(team.work + dt, WORK) : team.work + dt
      else if (team.left === null && (team.coming -= dt) <= 0) team.left = 0
      if (team.left !== null) team.left -= dt
      if (team.work !== null) work(team, dt)
      else team.people.forEach((person, i) => (team.left === null ? comeOut(person, team.spots[i], dt) : goHome(person, dt)))
      helpOut(team, dt)
      for (const person of team.all) crew.pose(person, person.wx, footing(person), person.wz, person.wyaw, 0)
      if (team.left !== null && team.left <= -TIDY && team.all.every((person) => person.home)) free(team)
    }
    kit.finish()
  }

  function free(team) {
    showWheels(team)
    team.on = false
    team.truck = null
    team.jet.on = false
    for (const person of team.all) crew.release(person)
  }

  return {
    // The truck is on its way in, burning or not. Say it again for as long as that is true.
    ready(bay, fire = true) {
      const team = teams[bay]
      if (!team) return
      team.coming = GIVE_UP
      if (team.on && team.left === null) {
        team.fire ||= fire
        return
      }
      if (!team.on) {
        for (const person of team.all) {
          crew.hire(person)
          Object.assign(person, { wx: person.x, wz: person.z, wyaw: person.face, doing: '' })
        }
      }
      for (const person of team.all) Object.assign(person, { home: false, there: false, empty: false, grown: 0, hop: undefined })
      showWheels(team)
      Object.assign(team, { on: true, fire, full: 0, pumped: 0, swing: 0, work: null, left: null, spots: plan(team), truck: null })
    },
    // It stands still. rig: from rigTruck in truck.js. at: where the clock of pitStop.js starts.
    work(bay, rig, at = 0) {
      if (teams[bay]?.on) Object.assign(teams[bay], { work: at, truck: rig })
    },
    // The extinguisher's jet: { x, y, z } and its direction { dx, dy, dz }, or null while it is not running.
    jet: (bay) => (teams[bay]?.jet.on ? teams[bay].jet : null),
    // It has gone, with all its wheels.
    done(bay) {
      const team = teams[bay]
      if (!team?.on) return
      showWheels(team)
      team.left = STAY
    },
    reset() {
      for (const team of teams) if (team.on) free(team)
      kit.start()
      kit.finish()
    },
    update(dt) { if (dt > 0) update(dt) },
  }
}

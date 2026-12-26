import * as THREE from 'three/webgpu'
import { attribute, color, min, mix, normalWorld, positionWorldDirection, reflectVector, smoothstep, vec3 } from 'three/tsl'
import { aoNoReceiveBlended } from './aoMarks.js'
import { GLTFLoader } from './loaders.js'
import { BILLBOARD_SPOTS } from './billboards.js'
import { PALM_TOPS } from './flora.js'
import { poleTops } from './powerline.js'
import { villaTops } from './villas.js'
import { MISSION_TOPS } from './missionSite.js'
import { gridOver, shineUnderGrid } from './gridInLens.js'
import { createHeliCamera } from './heliCamera.js'
import { createHeliPilot } from './heliPilot.js'
import { MENU_CUES } from './cameras/menuWatch.js'
import { createHeliAudio } from './heliSound.js'
import { mergeProp } from './mergeProp.js'
import { nearStartArch, onPavement, pointAtS, roadDistance, terrainHeight, TRACK_LENGTH, WATER_LEVEL } from './track.js'

// An H120 built by scripts/helicopter_blender.py: in meters, nose -X, painted in flat colors from palette.js.
const MODEL_URL = '/models/helicopter.glb'
// Three blades, made by scripts/rotor_disc_texture.py. Its first one lies along +X, like the hub's first arm.
const MAIN_ROTOR_DISC_URL = '/textures/vfx/helicopter_rotor_disc.png'
const TAIL_ROTOR_DISC_URL = '/textures/vfx/Snurrande%20rotor%20med%20metallnav.png'
// Meters across. The tail one fits inside its ring in the fin.
const MAIN_ROTOR_SPAN = 14.7
const TAIL_ROTOR_SPAN = 1.9
// 1 revolution per second. The disc textures already read as a blur.
const MAIN_ROTOR_SPIN = Math.PI * 2
const TAIL_ROTOR_SPIN = Math.PI * 2
// High coverage vs low chase — he mostly hangs above, then drops in on you.
const HIGH_ALT = 32
const LOW_ALT = 12
const HIGH_SIDE = 24
const LOW_SIDE = 10
const CIRCUIT_SPEED = 28
// A low pass once a minute at most, long enough to glide down, hold and climb away.
const LOW_CYCLE = 60
const LOW_START = 32
const LOW_END = 50
// How he flies on station. He keeps to a rounded-off version of the road, the average of this stretch around the
// truck, so hairpins and swerves become one wide arc. He is never pushed harder than his lean can show (m/s²),
// and a push takes about a second to build. That is what makes him heavy.
const COURSE_BACK = 45
const COURSE_AHEAD = 105
const STATION_ACCEL = 5
const REJOIN_ACCEL = 5.5
const STATION_OMEGA = 0.65
const PUSH_BUILD = 1.7
// Fastest he closes on his place, on top of the truck's own speed, in m/s.
const STATION_CLOSE = 16
const CLIMB_RATE = 6
const SINK_RATE = 5
const CLIMB_ACCEL = 2.6
// Skids hang 3.66 m under the root. This leaves them about 3.9 m off the dirt:
// clear of heads, barriers and flag poles, close enough to throw rotor wash.
const SKIM_ALT = 7.6
// On station he stays this far above any ground under him, and climbs when a hill cuts off
// his view of the truck, by at most SIGHT_MAX over the truck.
const GROUND_CLEAR = 6
const SIGHT_CLEAR = 2
// His view is the camera's, which hangs this far under the root.
const LENS_DROP = 2.5
const SIGHT_MAX = 55
// Root height that keeps the skids about 1.2 m above the arch crown.
const ARCH_CLEAR = 14
// Attitude. A helicopter moves by tilting its rotor, so the body leans into whatever
// acceleration he is really pulling, and the whole ship takes about a second to roll over.
const GRAVITY = 9.81
const DEG = Math.PI / 180
const MAX_BANK = 28 * DEG
// Near the dirt he keeps the disc flatter.
const MAX_BANK_SKIM = 18 * DEG
const MAX_NOSE_DOWN = 15 * DEG
const MAX_NOSE_UP = 10 * DEG
// Nose-down needed to push against the air, as m/s² per m/s of forward speed.
const CRUISE_DRAG = 0.045
// Hover trim: a touch nose-up, one skid low.
const HOVER_NOSE = -2 * DEG
const HOVER_BANK = 1.5 * DEG
// Held in the race intro as he flies on over the grid: to his right, with the road.
const APPROACH_BANK = -9 * DEG
const VEL_SMOOTH = 5
const ACCEL_SMOOTH = 2.6
const ROLL_OMEGA = 1.9
const PITCH_OMEGA = 1.4
const YAW_OMEGA = 1.1
const ROLL_RATE = 24 * DEG
const PITCH_RATE = 16 * DEG
const YAW_RATE = 28 * DEG
// The station he holds swings round with the truck's heading, not with every flick of it.
const COURSE_OMEGA = 0.6
const COURSE_RATE = 20 * DEG
// How far off he sounds, in meters, while the menu films him up close.
const STAGE_HEAR = 50
// And in the view through his lens in the race intro: a little further than in the flight, so its motors are heard.
const LENS_HEAR = 30
// He fills the picture in the close-up before it, and the sound too: times his usual level right beside the camera.
export const CLOSE_BOOST = 2.5
// Faster than this in one step is a cut, not flying.
const TELEPORT_SPEED = 150

// Flyby, once a lap: he leaves the truck, lines up behind one of these straights, and starts his
// run so that he sweeps low over the trucks just as they reach it. Then he skims the road out in
// front, pulls up, wheels round and flies back to his usual station.
// Each is a stretch of road in meters from the line. `meet` is how far into it he passes the
// truck, `speed` the fastest he can take its bend, `turn` the side he wheels off to.
const FLYBYS = [
  { from: 490, to: 640, meet: 70, speed: 46, turn: -1 }, // over the crest and out to sea
  { from: 1044, to: 1154, meet: 60, speed: 36, turn: -1 }, // across the stone bridge
]
// Every lap besides, along the ocean drive: he drops off the hill onto the sea and keeps pace low over the water,
// ahead of the truck and above the jetski that races it (oceanRun.js). Meters round the lap where the truck is when
// he sets off and when he pulls up, and his place from the truck: ahead along the road, out to sea, and over the water.
// From wherever he is when the truck reaches `from`, he flies one long curve that puts him on SHORE_LINE at `join`.
const SHORE = { from: 440, latest: 600, join: 716, to: 813 }
// Where he is (x, y, z) for each place of the truck, some 20 m ahead of it and out past the jetski.
const SHORE_LINE = [
  [716, -13, 7.4, 188.5], [730, -28, 7.3, 188], [744, -44, 7.3, 186.5], [760, -61, 8, 182], [777, -79, 10.5, 175.5],
  [795, -96, 17, 167], [813, -108, 25, 153], [831, -113, 33, 136],
]
// How fast his pace along it may change, in m/s².
const SHORE_ACCEL = 3
// Straight run-in before the stretch, and run-out after it.
const RUN_IN = 130
const RUN_OUT = 160
const LINE_STEP = 5
// He leaves this long before the truck gets there.
const FLYBY_NOTICE = 23
// The least he can make it in. After the ocean drive he has little more than this for the stone bridge.
const FLYBY_LEAST = 14
// A truck slower than this is crashed or stuck: leave the flyby for the next spot.
const FLYBY_MIN_SPEED = 6
// What a truck averages around the lap, to guess when it gets somewhere.
const TRUCK_PACE = 17
const RUN_ACCEL = 8
// Rivals further ahead than this aren't part of the bunch he passes.
const BUNCH_AHEAD = 90
// Off the middle of the road, toward the bend he is about to take, so he stays in the windshield.
const FLYBY_LANE = 6
// The trailer's pass, straight over the player's truck (passOver): seconds until he is over it, how much faster than it he
// goes, his least speed until then, how long he stays out in front of it, low, before he pulls up, how far out that is in
// meters, and the side he wheels off to.
const PASS = { reach: 1.5, closing: 18, least: 26, front: 3.6, gap: 34, turn: -1 }
const GATHER_ALT = 18
// Over the trucks his skids are 6.3 m up, which clears one in mid-jump.
const OVER_ALT = 10
const BREAK_SPEED = 17
const BREAK_ALT = 25
// Hardest he pulls while flying free of the truck, m/s². Matches the bank he shows.
const FREE_ACCEL = 7.5
const GATHER_ACCEL = 4.5
const FREE_BANK = 38 * DEG
const FREE_NOSE_UP = 16 * DEG
// Away from the road there are palms, rocks and masts, so he flies this much higher there.
const OFF_ROAD_LIFT = 8
// Billboards, power poles and palms stand taller than that. He hops over any within reach of his path.
const SKID_DROP = 3.66
const HOP_MARGIN = 2
const POLE_REACH = 15
const BILLBOARD_TOP = 15
const BILLBOARD_REACH = 15
// Crown plus his rotor.
const PALM_REACH = 11
const VILLA_REACH = 9

// Round the player's burning wreck, like a news helicopter: meters off it and over it, and his speed along the circle.
const WRECK_ORBIT = { radius: 25, alt: 24, speed: 8 }
// Where he flies to: this far (radians) round the circle from where he is.
const WRECK_LEAD = 0.2

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v))
}

function wrapAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a))
}

function smooth01(t) {
  const u = clamp(t, 0, 1)
  return u * u * (3 - 2 * u)
}

// The windows show the cabin and the pilot, with the sky mirrored over them: this much of it straight on, and all of
// it at a glancing angle. GLASS_TINT is how much of the cabin the smoked glass itself holds back.
const GLASS_MIRROR = 0.11
const GLASS_TINT = 0.18
// How bright the lamps burn, as a multiple of their color. The bloom picks up what passes 1.28.
const LAMP_GLOW = 2.6
// The nose camera's lens is a full mirror from every side.
const LENS_MIRROR = 1
// It mostly faces down, where the folded sky alone is nearly black. So it shows sunlit sand near the horizon, fading
// to this share straight below, with a little of the sky over it to keep it glassy.
const LENS_LAND = 0xb08058
const LENS_LAND_LIGHT = 0.55
const LENS_LAND_BELOW = 0.12
const LENS_LAND_SKY = 0.35
// Brightest a reflection gets. Bloom starts at 1.28, and the sun in the glass would spread over the whole door.
const GLASS_MOST = 1.1
// Under the horizon there is no picture of the ground to show, so the sky is folded down and dimmed to this.
const GLASS_LAND = 0x8a7460

// skyAt: the sky as the background draws it, along any direction (game/sky.js). The paint's roughness stays, so
// the sun's own highlight is no larger than before.
function glassMaterial(paint, skyAt, lens = false) {
  const mat = new THREE.MeshStandardNodeMaterial({ color: paint.color, roughness: paint.roughness, metalness: 0 })
  mat.name = `Helicopter${paint.name}`
  const facing = positionWorldDirection.dot(normalWorld).abs().oneMinus()
  const mirror = mix(lens ? LENS_MIRROR : GLASS_MIRROR, 1, facing.pow(3))
  const { x, y, z } = reflectVector
  const sky = skyAt(vec3(x, y.abs(), z))
  const land = lens
    ? color(LENS_LAND).mul(LENS_LAND_LIGHT).mul(mix(1, LENS_LAND_BELOW, smoothstep(0, 0.75, y.negate()))).add(sky.mul(LENS_LAND_SKY))
    : sky.mul(color(GLASS_LAND))
  const seen = mix(land, sky, smoothstep(-0.12, 0.03, y))
  const mirrored = min(seen.mul(mirror), GLASS_MOST)
  if (lens) {
    mat.emissiveNode = min(gridOver(mirrored), GLASS_MOST)
    mat.roughnessNode = shineUnderGrid(paint.roughness)
    return mat
  }
  // Blending scales everything by the opacity, so the reflection is lifted by as much to keep its strength.
  const solid = mirror.oneMinus().mul(1 - GLASS_TINT).oneMinus()
  mat.transparent = true
  mat.depthWrite = false
  mat.opacityNode = solid
  mat.emissiveNode = mirrored.div(solid)
  return aoNoReceiveBlended(mat)
}

// All the lamps in one draw. mergeProp has stored their colors per vertex.
function lampMaterial() {
  const mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.3, metalness: 0 })
  mat.name = 'HelicopterLamps'
  mat.colorNode = attribute('paint', 'vec3')
  mat.emissiveNode = attribute('paint', 'vec3').mul(LAMP_GLOW)
  return mat
}

export async function createHelicopter(scene, skyAt) {
  const visual = (await new GLTFLoader().loadAsync(MODEL_URL)).scene
  const part = (name) => visual.getObjectByName(name)
  const body = part('Body')
  const mainRotor = part('MainRotor')
  const tailRotor = part('TailRotor')
  const pan = part('GimbalPan')
  const tilt = part('GimbalTilt')
  visual.traverse((object) => {
    if (!object.isMesh) return
    object.castShadow = object.receiveShadow = true
    if (object.material.name !== 'Glass') return
    // No shadow, so the sun gets into the cabin.
    object.castShadow = false
    object.renderOrder = 1
    object.material = glassMaterial(object.material, skyAt)
  })
  const lamps = mergeProp(part('Lamps'))
  lamps.traverse((object) => {
    if (object.isMesh) object.material = lampMaterial()
  })
  tilt.traverse((object) => {
    if (object.isMesh && object.material.name === 'Lens') object.material = glassMaterial(object.material, skyAt, true)
  })
  // Eight draws for the ship: the body, its windows, its lamps, the hub, the fan, the two parts of the camera that
  // move, and its lens.
  mergeProp(body)
  mergeProp(mainRotor)
  mergeProp(tailRotor)
  mergeProp(tilt)
  const ball = new Set()
  tilt.traverse((object) => ball.add(object))
  mergeProp(pan, { keep: (mesh) => ball.has(mesh) })

  const root = new THREE.Group()
  root.name = 'RaceHelicopter'
  root.add(visual)
  scene.add(root)
  const gimbal = createHeliCamera(root, pan, tilt, part('GimbalLens'))
  const pilot = await createHeliPilot(part('PilotSeat'))

  // Spinning discs stand in for the blur of the blades.
  const loader = new THREE.TextureLoader()
  function addRotorDisc(hub, name, span, url, layFlat) {
    const map = loader.load(url)
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = 8
    const disc = new THREE.Mesh(
      new THREE.PlaneGeometry(span, span),
      new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
    )
    disc.name = name
    if (layFlat) disc.rotation.x = -Math.PI / 2
    disc.renderOrder = 2
    hub.add(disc)
  }
  addRotorDisc(mainRotor, 'MainRotorDisc', MAIN_ROTOR_SPAN, MAIN_ROTOR_DISC_URL, true)
  addRotorDisc(tailRotor, 'TailRotorDisc', TAIL_ROTOR_SPAN, TAIL_ROTOR_DISC_URL, false)

  const audio = createHeliAudio()
  const tallSigns = BILLBOARD_SPOTS.map((b) => ({ x: b.x, z: b.z, top: terrainHeight(b.x, b.z) + BILLBOARD_TOP }))
  const tallPoles = poleTops()
  const tallHouses = [...villaTops(), ...MISSION_TOPS]
  let s = 0
  let clock = 0
  let lowBlend = 0
  let skim = 0
  let hfx = 0
  let hfz = 1
  let wash = 0
  let hvx = 0
  let hvz = 0
  let sideSign = 1
  let sideBlend = 1
  let wasLow = false
  const roll = { a: 0, v: 0 }
  const pitch = { a: 0, v: 0 }
  const heading = { a: 0, v: 0 }
  const course = { a: 0, v: 0 }
  let courseReady = false
  // Smoothed velocity and acceleration, read off the path he actually flew.
  // Flyby: null on station, otherwise which part of it he is flying.
  let flyby = null
  let flybyLap = -1
  let stayHigh = false
  let flybyOrder = [0, 1]
  let shoreLap = -1
  // Which way round the wreck he flies: 1, -1, or 0 until there is one.
  let wreckSide = 0
  // The curve he takes down to the water, from where he was.
  let shoreIn = null
  let passClock = 0
  // 0 on station, 1 in a flyby: how hard he may lean.
  let free = 0
  const place = { x: 0, z: 0, vx: 0, vz: 0, ready: false }
  let eyeY = 0
  let carSpeed = 0
  let aimX = 0
  let aimZ = 0
  const motion = { ready: false, x: 0, z: 0, vx: 0, vz: 0, ax: 0, az: 0, fresh: false }
  // Posed by the start menu's camera instead of flying.
  let staged = false
  // Seconds into that shot.
  let stagedFor = 0
  let armedCine = false
  // The heading he flew in to the grid on, or null if there was no run in.
  let approachYaw = null
  // Which part of the opening he is in; it cuts between them.
  let approachPart = 0
  let px = 0
  let py = HIGH_ALT
  let pz = 0
  let pvx = 0
  let pvy = 0
  let pvz = 0

  function damp(value, vel, target, omega, zeta, dt, minAccel, maxAccel) {
    let accel = omega * omega * (target - value) - 2 * zeta * omega * vel
    if (minAccel != null) accel = clamp(accel, minAccel, maxAccel)
    vel += accel * dt
    return [value + vel * dt, vel]
  }

  // Critically damped turn toward an angle: it gathers, carries, and settles without overshoot.
  function swing(state, target, omega, maxRate, dt) {
    const accel = omega * omega * wrapAngle(target - state.a) - 2 * omega * state.v
    state.v = clamp(state.v + accel * dt, -maxRate, maxRate)
    state.a += state.v * dt
  }

  // Nose is model -X; +90° aligns it with travel heading. So X is the roll axis (positive
  // leans toward (fz, -fx)) and Z is the pitch axis (positive drops the nose).
  function applyAttitude() {
    hfx = Math.sin(heading.a)
    hfz = Math.cos(heading.a)
    root.rotation.set(roll.a, heading.a + Math.PI / 2, pitch.a, 'YZX')
  }

  function snapAttitude(yaw) {
    heading.a = yaw
    heading.v = roll.v = pitch.v = 0
    roll.a = HOVER_BANK
    pitch.a = HOVER_NOSE
    motion.ready = false
    applyAttitude()
  }

  // Lean and point the body from the path just flown. `idleYaw` is where he looks while too
  // slow for the airflow to line the tail up behind him. `lean`: how much of APPROACH_BANK he holds instead of the turn's own, 0 to 1.
  function flyAttitude(idleYaw, dt, lean = 0) {
    const x = root.position.x
    const z = root.position.z
    const vx = (x - motion.x) / dt
    const vz = (z - motion.z) / dt
    motion.x = x
    motion.z = z
    if (!motion.ready || Math.hypot(vx, vz) > TELEPORT_SPEED) {
      // After a cut, pick the speed up from the next step instead of reading a huge shove.
      motion.vx = motion.vz = motion.ax = motion.az = 0
      motion.fresh = motion.ready = true
    } else if (motion.fresh) {
      motion.vx = vx
      motion.vz = vz
      motion.fresh = false
    } else {
      const kv = 1 - Math.exp(-VEL_SMOOTH * dt)
      const dvx = (vx - motion.vx) * kv
      const dvz = (vz - motion.vz) * kv
      motion.vx += dvx
      motion.vz += dvz
      const ka = 1 - Math.exp(-ACCEL_SMOOTH * dt)
      motion.ax += (dvx / dt - motion.ax) * ka
      motion.az += (dvz / dt - motion.az) * ka
    }

    const speed = Math.hypot(motion.vx, motion.vz)
    const moving = smooth01((speed - 5) / 10)
    const slip = speed > 0.1 ? wrapAngle(Math.atan2(motion.vx, motion.vz) - idleYaw) : 0
    swing(heading, idleYaw + slip * moving, YAW_OMEGA, YAW_RATE, dt)

    const fx = Math.sin(heading.a)
    const fz = Math.cos(heading.a)
    const accelSide = motion.ax * fz - motion.az * fx
    const accelAhead = motion.ax * fx + motion.az * fz
    const ahead = motion.vx * fx + motion.vz * fz
    free += ((flyby ? 1 : 0) - free) * (1 - Math.exp(-1.5 * dt))
    // Lean that balances the turn, eased into its limit so he never hits a stop.
    const maxBank = MAX_BANK + (MAX_BANK_SKIM - MAX_BANK) * skim + (FREE_BANK - MAX_BANK) * free
    const hover = 1 - moving
    const turnBank = Math.atan2(accelSide, GRAVITY) + HOVER_BANK * hover
    const bankT = turnBank + (APPROACH_BANK - turnBank) * lean + Math.sin(clock * 0.63) * 0.6 * DEG
    const noseT = Math.atan2(accelAhead * 0.6 + ahead * CRUISE_DRAG, GRAVITY) + HOVER_NOSE * hover + Math.sin(clock * 0.47 + 1.3) * 0.5 * DEG
    const maxNose = noseT > 0 ? MAX_NOSE_DOWN : MAX_NOSE_UP + (FREE_NOSE_UP - MAX_NOSE_UP) * free
    swing(roll, maxBank * Math.tanh(bankT / maxBank), ROLL_OMEGA, ROLL_RATE, dt)
    swing(pitch, maxNose * Math.tanh(noseT / maxNose), PITCH_OMEGA, PITCH_RATE, dt)
    applyAttitude()
  }

  function spinRotors(dt) {
    mainRotor.rotateY(dt * MAIN_ROTOR_SPIN)
    // Disc sits in local XY; spin around Z so it stays flush with the fenestron.
    tailRotor.rotateZ(dt * TAIL_ROTOR_SPIN)
  }

  function lowPassAmount(t) {
    const cycle = ((t % LOW_CYCLE) + LOW_CYCLE) % LOW_CYCLE
    if (cycle < LOW_START || cycle > LOW_END) return 0
    const u = (cycle - LOW_START) / (LOW_END - LOW_START)
    // Longer ease in than out — the dive should gather, then still have a beat on the car.
    if (u < 0.3) return smooth01(u / 0.3)
    if (u > 0.76) return smooth01((1 - u) / 0.24)
    return 1
  }

  // The bottom of a low pass: down near the dirt long enough to raise a cloud, then back up.
  function skimAmount(t) {
    const cycle = ((t % LOW_CYCLE) + LOW_CYCLE) % LOW_CYCLE
    if (cycle < LOW_START || cycle > LOW_END) return 0
    const u = (cycle - LOW_START) / (LOW_END - LOW_START)
    if (u < 0.18 || u > 0.82) return 0
    if (u < 0.32) return smooth01((u - 0.18) / 0.14)
    if (u > 0.68) return smooth01((0.82 - u) / 0.14)
    return 1
  }

  // The start arch's crown is 9.1 m, and the finish flags stand in that same box.
  function archAhead(x, z, fx, fz) {
    if (nearStartArch(x, z)) return true
    for (let d = 12; d <= 60; d += 12) {
      if (nearStartArch(x + fx * d, z + fz * d)) return true
    }
    return false
  }

  function poseCircuit(along, side, alt, dt, settle) {
    const here = pointAtS(along)
    const ahead = pointAtS(along + 18)
    const rx = here.fz
    const rz = -here.fx
    const x = here.x + rx * side
    const z = here.z + rz * side
    const ground = terrainHeight(x, z)
    let y = ground + alt
    if (settle) {
      // Carry height over a drop instead of tracing the ground.
      const descending = y < py - 0.35
      ;[py, pvy] = damp(py, pvy, y, descending ? 1.15 : 1.85, descending ? 1.12 : 0.9, dt, -7, descending ? 8 : 16)
      const floorY = ground + 6
      if (py < floorY) {
        py = floorY
        if (pvy < 0) pvy = 0
      }
      y = py
    } else {
      py = y
      pvy = 0
    }
    root.position.set(x, y, z)
    flyAttitude(Math.atan2(ahead.fx, ahead.fz), dt)
    // Hand his real speed over, so picking up the truck doesn't start from a dead stop.
    pvx = motion.vx
    pvz = motion.vz
    px = x
    py = y
    pz = z
  }

  // Guess of how long until the truck has covered `meters` of road.
  function truckEta(meters) {
    return meters / Math.max(8, (carSpeed + TRUCK_PACE) / 2)
  }

  // Once a lap, at that lap's spot. If it was missed (crash, or still busy), the next spot will do.
  function wantFlyby(sample) {
    const at = sample.progress
    if (!sample.racing || !Number.isFinite(at) || at < 0) return null
    stayHigh = false
    const lap = Math.floor(at / TRACK_LENGTH)
    if (lap <= flybyLap || carSpeed < FLYBY_MIN_SPEED) return null
    const planned = FLYBYS[flybyOrder[lap % flybyOrder.length]]
    for (const spot of FLYBYS) {
      if (spot.from < planned.from) continue
      const meet = lap * TRACK_LENGTH + spot.from + spot.meet
      const eta = truckEta(meet - at)
      // No low pass just before: he leaves from up high.
      if (eta > FLYBY_NOTICE && eta < FLYBY_NOTICE + 14) stayHigh = true
      if (eta > FLYBY_NOTICE || eta < FLYBY_LEAST) continue
      // The replay is filming from him: he leaves when the shot is over.
      if (sample.filming) continue
      flybyLap = lap
      return { part: 'gather', t: 0, spot, line: passLine(spot), meet, u: 0, speed: 0, x: 0, z: 0 }
    }
    return null
  }

  // Once a lap, as the truck nears the ocean drive. A pass over the crest runs straight on into it.
  function wantShore(sample) {
    const at = sample.progress
    if (!sample.racing || !Number.isFinite(at) || at < 0 || sample.filming) return false
    const lap = Math.floor(at / TRACK_LENGTH)
    const round = at - lap * TRACK_LENGTH
    // No low pass of his own just before it.
    if (round > SHORE.from - 160 && round < SHORE.from) stayHigh = true
    if (lap <= shoreLap || carSpeed < FLYBY_MIN_SPEED || round > SHORE.to - 60) return false
    if (flyby?.part === 'run' && flyby.spot.from < SHORE.from) {
      // Past the trucks: from there he eases back to them instead of racing off.
      const ahead = (px - sample.carX) * hfx + (pz - sample.carZ) * hfz
      if (ahead < 12 && round < SHORE.latest) return false
    } else if (flyby?.part === 'gather' && flyby.spot.from < SHORE.latest) {
      // On his way to the pass over the crest. That one brings him here by itself.
      if (round < SHORE.latest) return false
    } else if (round < SHORE.from) return false
    shoreLap = lap
    // Never much slower than he is flying: that would stretch the start of the curve into a loop.
    const pace = Math.max(carSpeed, 14, Math.hypot(pvx, pvz) / 1.2)
    shoreIn = { pace, from: Math.min(round, SHORE.join - 40), x: px, y: py, z: pz, vx: pvx / pace, vy: pvy / pace, vz: pvz / pace }
    return true
  }

  function flyShore(sample, dt) {
    const at = sample.progress
    const round = ((at % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH
    settleLow(dt)
    // He is right on the curve, at the place that goes with the truck's. That place runs on a smooth clock of its own,
    // so he glides through the truck's bumps, bursts and crashes.
    const f = flyby
    f.rate += clamp((carSpeed + (round - f.at) * 0.7 - f.rate) * 1.2, -SHORE_ACCEL, SHORE_ACCEL) * dt
    f.rate = Math.max(0, f.rate)
    f.at += f.rate * dt
    const want = shoreAt(f.at, here)
    pvx = (want.x - px) / dt
    pvz = (want.z - pz) / dt
    px = want.x
    pz = want.z
    const next = shoreAt(f.at + 2, there)
    let ty = Math.max(want.y, groundAhead(GROUND_CLEAR, 1.2))
    for (const t of [0, 0.7, 1.4, 2.1]) {
      const ax = px + pvx * t
      const az = pz + pvz * t
      for (const p of tallPoles) ty = Math.max(ty, hop(ax, az, p, POLE_REACH, 10))
      for (const p of PALM_TOPS) ty = Math.max(ty, hop(ax, az, p, PALM_REACH + 2, 6) + 2)
    }
    flyHeight(ty, 9, 11, 7, dt)
    // Done, or the truck is stuck or was put back somewhere else: up and back to his usual place.
    if (f.at > SHORE.to || round < SHORE.from - 40 || carSpeed < FLYBY_MIN_SPEED / 2) {
      flyby.part = 'rejoin'
      flyby.t = 0
      aimX = aimZ = 0
    }
    root.position.set(px, py, pz)
    flyAttitude(Math.atan2(next.x - want.x, next.z - want.z), dt)
    if (Number.isFinite(sample.s)) s = sample.s
  }

  // Between a and b with the given slopes at each end.
  function bend(a, ma, b, mb, u) {
    const u2 = u * u
    const u3 = u2 * u
    return (2 * u3 - 3 * u2 + 1) * a + (u3 - 2 * u2 + u) * ma + (3 * u2 - 2 * u3) * b + (u3 - u2) * mb
  }

  const here = {}
  const there = {}
  function shoreAt(round, out) {
    if (shoreIn && round < SHORE.join) {
      const e = shoreIn
      const span = SHORE.join - e.from
      const u = clamp((round - e.from) / span, 0, 1)
      const [p, q] = SHORE_LINE
      const step = q[0] - p[0]
      out.x = bend(e.x, e.vx * span, p[1], ((q[1] - p[1]) / step) * span, u)
      out.z = bend(e.z, e.vz * span, p[3], ((q[3] - p[3]) / step) * span, u)
      // Over the hill first, then down.
      const down = smooth01((u - 0.38) / 0.5)
      out.y = Math.max(e.y, 30) * (1 - down) + p[2] * down
      return out
    }
    let i = 0
    while (i < SHORE_LINE.length - 2 && SHORE_LINE[i + 1][0] <= round) i++
    const [p, q] = [SHORE_LINE[i], SHORE_LINE[i + 1]]
    const o = SHORE_LINE[Math.max(0, i - 1)]
    const r = SHORE_LINE[Math.min(SHORE_LINE.length - 1, i + 2)]
    const span = q[0] - p[0]
    const u = clamp((round - p[0]) / span, 0, 1)
    ;['x', 'y', 'z'].forEach((axis, n) => {
      const k = n + 1
      const m0 = ((q[k] - o[k]) / (q[0] - o[0])) * span
      const m1 = ((r[k] - p[k]) / (r[0] - p[0])) * span
      out[axis] = bend(p[k], m0, q[k], m1, u)
    })
    return out
  }

  // Off a low pass, for as long as something else has him.
  function settleLow(dt) {
    lowBlend += (0 - lowBlend) * (1 - Math.exp(-1.05 * dt))
    skim += (0 - skim) * (1 - Math.exp(-1.6 * dt))
  }

  // Fly to a place that moves at (vx, vz). He gathers speed, carries it, and starts slowing in time to stop there,
  // with a push no harder than `limit` that takes a moment to build.
  function pursue(x, z, vx, vz, omega, limit, dt) {
    const ex = x - px
    const ez = z - pz
    const far = Math.hypot(ex, ez)
    const close = Math.min(far * omega * 0.6, Math.sqrt(limit * 0.9 * far), STATION_CLOSE) / (far || 1)
    const ax = (vx + ex * close - pvx) * omega * 2
    const az = (vz + ez * close - pvz) * omega * 2
    const pull = Math.min(1, limit / (Math.hypot(ax, az) || 1))
    const k = 1 - Math.exp(-PUSH_BUILD * (limit / STATION_ACCEL) * dt)
    aimX += (ax * pull - aimX) * k
    aimZ += (az * pull - aimZ) * k
    pvx += aimX * dt
    pvz += aimZ * dt
    px += pvx * dt
    pz += pvz * dt
  }

  // The same for his height: a steady climb or sink, with soft ends.
  function flyHeight(y, climb, sink, accel, dt) {
    const gap = y - py
    const want = clamp(Math.sign(gap) * Math.min(Math.abs(gap) * 0.7, Math.sqrt(accel * 0.9 * Math.abs(gap))), -sink, climb)
    pvy += clamp((want - pvy) * 2, -accel, accel) * dt
    py += pvy * dt
    const floorY = Math.max(terrainHeight(px, pz), WATER_LEVEL) + GROUND_CLEAR
    if (py < floorY) {
      py = floorY
      if (pvy < 0) pvy = 0
    }
  }

  // Height that clears the ground he is about to cross by `clear`.
  function groundAhead(clear, seconds = 3.5) {
    let top = -Infinity
    for (let i = 0; i <= 5; i++) {
      const t = (seconds * i) / 5
      top = Math.max(top, terrainHeight(px + pvx * t, pz + pvz * t), WATER_LEVEL)
    }
    return top + clear
  }

  // The low line over a stretch of road: its bends ironed out, with straight ends to come in and
  // leave on. A point every LINE_STEP meters or so; `zero` is where the stretch starts.
  function passLine(spot) {
    if (spot.line) return spot.line
    let pts = []
    for (let d = spot.from; d <= spot.to; d += LINE_STEP) {
      const p = pointAtS(d)
      pts.push({ x: p.x, z: p.z })
    }
    for (let pass = 0; pass < 60; pass++) {
      pts = pts.map((p, i) => {
        const a = pts[i - 1]
        const b = pts[i + 1]
        return a && b ? { x: (a.x + p.x * 2 + b.x) / 4, z: (a.z + p.z * 2 + b.z) / 4 } : p
      })
    }
    const grow = (from, via, length) => {
      const h = Math.hypot(from.x - via.x, from.z - via.z) || 1
      const out = []
      for (let d = LINE_STEP; d <= length; d += LINE_STEP) {
        out.push({ x: from.x + ((from.x - via.x) / h) * d, z: from.z + ((from.z - via.z) / h) * d })
      }
      return out
    }
    const n = pts.length
    const head = grow(pts[0], pts[3], RUN_IN).reverse()
    const tail = grow(pts[n - 1], pts[n - 4], RUN_OUT)
    const all = [...head, ...pts, ...tail]
    let u = 0
    all.forEach((p, i) => {
      if (i) u += Math.hypot(p.x - all[i - 1].x, p.z - all[i - 1].z)
      p.u = u
    })
    const zero = all[head.length].u
    for (const p of all) p.u -= zero
    spot.line = { pts: all, end: all[head.length + n - 1].u }
    return spot.line
  }

  // Place and direction `u` meters along a line, `side` meters off it.
  function onLine(line, u, side) {
    const { pts } = line
    let i = 0
    while (i < pts.length - 2 && pts[i + 1].u < u) i++
    const a = pts[i]
    const b = pts[i + 1]
    const h = b.u - a.u || 1
    const k = (u - a.u) / h
    const fx = (b.x - a.x) / h
    const fz = (b.z - a.z) / h
    return { x: a.x + (b.x - a.x) * k + fz * side, z: a.z + (b.z - a.z) * k - fx * side, fx, fz }
  }

  // Fly toward a wanted velocity, with a pull that builds and is never harder than he can bank.
  function steer(vx, vz, limit, dt) {
    const ax = (vx - pvx) * 1.5
    const az = (vz - pvz) * 1.5
    const pull = Math.min(1, limit / (Math.hypot(ax, az) || 1))
    const k = 1 - Math.exp(-3.5 * dt)
    aimX += (ax * pull - aimX) * k
    aimZ += (az * pull - aimZ) * k
    pvx += aimX * dt
    pvz += aimZ * dt
    px += pvx * dt
    pz += pvz * dt
  }

  // Height that clears something tall by its reach, easing off over the next `fade` meters.
  function hop(x, z, thing, reach, fade) {
    const dx = x - thing.x
    const dz = z - thing.z
    const d2 = dx * dx + dz * dz
    if (d2 > (reach + fade) ** 2) return -Infinity
    const off = smooth01((Math.sqrt(d2) - reach) / fade)
    return thing.top + SKID_DROP + HOP_MARGIN - off * 12
  }

  // Height to hold: `alt` over the highest ground or road he is about to reach.
  function climbTo(alt, roadY, dt, offRoad = OFF_ROAD_LIFT) {
    let top = roadY
    for (const t of [0, 0.3, 0.6, 0.9, 1.2, 1.5]) {
      const x = px + pvx * t
      const z = pz + pvz * t
      // Billboard tops, power poles with their wires, palm crowns, then the villas' roofs and the church.
      for (const b of tallSigns) top = Math.max(top, hop(x, z, b, BILLBOARD_REACH, 10) - alt)
      for (const p of tallPoles) top = Math.max(top, hop(x, z, p, POLE_REACH, 10) - alt)
      for (const p of PALM_TOPS) top = Math.max(top, hop(x, z, p, PALM_REACH, 8) - alt)
      for (const p of tallHouses) top = Math.max(top, hop(x, z, p, VILLA_REACH, 8) - alt)
      // Plain ground only matters close by; further out he would start climbing too soon.
      if (t > 1) continue
      const lift = offRoad * smooth01((roadDistance(x, z) - 10) / 12)
      top = Math.max(top, Math.max(terrainHeight(x, z), WATER_LEVEL) + lift)
    }
    const speed = Math.hypot(pvx, pvz) || 1
    const arch = archAhead(px, pz, pvx / speed, pvz / speed)
    const ty = top + (arch ? Math.max(alt, ARCH_CLEAR) : alt)
    ;[py, pvy] = damp(py, pvy, ty, ty < py ? 1.6 : 1.9, 1, dt, -7, 13)
    const floorY = Math.max(terrainHeight(px, pz), WATER_LEVEL) + (nearStartArch(px, pz) ? ARCH_CLEAR : SKIM_ALT - 1.5)
    if (py < floorY) {
      py = floorY
      if (pvy < 0) pvy = 0
    }
  }

  // Where the player's truck will be `t` seconds on, keeping to its side of the road, and which way the road goes there.
  function truckIn(t, sample, out) {
    const wrap = (at) => pointAtS(((at % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH)
    const now = wrap(sample.s)
    const side = (sample.carX - now.x) * now.fz - (sample.carZ - now.z) * now.fx
    const p = wrap(sample.s + carSpeed * t)
    out.x = p.x + p.fz * side
    out.z = p.z - p.fx * side
    out.fx = p.fx
    out.fz = p.fz
    return out
  }

  // The trailer's pass: one curve from behind onto the truck, which stays on it as the truck moves, then on up the road.
  function flyOver(sample, dt) {
    const f = flyby
    f.t += dt
    settleLow(dt)
    if (f.t < PASS.reach) {
      const to = truckIn(PASS.reach - f.t, sample, here)
      // Its bumps and swerves reach him softened, but he is right over it when he gets there.
      const k = 1 - Math.exp(-8 * dt)
      f.x += (to.x - f.x) * k
      f.z += (to.z - f.z) * k
      const u = f.t / PASS.reach
      const span = PASS.reach
      const v = Math.max(PASS.least, carSpeed + PASS.closing)
      const x = bend(f.fromX, f.dx * span, f.x, to.fx * v * span, u)
      const z = bend(f.fromZ, f.dz * span, f.z, to.fz * v * span, u)
      pvx = (x - px) / dt
      pvz = (z - pz) / dt
      px = x
      pz = z
      aimX = aimZ = 0
    } else {
      // On up the road and out in front of the truck, round its bends, slowing to keep that place in the driver's sight.
      const on = clamp((PASS.gap - f.gap) * 0.9, 0, PASS.closing)
      f.gap += on * dt
      const to = pointAtS((sample.s + f.gap) % TRACK_LENGTH)
      const vx = to.fx * (carSpeed + on) + (to.x - px) * 1.4
      const vz = to.fz * (carSpeed + on) + (to.z - pz) * 1.4
      steer(vx, vz, 16, dt)
    }
    // Down with the road once the truck is behind him, or downhill he would be over the windshield.
    climbTo(OVER_ALT + (SKIM_ALT - OVER_ALT) * smooth01((f.gap - 6) / 14), f.gap > 6 ? -Infinity : sample.carY - 0.6, dt, 0)
    if (f.t > PASS.reach + PASS.front) {
      const speed = Math.hypot(pvx, pvz) || 1
      flyby = { part: 'break', t: 0, spot: PASS, x: pvx / speed, z: pvz / speed }
    }
    root.position.set(px, py, pz)
    flyAttitude(Math.atan2(pvx, pvz), dt)
    if (Number.isFinite(sample.s)) s = sample.s
  }

  function flyFlyby(sample, dt) {
    const f = flyby
    f.t += dt
    settleLow(dt)
    const at = sample.progress
    let front = 0
    for (const other of sample.racers || []) {
      const gap = other.progress.value - at
      if (gap < BUNCH_AHEAD) front = Math.max(front, gap)
    }
    const next = (part) => {
      f.part = part
      f.t = 0
    }
    const eta = truckEta((f.meet ?? at) - at)
    const lane = FLYBY_LANE * (f.spot?.turn ?? 0)

    if (f.part === 'gather') {
      // Out to the far end of the run-in, then ease along it until it is time to go.
      const hold = onLine(f.line, -RUN_IN + 10, lane)
      const ex = hold.x - px
      const ez = hold.z - pz
      const far = Math.hypot(ex, ez)
      // Brisk while he has the way to go, then he brakes early and settles instead of sawing into place.
      const pull = Math.min(0.35, Math.sqrt(GATHER_ACCEL * far) / (far || 1), 30 / (far || 1))
      steer(ex * pull + hold.fx * 4, ez * pull + hold.fz * 4, GATHER_ACCEL * 1.25, dt)
      climbTo(GATHER_ALT, -Infinity, dt)
      // Where he is along the line now, and how long the run from there takes.
      const u = -RUN_IN + 10 - (ex * hold.fx + ez * hold.fz)
      const v = pvx * hold.fx + pvz * hold.fz
      const gather = (f.spot.speed - v) / RUN_ACCEL
      const left = f.spot.meet - u - ((f.spot.speed + v) / 2) * gather
      if (eta < gather + left / f.spot.speed + 0.8) {
        next('run')
        f.u = u
        f.speed = Math.max(0, v)
      }
    } else if (f.part === 'run') {
      const toMeet = f.spot.meet - f.u
      // Up to the trucks, trim the speed to arrive with them. After that, flat out.
      const want = toMeet > 5 && eta > 0.3 ? clamp(toMeet / eta, 22, f.spot.speed + 4) : f.spot.speed
      f.speed += clamp(want - f.speed, -6 * dt, RUN_ACCEL * dt)
      f.u += f.speed * dt
      const p = onLine(f.line, f.u, lane)
      const ahead = onLine(f.line, f.u + f.speed * 0.35, lane)
      const ex = (p.x - px) * 1.1
      const ez = (p.z - pz) * 1.1
      const pull = Math.min(1, 12 / (Math.hypot(ex, ez) || 1))
      steer(ahead.fx * f.speed + ex * pull, ahead.fz * f.speed + ez * pull, 11, dt)
      // Down over the roofs, then right onto the road once the leader is behind him.
      const lead = (px - sample.carX) * p.fx + (pz - sample.carZ) * p.fz - front
      const down = smooth01((f.u + 115) / 65)
      const low = smooth01((lead - 8) / 20)
      climbTo(GATHER_ALT + (OVER_ALT - GATHER_ALT) * down + (SKIM_ALT - OVER_ALT) * low, -Infinity, dt)
      if (f.u > f.line.end || f.t > 16) {
        next('break')
        const speed = Math.hypot(pvx, pvz) || 1
        f.x = pvx / speed
        f.z = pvz / speed
      }
    } else if (f.part === 'break') {
      // Pull up, trade the speed for height, and wheel round until he faces the trucks.
      const a = Math.atan2(pvx, pvz) + f.spot.turn * 1.4 * smooth01(f.t / 2.5)
      steer(Math.sin(a) * BREAK_SPEED, Math.cos(a) * BREAK_SPEED, FREE_ACCEL, dt)
      // He stays low into the turn: from a driver's seat anything that climbs early leaves the windshield.
      climbTo(SKIM_ALT + (BREAK_ALT - SKIM_ALT) * smooth01((f.t - 1.5) / 5.5), -Infinity, dt)
      const speed = Math.hypot(pvx, pvz) || 1
      if ((pvx * f.x + pvz * f.z) / speed < -0.85 || f.t > 12) next('rejoin')
    } else {
      // Back to his usual place, flown as if he were there. Nearly there is there.
      followCar(sample, dt)
      if (Math.hypot(place.x - px, place.z - pz) < 45) {
        flyby = null
        // A full spell up high before his next low pass.
        passClock = 0
      }
      return
    }
    root.position.set(px, py, pz)
    // Too slow for the wind to turn him, he faces the way he is about to go.
    const way = f.part === 'break' ? null : onLine(f.line, clamp(f.u, 0, f.line.end), 0)
    flyAttitude(way ? Math.atan2(way.fx, way.fz) : heading.a, dt)
    if (Number.isFinite(sample.s)) s = sample.s
  }

  // Lowest height at (x, z) that sees the truck over the ground between them.
  function sightHeight(x, z, carX, carY, carZ) {
    const eye = carY + 1
    let need = -Infinity
    // Ground right beside the truck is left out: a small bank there would send him sky high.
    for (let k = 0.25; k < 1; k += 0.125) {
      const ground = terrainHeight(carX + (x - carX) * k, carZ + (z - carZ) * k)
      need = Math.max(need, eye + (ground + SIGHT_CLEAR - eye) / k)
    }
    return Math.min(need + LENS_DROP, carY + SIGHT_MAX)
  }

  // Middle of the road around `at`, meters round the lap, with its bends averaged away.
  function roundedRoad(at, out) {
    let x = 0
    let z = 0
    let n = 0
    for (let d = -COURSE_BACK; d <= COURSE_AHEAD; d += 15) {
      const p = pointAtS((((at + d) % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH)
      // Less from the ends, so a bend slides in and out of it.
      const w = 0.15 + Math.sin((Math.PI * (d + COURSE_BACK)) / (COURSE_BACK + COURSE_AHEAD))
      x += p.x * w
      z += p.z * w
      n += w
    }
    out.x = x / n
    out.z = z / n
    return out
  }

  function followCar(sample, dt) {
    const at = Number.isFinite(sample.s) ? sample.s : s
    const mid = roundedRoad(at, here)
    const on = roundedRoad(at + 20, there)
    const roadYaw = Math.atan2(on.x - mid.x, on.z - mid.z)
    if (!courseReady) {
      course.a = roadYaw
      course.v = 0
      eyeY = sample.carY
      courseReady = true
    }
    swing(course, roadYaw, COURSE_OMEGA, COURSE_RATE, dt)
    const rx = Math.cos(course.a)
    const rz = -Math.sin(course.a)
    passClock += dt
    const wantLow = stayHigh || flyby ? 0 : lowPassAmount(passClock)
    lowBlend += (wantLow - lowBlend) * (1 - Math.exp(-0.9 * dt))
    const low = lowBlend
    // Flip flanks when a low pass ends so the next dive comes from the other side.
    if (wasLow && wantLow < 0.05) sideSign = -sideSign
    wasLow = wantLow > 0.2
    // Round a long bend he takes the inside. On the outside he would have to race to keep up.
    const from = pointAtS((at - 20 + TRACK_LENGTH) % TRACK_LENGTH)
    const to = pointAtS((at + 110) % TRACK_LENGTH)
    const bendBy = wrapAngle(Math.atan2(to.fx, to.fz) - Math.atan2(from.fx, from.fz))
    if (Math.abs(bendBy) > 0.6) sideSign = Math.sign(bendBy)
    sideBlend += (sideSign - sideBlend) * (1 - Math.exp(-0.25 * dt))
    const weave = Math.sin(clock * 0.09) * (1 - low * 0.75)
    const side = (HIGH_SIDE + (LOW_SIDE - HIGH_SIDE) * low) * sideBlend + weave * 8
    const alt = HIGH_ALT + (LOW_ALT - HIGH_ALT) * low + Math.sin(clock * 0.08) * 3 * (1 - low)

    // Where he wants to be, and how fast that place is moving.
    const x = mid.x + rx * side
    const z = mid.z + rz * side
    const jump = Math.hypot(x - place.x, z - place.z)
    if (!place.ready || jump > 60 * dt + 0.5) {
      if (!place.ready) place.vx = place.vz = 0
    } else {
      const k = 1 - Math.exp(-1.5 * dt)
      place.vx += ((x - place.x) / dt - place.vx) * k
      place.vz += ((z - place.z) / dt - place.vz) * k
    }
    place.x = x
    place.z = z
    place.ready = true
    pursue(x, z, place.vx, place.vz, STATION_OMEGA, flyby ? REJOIN_ACCEL : STATION_ACCEL, dt)

    // Jumps and dips of the truck are not his to follow.
    eyeY += (sample.carY - eyeY) * (1 - Math.exp(-0.7 * dt))
    const speed = Math.hypot(pvx, pvz) || 1
    const arch = archAhead(px, pz, pvx / speed, pvz / speed)
    let wantSkim = stayHigh || flyby ? 0 : skimAmount(passClock) * low
    // Asphalt throws nothing, same as the tires, so don't dive there either.
    if (wantSkim > 0 && (arch || onPavement(px, terrainHeight(px, pz) + 0.4, pz))) wantSkim = 0
    skim += (wantSkim - skim) * (1 - Math.exp(-0.9 * dt))
    const normalY = Math.max(eyeY + alt, groundAhead(12))
    // Never under the truck, and never through the ground beside a drop.
    const skimY = Math.max(groundAhead(SKIM_ALT, 2), eyeY + 6)
    let ty = normalY + (Math.min(skimY, normalY) - normalY) * skim
    if (arch) ty = Math.max(ty, terrainHeight(px, pz) + ARCH_CLEAR)
    ty = seeOver(ty, [0, 1.5, 3, 4.5], sample.carX, eyeY, sample.carZ)
    flyHeight(ty, CLIMB_RATE, SINK_RATE, CLIMB_ACCEL, dt)
    // Safety net if a fast arrival still has him low inside the arch.
    if (nearStartArch(px, pz)) py = Math.max(py, terrainHeight(px, pz) + ARCH_CLEAR)
    root.position.set(px, py, pz)

    flyAttitude(course.a, dt)
    if (Number.isFinite(sample.s)) s = sample.s
  }

  // ty, or as much higher as it takes to clear what is tall, and see the truck, at these times (s) from now.
  function seeOver(ty, times, carX, carY, carZ) {
    for (const t of times) {
      const ax = px + pvx * t
      const az = pz + pvz * t
      ty = Math.max(ty, sightHeight(ax, az, carX, carY, carZ))
      // The church stands inside a hairpin, so cutting the corner low would take him into its tower.
      for (const p of MISSION_TOPS) ty = Math.max(ty, hop(ax, az, p, VILLA_REACH, 12))
      for (const p of tallPoles) ty = Math.max(ty, hop(ax, az, p, POLE_REACH, 10))
      for (const p of PALM_TOPS) ty = Math.max(ty, hop(ax, az, p, PALM_REACH + 2, 8) + 1.5)
      for (const p of tallSigns) ty = Math.max(ty, hop(ax, az, p, BILLBOARD_REACH, 10))
    }
    return ty
  }

  // The player's truck has blown up: he breaks off whatever he was at and circles it.
  function flyWreck(sample, dt) {
    const { carX, carZ } = sample
    flyby = null
    settleLow(dt)
    if (!wreckSide) {
      // The way he is already going round it.
      wreckSide = Math.sign((pz - carZ) * pvx - (px - carX) * pvz) || 1
      eyeY = sample.carY
      aimX = aimZ = 0
    }
    eyeY += (sample.carY - eyeY) * (1 - Math.exp(-0.7 * dt))
    const a = Math.atan2(px - carX, pz - carZ) + wreckSide * WRECK_LEAD
    const wayX = Math.cos(a) * wreckSide
    const wayZ = -Math.sin(a) * wreckSide
    const { radius, alt, speed } = WRECK_ORBIT
    pursue(carX + Math.sin(a) * radius, carZ + Math.cos(a) * radius, wayX * speed, wayZ * speed, STATION_OMEGA, REJOIN_ACCEL, dt)
    flyHeight(seeOver(Math.max(eyeY + alt, groundAhead(12)), [0, 1, 2, 3], carX, eyeY, carZ), CLIMB_RATE, SINK_RATE, CLIMB_ACCEL, dt)
    if (nearStartArch(px, pz)) py = Math.max(py, terrainHeight(px, pz) + ARCH_CLEAR)
    root.position.set(px, py, pz)
    flyAttitude(Math.atan2(wayX, wayZ), dt)
  }

  // Idle circuit before a race so the desert still has air traffic.
  poseCircuit(40, HIGH_SIDE, HIGH_ALT, 1 / 60)

  return {
    root,
    // For the trailer: puts him behind the player's truck, already at speed, to come straight over it. Only for a moment
    // when he is not in the picture. `sample` is what update() takes; it needs s, carX, carY, carZ and speed.
    passOver(sample) {
      carSpeed = sample.speed
      const to = truckIn(PASS.reach, sample, here)
      const v = Math.max(PASS.least, carSpeed + PASS.closing)
      // Straight behind it as it points now, so he is behind the driver on a bend too.
      const now = pointAtS(((sample.s % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH)
      const behind = (v - carSpeed) * PASS.reach
      const fromX = sample.carX - now.fx * behind
      const fromZ = sample.carZ - now.fz * behind
      const dx = (to.x - fromX) / PASS.reach
      const dz = (to.z - fromZ) / PASS.reach
      flyby = { part: 'over', t: 0, x: to.x, z: to.z, dx, dz, fromX, fromZ, gap: 0 }
      px = fromX
      pz = fromZ
      pvx = dx
      pvz = dz
      pvy = aimX = aimZ = 0
      py = sample.carY + OVER_ALT
      // Settled at the height he would hold here, over whatever stands in his way.
      for (let i = 0; i < 120; i++) climbTo(OVER_ALT, sample.carY - 0.6, 1 / 30, 0)
      pvy = 0
      audio.cut()
      root.position.set(px, py, pz)
      snapAttitude(Math.atan2(pvx, pvz))
      pitch.a = Math.atan2(v * CRUISE_DRAG, GRAVITY)
      applyAttitude()
      gimbal.cut()
      root.updateMatrixWorld(true)
    },
    resume() {
      audio.resume()
    },
    reset(along = 40) {
      staged = false
      gimbal.cut()
      s = along
      clock = 0
      lowBlend = 0
      skim = 0
      wash = 0
      hvx = 0
      hvz = 0
      sideSign = 1
      sideBlend = 1
      wasLow = false
      armedCine = true
      approachYaw = null
      flyby = null
      flybyLap = -1
      stayHigh = false
      // A different running order every race.
      shoreLap = -1
      wreckSide = 0
      flybyOrder = [0, 1].map((i) => [Math.random(), i]).sort((a, b) => a[0] - b[0]).map((e) => e[1])
      passClock = 0
      place.ready = false
      aimX = aimZ = 0
      carSpeed = 0
      courseReady = false
      motion.ready = false
      poseCircuit(s, HIGH_SIDE * 0.45, HIGH_ALT - 6, 1 / 60)
      const start = pointAtS(s)
      snapAttitude(Math.atan2(start.fx, start.fz))
      pvx = pvy = pvz = 0
    },
    update(dt, sample) {
      const step = sample.paused ? 0 : clamp(dt, 0, 0.05)
      clock += step

      spinRotors(step)

      // Frozen (pause, photo mode): hang where he is, mid-lean, instead of coasting on.
      if (step === 0 || staged) {
        // Held.
      } else if (sample.approach && armedCine) {
        // The opening, to the green light: in to the grid, over it and on up the road, on a line of his own.
        const a = sample.approach
        if (approachYaw === null || a.part !== approachPart) {
          audio.cut()
          root.position.set(a.x, a.y, a.z)
          snapAttitude(a.yaw)
          // Already at speed, so already nose down.
          pitch.a = Math.atan2(a.speed * CRUISE_DRAG, GRAVITY)
        } else {
          pvx = (a.x - px) / step
          pvy = (a.y - py) / step
          pvz = (a.z - pz) / step
        }
        approachYaw = a.yaw
        approachPart = a.part
        px = a.x
        py = a.y
        pz = a.z
        root.position.set(px, py, pz)
        if (a.watch) {
          // Close on his camera, any lean but the shot's own would swing it out of the picture.
          heading.a = a.yaw
          roll.a = a.bank
          pitch.a = a.nose
          applyAttitude()
        } else flyAttitude(a.yaw, step, a.lean)
        s = sample.s ?? s
        skim = 0
      } else if (sample.follow && Number.isFinite(sample.carX)) {
        if (sample.racing) armedCine = false
        // Steady read of the truck's speed, so a bump or a burst doesn't jerk him.
        carSpeed += ((sample.speed || 0) - carSpeed) * (1 - Math.exp(-1.2 * step))
        const start = flyby || sample.wreck ? null : wantFlyby(sample)
        if (start) {
          flyby = start
          aimX = aimZ = 0
        }
        if (flyby?.part !== 'over' && wantShore(sample)) {
          if (!flyby) aimX = aimZ = 0
          flyby = { part: 'shore', t: 0, at: shoreIn.from, rate: shoreIn.pace }
        }
        if (sample.wreck) flyWreck(sample, step)
        else if (flyby?.part === 'shore') flyShore(sample, step)
        else if (flyby?.part === 'over') flyOver(sample, step)
        else if (flyby) flyFlyby(sample, step)
        else followCar(sample, step)
      } else {
        s += CIRCUIT_SPEED * step
        s = ((s % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH
        const side = HIGH_SIDE + 12 * Math.sin(clock * 0.17)
        const alt = HIGH_ALT + 6 * Math.sin(clock * 0.13)
        poseCircuit(s, side, alt, step, true)
        skim += (0 - skim) * (1 - Math.exp(-2.2 * step))
      }

      const ground = terrainHeight(root.position.x, root.position.z)
      const clearance = root.position.y - ground
      wash = sample.paused ? 0 : clamp((10.6 - clearance) / 4.4, 0, 1)
      hvx = pvx
      hvz = pvz

      // The camera follows the player's truck wherever he is flying, except where the opening shows it looking about.
      const posed = armedCine && sample.approach?.watch
      if (step > 0 && !staged && posed) gimbal.look(posed)
      else if (step > 0 && !staged) gimbal.track(sample.carX, sample.carY, sample.carZ, sample.yaw || 0, sample.speed || 0, step)

      pilot.update(step, gimbal.aim)

      if (sample.listen) {
        const l = sample.listen
        // Right beside the menu's lens he would drown the music, so he sounds further off.
        const close = !staged && posed ? sample.approach.close : 0
        const hear = staged ? STAGE_HEAR : posed && !close ? LENS_HEAR : 0
        const far = Math.max(1, hear / root.position.distanceTo(l))
        audio.update(dt, l.x + (root.position.x - l.x) * far, l.y + (root.position.y - l.y) * far, l.z + (root.position.z - l.z) * far,
          l, sample.paused || sample.silent, close ? CLOSE_BOOST * close : 1)
      }
      if (sample.paused || sample.silent) audio.camera(null)
      else if (staged) audio.camera(stagedFor, MENU_CUES)
      else audio.camera(posed ? sample.approach.onLens : null)
    },
    // Hold him in a pose for the menu's shot of him, every frame: nose along `yaw`, leaning `bank` and `nose`
    // (down) in radians, his camera on `watch`, `t` seconds into the shot. unstage() puts him back on his round of the lap.
    stage(x, y, z, yaw, bank, nose, watch, t) {
      staged = true
      stagedFor = t
      root.position.set(x, y, z)
      heading.a = yaw
      roll.a = bank
      pitch.a = nose
      applyAttitude()
      gimbal.look(watch)
    },
    unstage() {
      if (!staged) return
      staged = false
      poseCircuit(s, HIGH_SIDE, HIGH_ALT, 1 / 60)
      const at = pointAtS(s)
      snapAttitude(Math.atan2(at.fx, at.fz))
    },
    // The camera under his nose: where it aims, and where its glass is.
    gimbal,
    wreckOrbit: WRECK_ORBIT,
    // Puts him on his circle round a wreck at `angle`, already flying. Only for a cut to his own camera, while no
    // one sees him: he may have been far off when it blew up.
    placeOverWreck(x, y, z, angle) {
      wreckSide ||= 1
      const { radius, alt, speed } = WRECK_ORBIT
      px = x + Math.sin(angle) * radius
      pz = z + Math.cos(angle) * radius
      pvx = Math.cos(angle) * wreckSide * speed
      pvz = -Math.sin(angle) * wreckSide * speed
      pvy = aimX = aimZ = 0
      eyeY = y
      py = seeOver(Math.max(y + alt, groundAhead(12)), [0, 1, 2, 3], x, y, z)
      root.position.set(px, py, pz)
      snapAttitude(Math.atan2(pvx, pvz))
      gimbal.cut()
      root.updateMatrixWorld(true)
    },
    // Which part of a flyby he is flying, or null on station.
    get flyby() {
      return flyby?.part ?? null
    },
    get wash() {
      return wash
    },
    get vx() {
      return hvx
    },
    get vz() {
      return hvz
    },
    get hx() {
      return hfx
    },
    get hz() {
      return hfz
    },
  }
}

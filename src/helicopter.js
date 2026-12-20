import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { BILLBOARD_SPOTS } from './billboards.js'
import { PALM_TOPS } from './flora.js'
import { poleTops } from './powerline.js'
import { villaTops } from './villas.js'
import { MISSION_TOPS } from './missionSite.js'
import { outputFor } from './slowmoAudio.js'
import { nearStartArch, onPavement, pointAtS, roadDistance, terrainHeight, TRACK_LENGTH, WATER_LEVEL } from './track.js'
import { assetUrl } from './assetUrl.js'

const MODEL_URL = '/models/low_poly_helicopter.glb'
const SOUND_URL = '/sounds/heli-loop.opus'
const MAIN_ROTOR_DISC_URL = '/textures/vfx/Spinning%20Helicopter%20Rotor%20Disc.png'
const TAIL_ROTOR_DISC_URL = '/textures/vfx/Snurrande%20rotor%20med%20metallnav.png'
// Raw mesh is ~5 km in FBX units; this lands near a 20 m news ship.
const SCALE = 0.0038
// Propeller_2 spans ~4170 units across before SCALE (~15.9 m in world), then +5%.
const MAIN_ROTOR_SPAN = 4379
// Tail blades tip-to-tip ~372 units, then +5%, still inside the fenestron rim.
const TAIL_ROTOR_SPAN = 382
// 1 revolution per second. The disc textures already read as a blur.
const MAIN_ROTOR_SPIN = Math.PI * 2
const TAIL_ROTOR_SPIN = Math.PI * 2
const HEAR_DIST = 140
const FULL_DIST = 36
// Close pass, still under the music.
const HELI_LEVEL = 0.22 * 10 ** (8 / 20)
// High coverage vs low chase — he mostly hangs above, then drops in on you.
const HIGH_ALT = 36
const LOW_ALT = 12
const HIGH_LEAD = 28
const LOW_LEAD = 11
const HIGH_SIDE = 24
const LOW_SIDE = 10
const CIRCUIT_SPEED = 28
const LOW_CYCLE = 26
const LOW_START = 15
const LOW_END = 21
// Skids hang 3.66 m under the root. This leaves them about 3.9 m off the dirt:
// clear of heads, barriers and flag poles, close enough to throw rotor wash.
const SKIM_ALT = 7.6
// On station he stays this far above any ground under him, and climbs when a hill cuts off
// his view of the truck, by at most SIGHT_MAX over the truck.
const GROUND_CLEAR = 6
const SIGHT_CLEAR = 2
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
const VEL_SMOOTH = 5
const ACCEL_SMOOTH = 2.6
const ROLL_OMEGA = 1.9
const PITCH_OMEGA = 1.4
const YAW_OMEGA = 1.5
const ROLL_RATE = 24 * DEG
const PITCH_RATE = 16 * DEG
const YAW_RATE = 45 * DEG
// The station he holds swings round with the truck's heading, not with every flick of it.
const COURSE_OMEGA = 2
const COURSE_RATE = 70 * DEG
// Faster than this in one step is a cut, not flying.
const TELEPORT_SPEED = 150

// Flyby, once a lap: he leaves the truck, lines up behind one of these straights, and starts his
// run so that he sweeps low over the trucks just as they reach it. Then he skims the road out in
// front, pulls up, wheels round and flies back to his usual station.
// Each is a stretch of road in meters from the line. `meet` is how far into it he passes the
// truck, `speed` the fastest he can take its bend, `turn` the side he wheels off to.
const FLYBYS = [
  { from: 490, to: 640, meet: 70, speed: 46, turn: -1 }, // over the crest and out to sea
  { from: 872, to: 980, meet: 45, speed: 44, turn: -1 }, // off the jump and over the tall bridge
  { from: 1044, to: 1154, meet: 60, speed: 36, turn: -1 }, // across the stone bridge
]
// Straight run-in before the stretch, and run-out after it.
const RUN_IN = 130
const RUN_OUT = 160
const LINE_STEP = 5
// He leaves this long before the truck gets there.
const FLYBY_NOTICE = 23
// A truck slower than this is crashed or stuck: leave the flyby for the next spot.
const FLYBY_MIN_SPEED = 6
// What a truck averages around the lap, to guess when it gets somewhere.
const TRUCK_PACE = 17
const RUN_ACCEL = 8
// Rivals further ahead than this aren't part of the bunch he passes.
const BUNCH_AHEAD = 90
// Off the middle of the road, toward the bend he is about to take, so he stays in the windshield.
const FLYBY_LANE = 6
const GATHER_ALT = 18
// Over the trucks his skids are 6.3 m up, which clears one in mid-jump.
const OVER_ALT = 10
const BREAK_SPEED = 17
const BREAK_ALT = 25
// Hardest he pulls while flying free of the truck, m/s². Matches the bank he shows.
const FREE_ACCEL = 7.5
const FREE_BANK = 38 * DEG
const FREE_NOSE_UP = 16 * DEG
const REJOIN_SPEED = 18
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

// One high pass for the whole open, keyed on seconds since the intro started
// so the countdown hero shot doesn't rewind him onto the roofs.
export function cineHeliPose(shot, u, pack, yaw, time = 0) {
  const fx = Math.sin(yaw)
  const fz = Math.cos(yaw)
  const rx = fz
  const rz = -fx
  const t = time
  const side = -14 + t * 1.15
  const back = 14 - t * 0.7
  const alt = 18 + Math.sin(t * 0.5) * 1.1 + (shot === 3 ? (u || 0) * 2 : 0)
  const vSide = 1.15
  const vBack = -0.7
  const hx = fx * vBack + rx * vSide
  const hz = fz * vBack + rz * vSide
  const h = Math.hypot(hx, hz) || 1
  return {
    x: pack.x + fx * back + rx * side,
    y: pack.y + alt,
    z: pack.z + fz * back + rz * side,
    fx: hx / h,
    fz: hz / h,
    rx,
    rz,
  }
}

function createHeliAudio() {
  let ctx = null
  let gain = null
  let raw = null
  let failed = false
  let starting = null
  fetch(assetUrl(SOUND_URL))
    .then((res) => res.arrayBuffer())
    .then((data) => {
      raw = data
    })
    .catch(() => {})

  async function start() {
    if (failed || gain || !raw) return
    const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!Ctor) {
      failed = true
      return
    }
    try {
      if (!ctx) ctx = new Ctor()
      const buffer = await ctx.decodeAudioData(raw.slice(0))
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.loop = true
      gain = ctx.createGain()
      gain.gain.value = 0
      source.connect(gain)
      gain.connect(outputFor(ctx, 'world'))
      source.start()
    } catch (err) {
      try {
        ctx?.close()
      } catch (closeErr) {}
      ctx = null
      gain = null
      failed = true
    }
  }

  return {
    resume() {
      if (failed) return
      if (!starting) starting = start().finally(() => { starting = null })
      if (ctx?.state === 'suspended') ctx.resume().catch(() => {})
    },
    update(hx, hz, listenX, listenZ, silent) {
      if (!gain || !ctx) return
      let level = 0
      if (!silent) {
        const d = Math.hypot(hx - listenX, hz - listenZ)
        if (d < HEAR_DIST) {
          const fade = clamp((HEAR_DIST - d) / (HEAR_DIST - FULL_DIST), 0, 1)
          level = HELI_LEVEL * fade * fade
        }
      }
      try {
        gain.gain.setTargetAtTime(level, ctx.currentTime, 0.18)
      } catch (err) {}
    },
  }
}

export async function createHelicopter(scene) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const visual = gltf.scene
  const clip = gltf.animations.find((a) => a.name === 'Main') || gltf.animations[0]
  // Bake the clip's first hover pose onto the body, then only animate rotors.
  const heliNode = visual.getObjectByName('Helicopter')
  if (clip && heliNode) {
    for (const track of clip.tracks) {
      if (track.name === 'Helicopter.quaternion' && track.values.length >= 4) {
        heliNode.quaternion.set(track.values[0], track.values[1], track.values[2], track.values[3])
      }
      if (track.name === 'Helicopter.position' && track.values.length >= 3) {
        heliNode.position.set(track.values[0], track.values[1], track.values[2])
      }
    }
  }
  visual.scale.setScalar(SCALE)
  visual.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(visual)
  const center = box.getCenter(new THREE.Vector3())
  visual.position.sub(center)
  visual.traverse((object) => {
    if (!object.isMesh) return
    object.castShadow = true
    object.receiveShadow = true
    const mats = Array.isArray(object.material) ? object.material : [object.material]
    for (const mat of mats) {
      if (!mat) continue
      mat.side = THREE.FrontSide
      mat.metalness = Math.min(mat.metalness ?? 0.2, 0.35)
      mat.roughness = Math.max(mat.roughness ?? 0.55, 0.45)
    }
  })

  const root = new THREE.Group()
  root.name = 'RaceHelicopter'
  root.add(visual)
  scene.add(root)

  // Disc textures replace both prop clips; we spin the hubs ourselves.
  const mainRotor = visual.getObjectByName('Propeller_2')
  const tailRotor = visual.getObjectByName('Propeller')
  const loader = new THREE.TextureLoader()
  function loadDiscMap(url) {
    const map = loader.load(url)
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = 8
    return map
  }
  function addRotorDisc(hub, name, span, map, layFlat, offset) {
    if (!hub) return
    hub.traverse((object) => {
      if (object.isMesh) object.visible = false
    })
    const disc = new THREE.Mesh(
      new THREE.PlaneGeometry(span, span),
      new THREE.MeshBasicMaterial({
        map,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    )
    disc.name = name
    if (layFlat) disc.rotation.x = -Math.PI / 2
    if (offset) disc.position.copy(offset)
    disc.renderOrder = 2
    hub.add(disc)
  }
  addRotorDisc(mainRotor, 'MainRotorDisc', MAIN_ROTOR_SPAN, loadDiscMap(MAIN_ROTOR_DISC_URL), true)
  // Propeller blades sit in local XY (parent already yaws 90° into the fin). Center on the tip AABB.
  addRotorDisc(tailRotor, 'TailRotorDisc', TAIL_ROTOR_SPAN, loadDiscMap(TAIL_ROTOR_DISC_URL), false, new THREE.Vector3(-0.2, 4.61, 4.35))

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
  let flybyOrder = [0, 1, 2]
  let passClock = 0
  // 0 on station, 1 in a flyby: how hard he may lean.
  let free = 0
  let leash = 60
  let carSpeed = 0
  let aimX = 0
  let aimZ = 0
  const motion = { ready: false, x: 0, z: 0, vx: 0, vz: 0, ax: 0, az: 0, fresh: false }
  let armedCine = false
  let cineInit = false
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
  // slow for the airflow to line the tail up behind him.
  function flyAttitude(idleYaw, dt) {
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
    const bankT = Math.atan2(accelSide, GRAVITY) + HOVER_BANK * hover + Math.sin(clock * 0.63) * 0.6 * DEG
    const noseT = Math.atan2(accelAhead * 0.6 + ahead * CRUISE_DRAG, GRAVITY) + HOVER_NOSE * hover + Math.sin(clock * 0.47 + 1.3) * 0.5 * DEG
    const maxNose = noseT > 0 ? MAX_NOSE_DOWN : MAX_NOSE_UP + (FREE_NOSE_UP - MAX_NOSE_UP) * free
    swing(roll, maxBank * Math.tanh(bankT / maxBank), ROLL_OMEGA, ROLL_RATE, dt)
    swing(pitch, maxNose * Math.tanh(noseT / maxNose), PITCH_OMEGA, PITCH_RATE, dt)
    applyAttitude()
  }

  function spinRotors(dt) {
    if (mainRotor) mainRotor.rotateY(dt * MAIN_ROTOR_SPIN)
    // Disc sits in local XY; spin around Z so it stays flush with the fenestron.
    if (tailRotor) tailRotor.rotateZ(dt * TAIL_ROTOR_SPIN)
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
      if (eta > FLYBY_NOTICE || eta < FLYBY_NOTICE - 5) continue
      // The replay is filming from him: he leaves when the shot is over.
      if (sample.filming) continue
      flybyLap = lap
      return { part: 'gather', t: 0, spot, line: passLine(spot), meet, u: 0, speed: 0, x: 0, z: 0 }
    }
    return null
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
  function climbTo(alt, roadY, dt) {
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
      const lift = OFF_ROAD_LIFT * smooth01((roadDistance(x, z) - 10) / 12)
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

  function flyFlyby(sample, dt) {
    const f = flyby
    f.t += dt
    const yaw = sample.yaw || 0
    swing(course, yaw, COURSE_OMEGA, COURSE_RATE, dt)
    const cfx = Math.sin(course.a)
    const cfz = Math.cos(course.a)
    lowBlend += (0 - lowBlend) * (1 - Math.exp(-1.05 * dt))
    skim += (0 - skim) * (1 - Math.exp(-1.6 * dt))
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
    const eta = truckEta(f.meet - at)
    const lane = FLYBY_LANE * f.spot.turn

    if (f.part === 'gather') {
      // Out to the far end of the run-in, then ease along it until it is time to go.
      const hold = onLine(f.line, -RUN_IN + 10, lane)
      const ex = hold.x - px
      const ez = hold.z - pz
      const far = Math.hypot(ex, ez)
      const pull = Math.min(0.6, 34 / (far || 1))
      steer(ex * pull + hold.fx * 4, ez * pull + hold.fz * 4, FREE_ACCEL, dt)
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
      // Back to the truck from whichever side he is on, matching its speed as he closes in.
      const ex = sample.carX - px
      const ez = sample.carZ - pz
      const far = Math.hypot(ex, ez) || 1
      const vx = cfx * carSpeed
      const vz = cfz * carSpeed
      const close = clamp((far - 18) * 0.5, -6, REJOIN_SPEED) / far
      steer(vx + ex * close, vz + ez * close, FREE_ACCEL, dt)
      climbTo(Math.min(HIGH_ALT, BREAK_ALT + f.t * 1.5), sample.carY, dt)
      if (far < 34 && Math.hypot(pvx - vx, pvz - vz) < 14) {
        flyby = null
        leash = FREE_ACCEL
        // A full spell up high before his next low pass.
        passClock = 0
      }
    }
    root.position.set(px, py, pz)
    flyAttitude(yaw, dt)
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
    return Math.min(need, carY + SIGHT_MAX)
  }

  function followCar(sample, dt) {
    const yaw = sample.yaw || 0
    const fx = Math.sin(yaw)
    const fz = Math.cos(yaw)
    if (!courseReady) {
      course.a = yaw
      course.v = 0
      courseReady = true
    }
    swing(course, yaw, COURSE_OMEGA, COURSE_RATE, dt)
    const cfx = Math.sin(course.a)
    const cfz = Math.cos(course.a)
    const rx = cfz
    const rz = -cfx
    passClock += dt
    const wantLow = stayHigh ? 0 : lowPassAmount(passClock)
    // Dive in slower than the climb back out, so the drop has some mass behind it.
    const lowRate = wantLow > lowBlend ? 1.3 : 1.05
    lowBlend += (wantLow - lowBlend) * (1 - Math.exp(-lowRate * dt))
    const low = lowBlend
    // Flip flanks when a low pass ends so the next dive comes from the other side.
    if (wasLow && wantLow < 0.05) sideSign = -sideSign
    wasLow = wantLow > 0.2
    sideBlend += (sideSign - sideBlend) * (1 - Math.exp(-0.38 * dt))

    const weave = Math.sin(clock * 0.19) * (1 - low * 0.75)
    const lead = HIGH_LEAD + (LOW_LEAD - HIGH_LEAD) * low + Math.sin(clock * 0.13) * 4 * (1 - low)
    const side = (HIGH_SIDE + (LOW_SIDE - HIGH_SIDE) * low) * sideBlend + weave * 10
    const alt = HIGH_ALT + (LOW_ALT - HIGH_ALT) * low + Math.sin(clock * 0.11) * 3 * (1 - low)

    const carX = sample.carX
    const carY = sample.carY
    const carZ = sample.carZ
    const tx = carX + cfx * lead + rx * side
    const tz = carZ + cfz * lead + rz * side
    const surface = terrainHeight(tx, tz)
    const arch = archAhead(tx, tz, fx, fz) || nearStartArch(px, pz)
    let wantSkim = stayHigh ? 0 : skimAmount(passClock) * low
    // Asphalt throws nothing, same as the tires, so don't dive there either.
    if (wantSkim > 0 && (arch || onPavement(tx, surface + 0.4, tz))) wantSkim = 0
    const skimRate = wantSkim > skim ? 1.35 : 1.6
    skim += (wantSkim - skim) * (1 - Math.exp(-skimRate * dt))
    const normalY = Math.max(carY + alt, surface + 6.4)
    // Never under the truck, and never through the ground beside a drop.
    const skimY = Math.max(surface + SKIM_ALT, carY + 6)
    let ty = normalY + (Math.min(skimY, normalY) - normalY) * skim
    if (arch) ty = Math.max(ty, surface + ARCH_CLEAR)
    ty = Math.max(ty, sightHeight(px, pz, carX, carY, carZ))
    // The church stands inside a hairpin, so cutting the corner low would take him into its tower.
    for (const p of MISSION_TOPS) ty = Math.max(ty, hop(px, pz, p, VILLA_REACH, 12), hop(tx, tz, p, VILLA_REACH, 12))

    // Stay with the truck sideways. On the way down, cap the sink so a drop
    // builds and flares instead of getting reeled onto the target.
    const omega = 1.6 + low * 2.2
    const zeta = 0.9
    const descending = ty < py - 0.35
    const yOmega = descending ? omega * 0.72 : omega * 1.45
    const yZeta = descending ? 1.05 : 0.9
    // Fresh back from a flyby he picks the truck up gently, then tightens to his usual hold.
    leash = Math.min(60, leash + 5 * dt)
    const ax = omega * omega * (tx - px) - 2 * zeta * omega * pvx
    const az = omega * omega * (tz - pz) - 2 * zeta * omega * pvz
    const pull = Math.min(1, leash / (Math.hypot(ax, az) || 1))
    pvx += ax * pull * dt
    pvz += az * pull * dt
    px += pvx * dt
    pz += pvz * dt
    ;[py, pvy] = damp(py, pvy, ty, yOmega, yZeta, dt, -8, descending ? 9 : 16)
    // He lags his target, so the ground under him can be higher than the ground he aims for.
    const floorY = terrainHeight(px, pz) + GROUND_CLEAR
    if (py < floorY) {
      py = floorY
      if (pvy < 0) pvy = 0
    }
    // Safety net if a fast arrival still has him low inside the arch.
    if (nearStartArch(px, pz)) {
      const safe = Math.max(terrainHeight(px, pz) + ARCH_CLEAR, carY + LOW_ALT)
      if (py < safe) {
        py = safe
        pvy = 0
      }
    }
    root.position.set(px, py, pz)

    flyAttitude(yaw, dt)
    if (Number.isFinite(sample.s)) s = sample.s
  }

  // Idle circuit before a race so the desert still has air traffic.
  poseCircuit(40, HIGH_SIDE, HIGH_ALT, 1 / 60)

  return {
    root,
    resume() {
      audio.resume()
    },
    reset(along = 40) {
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
      cineInit = false
      flyby = null
      flybyLap = -1
      stayHigh = false
      // A different running order every race.
      flybyOrder = [0, 1, 2].map((i) => [Math.random(), i]).sort((a, b) => a[0] - b[0]).map((e) => e[1])
      passClock = 0
      leash = 60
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

      const cineShot = sample.cineShot || 0

      spinRotors(step)

      // Frozen (pause, photo mode): hang where he is, mid-lean, instead of coasting on.
      // Shots 5-3: high moving pass, then peel onto the player follow.
      if (step === 0) {
        // Held.
      } else if (cineShot >= 3 && cineShot <= 5 && armedCine && sample.pack) {
        const u = sample.cineU ?? 0
        const yaw = sample.yaw || 0
        const pose = cineHeliPose(cineShot, u, sample.pack, yaw, sample.cineTime || 0)
        if (!cineInit) {
          px = pose.x
          py = pose.y
          pz = pose.z
          pvx = pvy = pvz = 0
          cineInit = true
          root.position.set(px, py, pz)
          snapAttitude(Math.atan2(pose.fx, pose.fz))
        }
        const omega = 2.6
        ;[px, pvx] = damp(px, pvx, pose.x, omega, 1, step)
        ;[py, pvy] = damp(py, pvy, pose.y, omega, 1, step)
        ;[pz, pvz] = damp(pz, pvz, pose.z, omega, 1, step)
        root.position.set(px, py, pz)
        flyAttitude(Math.atan2(pose.fx, pose.fz), step)
        s = sample.s ?? s
        skim += (0 - skim) * (1 - Math.exp(-2.2 * step))
      } else if (sample.follow && Number.isFinite(sample.carX)) {
        if (cineShot > 0 && cineShot < 3) armedCine = false
        // Steady read of the truck's speed, so a bump or a burst doesn't jerk him.
        carSpeed += ((sample.speed || 0) - carSpeed) * (1 - Math.exp(-1.2 * step))
        const start = flyby ? null : wantFlyby(sample)
        if (start) {
          flyby = start
          aimX = aimZ = 0
        }
        if (flyby) flyFlyby(sample, step)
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

      audio.update(root.position.x, root.position.z, sample.listenX, sample.listenZ, sample.paused || sample.silent)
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

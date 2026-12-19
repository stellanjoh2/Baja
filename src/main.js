import * as THREE from 'three/webgpu'
import { equirectUV, float, fog, mix, positionWorldDirection, rangeFogFactor, smoothstep, texture, uniform, vec2 } from 'three/tsl'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js'
import { createSunLensFlare } from './lensFlare.js'
import RAPIER from '@dimforge/rapier3d-compat'
import { addStartBarriers } from './barriers.js'
import { addRoadBarriers } from './roadBarriers.js'
import { addFences } from './fences.js'
import { addCones } from './cones.js'
import { createBalloons } from './balloons.js'
import { createCrowd } from './crowd.js'
import { createFlag } from './flag.js'
import { createFoodTruck } from './foodTruck.js'
import { createBillboards } from './billboards.js'
import { createParkedCars } from './parkedCars.js'
import { createTvVan } from './tvVan.js'
import { advanceWind, createFlora, setFoliageHue, setPalmBrightness, setWind } from './flora.js'
import { createLook } from './grade.js'
import { createLighthouse } from './lighthouse.js'
import { createBeach } from './beach.js'
import { createBeachfront } from './beachfront.js'
import { createRings } from './rings.js'
import { createPowerLine } from './powerline.js'
import { createSeagulls } from './seagulls.js'
import { setSlowmo } from './slowmoAudio.js'
import { createVistas } from './vistas.js'
import { createJetskis } from './jetski.js'
import { createDocks } from './dock.js'
import { createFishingBoats } from './fishingBoat.js'
import { createYacht } from './yacht.js'
import { addVillas } from './villas.js'
import { createDrone } from './drone.js'
import { createHelicopter } from './helicopter.js'
import { createPlane } from './plane.js'
import { createTuner } from './tuner.js'
import { createPhotoMode } from './photoMode.js'
import { createPlacer } from './placer.js'
import { createHud } from './hud.js'
import { createJuice } from './juice.js'
import { advanceProgress, createProgress, createRacer, driveRacer, freePose, observe, resetProgress, startRacer } from './ai.js'
import { MAP_INTRO, begin, countdownLabel, createRace, crossedGate, formatTime, onGate, skipIntro, startLights, tick } from './race.js'
import { PLAYER_SLOT, createRivals } from './rivals.js'
import { addPaddock } from './paddock.js'
import { buildWorld, CENTERLINE, GATES, gridPose, groundColorAt, isOffLimits, nearestOnTrack, onPavement, pointAtS, pointAtT, setAsphaltSun, START_POINTS, terrainHeight, TRACK_HALF, TRACK_LENGTH } from './track.js'
import { seatDrivers } from './driver.js'
import { HEAD_MAX_RATE, HEAD_OMEGA, pickTruckAhead } from './gaze.js'
import { CORNERS, SHADOW_LAYER, paintTruck, poseWheels, rigTruck, setTruckBrightness } from './truck.js'
import { YELLOW } from './palette.js'
import { createWater } from './water.js'
import { AIR, airControl, applyDrag, createNitro, createTruckBody, createVehicle, forEachShellContact, placeBody, stepNitro, SUSPENSION } from './vehicle.js'
import { LOOK } from './look.js'
import { preloadAssets, releasePreload } from './preload.js'

const MAP_LINE = [...CENTERLINE, CENTERLINE[0]]
const keys = new Set()
let resetHeld = false
let cameraHigh = true
let cameraSnap = true
let autoRace = false
let replayCam = 0
let replayCamT = 0
const REPLAY_HOLD = 5
// Spectator angle ends this long after the truck passes, instead of sitting in the dust.
const REPLAY_AFTER_PASS = 2
// The crowd angle (REPLAY_CAMS 'crowd') sat too close to the road; it is left out of the cut.
const REPLAY_CAMS = ['game', 'heli', 'drone', 'fps']
const REPLAY_LABELS = { game: 'game cam', heli: 'helicopter', drone: 'drone', crowd: 'crowd', fps: 'fps' }
// Heli shot opens wide, then the operator pushes in on the truck like a news chopper.
// FOV in degrees; the push starts and ends at these seconds into the shot.
const HELI_FOV_WIDE = 44
const HELI_FOV_TIGHT = 18.8
const HELI_ZOOM_START = 0.8
const HELI_ZOOM_END = 1.05
// FPS head bob: how hard a change in truck velocity (m/s) kicks the head spring, and road rumble in meters.
const FPS_BOB_KICK = 0.33
const FPS_RUMBLE = 0.016875
// Rumble speed: 1 is the original rate; lower is a slower, softer shake at the same size.
const FPS_RUMBLE_RATE = 0.5625
// Aerial replay cams (heli, drone) hold a slight Dutch angle, in degrees. The drone leans the other way.
const AERIAL_DUTCH = 3
// Auto-race fps cut: the driver's eyes follow the truck ahead, picked by gaze.js like the driver
// models' heads. One closer than FPS_TRACK_MIN in a straight line is passed over (it sits at your
// shoulder). Each cut starts looking ahead and eases on; the further the target swings off the
// nose, the faster the head chases it.
const FPS_TRACK_MIN = 8
const FPS_TRACK_RATE = 2.5
const FPS_TRACK_AIM = 7
// The head itself: yaw/pitch in the truck's frame on a spring, with a top turn rate,
// so a big look takes about half a second and eases in and out instead of snapping.
const FPS_HEAD_OMEGA = HEAD_OMEGA
const FPS_HEAD_ZETA = 1
const FPS_HEAD_MAX_RATE = HEAD_MAX_RATE
// C while driving. The first two are the chase rig; the last two replace it.
const PLAY_CAMS = ['high', 'close', 'fps', 'top']
let playCam = 0
// Slow-motion crash cam: CRASH_HITS spectators thrown within CRASH_WINDOW seconds.
// Afterwards it rests for CRASH_REST seconds of driving. Each crash also leaves a
// little fatigue that raises the next count; that drains over CRASH_DRAIN.
const CRASH_HITS = 10
// In auto-race any truck can set it off. The AI only clips the crowd, so fewer will do, and the
// truck has to be this close to the live camera for the lens to travel there.
const CRASH_HITS_AUTO = 3
const CRASH_RANGE_AUTO = 95
const CRASH_WINDOW = 1.2
const CRASH_REST = 10
const CRASH_DRAIN = 45
const CRASH_FATIGUE_HITS = 2
// Ignore crawling bumps — those read as a freeze, not a crash.
const CRASH_MIN_SPEED = 8
// Real seconds on the crash cam, and the time scale it holds.
const CRASH_LENGTH = 3.4
const CRASH_SCALE = 0.2
const CRASH_INTO = 0.1
// Real seconds the lens takes to travel out from the current camera to the crash shot,
// and back again before the shot ends. Ends sit exactly on the live camera, so no cut.
const CRASH_TRAVEL_IN = 0.64
const CRASH_TRAVEL_OUT = 0.88
// Where the crash shot swings to: this far off the truck's nose (radians), and how fast it gets there.
const CRASH_FRONT_ANGLE = 0.35
const CRASH_SWING_RATE = 0.95
// The orbit never starts further round than this, so a shot from behind is already past the
// flank when the lens arrives and the swing plays out across the front.
const CRASH_START_ANGLE = 1.35
// How much the shot centers on the thrown bodies; the rest is the truck. Centered on the bodies
// alone, the front of the orbit can still be the truck's side.
const CRASH_BODY_WEIGHT = 0.4
let paused = false
let tunerToggledAt = -Infinity
let unlockPausedAt = -Infinity
let placeMode = false
let photo = null
let closePanel = null
let stowPanel = null

const suspension = [0, 0, 0, 0]
// The truck is stuck after this long on the pedals without getting this many meters away.
const STUCK_SECONDS = 4
const STUCK_RADIUS = 3
let hud = null
let armFreeCam = null

// hudFree pauses with nothing drawn over the frame (F3), for clean screenshots.
function setPaused(next, hudFree = false) {
  paused = next
  hud?.setPaused(paused && !hudFree)
  document.body.classList.toggle('hud-free', paused && hudFree)
}

let toggleWireframe = null
let toggleStats = null
let toggleInspector = null

window.addEventListener('keydown', (event) => {
  keys.add(event.code)
  if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault()
  if (placeMode && (event.code === 'F3' || event.code === 'F4' || event.code === 'Escape')) {
    event.preventDefault()
    return
  }
  // Photo mode has its own keys. P and H hide its panel, Esc leaves, and the placer must not open on top.
  if (photo?.on) {
    if (['F3', 'F5', 'Tab'].includes(event.code)) event.preventDefault()
    if (event.code === 'KeyM') event.stopImmediatePropagation()
    if (event.repeat) return
    if (event.code === 'KeyH') stowPanel()
    // The first Esc gives back the mouse or leaves fullscreen. Only the next one leaves photo mode.
    if (event.code === 'Escape' && !photo.escTaken()) closePanel()
    return
  }
  if (event.code === 'KeyH' && !event.repeat) hud?.toggle()
  // Leave the browser's own find shortcut alone.
  if (event.code === 'KeyF' && !event.repeat && !event.metaKey && !event.ctrlKey) toggleStats?.()
  if (event.code === 'KeyC' && !event.repeat) {
    if (autoRace) {
      replayCam = (replayCam + 1) % REPLAY_CAMS.length
      replayCamT = 0
    } else {
      playCam = (playCam + 1) % PLAY_CAMS.length
      if (PLAY_CAMS[playCam] === 'high' || PLAY_CAMS[playCam] === 'close') cameraSnap = true
    }
  }
  if (event.code === 'KeyP') tunerToggledAt = performance.now()
  if (event.code === 'F3') {
    event.preventDefault()
    if (!event.repeat) {
      const entering = !document.body.classList.contains('hud-free')
      setPaused(entering, true)
      if (entering) armFreeCam?.()
    }
    return
  }
  if (event.code === 'F4') {
    event.preventDefault()
    if (!event.repeat) toggleWireframe?.()
    return
  }
  if (event.code === 'F5') {
    event.preventDefault()
    if (!event.repeat) toggleInspector?.()
    return
  }
  if (event.code === 'Escape' && !event.repeat) {
    if (document.pointerLockElement) return
    // Some browsers still deliver the Esc that just released pointer lock.
    if (performance.now() - unlockPausedAt < 300) return
    setPaused(!paused)
  }
  if (paused) return
  // Before the menu check below, so the press that starts a race doesn't also skip its intro.
  if (event.code === 'KeyW' && !event.repeat && !placeMode) skipRaceIntro?.()
  if (hud && ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(event.code)) {
    hud.setMenuVisible(false)
    startFromMenu?.()
  }
})
// Set once the race exists: driving off the menu starts a race, so the rivals have one to run.
let startFromMenu = null
let skipRaceIntro = null
// While the mouse is captured the browser keeps Esc for itself and only reports the
// unlock. The tuner (P) also releases the mouse, and that must not pause.
document.addEventListener('pointerlockchange', () => {
  if (placeMode) return
  if (document.pointerLockElement || !document.hasFocus()) return
  if (performance.now() - tunerToggledAt < 300) return
  if (document.body.classList.contains('hud-free')) return
  setPaused(true)
  unlockPausedAt = performance.now()
})
window.addEventListener('keyup', (event) => keys.delete(event.code))
window.addEventListener('blur', () => keys.clear())

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v))
}

// Underdamped spring. zeta under 1 overshoots once, which is the weight.
// Cosine-weighted mean radiance of the upper hemisphere of an equirect HDRI.
// Times environmentIntensity, this is what an upward-facing Lambert surface gets per unit albedo.
// HDRLoader keeps row 0 at the zenith. EXRLoader keeps row 0 at the nadir (flipY off).
function upwardDiffuse(hdri, step = 4) {
  const { data, width, height } = hdri.image
  const read = data instanceof Uint16Array ? THREE.DataUtils.fromHalfFloat : (v) => v
  const rowOf = hdri.flipY === false ? (y) => height - 1 - y : (y) => y
  const sum = [0, 0, 0]
  let weight = 0
  for (let y = 0; y < height / 2; y += step) {
    const elev = Math.PI / 2 - ((y + 0.5) / height) * Math.PI
    const w = Math.sin(elev) * Math.cos(elev)
    const row = rowOf(y)
    for (let x = 0; x < width; x += step) {
      const i = (row * width + x) * 4
      for (let c = 0; c < 3; c++) sum[c] += read(data[i + c]) * w
      weight += w
    }
  }
  return sum.map((v) => v / weight)
}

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

function damp(value, vel, target, omega, zeta, dt) {
  const accel = omega * omega * (target - value) - 2 * zeta * omega * vel
  vel += accel * dt
  return [value + vel * dt, vel]
}

// Same spring, but velocity is measured against a moving target so a steady
// speed has no lag and acceleration is what the camera resists.
function dampFollow(pos, vel, target, lead, omega, zeta, dt) {
  const accel = omega * omega * (target - pos) - 2 * zeta * omega * (vel - lead)
  vel += accel * dt
  return [pos + vel * dt, vel]
}

function ordinal(n) {
  const tail = n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'
  return `${n}${tail}`
}

function smooth01(t) {
  const u = clamp(t, 0, 1)
  return u * u * (3 - 2 * u)
}

// The opening flight. In low off the sea with the beachfront ahead, west along the
// boardwalk, then a long left turn over the end villas that opens onto the grid.
// Position and aim share one parameter, so each aim point belongs to the position beside it.
// The last point hangs off the pole truck, high enough to see the grid over the bank and cacti.
const INTRO_PATH = [
  [32, 11, -229],
  [6, 13, -224],
  [-24, 17, -217],
  [-62, 22, -202],
  [-84, 26, -176],
  [-80, 27, -144],
]
const INTRO_AIM = [
  [-16, 6, -176],
  [-18, 6, -172],
  [-22, 7, -160],
  [-24, 8, -148],
  [-18, 8, -132],
  [-8, 10, -108],
]
let introFlight = null

function mapIntroShot(u, truck) {
  if (!introFlight) {
    const fx = Math.sin(truck.yaw)
    const fz = Math.cos(truck.yaw)
    const end = new THREE.Vector3(truck.x - fx * 48 + fz * 32, truck.y + 20, truck.z - fz * 48 - fx * 32)
    const aim = new THREE.Vector3(truck.x - fx * 2, truck.y + 1.5, truck.z - fz * 2)
    const curve = (points, last) => new THREE.CatmullRomCurve3([...points.map((p) => new THREE.Vector3(...p)), last], false, 'centripetal')
    introFlight = { path: curve(INTRO_PATH, end), aim: curve(INTRO_AIM, aim), p: new THREE.Vector3(), l: new THREE.Vector3() }
  }
  const { path, aim, p, l } = introFlight
  // Already moving on the first frame, and easing down to a drift by the last.
  const s = u * (1.3 - 0.3 * u * u)
  const t = path.getUtoTmapping(clamp(s, 0, 1))
  path.getPoint(t, p)
  aim.getPoint(t, l)
  // Leans out on the approach, banks into the turn, then levels. The sway on top keeps it
  // alive like a hand-flown craft, and dies away so the cut to the grid lands level.
  const bank = Math.sin(Math.PI * smooth01((u - 0.12) / 0.8))
  const loose = 1 - smooth01((u - 0.7) / 0.3)
  return {
    x: p.x,
    y: p.y + Math.sin(u * 9) * 0.5 * loose,
    z: p.z,
    lx: l.x,
    ly: l.y,
    lz: l.z,
    fov: 50 - smooth01((u - 0.45) / 0.55) * 12,
    roll: bank * 0.17 - 0.07 * (1 - smooth01(u / 0.35)) + Math.sin(u * 13) * 0.018 * loose + 0.01 * (1 - loose),
    tilt: 0.05 * (1 - smooth01(u / 0.3)) - 0.03 * smooth01((u - 0.6) / 0.4) + Math.sin(u * 10 + 1) * 0.016 * loose,
  }
}

function mapIntroBlend(intro) {
  return { u: clamp((MAP_INTRO - intro) / MAP_INTRO, 0, 1) }
}

// Seconds 5 and 4 share one overview. 3, 2, and 1 stay a second each.
function countdownShot(countdown) {
  const sec = Math.max(1, Math.ceil(countdown))
  if (sec >= 4) return { shot: 4, u: clamp((5 - countdown) / 2, 0, 1) }
  return { shot: sec, u: clamp(sec - countdown, 0, 1) }
}

function poleSubject(list) {
  const pole = list.find((r) => r.slot === 0) || list[0]
  if (!pole) return null
  const p = pole.model.position
  return { x: p.x, y: p.y, z: p.z, yaw: gridPose(0).yaw }
}

// Helicopter clock. Zero is five seconds before the countdown, where his pass was timed from.
function cineClock(race) {
  return race.intro > 0 ? 5 - race.intro : 5 + (5 - race.countdown)
}

// 4 = overview of the grid and the start, 3 = high push-in, 2 = rake into the player.
function startCineShot(shot, u, pack, yaw, player) {
  const t = smooth01(u)
  const fx = Math.sin(yaw)
  const fz = Math.cos(yaw)
  const rx = fz
  const rz = -fx
  if (shot === 4) {
    // Elevated three-quarter. The cars, the arch, and the straight all stay in frame.
    const back = 30 - t * 6
    const rise = 14 - t * 2
    const side = -18 + t * 5
    const lead = 14 - t * 4
    return {
      x: pack.x - fx * back + rx * side,
      y: pack.y + rise,
      z: pack.z - fz * back + rz * side,
      lx: pack.x + fx * lead,
      ly: pack.y + 1.6,
      lz: pack.z + fz * lead,
      fov: 48 - t * 4,
      roll: 0.02 - t * 0.028,
      tilt: 0.025 - t * 0.05,
    }
  }
  if (shot === 3) {
    const back = 22 - t * 7
    const rise = 22 - t * 4
    const side = 8 - t * 3
    return {
      x: pack.x - fx * back + rx * side,
      y: pack.y + rise,
      z: pack.z - fz * back + rz * side,
      lx: pack.x + fx * 1.5,
      ly: pack.y + 0.4,
      lz: pack.z + fz * 1.5,
      fov: 46 - t * 8,
      roll: -0.05 + t * 0.11,
      tilt: 0.045 - t * 0.1,
    }
  }
  const back = 8 - t * 2.5
  const rise = 5.2 - t * 0.8
  const side = -14 + t * 5
  return {
    x: pack.x - fx * back + rx * side,
    y: pack.y + rise,
    z: pack.z - fz * back + rz * side,
    lx: player.x + fx * 0.8,
    ly: player.y + 1.05,
    lz: player.z + fz * 0.8,
    fov: 40 - t * 7,
    roll: 0.07 - t * 0.13,
    tilt: -0.03 + t * 0.08,
  }
}

function readInput() {
  let steer = 0
  let throttle = 0
  let brake = 0
  let handbrake = false
  let nitro = false
  let pitch = 0
  let reset = false
  let padName = ''

  if (keys.has('KeyA') || keys.has('ArrowLeft')) steer -= 1
  if (keys.has('KeyD') || keys.has('ArrowRight')) steer += 1
  if (keys.has('KeyW')) throttle = 1
  if (keys.has('KeyS')) brake = 1
  if (keys.has('Space')) handbrake = true
  if (keys.has('ShiftLeft') || keys.has('ShiftRight')) nitro = true
  if (keys.has('KeyR')) reset = true

  const pads = navigator.getGamepads?.() ?? []
  let pad = null
  for (const candidate of pads) if (candidate) pad = candidate
  if (pad) {
    padName = pad.id.replace(/\s*\(.*?\)\s*/g, '').slice(0, 42)
    const dead = 0.15
    if (Math.abs(pad.axes[0]) > dead) steer = pad.axes[0]
    const trigger = (button, axisIndex) => {
      const fromButton = pad.buttons[button]?.value ?? 0
      const axis = pad.axes[axisIndex]
      const fromAxis = axis === undefined ? 0 : clamp((axis + 1) / 2, 0, 1)
      return Math.max(fromButton, fromAxis > 0.05 ? fromAxis : 0)
    }
    throttle = Math.max(throttle, trigger(7, 5))
    brake = Math.max(brake, trigger(6, 4))
    if (Math.abs(pad.axes[1]) > dead) pitch = pad.axes[1]
    if (pad.buttons[2]?.pressed) handbrake = true
    if (pad.buttons[3]?.pressed) reset = true
    if (pad.buttons[0]?.pressed || pad.buttons[5]?.pressed) nitro = true
  }

  if (keys.has('KeyW')) pitch = -1
  if (keys.has('KeyS')) pitch = 1

  return { steer: clamp(steer, -1, 1), throttle, brake, handbrake, nitro, pitch: clamp(pitch, -1, 1), reset, padName }
}

const loadingEl = document.getElementById('loading')
let loadingStage = 'Loading'
let loadingFiles = ''
function showLoading(stage) {
  if (stage) loadingStage = stage
  if (loadingEl) loadingEl.textContent = `${loadingStage}…${loadingFiles}`
}

async function main() {
  preloadAssets((done, total) => {
    loadingFiles = done < total ? `  ${done}/${total}` : ''
    showLoading()
  })
  showLoading('Starting physics')
  await RAPIER.init()
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })

  const renderer = new THREE.WebGPURenderer({ antialias: true })
  const MAX_RENDER_WIDTH = 1920
  const MAX_RENDER_HEIGHT = 1080
  const fitRenderer = () => {
    // Photo mode can crop the view to a picture format, and renders larger for the frame it saves.
    const { w, h } = photo?.frame() ?? { w: innerWidth, h: innerHeight }
    renderer.setPixelRatio(photo?.pixelRatio(w, h) ?? Math.min(devicePixelRatio, 2, MAX_RENDER_WIDTH / w, MAX_RENDER_HEIGHT / h))
    renderer.setSize(w, h)
    renderer.domElement.style.margin = `${(innerHeight - h) / 2}px 0 0 ${(innerWidth - w) / 2}px`
  }
  fitRenderer()
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.shadowMap.enabled = true
  document.body.prepend(renderer.domElement)
  await renderer.init()
  const backend = renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2'

  // F5, dev only: the three.js Inspector (live fps, CPU and GPU time per pass, draw calls,
  // memory, frame timeline). Loaded on first use. Hidden, it is detached from the renderer
  // and GPU timestamps are off, so it costs nothing while you are not looking at it.
  if (import.meta.env.DEV) {
    const idle = renderer.inspector
    let inspector = null
    let loading = false
    toggleInspector = async () => {
      // The first load can take a few seconds; extra presses meanwhile would toggle it straight back off.
      if (loading) return
      if (!inspector) {
        loading = true
        try {
          const { Inspector } = await import('three/addons/inspector/Inspector.js')
          inspector = new Inspector()
        } finally {
          loading = false
        }
      }
      if (renderer.inspector !== inspector) {
        renderer.inspector = inspector
        inspector.setVisible(true)
      } else {
        inspector.setVisible(false)
        renderer.inspector = idle
        renderer.backend.trackTimestamp = false
      }
    }
  }

  const scene = new THREE.Scene()
  scene.fog = new THREE.Fog(0xd5c2a4, 90, 240)
  // F4: force every mesh through one wire material so density reads clearly.
  let wireframeOn = false
  const wireMat = new THREE.MeshBasicNodeMaterial({ color: 0x44ffc4, fog: false, wireframe: true })
  const wireSaved = new Map()
  const wireHud = document.createElement('div')
  wireHud.className = 'wire-hud'
  document.body.append(wireHud)
  function countWorldPolys(root) {
    let tris = 0
    let meshes = 0
    root.traverseVisible((obj) => {
      // Merged parts (mergeProp.js, truck.js) stay in the scene on no layer.
      if (!obj.isMesh || !obj.geometry || !obj.layers.test(camera.layers)) return
      const geo = obj.geometry
      const pos = geo.attributes.position
      if (!pos) return
      const verts = geo.index ? geo.index.count : pos.count
      const instances = obj.isInstancedMesh ? obj.count : 1
      tris += (verts / 3) * instances
      meshes++
    })
    return { tris: Math.round(tris), meshes }
  }
  // F: the same counter over the normal picture. The wireframe view always shows it.
  // Text updates twice a second: readable, and the scene walk stays off most frames.
  let statsOn = false
  let statsFrames = 0
  let statsSince = performance.now()
  let statsRate = ''
  function resetStats() {
    statsFrames = 0
    statsSince = performance.now()
    statsRate = '-- fps'
    wireHud.classList.toggle('is-on', statsOn || wireframeOn)
    drawStats()
  }
  function refreshStats() {
    if (!statsOn && !wireframeOn) return
    statsFrames++
    const span = performance.now() - statsSince
    if (span < 500) return
    statsRate = `${Math.round((statsFrames * 1000) / span)} fps · ${(span / statsFrames).toFixed(1)} ms`
    statsFrames = 0
    statsSince += span
    drawStats()
  }
  function drawStats() {
    if (!statsOn && !wireframeOn) return
    const { tris, meshes } = countWorldPolys(scene)
    const draw = renderer.info.render.drawCalls
    wireHud.textContent = `${wireframeOn ? 'WIREFRAME  F4\n' : ''}${statsRate}\n${tris.toLocaleString()} tris · ${meshes} meshes\n${draw} draw calls`
  }
  toggleStats = () => {
    statsOn = !statsOn
    resetStats()
  }
  toggleWireframe = () => {
    wireframeOn = !wireframeOn
    if (wireframeOn) {
      scene.traverse((obj) => {
        if (!obj.isMesh || wireSaved.has(obj)) return
        wireSaved.set(obj, obj.material)
        obj.material = wireMat
      })
    } else {
      for (const [obj, mat] of wireSaved) obj.material = mat
      wireSaved.clear()
    }
    applyLook(tuner.settings)
    grade?.invalidate()
    resetStats()
  }
  showLoading('Loading sky')
  const hdri = await new EXRLoader().loadAsync('/textures/hdri/tanku_env.exr')
  hdri.mapping = THREE.EquirectangularReflectionMapping
  // scene.background skips fog — blend the HDRI into fog color toward the horizon.
  // Opacity scales that blend and the mesh fog, so 0 is clear and 1 is the full haze.
  const fogSky = uniform(new THREE.Color(LOOK.fogColor))
  const fogNear = uniform(LOOK.fogNear)
  const fogFar = uniform(LOOK.fogFar)
  const fogOpacity = uniform(LOOK.fogOpacity)
  scene.fogNode = fog(fogSky, rangeFogFactor(fogNear, fogFar).mul(fogOpacity))
  // Brightness multiplies the old sky (0.18) and lighting (0.28) gains together.
  const skyIntensity = uniform(LOOK.hdriBrightness * 0.18)
  const hdriTurn = uniform(0)
  const skyUV = equirectUV()
  const skySample = texture(hdri, vec2(skyUV.x.sub(hdriTurn).fract(), skyUV.y)).rgb.mul(skyIntensity)
  const skyClear = smoothstep(float(-0.02), float(0.42), positionWorldDirection.y)
  const wireMix = uniform(0)
  const wireBg = uniform(new THREE.Color(0x2a2a2a))
  // The sky as the background draws it, looked up along any direction (the water's mirror).
  const skyAt = (dir) => {
    const uv = equirectUV(dir)
    const sky = texture(hdri, vec2(uv.x.sub(hdriTurn).fract(), uv.y)).rgb.mul(skyIntensity)
    return mix(fogSky, sky, mix(float(1), smoothstep(float(-0.02), float(0.42), dir.y), fogOpacity))
  }
  scene.backgroundNode = mix(mix(fogSky, skySample, mix(float(1), skyClear, fogOpacity)), wireBg, wireMix)
  scene.backgroundIntensity = 1
  scene.environment = hdri
  scene.environmentIntensity = LOOK.hdriBrightness * 0.28
  const skyDiffuse = upwardDiffuse(hdri)

  // The ranges sit past the old clip, still short of where the fog hides them.
  const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 900)
  camera.position.set(0, 5, -12)
  // Camera children (the sun flare) only draw when the camera is in the scene.
  scene.add(camera)
  const hemi = new THREE.HemisphereLight()
  scene.add(hemi)
  const sun = new THREE.DirectionalLight()
  sun.castShadow = true
  sun.shadow.mapSize.set(2560, 2560)
  sun.shadow.camera.near = 0.5
  sun.shadow.camera.far = 142
  sun.shadow.camera.left = -65
  sun.shadow.camera.right = 65
  sun.shadow.camera.top = 65
  sun.shadow.camera.bottom = -65
  sun.shadow.bias = -0.0004
  // The trucks cast through merged meshes that no other camera draws (truck.js).
  sun.shadow.camera.layers.enable(SHADOW_LAYER)
  scene.add(sun, sun.target)
  const water = createWater(scene, sun, skyAt)
  const SUN_DISTANCE = 65
  const SUN_OFFSET = new THREE.Vector3()
  const sunDir = new THREE.Vector3()
  const SHADOW_TEXEL = (sun.shadow.camera.right - sun.shadow.camera.left) / sun.shadow.mapSize.x
  const sunViewInverse = new THREE.Matrix4()
  const sunView = new THREE.Matrix4()

  let grade = null
  let lensFlare = null
  let truckModel = null
  let vistas = null
  function applyLook(s) {
    if (truckModel) setTruckBrightness(truckModel, s.carBrightness)
    setPalmBrightness(s.palmBrightness)
    setFoliageHue(s.foliageHue)
    setWind(s.wind)
    renderer.toneMappingExposure = s.exposure
    sun.color.set(s.sunColor)
    sun.intensity = s.sunIntensity
    sun.shadow.intensity = s.sunShadowOpacity
    if (lensFlare) {
      lensFlare.intensity = s.flareIntensity
      lensFlare.scale = s.flareScale
    }
    SUN_OFFSET.setFromSphericalCoords(
      SUN_DISTANCE,
      THREE.MathUtils.degToRad(90 - s.sunElevation),
      THREE.MathUtils.degToRad(s.sunAzimuth),
    )
    sunDir.copy(SUN_OFFSET).normalize()
    sunViewInverse.lookAt(SUN_OFFSET, new THREE.Vector3(), new THREE.Vector3(0, 1, 0))
    sunView.copy(sunViewInverse).invert()
    water.setSun(SUN_OFFSET, s.sunColor)
    water.setColor(s.waterColor)
    setAsphaltSun(SUN_OFFSET)
    hemi.color.set(s.skyColor)
    hemi.groundColor.set(s.groundColor)
    hemi.intensity = s.hemiIntensity
    scene.fog.color.set(s.fogColor)
    fogSky.value.set(s.fogColor)
    scene.fog.near = s.fogNear
    scene.fog.far = Math.max(s.fogFar, s.fogNear + 1)
    fogNear.value = scene.fog.near
    fogFar.value = scene.fog.far
    fogOpacity.value = wireframeOn ? 0 : s.fogOpacity
    wireMix.value = wireframeOn ? 1 : 0
    skyIntensity.value = s.hdriBrightness * 0.18
    hdriTurn.value = THREE.MathUtils.degToRad(s.hdriRotation) / (Math.PI * 2)
    scene.environmentRotation.y = THREE.MathUtils.degToRad(s.hdriRotation)
    scene.environmentIntensity = s.hdriBrightness * 0.28
    if (vistas) vistas.rotation.y = THREE.MathUtils.degToRad(s.vistaRotation)
    grade?.apply(wireframeOn ? { ...s, bloomStrength: 0, aoStrength: 0 } : s)
    // Diffuse light on flat sunlit ground, matching three's Lambert (albedo / π per light).
    const up = Math.max(Math.sin(THREE.MathUtils.degToRad(s.sunElevation)), 0)
    const sunC = new THREE.Color(s.sunColor)
    const skyC = new THREE.Color(s.skyColor)
    const sunK = (s.sunIntensity * up) / Math.PI
    const hemiK = s.hemiIntensity / Math.PI
    juice.setLight(['r', 'g', 'b'].map((c, i) => sunC[c] * sunK + skyC[c] * hemiK + skyDiffuse[i] * scene.environmentIntensity))
  }
  const juice = createJuice(scene)
  const tuner = createTuner(applyLook, {
    onClose: () => photo?.exit(),
    keepOpen: () => photo?.on,
    onStow: (stowed) => photo?.setStowed(stowed),
  })
  applyLook(tuner.settings)
  grade = createLook(renderer, scene, camera, tuner.settings)
  // Dev only: lets profiling tools read renderer.info and walk the scene. Stripped from builds.
  if (import.meta.env.DEV) globalThis.__baja = { renderer, scene, camera, world, grade, skyAt, race: () => race }
  showLoading('Building track')
  buildWorld(world, scene, RAPIER)
  addPaddock(world, scene, RAPIER)
  addVillas(world, scene, RAPIER)
  const startBarriers = addStartBarriers(world, scene, RAPIER)
  addRoadBarriers(world, scene, RAPIER)
  const fences = addFences(world, scene, RAPIER)
  const cones = addCones(world, scene, RAPIER)
  showLoading('Placing crowd')
  const crowd = await createCrowd(scene)
  showLoading('Planting')
  createFlora(scene, crowd.spots)
  showLoading('Loading props')
  const heli = await createHelicopter(scene)
  if (import.meta.env.DEV) globalThis.__baja.heli = heli
  const drone = await createDrone(scene)
  const plane = await createPlane(scene)
  const balloons = await createBalloons(scene)
  const seagulls = await createSeagulls(scene)
  createLighthouse(scene)
  await createBeach(scene)
  const rings = await createRings(scene)
  await createPowerLine(scene)
  lensFlare = await createSunLensFlare({ camera, RAPIER, world, sunDir })
  vistas = createVistas(scene, skyAt)
  applyLook(tuner.settings)
  createYacht(scene)
  await createDocks(scene)
  const beachfront = await createBeachfront(scene)
  await createFishingBoats(scene)
  const jetskis = await createJetskis(scene)
  const flag = await createFlag(scene, world, RAPIER)
  await createFoodTruck(scene, world, RAPIER)
  await createBillboards(scene, world, RAPIER)
  await createParkedCars(scene, world, RAPIER)
  await createTvVan(scene, world, RAPIER)
  const armAudio = () => {
    juice.resume()
    crowd.resume()
    heli.resume()
    seagulls.resume()
  }
  window.addEventListener('pointerdown', armAudio)
  window.addEventListener('keydown', armAudio)

  showLoading('Loading truck')
  const gltf = await new GLTFLoader().loadAsync('/baja_truck.glb')
  const model = gltf.scene
  // Clone before the player's rig starts moving hubs and arms; rivals read rest poses from the clone.
  const rivals = createRivals(world, scene, model)
  // After the rivals: their clones are repainted from the original paint material.
  paintTruck(model, YELLOW)
  scene.add(model)
  const truck = rigTruck(model)
  const wheels = truck.wheels
  truckModel = model
  setTruckBrightness(model, tuner.settings.carBrightness)
  const driverHeads = await seatDrivers(model, rivals.list)
  const driverActor = model.getObjectByName('Driver')
  const driverEyes = driverActor?.getObjectByName('Eyes') ?? null

  const body = createTruckBody(world)
  const vehicle = createVehicle(world, body, truck.corners)
  const truckBodies = [body, ...rivals.list.map((r) => r.body)]
  // Truck-on-truck bumps: velocities from before the step give the closing speed the contact removed.
  const BUMP_REARM = 0.25
  const preStepVel = truckBodies.map(() => ({ x: 0, y: 0, z: 0 }))
  const lastBump = new Map()
  const lastObjectBump = new Map()
  let touchingPairs = new Set()
  let touchingObjects = new Set()
  let bumpClock = 0
  const nitro = createNitro(1)
  const playerRacer = createRacer(world, body, vehicle, {
    name: 'Auto',
    color: YELLOW,
    pace: 1.2,
    nitroChance: 0.9,
    bias: 0,
  })
  const playerView = { isPlayer: true, progress: 0 }
  const playerProgress = createProgress()
  // Everyone on the road, player first, for the drivers (and the fps camera) to look at.
  const racers = [{ model, progress: playerProgress }, ...rivals.list.map((r) => ({ model: r.model, progress: r.racer.progress }))]
  let nitroVisual = 0
  let finishPlace = 0
  // Where the truck last had the road under it; crashes put it back here.
  let roadS = 0

  let upsideTime = 0
  let stuckTime = 0
  // Where the stuck clock started. Getting STUCK_RADIUS away from it clears the clock.
  const stuckAt = { x: 0, z: 0 }
  let grounded = 0
  let airTime = 0
  let hasLanded = false
  let appliedSteer = 0
  // Chase-cam landing thump. y/pitch/roll are angles; velocity is the spring kick.
  const landCam = { y: 0, yV: 0, pitch: 0, pitchV: 0, roll: 0, rollV: 0 }
  let landingImpact = 0
  // Set once the whole truck has been off the ground for a moment. Each axle clears its own
  // on touchdown, so it thuds once per jump and not over every ripple or wheelie.
  const JUMP_AIR = 0.15
  const axleInAir = [false, false]
  let resetNote = ''
  let resetNoteUntil = 0

  const race = createRace()
  let lastStartLabel = ''
  const cine = {
    armed: false,
    shot: 0,
    x: 0, y: 5, z: -12,
    lx: 0, ly: 1, lz: 0,
    fov: 42,
    roll: 0,
    tilt: 0,
    introT: 0,
    vx: 0, vy: 0, vz: 0,
    lvx: 0, lvy: 0, lvz: 0,
    fovV: 0,
    rollV: 0,
    tiltV: 0,
  }
  hud = createHud(START_POINTS.map((p) => p.name))
  // Where this race started: one of START_POINTS, or null for the start line.
  let startPoint = null
  function startRace(asAuto = false) {
    endCrash()
    autoRace = asAuto
    replayCam = 0
    replayCamT = 0
    hud.setMenuVisible(false)
    hud.setFinished(null)
    startPoint = START_POINTS[hud.startIndex()] ?? null
    const grid = gridPose(PLAYER_SLOT, startPoint?.s)
    begin(race, startPoint ? nearestOnTrack(grid.x, grid.z).s : null)
    respawn(null, grid)
    rivals.reset(startPoint)
    fences.reset()
    nitro.amount = 1
    nitro.active = false
    finishPlace = 0
    resetProgress(playerProgress, observe(body, vehicle, playerView).s, !!startPoint)
    if (autoRace) {
      cameraHigh = true
      startRacer(playerRacer, grid, !!startPoint)
      playerRacer.input.padName = 'Auto-race'
    }
    cine.armed = true
    cine.shot = 0
    cine.introT = 0
    cine.vx = cine.vy = cine.vz = 0
    cine.lvx = cine.lvy = cine.lvz = 0
    cine.fovV = 0
    cine.rollV = 0
    cine.tiltV = 0
    heli.reset(playerProgress.value || 0)
    drone.reset()
    juice.engineStart()
  }
  hud.onPlay(() => startRace(false))
  hud.onAuto(() => startRace(true))
  hud.onAgain(() => startRace(autoRace))
  hud.onResume(() => setPaused(false))
  hud.onMute(() => {
    const next = !hud.isMuted()
    hud.setMuted(next)
    juice.setMuted(next)
  })
  hud.onMusic(() => {
    const next = !hud.isMusicOn()
    hud.setMusicOn(next)
    juice.setMusicOn(next)
  })
  hud.onResetCar(() => {
    endCrash()
    resetCar('Reset')
    setPaused(false)
  })
  hud.onRestart(() => {
    const again = autoRace
    race.phase = 'menu'
    startRace(again)
    setPaused(false)
  })
  function returnToMenu() {
    endCrash()
    autoRace = false
    race.phase = 'menu'
    cine.armed = false
    lastStartLabel = ''
    finishPlace = 0
    nitro.amount = 1
    nitro.active = false
    hud.setFinished(null)
    hud.setMenuVisible(true)
    setPaused(false)
    respawn(null, gridPose(PLAYER_SLOT))
    rivals.reset()
    fences.reset()
    resetProgress(playerProgress, observe(body, vehicle, playerView).s)
    heli.reset(playerProgress.value || 0)
    drone.reset()
    juice.stopMusic()
  }
  hud.onMenu(returnToMenu)
  startFromMenu = () => {
    if (race.phase === 'menu') startRace(false)
  }
  skipRaceIntro = () => skipIntro(race)
  hud.setMenuVisible(true)

  // Back on the road where the truck last had it, or just before a checkpoint it missed.
  function resetCar(reason) {
    if (race.phase === 'countdown') {
      respawn(reason, gridPose(PLAYER_SLOT, startPoint?.s))
      return
    }
    let s = roadS - 3
    if (race.phase === 'racing') {
      const gateS = pointAtT(GATES[race.nextGate].t).s
      const past = (roadS - gateS + TRACK_LENGTH) % TRACK_LENGTH
      if (past < TRACK_LENGTH / 2) s = gateS - 6
    }
    respawn(reason, freePose(rivals.list.map((r) => r.racer.me), s))
  }

  function respawn(reason, pose) {
    placeBody(body, vehicle, pose)
    hasLanded = false
    grounded = 0
    airTime = 0
    appliedSteer = 0
    upsideTime = 0
    stuckTime = 0
    rig.pace = 0
    rig.kmh = 0
    rig.accel = 0
    rig.fwd = 0
    rig.g = 0
    landCam.y = landCam.yV = landCam.pitch = landCam.pitchV = landCam.roll = landCam.rollV = 0
    landingImpact = 0
    axleInAir.fill(false)
    cameraSnap = true
    captureState(prevPos, prevQuat, prevVel)
    if (autoRace) {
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
    resetNote = reason
    resetNoteUntil = performance.now() + 2200
    hud.flash()
  }

  const forward = new THREE.Vector3()
  const hearDir = new THREE.Vector3()
  const camIdeal = new THREE.Vector3()
  const look = new THREE.Vector3()
  const up = new THREE.Vector3()
  const rig = {
    pace: 0,
    kmh: 0,
    accel: 0,
    dist: 8.8,
    distV: 0,
    pitch: 62 * Math.PI / 180,
    pitchV: 0,
    side: 0.7,
    sideV: 0,
    yaw: 0,
    yawV: 0,
    roll: 0,
    rollV: 0,
    sway: 0,
    swayV: 0,
    tilt: 0,
    tiltV: 0,
    ahead: 3.2,
    aheadV: 0,
    fov: 50,
    fovV: 0,
    fwd: 0,
    g: 0,
    surge: 0,
    surgeV: 0,
    orbitYaw: 0,
    orbitPitch: 0,
    orbitYawV: 0,
    orbitPitchV: 0,
    ax: 0,
    ay: 5,
    az: -12,
    avx: 0,
    avy: 0,
    avz: 0,
  }
  const tmpA = new THREE.Vector3()
  const tmpB = new THREE.Vector3()
  const freeCam = { on: false, yaw: 0, pitch: 0 }
  const freeEuler = new THREE.Euler(0, 0, 0, 'YXZ')
  armFreeCam = () => {
    freeEuler.setFromQuaternion(camera.quaternion, 'YXZ')
    freeCam.yaw = freeEuler.y
    freeCam.pitch = freeEuler.x
    freeCam.on = true
    renderer.domElement.requestPointerLock()
  }
  const placer = import.meta.env.DEV
    ? createPlacer(scene, camera, renderer.domElement, (on) => {
      placeMode = on
      setPaused(on, true)
      if (on) {
        if (document.pointerLockElement) document.exitPointerLock()
      } else {
        cameraSnap = true
      }
    })
    : null
  const fitView = () => {
    const { w, h } = photo?.frame() ?? { w: innerWidth, h: innerHeight }
    camera.aspect = w / h
    camera.updateProjectionMatrix()
    fitRenderer()
  }
  // What the game was doing when photo mode froze it.
  let beforePhoto = null
  photo = createPhotoMode({
    camera,
    canvas: renderer.domElement,
    trucks: [{ name: 'You', model }, ...rivals.list.map((r) => ({ name: r.spec.name, model: r.model }))],
    fit: fitView,
    showPanel: () => tuner.toggleStowed(),
    onActive(on) {
      keys.clear()
      tuner.setHint(on ? 'P to hide' : 'P to close')
      if (on) {
        placer?.close()
        beforePhoto = { paused, hudFree: document.body.classList.contains('hud-free') }
        setPaused(true, true)
      } else {
        setPaused(beforePhoto.paused, beforePhoto.hudFree)
        model.visible = true
        for (const r of rivals.list) r.model.visible = true
        cameraSnap = true
      }
    },
  })
  tuner.addTab('PHOTO', photo.page, photo.enter)
  closePanel = tuner.close
  stowPanel = tuner.toggleStowed
  let lookIdle = 1
  let draggingLook = false
  renderer.domElement.addEventListener('pointerdown', (event) => {
    if (placeMode || photo.on) return
    if (event.button !== 0) return
    draggingLook = true
    renderer.domElement.setPointerCapture(event.pointerId)
    if (document.pointerLockElement !== renderer.domElement) renderer.domElement.requestPointerLock()
  })
  window.addEventListener('pointerup', () => { draggingLook = false })
  window.addEventListener('pointermove', (event) => {
    if (placeMode || photo.on) return
    const locked = document.pointerLockElement === renderer.domElement
    if (!locked && !draggingLook) return
    if (freeCam.on) {
      freeCam.yaw -= event.movementX * 0.0022
      freeCam.pitch = clamp(freeCam.pitch - event.movementY * 0.0022, -1.45, 1.45)
      return
    }
    lookIdle = 0
    rig.orbitYaw = clamp(rig.orbitYaw - event.movementX * 0.0022, -2.4, 2.4)
    rig.orbitPitch = clamp(rig.orbitPitch - event.movementY * 0.0014, -0.32, 0.4)
  })

  function simulate(dt) {
    // Photo mode borrows the driving keys, so time rolled on there keeps the pedals it was frozen with.
    let input = photo.on ? { ...latestInput, reset: false } : readInput()
    const risingReset = input.reset && !resetHeld
    resetHeld = input.reset
    if (risingReset) resetCar('Reset')
    if (!autoRace) {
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
    if (playerView.dist < TRACK_HALF) roadS = playerView.s
    rivals.beforeStep()
    rivals.drive(dt, aiPhase, playerView)

    const before = body.translation()
    const rotation = body.rotation()
    const velocity = body.linvel()
    model.quaternion.set(rotation.x, rotation.y, rotation.z, rotation.w)

    const leftGround = grounded === 0
    if (autoRace) {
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
    appliedSteer = vehicle.steerAngle
    grounded = vehicle.grounded

    const fellFor = airTime
    airTime = grounded === 0 ? airTime + dt : 0
    if (!autoRace) {
      if (grounded === 0 && hasLanded && airTime > AIR.delay) {
        airControl(body, input.pitch, input.steer, dt)
        body.setGravityScale(AIR.gravity, true)
      } else {
        body.setGravityScale(1, true)
      }
      applyDrag(body, dt)
    }

    if (hasLanded && leftGround && grounded > 0 && velocity.y < -2.5) {
      const hit = -velocity.y
      landingImpact = Math.max(landingImpact, hit)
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
        const tank = autoRace ? playerRacer.tank : nitro
        tank.amount = Math.min(1, tank.amount + 0.2)
        if (autoRace) nitro.amount = tank.amount
        hud.callout('STUCK IT')
      }
    }
    if (hasLanded && airTime > JUMP_AIR) axleInAir.fill(true)
    for (let axle = 0; axle < 2; axle++) {
      const left = axle * 2
      if (!axleInAir[axle] || !(vehicle.wheelIsInContact(left) || vehicle.wheelIsInContact(left + 1))) continue
      axleInAir[axle] = false
      // The axle's own drop, not the truck's: the rear slaps down as the body pitches over the front.
      tmpA.set(0, 0, truck.corners[left].z).applyQuaternion(model.quaternion)
      const at = body.velocityAtPoint({ x: before.x + tmpA.x, y: before.y + tmpA.y, z: before.z + tmpA.z })
      if (at.y < -1.5) juice.landing(-at.y, axle === 1)
    }
    if (grounded > 0) hasLanded = true

    truckBodies.forEach((b, i) => {
      const v = b.linvel()
      preStepVel[i].x = v.x
      preStepVel[i].y = v.y
      preStepVel[i].z = v.z
    })
    fences.hit(truckBodies, dt, noteFenceBreak)
    world.step()
    detectBumps(dt)
    crowd.hit(truckBodies).forEach((n, who) => { if (n > 0) noteCrowdHit(n, who) })
    cones.hit(truckBodies)
    tick(race, dt)
    rivals.settle(dt, aiPhase, playerView, race.raceTime)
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
            finishPlace = 1 + rivals.finishedCount()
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
    const beached = grounded === 0 && race.phase !== 'countdown'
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

  function detectBumps(dt) {
    bumpClock += dt
    const touchingNow = new Set()
    forEachShellContact(world, truckBodies, (i, j) => {
      const key = i * truckBodies.length + j
      touchingNow.add(key)
      if (touchingPairs.has(key) || bumpClock - (lastBump.get(key) ?? -Infinity) < BUMP_REARM) return
      const a = preStepVel[i]
      const b = preStepVel[j]
      const closing = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
      if (closing < 1) return
      lastBump.set(key, bumpClock)
      const pa = truckBodies[i].translation()
      const pb = truckBodies[j].translation()
      juice.bump(closing, (pa.x + pb.x) / 2, (pa.z + pb.z) / 2, i === 0)
      if (i === 0) {
        const right = bodyRight()
        const side = (pb.x - pa.x) * right.x + (pb.z - pa.z) * right.z
        kickCam(clamp((closing - 1) / 8, 0, 1.25), Math.sign(side) || 1)
      }
    })
    touchingPairs = touchingNow
    detectObjectHits()
  }

  function noteFenceBreak(who, speed, x, z) {
    juice.bump(speed * 0.6, x, z, who === 0)
    if (who === 0) kickCam(clamp(speed / 30, 0.15, 0.8), Math.random() < 0.5 ? -1 : 1)
  }

  // Chase-cam thump shared by landings and hits. intensity is 0..1.25.
  // gain scales a landing's kick and its cap; hits stay at 1. A later hit
  // does not pull a landing that already exceeded the hit cap back down.
  function kickCam(intensity, rollSign, gain = 1) {
    if (!(intensity > 0)) return
    const yCap = 3.28125 * gain
    const pitchCap = 1.328125 * gain
    const rollCap = 0.9375 * gain
    const yNext = landCam.yV - intensity * 2.109375 * gain
    landCam.yV = Math.max(-Math.max(yCap, -landCam.yV), yNext)
    const pitchNext = landCam.pitchV + intensity * 0.8125 * gain
    landCam.pitchV = Math.min(Math.max(pitchCap, landCam.pitchV), pitchNext)
    const rollLimit = Math.max(rollCap, Math.abs(landCam.rollV))
    landCam.rollV = clamp(landCam.rollV + rollSign * intensity * 0.5625 * gain, -rollLimit, rollLimit)
  }

  function bodyRight() {
    const q = body.rotation()
    return {
      x: 1 - 2 * (q.y * q.y + q.z * q.z),
      z: 2 * (q.x * q.z - q.w * q.y),
    }
  }

  // Hull is the first collider. Shells only meet other trucks, so barriers,
  // rocks and walls show up here. Ground contacts point up and are ignored.
  function detectObjectHits() {
    const hull = body.collider(0)
    const pre = preStepVel[0]
    const post = body.linvel()
    const dvx = post.x - pre.x
    const dvz = post.z - pre.z
    const hitSpeed = Math.hypot(dvx, dvz)
    const touchingNow = new Set()
    let struck = false
    world.contactPairsWith(hull, (other) => {
      if (other.parent()?.handle === body.handle) return
      const handle = other.handle
      touchingNow.add(handle)
      if (struck || touchingObjects.has(handle)) return
      if (bumpClock - (lastObjectBump.get(handle) ?? -Infinity) < BUMP_REARM) return
      world.contactPair(hull, other, (manifold) => {
        if (struck || Math.abs(manifold.normal().y) > 0.55 || hitSpeed < 1.5) return
        struck = true
        lastObjectBump.set(handle, bumpClock)
        const right = bodyRight()
        const side = dvx * right.x + dvz * right.z
        kickCam(clamp((hitSpeed - 1.5) / 8, 0, 1.25), Math.sign(side) || 1)
      })
    })
    touchingObjects = touchingNow
  }

  const crash = {
    on: false,
    placed: false,
    t: 0,
    rest: 0,
    fatigue: 0,
    hits: [],
    who: 0,
    // Travel weight of the last frame: 0 on the live camera, 1 on the crash shot.
    w: 0,
    focus: { n: 0, x: 0, y: 0, z: 0, r: 0 },
    px: 0, py: 0, pz: 0,
    angle: 0, goal: 0, spin: 0, radius: 0, rise: 0,
    lx: 0, ly: 0, lz: 0,
    fov: 40,
  }

  function crashNeeded() {
    if (autoRace) return CRASH_HITS_AUTO
    return Math.round(CRASH_HITS + crash.fatigue * CRASH_FATIGUE_HITS)
  }

  // who is the truck's index in truckBodies; 0 is the player's.
  function noteCrowdHit(n, who) {
    if (crash.on || race.phase === 'countdown') return
    if (who > 0 && !autoRace) return
    const v = truckBodies[who].linvel()
    if (Math.hypot(v.x, v.z) < CRASH_MIN_SPEED) return
    // Keep counting through the rest period so a plow that spans the cooldown
    // can fire the moment rest expires, instead of feeling like a missed trigger.
    crash.hits.push({ t: bumpClock, n, who })
    while (crash.hits.length && bumpClock - crash.hits[0].t > CRASH_WINDOW) crash.hits.shift()
    if (crash.rest > 0) return
    let total = 0
    for (const h of crash.hits) if (h.who === who) total += h.n
    if (total < crashNeeded()) return
    if (who > 0 && camera.position.distanceTo(rivals.list[who - 1].model.position) > CRASH_RANGE_AUTO) return
    crash.who = who
    crash.on = true
    crash.placed = false
    // Start already inside the hold so the first frame is slow, not a full-speed tease.
    crash.t = CRASH_INTO
    crash.hits.length = 0
    crash.fatigue += 1
    setSlowmo(1)
  }

  function endCrash() {
    if (!crash.on) return
    crash.on = false
    crash.rest = CRASH_REST
    crash.hits.length = 0
    setSlowmo(0)
    document.body.classList.remove('crash-cam')
  }

  // Snaps into slow motion, holds, then eases back to full speed just before the cut home.
  function crashScale() {
    if (!crash.on) return 1
    const into = smooth01(crash.t / CRASH_INTO)
    const out = smooth01((CRASH_LENGTH - crash.t) / 0.8)
    return 1 - (1 - CRASH_SCALE) * Math.min(into, out)
  }

  // The shot sits on the same side of the bodies as the live camera, so the travel out is short
  // and the angle reads like the one you were just driving with, only closer and lifted.
  const crashBasePos = new THREE.Vector3()
  const crashBaseQuat = new THREE.Quaternion()
  const crashBaseLook = new THREE.Vector3()
  const crashPos = new THREE.Vector3()
  const crashLook = new THREE.Vector3()
  const crashQuat = new THREE.Quaternion()
  // The truck the shot is about: the player's, or the rival that did it in auto-race.
  const crashTruck = { pos: new THREE.Vector3(), vel: new THREE.Vector3(), fwd: new THREE.Vector3() }
  function aimCrashTruck() {
    const rival = crash.who > 0 ? rivals.list[crash.who - 1] : null
    crashTruck.pos.copy(rival ? rival.model.position : model.position)
    crashTruck.vel.copy(rival ? rival.body.linvel() : velocity)
    crashTruck.fwd.set(0, 0, 1).applyQuaternion((rival ?? { model }).model.quaternion)
  }
  const crashMid = new THREE.Vector3()
  function crashCenter(f) {
    crashMid.copy(crashTruck.pos)
    crashMid.y += 0.9
    return f.n ? crashMid.lerp(f, CRASH_BODY_WEIGHT) : crashMid
  }
  function placeCrashCam(f) {
    const { x: cx, y: cy, z: cz } = crashCenter(f)
    let ox = crashBasePos.x - cx
    let oz = crashBasePos.z - cz
    let len = Math.hypot(ox, oz)
    if (len < 1) {
      ox = -crashTruck.vel.x
      oz = -crashTruck.vel.z
      len = Math.hypot(ox, oz)
      if (len < 1) {
        ox = -crashTruck.fwd.x
        oz = -crashTruck.fwd.z
        len = Math.hypot(ox, oz) || 1
      }
    }
    crash.px = cx
    crash.py = cy
    crash.pz = cz
    crash.angle = Math.atan2(ox / len, oz / len)
    // Back and above the bodies: they fly the way the truck is going, so straight at a lens in front.
    crash.radius = clamp(9 + f.r * 0.8, 9, 13)
    crash.rise = 3 + Math.random() * 0.6
    // Gimbal around to the front: aim for a spot CRASH_FRONT_ANGLE off the truck's nose,
    // on the side the camera started on, so it swings past the flank instead of through the truck.
    let hx = crashTruck.vel.x
    let hz = crashTruck.vel.z
    let hl = Math.hypot(hx, hz)
    if (hl < 1) {
      hx = crashTruck.fwd.x
      hz = crashTruck.fwd.z
      hl = Math.hypot(hx, hz) || 1
    }
    hx /= hl
    hz /= hl
    const side = Math.sign(ox * hz - oz * hx) || 1
    const sx = hz * side
    const sz = -hx * side
    const ca = Math.cos(CRASH_FRONT_ANGLE)
    const sa = Math.sin(CRASH_FRONT_ANGLE)
    crash.goal = Math.atan2(hx * ca + sx * sa, hz * ca + sz * sa)
    const nose = Math.atan2(hx, hz)
    const off = Math.atan2(Math.sin(crash.angle - nose), Math.cos(crash.angle - nose))
    crash.angle = nose + clamp(off, -CRASH_START_ANGLE, CRASH_START_ANGLE)
    const swing = Math.atan2(Math.sin(crash.goal - crash.angle), Math.cos(crash.goal - crash.angle))
    crash.spin = Math.sign(swing) || 1
    crash.lx = crashBaseLook.x
    crash.ly = crashBaseLook.y
    crash.lz = crashBaseLook.z
    crash.fov = camera.fov
    crash.placed = true
  }

  function crashCam(dt) {
    // Whatever camera ran this frame (chase, heli, fps…) is where the move starts and ends.
    crashBasePos.copy(camera.position)
    crashBaseQuat.copy(camera.quaternion)
    const baseFov = camera.fov
    aimCrashTruck()
    const reach = Math.max(4, crashBasePos.distanceTo(crashTruck.pos))
    crashBaseLook.set(0, 0, -1).applyQuaternion(crashBaseQuat).multiplyScalar(reach).add(crashBasePos)

    const f = crowd.thrownFocus(crash.focus, crash.who)
    if (!crash.placed) placeCrashCam(f)
    const { x: tx, y: ty, z: tz } = crashCenter(f)
    const follow = 1 - Math.exp(-3 * dt)
    crash.px += (tx - crash.px) * follow
    crash.py += (ty - crash.py) * follow
    crash.pz += (tz - crash.pz) * follow
    const swing = Math.atan2(Math.sin(crash.goal - crash.angle), Math.cos(crash.goal - crash.angle))
    crash.angle += swing * (1 - Math.exp(-CRASH_SWING_RATE * dt))
    crash.radius = Math.max(8, crash.radius - 0.4 * dt)
    const x = crash.px + Math.sin(crash.angle) * crash.radius
    const z = crash.pz + Math.cos(crash.angle) * crash.radius
    crashPos.set(x, Math.max(crash.py - 0.4 + crash.rise, terrainHeight(x, z) + 1.2), z)
    const aim = 1 - Math.exp(-4 * dt)
    crash.lx += (tx - crash.lx) * aim
    crash.ly += (ty - crash.ly) * aim
    crash.lz += (tz - crash.lz) * aim
    crashLook.set(crash.lx, crash.ly, crash.lz)
    crash.fov += (40 - crash.fov) * (1 - Math.exp(-1.5 * dt))

    // Travel weight: 0 on the live camera, 1 on the crash shot.
    // Ease in-out (cubic) on both legs: slow off the live camera, fast through the middle, soft landing.
    const easeInOut = (u) => {
      const c = clamp(u, 0, 1)
      return c < 0.5 ? 4 * c * c * c : 1 - (-2 * c + 2) ** 3 / 2
    }
    const w = easeInOut((crash.t - CRASH_INTO) / CRASH_TRAVEL_IN) * easeInOut((CRASH_LENGTH - crash.t) / CRASH_TRAVEL_OUT)
    camera.position.lerpVectors(crashBasePos, crashPos, w)
    camera.position.y = Math.max(camera.position.y, terrainHeight(camera.position.x, camera.position.z) + 0.8)
    look.lerpVectors(crashBaseLook, crashLook, w)
    camera.up.set(0, 1, 0)
    camera.lookAt(look)
    camera.rotateZ(0.04 * Math.sign(crash.spin) * w)
    crashQuat.copy(camera.quaternion)
    camera.quaternion.copy(crashBaseQuat).slerp(crashQuat, w)
    camera.fov = baseFov + (crash.fov - baseFov) * w
    camera.updateProjectionMatrix()
    return w
  }

  // Physics runs at a fixed 60 Hz but the display may not, so visuals blend the
  // last two physics states instead of showing whichever step happened to land.
  const prevPos = new THREE.Vector3()
  const prevQuat = new THREE.Quaternion()
  const prevVel = new THREE.Vector3()
  const currPos = new THREE.Vector3()
  const currQuat = new THREE.Quaternion()
  const currVel = new THREE.Vector3()
  const velocity = new THREE.Vector3()
  const tireContacts = CORNERS.map((corner) => ({
    x: 0, y: 0, z: 0, grounded: false, paved: false, slip: 0, front: wheels[corner].front, color: [0, 0, 0],
  }))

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
    poseWheels(truck, vehicle, steerVisual, suspension)
  }


  let last = performance.now()
  let accumulator = 0
  let latestInput = readInput()

  // Planted in the crowd, ahead of the truck, for one drive-by. Position stays put.
  const spec = { on: false, x: 0, y: 2, z: 0, lx: 0, ly: 1, lz: 0, fov: 42, s: 0, passed: 0 }
  const topCam = { ready: false, yaw: 0, x: 0, y: 0, z: 0 }
  // FPS head: springs in the truck's frame (m along up / right / forward) kicked by the
  // truck's velocity changes, so the driver's head lags bumps, landings, braking and turns.
  const fpsHead = {
    ready: false, t: 0, vx: 0, vy: 0, vz: 0,
    y: 0, yV: 0, x: 0, xV: 0, z: 0, zV: 0, rumble: 0, rumbleX: 0, lastT: 0, ph1: 0, ph2: 0, ph3: 0, phX: 0, phX2: 0,
  }
  const fpsRight = new THREE.Vector3()
  const fpsUp = new THREE.Vector3()
  // Smoothed point the auto-race fps gaze tracks, and how much of the gaze it has (0..1).
  const fpsTrack = {
    ready: false, w: 0, target: null, at: new THREE.Vector3(), dir: new THREE.Vector3(),
    head: false, yaw: 0, yawV: 0, pitch: 0, pitchV: 0,
  }
  const fpsPick = {}
  let craftCamT = 0
  // Auto-race fps: turn `look` (the plain forward gaze from the camera) toward the nearest
  // rival ahead, weighted by how far off the nose it is, so the cut follows the battle.
  function trackTruckAhead(dt) {
    const { target: best, off: bestOff, weight: bestWeight } = pickTruckAhead(racers, racers[0], camera.position, forward, FPS_TRACK_MIN, fpsPick)
    const h = Math.min(dt, 0.1)
    if (best) {
      // Aim a little above the hull, at the cab. The aim point keeps up with the truck in a turn;
      // only a change of target slides across.
      tmpB.copy(best.model.position).addScaledVector(up, 1.1)
      const switched = fpsTrack.target !== best
      fpsTrack.target = best
      if (!fpsTrack.ready || fpsTrack.w < 0.02) fpsTrack.at.copy(tmpB)
      else fpsTrack.at.lerp(tmpB, 1 - Math.exp(-(switched ? FPS_TRACK_RATE : FPS_TRACK_AIM) * h))
      fpsTrack.ready = true
    }
    const plain = tmpA.copy(look).sub(camera.position).normalize()
    if (fpsTrack.ready) {
      const rate = FPS_TRACK_RATE * (1 + bestOff * 2.5)
      fpsTrack.w += ((best ? bestWeight : 0) - fpsTrack.w) * (1 - Math.exp(-rate * h))
      if (fpsTrack.w >= 0.001) {
        const at = fpsTrack.dir.copy(fpsTrack.at).sub(camera.position).normalize()
        plain.lerp(at, fpsTrack.w * fpsTrack.w * (3 - 2 * fpsTrack.w)).normalize()
      }
    }
    // `plain` is now where the eyes want to be. The head gets there on a spring, in the
    // truck's frame, so the turn has weight and a top speed.
    const wantYaw = Math.atan2(plain.dot(fpsRight), plain.dot(forward))
    const wantPitch = Math.asin(clamp(plain.dot(up), -1, 1))
    if (!fpsTrack.head) {
      fpsTrack.head = true
      fpsTrack.yaw = wantYaw
      fpsTrack.pitch = wantPitch
      fpsTrack.yawV = fpsTrack.pitchV = 0
    } else if (h > 0) {
      ;[fpsTrack.yaw, fpsTrack.yawV] = damp(fpsTrack.yaw, fpsTrack.yawV, wantYaw, FPS_HEAD_OMEGA, FPS_HEAD_ZETA, h)
      ;[fpsTrack.pitch, fpsTrack.pitchV] = damp(fpsTrack.pitch, fpsTrack.pitchV, wantPitch, FPS_HEAD_OMEGA, FPS_HEAD_ZETA, h)
      fpsTrack.yawV = clamp(fpsTrack.yawV, -FPS_HEAD_MAX_RATE, FPS_HEAD_MAX_RATE)
      fpsTrack.pitchV = clamp(fpsTrack.pitchV, -FPS_HEAD_MAX_RATE * 0.6, FPS_HEAD_MAX_RATE * 0.6)
    }
    const cp = Math.cos(fpsTrack.pitch)
    plain
      .copy(forward).multiplyScalar(Math.cos(fpsTrack.yaw) * cp)
      .addScaledVector(fpsRight, Math.sin(fpsTrack.yaw) * cp)
      .addScaledVector(up, Math.sin(fpsTrack.pitch))
    look.copy(camera.position).addScaledVector(plain, 20)
  }
  function plantSpectator() {
    const s = playerView.s || 0
    const speed = Math.max(8, Math.hypot(velocity.x, velocity.z))
    const ahead = clamp(speed * 1.35, 22, 58)
    const near = []
    for (const spot of crowd.spots) {
      const hit = nearestOnTrack(spot.x, spot.z)
      if (hit.dist < 4.2 || hit.dist > 14) continue
      const gap = ((hit.s - s) % TRACK_LENGTH + TRACK_LENGTH) % TRACK_LENGTH
      if (gap < 16 || gap > 78) continue
      near.push({ x: spot.x, z: spot.z, dist: hit.dist, gap, side: Math.sign(hit.lateral) || 1, bin: Math.floor(hit.s / 10) })
    }
    // Front rank only: the people closest to the road in each short stretch.
    const frontDist = new Map()
    for (const c of near) {
      const key = `${c.side}:${c.bin}`
      const prev = frontDist.get(key)
      if (prev == null || c.dist < prev) frontDist.set(key, c.dist)
    }
    let best = null
    let bestScore = Infinity
    for (const c of near) {
      // Neighboring slices too, so a person just behind the lip isn't treated as front row.
      let lip = c.dist
      for (let b = c.bin - 1; b <= c.bin + 1; b++) {
        const d = frontDist.get(`${c.side}:${b}`)
        if (d != null && d < lip) lip = d
      }
      if (c.dist > lip + 0.4) continue
      const score = Math.abs(c.gap - ahead) + (c.dist - lip) * 3
      if (score < bestScore) {
        bestScore = score
        best = c
      }
    }
    let x
    let z
    if (best) {
      x = best.x
      z = best.z
    } else {
      const road = pointAtS(s + ahead)
      const side = Math.random() < 0.5 ? 1 : -1
      x = road.x + road.fz * side * 5.2
      z = road.z - road.fx * side * 5.2
    }
    const stand = nearestOnTrack(x, z)
    const side = Math.sign(stand.lateral) || 1
    // Closest person to the road nearby. The lens stands in front of that rank.
    let lip = stand.dist
    for (const spot of crowd.spots) {
      const dx = spot.x - x
      const dz = spot.z - z
      if (dx * dx + dz * dz > 64) continue
      const hit = nearestOnTrack(spot.x, spot.z)
      if ((Math.sign(hit.lateral) || 1) !== side) continue
      if (hit.dist < lip) lip = hit.dist
    }
    const dist = Math.max(3.8, lip - 1.35)
    x = stand.x + stand.fz * side * dist
    z = stand.z - stand.fx * side * dist
    spec.x = x
    spec.z = z
    spec.y = terrainHeight(x, z) + 1.62
    spec.lx = model.position.x
    spec.ly = model.position.y + 0.9
    spec.lz = model.position.z
    spec.fov = 42
    spec.s = nearestOnTrack(x, z).s
    spec.passed = 0
    spec.on = true
  }

  function frame(now) {
    const dt = Math.min((now - last) / 1000, 0.05)
    last = now
    // Photo mode can let the frozen world run for a frame: exactly one physics step.
    const photoStep = photo.takeStep(keys)
    if (photoStep) paused = false
    const timeScale = paused ? 0 : crashScale()
    // World time. Cameras and the HUD stay on the real clock.
    const simDt = photoStep ? 1 / 60 + 1e-6 : dt * timeScale
    if (!paused) {
      if (crash.on) {
        crash.t += dt
        setSlowmo((1 - timeScale) / (1 - CRASH_SCALE))
        if (crash.t >= CRASH_LENGTH) endCrash()
      } else {
        crash.rest = Math.max(0, crash.rest - simDt)
        crash.fatigue = Math.max(0, crash.fatigue - simDt / CRASH_DRAIN)
      }
    }
    if (!paused) {
      accumulator += simDt
      let steps = 0
      while (accumulator >= 1 / 60 && steps < 4) {
        captureState(prevPos, prevQuat, prevVel)
        try {
          latestInput = simulate(1 / 60)
        } catch (error) {
          hud.setStatus(error.message || String(error))
          endCrash()
          accumulator = 0
          break
        }
        accumulator -= 1 / 60
        steps++
      }
      if (steps === 4) accumulator = Math.min(accumulator, 1 / 60)
    } else {
      accumulator = 0
    }
    startBarriers.sync()
    cones.sync()
    fences.sync()
    const alpha = clamp(accumulator * 60, 0, 1)
    syncVisuals(appliedSteer, alpha)
    rivals.sync(alpha, simDt, juice)
    driverHeads.forEach((head, i) => head.update(simDt, racers[i], racers))
    crowd.update(simDt, model.position.x, model.position.z, paused || hud.isMuted())
    beachfront.update(simDt)
    rings.update(simDt)
    forward.set(0, 0, 1).applyQuaternion(model.quaternion)
    nitroVisual = truck.flame.update(!paused && nitro.active, paused ? dt : simDt, paused ? null : {
      throttle: latestInput.throttle,
      speed: Math.max(0, forward.dot(velocity)),
    })
    if (truck.flame.bang) juice.crackle(model.position.x, model.position.z, truck.flame.bang, truck.flame.tip)
    if (truck.flame.soot > 0) {
      juice.exhaust(simDt, truck.flame.pipes, truck.flame.sootEmit, truck.flame.soot, velocity, forward)
    }
    truck.lamps.update(vehicle.braking, vehicle.reversing, dt)
    const kmh = Math.abs(forward.dot(velocity)) * 3.6
    const lateral = forward.z * velocity.x - forward.x * velocity.z
    CORNERS.forEach((corner, i) => {
      const spec = wheels[corner]
      const contact = tireContacts[i]
      spec.wheel.getWorldPosition(tmpA)
      contact.x = tmpA.x
      contact.y = tmpA.y - spec.radius
      contact.z = tmpA.z
      contact.grounded = vehicle.wheelIsInContact(i)
      contact.slip = vehicle.wheelSlip(i)
      contact.paved = onPavement(contact.x, contact.y, contact.z)
      groundColorAt(contact.x, contact.z, contact.color)
    })
    juice.rotorWash(simDt, heli)
    camera.getWorldDirection(hearDir)
    const replayHear = autoRace && !placeMode && !document.body.classList.contains('hud-free')
      && (race.phase === 'racing' || race.phase === 'finished')
    juice.update(paused ? dt : simDt, {
      paused,
      wheels: tireContacts,
      velocity,
      impact: landingImpact,
      position: model.position,
      speed: paused ? 0 : forward.dot(velocity),
      slip: paused ? 0 : clamp(Math.abs(lateral) / 10, 0, 1),
      airborne: grounded === 0,
      heading: forward,
      throttle: paused ? 0 : latestInput.throttle,
      handbrake: paused ? false : latestInput.handbrake,
      nitro: paused ? 0 : nitroVisual,
      rivals: rivals.list,
      spatial: replayHear,
      listen: { x: camera.position.x, z: camera.position.z, fx: hearDir.x, fz: hearDir.z },
    })
    landingImpact = 0
    hud.setNitro(nitro.amount, nitro.active)
    hud.setSpeed(kmh)
    hud.setBars(suspension)

    // Villa flight, then one grid overview, then countdown shots on 3/2. The last second eases into the chase cam.
    const counting = race.phase === 'countdown' && cine.armed
    let introBlend = null
    if (counting && race.intro > 0) {
      // The race clock moves in physics steps. Run the flight on frame time and lean it
      // toward that clock, so it stays smooth and still ends on the cut.
      cine.introT += simDt
      cine.introT += (MAP_INTRO - race.intro - cine.introT) * Math.min(1, simDt * 3)
      introBlend = mapIntroBlend(MAP_INTRO - cine.introT)
    }
    const cineShot = counting && !introBlend ? Math.max(1, Math.ceil(race.countdown)) : 0
    if (counting && cineShot === 1 && cine.shot !== 1) {
      cine.shot = 1
      cameraSnap = true
    } else if (!counting) {
      cine.armed = false
      cine.shot = 0
    }

    {
      let pack = null
      const pole = introBlend ? poleSubject(rivals.list) : null
      if (pole) pack = pole
      else if (counting && cineShot >= 2) {
        let px = model.position.x
        let py = model.position.y
        let pz = model.position.z
        let n = 1
        for (const r of rivals.list) {
          px += r.model.position.x
          py += r.model.position.y
          pz += r.model.position.z
          n++
        }
        pack = { x: px / n, y: py / n, z: pz / n }
      }
      balloons.update(simDt)
      plane.update(simDt)
      jetskis.update(simDt)
      seagulls.update(simDt, {
        listenX: camera.position.x,
        listenZ: camera.position.z,
        silent: hud.isMuted(),
      })
      flag.update(simDt)
      advanceWind(simDt)
      water.advance(simDt)
      heli.update(paused ? dt : simDt, {
        paused,
        silent: hud.isMuted(),
        follow: race.phase === 'racing' || race.phase === 'countdown' || race.phase === 'finished',
        racing: race.phase === 'racing',
        progress: playerProgress.value,
        racers,
        speed: Math.hypot(velocity.x, velocity.z),
        s: playerView.s,
        carX: model.position.x,
        carY: model.position.y,
        carZ: model.position.z,
        listenX: camera.position.x,
        listenZ: camera.position.z,
        cineShot: introBlend ? 5 : cineShot,
        cineU: introBlend ? clamp(1 - race.intro / MAP_INTRO, 0, 1) : cineShot ? clamp(cineShot - race.countdown, 0, 1) : 0,
        cineTime: cineClock(race),
        pack,
        yaw: Math.atan2(forward.x, forward.z),
      })
    }

    const hudFree = document.body.classList.contains('hud-free')
    const targetYaw = Math.atan2(forward.x, forward.z)
    if (placeMode) {
      placer.update(dt, keys)
    } else if (photo.on) {
      photo.update(dt, keys)
    } else if (hudFree) {
      if (!freeCam.on) armFreeCam()
      freeEuler.set(freeCam.pitch, freeCam.yaw, 0)
      camera.quaternion.setFromEuler(freeEuler)
      camera.up.set(0, 1, 0)
      const boost = keys.has('ShiftLeft') || keys.has('ShiftRight')
      const speed = (boost ? 55 : 18) * dt
      tmpA.set(0, 0, -1).applyQuaternion(camera.quaternion)
      tmpB.set(1, 0, 0).applyQuaternion(camera.quaternion)
      if (keys.has('KeyW')) camera.position.addScaledVector(tmpA, speed)
      if (keys.has('KeyS')) camera.position.addScaledVector(tmpA, -speed)
      if (keys.has('KeyD')) camera.position.addScaledVector(tmpB, speed)
      if (keys.has('KeyA')) camera.position.addScaledVector(tmpB, -speed)
      if (keys.has('KeyE') || keys.has('Space')) camera.position.y += speed
      if (keys.has('KeyQ') || keys.has('ControlLeft')) camera.position.y -= speed
      camera.fov = 60
      camera.updateProjectionMatrix()
    } else {
      if (freeCam.on) {
        freeCam.on = false
        cameraSnap = true
        if (document.pointerLockElement === renderer.domElement) document.exitPointerLock()
      }
      if (cameraSnap) {
        rig.pace = kmh
        rig.kmh = kmh
        rig.accel = 0
        rig.fwd = forward.dot(velocity)
        rig.g = 0
      }
      rig.pace += (kmh - rig.pace) * (1 - Math.exp(-4.2 * dt))
      rig.kmh = kmh
      const speed01 = clamp(rig.pace / 108, 0, 1)
      if (!autoRace) cameraHigh = PLAY_CAMS[playCam] !== 'close'
      const high = cameraHigh
      const gas = paused ? 0 : latestInput.throttle
      const brakePedal = paused ? 0 : latestInput.brake
      const fwdNow = forward.dot(velocity)
      const gNow = clamp((fwdNow - rig.fwd) / Math.max(dt, 1 / 120), -18, 18)
      rig.fwd = fwdNow
      // No dolly until the truck is actually moving, so a held pedal at a stop stays still.
      const moving = clamp((Math.abs(fwdNow) - 1.4) / 7, 0, 1)
      if (!cameraSnap) rig.g += (gNow * moving - rig.g) * (1 - Math.exp(-5.5 * dt))
      const surgePush = clamp((gas - brakePedal) * 0.35 * moving + rig.g / 10, -1, 1)
      const accelPush = Math.max(surgePush, 0)
      const surgeT = accelPush * (high ? 4.75 : 2.25) + Math.min(surgePush, 0) * (high ? 1.06 : 0.69)
      const lift = hasLanded && grounded === 0 ? 1 : 0

      const distT = Math.max(
        high ? 6.5 : 3.05,
        (high ? 8.8 : 4.2) + speed01 * (high ? 5.5 : 5) + accelPush * (high ? 4.25 : 2.25) + Math.min(surgePush, 0) * (high ? 0.63 : 0.5) + lift * (high ? 0.3 : 0.7),
      )
      // Acceleration flattens the boom a few degrees and looks further down the road.
      const pitchT = ((high ? 62 : 10) + speed01 * (high ? -4 : 5) + accelPush * -3 + lift * 1.4) * Math.PI / 180
      const hang = clamp(-lateral / 9, -1, 1) * ((high ? 0.35 : 0.75) + speed01 * (high ? 0.35 : 1.25))
      const sideT = (high ? 2.4 : 1.7) + speed01 * (high ? 0.15 : 0.1) + hang
      const aheadT = (high ? 3.2 : 2) + speed01 * (high ? 6.5 : 5) + accelPush * (high ? 4.5 : 2) + lift * 0.3
      const fovKick = clamp(rig.g * 0.6, -10, 10)
      const fovT = (high ? 50 : 54) + speed01 * (high ? 7 : 12) + accelPush * (high ? 7 : 3.5) + lift * 1.5 + nitroVisual * (high ? 7 : 9) + fovKick
      const turnRate = body.angvel().y
      up.set(0, 1, 0).applyQuaternion(model.quaternion)
      const chassisLean = clamp(up.x * Math.cos(rig.yaw) - up.z * Math.sin(rig.yaw), -0.85, 0.85)
      const lean = clamp(
        clamp(turnRate / 1.25, -1, 1) * 0.55
        + clamp(lateral / 8.5, -1, 1) * 0.35
        + clamp(appliedSteer / 0.36, -1, 1) * 0.22,
        -1,
        1,
      )
      const rollT = 0.75 * clamp(lean * (high ? 0.28 : 0.36) + chassisLean * (high ? 0.16 : 0.1), high ? -0.36 : -0.42, high ? 0.36 : 0.42)
      // Outside of the turn, and a bank with it. The wheel leads; yaw rate fills in
      // once the truck actually rotates. Each has its own spring so a held steer
      // eases in and straightening eases back out, instead of sticking to the chassis.
      const steerIn = paused ? 0 : latestInput.steer
      const yawIn = paused ? 0 : clamp(-turnRate / 1.2, -1, 1)
      const steerFeel = clamp(steerIn * 0.78 + yawIn * 0.22, -1, 1)
      const drive = moving * (0.45 + 0.55 * speed01)
      const tiltT = -steerFeel * (high ? 0.12705 : 0.1694) * drive
      // Sway hangs off the bank, like a weight on the end of a boom: the tilt leads,
      // and the camera's mass swings out after it on its own softer spring (below),
      // so the shift trails the roll by a beat and settles with a slight overshoot.
      const swayPerTilt = high ? -3.025 / 0.12705 : -1.8755 / 0.1694
      const swayT = tiltT * swayPerTilt
      const anchorGap = Math.hypot(rig.ax - model.position.x, rig.az - model.position.z)

      if (cameraSnap || anchorGap > 8) {
        rig.dist = distT
        rig.distV = 0
        rig.pitch = pitchT
        rig.pitchV = 0
        rig.side = sideT
        rig.sideV = 0
        rig.yaw = targetYaw
        rig.yawV = 0
        rig.roll = rollT
        rig.rollV = 0
        rig.sway = swayT
        rig.swayV = 0
        rig.tilt = tiltT
        rig.tiltV = 0
        rig.ahead = aheadT
        rig.aheadV = 0
        rig.fov = fovT
        rig.fovV = 0
        rig.surge = surgeT
        rig.surgeV = 0
        rig.orbitYaw = 0
        rig.orbitPitch = 0
        rig.orbitYawV = 0
        rig.orbitPitchV = 0
        lookIdle = 1
        rig.ax = model.position.x
        rig.ay = model.position.y
        rig.az = model.position.z
        rig.avx = velocity.x
        rig.avy = velocity.y
        rig.avz = velocity.z
        landCam.y = landCam.yV = landCam.pitch = landCam.pitchV = landCam.roll = landCam.rollV = 0
        cameraSnap = false
      } else {
        const yawErr = Math.atan2(Math.sin(targetYaw - rig.yaw), Math.cos(targetYaw - rig.yaw))
        ;[rig.dist, rig.distV] = damp(rig.dist, rig.distV, distT, 3.6, 0.78, dt)
        ;[rig.pitch, rig.pitchV] = damp(rig.pitch, rig.pitchV, pitchT, 4.4, 0.78, dt)
        ;[rig.side, rig.sideV] = damp(rig.side, rig.sideV, sideT, 3.8, 0.66, dt)
        // Heading eases onto the truck instead of snapping around with it.
        ;[rig.yaw, rig.yawV] = damp(rig.yaw, rig.yawV, rig.yaw + yawErr, high ? 3.4 : 4.05, 0.78, dt)
        rig.yaw = Math.atan2(Math.sin(rig.yaw), Math.cos(rig.yaw))
        ;[rig.roll, rig.rollV] = damp(rig.roll, rig.rollV, rollT, 6.2, 0.52, dt)
        ;[rig.tilt, rig.tiltV] = damp(rig.tilt, rig.tiltV, tiltT, 4.4, 0.84, dt)
        // Chases the tilt as it is right now, not its target, so it always follows the roll.
        ;[rig.sway, rig.swayV] = damp(rig.sway, rig.swayV, rig.tilt * swayPerTilt, high ? 2.5 : 2.8, 0.7, dt)
        ;[rig.ahead, rig.aheadV] = damp(rig.ahead, rig.aheadV, aheadT, 2.7, 0.76, dt)
        ;[rig.fov, rig.fovV] = damp(rig.fov, rig.fovV, fovT, 3.2, 0.8, dt)
        ;[rig.surge, rig.surgeV] = damp(rig.surge, rig.surgeV, surgeT, 4.0, 0.78, dt)
        // A little of the truck's speed is left out of the lead, so the rig sits a beat behind even in a steady run, then catches when the line settles.
        const tail = high ? 0.86 : 0.9
        ;[rig.ax, rig.avx] = dampFollow(rig.ax, rig.avx, model.position.x, velocity.x * tail, high ? 3.6 : 4.9, high ? 0.74 : 0.76, dt)
        ;[rig.ay, rig.avy] = dampFollow(rig.ay, rig.avy, model.position.y, velocity.y, high ? 3.3 : 4.6, high ? 0.54 : 0.62, dt)
        ;[rig.az, rig.avz] = dampFollow(rig.az, rig.avz, model.position.z, velocity.z * tail, high ? 3.6 : 4.9, high ? 0.74 : 0.76, dt)
        ;[landCam.y, landCam.yV] = damp(landCam.y, landCam.yV, 0, 11.2, 0.36, dt)
        ;[landCam.pitch, landCam.pitchV] = damp(landCam.pitch, landCam.pitchV, 0, 11.2, 0.36, dt)
        ;[landCam.roll, landCam.rollV] = damp(landCam.roll, landCam.rollV, 0, 11.2, 0.36, dt)
      }

      lookIdle = Math.min(2, lookIdle + dt)
      if (lookIdle > 0.4) {
        ;[rig.orbitYaw, rig.orbitYawV] = damp(rig.orbitYaw, rig.orbitYawV, 0, 2.2, 0.95, dt)
        ;[rig.orbitPitch, rig.orbitPitchV] = damp(rig.orbitPitch, rig.orbitPitchV, 0, 2.2, 0.95, dt)
      }
      const orbit = clamp(Math.abs(rig.orbitYaw) / 0.9, 0, 1)
      const yaw = rig.yaw + rig.orbitYaw
      const pitch = clamp(rig.pitch + rig.orbitPitch, 0.18, 1.28)
      const back = Math.cos(pitch) * rig.dist
      const rise = Math.sin(pitch) * rig.dist
      const trail = back + rig.surge * (1 - orbit * 0.65)
      const side = (rig.side + rig.sway) * (1 - orbit * 0.85)
      camIdeal.set(
        rig.ax - Math.sin(yaw) * trail - Math.cos(yaw) * side,
        rig.ay + rise,
        rig.az - Math.cos(yaw) * trail + Math.sin(yaw) * side,
      )
      camera.position.copy(camIdeal)
      // Same angle on both cameras: the rig drops, nods down a little, then springs back up.
      const thump = landCam.y * rig.dist
      camera.position.y += thump

      const lookAhead = rig.ahead * (1 - orbit)
      const viewRoll = rig.roll + landCam.roll + rig.tilt * (1 - orbit)
      look.set(
        model.position.x + Math.sin(rig.yaw) * lookAhead,
        model.position.y + (high ? 0.2 : 1.1) + thump - landCam.pitch * rig.dist,
        model.position.z + Math.cos(rig.yaw) * lookAhead,
      )
      camera.up.set(0, 1, 0)
      tmpA.subVectors(look, camera.position)
      if (tmpA.lengthSq() > 1e-6) {
        tmpA.normalize()
        tmpB.set(0, 1, 0).cross(tmpA)
        if (tmpB.lengthSq() > 1e-6) {
          tmpB.normalize()
          up.crossVectors(tmpA, tmpB).multiplyScalar(Math.cos(viewRoll)).addScaledVector(tmpB, Math.sin(viewRoll))
          camera.up.copy(up)
        }
      }
      camera.lookAt(look)
      camera.fov = rig.fov
      camera.updateProjectionMatrix()

      // Last second only: a short dolly-in that has finished by GO, so the race starts on the real chase cam.
      if (counting && cineShot === 1) {
        const pull = smooth01(clamp(race.countdown, 0, 1))
        if (pull > 0.001) {
          tmpA.subVectors(camera.position, look)
          const len = tmpA.length()
          if (len > 0.25) {
            camera.position.copy(look).addScaledVector(tmpA, 1 + (rig.dist * 0.13 * pull) / len)
            camera.lookAt(look)
            camera.fov = rig.fov + pull * 3.4
            camera.updateProjectionMatrix()
          }
        }
      }

      if (introBlend || (counting && cineShot >= 2)) {
        let px = model.position.x
        let py = model.position.y
        let pz = model.position.z
        let n = 1
        for (const r of rivals.list) {
          px += r.model.position.x
          py += r.model.position.y
          pz += r.model.position.z
          n++
        }
        const pack = { x: px / n, y: py / n, z: pz / n }
        const pole = introBlend ? poleSubject(rivals.list) : null
        const view = introBlend ? null : countdownShot(race.countdown)
        const u = introBlend ? introBlend.u : view.u
        const shotId = introBlend ? 11 : view.shot
        const target = introBlend && pole
          ? mapIntroShot(u, pole)
          : startCineShot(view ? view.shot : 4, u, pack, targetYaw, model.position)
        const clearance = target.clearance ?? 3.2
        const floorY = terrainHeight(target.x, target.z) + clearance
        target.y = Math.max(target.y, floorY)
        // The flight is already a smooth curve. Springs would only trail behind it.
        if (introBlend || cine.shot !== shotId) {
          cine.x = target.x
          cine.y = target.y
          cine.z = target.z
          cine.lx = target.lx
          cine.ly = target.ly
          cine.lz = target.lz
          cine.fov = target.fov
          cine.roll = target.roll
          cine.tilt = target.tilt
          cine.vx = cine.vy = cine.vz = 0
          cine.lvx = cine.lvy = cine.lvz = 0
          cine.fovV = 0
          cine.rollV = 0
          cine.tiltV = 0
          cine.shot = shotId
        } else {
          const glide = 5.2
          const lookGlide = 5.8
          ;[cine.x, cine.vx] = damp(cine.x, cine.vx, target.x, glide, 0.92, dt)
          ;[cine.y, cine.vy] = damp(cine.y, cine.vy, target.y, glide, 0.92, dt)
          ;[cine.z, cine.vz] = damp(cine.z, cine.vz, target.z, glide, 0.92, dt)
          ;[cine.lx, cine.lvx] = damp(cine.lx, cine.lvx, target.lx, lookGlide, 0.9, dt)
          ;[cine.ly, cine.lvy] = damp(cine.ly, cine.lvy, target.ly, lookGlide, 0.9, dt)
          ;[cine.lz, cine.lvz] = damp(cine.lz, cine.lvz, target.lz, lookGlide, 0.9, dt)
          ;[cine.fov, cine.fovV] = damp(cine.fov, cine.fovV, target.fov, 4.4, 0.9, dt)
          ;[cine.roll, cine.rollV] = damp(cine.roll, cine.rollV, target.roll, 3.6, 0.95, dt)
          ;[cine.tilt, cine.tiltV] = damp(cine.tilt, cine.tiltV, target.tilt, 4.6, 0.95, dt)
        }
        cine.y = Math.max(cine.y, terrainHeight(cine.x, cine.z) + clearance)
        camera.position.set(cine.x, cine.y, cine.z)
        look.set(cine.lx, cine.ly, cine.lz)
        camera.up.set(0, 1, 0)
        tmpA.subVectors(look, camera.position)
        if (tmpA.lengthSq() > 1e-6) {
          tmpA.normalize()
          tmpB.set(0, 1, 0).cross(tmpA)
          if (tmpB.lengthSq() > 1e-6) {
            tmpB.normalize()
            up.crossVectors(tmpA, tmpB).multiplyScalar(Math.cos(cine.roll)).addScaledVector(tmpB, Math.sin(cine.roll))
            camera.up.copy(up)
          }
        }
        camera.lookAt(look)
        camera.rotateX(cine.tilt)
        camera.fov = cine.fov
        camera.updateProjectionMatrix()
      }
    }

    drone.update(paused ? dt : simDt, {
      paused,
      live: (race.phase === 'racing' || race.phase === 'finished') && !counting,
      carX: model.position.x,
      carY: model.position.y,
      carZ: model.position.z,
      velX: velocity.x,
      velY: velocity.y,
      velZ: velocity.z,
      yaw: Math.atan2(forward.x, forward.z),
    })

    // Auto-race cuts the chase cam with the helicopter and the drone. The craft
    // the lens sits on is hidden so its body doesn't fill the frame.
    const replayLive = autoRace && !placeMode && !hudFree && !counting
      && (race.phase === 'racing' || race.phase === 'finished')
    // The crash shot leaves from the live camera and returns to it, so no cut while it runs.
    if (replayLive && !paused && !crash.on) {
      replayCamT += dt
      let due = replayCamT >= REPLAY_HOLD
      if (!due && REPLAY_CAMS[replayCam] === 'crowd' && spec.on) {
        let ds = spec.s - (playerView.s || 0)
        ds = ((ds % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH
        if (ds > TRACK_LENGTH / 2) ds -= TRACK_LENGTH
        if (ds < 0) spec.passed += dt
        if (spec.passed >= REPLAY_AFTER_PASS) due = true
      }
      if (due) {
        replayCamT = 0
        replayCam = (replayCam + 1) % REPLAY_CAMS.length
      }
    }
    const replayMode = replayLive ? REPLAY_CAMS[replayCam] : 'game'
    const playMode = PLAY_CAMS[playCam]
    const cineCam = !!(introBlend || (counting && cineShot >= 2))
    const playView = !replayLive && !placeMode && !hudFree && !cineCam ? playMode : null
    // Head shake runs every frame off the truck's motion. The fps cam rides it in full;
    // the heli and drone replay cams borrow its angles, scaled down.
    fpsUp.set(0, 1, 0).applyQuaternion(model.quaternion)
    fpsRight.crossVectors(forward, fpsUp).normalize()
    if (!fpsHead.ready) {
      fpsHead.vx = velocity.x
      fpsHead.vy = velocity.y
      fpsHead.vz = velocity.z
      fpsHead.y = fpsHead.yV = fpsHead.x = fpsHead.xV = fpsHead.z = fpsHead.zV = 0
      fpsHead.ready = true
    }
    if (!paused && dt > 0) {
      // This frame's change in truck velocity, in the truck's frame. The head is
      // pushed the other way (down on a landing, forward under braking, outward in a turn).
      tmpA.set(velocity.x - fpsHead.vx, velocity.y - fpsHead.vy, velocity.z - fpsHead.vz)
      fpsHead.vx = velocity.x
      fpsHead.vy = velocity.y
      fpsHead.vz = velocity.z
      fpsHead.yV -= clamp(tmpA.dot(fpsUp), -8, 8) * FPS_BOB_KICK
      fpsHead.xV -= clamp(tmpA.dot(fpsRight), -8, 8) * FPS_BOB_KICK * 0.6
      fpsHead.zV -= clamp(tmpA.dot(forward), -8, 8) * FPS_BOB_KICK * 0.5
      const h = Math.min(dt, 1 / 30)
      ;[fpsHead.y, fpsHead.yV] = damp(fpsHead.y, fpsHead.yV, 0, 6.75, 0.45, h)
      ;[fpsHead.x, fpsHead.xV] = damp(fpsHead.x, fpsHead.xV, 0, 5.25, 0.6, h)
      ;[fpsHead.z, fpsHead.zV] = damp(fpsHead.z, fpsHead.zV, 0, 5.25, 0.6, h)
      fpsHead.y = clamp(fpsHead.y, -0.21, 0.15)
      fpsHead.x = clamp(fpsHead.x, -0.12, 0.12)
      fpsHead.z = clamp(fpsHead.z, -0.12, 0.12)
      fpsHead.t += dt
    }
    {
      // Road rumble: small, faster with speed, gone in the air.
      const pace = grounded > 0 ? clamp(kmh / 110, 0, 1) : 0
      // Phases advance by frequency × time step, so a change of speed bends the wave instead of
      // jumping it. Uneven frequencies keep it from repeating; the fast one is only a trace.
      const step = Math.max(0, fpsHead.t - fpsHead.lastT) * FPS_RUMBLE_RATE
      fpsHead.lastT = fpsHead.t
      fpsHead.ph1 += step * (10.5 + pace * 12)
      fpsHead.ph2 += step * 6.3
      fpsHead.ph3 += step * 23.8
      fpsHead.phX += step * 7
      fpsHead.phX2 += step * 4.1
      fpsHead.rumble = (Math.sin(fpsHead.ph1) * 0.5 + Math.sin(fpsHead.ph2 + 1.9) * 0.35 + Math.sin(fpsHead.ph3 + 1.3) * 0.15) * FPS_RUMBLE * pace
      fpsHead.rumbleX = (Math.sin(fpsHead.phX + 0.7) * 0.65 + Math.sin(fpsHead.phX2 + 2.4) * 0.35) * FPS_RUMBLE * 0.5 * pace
    }
    heli.root.visible = replayMode !== 'heli'
    // Every fps cut starts from a plain forward gaze and eases onto the truck ahead.
    if (replayMode !== 'fps') {
      fpsTrack.ready = false
      fpsTrack.w = 0
      fpsTrack.target = null
      fpsTrack.head = false
    }
    if (replayMode === 'drone') drone.root.visible = false
    if (driverActor) driverActor.visible = replayMode !== 'fps' && playView !== 'fps'
    if (replayMode === 'heli' || replayMode === 'drone') {
      spec.on = false
      const craft = replayMode === 'heli' ? heli.root : drone.root
      const lead = clamp(Math.hypot(velocity.x, velocity.z) * 0.28, 2.5, 14)
      look.set(
        model.position.x + forward.x * lead,
        model.position.y + 1.15,
        model.position.z + forward.z * lead,
      )
      camera.position.copy(craft.position)
      camera.up.set(0, 1, 0)
      camera.lookAt(look)
      if (!paused) craftCamT += dt
      const t = craftCamT
      const buzz = replayMode === 'drone'
      // Only a slow operator drift. The fast jitter and the borrowed driver head shake are gone:
      // these are steady aerial shots, and the shake stays in the fps cam.
      const amp = 1.2
      const sway = (buzz ? 0.11 : 0.32) * amp
      const wave = (f, phase) => Math.sin(t * f + phase)
      camera.translateX((wave(1.3, 0.4) * 0.7 + wave(2.4, 1.7) * 0.3) * sway)
      camera.translateY((wave(1.7, 1.1) * 0.65 + wave(3.1, 0.2) * 0.35) * sway * 0.65)
      camera.translateZ((wave(0.9, 2) * 0.6 + wave(2.2, 0.8) * 0.4) * sway * 0.45)
      camera.rotateZ((wave(0.8, 0.5) * 0.6 + wave(1.9, 1.4) * 0.4) * (buzz ? 0.02 : 0.016) * amp)
      camera.rotateZ(THREE.MathUtils.degToRad(AERIAL_DUTCH) * (buzz ? -1 : 1))
      // Pitch around the lens's horizontal axis, above the 20% lift.
      const tilt = amp * 1.55
      camera.rotateX(
        (wave(1.4, 0.9) * 0.7 + wave(2.7, 0.3) * 0.3) * (buzz ? 0.01 : 0.007) * tilt
        + wave(buzz ? 0.62 : 0.4, 2.2) * (buzz ? 0.01 : 0.016),
      )
      if (buzz) camera.fov = 52
      else {
        // One smooth push in, then hold.
        const z = clamp((replayCamT - HELI_ZOOM_START) / (HELI_ZOOM_END - HELI_ZOOM_START), 0, 1)
        const zoom = z * z * (3 - 2 * z)
        camera.fov = HELI_FOV_WIDE + (HELI_FOV_TIGHT - HELI_FOV_WIDE) * zoom
      }
      camera.updateProjectionMatrix()
    } else if (replayMode === 'crowd') {
      if (!spec.on) plantSpectator()
      const dist = Math.hypot(model.position.x - spec.x, model.position.z - spec.z)
      const along = Math.hypot(velocity.x, velocity.z)
      const lead = clamp(along * 0.18, 0, 7) * clamp(dist / 22, 0, 1)
      const tx = model.position.x + forward.x * lead
      const ty = model.position.y + 0.9
      const tz = model.position.z + forward.z * lead
      const k = 1 - Math.exp(-(dist < 18 ? 8 : 3.1) * dt)
      spec.lx += (tx - spec.lx) * k
      spec.ly += (ty - spec.ly) * k
      spec.lz += (tz - spec.lz) * k
      const fovT = dist < 12 ? 58 : 42
      spec.fov += (fovT - spec.fov) * (1 - Math.exp(-3 * dt))
      camera.position.set(spec.x, spec.y, spec.z)
      look.set(spec.lx, spec.ly, spec.lz)
      camera.up.set(0, 1, 0)
      camera.lookAt(look)
      camera.fov = spec.fov
      camera.updateProjectionMatrix()
    } else if (replayMode === 'fps' || playView === 'fps') {
      spec.on = false
      if (driverEyes) {
        driverEyes.updateWorldMatrix(true, false)
        driverEyes.localToWorld(camera.position.set(0, 0.06, 0.14))
      } else {
        camera.position.copy(model.position).addScaledVector(forward, 0.3)
        camera.position.y += 1.7
      }
      up.set(0, 1, 0).applyQuaternion(model.quaternion)
      camera.up.copy(up)
      if (driverActor) {
        driverActor.parent.getWorldPosition(tmpB)
        camera.position.addScaledVector(up, tmpA.copy(camera.position).sub(tmpB).dot(up) * 0.05)
      }
      const { rumble, rumbleX } = fpsHead
      camera.position
        .addScaledVector(up, fpsHead.y + rumble)
        .addScaledVector(fpsRight, fpsHead.x + rumbleX)
        .addScaledVector(forward, fpsHead.z)
      look.copy(camera.position).addScaledVector(forward, 12).addScaledVector(up, -1.4)
      if (replayMode === 'fps') trackTruckAhead(dt)
      camera.lookAt(look)
      // The head nods with the fore-aft lag and tilts into the sideways one.
      camera.rotateX(fpsHead.y * 0.5 - fpsHead.z * 0.9 + rumble * 1.5)
      camera.rotateZ(-fpsHead.x * 1.6 + rumbleX * 1.2)
      camera.fov = 60
      camera.updateProjectionMatrix()
    } else if (playView === 'top') {
      spec.on = false
      const yaw = Math.atan2(forward.x, forward.z)
      const pace = clamp(kmh / 120, 0, 1)
      const height = 18 + pace * 8
      const back = 2
      const ahead = 5 + pace * 6
      if (!topCam.ready) topCam.yaw = yaw
      else {
        const err = Math.atan2(Math.sin(yaw - topCam.yaw), Math.cos(yaw - topCam.yaw))
        topCam.yaw += err * (1 - Math.exp(-5 * dt))
      }
      const fx = Math.sin(topCam.yaw)
      const fz = Math.cos(topCam.yaw)
      const tx = model.position.x - fx * back
      const ty = Math.max(model.position.y + height, terrainHeight(model.position.x - fx * back, model.position.z - fz * back) + 3)
      const tz = model.position.z - fz * back
      if (!topCam.ready) {
        topCam.x = tx
        topCam.y = ty
        topCam.z = tz
        topCam.ready = true
      } else {
        const k = 1 - Math.exp(-7 * dt)
        topCam.x += (tx - topCam.x) * k
        topCam.y += (ty - topCam.y) * k
        topCam.z += (tz - topCam.z) * k
      }
      camera.position.set(topCam.x, topCam.y, topCam.z)
      look.set(model.position.x + fx * ahead, model.position.y + 0.4, model.position.z + fz * ahead)
      camera.up.set(0, 1, 0)
      camera.lookAt(look)
      camera.fov = 50
      camera.updateProjectionMatrix()
    } else {
      spec.on = false
    }
    // Freecam / placer keep control; everything else yields to the crash shot —
    // including the start cine and replay cuts, which used to leave you on the
    // chase cam at 20% speed with no letterbox (reads as a stalled truck).
    const crashView = crash.on && !placeMode && !hudFree
    document.body.classList.toggle('crash-cam', crashView && !paused)
    if (crashView) {
      try {
        // Keep the craft/driver hidden while the lens is still near the camera that hid them.
        const w = crashCam(dt)
        crash.w = w
        if (w > 0.35) {
          if (driverActor) driverActor.visible = true
          heli.root.visible = true
        }
      } catch (error) {
        hud.setStatus(error.message || String(error))
      }
    }
    if (playView !== 'top') topCam.ready = false
    plane.root.visible = !photo.on || photo.show.aircraft
    if (photo.on) {
      model.visible = photo.show.player
      for (const r of rivals.list) r.model.visible = photo.show.rivals
      heli.root.visible = photo.show.aircraft
      if (!photo.show.aircraft) drone.root.visible = false
    }

    // Moving the shadow camera by less than a texel makes every shadow edge crawl.
    // On the opening flight the shadows follow what the camera looks at, not the parked truck.
    if (introBlend) tmpA.set(cine.lx, model.position.y, cine.lz)
    // A rival's crash can be further off than the shadow map reaches.
    else if (crashView && crash.w > 0.5) tmpA.copy(crashTruck.pos)
    else tmpA.copy(model.position)
    // The shadow map covers about 65 m around its center. Photos taken away from the truck bring it along.
    if (photo.on && Math.hypot(camera.position.x - tmpA.x, camera.position.z - tmpA.z) > 45) {
      camera.getWorldDirection(tmpB).setY(0).normalize()
      tmpA.copy(camera.position).addScaledVector(tmpB, 35)
      tmpA.y = terrainHeight(tmpA.x, tmpA.z)
    }
    tmpA.applyMatrix4(sunView)
    tmpA.x = Math.round(tmpA.x / SHADOW_TEXEL) * SHADOW_TEXEL
    tmpA.y = Math.round(tmpA.y / SHADOW_TEXEL) * SHADOW_TEXEL
    tmpA.applyMatrix4(sunViewInverse)
    sun.target.position.copy(tmpA)
    sun.position.copy(tmpA).add(SUN_OFFSET)

    const pad = latestInput.padName ? `Controller: ${latestInput.padName}` : 'No controller — click the page, then press a button'
    const air = grounded === 0 ? 'In the air' : `${grounded}/4 wheels down`
    const replayLabel = REPLAY_LABELS[REPLAY_CAMS[replayCam]]
    const view = hudFree
      ? 'freecam (WASD QE, shift fast)'
      : autoRace && replayLive
        ? `auto · ${replayLabel} · C next`
        : autoRace
          ? 'auto-race'
          : `${['race camera', 'close camera', 'fps', 'top down'][playCam]} · C next`
    const lookHint = document.pointerLockElement ? '' : ' · click to look around'
    const placeHint = import.meta.env.DEV ? ' · M move' : ''
    const note = performance.now() < resetNoteUntil ? `\n${resetNote}` : ''
    if (!hudFree) hud.setStatus(`${pad}\n${air} · ${view} · ${backend}${lookHint}${placeHint}${note}`)
    const startLabel = countdownLabel(race)
    if (startLabel !== lastStartLabel) {
      if (startLabel) juice.beep(startLabel === 'GO')
      if (startLabel === 'GO') {
        juice.startMusic()
        juice.startLine()
      }
      lastStartLabel = startLabel
    }
    hud.setRace({
      phase: race.phase,
      countdownLabel: startLabel,
      lights: startLights(race),
      lap: `LAP ${race.lap} / 3`,
      raceTime: formatTime(race.raceTime),
      lapTime: formatTime(race.lapTime),
      bestText: formatTime(race.bestLap),
      position: `${ordinal(race.phase === 'finished' ? finishPlace : rivals.placeOf(playerProgress.value))} / ${rivals.list.length + 1}`,
    })
    hud.setMinimap(MAP_LINE, model.position.x, model.position.z, Math.atan2(forward.x, forward.z), rivals.markers())
    if (race.phase === 'finished') {
      hud.setFinished(
        formatTime(race.raceTime),
        `${ordinal(finishPlace)} place · ${race.improved ? 'New best lap' : `Best ${formatTime(race.bestLap)}`}`,
      )
    }

    if (globalThis.__reflCam) { const c = globalThis.__reflCam; camera.position.set(...c.p); camera.up.set(0, 1, 0); camera.lookAt(...c.l); camera.fov = 50; camera.updateProjectionMatrix() } // TEMP-REFL-DEBUG
    lensFlare.update(dt)
    // Radial blur and the cool tint are the driving lens. Broadcast cuts, freecam, and the start shots stay clean.
    const playerCam = !placeMode && !hudFree && replayMode === 'game' && !introBlend && cineShot < 2 && !crashView
    grade.setNitro(paused || !playerCam ? 0 : nitroVisual)
    try {
      grade.setSun(sunDir)
      grade.render()
      photo.afterRender()
    } catch (error) {
      hud.setStatus(error.message || String(error))
      return
    }
    if (photoStep) paused = true
    refreshStats()
    requestAnimationFrame(frame)
  }

  window.addEventListener('resize', () => {
    if (photo.on) photo.refit()
    else fitView()
  })

  respawn(null, gridPose(PLAYER_SLOT))
  rivals.reset()
  // Build every pipeline behind the overlay so the first frames don't stall on shader compiles.
  showLoading('Compiling shaders')
  await renderer.compileAsync(scene, camera)
  releasePreload()
  loadingEl?.remove()
  juice.loadBeds()
  requestAnimationFrame(frame)
}

main().catch((error) => {
  if (loadingEl?.isConnected) loadingEl.textContent = error.stack || error.message
  console.error(error)
})

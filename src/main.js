import * as THREE from 'three/webgpu'
import { equirectUV, float, mix, positionWorldDirection, smoothstep, texture, uniform } from 'three/tsl'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'
import { LensflareMesh, LensflareElement } from 'three/addons/objects/LensflareMesh.js'
import RAPIER from '@dimforge/rapier3d-compat'
import { createBalloons } from './balloons.js'
import { createCrowd } from './crowd.js'
import { createFlora } from './flora.js'
import { createLook } from './grade.js'
import { createLighthouse } from './lighthouse.js'
import { cineHeliPose, createHelicopter } from './helicopter.js'
import { createTuner } from './tuner.js'
import { createHud } from './hud.js'
import { createJuice } from './juice.js'
import { advanceProgress, createProgress, observe, resetProgress } from './ai.js'
import { begin, countdownLabel, createRace, crossedGate, formatTime, onGate, startLights, tick } from './race.js'
import { PLAYER_SLOT, createRivals } from './rivals.js'
import { buildWorld, CENTERLINE, GATES, gridPose, groundColorAt, isOffLimits, onPavement, respawnPose, roadPose, terrainHeight, TRACK_HALF } from './track.js'
import { CORNERS, poseWheels, rigTruck, setTruckBrightness } from './truck.js'
import { createWater } from './water.js'
import { AIR, airControl, applyDrag, createNitro, createTruckBody, createVehicle, forEachShellContact, placeBody, stepNitro, SUSPENSION } from './vehicle.js'
import { LOOK } from './look.js'

const MAP_LINE = [...CENTERLINE, CENTERLINE[0]]
const keys = new Set()
let resetHeld = false
let cameraHigh = true
let cameraSnap = true
let paused = false
let tunerToggledAt = -Infinity
let unlockPausedAt = -Infinity

const suspension = [0, 0, 0, 0]
let hud = null
let armFreeCam = null

// hudFree pauses with nothing drawn over the frame (F3), for clean screenshots.
function setPaused(next, hudFree = false) {
  paused = next
  hud?.setPaused(paused && !hudFree)
  document.body.classList.toggle('hud-free', paused && hudFree)
}

window.addEventListener('keydown', (event) => {
  keys.add(event.code)
  if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault()
  if (event.code === 'KeyC' && !event.repeat) cameraHigh = !cameraHigh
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
  if (event.code === 'Escape' && !event.repeat) {
    if (document.pointerLockElement) return
    // Some browsers still deliver the Esc that just released pointer lock.
    if (performance.now() - unlockPausedAt < 300) return
    setPaused(!paused)
  }
  if (paused) return
  if (hud && ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'Space', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'ShiftRight'].includes(event.code)) {
    hud.setMenuVisible(false)
    startFromMenu?.()
  }
})
// Set once the race exists: driving off the menu starts a race, so the rivals have one to run.
let startFromMenu = null
// While the mouse is captured the browser keeps Esc for itself and only reports the
// unlock. The tuner (P) also releases the mouse, and that must not pause.
document.addEventListener('pointerlockchange', () => {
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
// Cosine-weighted mean radiance of the upper hemisphere of an equirect HDRI (row 0 = zenith).
// Times environmentIntensity, this is what an upward-facing Lambert surface gets per unit albedo.
function upwardDiffuse(hdri, step = 4) {
  const { data, width, height } = hdri.image
  const read = data instanceof Uint16Array ? THREE.DataUtils.fromHalfFloat : (v) => v
  const sum = [0, 0, 0]
  let weight = 0
  for (let y = 0; y < height / 2; y += step) {
    const elev = Math.PI / 2 - ((y + 0.5) / height) * Math.PI
    const w = Math.sin(elev) * Math.cos(elev)
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4
      for (let c = 0; c < 3; c++) sum[c] += read(data[i + c]) * w
      weight += w
    }
  }
  return sum.map((v) => v / weight)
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

// 5-4 = clear look at the broadcast heli, 3 = high push-in, 2 = rake into the player.
function startCineShot(shot, u, pack, yaw, player) {
  const t = smooth01(u)
  const fx = Math.sin(yaw)
  const fz = Math.cos(yaw)
  const rx = fz
  const rz = -fx
  if (shot === 5) {
    const heli = cineHeliPose(5, u, pack, yaw)
    const back = 12 - t * 1.2
    const rise = 1.8 + t * 0.4
    const side = -13 + t * 1.5
    return {
      x: heli.x - fx * back + rx * side,
      y: heli.y + rise - 0.8,
      z: heli.z - fz * back + rz * side,
      lx: heli.x + fx * 2,
      ly: heli.y - 0.2,
      lz: heli.z + fz * 2,
      fov: 34 - t * 1.5,
      roll: 0.03 - t * 0.02,
    }
  }
  if (shot === 4) {
    const heli = cineHeliPose(4, u, pack, yaw)
    const back = 15 - t * 1.5
    const rise = 8 + t * 3
    const side = -10 + t * 5
    return {
      x: pack.x - fx * back + rx * side,
      y: pack.y + rise,
      z: pack.z - fz * back + rz * side,
      lx: heli.x * (1 - t * 0.4) + (pack.x + fx * 2) * (t * 0.4),
      ly: heli.y * (1 - t * 0.4) + (pack.y + 0.6) * (t * 0.4),
      lz: heli.z * (1 - t * 0.4) + (pack.z + fz * 2) * (t * 0.4),
      fov: 38 + t * 3,
      roll: 0.02 - t * 0.04,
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

async function main() {
  await RAPIER.init()
  const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 })

  const renderer = new THREE.WebGPURenderer({ antialias: true })
  const MAX_RENDER_WIDTH = 1920
  const MAX_RENDER_HEIGHT = 1080
  const fitRenderer = () => {
    renderer.setPixelRatio(Math.min(devicePixelRatio, 2, MAX_RENDER_WIDTH / innerWidth, MAX_RENDER_HEIGHT / innerHeight))
    renderer.setSize(innerWidth, innerHeight)
  }
  fitRenderer()
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.shadowMap.enabled = true
  document.body.prepend(renderer.domElement)
  await renderer.init()
  const backend = renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2'

  const scene = new THREE.Scene()
  scene.fog = new THREE.Fog(0xd5c2a4, 90, 240)
  const hdri = await new HDRLoader().loadAsync('/textures/hdri/aarfontein_sunrise_2k.hdr')
  hdri.mapping = THREE.EquirectangularReflectionMapping
  // scene.background skips fog — blend the HDRI into fog color toward the horizon.
  const fogSky = uniform(new THREE.Color(LOOK.fogColor))
  const skyIntensity = uniform(0.18)
  const skySample = texture(hdri, equirectUV()).rgb.mul(skyIntensity)
  const skyClear = smoothstep(float(-0.02), float(0.42), positionWorldDirection.y)
  scene.backgroundNode = mix(fogSky, skySample, skyClear)
  scene.backgroundIntensity = 1
  scene.environment = hdri
  scene.environmentIntensity = 0.28
  const skyDiffuse = upwardDiffuse(hdri)
  const water = createWater(scene)

  const camera = new THREE.PerspectiveCamera(50, innerWidth / innerHeight, 0.1, 500)
  camera.position.set(0, 5, -12)
  const hemi = new THREE.HemisphereLight()
  scene.add(hemi)
  const sun = new THREE.DirectionalLight()
  sun.castShadow = true
  sun.shadow.mapSize.set(2560, 2560)
  sun.shadow.camera.near = 0.5
  sun.shadow.camera.far = 112
  sun.shadow.camera.left = -45
  sun.shadow.camera.right = 45
  sun.shadow.camera.top = 45
  sun.shadow.camera.bottom = -45
  sun.shadow.bias = -0.0004
  scene.add(sun, sun.target)
  const SUN_DISTANCE = 45
  const SUN_OFFSET = new THREE.Vector3()
  const SHADOW_TEXEL = (sun.shadow.camera.right - sun.shadow.camera.left) / sun.shadow.mapSize.x
  const sunViewInverse = new THREE.Matrix4()
  const sunView = new THREE.Matrix4()
  // Brightest texel in aarfontein_sunrise (horizon disc).
  const HDRI_SUN_DIR = new THREE.Vector3().setFromSphericalCoords(
    1,
    THREE.MathUtils.degToRad(90 - 0.18),
    THREE.MathUtils.degToRad(53.83),
  )
  const flareTex = new THREE.TextureLoader()
  const flare0 = flareTex.load('/textures/lensflare/lensflare0.png')
  const flare3 = flareTex.load('/textures/lensflare/lensflare3.png')
  flare0.colorSpace = THREE.SRGBColorSpace
  flare3.colorSpace = THREE.SRGBColorSpace
  const lensflare = new LensflareMesh()
  lensflare.addElement(new LensflareElement(flare0, 560, 0, new THREE.Color(LOOK.sunColor)))
  lensflare.addElement(new LensflareElement(flare3, 60, 0.6))
  lensflare.addElement(new LensflareElement(flare3, 70, 0.7))
  lensflare.addElement(new LensflareElement(flare3, 120, 0.9))
  lensflare.addElement(new LensflareElement(flare3, 70, 1.0))
  scene.add(lensflare)

  let grade = null
  let truckModel = null
  function applyLook(s) {
    if (truckModel) setTruckBrightness(truckModel, s.carBrightness)
    renderer.toneMappingExposure = s.exposure
    sun.color.set(s.sunColor)
    sun.intensity = s.sunIntensity
    SUN_OFFSET.setFromSphericalCoords(
      SUN_DISTANCE,
      THREE.MathUtils.degToRad(90 - s.sunElevation),
      THREE.MathUtils.degToRad(s.sunAzimuth),
    )
    sunViewInverse.lookAt(SUN_OFFSET, new THREE.Vector3(), new THREE.Vector3(0, 1, 0))
    sunView.copy(sunViewInverse).invert()
    water.setSun(SUN_OFFSET, s.sunColor)
    hemi.color.set(s.skyColor)
    hemi.groundColor.set(s.groundColor)
    hemi.intensity = s.hemiIntensity
    scene.fog.color.set(s.fogColor)
    fogSky.value.set(s.fogColor)
    scene.fog.near = s.fogNear
    scene.fog.far = Math.max(s.fogFar, s.fogNear + 1)
    grade?.apply(s)
    // Diffuse light on flat sunlit ground, matching three's Lambert (albedo / π per light).
    const up = Math.max(Math.sin(THREE.MathUtils.degToRad(s.sunElevation)), 0)
    const sunC = new THREE.Color(s.sunColor)
    const skyC = new THREE.Color(s.skyColor)
    const sunK = (s.sunIntensity * up) / Math.PI
    const hemiK = s.hemiIntensity / Math.PI
    juice.setLight(['r', 'g', 'b'].map((c, i) => sunC[c] * sunK + skyC[c] * hemiK + skyDiffuse[i] * scene.environmentIntensity))
  }
  const juice = createJuice(scene)
  const tuner = createTuner(applyLook)
  applyLook(tuner.settings)
  grade = createLook(renderer, scene, camera, tuner.settings)
  buildWorld(world, scene, RAPIER)
  const crowd = await createCrowd(scene)
  createFlora(scene, crowd.spots)
  const heli = await createHelicopter(scene)
  const balloons = await createBalloons(scene)
  createLighthouse(scene)
  const armAudio = () => {
    juice.resume()
    crowd.resume()
    heli.resume()
  }
  window.addEventListener('pointerdown', armAudio)
  window.addEventListener('keydown', armAudio)

  const gltf = await new GLTFLoader().loadAsync('/baja_truck.glb')
  const model = gltf.scene
  // Clone before the player's rig starts moving hubs and arms; rivals read rest poses from the clone.
  const rivals = createRivals(world, scene, model)
  scene.add(model)
  const truck = rigTruck(model)
  const wheels = truck.wheels
  truckModel = model
  setTruckBrightness(model, tuner.settings.carBrightness)

  const body = createTruckBody(world)
  const vehicle = createVehicle(world, body, truck.corners)
  const truckBodies = [body, ...rivals.list.map((r) => r.body)]
  // Truck-on-truck bumps: velocities from before the step give the closing speed the contact removed.
  const BUMP_REARM = 0.25
  const preStepVel = truckBodies.map(() => ({ x: 0, y: 0, z: 0 }))
  const lastBump = new Map()
  let touchingPairs = new Set()
  let bumpClock = 0
  const nitro = createNitro(1)
  const playerView = { isPlayer: true, progress: 0 }
  const playerProgress = createProgress()
  let nitroVisual = 0
  let finishPlace = 0
  // Where the truck last had the road under it; crashes put it back here.
  let roadS = 0

  let upsideTime = 0
  let stuckTime = 0
  let grounded = 0
  let airTime = 0
  let hasLanded = false
  let appliedSteer = 0
  let shake = 0
  let landingImpact = 0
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
    vx: 0, vy: 0, vz: 0,
    lvx: 0, lvy: 0, lvz: 0,
    fovV: 0,
    rollV: 0,
  }
  hud = createHud()
  function startRace() {
    hud.setMenuVisible(false)
    hud.setFinished(null)
    begin(race)
    respawn(null, gridPose(PLAYER_SLOT))
    rivals.reset()
    nitro.amount = 1
    nitro.active = false
    finishPlace = 0
    resetProgress(playerProgress, observe(body, vehicle, playerView).s)
    cine.armed = true
    cine.shot = 0
    cine.vx = cine.vy = cine.vz = 0
    cine.lvx = cine.lvy = cine.lvz = 0
    cine.fovV = 0
    cine.rollV = 0
    heli.reset(playerProgress.value || 0)
    juice.engineStart()
  }
  hud.onPlay(startRace)
  hud.onAgain(startRace)
  hud.onResume(() => setPaused(false))
  hud.onMute(() => {
    const next = !hud.isMuted()
    hud.setMuted(next)
    juice.setMuted(next)
  })
  hud.onRestart(() => {
    race.phase = 'menu'
    startRace()
    setPaused(false)
  })
  startFromMenu = () => {
    if (race.phase === 'menu') startRace()
  }
  hud.setMenuVisible(true)

  function respawn(reason, pose = respawnPose(race.lastGate)) {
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
    shake = 0
    landingImpact = 0
    cameraSnap = true
    captureState(prevPos, prevQuat, prevVel)
    if (!reason) return
    resetNote = reason
    resetNoteUntil = performance.now() + 2200
    hud.flash()
  }

  const forward = new THREE.Vector3()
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
  let lookIdle = 1
  let draggingLook = false
  renderer.domElement.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    draggingLook = true
    renderer.domElement.setPointerCapture(event.pointerId)
    if (document.pointerLockElement !== renderer.domElement) renderer.domElement.requestPointerLock()
  })
  window.addEventListener('pointerup', () => { draggingLook = false })
  window.addEventListener('pointermove', (event) => {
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
    const input = readInput()
    if (race.phase === 'countdown' || race.phase === 'finished') {
      input.throttle = 0
      input.brake = 0
      input.steer = 0
      input.pitch = 0
      // Handbrake, not the pedal: holding the pedal at a stop is reverse.
      input.handbrake = true
      input.nitro = false
    }
    const risingReset = input.reset && !resetHeld
    resetHeld = input.reset
    if (risingReset) respawn('Reset')
    input.nitro = stepNitro(nitro, input.nitro && input.throttle > 0.1, dt)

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
    vehicle.step(dt, input)
    appliedSteer = vehicle.steerAngle
    grounded = vehicle.grounded

    airTime = grounded === 0 ? airTime + dt : 0
    if (grounded === 0 && hasLanded && airTime > AIR.delay) {
      airControl(body, input.pitch, input.steer, dt)
      body.setGravityScale(AIR.gravity, true)
    } else {
      body.setGravityScale(1, true)
    }

    applyDrag(body, dt)

    if (hasLanded && leftGround && grounded > 0 && velocity.y < -2.5) {
      const hit = -velocity.y
      shake = Math.max(shake, clamp(hit * 0.045, 0, 0.45))
      landingImpact = Math.max(landingImpact, hit)
    }
    if (grounded > 0) hasLanded = true

    truckBodies.forEach((b, i) => {
      const v = b.linvel()
      preStepVel[i].x = v.x
      preStepVel[i].y = v.y
      preStepVel[i].z = v.z
    })
    world.step()
    detectBumps(dt)
    crowd.hit(truckBodies)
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
        else if (onGate(race, i).finished) finishPlace = 1 + rivals.finishedCount()
      }
    }

    const rotNow = body.rotation()
    model.quaternion.set(rotNow.x, rotNow.y, rotNow.z, rotNow.w)
    up.set(0, 1, 0).applyQuaternion(model.quaternion)
    if (up.y < 0.35) upsideTime += dt
    else upsideTime = 0
    if (upsideTime > 3) {
      respawn('Flipped')
      return input
    }

    const speed = Math.hypot(velocity.x, velocity.z)
    const trying = input.throttle > 0.15 || input.brake > 0.15
    if (trying && speed < 0.8 && grounded > 0) stuckTime += dt
    else stuckTime = 0
    if (stuckTime > 5) {
      respawn('Stuck')
      return input
    }

    const pos = body.translation()
    if (isOffLimits(pos.x, pos.y, pos.z)) {
      respawn('Off the track', roadPose(roadS - 3))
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
    })
    touchingPairs = touchingNow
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

  document.getElementById('loading').remove()

  let last = performance.now()
  let accumulator = 0
  let latestInput = readInput()

  function frame(now) {
    const dt = Math.min((now - last) / 1000, 0.05)
    last = now
    if (!paused) {
      accumulator += dt
      let steps = 0
      while (accumulator >= 1 / 60 && steps < 4) {
        captureState(prevPos, prevQuat, prevVel)
        try {
          latestInput = simulate(1 / 60)
        } catch (error) {
          hud.setStatus(error.message || String(error))
          return
        }
        accumulator -= 1 / 60
        steps++
      }
      if (steps === 4) accumulator = Math.min(accumulator, 1 / 60)
    } else {
      accumulator = 0
    }
    const alpha = clamp(accumulator * 60, 0, 1)
    syncVisuals(appliedSteer, alpha)
    rivals.sync(alpha, paused ? 0 : dt, juice)
    crowd.update(paused ? 0 : dt, model.position.x, model.position.z, paused || hud.isMuted())
    nitroVisual = truck.flame.update(!paused && nitro.active, dt)
    grade.setNitro(paused ? 0 : nitroVisual)
    truck.lamps.update(vehicle.braking, vehicle.reversing, dt)

    forward.set(0, 0, 1).applyQuaternion(model.quaternion)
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
    juice.update(dt, {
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
    })
    landingImpact = 0
    hud.setNitro(nitro.amount, nitro.active)
    hud.setSpeed(kmh)
    hud.setBars(suspension)

    // Countdown intro: shots on 3/2, lock chase on 1 so GO feels like real play.
    const counting = race.phase === 'countdown' && cine.armed
    const cineShot = counting ? Math.max(1, Math.ceil(race.countdown)) : 0
    if (counting && cineShot === 1 && cine.shot !== 1) {
      cine.shot = 1
      cameraSnap = true
    } else if (!counting) {
      cine.armed = false
      cine.shot = 0
    }

    {
      let pack = null
      if (counting && cineShot >= 2) {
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
      balloons.update(paused ? 0 : dt)
      heli.update(dt, {
        paused,
        silent: hud.isMuted(),
        follow: race.phase === 'racing' || race.phase === 'countdown' || race.phase === 'finished',
        s: playerView.s,
        carX: model.position.x,
        carY: model.position.y,
        carZ: model.position.z,
        listenX: camera.position.x,
        listenZ: camera.position.z,
        cineShot,
        cineU: cineShot ? clamp(cineShot - race.countdown, 0, 1) : 0,
        pack,
        yaw: Math.atan2(forward.x, forward.z),
      })
    }

    const hudFree = document.body.classList.contains('hud-free')
    const targetYaw = Math.atan2(forward.x, forward.z)
    if (hudFree) {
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
      const high = cameraHigh
      const gas = paused ? 0 : latestInput.throttle
      const brakePedal = paused ? 0 : latestInput.brake
      const fwdNow = forward.dot(velocity)
      const gNow = clamp((fwdNow - rig.fwd) / Math.max(dt, 1 / 120), -18, 18)
      rig.fwd = fwdNow
      // No dolly until the truck is actually moving, so a held pedal at a stop stays still.
      const moving = clamp((Math.abs(fwdNow) - 1.4) / 7, 0, 1)
      if (!cameraSnap) rig.g += (gNow * moving - rig.g) * (1 - Math.exp(-4 * dt))
      const surgePush = clamp((gas - brakePedal) * 0.35 * moving + rig.g / 10, -1, 1)
      const accelPush = Math.max(surgePush, 0)
      const surgeT = accelPush * (high ? 3.8 : 1.8) + Math.min(surgePush, 0) * (high ? 0.85 : 0.55)
      const lift = hasLanded && grounded === 0 ? 1 : 0

      const distT = Math.max(
        high ? 6.5 : 3.05,
        (high ? 8.8 : 4.2) + speed01 * (high ? 5.5 : 5) + accelPush * (high ? 3.4 : 1.8) + Math.min(surgePush, 0) * (high ? 0.5 : 0.4) + lift * (high ? 0.3 : 0.7),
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
        + clamp(appliedSteer / 0.36, -1, 1) * 0.48,
        -1,
        1,
      )
      const rollT = 0.75 * clamp(lean * (high ? 0.28 : 0.36) + chassisLean * (high ? 0.16 : 0.1), high ? -0.36 : -0.42, high ? 0.36 : 0.42)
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
        cameraSnap = false
      } else {
        const yawErr = Math.atan2(Math.sin(targetYaw - rig.yaw), Math.cos(targetYaw - rig.yaw))
        ;[rig.dist, rig.distV] = damp(rig.dist, rig.distV, distT, 3.6, 0.78, dt)
        ;[rig.pitch, rig.pitchV] = damp(rig.pitch, rig.pitchV, pitchT, 4.4, 0.78, dt)
        ;[rig.side, rig.sideV] = damp(rig.side, rig.sideV, sideT, 3.8, 0.66, dt)
        ;[rig.yaw, rig.yawV] = damp(rig.yaw, rig.yawV, rig.yaw + yawErr, high ? 4.4 : 5.2, 0.58, dt)
        rig.yaw = Math.atan2(Math.sin(rig.yaw), Math.cos(rig.yaw))
        ;[rig.roll, rig.rollV] = damp(rig.roll, rig.rollV, rollT, 6.2, 0.52, dt)
        ;[rig.ahead, rig.aheadV] = damp(rig.ahead, rig.aheadV, aheadT, 2.7, 0.76, dt)
        ;[rig.fov, rig.fovV] = damp(rig.fov, rig.fovV, fovT, 3.2, 0.8, dt)
        ;[rig.surge, rig.surgeV] = damp(rig.surge, rig.surgeV, surgeT, 3.2, 0.86, dt)
        ;[rig.ax, rig.avx] = dampFollow(rig.ax, rig.avx, model.position.x, velocity.x, high ? 4.6 : 6.2, high ? 0.6 : 0.68, dt)
        ;[rig.ay, rig.avy] = dampFollow(rig.ay, rig.avy, model.position.y, velocity.y, high ? 3.3 : 4.6, high ? 0.54 : 0.62, dt)
        ;[rig.az, rig.avz] = dampFollow(rig.az, rig.avz, model.position.z, velocity.z, high ? 4.6 : 6.2, high ? 0.6 : 0.68, dt)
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
      const side = rig.side * (1 - orbit * 0.85)
      camIdeal.set(
        rig.ax - Math.sin(yaw) * trail - Math.cos(yaw) * side,
        rig.ay + rise,
        rig.az - Math.cos(yaw) * trail + Math.sin(yaw) * side,
      )
      camera.position.copy(camIdeal)
      if (shake > 0.002) {
        camera.position.x += (Math.random() - 0.5) * shake
        camera.position.y += (Math.random() - 0.5) * shake * 0.65
        shake *= Math.exp(-6 * dt)
      }

      const lookAhead = rig.ahead * (1 - orbit)
      look.set(
        model.position.x + Math.sin(rig.yaw) * lookAhead,
        model.position.y + (high ? 0.2 : 1.1),
        model.position.z + Math.cos(rig.yaw) * lookAhead,
      )
      camera.up.set(0, 1, 0)
      tmpA.subVectors(look, camera.position)
      if (tmpA.lengthSq() > 1e-6) {
        tmpA.normalize()
        tmpB.set(0, 1, 0).cross(tmpA)
        if (tmpB.lengthSq() > 1e-6) {
          tmpB.normalize()
          up.crossVectors(tmpA, tmpB).multiplyScalar(Math.cos(rig.roll)).addScaledVector(tmpB, Math.sin(rig.roll))
          camera.up.copy(up)
        }
      }
      camera.lookAt(look)
      camera.fov = rig.fov
      camera.updateProjectionMatrix()

      if (counting && cineShot >= 2) {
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
        const u = clamp(cineShot - race.countdown, 0, 1)
        const target = startCineShot(cineShot, u, pack, targetYaw, model.position)
        const floorY = terrainHeight(target.x, target.z) + 3.2
        target.y = Math.max(target.y, floorY)
        if (cine.shot !== cineShot) {
          cine.x = target.x
          cine.y = target.y
          cine.z = target.z
          cine.lx = target.lx
          cine.ly = target.ly
          cine.lz = target.lz
          cine.fov = target.fov
          cine.roll = target.roll
          cine.vx = cine.vy = cine.vz = 0
          cine.lvx = cine.lvy = cine.lvz = 0
          cine.fovV = 0
          cine.rollV = 0
          cine.shot = cineShot
        } else {
          ;[cine.x, cine.vx] = damp(cine.x, cine.vx, target.x, 5.2, 0.92, dt)
          ;[cine.y, cine.vy] = damp(cine.y, cine.vy, target.y, 5.2, 0.92, dt)
          ;[cine.z, cine.vz] = damp(cine.z, cine.vz, target.z, 5.2, 0.92, dt)
          ;[cine.lx, cine.lvx] = damp(cine.lx, cine.lvx, target.lx, 5.8, 0.9, dt)
          ;[cine.ly, cine.lvy] = damp(cine.ly, cine.lvy, target.ly, 5.8, 0.9, dt)
          ;[cine.lz, cine.lvz] = damp(cine.lz, cine.lvz, target.lz, 5.8, 0.9, dt)
          ;[cine.fov, cine.fovV] = damp(cine.fov, cine.fovV, target.fov, 4.4, 0.9, dt)
          ;[cine.roll, cine.rollV] = damp(cine.roll, cine.rollV, target.roll, 3.6, 0.95, dt)
        }
        cine.y = Math.max(cine.y, terrainHeight(cine.x, cine.z) + 3.2)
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
        camera.fov = cine.fov
        camera.updateProjectionMatrix()
      }
    }

    // Moving the shadow camera by less than a texel makes every shadow edge crawl.
    tmpA.copy(model.position).applyMatrix4(sunView)
    tmpA.x = Math.round(tmpA.x / SHADOW_TEXEL) * SHADOW_TEXEL
    tmpA.y = Math.round(tmpA.y / SHADOW_TEXEL) * SHADOW_TEXEL
    tmpA.applyMatrix4(sunViewInverse)
    sun.target.position.copy(tmpA)
    sun.position.copy(tmpA).add(SUN_OFFSET)
    // Keep the flare locked to the HDRI sun disc (far along that sky direction).
    lensflare.position.copy(camera.position).addScaledVector(HDRI_SUN_DIR, 400)

    const pad = latestInput.padName ? `Controller: ${latestInput.padName}` : 'No controller — click the page, then press a button'
    const air = grounded === 0 ? 'In the air' : `${grounded}/4 wheels down`
    const view = hudFree ? 'freecam (WASD QE, shift fast)' : cameraHigh ? 'race camera' : 'close camera'
    const lookHint = document.pointerLockElement ? '' : ' · click to look around'
    const note = performance.now() < resetNoteUntil ? `\n${resetNote}` : ''
    if (!hudFree) hud.setStatus(`${pad}\n${air} · ${view} · ${backend}${lookHint}${note}`)
    const startLabel = countdownLabel(race)
    if (startLabel !== lastStartLabel) {
      if (startLabel) juice.beep(startLabel === 'GO')
      if (startLabel === 'GO') juice.startMusic()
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
    try {
      grade.render()
    } catch (error) {
      hud.setStatus(error.message || String(error))
      return
    }
    requestAnimationFrame(frame)
  }

  window.addEventListener('resize', () => {
    camera.aspect = innerWidth / innerHeight
    camera.updateProjectionMatrix()
    fitRenderer()
  })

  respawn(null, gridPose(PLAYER_SLOT))
  rivals.reset()
  requestAnimationFrame(frame)
}

main().catch((error) => {
  const loading = document.getElementById('loading')
  if (loading) loading.textContent = error.stack || error.message
  console.error(error)
})

import * as THREE from 'three/webgpu'
import { equirectUV, float, fog, mix, positionWorldDirection, rangeFogFactor, smoothstep, texture, uniform, vec2 } from 'three/tsl'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { EXRLoader } from 'three/addons/loaders/EXRLoader.js'
import { createSunLensFlare } from './lensFlare.js'
import RAPIER from '@dimforge/rapier3d-compat'
import { addStartBarriers } from './barriers.js'
import { addRoadBarriers } from './roadBarriers.js'
import { createBalloons } from './balloons.js'
import { createCrowd } from './crowd.js'
import { createFlag } from './flag.js'
import { createFoodTruck } from './foodTruck.js'
import { createFlora, setPalmBrightness } from './flora.js'
import { createLook } from './grade.js'
import { createLighthouse } from './lighthouse.js'
import { createSeagulls } from './seagulls.js'
import { createVistas } from './vistas.js'
import { createJetskis } from './jetski.js'
import { createYacht } from './yacht.js'
import { addVillas } from './villas.js'
import { createDrone } from './drone.js'
import { createHelicopter } from './helicopter.js'
import { createTuner } from './tuner.js'
import { createPlacer } from './placer.js'
import { createHud } from './hud.js'
import { createJuice } from './juice.js'
import { advanceProgress, createProgress, createRacer, driveRacer, observe, resetProgress, startRacer } from './ai.js'
import { MAP_INTRO, begin, countdownLabel, createRace, crossedGate, formatTime, onGate, startLights, tick } from './race.js'
import { PLAYER_SLOT, createRivals } from './rivals.js'
import { addPaddock } from './paddock.js'
import { buildWorld, CENTERLINE, GATES, gridPose, groundColorAt, isOffLimits, nearestOnTrack, onPavement, pointAtS, respawnPose, roadPose, setAsphaltSun, terrainHeight, TRACK_HALF, TRACK_LENGTH } from './track.js'
import { seatDrivers } from './driver.js'
import { CORNERS, poseWheels, rigTruck, setTruckBrightness } from './truck.js'
import { createWater } from './water.js'
import { AIR, airControl, applyDrag, createNitro, createTruckBody, createVehicle, forEachShellContact, placeBody, stepNitro, SUSPENSION } from './vehicle.js'
import { LOOK } from './look.js'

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
const REPLAY_CAMS = ['game', 'heli', 'drone', 'crowd', 'fps']
// C while driving. The first two are the chase rig; the last two replace it.
const PLAY_CAMS = ['high', 'close', 'fps', 'top']
let playCam = 0
let paused = false
let tunerToggledAt = -Infinity
let unlockPausedAt = -Infinity
let placeMode = false

const suspension = [0, 0, 0, 0]
let hud = null
let armFreeCam = null

// hudFree pauses with nothing drawn over the frame (F3), for clean screenshots.
function setPaused(next, hudFree = false) {
  paused = next
  hud?.setPaused(paused && !hudFree)
  document.body.classList.toggle('hud-free', paused && hudFree)
}

let toggleWireframe = null

window.addEventListener('keydown', (event) => {
  keys.add(event.code)
  if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault()
  if (placeMode && (event.code === 'F3' || event.code === 'F4' || event.code === 'Escape')) {
    event.preventDefault()
    return
  }
  if (event.code === 'KeyH' && !event.repeat) hud?.toggle()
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

// High and wide, south of the grid, drifting in across the whole intro.
// Horizon stays high; the straight leads past pole. u is 0..1.
function mapIntroShot(u, truck) {
  const t = smooth01(u)
  const fx = Math.sin(truck.yaw)
  const fz = Math.cos(truck.yaw)
  const rx = fz
  const rz = -fx
  const back = 64 - t * 16
  const rise = 19 - t * 6.5
  const side = 52 - t * 20
  const lead = 20 - t * 9
  return {
    x: truck.x - fx * back + rx * side,
    y: truck.y + rise,
    z: truck.z - fz * back + rz * side,
    lx: truck.x + fx * lead,
    ly: truck.y + 3.4,
    lz: truck.z + fz * lead,
    fov: 45 - t * 7,
    roll: 0.022 - t * 0.012,
    tilt: 0.04 - t * 0.07,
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

function cineClock(race) {
  return race.intro > 0 ? MAP_INTRO - race.intro : MAP_INTRO + (5 - race.countdown)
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
  // F4: force every mesh through one wire material so density reads clearly.
  let wireframeOn = false
  const wireMat = new THREE.MeshBasicMaterial({ color: 0x9dffb0, wireframe: true })
  const wireHud = document.createElement('div')
  wireHud.className = 'wire-hud'
  document.body.append(wireHud)
  function countWorldPolys(root) {
    let tris = 0
    let meshes = 0
    root.traverseVisible((obj) => {
      if (!obj.isMesh || !obj.geometry) return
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
  function refreshWireHud() {
    if (!wireframeOn) return
    const { tris, meshes } = countWorldPolys(scene)
    const draw = renderer.info.render.drawCalls
    wireHud.textContent = `WIREFRAME  F4\n${tris.toLocaleString()} tris · ${meshes} meshes\n${draw} draw calls`
  }
  toggleWireframe = () => {
    wireframeOn = !wireframeOn
    scene.overrideMaterial = wireframeOn ? wireMat : null
    wireHud.classList.toggle('is-on', wireframeOn)
    refreshWireHud()
  }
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
  scene.backgroundNode = mix(fogSky, skySample, mix(float(1), skyClear, fogOpacity))
  scene.backgroundIntensity = 1
  scene.environment = hdri
  scene.environmentIntensity = LOOK.hdriBrightness * 0.28
  const skyDiffuse = upwardDiffuse(hdri)
  const water = createWater(scene)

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
  scene.add(sun, sun.target)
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
    fogOpacity.value = s.fogOpacity
    skyIntensity.value = s.hdriBrightness * 0.18
    hdriTurn.value = THREE.MathUtils.degToRad(s.hdriRotation) / (Math.PI * 2)
    scene.environmentRotation.y = THREE.MathUtils.degToRad(s.hdriRotation)
    scene.environmentIntensity = s.hdriBrightness * 0.28
    if (vistas) vistas.rotation.y = THREE.MathUtils.degToRad(s.vistaRotation)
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
  addPaddock(world, scene, RAPIER)
  addVillas(world, scene, RAPIER)
  const startBarriers = addStartBarriers(world, scene, RAPIER)
  addRoadBarriers(world, scene, RAPIER)
  const crowd = await createCrowd(scene)
  createFlora(scene, crowd.spots)
  const heli = await createHelicopter(scene)
  const drone = await createDrone(scene)
  const balloons = await createBalloons(scene)
  const seagulls = await createSeagulls(scene)
  createLighthouse(scene)
  lensFlare = await createSunLensFlare({ camera, RAPIER, world, sunDir })
  vistas = createVistas(scene)
  applyLook(tuner.settings)
  createYacht(scene)
  const jetskis = await createJetskis(scene)
  const flag = await createFlag(scene, world, RAPIER)
  await createFoodTruck(scene, world, RAPIER)
  const armAudio = () => {
    juice.resume()
    crowd.resume()
    heli.resume()
    seagulls.resume()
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
  await seatDrivers(model, rivals.list)
  const driverActor = model.getObjectByName('Driver')
  const driverHead = driverActor?.getObjectByName('Head_06') ?? null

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
    color: 0xe23d8c,
    pace: 1.2,
    nitroChance: 0.9,
    bias: 0,
  })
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
  // Chase-cam landing thump. y/pitch/roll are angles; velocity is the spring kick.
  const landCam = { y: 0, yV: 0, pitch: 0, pitchV: 0, roll: 0, rollV: 0 }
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
    tilt: 0,
    vx: 0, vy: 0, vz: 0,
    lvx: 0, lvy: 0, lvz: 0,
    fovV: 0,
    rollV: 0,
    tiltV: 0,
  }
  hud = createHud()
  function startRace(asAuto = false) {
    autoRace = asAuto
    replayCam = 0
    replayCamT = 0
    hud.setMenuVisible(false)
    hud.setFinished(null)
    begin(race)
    respawn(null, gridPose(PLAYER_SLOT))
    rivals.reset()
    nitro.amount = 1
    nitro.active = false
    finishPlace = 0
    resetProgress(playerProgress, observe(body, vehicle, playerView).s)
    if (autoRace) {
      cameraHigh = true
      startRacer(playerRacer, gridPose(PLAYER_SLOT))
      playerRacer.input.padName = 'Auto-race'
    }
    cine.armed = true
    cine.shot = 0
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
  hud.onRestart(() => {
    const again = autoRace
    race.phase = 'menu'
    startRace(again)
    setPaused(false)
  })
  function returnToMenu() {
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
    resetProgress(playerProgress, observe(body, vehicle, playerView).s)
    heli.reset(playerProgress.value || 0)
    drone.reset()
    juice.stopMusic()
  }
  hud.onMenu(returnToMenu)
  startFromMenu = () => {
    if (race.phase === 'menu') startRace(false)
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
    landCam.y = landCam.yV = landCam.pitch = landCam.pitchV = landCam.roll = landCam.rollV = 0
    landingImpact = 0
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
  let lookIdle = 1
  let draggingLook = false
  renderer.domElement.addEventListener('pointerdown', (event) => {
    if (placeMode) return
    if (event.button !== 0) return
    draggingLook = true
    renderer.domElement.setPointerCapture(event.pointerId)
    if (document.pointerLockElement !== renderer.domElement) renderer.domElement.requestPointerLock()
  })
  window.addEventListener('pointerup', () => { draggingLook = false })
  window.addEventListener('pointermove', (event) => {
    if (placeMode) return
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
    let input = readInput()
    const risingReset = input.reset && !resetHeld
    resetHeld = input.reset
    if (risingReset) respawn('Reset')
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
      kickCam(intensity, rollSign)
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
      if (i === 0) {
        const right = bodyRight()
        const side = (pb.x - pa.x) * right.x + (pb.z - pa.z) * right.z
        kickCam(clamp((closing - 1) / 8, 0, 1.25), Math.sign(side) || 1)
      }
    })
    touchingPairs = touchingNow
    detectObjectHits()
  }

  // Chase-cam thump shared by landings and hits. intensity is 0..1.25.
  function kickCam(intensity, rollSign) {
    if (!(intensity > 0)) return
    landCam.yV = Math.max(-3.28125, landCam.yV - intensity * 2.109375)
    landCam.pitchV = Math.min(1.328125, landCam.pitchV + intensity * 0.8125)
    landCam.rollV = clamp(landCam.rollV + rollSign * intensity * 0.5625, -0.9375, 0.9375)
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

  // Planted in the crowd, ahead of the truck, for one drive-by. Position stays put.
  const spec = { on: false, x: 0, y: 2, z: 0, lx: 0, ly: 1, lz: 0, fov: 42, s: 0, passed: 0 }
  const topCam = { ready: false, yaw: 0, x: 0, y: 0, z: 0 }
  let craftCamT = 0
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
    startBarriers.sync()
    const alpha = clamp(accumulator * 60, 0, 1)
    syncVisuals(appliedSteer, alpha)
    rivals.sync(alpha, paused ? 0 : dt, juice)
    crowd.update(paused ? 0 : dt, model.position.x, model.position.z, paused || hud.isMuted())
    nitroVisual = truck.flame.update(!paused && nitro.active, dt)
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
    juice.rotorWash(paused ? 0 : dt, heli)
    camera.getWorldDirection(hearDir)
    const replayHear = autoRace && !placeMode && !document.body.classList.contains('hud-free')
      && (race.phase === 'racing' || race.phase === 'finished')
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
      spatial: replayHear,
      listen: { x: camera.position.x, z: camera.position.z, fx: hearDir.x, fz: hearDir.z },
    })
    landingImpact = 0
    hud.setNitro(nitro.amount, nitro.active)
    hud.setSpeed(kmh)
    hud.setBars(suspension)

    // Wide map shot, then one grid overview, then countdown shots on 3/2. The last second eases into the chase cam.
    const counting = race.phase === 'countdown' && cine.armed
    const introBlend = counting && race.intro > 0 ? mapIntroBlend(race.intro) : null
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
      balloons.update(paused ? 0 : dt)
      jetskis.update(paused ? 0 : dt)
      seagulls.update(paused ? 0 : dt, {
        listenX: camera.position.x,
        listenZ: camera.position.z,
        silent: hud.isMuted(),
      })
      flag.update(paused ? 0 : dt)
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
        landCam.y = landCam.yV = landCam.pitch = landCam.pitchV = landCam.roll = landCam.rollV = 0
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
      const side = rig.side * (1 - orbit * 0.85)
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
      const viewRoll = rig.roll + landCam.roll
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
        if (cine.shot !== shotId) {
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
          const glide = introBlend ? 4.2 : 5.2
          const lookGlide = introBlend ? 4.4 : 5.8
          ;[cine.x, cine.vx] = damp(cine.x, cine.vx, target.x, glide, 0.92, dt)
          ;[cine.y, cine.vy] = damp(cine.y, cine.vy, target.y, glide, 0.92, dt)
          ;[cine.z, cine.vz] = damp(cine.z, cine.vz, target.z, glide, 0.92, dt)
          ;[cine.lx, cine.lvx] = damp(cine.lx, cine.lvx, target.lx, lookGlide, 0.9, dt)
          ;[cine.ly, cine.lvy] = damp(cine.ly, cine.lvy, target.ly, lookGlide, 0.9, dt)
          ;[cine.lz, cine.lvz] = damp(cine.lz, cine.lvz, target.lz, lookGlide, 0.9, dt)
          ;[cine.fov, cine.fovV] = damp(cine.fov, cine.fovV, target.fov, introBlend ? 3.2 : 4.4, 0.9, dt)
          ;[cine.roll, cine.rollV] = damp(cine.roll, cine.rollV, target.roll, introBlend ? 2.8 : 3.6, 0.95, dt)
          ;[cine.tilt, cine.tiltV] = damp(cine.tilt, cine.tiltV, target.tilt, introBlend ? 2.6 : 4.6, 0.95, dt)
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

    drone.update(dt, {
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
    if (replayLive && !paused) {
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
    heli.root.visible = replayMode !== 'heli'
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
      const amp = 1.2
      const sway = (buzz ? 0.11 : 0.32) * amp
      const micro = (buzz ? 0.035 : 0.045) * amp
      const wave = (f, phase) => Math.sin(t * f + phase)
      const j = wave(buzz ? 9.5 : 11, 0) * 0.65 + wave(buzz ? 13 : 15.4, 1.2) * 0.35
      camera.translateX((wave(1.3, 0.4) * 0.7 + wave(2.4, 1.7) * 0.3) * sway + j * micro)
      camera.translateY((wave(1.7, 1.1) * 0.65 + wave(3.1, 0.2) * 0.35) * sway * 0.65 + j * micro * 0.6)
      camera.translateZ((wave(0.9, 2) * 0.6 + wave(2.2, 0.8) * 0.4) * sway * 0.45)
      camera.rotateZ((wave(0.8, 0.5) * 0.6 + wave(1.9, 1.4) * 0.4) * (buzz ? 0.02 : 0.016) * amp + j * (buzz ? 0.007 : 0.004) * amp)
      // Pitch around the lens's horizontal axis, above the 20% lift.
      const tilt = amp * 1.55
      camera.rotateX(
        (wave(1.4, 0.9) * 0.7 + wave(2.7, 0.3) * 0.3) * (buzz ? 0.01 : 0.007) * tilt
        + j * 0.003 * tilt
        + wave(buzz ? 0.62 : 0.4, 2.2) * (buzz ? 0.01 : 0.016),
      )
      camera.fov = buzz ? 52 : 42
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
      if (driverHead) {
        driverHead.updateWorldMatrix(true, false)
        driverHead.localToWorld(camera.position.set(0, 0.06, 0.14))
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
      look.copy(camera.position).addScaledVector(forward, 12).addScaledVector(up, -1.4)
      camera.lookAt(look)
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
    if (playView !== 'top') topCam.ready = false

    // Moving the shadow camera by less than a texel makes every shadow edge crawl.
    tmpA.copy(model.position).applyMatrix4(sunView)
    tmpA.x = Math.round(tmpA.x / SHADOW_TEXEL) * SHADOW_TEXEL
    tmpA.y = Math.round(tmpA.y / SHADOW_TEXEL) * SHADOW_TEXEL
    tmpA.applyMatrix4(sunViewInverse)
    sun.target.position.copy(tmpA)
    sun.position.copy(tmpA).add(SUN_OFFSET)

    const pad = latestInput.padName ? `Controller: ${latestInput.padName}` : 'No controller — click the page, then press a button'
    const air = grounded === 0 ? 'In the air' : `${grounded}/4 wheels down`
    const replayLabel = ['game cam', 'helicopter', 'drone', 'crowd', 'fps'][replayCam]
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
    const playerCam = !placeMode && !hudFree && replayMode === 'game' && !introBlend && cineShot < 2
    grade.setNitro(paused || !playerCam ? 0 : nitroVisual)
    try {
      grade.setSun(sunDir)
      grade.render()
    } catch (error) {
      hud.setStatus(error.message || String(error))
      return
    }
    refreshWireHud()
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

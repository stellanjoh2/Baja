import * as THREE from 'three/webgpu'
import { cameraViewMatrix, float, floor, instancedDynamicBufferAttribute, mix, mod, mx_noise_float, positionGeometry, smoothstep, texture, uv, varying, vec2, vec3, vec4 } from 'three/tsl'
import { GATES, groundColorAt, onPavement, terrainHeight, WATER_LEVEL } from './track.js'
import { followRamp, outputFor } from './slowmoAudio.js'
import { aoVeil } from './aoMarks.js'
import { createGravelSpray } from './gravelSpray.js'
import { createSparks } from './sparks.js'
import { createSplinters } from './splinters.js'
import { createTireVoice, sliding } from './tireSound.js'
import { createSunkMotor } from './sunkSound.js'
import { createWoodThuds } from './woodSound.js'
import { createImpactPicker, hitSounds } from './impactSound.js'
import { BEACH_SOUNDS } from './beachSoundMap.js'
import { toTheRight } from './track/math.js'
import { SPRAY } from './pit/crewMoves.js'
import { createWheelGuns } from './wheelGunSound.js'
import { createChargeWave } from './chargeSound.js'
import { assetUrl } from './assetUrl.js'
import { TRACKS } from './tracks.js'
import { PUFF_ACROSS, PUFF_GAIN, PUFF_SHAPES, PUFF_SPAN, puffGeometry, puffTexture } from './puffs.js'

// Sprites, not Points: WebGPU draws point primitives at one pixel regardless of size.
const POOL = 2250
// Front slam speed (m/s) where dust starts, and where the burst is full. A full boost lands at about 7.
const SLAM_MIN = 3
const SLAM_FULL = 7
// Rubber smoke where the nose slams on asphalt, which has no dust to give.
const SLAM_SMOKE = [0.5, 0.5, 0.52]
// Light gray smoke off tires on asphalt, only in a drift or on nitro. Normal driving leaves none.
const TIRE_SMOKE = [0.5, 0.51, 0.54]
// Puffs a second from each tire in a full drift, and from each rear tire on full nitro.
const SMOKE_DRIFT = 60
const SMOKE_NITRO = 50
// Sideways speed of the truck (m/s) where a drift starts, and where it is full. The hardest
// corner without drifting reaches about 2, a handbrake drift 7 to 12.
const DRIFT_START = 2.5
const DRIFT_FULL = 6
// A puff ends once its fade is down to this share of full, instead of staying on at full size unseen.
const FADE_END = 0.02
// Puffs at the lens fade out; one alone can cover the screen. Distance over puff size.
const LENS_GONE = 0.04
const LENS_CLEAR = 0.25
const WIND = { x: 0.7, z: 0.35 }
const WIND_URL = '/sounds/desert-wind.opus'
const NITRO_URL = '/sounds/nitro.opus'
// With the burst for a nitro reward (nitroPortal.js). A placeholder: it hits at once and dies away over 2 s, as the burst does.
const REWARD_URL = '/sounds/270554__littlerobotsoundfactory__warpdrive_02.opus'
const REWARD_LEVEL = 1.5
const START_URL = '/sounds/v8-engine-start.opus'
// Trimmed so the hit is at the very start of the file.
const LAND_URL = '/sounds/wheel-landing.wav'
// The truck hitting water. A slap first, the big hit 0.1 s later, then the drops coming down.
const SPLASH_URL = '/sounds/water-splash.opus'
const SPLASH_LEVEL = 2.96
// Meters a rival's is heard from.
const SPLASH_HEAR = 120
// A wheel hitting a puddle: the same recording higher and cut short, with a hiss of its own on top.
const PUDDLE_LEVEL = 1.1
const PUDDLE_LENGTH = 0.3
const PUDDLE_HEAR = 70
// Soft clipping rounds off its sharpest spikes, so it is louder without a higher peak.
const SPLASH_DRIVE = 2.2
// The engine and the song drop to these shares under it, for this long (s), to leave it room.
const SPLASH_DUCK = 0.4
const SPLASH_DUCK_MUSIC = 0.44
const SPLASH_DUCK_TIME = 0.9
const BUMP_URLS = ['/sounds/car-bump-1.opus', '/sounds/car-bump-2.opus']
const IMPACT_URL = '/sounds/impacts.opus'
// The beach ball's bloops and the yachts' horns, packed by scripts/beach_sounds.py.
const BEACH_URL = '/sounds/beach.opus'
const BALL_LEVEL = 2
// One boot of the ball can be several hits in a row. Within this long (s) only one this many times harder is heard.
const BALL_AGAIN = 0.12
const BALL_HARDER = 1.4
const HORN_LEVEL = 3.9
// Every engine and the song drop to these shares under a horn, for this long (s): until its long note lets go.
const HORN_DUCK = 0.5
const HORN_DUCK_MUSIC = 0.45
const HORN_DUCK_TIME = 2.5
// A 3.8 s loop with SCRAPE_PAD seconds of itself again at each end, so the seam never meets the file's edge.
// Made by scripts/impact_sounds.py.
const SCRAPE_URL = '/sounds/metal-grind.opus'
const SCRAPE_PAD = 0.1
// A full grind at speed, 3 dB over the recording, a little above the engine. Lighter and slower scrapes go down from there.
const SCRAPE_LEVEL = 10 ** (3 / 20)
// m/s along the wall: silent below the first (as the sparks in sparks.js), full from the second.
const SCRAPE_SLOW = 7
const SCRAPE_FAST = 25
// m/s into a wall where the touch is heard as a hit, as in contacts.js.
const WALL_KNOCK = 1.5
// How fast the player's truck meets something (m/s) where the engine makes the most room for the crash: down to
// this share, for this long (s).
const CRASH_FULL = 12
const CRASH_DUCK = 0.5
const CRASH_DUCK_TIME = 0.3
// Physics steps and frames don't line up, so a scrape is held this long (s) after its last step.
const SCRAPE_HOLD = 0.08
const ENGINE_URL = '/sounds/engine-run.opus'
const REV_URLS = [1, 2, 3, 4, 5].map((i) => `/sounds/engine-rev-${i}.opus`)
// Cruise was lost under the wind. Idle stays small; driving is the loud part.
const REV_LEVEL = 2.6
const ENGINE_NEAR = 22
const ENGINE_HEAR = 155
// Slope as heading.y (sine of the truck's pitch): 0.25, about 14 degrees, counts as a full hill.
const ENGINE_GRADE = 4
// The loudest the loop got before slope load existed. Hills never push it past this (music-mix headroom).
const ENGINE_MAX_LEVEL = 2.2 + 4.05 + 0.9
// Pretend gearbox for the note. Each gear runs from its start speed (m/s) to the next one's; the revs
// climb from `base` by `span` across it and fall back at the shift. Top speed is about 34 m/s, nitro more.
const GEARS = [
  { from: 0, base: 0, span: 0.44 },
  { from: 8, base: 0.14, span: 0.36 },
  { from: 15, base: 0.24, span: 0.3 },
  { from: 23, base: 0.32, span: 0.24 },
  { from: 31, base: 0.38, span: 0.2, to: 42 },
]
// Speed under a gear's start (m/s) before it drops a gear, so it never hunts at a shift point.
const GEAR_HOLD = 1.6
// The note dips and goes quiet for a moment while the clutch is out.
const SHIFT_TIME = 0.11
const SHIFT_LEVEL = 0.5
// A rival beside you, relative to the cockpit loop.
const RIVAL_ENGINE = 0.62
const START_CROWD_URL = '/sounds/735058__kevp888__240414_191448_it_supporters_during_basketball_game_in_florence.opus'
// The wind take peaks around -39 dBFS, so this is mostly makeup. It stays a bed under the song.
const WIND_LEVEL = 0.55 * 10 ** (22 / 20)
const NITRO_LEVEL = 0.9
const RIVAL_NITRO_LEVEL = 0.7
// The player's nitro whistle, in dB over the recording (3.5 is 1.5 times as loud, 10.5 is 3.4 times), from this
// frequency up. The boom under it stays as it is: it would only push the limiter down on everything.
const NITRO_WHISTLE = 10.5
const NITRO_WHISTLE_FROM = 1500
// Rival nitro: full volume nearby, silent past HEAR.
const NITRO_NEAR = 16
const NITRO_HEAR = 90
// Straight to the output, in front of the 0.2 master bus, so the crank reads over crowd and heli.
const START_LEVEL = 0.55
// First 20s of the long idle take. Hold plus fade has to stay inside that.
const START_HOLD = 10
const START_FADE = 3
// The song lands about 7 dB over one car on the gas and 5 dB over a full pack. It already leans on the limiter a little,
// so to bring it further out, lower ENGINE_MIX.
// The files (tracks.js) are mastered to about -10 LUFS for this level, and cut to whole bars so they loop on the beat.
const MUSIC_LEVEL = 0.42 * 10 ** (19.5 / 20)
// The song steps back to this share while a driver or Buzz talks.
const TALK_DUCK_MUSIC = 0.4
// Between two songs on the radio: at least this long of static (s), this loud. It holds until the next song is decoded,
// or for TUNE_MAX if that never happens.
const TUNE_TIME = 0.32
const TUNE_MAX = 2
const TUNE_LEVEL = 1.1
// Per axle. Front and rear each play their own hit, the rear a little deeper.
// It has to come out over the truck's own engine, which peaks far above the other sounds.
const LAND_LEVEL = 3.6
const LAND_REAR_RATE = 0.88
// The take is nearly all bass. Pushing it into soft clipping adds the overtones small speakers can play.
const LAND_DRIVE = 4
// The truck's engine drops to this share for a moment under the hit, less for a soft one.
const LAND_DUCK = 0.4
const LAND_DUCK_TIME = 0.22
const BUMP_LEVEL = 1.9
// The pit crew's wheel guns, and how high each of the four sounds.
const GUN_LEVEL = 0.5
const CLUNK_LEVEL = 0.75
// The player's own stop is up front: everything the crew does is this much louder, and the song steps back to this share.
const PIT_LOUD = 2.6
// The nitro light running over the full truck (chargeSound.js).
const CHARGE_LEVEL = 1.5
const PIT_DUCK_MUSIC = 0.32
const GUN_PITCH = [1, 1.07, 0.94, 1.13]
// Bumps between two rivals: full volume nearby, silent past HEAR.
const BUMP_NEAR = 12
const BUMP_HEAR = 70
// Overrun pops: the first crack from the homemade gunshot take.
// That take is clipped, so this gain keeps a pop under the engine. Gone past HEAR.
const POP_URL = '/sounds/exhaust-pop.opus'
const CRACKLE_LEVEL = 0.84
const CRACKLE_NEAR = 16
const CRACKLE_HEAR = 78
// Supporters parked on the finish line. Full in the grid, gone once the road has left them behind.
// The lap folds back within about 215 m, so the tail has to end inside that or it never leaves.
const START_CROWD_LEVEL = 1.45
const START_CROWD_NEAR = 28
const START_CROWD_HEAR = 150

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v))
}

function rand(a, b) {
  return a + Math.random() * (b - a)
}

// The volume channels under the master: see setVolumes.
const BUSES = ['engine', 'sfx', 'music', 'world']
// All engines, revs and exhaust pops together, 3 dB down so a pack doesn't bury the song.
const ENGINE_MIX = 10 ** (-3 / 20)

function busLevel(name, volume) {
  return name === 'engine' ? volume * ENGINE_MIX : volume
}

export function createJuice(scene) {
  const volumes = { engine: 1, sfx: 1, music: 1, world: 1 }
  const offsets = new Float32Array(POOL * 3)
  const sizes = new Float32Array(POOL)
  const alphas = new Float32Array(POOL)
  const spins = new Float32Array(POOL)
  const shades = new Float32Array(POOL)
  const tints = new Float32Array(POOL * 3)
  const motes = []
  for (let i = 0; i < POOL; i++) {
    offsets[i * 3 + 1] = -999
    motes.push({
      x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0,
      life: 0, max: 1, floor: 0, size0: 0, size1: 0, peak: 0, spin: 0, spinRate: 0, drag: 2.4,
    })
  }

  const offsetAttr = new THREE.InstancedBufferAttribute(offsets, 3)
  const sizeAttr = new THREE.InstancedBufferAttribute(sizes, 1)
  const alphaAttr = new THREE.InstancedBufferAttribute(alphas, 1)
  const spinAttr = new THREE.InstancedBufferAttribute(spins, 1)
  const shadeAttr = new THREE.InstancedBufferAttribute(shades, 1)
  const tintAttr = new THREE.InstancedBufferAttribute(tints, 3)

  const material = aoVeil(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false }))
  const offset = instancedDynamicBufferAttribute(offsetAttr)
  const size = instancedDynamicBufferAttribute(sizeAttr)
  const shade = instancedDynamicBufferAttribute(shadeAttr)
  const depth = cameraViewMatrix.mul(vec4(offset, 1)).z.negate()
  const lens = smoothstep(float(LENS_GONE), float(LENS_CLEAR), depth.div(size.max(0.001)))
  material.positionNode = offset
  // Zero size once fully faded, so it draws no pixels at all.
  material.scaleNode = size.mul(lens.greaterThan(0).select(float(1), float(0)))
  material.rotationNode = instancedDynamicBufferAttribute(spinAttr)
  // Everything but the texture read is per puff, so it runs per corner, not per pixel.
  const shape = floor(shade.mul(PUFF_SHAPES)).min(PUFF_SHAPES - 1)
  const tile = vec2(mod(shape, PUFF_ACROSS), floor(shape.div(PUFF_ACROSS)))
  const puffUv = varying(positionGeometry.xy.div(PUFF_SPAN).add(0.5).add(tile).div(PUFF_ACROSS))
  const puffAlpha = varying(instancedDynamicBufferAttribute(alphaAttr).mul(lens).mul(PUFF_GAIN))
  material.colorNode = varying(instancedDynamicBufferAttribute(tintAttr).mul(mix(float(0.85), float(1.15), shade)))
  material.opacityNode = texture(puffTexture(), puffUv).r.mul(puffAlpha).clamp(0, 1)

  const dust = new THREE.Sprite(material)
  dust.geometry = puffGeometry()
  dust.count = POOL
  dust.frustumCulled = false
  dust.renderOrder = 2
  scene.add(dust)
  const gravel = createGravelSpray(scene)
  const sparks = createSparks(scene)
  const splinters = createSplinters(scene, spawn)

  // The sprites are unlit, so ground albedo is scaled by the light flat sunlit ground receives (setLight).
  const light = [0.77, 0.48, 0.24]
  const emit = [0, 0, 0, 0]
  let washEmit = 0
  const washColor = [0, 0, 0]
  let cursor = 0
  let alive = 0
  let ctx = null
  let nodes = null
  let audioFailed = false
  let muted = false
  let musicOn = true
  let windRaw = null
  let windStarting = null
  let nitroRaw = null
  let nitroBuffer = null
  const playerNitro = { source: null, gain: null }
  const rivalNitros = []
  let startRaw = null
  let startBuffer = null
  let startDecoding = null
  let startWanted = false
  let startStopAt = 0
  let startSource = null
  let startGain = null
  let startCrowdRaw = null
  let startCrowdBuffer = null
  let startCrowdSource = null
  let startCrowdGain = null
  let startCrowdFilter = null
  let startCrowdPan = null
  // One { raw, buffer, decoding } per song. Only the one on the radio is kept decoded: a song is about 30 MB.
  const songs = new Map(TRACKS.map(({ id }) => [id, { raw: null, buffer: null, decoding: null }]))
  let track = TRACKS[0].id
  let musicSource = null
  let musicGain = null
  let musicLive = false
  // When the first song of the race began. All of them run from there, so a song left and tuned in to again has moved on.
  let radioSince = null
  let tunedAt = 0
  let tuning = null
  let inPit = false
  const bursts = []
  const listener = { x: 0, z: 0, fx: 0, fz: 1 }
  // One-shot samples: { raw, buffer, decoding } per file.
  const landSample = { raw: null, buffer: null, decoding: null }
  const softClip = (drive) => new Float32Array(1025).map((_, i) => Math.tanh(drive * (i / 512 - 1)) / Math.tanh(drive))
  const landCurve = softClip(LAND_DRIVE)
  const splashCurve = softClip(SPLASH_DRIVE)
  let splashUntil = 0
  const landDuck = { until: 0, level: 1 }
  // How well the live camera hears the player's truck, 0..1.
  let playerHear = 1
  // The last water hits, while they sound, to cut off as the lens goes under.
  let splashVoices = []
  const splashSample = { raw: null, buffer: null, decoding: null }
  const bumpSamples = BUMP_URLS.map(() => ({ raw: null, buffer: null, decoding: null }))
  const engineSample = { raw: null, buffer: null, decoding: null }
  const impactSample = { raw: null, buffer: null, decoding: null }
  const impacts = createImpactPicker()
  const beachSample = { raw: null, buffer: null, decoding: null }
  const lastBall = { take: 0, at: -1, speed: 0 }
  let hornUntil = 0
  const scrapeSample = { raw: null, buffer: null, decoding: null }
  const scrapeVoice = { source: null, gain: null, level: 0, pace: 0, hold: 0 }
  const revSamples = REV_URLS.map(() => ({ raw: null, buffer: null, decoding: null }))
  const rewardSample = { raw: null, buffer: null, decoding: null }
  const popSample = { raw: null, buffer: null, decoding: null }
  const playerEngine = { source: null, gain: null, pan: null, rev: null, cursor: 0, detune: 1, phase: 0.2 }
  const rivalEngines = []
  ;[
    [LAND_URL, landSample],
    [SPLASH_URL, splashSample],
    ...BUMP_URLS.map((url, i) => [url, bumpSamples[i]]),
    [ENGINE_URL, engineSample],
    [IMPACT_URL, impactSample],
    [BEACH_URL, beachSample],
    [SCRAPE_URL, scrapeSample],
    [POP_URL, popSample],
    ...REV_URLS.map((url, i) => [url, revSamples[i]]),
  ].forEach(([url, sample]) => {
    fetch(assetUrl(url))
      .then((res) => res.arrayBuffer())
      .then((data) => {
        sample.raw = data
      })
      .catch(() => {})
  })
  fetch(assetUrl(NITRO_URL))
    .then((res) => res.arrayBuffer())
    .then((data) => {
      nitroRaw = data
    })
    .catch(() => {})
  fetch(assetUrl(START_URL))
    .then((res) => (res.ok ? res.arrayBuffer() : null))
    .then((data) => {
      startRaw = data
      primeStart()
    })
    .catch(() => {})
  fetch(assetUrl(START_CROWD_URL))
    .then((res) => (res.ok ? res.arrayBuffer() : null))
    .then((data) => {
      startCrowdRaw = data
    })
    .catch(() => {})
  // The wind bed and the songs are the biggest sounds and neither plays before the first input,
  // so they wait until the world is built instead of competing with the models for bandwidth.
  let bedsRequested = false
  function loadBeds() {
    if (bedsRequested) return
    bedsRequested = true
    fetch(assetUrl(REWARD_URL))
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .then((data) => {
        rewardSample.raw = data
      })
      .catch(() => {})
    fetch(assetUrl(WIND_URL))
      .then((res) => res.arrayBuffer())
      .then((data) => {
        windRaw = data
      })
      .catch(() => {})
    loadSongs()
  }

  // One at a time, the chosen one first.
  async function loadSongs() {
    for (const { id, url } of [...TRACKS].sort((a, b) => (b.id === track) - (a.id === track))) {
      try {
        const res = await fetch(assetUrl(url))
        if (res.ok) songs.get(id).raw = await res.arrayBuffer()
      } catch (err) {}
    }
  }

  const tip = new THREE.Vector3()

  function spawn(color, x, y, z, vx, vy, vz, max, size0, size1, peak, drag = 2.4) {
    const slot = cursor
    const m = motes[slot]
    cursor = (cursor + 1) % POOL
    m.x = x
    m.y = y
    m.z = z
    m.vx = vx
    m.vy = vy
    m.vz = vz
    m.life = max
    m.max = max
    m.floor = y - 0.1
    m.size0 = size0
    m.size1 = size1
    m.peak = peak
    m.spin = Math.random() * Math.PI * 2
    m.spinRate = rand(-0.6, 0.6)
    m.drag = drag
    shades[slot] = Math.random()
    tints[slot * 3] = color[0] * light[0]
    tints[slot * 3 + 1] = color[1] * light[1]
    tints[slot * 3 + 2] = color[2] * light[2]
  }

  // Soot needs its own sprites. Dust stays partly see-through, so a black puff
  // there just disappears into the sand. These have a solid dark core.
  const SMOKE_N = 128
  const smokeOff = new Float32Array(SMOKE_N * 3)
  const smokeSize = new Float32Array(SMOKE_N)
  const smokeAlpha = new Float32Array(SMOKE_N)
  const smokeSpin = new Float32Array(SMOKE_N)
  const smokeShade = new Float32Array(SMOKE_N)
  const smokeMotes = []
  for (let i = 0; i < SMOKE_N; i++) {
    smokeOff[i * 3 + 1] = -999
    smokeMotes.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size0: 0, size1: 0, spin: 0, spinRate: 0 })
  }
  let smokeCursor = 0
  const smokeOffAttr = new THREE.InstancedBufferAttribute(smokeOff, 3)
  const smokeSizeAttr = new THREE.InstancedBufferAttribute(smokeSize, 1)
  const smokeAlphaAttr = new THREE.InstancedBufferAttribute(smokeAlpha, 1)
  const smokeSpinAttr = new THREE.InstancedBufferAttribute(smokeSpin, 1)
  const smokeShadeAttr = new THREE.InstancedBufferAttribute(smokeShade, 1)
  const smokeMat = new THREE.SpriteNodeMaterial({
    transparent: true,
    depthWrite: false,
    fog: false,
    toneMapped: false,
  })
  aoVeil(smokeMat)
  smokeMat.positionNode = instancedDynamicBufferAttribute(smokeOffAttr)
  smokeMat.scaleNode = instancedDynamicBufferAttribute(smokeSizeAttr)
  smokeMat.rotationNode = instancedDynamicBufferAttribute(smokeSpinAttr)
  const smokeShadeN = instancedDynamicBufferAttribute(smokeShadeAttr)
  const smokeUv = uv().sub(0.5)
  const smokeDist = smokeUv.length()
  const smokeRadial = float(1).sub(smoothstep(float(0), float(0.5), smokeDist))
  const smokeLumps = mx_noise_float(vec3(smokeUv.mul(3.2), smokeShadeN.mul(23))).mul(0.5).add(0.5)
  const smokeCore = float(1).sub(smoothstep(float(0.06), float(0.42), smokeDist))
  smokeMat.colorNode = vec3(0.05, 0.048, 0.046)
  smokeMat.opacityNode = smokeRadial.mul(mix(float(0.45), float(0.8), smokeLumps)).add(smokeCore.mul(0.9)).mul(instancedDynamicBufferAttribute(smokeAlphaAttr)).clamp(0, 1)
  const smokeSprite = new THREE.Sprite(smokeMat)
  smokeSprite.count = SMOKE_N
  smokeSprite.frustumCulled = false
  smokeSprite.renderOrder = 3
  scene.add(smokeSprite)

  function spawnSmoke(x, y, z, vx, vy, vz, max, size0, size1) {
    const slot = smokeCursor
    smokeCursor = (smokeCursor + 1) % SMOKE_N
    const m = smokeMotes[slot]
    m.x = x
    m.y = y
    m.z = z
    m.vx = vx
    m.vy = vy
    m.vz = vz
    m.life = max
    m.max = max
    m.size0 = size0
    m.size1 = size1
    m.spin = Math.random() * Math.PI * 2
    m.spinRate = rand(-0.8, 0.8)
    smokeShade[slot] = Math.random()
  }

  function updateSmoke(step) {
    let dirty = false
    for (let i = 0; i < SMOKE_N; i++) {
      const m = smokeMotes[i]
      const p = i * 3
      if (m.life <= 0) {
        if (smokeSize[i] !== 0) {
          smokeOff[p + 1] = -999
          smokeSize[i] = 0
          smokeAlpha[i] = 0
          dirty = true
        }
        continue
      }
      dirty = true
      m.life -= step
      if (m.life <= 0) {
        m.life = 0
        continue
      }
      const drag = Math.exp(-1.1 * step)
      m.vx = (m.vx - WIND.x) * drag + WIND.x
      m.vz = (m.vz - WIND.z) * drag + WIND.z
      m.vy = m.vy * drag - 0.55 * step
      m.x += m.vx * step
      m.y += m.vy * step
      m.z += m.vz * step
      m.spin += m.spinRate * step
      const age = 1 - m.life / m.max
      const fadeIn = clamp(age / 0.05, 0, 1)
      const fadeOut = (1 - age) * (1 - age)
      const grow = 1 - (1 - age) * (1 - age) * (1 - age)
      smokeOff[p] = m.x
      smokeOff[p + 1] = m.y + grow * m.size1 * 0.12
      smokeOff[p + 2] = m.z
      smokeSize[i] = m.size0 + (m.size1 - m.size0) * grow
      smokeAlpha[i] = fadeIn * fadeOut
      smokeSpin[i] = m.spin
    }
    if (!dirty) return
    smokeOffAttr.needsUpdate = true
    smokeSizeAttr.needsUpdate = true
    smokeAlphaAttr.needsUpdate = true
    smokeSpinAttr.needsUpdate = true
    smokeShadeAttr.needsUpdate = true
  }

  // Rubber on asphalt: billows in a drift and behind the rear tires on nitro.
  function tireSmoke(step, sample, emit, i, ground) {
    const w = sample.wheels[i]
    const vel = sample.velocity
    const sideways = Math.abs(sample.heading.z * vel.x - sample.heading.x * vel.z)
    const drifting = sliding(w, ground) * clamp((sideways - DRIFT_START) / (DRIFT_FULL - DRIFT_START), 0, 1)
    const nitro = w.front ? 0 : clamp(sample.nitro ?? 0, 0, 1)
    const thick = Math.max(drifting, nitro)
    if (thick < 0.05) {
      emit[i] = 0
      return
    }
    // Rivals are thinned less than their dust: at a quarter the trail falls apart into dots.
    const thin = Math.sqrt(sample.rate ?? 1)
    emit[i] += Math.max(SMOKE_DRIFT * drifting, SMOKE_NITRO * nitro) * thin * step
    while (emit[i] >= 1) {
      emit[i] -= 1
      // It hangs where the tire left it, so a drift draws its line on the road.
      const carry = rand(0.1, 0.3)
      const drift = 0.5 + thick
      spawn(
        TIRE_SMOKE,
        w.x + rand(-0.2, 0.2), w.y + rand(0.05, 0.2), w.z + rand(-0.2, 0.2),
        vel.x * carry + rand(-0.8, 0.8) * drift,
        rand(0.3, 0.8) + thick * rand(0.4, 1.3),
        vel.z * carry + rand(-0.8, 0.8) * drift,
        rand(0.9, 1.6) + thick * rand(0.6, 1.4),
        rand(0.6, 0.9),
        rand(1.8, 2.8) + thick * rand(1, 2),
        rand(0.13, 0.2) + thick * rand(0.35, 0.5),
      )
    }
  }

  function tireDust(step, sample, emit) {
    const vel = sample.velocity
    const ground = Math.hypot(vel.x, vel.z)
    const hx = sample.heading.x
    const hz = sample.heading.z
    for (let i = 0; i < sample.wheels.length; i++) {
      const w = sample.wheels[i]
      if (!w.grounded) {
        emit[i] = 0
        continue
      }
      if (w.paved) {
        tireSmoke(step, sample, emit, i, ground)
        continue
      }
      const slip = Math.min(w.slip, 20)
      // Squared so a crawl leaves a wisp and only real speed raises a cloud.
      const pace = clamp((ground - 1.5) / 25, 0, 1)
      // Trimmed about half from 214 / 5.6 / 236: stacked clouds behind rivals cost too much fill rate.
      // POOL was cut to match, since a full pack at speed fills it.
      let rate = pace * pace * 105 + slip * 2.7 * pace
      if (!w.front) rate *= 1.35
      rate *= sample.rate ?? 1
      emit[i] += Math.min(rate, 115) * step
      // Rear tires spinning faster than the ground throw a rooster tail backwards.
      const throwBack = w.front ? 0.4 : 1 + slip * 0.35
      while (emit[i] >= 1) {
        emit[i] -= 1
        const carry = rand(0.15, 0.45)
        const kick = rand(0.4, 1.6) * throwBack
        const lift = rand(0.5, 1.6) + ground * rand(0.03, 0.08) + slip * 0.08
        const side = rand(-1.4, 1.4) * (0.5 + ground * 0.04)
        const grow = (rand(2.8, 5.2) + ground * 0.08) * (0.4 + pace * 0.6)
        spawn(
          w.color,
          w.x + rand(-0.3, 0.3), w.y + rand(0.05, 0.25), w.z + rand(-0.3, 0.3),
          vel.x * carry - hx * kick - hz * side,
          lift,
          vel.z * carry - hz * kick + hx * side,
          (rand(2, 4.2) + ground * 0.04) * (0.5 + pace * 0.5),
          rand(0.4, 0.8),
          grow,
          rand(0.6, 0.9) * (0.35 + pace * 0.65),
        )
      }
    }
  }

  function landingBurst(sample) {
    if (sample.wheels.every((w) => w.paved)) return
    const n = Math.min(96, 18 + sample.impact * 5.2) | 0
    for (let k = 0; k < n; k++) {
      const a = Math.random() * Math.PI * 2
      const spread = rand(0.4, 2)
      const kick = rand(2, 6) * clamp(sample.impact / 6, 0.6, 1.8)
      spawn(
        sample.wheels[k % sample.wheels.length].color,
        sample.position.x + Math.cos(a) * spread, sample.position.y + rand(0.1, 0.4), sample.position.z + Math.sin(a) * spread,
        Math.cos(a) * kick + sample.velocity.x * 0.3, rand(0.6, 2.4), Math.sin(a) * kick + sample.velocity.z * 0.3,
        rand(1.6, 3.4), rand(0.5, 1), rand(3, 5.5), rand(0.6, 0.9),
      )
    }
  }

  // The nose slapping down after a boost: each front tire blasts a fan of dust out to its own side.
  // It keeps most of the truck's speed and rises past the fenders, or the chase camera never sees it.
  // Soft touchdowns stay clean. On asphalt it is only a faint gray puff.
  function frontSlamBurst(sample) {
    const hard = clamp((sample.frontSlam - SLAM_MIN) / (SLAM_FULL - SLAM_MIN), 0, 1)
    if (hard <= 0) return
    const hx = sample.heading.x
    const hz = sample.heading.z
    const vel = sample.velocity
    const n = Math.round((10 + 22 * hard) * (sample.slamShare ?? 1))
    for (const w of sample.wheels) {
      if (!w.front) continue
      const puffs = w.paved ? Math.ceil(n * 0.35) : n
      const thin = w.paved ? 0.3 : 1
      const slow = w.paved ? 0.5 : 1
      const out = Math.sign((w.x - sample.position.x) * hz - (w.z - sample.position.z) * hx) || 1
      for (let k = 0; k < puffs; k++) {
        const a = rand(-1.3, 1.3)
        const side = Math.cos(a) * out
        const along = Math.sin(a)
        const dx = hz * side + hx * along
        const dz = -hx * side + hz * along
        const kick = rand(2, 6.5) * (0.6 + 0.6 * hard) * slow
        spawn(
          w.paved ? SLAM_SMOKE : w.color,
          w.x + dx * rand(0.2, 0.7), w.y + rand(0.05, 0.3), w.z + dz * rand(0.2, 0.7),
          dx * kick + vel.x * 0.85, rand(1, 6) * (0.6 + 0.6 * hard) * slow, dz * kick + vel.z * 0.85,
          rand(1.4, 3), rand(0.3, 0.55), rand(1.6, 3) * (0.7 + 0.4 * hard), rand(0.75, 1) * thin,
        )
      }
    }
  }

  function updateDust(dt, sample) {
    const step = sample.paused ? 0 : clamp(dt, 0, 0.05)
    if (step > 0) {
      if (sample.impact > 2.5) landingBurst(sample)
      else if (sample.frontSlam > SLAM_MIN) frontSlamBurst(sample)
      tireDust(step, sample, emit)
      gravel.spray(step, sample, sample.nitro)
    }
    gravel.update(step)
    sparks.update(step)
    splinters.update(step)

    alive = 0
    for (let i = 0; i < POOL; i++) {
      const m = motes[i]
      const p = i * 3
      if (m.life <= 0) {
        if (sizes[i] !== 0) {
          offsets[p + 1] = -999
          sizes[i] = 0
          alphas[i] = 0
        }
        continue
      }
      m.life -= step
      if (m.life <= 0) {
        m.life = 0
        continue
      }
      alive++
      const drag = Math.exp(-m.drag * step)
      m.vx = (m.vx - WIND.x) * drag + WIND.x
      m.vz = (m.vz - WIND.z) * drag + WIND.z
      m.vy = m.vy * drag - 0.35 * step
      m.x += m.vx * step
      m.y += m.vy * step
      m.z += m.vz * step
      if (m.y < m.floor) { m.y = m.floor; m.vy = 0 }
      m.spin += m.spinRate * step

      const age = 1 - m.life / m.max
      const fadeIn = clamp(age / 0.08, 0, 1)
      const fadeOut = ((1 - age) * (1 - age) - FADE_END) / (1 - FADE_END)
      if (fadeOut <= 0) {
        m.life = 0
        offsets[p + 1] = -999
        sizes[i] = 0
        alphas[i] = 0
        continue
      }
      const grow = 1 - (1 - age) * (1 - age) * (1 - age)
      offsets[p] = m.x
      offsets[p + 1] = m.y + grow * m.size1 * 0.25
      offsets[p + 2] = m.z
      sizes[i] = m.size0 + (m.size1 - m.size0) * grow
      alphas[i] = m.peak * fadeIn * fadeOut
      spins[i] = m.spin
    }
    offsetAttr.needsUpdate = true
    sizeAttr.needsUpdate = true
    alphaAttr.needsUpdate = true
    spinAttr.needsUpdate = true
    shadeAttr.needsUpdate = true
    tintAttr.needsUpdate = true
    updateSmoke(step)
  }

  function count() {
    return alive
  }

  function build(context) {
    const master = context.createGain()
    master.gain.value = muted ? 0 : 0.2
    // Only the stacked peaks (boost on top of the car and the song). Cruise and music stay under it.
    const limiter = context.createDynamicsCompressor()
    limiter.threshold.value = -4
    limiter.knee.value = 3
    limiter.ratio.value = 12
    limiter.attack.value = 0.003
    limiter.release.value = 0.15
    master.connect(limiter)
    limiter.connect(outputFor(context))
    // One channel per kind of sound, under the master, for the volume settings.
    const buses = {}
    for (const name of BUSES) {
      buses[name] = context.createGain()
      buses[name].gain.value = busLevel(name, volumes[name])
      buses[name].connect(master)
    }
    // The engine start goes straight to the output, in front of the master (START_LEVEL), so it has its
    // own gain that follows the engine volume and mute.
    const crank = context.createGain()
    crank.gain.value = muted ? 0 : volumes.engine
    crank.connect(outputFor(context))
    const noise = context.createBuffer(1, context.sampleRate, context.sampleRate)
    const data = noise.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1

    const slideSource = context.createBufferSource()
    slideSource.buffer = noise
    slideSource.loop = true
    const slideFilter = context.createBiquadFilter()
    slideFilter.type = 'bandpass'
    slideFilter.frequency.value = 1600
    slideFilter.Q.value = 0.6
    const slideGain = context.createGain()
    slideGain.gain.value = 0
    slideSource.connect(slideFilter)
    slideFilter.connect(slideGain)
    slideGain.connect(buses.sfx)
    slideSource.start()

    const tires = createTireVoice(context)
    tires.out.connect(buses.sfx)
    const wood = createWoodThuds(context, buses.sfx)

    return { master, noise, slideFilter, slideGain, buses, crank, tires, wood, guns: createWheelGuns(ctx), charge: createChargeWave(ctx) }
  }

  async function startWind() {
    if (!nodes || nodes.windGain || !windRaw || !ctx) return
    try {
      const buffer = await ctx.decodeAudioData(windRaw.slice(0))
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.loop = true
      const windGain = ctx.createGain()
      windGain.gain.value = muted ? 0 : WIND_LEVEL
      source.connect(windGain)
      windGain.connect(nodes.buses.world)
      source.start()
      nodes.windGain = windGain
    } catch (err) {}
  }

  async function decodeNitro() {
    if (nitroBuffer || !nitroRaw || !ctx) return
    try {
      nitroBuffer = await ctx.decodeAudioData(nitroRaw.slice(0))
    } catch (err) {}
  }

  // Decode during the load, before Play, so the crank is ready on the first frame of the intro.
  function primeStart() {
    if (startBuffer || startDecoding || !startRaw || audioFailed) return
    const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!Ctor) return
    try {
      if (!ctx) ctx = new Ctor()
      decodeStart()
    } catch (err) {}
  }

  function decodeStart() {
    if (startBuffer || !startRaw || !ctx) return startDecoding
    if (startDecoding) return startDecoding
    startDecoding = ctx.decodeAudioData(startRaw.slice(0))
      .then((buffer) => {
        startBuffer = buffer
        if (startWanted) engineStart()
      })
      .catch(() => {})
      .finally(() => { startDecoding = null })
    return startDecoding
  }

  async function decodeStartCrowd() {
    if (startCrowdBuffer || !startCrowdRaw || !ctx) return
    try {
      startCrowdBuffer = await ctx.decodeAudioData(startCrowdRaw.slice(0))
    } catch (err) {}
  }

  function decodeSample(sample) {
    if (sample.buffer || sample.decoding || !sample.raw || !ctx) return
    sample.decoding = ctx.decodeAudioData(sample.raw.slice(0))
      .then((buffer) => { sample.buffer = buffer })
      .catch(() => {})
      .finally(() => { sample.decoding = null })
  }

  // spot: play only this part of the buffer, [start, length] in seconds.
  function playSample(buffer, level, rate, curve = null, spot = []) {
    const now = ctx.currentTime
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate
    const gain = ctx.createGain()
    gain.gain.value = level
    let shaper = null
    if (curve) {
      shaper = ctx.createWaveShaper()
      shaper.curve = curve
      source.connect(shaper)
      shaper.connect(gain)
    } else source.connect(gain)
    gain.connect(nodes.buses.sfx)
    source.start(now, ...spot)
    bursts.push(gain)
    source.onended = () => {
      try { source.disconnect(); shaper?.disconnect(); gain.disconnect() } catch (err) {}
      const index = bursts.indexOf(gain)
      if (index >= 0) bursts.splice(index, 1)
    }
    return { source, gain }
  }

  // One axle touching down after a jump. impact: how fast it was dropping, in m/s.
  function landing(impact, rear) {
    if (!nodes || muted || !ctx) return
    try {
      if (!landSample.buffer) {
        thump(impact)
        return
      }
      const hard = clamp((impact - 1.5) / 11, 0, 1)
      // Big drops play a little lower so they sound heavier.
      const rate = (1.06 - hard * 0.12) * (rear ? LAND_REAR_RATE : 1) * rand(0.98, 1.02)
      playSample(landSample.buffer, LAND_LEVEL * (0.25 + 0.75 * hard) * playerHear, rate, landCurve)
      const under = 1 - (1 - LAND_DUCK) * clamp(0.4 + hard, 0, 1)
      landDuck.level = ctx.currentTime < landDuck.until ? Math.min(landDuck.level, under) : under
      landDuck.until = ctx.currentTime + LAND_DUCK_TIME
    } catch (err) {}
  }

  // The player earned nitro. strength: 0 to 1, as strong as the burst on the screen.
  function reward(strength = 1) {
    if (!nodes || muted || !ctx || !rewardSample.buffer) return
    try {
      playSample(rewardSample.buffer, REWARD_LEVEL * strength * playerHear, rand(0.97, 1.03))
    } catch (err) {}
  }

  // The light of a full tank runs over the player's truck. ramped: with the pit stop's time ramps on.
  function charge(ramped) {
    if (!nodes || muted || !ctx) return
    try {
      const buffer = nodes.charge.pick(ramped ? 'ramped' : 'plain')
      if (buffer) playSample(buffer, CHARGE_LEVEL * playerHear, 1)
    } catch (err) {}
  }

  // strength: closing speed in m/s. Position is only used when the player is not involved.
  function bump(strength, x, z, involvesPlayer) {
    if (!nodes || muted || !ctx || strength < 1) return
    try {
      const ready = bumpSamples.filter((s) => s.buffer)
      if (!ready.length) return
      let level = BUMP_LEVEL * clamp(0.15 + (strength - 1) / 10, 0.15, 1)
      if (!involvesPlayer) {
        const d = Math.hypot(x - listener.x, z - listener.z)
        if (d >= BUMP_HEAR) return
        const fade = clamp((BUMP_HEAR - d) / (BUMP_HEAR - BUMP_NEAR), 0, 1)
        level *= fade * fade
      }
      const sample = ready[(Math.random() * ready.length) | 0]
      playSample(sample.buffer, level, rand(0.88, 1.1) - clamp(strength / 40, 0, 0.15))
    } catch (err) {}
  }

  // A truck's body hitting another truck or something hard: metal (impactSound.js), on top of bump().
  // strength: how fast they met, m/s. wall: stone, rock or a barrier. slide: how fast two trucks passed each other, m/s.
  function crash(strength, x, z, involvesPlayer, { wall = false, slide = 0 } = {}) {
    if (!nodes || muted || !ctx || !impactSample.buffer || strength < 1) return
    try {
      const d = Math.hypot(x - listener.x, z - listener.z)
      const fade = clamp((BUMP_HEAR - d) / (BUMP_HEAR - BUMP_NEAR), 0, 1)
      const hear = involvesPlayer ? playerHear : fade * fade * playerHear
      if (hear < 0.01) return
      const now = ctx.currentTime
      const hard = clamp((strength - 1) / (CRASH_FULL - 1), 0, 1)
      if (involvesPlayer) {
        const under = 1 - (1 - CRASH_DUCK) * hard
        landDuck.level = now < landDuck.until ? Math.min(landDuck.level, under) : under
        landDuck.until = Math.max(landDuck.until, now + CRASH_DUCK_TIME)
      }
      if (wall && impacts.heard(strength, x, z, now)) return
      for (const { kind, level } of hitSounds(strength, { wall, slide })) {
        // Harder hits play a little lower, so they sound heavier.
        playSample(impactSample.buffer, level * hear, rand(0.95, 1.07) - 0.08 * hard, null, impacts.take(kind))
      }
    } catch (err) {}
  }

  // A truck through a wooden fence: a thud for every plank and post (woodSound.js), on top of bump().
  function woodBreak(broke, speed, x, z, involvesPlayer) {
    if (!nodes || muted || !ctx) return
    try {
      const dx = x - listener.x
      const dz = z - listener.z
      const d = Math.hypot(dx, dz)
      const fade = clamp((BUMP_HEAR - d) / (BUMP_HEAR - BUMP_NEAR), 0, 1)
      const hear = involvesPlayer ? playerHear : fade * fade
      if (hear < 0.01) return
      const pan = involvesPlayer || d < 1 ? 0 : toTheRight(dx, dz, listener.fx, listener.fz) * 0.6
      nodes.wood.hit(broke, speed, hear, pan, involvesPlayer)
    } catch (err) {}
  }

  // One physics step of one truck rubbing something: sparks, or dust and splinters off
  // wood, and the scrape heard from here. One voice does for all trucks and follows the loudest.
  // Wood and cones (softProps.js) and trucks rubbing each other make no scrape sound here; trucks get theirs on impact, from crash().
  // The first touch of anything hard is a knock of its own.
  function scrape(step, touch) {
    ;(touch.wood ? splinters : sparks).scrape(step, touch)
    if (touch.rub != null || touch.soft) return
    if (touch.first && touch.into >= WALL_KNOCK) crash(touch.into, touch.x, touch.z, false, { wall: true })
    const at = touch.vx * touch.nx + touch.vz * touch.nz
    const along = Math.hypot(touch.vx - at * touch.nx, touch.vz - at * touch.nz)
    const pace = clamp((along - SCRAPE_SLOW) / (SCRAPE_FAST - SCRAPE_SLOW), 0, 1)
    if (pace === 0) return
    const d = Math.hypot(touch.x - listener.x, touch.z - listener.z)
    const fade = clamp((BUMP_HEAR - d) / (BUMP_HEAR - BUMP_NEAR), 0, 1)
    const level = SCRAPE_LEVEL * Math.sqrt(pace) * (0.45 + 0.55 * touch.grind) * fade * fade * playerHear
    if (scrapeVoice.hold > 0 && level < scrapeVoice.level) return
    scrapeVoice.level = level
    scrapeVoice.pace = pace
    scrapeVoice.hold = SCRAPE_HOLD
  }

  function updateScrape(dt, paused, now) {
    decodeSample(scrapeSample)
    if (!scrapeVoice.source) {
      if (!scrapeSample.buffer) return
      const source = ctx.createBufferSource()
      source.buffer = scrapeSample.buffer
      source.loop = true
      source.loopStart = SCRAPE_PAD
      source.loopEnd = scrapeSample.buffer.duration - SCRAPE_PAD
      const gain = ctx.createGain()
      gain.gain.setValueAtTime(0, now)
      source.connect(gain)
      gain.connect(nodes.buses.sfx)
      source.start(now, SCRAPE_PAD)
      scrapeVoice.source = source
      scrapeVoice.gain = gain
    }
    const on = scrapeVoice.hold > 0 && !paused && !muted
    scrapeVoice.hold = Math.max(0, scrapeVoice.hold - dt)
    scrapeVoice.gain.gain.setTargetAtTime(on ? scrapeVoice.level : 0, now, on ? 0.025 : 0.08)
    if (on) scrapeVoice.source.playbackRate.setTargetAtTime(0.88 + 0.2 * scrapeVoice.pace, now, 0.1)
  }

  // One overrun pop. tip is -1 / 1 for a single pipe, the truck's right / left, 0 when both light.
  function crackle(x, z, strength, tip = 0) {
    if (!nodes || muted || !ctx || strength <= 0 || !popSample.buffer) return
    try {
      const dx = x - listener.x
      const dz = z - listener.z
      const d = Math.hypot(dx, dz)
      let heard = 1
      let panAmt = tip * -0.32
      if (d > 3.5) {
        if (d >= CRACKLE_HEAR) return
        const fade = clamp((CRACKLE_HEAR - d) / (CRACKLE_HEAR - CRACKLE_NEAR), 0, 1)
        heard = fade * fade
        const side = toTheRight(dx, dz, listener.fx, listener.fz)
        panAmt = clamp(side * 0.72, -0.75, 0.75)
      }
      const now = ctx.currentTime
      const level = CRACKLE_LEVEL * (0.5 + 0.5 * clamp(strength, 0, 1)) * heard
      const source = ctx.createBufferSource()
      source.buffer = popSample.buffer
      // A few semitones either way so a burst is not the same crack repeated.
      source.playbackRate.value = rand(0.9, 1.12)
      const gain = ctx.createGain()
      gain.gain.value = level
      const pan = ctx.createStereoPanner()
      pan.pan.value = clamp(panAmt + rand(-0.05, 0.05), -0.8, 0.8)
      source.connect(gain)
      gain.connect(pan)
      pan.connect(nodes.buses.engine)
      source.start(now)
      bursts.push(gain)
      source.onended = () => {
        try {
          source.disconnect()
          gain.disconnect()
          pan.disconnect()
        } catch (err) {}
        const index = bursts.indexOf(gain)
        if (index >= 0) bursts.splice(index, 1)
      }
    } catch (err) {}
  }

  function stopNitroVoice(voice, fade = 0.08) {
    if (!voice.gain || !ctx) {
      voice.source = null
      voice.gain = null
      return
    }
    const gain = voice.gain
    const source = voice.source
    voice.source = null
    voice.gain = null
    try {
      const now = ctx.currentTime
      gain.gain.cancelScheduledValues(now)
      gain.gain.setTargetAtTime(0, now, fade)
      source?.stop(now + fade * 4)
    } catch (err) {}
  }

  function playNitroVoice(voice, level) {
    if (!nodes || muted || !nitroBuffer || !ctx) return
    stopNitroVoice(voice, 0.02)
    try {
      const source = ctx.createBufferSource()
      source.buffer = nitroBuffer
      source.loop = true
      const gain = ctx.createGain()
      gain.gain.value = level
      const shelf = voice === playerNitro ? ctx.createBiquadFilter() : null
      if (shelf) {
        shelf.type = 'highshelf'
        shelf.frequency.value = NITRO_WHISTLE_FROM
        shelf.gain.value = NITRO_WHISTLE
        source.connect(shelf).connect(gain)
      } else source.connect(gain)
      gain.connect(nodes.buses.sfx)
      source.start()
      source.onended = () => {
        if (voice.source === source) {
          voice.source = null
          voice.gain = null
        }
        try {
          source.disconnect()
          shelf?.disconnect()
          gain.disconnect()
        } catch (err) {}
      }
      voice.source = source
      voice.gain = gain
    } catch (err) {}
  }

  // Keep trying to start while boost is on so a late-decoded buffer still plays.
  function updateNitroVoice(voice, amount, level, now) {
    const on = amount > 0.08 && level > 0.002
    if (on) {
      if (!voice.source) playNitroVoice(voice, muted ? 0 : level)
      else if (voice.gain) voice.gain.gain.setTargetAtTime(muted ? 0 : level, now, 0.05)
    } else if (voice.source) {
      stopNitroVoice(voice, 0.1)
    }
  }

  function nitroDistance(dx, dz) {
    const d = Math.hypot(dx, dz)
    if (d >= NITRO_HEAR) return 0
    const fade = clamp((NITRO_HEAR - d) / (NITRO_HEAR - NITRO_NEAR), 0, 1)
    return fade * fade
  }

  function ensureRivalVoices(count) {
    while (rivalNitros.length < count) rivalNitros.push({ source: null, gain: null })
  }

  function stopEngineStart(fade = 0.12) {
    if (!startGain || !ctx) {
      startSource = null
      startGain = null
      return
    }
    const gain = startGain
    const source = startSource
    startSource = null
    startGain = null
    startStopAt = 0
    try {
      const now = ctx.currentTime
      gain.gain.cancelScheduledValues(now)
      gain.gain.setTargetAtTime(0, now, fade)
      source?.stop(now + fade * 4)
    } catch (err) {}
  }

  function engineStart() {
    if (muted) return
    if (!ctx || !startBuffer) {
      startWanted = true
      primeStart()
      return
    }
    startWanted = false
    stopEngineStart(0.02)
    try {
      const source = ctx.createBufferSource()
      source.buffer = startBuffer
      const gain = ctx.createGain()
      const now = ctx.currentTime
      gain.gain.setValueAtTime(0, now)
      gain.gain.linearRampToValueAtTime(START_LEVEL, now + 0.04)
      gain.gain.linearRampToValueAtTime(START_LEVEL, now + START_HOLD)
      gain.gain.linearRampToValueAtTime(0, now + START_HOLD + START_FADE)
      source.connect(gain)
      gain.connect(nodes?.crank ?? outputFor(ctx))
      source.start()
      startStopAt = now + START_HOLD + START_FADE
      source.onended = () => {
        if (startSource === source) {
          startSource = null
          startGain = null
        }
        try {
          source.disconnect()
          gain.disconnect()
        } catch (err) {}
      }
      startSource = source
      startGain = gain
    } catch (err) {}
  }

  function stopStartCrowd(fade = 0.2) {
    if (!startCrowdGain || !ctx) {
      startCrowdSource = null
      startCrowdGain = null
      startCrowdFilter = null
      startCrowdPan = null
      return
    }
    const gain = startCrowdGain
    const source = startCrowdSource
    const filter = startCrowdFilter
    const pan = startCrowdPan
    startCrowdSource = null
    startCrowdGain = null
    startCrowdFilter = null
    startCrowdPan = null
    try {
      const now = ctx.currentTime
      gain.gain.cancelScheduledValues(now)
      gain.gain.setTargetAtTime(0, now, fade)
      source?.stop(now + fade * 4)
      source?.addEventListener('ended', () => {
        try {
          source.disconnect()
          filter?.disconnect()
          pan?.disconnect()
          gain.disconnect()
        } catch (err) {}
      }, { once: true })
    } catch (err) {}
  }

  // One pass of the take, heard from the finish line. Race start and the final finish each call this.
  function startLine() {
    if (!nodes || muted || !ctx) return
    if (!startCrowdBuffer) {
      decodeStartCrowd().then(() => {
        if (startCrowdBuffer) startLine()
      })
      return
    }
    stopStartCrowd(0.02)
    try {
      const source = ctx.createBufferSource()
      source.buffer = startCrowdBuffer
      const filter = ctx.createBiquadFilter()
      filter.type = 'lowpass'
      filter.frequency.value = 14000
      const pan = ctx.createStereoPanner()
      const gain = ctx.createGain()
      gain.gain.value = 0
      source.connect(filter)
      filter.connect(pan)
      pan.connect(gain)
      gain.connect(nodes.buses.world)
      source.onended = () => {
        if (startCrowdSource === source) {
          startCrowdSource = null
          startCrowdGain = null
          startCrowdFilter = null
          startCrowdPan = null
        }
        try {
          source.disconnect()
          filter.disconnect()
          pan.disconnect()
          gain.disconnect()
        } catch (err) {}
      }
      source.start()
      startCrowdSource = source
      startCrowdFilter = filter
      startCrowdPan = pan
      startCrowdGain = gain
    } catch (err) {}
  }

  function updateStartCrowd(sample, now) {
    if (!startCrowdGain) return
    const gate = GATES[0]
    const px = sample.position?.x ?? 0
    const pz = sample.position?.z ?? 0
    const dx = gate.x - px
    const dz = gate.z - pz
    const d = Math.hypot(dx, dz)
    const fade = clamp((START_CROWD_HEAR - d) / (START_CROWD_HEAR - START_CROWD_NEAR), 0, 1)
    const eased = fade * fade * (3 - 2 * fade)
    const level = muted || sample.paused ? 0 : START_CROWD_LEVEL * eased
    startCrowdGain.gain.setTargetAtTime(level, now, 0.22)
    // Air takes the top off as the line falls behind.
    const open = 420 + eased * 13600
    startCrowdFilter?.frequency.setTargetAtTime(open, now, 0.3)
    const heading = sample.heading
    if (startCrowdPan && heading && d > 0.5) {
      const side = toTheRight(dx, dz, heading.x, heading.z)
      startCrowdPan.pan.setTargetAtTime(clamp(side, -1, 1), now, 0.12)
    }
  }

  function startMusic() {
    musicLive = true
    playSong()
  }

  // Starts the song on the radio once it is decoded and the static is over. Until then updateAudio asks again each frame.
  function playSong() {
    if (!musicLive || !nodes || !ctx || musicSource || ctx.currentTime < tunedAt) return
    const song = songs.get(track)
    if (!song.buffer) {
      decodeSample(song)
      return
    }
    try {
      const source = ctx.createBufferSource()
      source.buffer = song.buffer
      source.loop = true
      const gain = ctx.createGain()
      const now = ctx.currentTime
      const first = radioSince === null
      if (first) radioSince = now
      gain.gain.setValueAtTime(0, now)
      gain.gain.linearRampToValueAtTime(muted || !musicOn ? 0 : MUSIC_LEVEL, now + (first ? 1.2 : 0.15))
      source.connect(gain)
      gain.connect(nodes.buses.music)
      source.start(now, (now - radioSince) % song.buffer.duration)
      musicSource = source
      musicGain = gain
      stopTuning()
    } catch (err) {}
  }

  // Another song on the radio, by its id in tracks.js. Before the music starts it only changes what will play.
  function setTrack(id) {
    if (id === track || !songs.has(id)) return
    track = id
    for (const [key, song] of songs) if (key !== id) song.buffer = null
    if (!ctx || !nodes) return
    decodeSample(songs.get(id))
    if (!musicSource) return
    fadeSong(0.05)
    tunedAt = ctx.currentTime + TUNE_TIME
    if (!muted && musicOn) tuningNoise()
  }

  // Static with a whistle sliding through it, as the dial moves between two stations.
  function tuningNoise() {
    try {
      const { music } = nodes.buses
      stopTuning()
      tuning = hiss('bandpass', 1100, 3400, TUNE_LEVEL, 0.01, TUNE_TIME * 0.6, 0, TUNE_MAX, music)
      const now = ctx.currentTime
      const whistle = ctx.createOscillator()
      whistle.frequency.setValueAtTime(2600, now)
      whistle.frequency.exponentialRampToValueAtTime(480, now + TUNE_TIME)
      const gain = ctx.createGain()
      gain.gain.setValueAtTime(0, now)
      gain.gain.linearRampToValueAtTime(TUNE_LEVEL * 0.1, now + 0.06)
      gain.gain.linearRampToValueAtTime(0, now + TUNE_TIME)
      whistle.connect(gain)
      gain.connect(music)
      whistle.start(now)
      whistle.stop(now + TUNE_TIME)
      whistle.onended = () => gain.disconnect()
    } catch (err) {}
  }

  function stopTuning() {
    if (!tuning) return
    const { source, gain } = tuning
    tuning = null
    try {
      const now = ctx.currentTime
      gain.gain.cancelScheduledValues(now)
      gain.gain.setValueAtTime(gain.gain.value, now)
      gain.gain.linearRampToValueAtTime(0, now + 0.15)
      source.stop(now + 0.2)
    } catch (err) {}
  }

  function stopMusic() {
    musicLive = false
    radioSince = null
    stopTuning()
    fadeSong(0.35)
  }

  function fadeSong(time) {
    if (!ctx || !musicSource) return
    try {
      const now = ctx.currentTime
      const source = musicSource
      const gain = musicGain
      musicSource = null
      musicGain = null
      gain?.gain.cancelScheduledValues(now)
      gain?.gain.setValueAtTime(gain.gain.value, now)
      gain?.gain.linearRampToValueAtTime(0, now + time)
      source.stop(now + time + 0.05)
    } catch (err) {}
  }

  function resume() {
    if (audioFailed) return
    const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!Ctor) return
    try {
      if (!ctx) ctx = new Ctor()
      if (!nodes) nodes = build(ctx)
      if (ctx.state === 'suspended') {
        const pending = ctx.resume()
        if (pending && typeof pending.catch === 'function') pending.catch(() => {})
      }
      if (!nodes.windGain && !windStarting) {
        windStarting = startWind().finally(() => { windStarting = null })
      }
      decodeNitro()
      decodeStart()
      decodeStartCrowd()
      decodeSample(songs.get(track))
      if (startWanted) engineStart()
      decodeSample(landSample)
      decodeSample(splashSample)
      bumpSamples.forEach(decodeSample)
      decodeSample(impactSample)
      decodeSample(beachSample)
      decodeSample(engineSample)
      decodeSample(popSample)
      decodeSample(rewardSample)
      revSamples.forEach(decodeSample)
    } catch (err) {
      try { if (ctx) ctx.close() } catch (closeErr) {}
      ctx = null
      nodes = null
      audioFailed = true
    }
  }

  function thump(impact) {
    const now = ctx.currentTime
    const source = ctx.createBufferSource()
    source.buffer = nodes.noise
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 170 + Math.min(impact, 18) * 16
    const gain = ctx.createGain()
    const peak = muted ? 0 : Math.min(0.45, impact * 0.032)
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(peak, now + 0.012)
    gain.gain.linearRampToValueAtTime(0, now + 0.18)
    source.connect(filter)
    filter.connect(gain)
    gain.connect(nodes.buses.sfx)
    source.start(now)
    source.stop(now + 0.2)
    bursts.push(gain)
    source.onended = () => {
      try { source.disconnect(); filter.disconnect(); gain.disconnect() } catch (err) {}
      const index = bursts.indexOf(gain)
      if (index >= 0) bursts.splice(index, 1)
    }
  }

  // One burst of noise through a filter that slides from one pitch to another.
  // hold: seconds at full level before it fades.
  function hiss(type, from, to, level, attack, length, delay = 0, hold = 0, bus = nodes.buses.sfx) {
    const now = ctx.currentTime + delay
    const source = ctx.createBufferSource()
    source.buffer = nodes.noise
    source.loop = true
    const filter = ctx.createBiquadFilter()
    filter.type = type
    filter.Q.value = 0.7
    filter.frequency.setValueAtTime(from, now)
    filter.frequency.exponentialRampToValueAtTime(to, now + length)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(level, now + attack)
    gain.gain.setTargetAtTime(0, now + attack + hold, length / 3.5)
    source.connect(filter)
    filter.connect(gain)
    gain.connect(bus)
    source.start(now, Math.random() * 0.8)
    source.stop(now + attack + hold + length * 1.4)
    bursts.push(gain)
    source.onended = () => {
      try { source.disconnect(); filter.disconnect(); gain.disconnect() } catch (err) {}
      const index = bursts.indexOf(gain)
      if (index >= 0) bursts.splice(index, 1)
    }
    return { source, gain }
  }

  // A truck hitting water, with a thump for its weight. speed in m/s: faster is louder and deeper.
  // at: where, for a rival, which fades with distance; left out for the player's.
  // Until the recording is in, noise stands in for it.
  function splash(speed, at = null) {
    if (!nodes || muted || !ctx) return
    try {
      const hear = at ? hearAt(at.x, at.z, false, SPLASH_HEAR) : 1
      if (hear < 0.01) return
      const hard = clamp(speed / 22, 0.35, 1)
      if (at) {
        if (splashSample.buffer) splashVoices.push(playSample(splashSample.buffer, SPLASH_LEVEL * hard * hear, rand(0.97, 1.03) - 0.1 * hard, splashCurve))
        if (splashVoices.length > 6) splashVoices.shift()
        return
      }
      thump(8 + 10 * hard)
      if (splashSample.buffer) {
        splashVoices.push(playSample(splashSample.buffer, SPLASH_LEVEL * hard, rand(0.97, 1.03) - 0.1 * hard, splashCurve))
        splashUntil = ctx.currentTime + SPLASH_DUCK_TIME
        landDuck.level = SPLASH_DUCK
        landDuck.until = splashUntil
        return
      }
      splashVoices.push(
        hiss('lowpass', 2600, 260, 0.85 * hard, 0.015, 0.8),
        hiss('bandpass', 1500, 3400, 0.5 * hard, 0.12, 0.9, 0.05),
        hiss('highpass', 3200, 5200, 0.16 * hard, 0.4, 1.3, 0.3),
      )
    } catch (err) {}
  }

  // A truck driving into a puddle. speed in m/s. at: where, for a rival; left out for the player's.
  // The water under the tires after that is in the tire voice (tireSound.js).
  function puddle(speed, at = null) {
    if (!nodes || muted || !ctx) return
    try {
      const hear = at ? hearAt(at.x, at.z, false, PUDDLE_HEAR) : playerHear
      const loud = clamp(speed / 22, 0.12, 1) * hear
      if (loud < 0.02) return
      if (splashSample.buffer) {
        const { source, gain } = playSample(splashSample.buffer, PUDDLE_LEVEL * loud, rand(1.35, 1.6) - 0.15 * loud)
        const now = ctx.currentTime
        gain.gain.setTargetAtTime(0, now + PUDDLE_LENGTH, 0.16)
        source.stop(now + PUDDLE_LENGTH + 1)
      }
      hiss('bandpass', 2600, 900, 0.5 * loud, 0.012, 0.4)
    } catch (err) {}
  }

  // The lens is under water: the splash up there is not heard down here. Gone in about a tenth of a second,
  // which is a cut without a click. Everything else plays on.
  function cutSplash() {
    if (!ctx) return
    const now = ctx.currentTime
    for (const { source, gain } of splashVoices) {
      try {
        gain.gain.cancelScheduledValues(now)
        gain.gain.setTargetAtTime(0, now, 0.025)
        source.stop(now + 0.2)
      } catch (err) {}
    }
    splashVoices = []
  }

  // How loud something at x, z is from here.
  function hearAt(x, z, involvesPlayer, reach = BUMP_HEAR) {
    if (involvesPlayer) return playerHear
    const fade = clamp((reach - Math.hypot(x - listener.x, z - listener.z)) / (reach - BUMP_NEAR), 0, 1)
    return fade * fade
  }

  // One falling tone: the weight under an explosion, or a wheel gun's growl.
  function tone(type, from, to, level, attack, length, delay = 0) {
    const now = ctx.currentTime + delay
    const osc = ctx.createOscillator()
    osc.type = type
    osc.frequency.setValueAtTime(from, now)
    osc.frequency.exponentialRampToValueAtTime(to, now + length)
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(level, now + attack)
    gain.gain.exponentialRampToValueAtTime(0.001, now + length)
    osc.connect(gain)
    gain.connect(nodes.buses.sfx)
    osc.start(now)
    osc.stop(now + length + 0.02)
    osc.onended = () => {
      try { osc.disconnect(); gain.disconnect() } catch (err) {}
    }
  }

  // A truck blowing up: a crack, a deep boom that rolls away, and metal coming down. The engine and music dip for it.
  function explode(x, z, involvesPlayer) {
    if (!nodes || muted || !ctx) return
    try {
      const hear = hearAt(x, z, involvesPlayer, 230)
      if (hear < 0.01) return
      hiss('highpass', 1800, 500, 0.9 * hear, 0.002, 0.16)
      hiss('lowpass', 3400, 90, 2.4 * hear, 0.006, 1.5)
      hiss('lowpass', 420, 45, 2.6 * hear, 0.03, 3)
      tone('sine', 120, 26, 1.5 * hear, 0.006, 1.1)
      tone('triangle', 62, 24, 0.8 * hear, 0.02, 1.7, 0.05)
      for (let i = 0; i < 7; i++) {
        const at = rand(0.35, 1.9)
        hiss('bandpass', rand(1400, 4200), rand(700, 1600), rand(0.12, 0.34) * hear, 0.003, rand(0.05, 0.14), at)
      }
      if (hear > 0.4) {
        splashUntil = ctx.currentTime + 1.1
        landDuck.level = SPLASH_DUCK
        landDuck.until = splashUntil
      }
    } catch (err) {}
  }

  // A loose tire landing (looseWheels.js): a rubbery boink, deeper and louder the harder it lands. speed: m/s.
  function tireBounce(speed, x, z) {
    if (!nodes || muted || !ctx) return
    try {
      const hear = hearAt(x, z, false)
      const hard = clamp((speed - 2) / 18, 0, 1)
      const level = hear * (0.15 + 0.6 * hard)
      if (level < 0.02) return
      const pitch = rand(0.88, 1.14) * (1.25 - 0.35 * hard)
      tone('sine', 230 * pitch, 82 * pitch, level, 0.004, 0.13 + 0.09 * hard)
      tone('triangle', 96 * pitch, 168 * pitch, level * 0.3, 0.02, 0.2, 0.03)
      hiss('lowpass', 900, 160, level * 0.5, 0.002, 0.07)
    } catch (err) {}
  }

  // The beach ball hit by a truck, or bouncing off something. speed: how fast the two met, m/s.
  function ballHit(speed, x, z) {
    if (!nodes || muted || !ctx || !beachSample.buffer) return
    try {
      const now = ctx.currentTime
      if (now - lastBall.at < BALL_AGAIN && speed < lastBall.speed * BALL_HARDER) return
      const hard = clamp((speed - 2) / 18, 0, 1)
      const level = BALL_LEVEL * hearAt(x, z, false) * (0.2 + 0.8 * hard)
      if (level < 0.02) return
      const takes = BEACH_SOUNDS.ball
      let i = (Math.random() * takes.length) | 0
      if (i === lastBall.take) i = (i + 1) % takes.length
      Object.assign(lastBall, { take: i, at: now, speed })
      // A soft bounce is a small, high bloop, a hard boot a big one.
      playSample(beachSample.buffer, level, rand(0.94, 1.08) * (1.2 - 0.25 * hard), null, takes[i])
    } catch (err) {}
  }

  // A yacht at x, z blows its horn. which: 0 by the lighthouse, 1 by the bridge.
  function horn(which, x, z) {
    if (!nodes || muted || !ctx || !beachSample.buffer) return
    try {
      const { gain } = playSample(beachSample.buffer, HORN_LEVEL * playerHear, 1, null, BEACH_SOUNDS.horn[which])
      const dx = x - listener.x
      const dz = z - listener.z
      const side = ctx.createStereoPanner()
      side.pan.value = toTheRight(dx, dz, listener.fx, listener.fz) * 0.4
      gain.disconnect()
      gain.connect(side).connect(nodes.buses.sfx)
      hornUntil = ctx.currentTime + HORN_DUCK_TIME
    } catch (err) {}
  }

  // The pits: 'stop' as the truck comes to rest, 'go' as it drives off. 'ignite': the engine catches fire.
  // 'spray': the extinguisher, for as long as it runs. 'pump': nitro on its way into the tank, higher as it fills.
  // long: how many seconds it is pumped.
  function pit(kind, x, z, involvesPlayer, long = 3) {
    if (!nodes || muted || !ctx) return
    try {
      const hear = hearAt(x, z, involvesPlayer) * (involvesPlayer && kind !== 'ignite' ? PIT_LOUD : 1)
      if (hear < 0.02) return
      if (kind === 'stop') {
        hiss('highpass', 2600, 5200, 0.3 * hear, 0.02, 0.35)
      } else if (kind === 'go') {
        hiss('bandpass', 700, 2300, 0.4 * hear, 0.05, 0.4)
      } else if (kind === 'spray') {
        // Loud white noise at full pressure from start to end, a rumble under it, and a crack as the valve opens.
        const run = SPRAY.until - SPRAY.from
        hiss('highpass', 1500, 650, 0.75 * hear, 0.025, 0.22, 0, run - 0.15)
        hiss('lowpass', 1500, 750, 0.8 * hear, 0.03, 0.3, 0, run - 0.2)
        hiss('bandpass', 5200, 2400, 0.9 * hear, 0.004, 0.16)
      } else if (kind === 'pump') {
        tone('square', 210, 90, 0.16 * hear, 0.004, 0.07)
        hiss('bandpass', 900, 2600, 0.12 * hear, 0.1, long * 0.8)
        for (let at = 0.08; at < long; at += 0.21) {
          const full = at / long
          tone('sine', 150 + 190 * full, 290 + 420 * full, 0.34 * hear, 0.018, 0.14, at)
        }
      } else if (kind === 'ignite') {
        hiss('lowpass', 500, 2600, 0.9 * hear, 0.09, 0.7)
        tone('sine', 85, 38, 0.6 * hear, 0.02, 0.5)
      }
    } catch (err) {}
  }

  // Every frame: whether the crew is at work on the player's truck.
  const workshop = (on) => { inPit = on }

  // One turn of a wheel gun, or the wheel itself: 'off', 'on' or 'clunk' (wheelGunSound.js). Each of the four guns has
  // its own voice.
  function wheelGun(kind, wheel, x, z, involvesPlayer) {
    if (!nodes || muted || !ctx) return
    try {
      const hear = hearAt(x, z, involvesPlayer) * (involvesPlayer ? PIT_LOUD : 1)
      const buffer = nodes.guns.pick(kind, wheel)
      if (hear < 0.02 || !buffer) return
      followRamp(playSample(buffer, (kind === 'clunk' ? CLUNK_LEVEL : GUN_LEVEL) * hear, GUN_PITCH[wheel] * rand(0.985, 1.015)).source)
    } catch (err) {}
  }

  // The player's own engine burning, 0 to 1, for as long as it is told so every frame.
  let fireVoice = null
  let fireLevel = 0
  function fire(level) {
    if (!nodes || !ctx || (level === 0 && !fireVoice)) return
    try {
      if (!fireVoice) {
        const source = ctx.createBufferSource()
        source.buffer = nodes.noise
        source.loop = true
        source.playbackRate.value = 0.55
        const filter = ctx.createBiquadFilter()
        filter.type = 'lowpass'
        filter.frequency.value = 620
        const gain = ctx.createGain()
        gain.gain.value = 0
        source.connect(filter)
        filter.connect(gain)
        gain.connect(nodes.buses.sfx)
        source.start()
        fireVoice = { gain }
      }
      const next = muted ? 0 : level
      if (next !== fireLevel) {
        fireLevel = next
        fireVoice.gain.gain.setTargetAtTime(next * 0.5 * playerHear, ctx.currentTime, 0.15)
      }
      if (next > 0 && Math.random() < 0.1) hiss('bandpass', rand(1500, 4000), 900, rand(0.05, 0.22) * next, 0.002, 0.03)
    } catch (err) {}
  }

  // A bubble going past: a short tone that slides up. Pitched for slow motion, which halves it.
  function gurgle() {
    if (!nodes || muted || !ctx) return
    try {
      const now = ctx.currentTime
      const length = rand(0.07, 0.2)
      const pitch = rand(240, 620)
      const osc = ctx.createOscillator()
      osc.frequency.setValueAtTime(pitch, now)
      osc.frequency.exponentialRampToValueAtTime(pitch * rand(1.4, 2.1), now + length)
      const gain = ctx.createGain()
      gain.gain.setValueAtTime(0, now)
      gain.gain.linearRampToValueAtTime(rand(0.12, 0.34), now + length * 0.25)
      gain.gain.linearRampToValueAtTime(0, now + length)
      osc.connect(gain)
      gain.connect(nodes.buses.sfx)
      osc.start(now)
      osc.stop(now + length + 0.02)
      osc.onended = () => {
        try { osc.disconnect(); gain.disconnect() } catch (err) {}
      }
    } catch (err) {}
  }

  // The pedals used under water (sunkSound.js). drive: how hard the tires spin, 0 to 1. Null once that is over.
  let sunkMotor = null
  function driveSunk(drive) {
    if (!nodes || !ctx || (drive == null && !sunkMotor)) return
    try {
      const now = ctx.currentTime
      if (drive == null) {
        sunkMotor.stop(now)
        sunkMotor = null
        return
      }
      if (!sunkMotor) {
        sunkMotor = createSunkMotor(ctx, nodes.noise)
        sunkMotor.out.connect(nodes.buses.engine)
      }
      sunkMotor.update(now, drive)
    } catch (err) {}
  }

  function enginePlace(x, z, ox, oz, fx, fz) {
    const dx = x - ox
    const dz = z - oz
    const d = Math.hypot(dx, dz)
    let pan = 0
    if (d > 0.8) {
      const side = toTheRight(dx, dz, fx, fz)
      pan = clamp(side * 0.7, -0.7, 0.7)
    }
    if (d >= ENGINE_HEAR) return { hear: 0, pan }
    const fade = clamp((ENGINE_HEAR - d) / (ENGINE_HEAR - ENGINE_NEAR), 0, 1)
    return { hear: fade * fade, pan }
  }

  function ensureEngineSource(voice) {
    if (voice.source || !nodes || !engineSample.buffer) return
    const now = ctx.currentTime
    const gain = ctx.createGain()
    gain.gain.setValueAtTime(0, now)
    const pan = ctx.createStereoPanner()
    const filter = ctx.createBiquadFilter()
    filter.type = 'lowpass'
    filter.frequency.value = 700
    filter.Q.value = 0.55
    const source = ctx.createBufferSource()
    source.buffer = engineSample.buffer
    source.loop = true
    source.playbackRate.value = 0.78
    source.connect(filter)
    filter.connect(gain)
    gain.connect(pan)
    pan.connect(nodes.buses.engine)
    const offset = voice.phase % engineSample.buffer.duration
    source.start(now, offset)
    voice.source = source
    voice.filter = filter
    voice.gain = gain
    voice.pan = pan
  }

  function nextRevBuffer(voice) {
    for (let n = 0; n < revSamples.length; n++) {
      const i = (voice.cursor + n) % revSamples.length
      const buffer = revSamples[i].buffer
      if (!buffer) continue
      voice.cursor = (i + 1) % revSamples.length
      return buffer
    }
    return null
  }

  function releaseRev(voice, fade) {
    const rev = voice.rev
    if (!rev || !ctx) return
    voice.rev = null
    try {
      const now = ctx.currentTime
      rev.gain.gain.cancelScheduledValues(now)
      rev.gain.gain.setValueAtTime(rev.gain.gain.value, now)
      rev.gain.gain.linearRampToValueAtTime(0, now + fade)
      rev.source.stop(now + fade + 0.02)
    } catch (err) {}
  }

  // One recorded pull, laid over that car's cruise loop.
  function startRev(voice, now, rate, level) {
    const buffer = nextRevBuffer(voice)
    if (!buffer || !nodes) return
    const source = ctx.createBufferSource()
    source.buffer = buffer
    source.playbackRate.value = rate
    const gain = ctx.createGain()
    const dur = buffer.duration / rate
    const attack = 0.03
    const release = Math.min(0.14, dur * 0.2)
    gain.gain.setValueAtTime(0, now)
    gain.gain.linearRampToValueAtTime(level, now + attack)
    gain.gain.setValueAtTime(level, now + Math.max(attack + 0.02, dur - release))
    gain.gain.linearRampToValueAtTime(0, now + dur)
    source.connect(gain)
    gain.connect(voice.pan || nodes.buses.engine)
    source.start(now)
    source.stop(now + dur + 0.02)
    const rev = { source, gain, endAt: now + dur }
    voice.rev = rev
    source.onended = () => {
      if (voice.rev === rev) voice.rev = null
      try { source.disconnect(); gain.disconnect() } catch (err) {}
    }
  }

  function updateEngine(voice, car, now, dt) {
    ensureEngineSource(voice)
    if (!voice.gain) return
    const step = clamp(dt || 0, 0, 0.05)
    const gas = car.paused ? 0 : clamp(car.throttle ?? 0, 0, 1)
    if (voice.load == null) {
      voice.load = gas
      voice.lastGas = gas
      voice.kick = 0
      voice.grade = 0
      voice.spin = 0
      voice.free = 0
      voice.gear = 0
      voice.shiftUntil = 0
    }
    // The pedal opens the note. Road speed keeps lifting it, so a fast cruise sits above idle.
    const rising = gas > voice.load
    const tau = rising ? 0.09 : 0.28
    voice.load += (gas - voice.load) * (1 - Math.exp(-step / tau))
    const load = voice.load
    const drive = clamp(Math.abs(car.speed) / 40, 0, 1)
    // A stab of the pedal flares the revs past where they settle; a lift dips them for a moment.
    voice.kick = clamp(voice.kick * Math.exp(-step / 0.22) + (gas - voice.lastGas), -0.6, 1)
    voice.lastGas = gas
    // Hill under the wheels, in the direction of travel. Held in the air.
    if (!car.airborne) {
      const pitch = (car.grade ?? 0) * (car.speed < -1 ? -1 : 1)
      const grade = clamp(pitch * ENGINE_GRADE, -1, 1)
      voice.grade += (grade - voice.grade) * (1 - Math.exp(-step / 0.35))
    }
    const up = Math.max(voice.grade, 0)
    const down = Math.max(-voice.grade, 0)
    // Wheelspin and free wheels in the air let the engine run up.
    const spin = car.airborne ? 0 : clamp(car.spin ?? 0, 0, 1)
    voice.spin += (spin - voice.spin) * (1 - Math.exp(-step / (spin > voice.spin ? 0.08 : 0.25)))
    const free = car.airborne ? gas : 0
    voice.free += (free - voice.free) * (1 - Math.exp(-step / (free > voice.free ? 0.12 : 0.3)))
    const coast = (1 - load) * drive
    // Gears change on the ground only; the wheels decide the speed in the air.
    const pace = Math.abs(car.speed)
    if (!car.airborne && !car.paused) {
      const next = GEARS[voice.gear + 1]
      if (next && pace > next.from) {
        voice.gear++
        if (load > 0.3) voice.shiftUntil = now + SHIFT_TIME
      } else if (voice.gear > 0 && pace < GEARS[voice.gear].from - GEAR_HOLD) {
        voice.gear--
      }
    }
    if (car.paused) voice.gear = 0
    const gear = GEARS[voice.gear]
    const gearEnd = GEARS[voice.gear + 1]?.from ?? gear.to
    const inGear = clamp((pace - gear.from) / (gearEnd - gear.from), 0, 1)
    const shifting = now < voice.shiftUntil
    const revs = gear.base + inGear * gear.span - (shifting ? 0.06 : 0)
    // Never a flat tone: a lumpy idle, and a slow lug when it pulls uphill.
    const t = now + voice.phase * 7
    const idle = (1 - load) * (1 - drive)
    const wobble = (Math.sin(t * 10.7) * 0.6 + Math.sin(t * 19.5 + 1) * 0.4) * (0.008 + idle * 0.022)
      + Math.sin(t * 33.3) * 0.014 * load * up
    const gasBoost = !muted && !car.paused && car.gainScale > 0.04 && car.nitro > 0.45 && car.throttle > 0.25
    const rate = clamp((0.76 + load * 0.34 + revs
      - load * up * 0.08 * (1 - voice.free)
      + load * down * 0.08
      + coast * down * 0.06
      + voice.spin * load * 0.2
      + voice.free * 0.26
      + voice.kick * (voice.kick > 0 ? 0.14 : 0.07)
      + wobble) * voice.detune, 0.7, 1.9)
    // The rev meter in the cab shows this.
    voice.rate = rate
    const cutoff = 680 + load * 4600 + drive * 1800 + load * up * 1400 + (voice.spin + voice.free) * 900 - coast * 700
    let level = (2.2 + load * 4.05 + drive * 0.9 + load * up * 1.2 - coast * 0.5 * (1 + down)) * car.gainScale
    level = Math.min(level, ENGINE_MAX_LEVEL * car.gainScale)
    if (car.airborne) level *= 0.75 + voice.free * 0.1
    if (shifting) level *= SHIFT_LEVEL
    if (gasBoost) level *= 0.32
    if (voice === playerEngine && now < landDuck.until) level *= landDuck.level
    if (now < hornUntil) level *= HORN_DUCK
    if (muted) level = 0
    voice.source?.playbackRate.setTargetAtTime(rate, now, shifting ? 0.025 : 0.04)
    voice.filter?.frequency.setTargetAtTime(cutoff, now, rising ? 0.06 : 0.16)
    voice.gain.gain.setTargetAtTime(level, now, now < voice.shiftUntil + 0.15 ? 0.03 : rising ? 0.05 : 0.14)
    voice.pan?.pan.setTargetAtTime(car.pan || 0, now, 0.08)
    if (gasBoost) {
      if (!voice.rev || now >= voice.rev.endAt - 0.1) {
        startRev(voice, now, rate, REV_LEVEL * car.gainScale * (car.airborne ? 0.75 : 1))
      }
    } else if (voice.rev) {
      releaseRev(voice, 0.24)
    }
  }

  function ensureRivalEngines(count) {
    while (rivalEngines.length < count) {
      const i = rivalEngines.length
      rivalEngines.push({
        source: null,
        gain: null,
        pan: null,
        rev: null,
        cursor: i + 1,
        detune: 0.97 + i * 0.02,
        phase: 0.55 + i * 0.63,
      })
    }
  }

  function updateAudio(dt, sample) {
    if (!nodes) return
    try {
      const now = ctx.currentTime
      const speed = Math.abs(sample.speed)
      const boost = sample.nitro ?? 0
      const slip = clamp(sample.slip, 0, 1)
      let slide = 0
      if (!sample.airborne) {
        if (slip > 0.15) slide = ((slip - 0.15) / 0.85) * 0.08
        if (sample.handbrake && speed > 4) slide += 0.03
      }
      if (muted) slide = 0
      decodeSample(engineSample)
      revSamples.forEach(decodeSample)
      nodes.slideFilter.frequency.setTargetAtTime(1300 + slip * 1700, now, 0.05)
      nodes.slideGain.gain.setTargetAtTime(slide, now, 0.03)
      updateNitroVoice(playerNitro, boost, NITRO_LEVEL * clamp(boost, 0, 1), now)
      const rivals = sample.rivals || []
      ensureRivalVoices(rivals.length)
      ensureRivalEngines(rivals.length)
      const px = sample.position?.x ?? 0
      const pz = sample.position?.z ?? 0
      // Where the listener is: with the player's truck, or the one watched after it has blown up.
      const ear = sample.ear ?? sample.position
      const ox = sample.spatial ? (sample.listen?.x ?? px) : px
      const oz = sample.spatial ? (sample.listen?.z ?? pz) : pz
      const fx = sample.spatial ? (sample.listen?.fx ?? 0) : (sample.heading?.x ?? 0)
      const fz = sample.spatial ? (sample.listen?.fz ?? 1) : (sample.heading?.z ?? 1)
      const self = sample.spatial ? enginePlace(px, pz, ox, oz, fx, fz) : { hear: 1, pan: 0 }
      playerHear = self.hear
      let spin = 0
      for (const w of sample.wheels || []) if (w.grounded) spin = Math.max(spin, w.slip || 0)
      updateEngine(playerEngine, {
        speed: sample.speed,
        grade: sample.heading?.y ?? 0,
        spin: clamp((spin - 1.5) / 6, 0, 1),
        throttle: sample.throttle,
        nitro: boost,
        airborne: sample.airborne,
        paused: sample.paused,
        // A wreck's engine says nothing.
        gainScale: sample.dead ? 0 : self.hear,
        pan: self.pan,
      }, now, dt)
      updateScrape(dt, sample.paused, now)
      if (muted || sample.paused) nodes.tires.silence(now)
      else nodes.tires.update(now, sample.wheels || [], speed, self.hear, sample.spatial ? self.pan : 0)
      for (let i = 0; i < rivalEngines.length; i++) {
        const r = rivals[i]
        const pos = r?.model?.position
        const place = r && pos ? enginePlace(pos.x, pos.z, ox, oz, fx, fz) : { hear: 0, pan: 0 }
        const along = r ? r.heading.x * r.velocity.x + r.heading.z * r.velocity.z : 0
        updateEngine(rivalEngines[i], {
          speed: sample.paused || !r ? 0 : along,
          grade: r ? r.heading.y : 0,
          throttle: sample.paused || !r ? 0 : (r.racer?.input?.throttle ?? 0),
          nitro: sample.paused || !r ? 0 : (r.nitroVisual ?? 0),
          airborne: r ? r.grounded === 0 : false,
          paused: sample.paused,
          gainScale: place.hear * (sample.spatial ? 1 : RIVAL_ENGINE),
          pan: place.pan,
        }, now, dt)
        const amount = sample.paused || !r ? 0 : (r.nitroVisual ?? 0)
        const fade = amount > 0 && pos ? nitroDistance(pos.x - (ear?.x ?? 0), pos.z - (ear?.z ?? 0)) : 0
        if (rivalNitros[i]) updateNitroVoice(rivalNitros[i], amount, RIVAL_NITRO_LEVEL * clamp(amount, 0, 1) * fade, now)
      }
      // Always-on desert bed; a little quieter while paused so the menu stays calm.
      if (nodes.windGain) {
        const wind = muted ? 0 : WIND_LEVEL * (sample.paused ? 0.45 : 1)
        nodes.windGain.gain.setTargetAtTime(wind, now, 0.25)
      } else if (windRaw && !windStarting) {
        windStarting = startWind().finally(() => { windStarting = null })
      }
      if (!nitroBuffer && nitroRaw) decodeNitro()
      if (startWanted && startBuffer) engineStart()
      else if (!startBuffer && startRaw) decodeStart()
      if (startSource && startStopAt && now >= startStopAt) {
        startStopAt = 0
        try { startSource.stop() } catch (err) {}
      }
      if (!startCrowdBuffer && startCrowdRaw) decodeStartCrowd()
      decodeSample(songs.get(track))
      playSong()
      decodeSample(landSample)
      decodeSample(splashSample)
      decodeSample(popSample)
      decodeSample(rewardSample)
      bumpSamples.forEach(decodeSample)
      decodeSample(impactSample)
      decodeSample(beachSample)
      listener.x = ear?.x ?? listener.x
      listener.z = ear?.z ?? listener.z
      const facing = sample.earHeading ?? sample.heading
      if (facing) {
        listener.fx = facing.x
        listener.fz = facing.z
      }
      updateStartCrowd(sample, now)
      if (musicGain) {
        const event = now < splashUntil ? SPLASH_DUCK_MUSIC : inPit ? PIT_DUCK_MUSIC : 1
        const horned = now < hornUntil
        const duck = Math.min(event, sample.talking ? TALK_DUCK_MUSIC : 1, horned ? HORN_DUCK_MUSIC : 1)
        const music = muted || !musicOn ? 0 : MUSIC_LEVEL * (sample.paused ? 0.55 : 1) * duck
        musicGain.gain.setTargetAtTime(music, now, now < splashUntil ? 0.04 : horned ? 0.12 : 0.25)
      }
      nodes.master.gain.setTargetAtTime(muted ? 0 : 0.2, now, 0.02)
    } catch (err) {}
  }

  // Volume settings, 0 to 1 each, on top of the mix's own levels. Master volume is in slowmoAudio.js.
  function setVolumes(next) {
    for (const name of BUSES) if (next[name] != null) volumes[name] = Math.max(0, Math.min(1, next[name]))
    if (!nodes || !ctx) return
    const now = ctx.currentTime
    for (const name of BUSES) nodes.buses[name].gain.setTargetAtTime(busLevel(name, volumes[name]), now, 0.03)
    nodes.crank.gain.setTargetAtTime(muted ? 0 : volumes.engine, now, 0.03)
  }

  function setMuted(value) {
    muted = !!value
    if (!nodes) return
    try {
      const now = ctx.currentTime
      nodes.master.gain.setTargetAtTime(muted ? 0 : 0.2, now, 0.015)
      nodes.crank.gain.setTargetAtTime(muted ? 0 : volumes.engine, now, 0.015)
      if (!muted) {
        if (musicGain) musicGain.gain.setTargetAtTime(musicOn ? MUSIC_LEVEL : 0, now, 0.05)
        return
      }
      for (const voice of [playerEngine, ...rivalEngines]) {
        voice.gain?.gain.setTargetAtTime(0, now, 0.015)
        voice.pan?.pan.setTargetAtTime(0, now, 0.015)
        releaseRev(voice, 0.02)
      }
      nodes.slideGain.gain.setTargetAtTime(0, now, 0.015)
      nodes.tires.silence(now)
      scrapeVoice.gain?.gain.setTargetAtTime(0, now, 0.015)
      nodes.windGain?.gain.setTargetAtTime(0, now, 0.015)
      musicGain?.gain.setTargetAtTime(0, now, 0.015)
      stopNitroVoice(playerNitro, 0.02)
      for (const voice of rivalNitros) stopNitroVoice(voice, 0.02)
      startWanted = false
      stopEngineStart(0.02)
      for (const gain of bursts) {
        gain.gain.cancelScheduledValues(now)
        gain.gain.setValueAtTime(0, now)
      }
    } catch (err) {}
  }

  function setMusicOn(value) {
    musicOn = !!value
    if (!nodes || !ctx) return
    try {
      const now = ctx.currentTime
      musicGain?.gain.setTargetAtTime(muted || !musicOn ? 0 : MUSIC_LEVEL, now, 0.08)
      if (musicOn && !musicSource) startMusic()
    } catch (err) {}
  }

  return {
    // Speed the player's engine sample plays at: about 0.76 idling, 1.6 flat out. 0 before it starts.
    get engineRate() { return playerEngine.rate ?? 0 },
    loadBeds,
    resume,
    bump,
    crash,
    woodBreak,
    scrape,
    landing,
    splash,
    cutSplash,
    puddle,
    gurgle,
    driveSunk,
    explode,
    tireBounce,
    ballHit,
    horn,
    pit,
    wheelGun,
    fire,
    reward,
    charge,
    crackle,
    engineStart,
    startLine,
    startMusic,
    workshop,
    stopMusic,
    update(dt, sample) {
      updateAudio(dt, sample)
      updateDust(dt, sample)
    },
    // A small puff of the same dust, for feet: the hens' take-offs and landings. at is on the ground, size 1 is knee high.
    scuff(at, size, count) {
      const paved = onPavement(at.x, at.y + 0.3, at.z)
      if (!paved) groundColorAt(at.x, at.z, washColor)
      // As thick as the tires' own, or dust the color of the ground doesn't show on it.
      for (let k = 0; k < count * 3; k++) {
        const a = Math.random() * Math.PI * 2
        const kick = rand(0.4, 1.5) * size
        spawn(
          paved ? SLAM_SMOKE : washColor,
          at.x + Math.cos(a) * 0.1 * size, at.y + rand(0.05, 0.2), at.z + Math.sin(a) * 0.1 * size,
          Math.cos(a) * kick, rand(0.6, 2.2), Math.sin(a) * kick,
          rand(1, 2), rand(0.18, 0.3) * size, rand(0.6, 1) * size, rand(0.8, 1) * (paved ? 0.3 : 1),
        )
      }
    },
    // Rotor wash. Downwash hits the dirt and throws a low sheet outward.
    // Call before update(), which moves every mote.
    rotorWash(dt, heli) {
      const step = clamp(dt, 0, 0.05)
      const strength = heli.wash
      if (step <= 0 || strength < 0.04) return
      const hx = heli.hx
      const hz = heli.hz
      const x = heli.root.position.x - hx * 1.4
      const z = heli.root.position.z - hz * 1.4
      const under = terrainHeight(x, z)
      if (under < WATER_LEVEL + 0.4 || onPavement(x, under + 0.3, z)) return
      const rate = strength * strength * 110
      washEmit += rate * step
      let n = 0
      while (washEmit >= 1 && n < 8) {
        washEmit -= 1
        n++
        const a = Math.random() * Math.PI * 2
        const rad = rand(0.3, 6.5)
        const ox = Math.cos(a)
        const oz = Math.sin(a)
        const px = x + ox * rad
        const pz = z + oz * rad
        const gy = terrainHeight(px, pz)
        if (gy < WATER_LEVEL + 0.4 || gy < under - 1.5 || onPavement(px, gy + 0.3, pz)) continue
        groundColorAt(px, pz, washColor)
        // The column splashes up under the disc; the rim shoots out across the ground.
        const edge = rad / 6.5
        const out = rand(7, 15) * (0.35 + edge * 0.7) * (0.5 + strength * 0.5)
        const lift = rand(1.4, 6.8) * (1.2 - edge * 0.6)
        spawn(
          washColor,
          px, gy + rand(0.05, 0.3), pz,
          ox * out - hx * rand(0.4, 2.2) + heli.vx * 0.12,
          lift,
          oz * out - hz * rand(0.4, 2.2) + heli.vz * 0.12,
          rand(2.6, 5.4),
          rand(1.3, 2.4),
          rand(5.5, 10),
          rand(0.4, 0.7),
          1.05,
        )
      }
    },
    // Soot from a throttle tip-in. amount is 1 on the press and falls off.
    // Call before update(), which moves every mote.
    exhaust(dt, pipes, emit, amount, velocity, heading) {
      const step = clamp(dt, 0, 0.05)
      if (step <= 0 || amount <= 0) return
      const rate = 34 * amount
      const hx = heading.x
      const hy = heading.y
      const hz = heading.z
      for (let i = 0; i < pipes.length; i++) {
        emit[i] += rate * step
        let n = 0
        while (emit[i] >= 1 && n < 3) {
          emit[i] -= 1
          n++
          pipes[i].getWorldPosition(tip)
          const kick = rand(2.2, 3.8)
          const side = rand(-0.25, 0.25)
          spawnSmoke(
            tip.x - hx * 0.5 + rand(-0.05, 0.05),
            tip.y + 0.15 + rand(0, 0.06),
            tip.z - hz * 0.5 + rand(-0.05, 0.05),
            velocity.x - hx * kick + hz * side,
            velocity.y - hy * kick + rand(1.4, 2.4),
            velocity.z - hz * kick - hx * side,
            rand(0.9, 1.35),
            rand(0.42, 0.68),
            rand(1.3, 2.1),
          )
        }
      }
    },
    // Dust from another truck. Call before update(), which moves every mote.
    trail(dt, sample, emitState) {
      const step = clamp(dt, 0, 0.05)
      if (step <= 0) return
      if (sample.impact > 2.5) landingBurst(sample)
      else if (sample.frontSlam > SLAM_MIN) frontSlamBurst(sample)
      tireDust(step, sample, emitState)
      gravel.spray(step, sample, sample.nitro, 0.5)
    },
    setMuted,
    setMusicOn,
    setTrack,
    setVolumes,
    isMusicOn() {
      return musicOn
    },
    setLight(rgb) {
      light[0] = rgb[0]
      light[1] = rgb[1]
      light[2] = rgb[2]
      gravel.setLight(rgb)
      splinters.setLight(rgb)
    },
    count,
  }
}

import * as THREE from 'three/webgpu'
import { WAVE, waveAt } from './blastWave.js'
import { GLTFLoader } from './loaders.js'
import { attribute, clamp, cos, float, floor, fract, int, ivec2, mix, mod, select, sin, step, texture, textureLoad, transformNormalToView, uniform, userData, uv, varying, vec2, vec3 } from 'three/tsl'
import { CROWD_BEHIND } from './barriers.js'
import { beachfrontGuests } from './beachfront.js'
import { foodTruckGuests, nearFoodTruck } from './foodTruck.js'
import { nearBillboard } from './billboards.js'
import { nearParkedCar } from './parkedCars.js'
import { TV_CLIPS, tvCrewPeople } from './tvCrewMoves.js'
import { nearTvVan } from './tvVan.js'
import { onTerrace } from './neighbourhood.js'
import { nearFence } from './fences.js'
import { JUMP_S, nearBridge, nearestOnTrack, nearPaddock, nearStartArch, nearVillaLane, pointAtS, pointAtT, plotHeight, terrainHeight, TRACK_LENGTH, WATER_LEVEL } from './track.js'
import { paddockCrew, paddockFirefighters, paddockMechanics, TEAM_COLORS } from './paddock.js'
import { onPitLane } from './pit/bays.js'
import { createBody } from './bodyPose.js'
import { CREW_CLIPS, CREW_SCALE } from './pit/crewMoves.js'
import { nearPowerLine } from './powerline.js'
import { outputFor } from './slowmoAudio.js'
import { createSplash } from './splash.js'
import { yachtGuests } from './yacht.js'
import { BLUE, BLUE_DEEP, CHARCOAL, CREAM, MAGENTA, ORANGE_FADED, RED_FADED, STUCCO, TEAL, TEAL_FADED, YELLOW_FADED } from './palette.js'
import { assetUrl } from './assetUrl.js'

const MODEL_URL = '/models/lowpoly_toon_characters_free_demo_animations.glb'
const CHEER_URLS = ['/sounds/crowd-cheer.opus', '/sounds/crowd-cheer-2.opus']
const FPS = 30
// The model stands 1.59 m without the cap; this brings people to about 1.72 m next to the 2.5 m-wide truck.
const SCALE = 1.08
// Idle + Jump (cheer hop). Loose is a fall; Run/Walk are locomotion.
const CLIPS = [
  { name: 'Idle', weight: 0.65 },
  { name: 'Jump', weight: 0.35 },
  // Nobody draws this one. The pit crew runs with it (pit/crew.js).
  { name: 'Run', weight: 0 },
  // Posed by numbers instead of recorded.
  ...[...CREW_CLIPS, ...TV_CLIPS].map((clip) => ({ ...clip, weight: 0 })),
]
// Cheer fades in near a cluster; silent past HEAR_DIST.
const HEAR_DIST = 52
const FULL_DIST = 18
const CHEER_LEVEL = 0.4
const OUCH_URLS = ['/sounds/crowd-ouch-1.opus', '/sounds/crowd-ouch-2.opus', '/sounds/crowd-ouch-3.opus']
const OUCH_LEVEL = 0.7 * 10 ** (-10 / 20)
const OUCH_HEAR_DIST = 60
// Plowing through a crowd hits many people in one step; cap the yelps so they don't stack into noise.
const OUCH_MAX_VOICES = 3
const OUCH_GAP = 0.09
// Body thud under the yelps. Its own gap so plowing a crowd stays one impact, not a drum roll.
const THUMP_URL = '/sounds/crowd-thump.opus'
const THUMP_LEVEL = 1.05
const THUMP_HEAR_DIST = 60
const THUMP_MAX_VOICES = 2
const THUMP_GAP = 0.14
// Camera flashes from spectators as a truck passes. Rate is flashes per second for a whole
// cluster with the truck on top of it at FLASH_FULL_SPEED; it thins out with distance and pace.
const FLASH_URL = '/sounds/camera-flash.opus'
const FLASH_DIST = 45
const FLASH_RATE = 7
const FLASH_FULL_SPEED = 18
const FLASH_POOL = 24
const FLASH_LIFE = 0.14
const FLASH_SIZE = 4.125
// Well above the bloom threshold so each pop glows.
const FLASH_PEAK = 9
// Was about 10 dB under a car on gas. +6 dB keeps a close shutter with the mix.
const FLASH_LEVEL = 0.35 * 10 ** (6 / 20)
const FLASH_HEAR_DIST = 40
const FLASH_MAX_VOICES = 4
const FLASH_GAP = 0.05
// People stand ~1.6 m tall unscaled; the camera is held at eye height, a little in front.
const FLASH_HEIGHT = 1.5
const FLASH_REACH = 0.35

// The texture is a 16 x 2 grid of vertical gradients. A palette slot is row * 16 + column;
// each part samples one column, and keeping the position inside the row keeps its shading.
// Bottom-row columns 12-15 are skin tones; face details keep their own cells.
const SKIN_SLOTS = [28, 29, 30, 31]
const SKIN_WEIGHTS = [0.35, 0.3, 0.2, 0.15]
// Clothes come from the shared palette instead of the texture: one texel per entry, and
// slots below CLOTH.length point at it. Repeats are weights. Keep yellow rare, so the
// player's truck stands out on the grid.
const CLOTH = [
  CREAM, CREAM, CREAM, CREAM, STUCCO, STUCCO,
  TEAL, TEAL, TEAL, TEAL_FADED, TEAL_FADED, TEAL_FADED,
  BLUE, BLUE, BLUE_DEEP, BLUE_DEEP, BLUE_DEEP,
  ORANGE_FADED, ORANGE_FADED, RED_FADED, MAGENTA, YELLOW_FADED, CHARCOAL, CHARCOAL,
]
// The pit crews wear their truck's color. Kept out of CLOTH, or the whole crowd would draw new clothes.
const DYES = [...CLOTH, ...TEAM_COLORS]
// Per-vertex part ids, matching the order of the two per-instance slot vec4s.
const SKIN = 0
const SHIRT = 1
const SHORTS = 2
const SHOES = 3
const SOCKS = 4
const SOCK_STRIPE = 5
const CAP = 6
const CAP_TRIM = 7
const KEEP = -1
const CAP_CHANCE = 0.7
const PALETTE_BRIGHTNESS = 0.75

const HAIRPIN_LIP = 7.2
// The ocean drive is hemmed in by water, so people there keep off the asphalt.
const SHORE_LIP = 6.5
// Behind the park fence, whose rails stand 8.2 m out.
const PARK_LIP = 9.3
// Nobody stands on the dirt fringe beside the jump ramp or its landing.
const JUMP_CLEAR = [-22, 26]

// Spectator spots: t along the lap, side (+1 right of travel), people, meters along the road, rows deep.
const SPOTS = [
  { t: 0.0, side: -1, count: 110, spread: 46, depth: 9, lip: CROWD_BEHIND },
  { t: 0.0, side: 1, count: 110, spread: 46, depth: 9, lip: CROWD_BEHIND },
  { t: 0.06, side: 1, count: 45, spread: 24, depth: 6 },
  { t: 0.11, side: -1, count: 70, spread: 30, depth: 8 },
  { t: 0.2, side: 1, count: 50, spread: 26, depth: 7 },
  { t: 0.26, side: -1, count: 65, spread: 30, depth: 8 },
  // Ocean drive: the hilltop over the plunge, the bluff over the water, and the outside of
  // the hairpin at the top, behind its barriers. The sea side stays empty. reach is the
  // farthest anyone stands from the centerline, so they line the road and the hill stays clear.
  { t: 0.4355, side: -1, count: 45, spread: 46, depth: 9, reach: 12 },
  { t: 0.4595, side: -1, count: 40, spread: 44, depth: 9, lip: SHORE_LIP, reach: 11 },
  { t: 0.4935, side: -1, count: 55, spread: 38, depth: 9, lip: HAIRPIN_LIP, reach: 12 },
  // Across the road from the next spot, where the trucks come off the tall bridge. The bank
  // drops into the river past reach.
  { t: 0.628, side: -1, count: 45, spread: 22, depth: 6, reach: 13 },
  { t: 0.64, side: 1, count: 65, spread: 30, depth: 8 },
  { t: 0.7, side: 1, count: 45, spread: 24, depth: 6 },
  { t: 0.755, side: -1, count: 60, spread: 26, depth: 8 },
  // Beach loop, where the road comes off the bridge, before the park fence starts.
  { t: 0.8225, side: -1, count: 45, spread: 22, depth: 8, reach: 13 },
  { t: 0.94, side: -1, count: 55, spread: 28, depth: 7 },
  // Center chicane, appended so the spots above keep their draws. The outside of
  // the big hairpin over the mesa (CP2) and the outside of the bottom hairpin,
  // behind the water barriers (outer face ~6.6 m), like the start. The lake side
  // of the run south is left to the farm fence.
  { t: 0.3968, side: -1, count: 85, spread: 44, depth: 9, lip: HAIRPIN_LIP },
  { t: 0.3628, side: 1, count: 45, spread: 24, depth: 7, lip: HAIRPIN_LIP },
  // Beach loop: along the park fence round the bay, and outside the turn up to the straight.
  // They line the road, so the planting behind them stays in view.
  { t: 0.861, side: -1, count: 48, spread: 70, depth: 4, lip: PARK_LIP, reach: 11.6 },
  { t: 0.8955, side: -1, count: 30, spread: 24, depth: 6, lip: HAIRPIN_LIP, reach: 12 },
]
// Closest safe stand is on the berm lip; rows fan out onto walls and ridges.
const MIN_ROW = 8.5
const FRONT_ROW = 13
// Idle arms reach 0.62 m from the origin, before the per-person scale
// (SCALE * 0.9 to SCALE * 1.1). Centers closer than a diameter intersect.
const BODY_REACH = 0.62
const STAND = BODY_REACH * 2 * SCALE * 1.1
// Open fringe stands on the dirt, about 2 m deep, so the front is a ragged band
// instead of one file. The inner edge is ~3 m onto the road from the old 6.4 m lip
// (the strip edge is 5.75 m). The start uses its own lip, behind the barriers.
const EDGE = 3.4
const DANGER_LINE = 5.55
const CLOSE_SHARE = 0.34
// Meters of retreat: longest for whoever is furthest onto the road. Kept to 1–2 m.
const RETREAT_EDGE = 2
const RETREAT_LINE = 1
// Inside APPROACH they start back; past RELEASE they creep toward the road again.
// A truck slower than CRAWL is parked (the grid), not closing in, so it does not flinch them.
const APPROACH = 18
const RELEASE = 26
const CRAWL = 3
const STEP_RATE = 5.2
const RETURN_RATE = 1.7
// Spectators face the player inside LOOK_NEAR and settle back to the road by LOOK_FAR.
const LOOK_NEAR = 28
const LOOK_FAR = 52
const LOOK_RATE = 4.2
// Unscaled hip height, the tumble pivot; a person's box is HIP tall either side of it.
const HIP = 0.8
const PERSON_HALF = 0.3
const GRAVITY = 9.81
const DOWN_TIME = 8
const HIT_CELL = 4
const STILL = { x: 0, y: 0, z: 0 }
const GROUND = { x0: -255, x1: 255, z0: -195, z1: 195 }

// Instance buffer layout, in floats.
const STRIDE = 20
const POSE = 0
const ANIM = 4
const LOOK = 8
const SLOTS_A = 12
const SLOTS_B = 16

function mulberry32(seed) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

function pickWeighted(rand, items, weights) {
  let r = rand() * weights.reduce((a, b) => a + b, 0)
  for (let i = 0; i < items.length; i++) {
    r -= weights[i]
    if (r <= 0) return items[i]
  }
  return items[items.length - 1]
}

function partOf(meshName) {
  const n = meshName.toLowerCase()
  if (n.startsWith('body')) return SKIN
  if (n.startsWith('shirt')) return SHIRT
  if (n.startsWith('shorts')) return SHORTS
  if (n.startsWith('shoes')) return SHOES
  if (n.startsWith('socks')) return n.includes('secondary') ? SOCK_STRIPE : SOCKS
  if (n.includes('cap')) {
    if (n.includes('primary')) return CAP
    if (n.includes('secondary')) return CAP_TRIM
  }
  return KEEP
}

// Skinned meshes cannot be GPU-instanced, so every clip is sampled once on the CPU into
// textures: one row per frame, one texel per vertex, position and normal in model space.
async function bakeCharacter() {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const root = gltf.scene
  const json = gltf.parser.json
  const meshes = []
  root.traverse((o) => {
    if (o.isSkinnedMesh) meshes.push(o)
  })
  const meshName = (mesh) => {
    const assoc = gltf.parser.associations.get(mesh)
    return assoc?.meshes !== undefined ? json.meshes[assoc.meshes].name : mesh.name
  }

  let vertexCount = 0
  let indexCount = 0
  for (const mesh of meshes) {
    vertexCount += mesh.geometry.attributes.position.count
    indexCount += mesh.geometry.index.count
  }
  const positions = new Float32Array(vertexCount * 3)
  const uvs = new Float32Array(vertexCount * 2)
  const vertexInfo = new Float32Array(vertexCount * 4)
  const indices = new Uint16Array(indexCount)
  let v0 = 0
  let i0 = 0
  for (const mesh of meshes) {
    const geo = mesh.geometry
    const name = meshName(mesh)
    const part = partOf(name)
    const isCap = name.toLowerCase().includes('cap') ? 1 : 0
    const count = geo.attributes.position.count
    uvs.set(geo.attributes.uv.array.subarray(0, count * 2), v0 * 2)
    for (let v = 0; v < count; v++) {
      vertexInfo[(v0 + v) * 4] = v0 + v
      vertexInfo[(v0 + v) * 4 + 1] = part
      vertexInfo[(v0 + v) * 4 + 2] = isCap
    }
    for (let i = 0; i < geo.index.count; i++) indices[i0 + i] = geo.index.getX(i) + v0
    v0 += count
    i0 += geo.index.count
  }

  const mixer = new THREE.AnimationMixer(root)
  const clips = []
  let rows = 0
  for (const spec of CLIPS) {
    const clip = gltf.animations.find((c) => c.name.split('|').pop().trim() === (spec.over ?? (spec.pose ? 'Idle' : spec.name)))
    if (!clip) continue
    const frames = Math.max(1, Math.round((spec.length ?? clip.duration) * FPS))
    clips.push({ ...spec, clip, frames, row: rows })
    rows += frames
  }

  const body = createBody(root)
  const posData = new Float32Array(vertexCount * rows * 4)
  const nrmData = new Float32Array(vertexCount * rows * 4)
  const blend = new THREE.Matrix4()
  const skin = new THREE.Matrix4()
  const post = new THREE.Matrix4()
  const p = new THREE.Vector3()
  const n = new THREE.Vector3()
  for (const entry of clips) {
    mixer.stopAllAction()
    mixer.clipAction(entry.clip).reset().play()
    for (let f = 0; f < entry.frames; f++) {
      if (entry.pose) body.reset()
      mixer.setTime(entry.pose && !entry.over ? 0 : (f / entry.frames) * entry.clip.duration)
      if (entry.pose) body.set(entry.pose(f / FPS))
      root.updateMatrixWorld(true)
      let base = 0
      for (const mesh of meshes) {
        const { bones, boneInverses } = mesh.skeleton
        const boneMats = bones.map((bone, i) => new THREE.Matrix4().multiplyMatrices(bone.matrixWorld, boneInverses[i]))
        post.multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse)
        const geo = mesh.geometry
        const { position, normal, skinIndex, skinWeight } = geo.attributes
        for (let v = 0; v < position.count; v++) {
          const e = blend.elements
          e.fill(0)
          for (let k = 0; k < 4; k++) {
            const w = skinWeight.getComponent(v, k)
            if (w === 0) continue
            const m = boneMats[skinIndex.getComponent(v, k)].elements
            for (let c = 0; c < 16; c++) e[c] += m[c] * w
          }
          skin.multiplyMatrices(post, blend).multiply(mesh.bindMatrix)
          p.fromBufferAttribute(position, v).applyMatrix4(skin)
          n.fromBufferAttribute(normal, v).transformDirection(skin)
          const o = ((entry.row + f) * vertexCount + base + v) * 4
          posData[o] = p.x
          posData[o + 1] = p.y
          posData[o + 2] = p.z
          nrmData[o] = n.x
          nrmData[o + 1] = n.y
          nrmData[o + 2] = n.z
          if (entry.row === 0 && f === 0) positions.set([p.x, p.y, p.z], (base + v) * 3)
        }
        base += position.count
      }
    }
  }

  const dataTexture = (data) => {
    const tex = new THREE.DataTexture(data, vertexCount, rows, THREE.RGBAFormat, THREE.FloatType)
    tex.needsUpdate = true
    return tex
  }
  const palette = meshes[0].material.map
  // Lookups land in the middle of 16 px columns; mipmaps would bleed neighbors in.
  palette.generateMipmaps = false
  palette.minFilter = THREE.LinearFilter
  palette.needsUpdate = true

  const geometry = new THREE.BufferGeometry()
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geometry.setAttribute('crowdVertex', new THREE.BufferAttribute(vertexInfo, 4))
  return { geometry, clips, positions: dataTexture(posData), normals: dataTexture(nrmData), palette }
}

function clothTexture() {
  const data = new Uint8Array(DYES.flatMap((hex) => [hex >> 16, (hex >> 8) & 255, hex & 255, 255]))
  const tex = new THREE.DataTexture(data, DYES.length, 1)
  tex.colorSpace = THREE.SRGBColorSpace
  tex.needsUpdate = true
  return tex
}

function crowdMaterial(baked, time) {
  const pose = attribute('crowdPose', 'vec4')
  const anim = attribute('crowdAnim', 'vec4')
  const look = attribute('crowdLook', 'vec4')
  const slotsA = attribute('crowdSlotsA', 'vec4')
  const slotsB = attribute('crowdSlotsB', 'vec4')
  const vert = attribute('crowdVertex', 'vec4')

  const frame = time.mul(anim.w).add(anim.z).mul(FPS)
  const f0 = mod(floor(frame), anim.y)
  const f1 = mod(f0.add(1), anim.y)
  const between = fract(frame)
  const sample = (tex, f) => textureLoad(tex, ivec2(int(vert.x), int(anim.x.add(f)))).xyz
  const animated = (tex) => mix(sample(tex, f0), sample(tex, f1), between)

  const c = cos(pose.w)
  const s = sin(pose.w)
  const turn = (v) => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)))
  // Knocked-over people tumble head over heels about the hips.
  const tc = cos(look.w)
  const ts = sin(look.w)
  const pitch = (v) => vec3(v.x, v.y.mul(tc).sub(v.z.mul(ts)), v.y.mul(ts).add(v.z.mul(tc)))
  const hip = vec3(0, look.x.mul(HIP), 0)
  // Bareheaded people collapse the cap to a point, which leaves only degenerate triangles.
  const keep = float(1).sub(vert.z.mul(float(1).sub(look.y)))

  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, metalness: 0 })
  const scaled = animated(baked.positions).mul(look.x.mul(keep))
  material.positionNode = turn(pitch(scaled.sub(hip)).add(hip)).add(pose.xyz)
  material.normalNode = transformNormalToView(varying(turn(pitch(animated(baked.normals))))).normalize()

  const slots = [slotsA.x, slotsA.y, slotsA.z, slotsA.w, slotsB.x, slotsB.y, slotsB.z, slotsB.w]
  let slot = float(KEEP)
  slots.forEach((value, part) => {
    slot = select(vert.y.equal(float(part)), value, slot)
  })
  const base = uv()
  const within = clamp(fract(base.y.mul(2)).add(look.z), 0.03, 0.97)
  const swapped = vec2(mod(slot, 16).add(0.5).div(16), floor(slot.div(16)).add(within).div(2))
  const painted = texture(baked.palette, varying(select(slot.lessThan(0), base, swapped))).rgb
  // Same top-to-bottom shade as the drivers' suits.
  const cloth = texture(clothTexture(), varying(vec2(slot.add(0.5).div(DYES.length), 0.5))).rgb.mul(mix(float(0.82), float(1.06), varying(within)))
  const isCloth = varying(select(slot.greaterThan(-0.5).and(slot.lessThan(DYES.length)), float(1), float(0)))
  const color = mix(painted, cloth, step(0.5, isCloth)).mul(PALETTE_BRIGHTNESS)
  material.colorNode = color
  material.emissiveNode = color.mul(0.05)
  return material
}

// Front-row step, or null when backing up would drop them off a lip or into the arch.
// `edge`/`danger` are the stand band on the open dirt. Crowds behind the barriers never call this.
function shyStep(x, y, z, seat, rand, edge, danger) {
  if (seat.dist >= danger || seat.dist < edge - 0.15) return null
  const outX = (x - seat.x) / seat.dist
  const outZ = (z - seat.z) / seat.dist
  const span = danger - edge
  const closeness = span > 0.05 ? Math.min(1, (danger - seat.dist) / span) : 1
  let retreat = RETREAT_LINE + (RETREAT_EDGE - RETREAT_LINE) * closeness + (rand() - 0.5) * 0.2
  retreat = Math.min(RETREAT_EDGE, Math.max(RETREAT_LINE, retreat))
  for (let i = 0; i < 3; i++) {
    const farX = x + outX * retreat
    const farZ = z + outZ * retreat
    if (nearStartArch(farX, farZ)) return null
    const farPlot = plotHeight(farX, farZ) - 0.04
    if (farPlot > y - 0.85 && farPlot < y + 1.3) {
      // The lip flinches first; the back of the fringe follows a beat later.
      const delay = (1 - closeness) * 0.1 + rand() * 0.1
      return { outX, outZ, retreat, farY: terrainHeight(farX, farZ) - 0.04, delay }
    }
    retreat = Math.max(RETREAT_LINE, retreat - 0.35)
  }
  return null
}

// Signed meters from a to b along the lap, the short way round.
function gapAlong(a, b) {
  let d = (b - a) % TRACK_LENGTH
  if (d > TRACK_LENGTH / 2) d -= TRACK_LENGTH
  if (d < -TRACK_LENGTH / 2) d += TRACK_LENGTH
  return d
}

function angDelta(from, to) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from))
}

// The villa terrace by the finish. A body this far outside it stays on the roadside.
const VILLA_PAD = 0.6

function inVillaLot(x, z) {
  return onTerrace(x, z, VILLA_PAD)
}

function claimStand(taken, x, z) {
  const key = `${Math.floor(x / STAND)},${Math.floor(z / STAND)}`
  let list = taken.get(key)
  if (!list) taken.set(key, (list = []))
  list.push({ x, z })
}

// True when someone already stands inside the idle diameter.
function tooClose(taken, x, z) {
  const cx = Math.floor(x / STAND)
  const cz = Math.floor(z / STAND)
  const limit = STAND * STAND
  for (let dx = -1; dx <= 1; dx++) {
    for (let dz = -1; dz <= 1; dz++) {
      const list = taken.get(`${cx + dx},${cz + dz}`)
      if (!list) continue
      for (let i = 0; i < list.length; i++) {
        const q = list[i]
        const ddx = q.x - x
        const ddz = q.z - z
        if (ddx * ddx + ddz * ddz < limit) return true
      }
    }
  }
  return false
}

function placeSpot(spot, rand, taken) {
  const center = pointAtT(spot.t)
  const people = []
  const maxRow = spot.reach ?? FRONT_ROW + spot.depth + 18
  const closeGoal = Math.round(spot.count * CLOSE_SHARE)
  // The start stands behind the barriers, so that crowd stays put. Open sections step aside.
  const sheltered = spot.lip != null
  let close = 0
  // Extra tries: ridge/view filters and the stand gap reject a lot of samples.
  // The first stretch only accepts the lip fringe; after that the berm fills as before.
  const fringeTries = spot.count * 8
  for (let tries = 0; tries < spot.count * 40 && people.length < spot.count; tries++) {
    const along = (rand() - 0.5) * spot.spread
    const p = pointAtS(center.s + along)
    const fromJump = gapAlong(JUMP_S, p.s)
    const onRamp = fromJump > JUMP_CLEAR[0] && fromJump < JUMP_CLEAR[1]
    const bold = close < closeGoal && tries < fringeTries && !onRamp
    if (nearBridge(p.s)) continue
    const roadY = plotHeight(p.x, p.z)
    // Denser near the road, but the front is a band with a sideways wobble, not a ruled line.
    // The start lip sits behind the barriers. Everywhere else the fringe is up on the dirt.
    const edge = spot.lip ?? EDGE
    const danger = edge + (DANGER_LINE - EDGE)
    let latAbs = bold
      ? edge + (danger - edge) * (0.08 + 0.92 * rand() ** 1.12)
      : MIN_ROW + (maxRow - MIN_ROW) * rand() ** 1.4
    latAbs += (rand() - 0.5) * (bold ? 0.95 : 1.35)
    if (bold) latAbs = Math.min(danger - 0.08, Math.max(edge + 0.05, latAbs))
    else if (latAbs < MIN_ROW - 0.15) latAbs = MIN_ROW - 0.15 + rand() * 0.9
    const minStand = bold ? edge - 0.2 : MIN_ROW - 0.7
    let x = 0
    let z = 0
    let y = 0
    let seat = null
    let seated = false
    for (let climb = 0; climb < 12; climb++) {
      if (spot.reach && latAbs > spot.reach) break
      const lateral = latAbs * spot.side
      x = p.x + p.fz * lateral
      z = p.z - p.fx * lateral
      if (x < GROUND.x0 || x > GROUND.x1 || z < GROUND.z0 || z > GROUND.z1) break
      // Stepping further out walks into the yards. Drop the try and stand nearer the road.
      if (inVillaLot(x, z) || nearVillaLane(x, z, 0.9)) break
      seat = nearestOnTrack(x, z)
      // The lot blocks the view. Walking further out would line them up behind the tents.
      if (nearPaddock(x, z, 2)) break
      if (nearPowerLine(x, z, 1.2)) {
        latAbs += 2
        continue
      }
      if (nearFence(x, z, 0.2)) {
        latAbs += 0.8
        continue
      }
      if (nearFoodTruck(x, z) || nearParkedCar(x, z) || nearTvVan(x, z) || nearBillboard(x, z)) {
        latAbs += 2.4
        continue
      }
      if (seat.dist < minStand || nearStartArch(x, z)) {
        latAbs += 1.2
        continue
      }
      y = plotHeight(x, z)
      if (y < WATER_LEVEL + 0.6) {
        latAbs += 1.4
        continue
      }
      // Overlook the cars — never stand far down a bank or wash.
      if (y < roadY - 1) {
        latAbs += 1.6
        continue
      }
      // Skip holes: a ring of higher ground means a bowl with no view of the road.
      let around = 0
      const ring = 3.2
      for (const [dx, dz] of [
        [ring, 0],
        [-ring, 0],
        [0, ring],
        [0, -ring],
        [ring, ring],
        [-ring, ring],
        [ring, -ring],
        [-ring, -ring],
      ]) {
        around += plotHeight(x + dx, z + dz)
      }
      if (around / 8 > y + 0.5) {
        latAbs += 1.4
        continue
      }
      const slope = Math.max(
        Math.abs(plotHeight(x + 0.6, z) - plotHeight(x - 0.6, z)),
        Math.abs(plotHeight(x, z + 0.6) - plotHeight(x, z - 0.6)),
      )
      if (slope > 0.8) {
        latAbs += 1.2
        continue
      }
      seated = true
      break
    }
    if (!seated || tooClose(taken, x, z) || nearBridge(seat.s)) continue
    const homeY = terrainHeight(x, z) - 0.04
    const step = bold && !sheltered ? shyStep(x, y - 0.04, z, seat, rand, edge, danger) : null
    // A lip try that climbed into the safe rows is not the fringe. Leave the slot open.
    if (bold && !sheltered && !step) continue
    claimStand(taken, x, z)
    if (bold) close++
    // Face the road, loosely.
    const yaw = Math.atan2(-p.fz * spot.side, p.fx * spot.side) + (rand() - 0.5) * 1.1
    const dist = seat.dist
    people.push(step ? { x, y: homeY, z, yaw, dist, ...step } : { x, y: homeY, z, yaw, dist })
  }
  return { center, people }
}

// Share of roadside spectators left out, those standing farthest from the road first.
const CROWD_CUT = 0.2

// Half a truck and some room to swerve, either side of the pit lane's middle.
const PIT_LANE_CLEAR = 3

// The start crowd is spared; the whole cut comes from the other spots.
function thinFarthest(people, spared) {
  const far = people.filter((p) => !spared.has(p)).sort((a, b) => b.dist - a.dist)
  for (const p of far.slice(0, Math.round(people.length * CROWD_CUT))) p.cut = true
}

function fillInstances(people, clips, rand) {
  const data = new Float32Array(people.length * STRIDE)
  const clipWeights = clips.map((c) => c.weight)
  people.forEach((person, i) => {
    const o = i * STRIDE
    const clip = pickWeighted(rand, clips, clipWeights)
    data.set([person.x, person.y, person.z, person.yaw], o + POSE)
    data.set([clip.row, clip.frames, rand() * 10, 0.85 + rand() * 0.3], o + ANIM)
    data.set([SCALE * (0.9 + rand() * 0.2), rand() < CAP_CHANCE ? 1 : 0, -0.22 + rand() * 0.26, 0], o + LOOK)
    const cloth = () => Math.floor(rand() * CLOTH.length)
    const socks = cloth()
    data.set([pickWeighted(rand, SKIN_SLOTS, SKIN_WEIGHTS), cloth(), cloth(), cloth()], o + SLOTS_A)
    data.set([socks, rand() < 0.5 ? socks : cloth(), cloth(), cloth()], o + SLOTS_B)
  })
  return data
}

// One draw per cluster: each has its own bounds, so clusters behind the camera are culled.
function clusterGeometry(base, people, data) {
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.setIndex(base.index)
  for (const name of ['position', 'uv', 'crowdVertex']) geometry.setAttribute(name, base.attributes[name])
  // WebGPU allows 8 vertex buffers, so the per-person data shares one interleaved buffer.
  const buffer = new THREE.InstancedInterleavedBuffer(data, STRIDE)
  geometry.setAttribute('crowdPose', new THREE.InterleavedBufferAttribute(buffer, 4, POSE))
  geometry.setAttribute('crowdAnim', new THREE.InterleavedBufferAttribute(buffer, 4, ANIM))
  geometry.setAttribute('crowdLook', new THREE.InterleavedBufferAttribute(buffer, 4, LOOK))
  geometry.setAttribute('crowdSlotsA', new THREE.InterleavedBufferAttribute(buffer, 4, SLOTS_A))
  geometry.setAttribute('crowdSlotsB', new THREE.InterleavedBufferAttribute(buffer, 4, SLOTS_B))
  geometry.instanceCount = people.length

  const box = new THREE.Box3()
  for (const person of people) box.expandByPoint(new THREE.Vector3(person.x, person.y, person.z))
  // The lip fringe steps back up to 2 m, so the cull box has to cover that plus the body.
  box.min.addScalar(-3.5)
  box.max.addScalar(3.5)
  box.max.y += 2
  geometry.boundingBox = box
  geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere())
  return geometry
}

const hitKey = (x, z) => `${Math.floor(x / HIT_CELL)},${Math.floor(z / HIT_CELL)}`

// Lowest point of a person tumbled by `tilt`, below the hip pivot.
function hipDrop(person, tilt) {
  const half = HIP * person.scale
  return half * Math.abs(Math.cos(tilt)) + PERSON_HALF * Math.abs(Math.sin(tilt))
}

// Truck space, covering the body and wheel flares from the vehicle shell.
const TRUCK_HALF = { x: 1.3, y: 0.65, z: 2.6 }
const TRUCK_CENTER = new THREE.Vector3(0, 1.2, 0)
// A thrown person glancing off another truck: bounce, scrape along it, yelp if it was hard.
const BODY_BOUNCE = 0.35
const BODY_SCRAPE = 0.75
const BODY_OUCH_SPEED = 4
// A body on the ground is thrown again once a truck is actually rolling over it.
const RUN_OVER_SPEED = 2
// The truck box rides above a prone body, so a run-over still counts this far below it.
const RUN_OVER_CLEARANCE = 0.85

async function createCheer(clusters) {
  let ctx = null
  let gains = null
  let failed = false
  let buffers = null
  let ouches = []
  let starting = null
  let listenerX = 0
  let listenerZ = 0
  let muted = false
  let voices = 0
  let lastOuch = -Infinity
  let lastPick = -1
  let click = null
  let clickVoices = 0
  let lastClick = -Infinity
  let thud = null
  let thumpVoices = 0
  let lastThump = -Infinity
  const load = (url) =>
    fetch(assetUrl(url))
      .then((res) => (res.ok ? res.arrayBuffer() : null))
      .catch(() => null)
  const [raws, ouchRaws, clickRaw, thumpRaw] = await Promise.all([
    Promise.all(CHEER_URLS.map(load)),
    Promise.all(OUCH_URLS.map(load)),
    load(FLASH_URL),
    load(THUMP_URL),
  ])
  if (raws.every((raw) => !raw)) failed = true

  async function start() {
    if (failed || gains || raws.every((raw) => !raw)) return
    const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!Ctor) {
      failed = true
      return
    }
    try {
      if (!ctx) ctx = new Ctor()
      if (!buffers) {
        buffers = await Promise.all(raws.map((raw) => (raw ? ctx.decodeAudioData(raw.slice(0)) : null)))
        const decoded = await Promise.all(
          ouchRaws.map((raw) => (raw ? ctx.decodeAudioData(raw.slice(0)).catch(() => null) : null)),
        )
        ouches = decoded.filter(Boolean)
        click = clickRaw ? await ctx.decodeAudioData(clickRaw.slice(0)).catch(() => null) : null
        thud = thumpRaw ? await ctx.decodeAudioData(thumpRaw.slice(0)).catch(() => null) : null
      }
      gains = []
      for (const buffer of buffers) {
        if (!buffer) {
          gains.push(null)
          continue
        }
        const source = ctx.createBufferSource()
        source.buffer = buffer
        source.loop = true
        const gain = ctx.createGain()
        gain.gain.value = 0
        source.connect(gain)
        gain.connect(outputFor(ctx, 'world'))
        source.start()
        gains.push(gain)
      }
      if (gains.every((g) => !g)) failed = true
    } catch (err) {
      try {
        ctx?.close()
      } catch (closeErr) {}
      ctx = null
      gains = null
      failed = true
    }
  }

  return {
    resume() {
      if (failed) return
      if (!starting) starting = start().finally(() => { starting = null })
      if (ctx?.state === 'suspended') ctx.resume().catch(() => {})
    },
    ouch(x, z) {
      if (!ctx || muted || ouches.length === 0 || voices >= OUCH_MAX_VOICES) return
      const now = ctx.currentTime
      if (now - lastOuch < OUCH_GAP) return
      const d = Math.hypot(x - listenerX, z - listenerZ)
      if (d >= OUCH_HEAR_DIST) return
      const fade = 1 - d / OUCH_HEAR_DIST
      // Never the same clip twice in a row while there is a choice.
      let pick = Math.floor(Math.random() * ouches.length)
      if (ouches.length > 1 && pick === lastPick) pick = (pick + 1 + Math.floor(Math.random() * (ouches.length - 1))) % ouches.length
      lastPick = pick
      lastOuch = now
      try {
        const source = ctx.createBufferSource()
        source.buffer = ouches[pick]
        source.playbackRate.value = 0.88 + Math.random() * 0.3
        const gain = ctx.createGain()
        gain.gain.value = OUCH_LEVEL * fade * fade * (0.75 + Math.random() * 0.25)
        source.connect(gain)
        gain.connect(outputFor(ctx, 'world'))
        voices++
        source.onended = () => {
          voices--
          gain.disconnect()
        }
        source.start()
      } catch (err) {}
    },
    thump(x, z) {
      if (!ctx || muted || !thud || thumpVoices >= THUMP_MAX_VOICES) return
      const now = ctx.currentTime
      if (now - lastThump < THUMP_GAP) return
      const d = Math.hypot(x - listenerX, z - listenerZ)
      if (d >= THUMP_HEAR_DIST) return
      const fade = 1 - d / THUMP_HEAR_DIST
      lastThump = now
      try {
        const source = ctx.createBufferSource()
        source.buffer = thud
        source.playbackRate.value = 0.94 + Math.random() * 0.1
        const gain = ctx.createGain()
        gain.gain.value = THUMP_LEVEL * fade * fade * (0.85 + Math.random() * 0.15)
        source.connect(gain)
        gain.connect(outputFor(ctx, 'world'))
        thumpVoices++
        source.onended = () => {
          thumpVoices--
          gain.disconnect()
        }
        source.start()
      } catch (err) {}
    },
    flash(x, z) {
      if (!ctx || muted || !click || clickVoices >= FLASH_MAX_VOICES) return
      const now = ctx.currentTime
      if (now - lastClick < FLASH_GAP) return
      const d = Math.hypot(x - listenerX, z - listenerZ)
      if (d >= FLASH_HEAR_DIST) return
      const fade = 1 - d / FLASH_HEAR_DIST
      lastClick = now
      try {
        const source = ctx.createBufferSource()
        source.buffer = click
        source.playbackRate.value = 0.9 + Math.random() * 0.25
        const gain = ctx.createGain()
        gain.gain.value = FLASH_LEVEL * fade * fade * (0.6 + Math.random() * 0.4)
        source.connect(gain)
        gain.connect(outputFor(ctx, 'world'))
        clickVoices++
        source.onended = () => {
          clickVoices--
          gain.disconnect()
        }
        source.start()
      } catch (err) {}
    },
    update(x, z, silent) {
      listenerX = x
      listenerZ = z
      muted = silent
      if (!gains || !ctx) return
      const levels = gains.map(() => 0)
      if (!silent) {
        for (const cluster of clusters) {
          if (cluster.cheer === null) continue
          const d = Math.hypot(cluster.x - x, cluster.z - z)
          if (d >= HEAR_DIST) continue
          const fade = Math.min(1, Math.max(0, (HEAR_DIST - d) / (HEAR_DIST - FULL_DIST)))
          const level = Math.min(0.95, CHEER_LEVEL * fade * fade * Math.min(1, 0.45 + cluster.size / 120))
          const i = cluster.cheer
          levels[i] = Math.max(levels[i], level)
        }
      }
      try {
        const now = ctx.currentTime
        for (let i = 0; i < gains.length; i++) gains[i]?.gain.setTargetAtTime(levels[i], now, 0.12)
      } catch (err) {}
    },
  }
}

// Grayscale starburst: hot core, a long anamorphic streak and a few rays.
function flashTexture() {
  const size = 256
  const c = size / 2
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = size
  const g = canvas.getContext('2d')
  g.fillStyle = '#000'
  g.fillRect(0, 0, size, size)
  g.globalCompositeOperation = 'lighter'
  const glow = (radius, stops) => {
    const grad = g.createRadialGradient(0, 0, 0, 0, 0, radius)
    for (const [at, a] of stops) grad.addColorStop(at, `rgba(255,255,255,${a})`)
    g.fillStyle = grad
    g.beginPath()
    g.arc(0, 0, radius, 0, Math.PI * 2)
    g.fill()
  }
  g.translate(c, c)
  glow(c * 0.42, [[0, 1], [0.25, 0.9], [1, 0]])
  g.save()
  g.scale(1, 0.035)
  glow(c, [[0, 1], [0.4, 0.5], [1, 0]])
  g.restore()
  const rand = mulberry32(7)
  for (let i = 0; i < 10; i++) {
    g.save()
    g.rotate((i / 10) * Math.PI * 2 + (rand() - 0.5) * 0.4)
    g.scale(1, 0.025)
    glow(c * (0.45 + rand() * 0.3), [[0, 0.8], [1, 0]])
    g.restore()
  }
  const tex = new THREE.CanvasTexture(canvas)
  tex.needsUpdate = true
  return tex
}

function createFlashes(scene) {
  const material = new THREE.SpriteNodeMaterial({
    transparent: true,
    depthWrite: false,
    blending: THREE.AdditiveBlending,
    fog: false,
  })
  const mask = texture(flashTexture()).r
  material.colorNode = vec3(1, 0.97, 0.92).mul(mask).mul(userData('flash', 'float'))
  const pool = []
  for (let i = 0; i < FLASH_POOL; i++) {
    const sprite = new THREE.Sprite(material)
    sprite.visible = false
    sprite.frustumCulled = false
    sprite.userData.flash = 0
    sprite.renderOrder = 10
    scene.add(sprite)
    pool.push({ sprite, age: FLASH_LIFE, size: 1 })
  }
  let next = 0
  return {
    fire(x, y, z) {
      const flash = pool[next]
      next = (next + 1) % pool.length
      flash.age = 0
      flash.size = FLASH_SIZE * (0.75 + Math.random() * 0.5)
      flash.sprite.position.set(x, y, z)
      flash.sprite.visible = true
    },
    update(dt) {
      for (const flash of pool) {
        if (!flash.sprite.visible) continue
        flash.age += dt
        if (flash.age >= FLASH_LIFE) {
          flash.sprite.visible = false
          continue
        }
        const fade = 1 - flash.age / FLASH_LIFE
        flash.sprite.userData.flash = FLASH_PEAK * fade * fade
        flash.sprite.scale.setScalar(flash.size * (0.7 + 0.3 * fade))
      }
    },
  }
}

// waves(x, z, speed, depth): makes the sea give way where someone falls in, and returns whether it did.
export async function createCrowd(scene, waves = () => false) {
  const baked = await bakeCharacter()
  const time = uniform(0)
  const material = crowdMaterial(baked, time)
  const rand = mulberry32(1987)
  const clusters = []
  const grid = new Map()
  const flying = new Set()
  const byId = []
  const knocks = []
  let echoing = false
  // Everyone thrown and not yet landed, with the index of the truck that threw them.
  const thrown = new Map()
  const struck = []
  const truckCenter = new THREE.Vector3()
  const truckInv = new THREE.Quaternion()
  const local = new THREE.Vector3()
  const normal = new THREE.Vector3()
  const lever = new THREE.Vector3()
  const pointVel = new THREE.Vector3()
  let bodies = []
  let total = 0
  const spots = []
  // Returns the people as they stand, in the order given. Staff don't cheer, and nothing is planted around them.
  const addCluster = (placed, { staff = false } = {}) => {
    if (placed.length === 0) return []
    // Flora and replay keep every stand, cut ones too, so no plant moves into a gap.
    if (!staff) for (const p of placed) spots.push({ x: p.x, z: p.z })
    // Cut people still draw their looks, so everyone kept keeps theirs.
    const full = fillInstances(placed, baked.clips, rand)
    const people = placed.filter((p) => !p.cut)
    if (people.length === 0) return []
    const data = new Float32Array(people.length * STRIDE)
    let row = 0
    placed.forEach((p, i) => {
      if (!p.cut) data.set(full.subarray(i * STRIDE, (i + 1) * STRIDE), STRIDE * row++)
    })
    const geometry = clusterGeometry(baked.geometry, people, data)
    const mesh = new THREE.Mesh(geometry, material)
    // Culled by its box: a stand is long and low, and the sphere round it is often in view when nobody is.
    mesh.intersectsFrustum = (frustum) => frustum.intersectsBox(geometry.boundingBox)
    mesh.castShadow = true
    mesh.receiveShadow = true
    scene.add(mesh)
    const cx = people.reduce((sum, p) => sum + p.x, 0) / people.length
    const cz = people.reduce((sum, p) => sum + p.z, 0) / people.length
    let radius = 0
    for (const p of people) radius = Math.max(radius, Math.hypot(p.x - cx, p.z - cz))
    const cluster = {
      mesh,
      data,
      buffer: geometry.attributes.crowdPose.data,
      airborne: 0,
      shy: [],
      moving: 0,
      looking: 0,
      x: cx,
      z: cz,
      reach: radius + RELEASE,
      lookReach: radius + LOOK_FAR,
    }
    const members = []
    people.forEach((p, i) => {
      const person = {
        ...p,
        cluster,
        o: i * STRIDE,
        id: byId.length,
        scale: data[i * STRIDE + LOOK],
        face: p.yaw,
        px: 0, py: 0, pz: 0, vx: 0, vy: 0, vz: 0, spin: 0, tilt: 0, tumble: 0, down: 0,
      }
      byId.push(person)
      if (p.retreat) {
        person.homeX = p.x
        person.homeY = p.y
        person.homeZ = p.z
        person.back = 0
        person.seen = 0
        cluster.shy.push(person)
      }
      const key = hitKey(p.x, p.z)
      if (!grid.has(key)) grid.set(key, [])
      grid.get(key).push(person)
      members.push(person)
    })
    cluster.size = people.length
    cluster.cheer = staff ? null : clusters.length % CHEER_URLS.length
    cluster.people = members
    clusters.push(cluster)
    total += people.length
    return members
  }
  const guests = foodTruckGuests()
  const crew = paddockCrew()
  const boats = yachtGuests()
  const taken = new Map()
  for (const p of guests) claimStand(taken, p.x, p.z)
  for (const p of crew) claimStand(taken, p.x, p.z)
  for (const group of boats) for (const p of group) claimStand(taken, p.x, p.z)
  const roadside = SPOTS.map((spot) => placeSpot(spot, rand, taken).people)
  const atStart = new Set(roadside.filter((_, i) => SPOTS[i].lip === CROWD_BEHIND).flat())
  thinFarthest(roadside.flat(), atStart)
  // Nobody waits in the pit lane. After the thinning, so that still picks the same people.
  for (const p of roadside.flat()) if (onPitLane(p.x, p.z, PIT_LANE_CLEAR)) p.cut = true
  for (const people of roadside) addCluster(people)
  addCluster(guests)
  const greeters = addCluster(crew)
  for (const group of boats) addCluster(group)
  addCluster(beachfrontGuests())
  // Last, so everyone before them keeps their looks.
  const mechanics = addCluster(paddockMechanics())
  const tvCrew = addCluster(tvCrewPeople(), { staff: true })
  const firefighters = addCluster(paddockFirefighters())
  const cheer = await createCheer(clusters)
  const flashes = createFlashes(scene)
  const splash = createSplash(scene)
  let lastX = null
  let lastZ = 0

  // Of a few random standing spectators, the one nearest the truck takes the shot.
  function snap(cluster, x, z) {
    let best = null
    let bestD = Infinity
    for (let k = 0; k < 3; k++) {
      const person = cluster.people[Math.floor(Math.random() * cluster.people.length)]
      if (flying.has(person)) continue
      const d = Math.hypot(person.x - x, person.z - z)
      if (d < bestD) {
        best = person
        bestD = d
      }
    }
    if (!best || bestD > FLASH_DIST) return
    const reach = FLASH_REACH * best.scale
    flashes.fire(
      best.x + Math.sin(best.yaw) * reach,
      best.y + FLASH_HEIGHT * best.scale,
      best.z + Math.cos(best.yaw) * reach,
    )
    cheer.flash(best.x, best.z)
  }

  function shoot(dt, x, z) {
    const speed = lastX === null ? 0 : Math.hypot(x - lastX, z - lastZ) / dt
    lastX = x
    lastZ = z
    const pace = Math.min(1, speed / FLASH_FULL_SPEED)
    if (pace < 0.1) return
    for (const cluster of clusters) {
      const d = Math.hypot(cluster.x - x, cluster.z - z)
      if (d >= FLASH_DIST) continue
      const near = 1 - d / FLASH_DIST
      const rate = FLASH_RATE * pace * near * Math.min(1, cluster.size / 60)
      if (Math.random() < rate * dt) snap(cluster, x, z)
    }
  }

  function write(person, x, y, z, yaw, tilt) {
    const { data, buffer } = person.cluster
    data[person.o + POSE] = x
    data[person.o + POSE + 1] = y
    data[person.o + POSE + 2] = z
    data[person.o + POSE + 3] = yaw
    data[person.o + LOOK + 3] = tilt
    buffer.needsUpdate = true
  }

  function launch(person, t, v, truck) {
    if (person.busy) return
    const already = flying.has(person)
    const x = already ? person.px : person.x
    const y = already ? person.py : person.y
    const z = already ? person.pz : person.z
    const dx = x - t.x
    const dz = z - t.z
    const len = Math.hypot(dx, dz) || 1
    const speed = Math.hypot(v.x, v.z)
    const carry = 1.1 + Math.random() * 0.3
    const kick = 1.5 + speed * 0.25
    person.px = x
    person.py = y
    person.pz = z
    person.vx = v.x * carry + (dx / len) * kick
    person.vz = v.z * carry + (dz / len) * kick
    person.vy = 2 + speed * (0.2 + Math.random() * 0.2)
    if (!already) person.heading = person.face
    person.spin = (Math.random() - 0.5) * (4 + speed * 0.4)
    person.tilt = 0
    person.tumble = (Math.random() < 0.5 ? -1 : 1) * (3 + speed * 0.35)
    person.down = 0
    // Launched from inside this truck's box; it only collides once they have cleared it.
    person.ignore = truck
    if (already) return
    flying.add(person)
    if (person.cluster.airborne++ === 0) person.cluster.mesh.frustumCulled = false
  }

  function blow(person, at, x, y, z) {
    const wave = waveAt(at, { x, y, z }, WAVE.people, 0.25)
    if (!wave) return
    launch(person, at, STILL, null)
    person.vx = wave.x
    person.vy = wave.y
    person.vz = wave.z
    // Feet just clear the ground, or the landing clamp eats the lift of someone lying down.
    person.py += 0.05
    person.spin = (Math.random() - 0.5) * 12 * wave.power
    person.tumble = (Math.random() < 0.5 ? -1 : 1) * (3 + 7 * wave.power)
    cheer.ouch(x, z)
  }

  function land(person) {
    flying.delete(person)
    thrown.delete(person)
    write(person, person.x, person.y, person.z, person.yaw, 0)
    if (--person.cluster.airborne === 0) person.cluster.mesh.frustumCulled = true
  }

  // Truck boxes for this frame, shared by everyone in the air.
  const poses = []
  function poseTrucks() {
    bodies.forEach((truck, i) => {
      const pose = (poses[i] ??= { center: new THREE.Vector3(), rot: new THREE.Quaternion(), inv: new THREE.Quaternion(), t: null })
      const r = truck.rotation()
      pose.truck = truck
      pose.t = truck.translation()
      pose.rot.set(r.x, r.y, r.z, r.w)
      pose.inv.copy(pose.rot).invert()
      pose.center.copy(TRUCK_CENTER).applyQuaternion(pose.rot).add(pose.t)
    })
    poses.length = bodies.length
  }

  // Thrown people are boxes too: push them out of any truck they fly into and bounce them off it.
  // Once they are down, the whole body is a target and a rolling truck throws them again.
  function bump(person) {
    const half = HIP * person.scale
    const reach = hipDrop(person, person.tilt)
    const flat = Math.abs(Math.sin(person.tilt))
    const radius = PERSON_HALF + (half - PERSON_HALF) * flat
    const floorY = terrainHeight(person.px, person.pz) - half + reach
    const grounded = person.py <= floorY + 0.25 && person.vy < 0.5
    for (const { truck, t, center, rot, inv } of poses) {
      const hy = person.py + half
      if (Math.abs(person.px - center.x) > 4 || Math.abs(person.pz - center.z) > 4 || Math.abs(hy - center.y) > 4) {
        if (person.ignore === truck) person.ignore = null
        continue
      }
      local.set(person.px - center.x, hy - center.y, person.pz - center.z).applyQuaternion(inv)
      const ox = TRUCK_HALF.x + PERSON_HALF - Math.abs(local.x)
      const oy = TRUCK_HALF.y + reach - Math.abs(local.y)
      const oz = TRUCK_HALF.z + PERSON_HALF - Math.abs(local.z)
      const spanX = TRUCK_HALF.x + radius - Math.abs(local.x)
      const spanZ = TRUCK_HALF.z + radius - Math.abs(local.z)
      const under = local.y < TRUCK_HALF.y && local.y > -TRUCK_HALF.y - RUN_OVER_CLEARANCE
      const runOver = grounded && spanX > 0 && spanZ > 0 && under
      if ((ox <= 0 || oy <= 0 || oz <= 0) && !runOver) {
        if (person.ignore === truck) person.ignore = null
        continue
      }
      if (person.ignore === truck) continue
      if (runOver) {
        const v = truck.linvel()
        if (Math.hypot(v.x, v.z) >= RUN_OVER_SPEED) {
          // Feet just clear the ground. This frame's landing clamp would otherwise eat the upward kick.
          person.py = terrainHeight(person.px, person.pz) + 0.05
          launch(person, center, v, truck)
          cheer.ouch(person.px, person.pz)
          cheer.thump(person.px, person.pz)
          return
        }
      }
      if (ox <= 0 || oy <= 0 || oz <= 0) continue
      const depth = Math.min(ox, oy, oz)
      if (depth === oy) normal.set(0, Math.sign(local.y) || 1, 0)
      else if (depth === ox) normal.set(Math.sign(local.x) || 1, 0, 0)
      else normal.set(0, 0, Math.sign(local.z) || 1)
      normal.applyQuaternion(rot)
      person.px += normal.x * depth
      person.py += normal.y * depth
      person.pz += normal.z * depth

      const v = truck.linvel()
      const w = truck.angvel()
      lever.set(person.px - t.x, person.py + half - t.y, person.pz - t.z)
      pointVel.set(w.x, w.y, w.z).cross(lever).add(v)
      const rx = person.vx - pointVel.x
      const ry = person.vy - pointVel.y
      const rz = person.vz - pointVel.z
      const vn = rx * normal.x + ry * normal.y + rz * normal.z
      if (vn >= 0) continue
      const bounced = -vn * BODY_BOUNCE
      const tx = (rx - vn * normal.x) * BODY_SCRAPE
      const ty = (ry - vn * normal.y) * BODY_SCRAPE
      const tz = (rz - vn * normal.z) * BODY_SCRAPE
      person.vx = pointVel.x + tx + normal.x * bounced
      person.vy = pointVel.y + ty + normal.y * bounced
      person.vz = pointVel.z + tz + normal.z * bounced
      person.spin = person.spin * 0.9 + (Math.random() - 0.5) * -vn * 0.8
      person.tumble = person.tumble * 0.9 + (Math.random() - 0.5) * -vn * 1.2
      if (-vn > BODY_OUCH_SPEED) {
        cheer.ouch(person.px, person.pz)
        cheer.thump(person.px, person.pz)
      }
    }
  }

  function fly(person, dt) {
    const hip = HIP * person.scale
    person.vy -= GRAVITY * dt
    person.px += person.vx * dt
    person.py += person.vy * dt
    person.pz += person.vz * dt
    person.heading += person.spin * dt
    person.tilt += person.tumble * dt
    bump(person)
    const ground = terrainHeight(person.px, person.pz)
    const floor = ground - hip + hipDrop(person, person.tilt)
    const fall = Math.max(0, -person.vy)
    if (person.py <= floor) {
      person.py = floor
      if (person.vy < -3) {
        person.vy *= -0.3
        person.vx *= 0.7
        person.vz *= 0.7
        person.spin *= 0.6
        person.tumble *= 0.6
      } else {
        person.vy = 0
        const drag = Math.exp(-5 * dt)
        person.vx *= drag
        person.vz *= drag
        person.spin *= drag
        person.tumble *= Math.exp(-6 * dt)
        // Settle flat on the back or the front, whichever is nearer.
        if (Math.abs(person.tumble) < 2) {
          const lying = Math.round((person.tilt - Math.PI / 2) / Math.PI) * Math.PI + Math.PI / 2
          person.tilt += (lying - person.tilt) * Math.min(1, 6 * dt)
        }
      }
    }
    // One splash per entry. Tumbling swings the low point, so stay wet until the body is clear.
    const lowest = person.py + hip - hipDrop(person, person.tilt)
    if (ground < WATER_LEVEL - 0.05 && lowest <= WATER_LEVEL) {
      if (!person.wet) {
        person.wet = true
        const impact = fall + Math.hypot(person.vx, person.vz) * 0.35
        if (impact > 1.5) {
          const waved = waves(person.px, person.pz, impact, WATER_LEVEL - ground)
          splash.burst(person.px, person.pz, impact, WATER_LEVEL, null, !waved)
        }
      }
    } else if (lowest > WATER_LEVEL + 0.8) {
      person.wet = false
    }
    write(person, person.px, person.py, person.pz, person.heading, person.tilt)
  }

  // Lip crowds ease 1–2 m back as a truck closes in, then creep forward once it has passed.
  // Threat is measured from where they stand, so stepping away does not cancel the flinch.
  const truckXZ = []
  function giveWay(dt) {
    if (bodies.length === 0) return
    truckXZ.length = 0
    let rolling = false
    for (const truck of bodies) {
      const t = truck.translation()
      const v = truck.linvel()
      const speed = Math.hypot(v.x, v.z)
      if (speed >= CRAWL) rolling = true
      truckXZ.push(t.x, t.z, speed)
    }
    if (!rolling && clusters.every((c) => c.moving === 0)) return
    for (const cluster of clusters) {
      if (cluster.shy.length === 0) continue
      let near = cluster.moving > 0
      if (!near) {
        for (let i = 0; i < truckXZ.length; i += 3) {
          if (truckXZ[i + 2] < CRAWL) continue
          if (Math.hypot(cluster.x - truckXZ[i], cluster.z - truckXZ[i + 1]) < cluster.reach) {
            near = true
            break
          }
        }
      }
      if (!near) continue
      let moving = 0
      let moved = false
      for (const person of cluster.shy) {
        if (flying.has(person)) {
          if (person.back > 0.02) moving++
          continue
        }
        let approach = Infinity
        let beside = Infinity
        for (let i = 0; i < truckXZ.length; i += 3) {
          const d = Math.hypot(person.homeX - truckXZ[i], person.homeZ - truckXZ[i + 1])
          if (truckXZ[i + 2] >= CRAWL) {
            if (d < approach) approach = d
          } else if (d < beside) beside = d
        }
        // A car that slows beside them keeps them back; a parked car never starts it.
        const holding = person.back > 0.05 || person.seen > person.delay
        const threat = Math.min(approach, holding ? beside : Infinity)
        if (threat < APPROACH) person.seen = Math.min(person.seen + dt, person.delay + 0.4)
        else if (threat > RELEASE) person.seen = 0
        const want = person.seen > person.delay ? person.retreat : 0
        const rate = want > person.back ? STEP_RATE : RETURN_RATE
        let next = person.back + (want - person.back) * (1 - Math.exp(-rate * dt))
        if (Math.abs(want - next) < 0.02) next = want
        if (Math.abs(next - person.back) >= 1e-4) {
          person.back = next
          const x = person.homeX + person.outX * person.back
          const z = person.homeZ + person.outZ * person.back
          const y = person.homeY + (person.farY - person.homeY) * (person.back / person.retreat)
          person.x = x
          person.y = y
          person.z = z
          cluster.data[person.o + POSE] = x
          cluster.data[person.o + POSE + 1] = y
          cluster.data[person.o + POSE + 2] = z
          moved = true
        }
        if (person.back > 0.02 || person.seen > 0) moving++
      }
      cluster.moving = moving
      if (moved) cluster.buffer.needsUpdate = true
    }
  }

  // Whole body, since a person is one baked mesh. Eases back to the road-facing yaw once the car leaves.
  function watch(dt, carX, carZ) {
    for (const cluster of clusters) {
      let near = cluster.looking > 0
      if (!near && Math.hypot(cluster.x - carX, cluster.z - carZ) < cluster.lookReach) near = true
      if (!near) continue
      let looking = 0
      let moved = false
      for (const person of cluster.people) {
        if (person.busy) continue
        if (flying.has(person)) {
          if (Math.abs(angDelta(person.face, person.yaw)) > 0.05) looking++
          continue
        }
        const dx = carX - person.x
        const dz = carZ - person.z
        const d = Math.hypot(dx, dz)
        let target = person.yaw
        if (d < LOOK_FAR && d > 0.25) {
          const aim = Math.atan2(dx, dz)
          const w = d <= LOOK_NEAR ? 1 : (LOOK_FAR - d) / (LOOK_FAR - LOOK_NEAR)
          target = person.yaw + angDelta(person.yaw, aim) * w
        }
        let next = person.face + angDelta(person.face, target) * (1 - Math.exp(-LOOK_RATE * dt))
        if (Math.abs(angDelta(next, target)) < 0.02) next = target
        if (Math.abs(angDelta(next, person.yaw)) > 0.05) looking++
        if (Math.abs(angDelta(person.face, next)) < 1e-3) continue
        person.face = next
        cluster.data[person.o + POSE + 3] = next
        moved = true
      }
      cluster.looking = looking
      if (moved) cluster.buffer.needsUpdate = true
    }
  }

  // The pit crew at work (pit/crew.js): one person moved by hand, whom no truck can hit until released.
  // Per bay: the two at the front corners, then the two at the back of the tent, then the one with the
  // extinguisher.
  const bays = Array.from({ length: greeters.length / 2 }, (_, bay) => [
    ...greeters.slice(bay * 2, bay * 2 + 2), ...mechanics.slice(bay * 2, bay * 2 + 2), firefighters[bay],
  ])
  // Shirt, shorts and cap in the truck's own color, all of one size and all with a cap. The first two change the wheels
  // on one side of the truck and the next two on the other (crew.js): one of each pair is light-skinned.
  const LIGHT = [1, 2]
  bays.forEach((people, bay) => {
    const dye = CLOTH.length + bay
    const dark = CLOTH.indexOf(CHARCOAL)
    for (const person of people) {
      const { data, buffer } = person.cluster
      data.set([dye, dye, dark], person.o + SLOTS_A + 1)
      data.set([dark, dye, dye, dark], person.o + SLOTS_B)
      data.set([CREW_SCALE, 1], person.o + LOOK)
      if (LIGHT.includes(people.indexOf(person))) {
        data[person.o + SLOTS_A] = SKIN_SLOTS[0]
        // The lightest shade the crowd has.
        data[person.o + LOOK + 2] = 0.04
      }
      person.scale = CREW_SCALE
      buffer.needsUpdate = true
    }
  })
  // They run several meters from where they stand, so their cull boxes have to cover the boxes too.
  for (const cluster of new Set(bays.flat().map((person) => person.cluster))) {
    const { boundingBox, boundingSphere } = cluster.mesh.geometry
    boundingBox.expandByVector(new THREE.Vector3(6, 0, 6)).getBoundingSphere(boundingSphere)
  }
  const crewApi = {
    bays,
    hire(person) {
      if (flying.has(person)) land(person)
      person.busy = true
      const o = person.o + ANIM
      person.own ??= person.cluster.data.slice(o, o + 4)
    },
    pose: write,
    // clip: a name in CLIPS. speed: 1 as recorded.
    act(person, name, speed) {
      const clip = baked.clips.find((c) => c.name === name)
      if (!clip) return
      const { data, buffer } = person.cluster
      const o = person.o + ANIM
      // The frame is time * speed + phase: move the phase, or a new speed jumps to another frame.
      const phase = (data[o + 2] + time.value * (data[o + 3] - speed)) % (clip.frames / FPS)
      data.set([clip.row, clip.frames, phase, speed], o)
      buffer.needsUpdate = true
    },
    // Holds a clip at this many seconds into it.
    hold(person, name, seconds) {
      const clip = baked.clips.find((c) => c.name === name)
      const { data, buffer } = person.cluster
      // With a speed of 0 the phase is the time.
      data.set([clip.row, clip.frames, Math.max(0, Math.min(seconds, (clip.frames - 1.001) / FPS)), 0], person.o + ANIM)
      buffer.needsUpdate = true
    },
    // Colors from CLOTH. Without a cap they are bareheaded.
    dress(person, { skin, shirt, shorts, shoes, socks, cap, trim = cap }) {
      const { data, buffer } = person.cluster
      const slot = (color) => Math.max(0, CLOTH.indexOf(color))
      data.set([SKIN_SLOTS[skin], slot(shirt), slot(shorts), slot(shoes)], person.o + SLOTS_A)
      data.set([slot(socks), slot(socks), slot(cap), slot(trim)], person.o + SLOTS_B)
      data.set([CREW_SCALE, cap === undefined ? 0 : 1], person.o + LOOK)
      person.scale = CREW_SCALE
      buffer.needsUpdate = true
    },
    release(person) {
      person.busy = false
      person.face = person.yaw
      person.cluster.data.set(person.own, person.o + ANIM)
      write(person, person.x, person.y, person.z, person.yaw, 0)
    },
  }

  return {
    count: total,
    spots,
    crew: crewApi,
    // The people of tvCrew.js, in the order of tvCrewPeople().
    tvCrew,
    resume() {
      cheer.resume()
    },
    // Truck box against each bystander's box; anyone inside gets thrown.
    // Returns how many each truck threw this step, in the order given.
    hit(trucks) {
      bodies = trucks
      for (let i = 0; i < trucks.length; i++) {
        const truck = trucks[i]
        struck[i] = 0
        const t = truck.translation()
        const r = truck.rotation()
        truckInv.set(r.x, r.y, r.z, r.w)
        truckCenter.copy(TRUCK_CENTER).applyQuaternion(truckInv).add(t)
        truckInv.invert()
        const cx = Math.floor(truckCenter.x / HIT_CELL)
        const cz = Math.floor(truckCenter.z / HIT_CELL)
        let v = null
        for (let dx = -1; dx <= 1; dx++) {
          for (let dz = -1; dz <= 1; dz++) {
            const cell = grid.get(`${cx + dx},${cz + dz}`)
            if (!cell) continue
            for (const person of cell) {
              if (person.busy || flying.has(person)) continue
              const half = HIP * person.scale
              local.set(person.x - truckCenter.x, person.y + half - truckCenter.y, person.z - truckCenter.z).applyQuaternion(truckInv)
              if (Math.abs(local.x) > TRUCK_HALF.x + PERSON_HALF) continue
              if (Math.abs(local.y) > TRUCK_HALF.y + half) continue
              if (Math.abs(local.z) > TRUCK_HALF.z + PERSON_HALF) continue
              v ??= truck.linvel()
              launch(person, truckCenter, v, truck)
              cheer.ouch(person.x, person.z)
              cheer.thump(person.x, person.z)
              thrown.set(person, i)
              struck[i]++
              if (!echoing && i === 0) knocks.push(person.id)
            }
          }
        }
      }
      return struck
    },
    // The beach ball (beachBall.js) against the bystanders: a fast one bowls them over, a slow one gets batted back.
    // at: its middle. Returns { fell } or who bats it and which way it bounces off them (nx, nz), or null.
    strike(at, radius, vel, knockSpeed) {
      const cx = Math.floor(at.x / HIT_CELL)
      const cz = Math.floor(at.z / HIT_CELL)
      let struck = null
      for (let dx = -1; dx <= 1; dx++) {
        for (let dz = -1; dz <= 1; dz++) {
          for (const person of grid.get(`${cx + dx},${cz + dz}`) ?? []) {
            if (person.busy || flying.has(person)) continue
            const ox = at.x - person.x
            const oz = at.z - person.z
            const oy = at.y - Math.max(person.y, Math.min(person.y + HIP * 2 * person.scale, at.y))
            const flat = Math.hypot(ox, oz) || 1
            if (Math.hypot(flat, oy) > radius + PERSON_HALF) continue
            const nx = ox / flat
            const nz = oz / flat
            const into = -(vel.x * nx + vel.z * nz)
            // On its way off already, unless it comes down on their head.
            if (into < 0.3 && !(oy > 0 && vel.y < -1)) continue
            if (into >= knockSpeed) {
              launch(person, at, { x: vel.x * 0.55, y: 0, z: vel.z * 0.55 }, null)
              cheer.ouch(person.x, person.z)
              cheer.thump(person.x, person.z)
              struck = { fell: true, nx, nz }
            } else if (!struck) {
              // It made their day: they jump from here on. The TV crew keeps working.
              if (person.cluster.cheer !== null) crewApi.act(person, 'Jump', 1)
              struck = { fell: false, bats: true, nx, nz }
            }
          }
        }
      }
      return struck
    },
    knock(ids, truck) {
      if (!truck || !ids?.length) return
      echoing = true
      const t = truck.translation()
      const r = truck.rotation()
      truckInv.set(r.x, r.y, r.z, r.w)
      truckCenter.copy(TRUCK_CENTER).applyQuaternion(truckInv).add(t)
      const v = truck.linvel()
      for (const id of ids) {
        const person = byId[id]
        if (!person || person.busy || flying.has(person)) continue
        launch(person, truckCenter, v, truck)
        cheer.ouch(person.x, person.z)
        cheer.thump(person.x, person.z)
        thrown.set(person, 1)
      }
      echoing = false
    },
    takeKnocks() {
      return knocks.splice(0, knocks.length)
    },
    // An explosion throws everyone near it, those already in the air or lying on the ground too.
    blast(at) {
      const { reach } = WAVE.people
      const cells = Math.ceil(reach / HIT_CELL)
      const cx = Math.floor(at.x / HIT_CELL)
      const cz = Math.floor(at.z / HIT_CELL)
      for (const person of [...flying]) blow(person, at, person.px, person.py, person.pz)
      for (let dx = -cells; dx <= cells; dx++) {
        for (let dz = -cells; dz <= cells; dz++) {
          for (const person of grid.get(`${cx + dx},${cz + dz}`) ?? []) {
            if (!person.busy && !flying.has(person)) blow(person, at, person.x, person.y, person.z)
          }
        }
      }
    },
    // Middle and spread of everyone one truck has sent flying, for the crash camera.
    thrownFocus(out, who) {
      out.n = 0
      out.x = out.y = out.z = out.r = 0
      for (const [p, by] of thrown) {
        if (by !== who) continue
        out.x += p.px
        out.y += p.py + HIP * p.scale
        out.z += p.pz
        out.n++
      }
      if (out.n === 0) return out
      out.x /= out.n
      out.y /= out.n
      out.z /= out.n
      for (const [p, by] of thrown) if (by === who) out.r = Math.max(out.r, Math.hypot(p.px - out.x, p.pz - out.z))
      return out
    },
    update(dt, x = 0, z = 0, silent = false) {
      time.value += dt
      cheer.update(x, z, silent)
      if (dt === 0) return
      giveWay(dt)
      shoot(dt, x, z)
      flashes.update(dt)
      if (flying.size > 0) poseTrucks()
      for (const person of flying) {
        person.down += dt
        if (person.down > DOWN_TIME) land(person)
        else fly(person, dt)
      }
      splash.update(dt)
      watch(dt, x, z)
    },
  }
}

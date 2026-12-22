// Wild grass on the green patches: tall, thin tufts that give the lawn some height.
// Built to cost as little as it can:
// - One clump of BLADES single triangles, shared by every tuft. Each tuft is 40 bytes of instance data
//   (where, which way, how big, what soil), placed and bent in the vertex shader.
// - Cut into CHUNK-meter squares, one draw each. A square drops out on the CPU once the camera is past
//   its far edge, and the frustum skips the rest.
// - Tufts sink into the ground between FAR_NEAR and FAR, each at its own distance, so the field thins
//   out instead of ending on a line. The painted lawn carries on underneath.
// - No shadow casting: the shadow pass is the frame's most expensive. They do receive shadows.
// - No ambient occlusion either way: a 1/3-res pass flickers on blades this thin.
import * as THREE from 'three/webgpu'
import { attribute, cameraPosition, dot, float, frontFacing, hue as shiftHue, length, max, mix, positionGeometry, sin, smoothstep, transformNormalToView, uniform, uniformArray, vec2, vec3 } from 'three/tsl'
import { aoOff } from './aoMarks.js'
import { setFresnelShare } from './seaLight.js'

// Blades in one tuft, one triangle each.
const BLADES = 12
// Meters across a tuft's footprint, and its tallest blade before scaling.
const TUFT_RADIUS = 0.28
// Meters between tufts. Jittered, so the grid never shows.
const SPACING = 0.62
// Tuft height in meters on solid lawn: half a spectator at the least, chest-high at most.
const HEIGHT = [0.85, 1.35]
// Tufts at a patch's feathered edge are this much shorter, and fewer.
const EDGE_HEIGHT = 0.6
const COVER_MIN = 0.45
const COVER_FULL = 0.9
// Meters from the camera where tufts start to sink, and where the last is gone.
const FAR_NEAR = 42
const FAR = 78
// Square size for culling, in meters.
const CHUNK = 32
// Linear colors. The root is the soil's own color, darkened, so tufts grow out of the ground.
// Tips go from olive to straw. The grade cuts green, so these sit greener than they read.
const ROOT_SHADE = 0.88
// How far the root moves from the soil's color to the blade's own: 0 the full dark foot, 1 no gradient at all.
const ROOT_GREEN = 0.65
// Share of each blade's dryness that shows as straw. Low keeps the lawn one plain green.
const STRAW = 0.4
// Brightness of a blade's back side against its front. Some difference keeps the blades apart.
const BACK_SHADE = 0.65
const TIP_GREEN = new THREE.Color().setRGB(0.13, 0.33, 0.05, THREE.LinearSRGBColorSpace)
const TIP_STRAW = new THREE.Color().setRGB(0.36, 0.31, 0.1, THREE.LinearSRGBColorSpace)
// Wind, meters of tip travel at gain 1, and how fast. Shares the foliage clock, so gusts move together.
const SWAY = 0.16
const SWAY_SPEED = 1.9
// Trucks push the grass aside: within PUSH_RADIUS meters of one it bows away and down.
const PUSH_RADIUS = [1.4, 3.2]
const PUSHERS = 4

const pushers = uniformArray(Array.from({ length: PUSHERS }, () => new THREE.Vector4(0, -1000, 0, 0)), 'vec4')
let chunks = []
const GRASS_GAIN = uniform(1)
const GRASS_HUE = uniform(0)

// From the dev menu's Grass section. Takes effect at once, before or after the grass exists.
export function setGrassLook(brightness, hueDegrees) {
  GRASS_GAIN.value = brightness
  GRASS_HUE.value = THREE.MathUtils.degToRad(hueDegrees)
}
let warm = 0

function mulberry32(seed) {
  return () => {
    seed |= 0
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// One tuft, 1 m tall at its tallest. Blades fan out from the middle, the outer ones lower and leaning more.
// Normals point straight up, so the blades light like the lawn under them and have no dark back side.
function tuftGeometry() {
  const rand = mulberry32(911)
  const pos = []
  const normal = []
  const blade = []
  for (let i = 0; i < BLADES; i++) {
    const ring = Math.sqrt((i + 0.5) / BLADES)
    const angle = i * 2.399 + rand() * 0.4
    const ox = Math.cos(angle) * ring * TUFT_RADIUS
    const oz = Math.sin(angle) * ring * TUFT_RADIUS
    const h = 1 - ring * 0.35 - rand() * 0.15
    const lean = 0.12 + ring * 0.3 + rand() * 0.1
    const width = 0.05 + rand() * 0.035
    // The base faces across the lean, so the blade shows its flat side from somewhere.
    const face = angle + Math.PI / 2 + (rand() - 0.5) * 0.8
    const wx = Math.cos(face) * width
    const wz = Math.sin(face) * width
    const dry = rand() < 0.18 ? 0.6 + rand() * 0.4 : rand() * 0.3
    pos.push(ox - wx, 0, oz - wz, ox + wx, 0, oz + wz, ox + Math.cos(angle) * lean * h, h, oz + Math.sin(angle) * lean * h)
    for (let v = 0; v < 3; v++) normal.push(0, 1, 0)
    blade.push(0, dry, 0, dry, 1, dry)
  }
  const g = new THREE.BufferGeometry()
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3))
  g.setAttribute('normal', new THREE.Float32BufferAttribute(normal, 3))
  g.setAttribute('blade', new THREE.Float32BufferAttribute(blade, 2))
  return g
}

function grassMaterial(clock, gain) {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0, side: THREE.DoubleSide })
  const at = attribute('clump', 'vec4') // x, y, z, seed 0..1
  const look = attribute('look', 'vec4') // cos, sin of the turn; width and height in meters
  const soil = attribute('soil', 'vec3')
  const blade = attribute('blade', 'vec2') // 0 at the root and 1 at the tip; how dry
  const g = positionGeometry
  const turned = vec3(g.x.mul(look.x).sub(g.z.mul(look.y)), g.y, g.x.mul(look.y).add(g.z.mul(look.x)))
  // Sinks with distance, each tuft at its own range.
  const far = mix(float(FAR_NEAR), float(FAR), at.w)
  const away = length(at.xz.sub(cameraPosition.xz))
  const grown = float(1).sub(smoothstep(far.sub(10), far, away))
  const h = g.y.mul(look.w).mul(grown)
  const bend = g.y.mul(g.y)
  // Wind: a rolling wave across the field, plus a flutter per tuft.
  const phase = clock.mul(SWAY_SPEED).add(dot(at.xz, vec2(0.21, 0.13)))
  const sway = sin(phase).add(sin(phase.mul(2.7).add(at.w.mul(6.28))).mul(0.4)).add(0.25).mul(bend).mul(gain).mul(SWAY)
  // Truck push, summed over the nearest trucks.
  let push = vec3(0, 0, 0)
  for (let i = 0; i < PUSHERS; i++) {
    const p = pushers.element(i)
    const d = at.xz.sub(p.xz)
    const dist = max(length(d), 0.001)
    const near = float(1).sub(smoothstep(PUSH_RADIUS[0], PUSH_RADIUS[1], dist))
    const low = float(1).sub(smoothstep(1.5, 3, at.y.sub(p.y).abs()))
    const k = near.mul(low).mul(bend)
    push = push.add(vec3(d.x.div(dist).mul(0.75), -0.55, d.y.div(dist).mul(0.75)).mul(k))
  }
  m.positionNode = at.xyz.add(vec3(
    turned.x.mul(look.z).add(sway.mul(0.8)).add(push.x.mul(look.w)),
    max(h.add(push.y.mul(look.w).mul(grown)), 0),
    turned.z.mul(look.z).add(sway.mul(0.6)).add(push.z.mul(look.w)),
  ))
  const tip = mix(vec3(TIP_GREEN.r, TIP_GREEN.g, TIP_GREEN.b), vec3(TIP_STRAW.r, TIP_STRAW.g, TIP_STRAW.b), blade.y.mul(STRAW))
  // Tips take some of the soil's brightness, so tufts in shade-tinted ground stay in step with it.
  const light = length(soil).div(0.27).clamp(0.6, 1.4)
  // The dev menu's Grass brightness and hue, its own pair: the foliage pair is tuned for texture maps.
  const green = tip.mul(light)
  const root = mix(soil.mul(ROOT_SHADE), green, ROOT_GREEN)
  m.colorNode = shiftHue(mix(root, green, smoothstep(0, 0.6, blade.x)), GRASS_HUE).mul(GRASS_GAIN).mul(mix(float(BACK_SHADE), float(1), float(frontFacing)))
  // Set by hand: on a double-sided material three turns the normal over on back sides, which lit half
  // the blades from below and left them nearly black.
  m.normalNode = transformNormalToView(vec3(0, 1, 0))
  aoOff(m)
  setFresnelShare(m, 0) // thin blades turn edge-on everywhere and would glow all over
  return m
}

// spots: [{ x, y, z, cover, soil: [r, g, b] }]. clock and gain: the foliage wind's uniforms.
export function createGrass(scene, spots, { clock, gain = uniform(1) }) {
  const rand = mulberry32(6043)
  const base = tuftGeometry()
  const material = grassMaterial(clock, gain)
  const cells = new Map()
  for (const s of spots) {
    const key = `${Math.floor(s.x / CHUNK)},${Math.floor(s.z / CHUNK)}`
    if (!cells.has(key)) cells.set(key, [])
    cells.get(key).push(s)
  }
  chunks = []
  for (const list of cells.values()) {
    const n = list.length
    const clump = new Float32Array(n * 4)
    const look = new Float32Array(n * 4)
    const soil = new Float32Array(n * 3)
    const box = new THREE.Box3()
    list.forEach((s, i) => {
      const edge = THREE.MathUtils.smoothstep(s.cover, COVER_MIN, COVER_FULL)
      const height = (HEIGHT[0] + rand() * (HEIGHT[1] - HEIGHT[0])) * (EDGE_HEIGHT + (1 - EDGE_HEIGHT) * edge)
      const turn = rand() * Math.PI * 2
      clump.set([s.x, s.y - 0.03, s.z, rand()], i * 4)
      look.set([Math.cos(turn), Math.sin(turn), height * (0.85 + rand() * 0.4), height], i * 4)
      soil.set(s.soil, i * 3)
      box.expandByPoint(new THREE.Vector3(s.x, s.y, s.z))
    })
    box.expandByVector(new THREE.Vector3(1.2, 0, 1.2))
    box.max.y += HEIGHT[1] + 0.5
    const geometry = new THREE.InstancedBufferGeometry()
    for (const name of ['position', 'normal', 'blade']) geometry.setAttribute(name, base.attributes[name])
    geometry.setAttribute('clump', new THREE.InstancedBufferAttribute(clump, 4))
    geometry.setAttribute('look', new THREE.InstancedBufferAttribute(look, 4))
    geometry.setAttribute('soil', new THREE.InstancedBufferAttribute(soil, 3))
    geometry.instanceCount = n
    geometry.boundingBox = box
    geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere())
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = 'grass'
    mesh.castShadow = false
    mesh.receiveShadow = true
    mesh.matrixAutoUpdate = false
    scene.add(mesh)
    chunks.push({ mesh, box })
  }
  warm = 0
  if (import.meta.env.DEV) globalThis.__grass = { chunks, tufts: spots.length, triangles: spots.length * BLADES }
  return chunks
}

// Once a frame: which squares are in reach, and where the trucks are. trucks: Vector3s, nearest first.
const _p = new THREE.Vector3()
export function updateGrass(camera, trucks = []) {
  if (!chunks.length) return
  // Every square gets drawn once while loading settles, so none costs a hitch when the truck first comes near.
  const warming = warm < 3
  if (warming) warm++
  for (const { mesh, box } of chunks) {
    _p.copy(camera.position).clamp(box.min, box.max)
    mesh.visible = warming || Math.hypot(_p.x - camera.position.x, _p.z - camera.position.z) < FAR
    mesh.frustumCulled = !warming
  }
  for (let i = 0; i < PUSHERS; i++) {
    const t = trucks[i]
    pushers.array[i].set(t?.x ?? 0, t ? t.y : -1000, t?.z ?? 0, 0)
  }
}

// TankU sun lens flare — PlayCanvas-style elements on the light→screen-centre axis.
// Textures from playcanvas/engine (MIT, PR #9734). Offset 0 sits on the sun, 1 at
// screen centre, 2 mirrored. Size is a fraction of the screen height.
import * as THREE from 'three/webgpu'
import { texture, uniform, vec3, vec4 } from 'three/tsl'

const TEX_BASE = '/textures/lens-flare/'

const SUN_LOOK = [
  { shape: 'glow_soft', size: 0.4, color: [1, 0.85, 0.65], intensity: 1.2 },
  { shape: 'burst_star', size: 0.8, color: [1, 0.95, 0.85], intensity: 1.4 },
  { shape: 'anamorphic_streak', size: 0.08, aspect: 18, intensity: 0.6 },
  { shape: 'halo', size: 0.5, color: [1, 0.9, 0.8], intensity: 0.2 },
  {
    shape: 'iris_hexagon',
    offset: 0.45,
    size: 0.05,
    color: [0.5, 0.8, 1],
    intensity: 0.14,
    count: 3,
    spread: 0.35,
  },
  { shape: 'spectrum_arc', offset: 1.1, size: 0.6, rotation: 180, autoRotate: true, intensity: 0.2 },
  { shape: 'iris_round', offset: 1.35, size: 0.2, color: [1, 0.6, 0.35], intensity: 0.16 },
  { shape: 'iris_pentagon', offset: 1.75, size: 0.1, color: [0.6, 1, 0.6], intensity: 0.24 },
  { shape: 'glow_rim', offset: 2.2, size: 0.28, color: [1, 0.5, 0.8], intensity: 0.12 },
  { shape: 'spectrum_smudge', offset: 2.6, size: 0.1, aspect: 2.5, autoRotate: true, intensity: 0.24 },
]

const SHAPES = [...new Set(SUN_LOOK.map((e) => e.shape))]
const PLANE = /* @__PURE__ */ new THREE.PlaneGeometry(1, 1)

function expandLook(look) {
  const out = []
  for (const el of look) {
    const count = Math.max(1, el.count | 0 || 1)
    const spread = el.spread ?? 0
    const base = el.offset ?? 0
    for (let i = 0; i < count; i++) {
      const t = count === 1 ? 0.5 : i / (count - 1)
      out.push({
        shape: el.shape,
        offset: base + (t - 0.5) * spread,
        size: el.size ?? 0.1,
        aspect: el.aspect ?? 1,
        rotation: ((el.rotation ?? 0) * Math.PI) / 180,
        autoRotate: !!el.autoRotate,
        color: el.color ?? [1, 1, 1],
        intensity: el.intensity ?? 1,
      })
    }
  }
  return out
}

async function loadMaps() {
  const loader = new THREE.TextureLoader()
  const maps = {}
  await Promise.all(SHAPES.map(async (name) => {
    const tex = await loader.loadAsync(`${TEX_BASE}${name}.png`)
    tex.colorSpace = THREE.SRGBColorSpace
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping
    maps[name] = tex
  }))
  return maps
}

// Elements on the sun (offset 0) and the ghosts strung along the axis each have their own intensity.
function buildElements(root, look, maps, uVisibility, uIntensity, uGhostIntensity) {
  const items = []
  for (const el of expandLook(look)) {
    const map = maps[el.shape]
    if (!map) continue

    const uTint = uniform(new THREE.Color(el.color[0], el.color[1], el.color[2]))
    const uElIntensity = uniform(el.intensity)
    const sample = texture(map)
    const gain = uElIntensity.mul(el.offset === 0 ? uIntensity : uGhostIntensity).mul(uVisibility)
    const tinted = sample.rgb.mul(vec3(uTint.r, uTint.g, uTint.b))

    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      fog: false,
      lights: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      toneMapped: false,
    })
    mat.colorNode = vec4(tinted.mul(gain), sample.a.mul(gain))

    const mesh = new THREE.Mesh(PLANE, mat)
    mesh.frustumCulled = false
    mesh.renderOrder = 1000
    root.add(mesh)
    items.push({ mesh, el })
  }
  return items
}

function screenPlane(camera) {
  const dist = 1.5
  const vFov = THREE.MathUtils.degToRad(camera.fov)
  const planeH = 2 * Math.tan(vFov * 0.5) * dist
  const planeW = planeH * camera.aspect
  return { dist, planeH, planeW }
}

function placeElements(items, ndcX, ndcY, camera, scale) {
  const { dist, planeH, planeW } = screenPlane(camera)
  const axisX = -ndcX
  const axisY = -ndcY
  const axisAng = Math.atan2(axisY, axisX)

  for (const { mesh, el } of items) {
    const ox = ndcX + axisX * el.offset
    const oy = ndcY + axisY * el.offset
    mesh.visible = true
    mesh.position.set(ox * planeW * 0.5, oy * planeH * 0.5, -dist)
    const h = el.size * scale * planeH
    mesh.scale.set(h * el.aspect, h, 1)
    mesh.rotation.z = el.autoRotate ? el.rotation + axisAng : el.rotation
  }
}

function edgeFactor(nx, ny, edgeFade, allowOffScreen) {
  const ax = Math.abs(nx)
  const ay = Math.abs(ny)
  const outside = Math.max(ax, ay) - 1
  const band = Math.max(1e-4, edgeFade)
  if (outside <= 0) {
    const fromEdge = 1 - Math.max(ax, ay)
    return Math.min(1, fromEdge / band)
  }
  if (!allowOffScreen) return 0
  return Math.max(0, 1 - outside / band)
}

/**
 * @param {object} opts
 * @param {THREE.PerspectiveCamera} opts.camera
 * @param {*} opts.RAPIER
 * @param {import('@dimforge/rapier3d-compat').World} opts.world
 * @param {THREE.Vector3} opts.sunDir  unit direction toward the sun in the sky picture (mutated by the caller)
 * @param {object|null} opts.meter  sunMeter.js; without one a physics ray stands in, which misses the mountains
 */
export async function createSunLensFlare({ camera, RAPIER, world, sunDir, meter }) {
  const maps = await loadMaps()

  const root = new THREE.Group()
  root.name = 'SunLensFlare'
  root.frustumCulled = false
  camera.add(root)

  const uVisibility = uniform(0)
  const uIntensity = uniform(1.74)
  const uGhostIntensity = uniform(1.74)
  const uScale = uniform(1.5)
  const items = buildElements(root, SUN_LOOK, maps, uVisibility, uIntensity, uGhostIntensity)

  let enabled = true
  let edgeFade = 0.2
  let allowOffScreen = true
  let occlusionFade = 0.15
  let visibility = 0

  const _sunNdc = new THREE.Vector3()
  // Where the last frame had the sun, for the meter. Null until one is drawn with it in view.
  let drawn = null
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 })

  function rayOpen() {
    ray.origin.x = camera.position.x
    ray.origin.y = camera.position.y
    ray.origin.z = camera.position.z
    ray.dir.x = sunDir.x
    ray.dir.y = sunDir.y
    ray.dir.z = sunDir.z
    // Statics only — a passing truck shouldn't snuff the sun flare.
    return world.castRay(ray, 400, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC) ? 0 : 1
  }

  function update(dt) {
    if (!enabled) {
      visibility = 0
      uVisibility.value = 0
      root.visible = false
      return
    }

    // Or the flare trails a turning camera by a frame.
    camera.updateMatrixWorld()
    _sunNdc.copy(camera.position).addScaledVector(sunDir, 500)
    _sunNdc.project(camera)
    const behind = _sunNdc.z > 1
    const edge = behind ? 0 : edgeFactor(_sunNdc.x, _sunNdc.y, edgeFade, allowOffScreen)

    if (meter && drawn) meter.measure(drawn.x, drawn.y, camera.aspect)
    drawn = edge > 0 ? { x: _sunNdc.x, y: _sunNdc.y } : null

    const target = edge * (edge > 0 ? meter?.open ?? rayOpen() : 0)
    const fade = Math.max(1e-4, occlusionFade)
    visibility += (target - visibility) * (1 - Math.exp(-dt / fade))
    if (visibility < 0.001) visibility = 0

    uVisibility.value = visibility
    root.visible = visibility > 0.001
    if (!root.visible) return

    placeElements(items, _sunNdc.x, _sunNdc.y, camera, uScale.value)
  }

  return {
    root,
    update,
    get enabled() { return enabled },
    set enabled(v) { enabled = !!v },
    get intensity() { return uIntensity.value },
    set intensity(v) { uIntensity.value = +v },
    get ghostIntensity() { return uGhostIntensity.value },
    set ghostIntensity(v) { uGhostIntensity.value = +v },
    get scale() { return uScale.value },
    set scale(v) { uScale.value = +v },
    get edgeFade() { return edgeFade },
    set edgeFade(v) { edgeFade = Math.max(0, +v) },
    get allowOffScreen() { return allowOffScreen },
    set allowOffScreen(v) { allowOffScreen = !!v },
    get occlusionFade() { return occlusionFade },
    set occlusionFade(v) { occlusionFade = Math.max(0, +v) },
  }
}

// Local WaterMesh forked from three/addons — r187 builds the reflector inside
// Fn(), so the mirror plane can stick with a bad first-frame matrixWorld and
// wave normals get uniformly scaled (then cancelled by normalize). Upstream
// fixed this after r187; keep the patch here until three is bumped.
import {
  Color,
  FrontSide,
  Mesh,
  NodeMaterial,
  NodeUpdateType,
  Vector2,
  Vector3,
} from 'three/webgpu'
import {
  Fn,
  add,
  attribute,
  cameraFar,
  cameraNear,
  cameraPosition,
  cameraViewMatrix,
  cos,
  float,
  inverseSqrt,
  normalize,
  output,
  perspectiveDepthToViewZ,
  positionGeometry,
  positionView,
  positionWorld,
  sub,
  texture,
  floor,
  fract,
  fwidth,
  length,
  vec2,
  vec3,
  vec4,
  max,
  min,
  dot,
  reflect,
  pow,
  sin,
  smoothstep,
  uniform,
  varying,
  reflector,
  shadow,
  mul,
  mix,
  viewportDepthTexture,
} from 'three/tsl'
import { aoNoReceiveBlended } from './aoMarks.js'
import { hazeAmount, hazeColor } from './haze.js'

// Sin-free value noise (Memeworld's noiseGlsl): sin hashes break on ANGLE Metal.
const hash21 = Fn(([q]) => {
  const p = fract(q.mul(vec2(123.34, 456.21))).toVar()
  p.addAssign(dot(p, p.add(45.32)))
  return fract(p.x.mul(p.y))
})
const valueNoise = Fn(([p]) => {
  const i = floor(p).toVar()
  const f = fract(p).toVar()
  const u = f.mul(f).mul(f.mul(-2).add(3))
  return mix(
    mix(hash21(i), hash21(i.add(vec2(1, 0))), u.x),
    mix(hash21(i.add(vec2(0, 1))), hash21(i.add(vec2(1, 1))), u.x),
    u.y,
  )
})

// cos of the mirrored sun disc's edge: soft rim to hard core, about the sky disc's size.
const SUN_LOW = Math.cos(0.014)
const SUN_HIGH = Math.cos(0.008)

// Meters from land that a full channel of the shore maps stands for. Every band in the water ends inside it.
export const SHORE_RANGE = 160

// The sheet is cut off at the camera's far plane (900 m), where real sea would run on for kilometers.
// So past the islands' shores it fades on into the sky just above the horizon, or the cut shows as a hard line.
const HORIZON_START = 220
const HORIZON_END = 840
const HORIZON_LOOKS = [[-0.16, 0.03], [0, 0.05], [0.16, 0.03]]
const HORIZON_CEILING = 1.5

// The swell's real slopes are only a few degrees. The light sees them this much steeper, or the waves
// would show at the horizon and nowhere else.
const SWELL_RELIEF = 4
// How much a full crest brightens the water, and a trough darkens it.
const SWELL_TINT = 0.16
// The same for the waves a truck makes (waterImpact.js), whose slopes are steep enough as they are.
const IMPACT_RELIEF = 1.7
const IMPACT_TINT = 0.45

// The drawn depth, read by the seabed's mask and by the water. Each viewportDepthTexture() node
// copies the depth buffer once per render, and a copy breaks the multisampled scene pass in two
// (1.2-1.5 ms), so both materials must use this one node. The copy is taken when the first of
// them draws: the seabed if it is in view (opaque, so always before the water), else the water.
// The copy then lacks the seabed itself, which changes nothing: the bed is 8.8 m under the sheet
// and the foam and opacity below stop changing at a gap of 3.2 m. A shallower bed would show.
export const sceneDepth = viewportDepthTexture()

export class WaterMesh extends Mesh {
  constructor(geometry, options = {}) {
    const material = new NodeMaterial()
    super(geometry, material)

    this.isWaterMesh = true
    this.waterNormals = texture(options.waterNormals)
    this.alpha = uniform(options.alpha !== undefined ? options.alpha : 1.0)
    this.size = uniform(options.size !== undefined ? options.size : 1.0)
    this.sunColor = uniform(new Color(options.sunColor !== undefined ? options.sunColor : 0xffffff))
    this.sunDirection = uniform(
      options.sunDirection !== undefined ? options.sunDirection : new Vector3(0.70707, 0.70707, 0.0),
    )
    this.waterColor = uniform(new Color(options.waterColor !== undefined ? options.waterColor : 0x7f7f7f))
    this.distortionScale = uniform(
      options.distortionScale !== undefined ? options.distortionScale : 20.0,
    )
    this.waveSpeed = uniform(options.waveSpeed !== undefined ? options.waveSpeed : 0.5)
    // TSL's own time never advances here (main.js drives frames itself), so advance() ticks this.
    this.time = uniform(0)
    // 0 with the sun high, 1 low: the glint road stretches and goes fiery.
    this.golden = uniform(0)

    const getNoise = Fn(([uv]) => {
      const offset = this.time.mul(this.waveSpeed)
      const uv0 = uv.mul(1 / 103).add(offset.mul(vec2(1 / 17, 1 / 29))).toVar()
      const uv1 = uv.mul(1 / 107).sub(offset.mul(vec2(-1 / 19, 1 / 31))).toVar()
      const uv2 = uv.mul(vec2(1 / 8907.0, 1 / 9803.0)).add(offset.mul(vec2(1 / 101, 1 / 97))).toVar()
      const uv3 = uv.mul(vec2(1 / 1091.0, 1 / 1027.0)).sub(offset.mul(vec2(1 / 109, -1 / 113))).toVar()
      const noise = this.waterNormals
        .sample(uv0)
        .add(this.waterNormals.sample(uv1))
        .add(this.waterNormals.sample(uv2))
        .add(this.waterNormals.sample(uv3))
      return noise.mul(0.5).sub(1)
    })

    const noise = getNoise(positionWorld.xz.mul(this.size))
    this.swellHeight = uniform(1)
    this.swellContrast = uniform(1)
    // Swell, worked out per vertex: x and z hold the slope, y the lift in meters.
    const swellOf = Fn(([p, amount]) => {
      const sum = vec3(0).toVar()
      for (const w of options.swell ?? []) {
        const phase = p.x.mul(w.kx).add(p.y.mul(w.kz)).sub(this.time.mul(w.speed)).toVar()
        const slope = cos(phase).mul(w.height)
        sum.addAssign(vec3(slope.mul(w.kx), sin(phase).mul(w.height), slope.mul(w.kz)))
      }
      return sum.mul(amount).mul(this.swellHeight)
    })
    // Set on the fine patch that stands in for part of the sheet where a truck hit the water.
    const { patch } = options
    const swellNode = patch ? patch.swell(swellOf) : swellOf(positionGeometry.xz, attribute('swellAmount', 'float'))
    material.positionNode = patch
      ? vec3(patch.at.x, swellNode.y.add(patch.impact.x), patch.at.y)
      : positionGeometry.add(vec3(0, swellNode.y, 0))
    const impact = patch ? varying(patch.impact) : null
    const swell = varying(swellNode)
    const swellTop = (options.swell ?? []).reduce((top, w) => top + w.height, 0) || 1
    let swellTint = swell.y.div(swellTop).mul(this.swellContrast).mul(SWELL_TINT).add(1)
    let slope = vec3(swell.x, 0, swell.z).mul(this.swellContrast).mul(SWELL_RELIEF)
    if (patch) {
      swellTint = swellTint.mul(impact.x.mul(IMPACT_TINT).add(1).clamp(0.62, 1.35))
      slope = slope.add(vec3(impact.y, 0, impact.z).mul(IMPACT_RELIEF))
    }
    const surfaceNormal = normalize(noise.xzy.mul(vec3(1.5, 1.0, 1.5)).sub(slope))

    const worldToEye = cameraPosition.sub(positionWorld)
    const invDistance = inverseSqrt(dot(worldToEye, worldToEye))
    const eyeDirection = worldToEye.mul(invDistance)

    // Unlit material, so the sun's shadow map is sampled by hand. Registered as the light's own
    // shadow node so the lit scene and the water share one shadow render.
    let sunLit = float(1)
    if (options.shadowLight) {
      const light = options.shadowLight
      light.shadow.shadowNode ??= shadow(light)
      sunLit = light.shadow.shadowNode
    }

    // Ported from Memeworld's waterMirror (lib/sea.js): the view mirrored off the ripples,
    // the sun's disc in it, and the sun's road of glints towards the camera.
    const mirrored = reflect(eyeDirection.negate(), surfaceNormal)
    const sunDot = max(dot(mirrored, this.sunDirection), 0.0)
    const sunDisc = smoothstep(SUN_LOW, SUN_HIGH, sunDot).mul(6.0).add(pow(sunDot, 20.0).mul(0.4))
    const w = positionWorld.xz
    // Pixel footprint: up close each glint is drawn, where they shrink under a pixel an even shimmer.
    const px = length(fwidth(w)).mul(0.75)
    const sparkle = smoothstep(0.62, 0.92, valueNoise(w.mul(3.3).add(surfaceNormal.xz.mul(6.0)).sub(this.time.mul(0.9))))
    const shimmer = mix(sparkle.mul(3.2), float(0.75), smoothstep(0.15, 0.9, px))
    const sunGlint = pow(sunDot, mix(float(160.0), float(45.0), this.golden))
    this.glitter = uniform(1)
    const sunRoad = this.sunColor.mul(this.glitter).mul(sunGlint).mul(shimmer).mul(mix(float(1.6), float(3.4), this.golden)).mul(sunLit)
    const diffuseLight = max(dot(this.sunDirection, surfaceNormal), 0.0).mul(this.sunColor).mul(0.5).mul(sunLit)

    // Screen-aligned tilt so ripples warp the mirror instead of sliding with world XZ.
    const viewRight = vec2(cameraViewMatrix[0].x, cameraViewMatrix[2].x)
    const normalTilt = vec2(
      surfaceNormal.x.mul(viewRight.x).add(surfaceNormal.z.mul(viewRight.y)),
      surfaceNormal.z.mul(viewRight.x).sub(surfaceNormal.x.mul(viewRight.y)),
    )
    const distortion = vec2(normalTilt.x.negate(), normalTilt.y)
      .mul(add(0.001, invDistance))
      .mul(this.distortionScale)

    // Without real-time reflections the surface mirrors a flat sky color and skips the extra scene render.
    this.skyColor = uniform(new Color(options.skyColor !== undefined ? options.skyColor : 0xa9b8c0))
    let mirror = this.skyColor
    // The sky itself where the ripples point (one sky lookup), kept above the horizon. Blended
    // into the tuned sky tint: the haze at the horizon is pink, which turns the lagoon lilac.
    this.skyMix = uniform(options.skyMix !== undefined ? options.skyMix : 0.4)
    if (options.skyAt) {
      const sky = options.skyAt(normalize(vec3(mirrored.x, max(mirrored.y, 0.02), mirrored.z)))
      mirror = mix(mirror, sky, this.skyMix)
    }
    this._reflector = null
    if (options.reflections !== false) {
      const mirrorSampler = reflector({
        resolutionScale: options.resolutionScale !== undefined ? options.resolutionScale : 0.5,
        bounces: false,
      })
      mirrorSampler.uvNode = mirrorSampler.uvNode.add(distortion)
      // RenderPipeline can draw the scene more than once per frame; refresh per render
      // so the mirror never keeps a stale pass texture.
      mirrorSampler.reflector.updateBeforeType = NodeUpdateType.RENDER
      this.add(mirrorSampler.target)
      this._reflector = mirrorSampler.reflector
      mirror = mirrorSampler.rgb
    }

    material.side = options.side !== undefined ? options.side : FrontSide
    material.fog = options.fog === true
    // After the opaque land, before sprites. Depth writes stay off so the bank shows through.
    material.transparent = true
    aoNoReceiveBlended(material)
    material.depthWrite = false
    this.renderOrder = -1

    // Depth of the surface behind this fragment, in meters. Foam only where that
    // bottom meets the plane. Objects in front (trees, people) never reach this test.
    const sceneZ = perspectiveDepthToViewZ(sceneDepth, cameraNear, cameraFar)
    const gap = max(sub(positionView.z, sceneZ), 0)
    this.foamWidth = uniform(0.85)
    this.foamAmount = uniform(1)
    this.foamColor = uniform(new Color(0xffffff))
    const foamEdge = add(1, noise.x.mul(0.47)).mul(this.foamWidth)
    const patchy = smoothstep(float(-0.15), float(0.5), noise.y)
    let foam = smoothstep(foamEdge.mul(0.15), foamEdge, gap).oneMinus().mul(mix(float(0.35), float(1), patchy)).mul(this.foamAmount)
    if (patch) {
      // Torn white water that thins into lace as it dies.
      const lace = valueNoise(w.mul(1.3)).mul(0.5).add(valueNoise(w.mul(3.7).add(this.time.mul(0.4))).mul(0.5))
      foam = max(foam, smoothstep(0, 0.45, impact.w.sub(lace)).mul(0.9))
    }
    // Baked distance from land (x with a wandering rim, y plain; z is reef), so the beach
    // stays lighter even when the view-space gap reads as deep water.
    const shoreOrigin = uniform(new Vector2(options.shoreOrigin.x, options.shoreOrigin.y))
    const shoreSize = uniform(new Vector2(options.shoreSize.x, options.shoreSize.y))
    const shoreUv = positionWorld.xz.sub(shoreOrigin).div(shoreSize)
    const shoreMask = smoothstep(float(-0.001), float(0), shoreUv.x)
      .mul(smoothstep(float(-0.001), float(0), shoreUv.y))
      .mul(smoothstep(float(-0.001), float(0), float(1).sub(shoreUv.x)))
      .mul(smoothstep(float(-0.001), float(0), float(1).sub(shoreUv.y)))
    const homeShore = texture(options.shoreMap, shoreUv)
    // The backdrop islands' own shallows, turned with them.
    this.farTurn = uniform(new Vector2(1, 0))
    const farAt = vec2(
      w.x.mul(this.farTurn.x).sub(w.y.mul(this.farTurn.y)),
      w.x.mul(this.farTurn.y).add(w.y.mul(this.farTurn.x)),
    )
    const farColor = texture(options.farMap, farAt.div(options.farHalf * 2).add(0.5))
    const seaward = min(mix(vec2(1), homeShore.xy, shoreMask), farColor.xy).mul(SHORE_RANGE)
    this.shallowWidth = uniform(32)
    this.lagoonWidth = uniform(54)
    this.deepStart = uniform(34)
    this.deepFade = uniform(82)
    const reach = (meters, start, span) => {
      const t = meters.sub(start).div(span).clamp(0, 1)
      return t.mul(t).mul(t.mul(-2).add(3))
    }
    const shore = reach(seaward.x, 14, this.lagoonWidth).oneMinus()
    const clear = reach(seaward.y, 3, this.shallowWidth).oneMinus()
    // Open sea past the maps counts as SHORE_RANGE out, so the fade must be over by then.
    const deep = reach(seaward.x, this.deepStart, min(this.deepFade, float(SHORE_RANGE).sub(this.deepStart)))
    // Beach to open sea: mint over the sand, turquoise lagoon, waterColor, then deepColor. Linear RGB.
    this.deepColor = uniform(new Color(0.002, 0.03, 0.1))
    // From driving height the far sea is nearly all mirrored sky, so the deep dims that too.
    this.deepMirror = uniform(new Color(0.22, 0.38, 0.62))
    this.mintColor = uniform(new Color(0.07, 0.98, 0.8))
    this.lagoonColor = uniform(new Color(0.004, 0.5, 0.44))
    this.reefColor = uniform(new Color(0.004, 0.15, 0.16))
    this.reefAmount = uniform(0.75)
    // How much of the sand's own orange the shallows cover up.
    this.shallowCover = uniform(0.72)
    const waterTint = mix(
      mix(mix(mix(this.waterColor, this.deepColor, deep), this.lagoonColor, shore), this.reefColor, homeShore.z.mul(shoreMask).mul(this.reefAmount)),
      this.mintColor,
      clear.mul(clear),
    )
    const alpha = mix(float(0.22), float(0.9), smoothstep(float(0.15), float(3.2), gap))
      .mul(mix(this.shallowCover, float(1), clear.oneMinus()))
      .mul(this.alpha)
    // The same haze as the islands, then the horizon's own fade on top.
    this.horizonHaze = uniform(0.9)
    const away = length(worldToEye)
    const hazed = options.skyAt ? hazeAmount() : float(0)
    const horizon = options.skyAt ? smoothstep(HORIZON_START, HORIZON_END, away).mul(this.horizonHaze) : float(0)
    // The seabed below meets the far plane before the sea does, and showed as a seam under the horizon.
    // So the deep turns solid well before that (about 290 m out from a low camera).
    const solid = smoothstep(120, 290, away).mul(deep)
    material.opacityNode = mix(mix(alpha, float(1), foam), float(1), max(solid, max(hazed, horizon)))

    material.colorNode = Fn(() => {
      const theta = max(dot(eyeDirection, surfaceNormal), 0.0)
      const oneMinusTheta = sub(1.0, theta)
      const oneMinusTheta2 = oneMinusTheta.mul(oneMinusTheta)
      const reflectance = add(0.02, mul(0.98, oneMinusTheta2.mul(oneMinusTheta2).mul(oneMinusTheta)))
      const scatter = waterTint.mul(theta)
      // Sun is warm sand; light the ripples in the water color so the surface stays cyan.
      const sunOnWater = diffuseLight.mul(waterTint).mul(2.2)
      const skyOnWater = mirror.mul(mix(vec3(1), this.deepMirror, deep))
      const reflected = mix(skyOnWater, waterTint, shore.mul(0.3)).add(this.sunColor.mul(sunDisc).mul(sunLit))
      const body = mix(sunOnWater.add(scatter), reflected, reflectance).mul(swellTint)
      // The road is laid over the fresnel mix, as in Memeworld, so it reads at every angle.
      return mix(body.add(sunRoad), this.foamColor, foam)
    })()
    // Over the scene fog, as on the islands: the sky it fades into has the fog color in it already.
    if (options.skyAt) {
      const land = mix(output.rgb, hazeColor(options.skyAt), hazed)
      material.outputNode = vec4(mix(land, hazeColor(options.skyAt, HORIZON_LOOKS, HORIZON_CEILING), horizon), output.a)
    }
  }

  advance(dt) {
    this.time.value += dt
  }

  // Takes on another water's look, sun and clock.
  follow(water) {
    for (const key in water) {
      if (water[key]?.isUniformNode) this[key].value = water[key].value
    }
  }

  get resolutionScale() {
    return this._reflector?.resolutionScale
  }

  set resolutionScale(value) {
    if (this._reflector) this._reflector.resolutionScale = value
  }
}

import { ACESFilmicToneMapping, AgXToneMapping, ClampToEdgeWrapping, LinearToneMapping, NeutralToneMapping, NoColorSpace, ReinhardToneMapping, RenderPipeline, SRGBColorSpace, TextureLoader, Vector3 } from 'three/webgpu'
import { chromaticAberration } from 'three/addons/tsl/display/ChromaticAberrationNode.js'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { gaussianBlur } from 'three/addons/tsl/display/GaussianBlurNode.js'
import { motionBlur } from 'three/addons/tsl/display/MotionBlur.js'
import { convertToTexture, dot, float, int, luminance, mix, pass, renderOutput, rtt, screenSize, screenUV, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl'
import { createAO } from './ao.js'
import { createSunMeter } from './sunMeter.js'

export const TONE_MAPPINGS = {
  ACES: ACESFilmicToneMapping,
  AgX: AgXToneMapping,
  Neutral: NeutralToneMapping,
  Reinhard: ReinhardToneMapping,
  Linear: LinearToneMapping,
}

// Nitro's acid look (acid, below): extra saturation, the colour of the added light, and how much of it there is
// in the middle of the screen and at the edges.
const NITRO_VIVID = 0.6
const NITRO_LIGHT = [0, 0.42, 1]
const NITRO_LIGHT_MID = 0.14
const NITRO_LIGHT_EDGE = 0.6

// Bloom and lens dirt tints are raw multipliers, so their hex is read without the sRGB-to-linear conversion THREE.Color does.
function rawHex(hex) {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]
}

export function createLook(renderer, scene, camera, settings) {
  const scenePass = pass(scene, camera)
  const color = scenePass.getTextureNode('output')
  // Reads the multisampled depth directly, which only the WebGPU backend can do.
  const ao = renderer.backend.isWebGPUBackend ? createAO(renderer, camera, scenePass.getTextureNode('depth'), color) : null

  const sunMeter = ao && createSunMeter(renderer, scenePass.renderTarget.depthTexture)

  const u = {
    contrast: uniform(1),
    saturation: uniform(1),
    tint: uniform(new Vector3(1, 1, 1)),
    rolloff: uniform(0),
    vignette: uniform(0),
    vignetteInner: uniform(0.45),
    vignetteOuter: uniform(0.98),
    aberration: uniform(0),
    aberrationScale: uniform(0.25),
    nitro: uniform(0),
    tiltStrength: uniform(0),
    tiltFocus: uniform(0.4),
    tiltBand: uniform(0.14),
    tiltFalloff: uniform(0.35),
    lensDirt: uniform(settings.lensDirt ?? 1.6),
    lensDirtTint: uniform(new Vector3(1, 1, 1)),
    lensDirtThreshold: uniform(4),
    lensDirtView: uniform(0),
  }

  // Byte values, not sRGB-linearized — the mask is authored against HDR bloom.
  const dirtMap = new TextureLoader().load('/textures/vfx/lens_dirt.jpg')
  dirtMap.colorSpace = NoColorSpace
  dirtMap.wrapS = dirtMap.wrapT = ClampToEdgeWrapping
  const dirtTex = texture(dirtMap)
  const _view = new Vector3()

  const glow = bloom(color, settings.bloomStrength, settings.bloomRadius, settings.bloomThreshold)

  // Dirt lights from the sun in frame, and from bloom hot enough to flare the glass.
  const dirt = dirtTex.sample(screenUV).rgb.mul(u.lensDirtTint)
  const hot = smoothstep(u.lensDirtThreshold, u.lensDirtThreshold.mul(3), luminance(glow.rgb))
  const dirtAmount = u.lensDirtView.max(hot).mul(u.lensDirt)

  // Tilt shift: blur by distance from a horizontal focus band, no depth involved. The blur widens
  // with the mask, so the edge of the band eases out of focus instead of showing a double image.
  const tiltEdge = float(1).sub(screenUV.y).sub(u.tiltFocus).abs().sub(u.tiltBand).div(u.tiltFalloff)
  const tiltMask = smoothstep(float(0), float(1), tiltEdge)
  // Half-resolution passes; scaled by height so a photo at a higher resolution blurs the same.
  const tiltRadius = tiltMask.mul(u.tiltStrength).mul(screenSize.y.div(540))
  // The shaded frame is copied at half size for the blur, which runs at half size anyway.
  const tilted = (base) => mix(
    base,
    base === color
      ? gaussianBlur(color, tiltRadius, 4, { resolutionScale: 0.5 })
      : gaussianBlur(rtt(ao.shade(color), null, null, { resolutionScale: 0.5, depthBuffer: false }), tiltRadius, 4),
    smoothstep(float(0), float(0.25), tiltMask.mul(u.tiltStrength)),
  )

  function grade(base) {
    const lit = base.add(glow).add(vec4(dirt.mul(dirtAmount), 0))
    const mid = float(0.18)
    // Contrast pivots on mid-grey, so deep shade dips below zero; ACES turns negatives teal.
    let graded = lit.rgb.sub(mid).mul(u.contrast).add(mid).max(0)
    const luma = dot(graded, vec3(0.2126, 0.7152, 0.0722))
    graded = mix(vec3(luma), graded, u.saturation)
    graded = graded.mul(u.tint)
    const highlights = smoothstep(float(0.45), float(1.5), luma)
    graded = graded.mul(float(1).sub(highlights.mul(u.rolloff)))
    // The scene's alpha carries ambient occlusion marks (aoMarks.js), not opacity.
    return vec4(graded, 1)
  }

  // The acid look while nitro burns: every colour more vivid, and electric blue light (the exhaust flame's)
  // screened over it, faint in the middle and strong at the edges. Light is added, never filtered out: a blue
  // filter cancels the warm sand and only leaves it grey. Works on the finished picture, 0..1.
  function acid(rgb) {
    const c = rgb.clamp(0, 1)
    const luma = dot(c, vec3(0.2126, 0.7152, 0.0722))
    const vivid = mix(vec3(luma), c, u.nitro.mul(NITRO_VIVID).add(1)).clamp(0, 1)
    const rim = smoothstep(float(0.2), float(0.72), uv().sub(0.5).length())
    const light = vec3(...NITRO_LIGHT).mul(mix(float(NITRO_LIGHT_MID), float(NITRO_LIGHT_EDGE), rim)).mul(u.nitro)
    return vec3(1).sub(vec3(1).sub(vivid).mul(vec3(1).sub(light)))
  }

  const pipeline = new RenderPipeline(renderer)
  pipeline.outputColorTransform = false
  // Aberration is only in the chain while it does something: it copies the frame to a texture and
  // runs another full-screen pass, and at zero strength it still ran every frame. The nitro blur
  // stays in permanently: swapping it out when nitro ended shifted the frame darker.
  // Tilt shift is left out the same way at zero strength, so its blur passes cost nothing when off.
  const want = { toneMapping: null, aberration: false, tiltShift: false, ao: false, aoView: false }
  const variants = new Map()
  let current = null

  function chain({ toneMapping: name, aberration, tiltShift, ao: shaded, aoView }) {
    if (aoView && ao) return ao.view()
    let base = shaded ? ao.shade(color) : color
    if (tiltShift) base = tilted(base)
    const mapped = renderOutput(grade(base), TONE_MAPPINGS[name] ?? ACESFilmicToneMapping, SRGBColorSpace)
    const edge = smoothstep(u.vignetteInner, u.vignetteOuter, uv().sub(0.5).length())
    let out = vec4(acid(mapped.rgb.mul(float(1).sub(edge.mul(u.vignette)))), mapped.a)
    // Radial screen-space streaks from center — fake velocity, no MRT needed.
    out = motionBlur(convertToTexture(out), uv().sub(0.5).mul(u.nitro.mul(0.08)), int(10))
    if (aberration) out = chromaticAberration(out, u.aberration, vec2(0.5, 0.5), u.aberrationScale)
    return out
  }

  function select() {
    const key = `${want.toneMapping}|${want.aberration}|${want.tiltShift}|${want.ao}|${want.aoView}`
    if (key === current) return
    current = key
    if (!variants.has(key)) variants.set(key, chain(want))
    pipeline.outputNode = variants.get(key)
    pipeline.needsUpdate = true
  }

  function apply(s) {
    want.toneMapping = s.toneMapping
    want.aberration = s.aberration > 0
    want.tiltShift = s.tiltStrength > 0
    want.ao = !!ao && s.aoStrength > 0
    if (ao) {
      ao.u.strength.value = s.aoStrength
      ao.u.radius.value = s.aoRadius
      ao.u.sunlit.value = s.aoSunlit
    }
    select()
    glow.strength.value = s.bloomStrength
    glow.radius.value = s.bloomRadius
    glow.threshold.value = s.bloomThreshold
    const tint = rawHex(s.bloomTint)
    for (const t of glow.bloomTintColors) t.set(tint[0], tint[1], tint[2])
    u.contrast.value = s.contrast
    u.saturation.value = s.saturation
    u.tint.value.set(s.tintR, s.tintG, s.tintB)
    u.rolloff.value = s.highlightRolloff
    u.vignette.value = s.vignette
    u.vignetteInner.value = s.vignetteInner
    u.vignetteOuter.value = Math.max(s.vignetteOuter, s.vignetteInner + 0.001)
    u.aberration.value = s.aberration
    u.aberrationScale.value = s.aberrationScale
    u.lensDirt.value = s.lensDirt
    u.lensDirtThreshold.value = s.lensDirtThreshold
    u.lensDirtTint.value.set(...rawHex(s.lensDirtTint))
    u.tiltStrength.value = s.tiltStrength
    u.tiltFocus.value = s.tiltFocus
    u.tiltBand.value = s.tiltBand
    u.tiltFalloff.value = s.tiltFalloff
  }

  apply(settings)

  return {
    apply,
    // For the sun flare. Null on WebGL2.
    sunMeter,
    setNitro(amount) {
      u.nitro.value = amount
    },
    // The scene's own pass, for building its shaders at load (game/warmup.js).
    scenePass,
    // Dev profiling only.
    pipeline,
    want,
    select,
    // smoothstep(0.62, 0.93, dot(view, sun)) — off until aimed well into the sun.
    setSun(direction) {
      if (!direction) {
        u.lensDirtView.value = 0
        return
      }
      camera.getWorldDirection(_view)
      const d = Math.max(0, _view.dot(direction))
      const t = Math.min(1, Math.max(0, (d - 0.62) / 0.31))
      u.lensDirtView.value = t * t * (3 - 2 * t)
    },
    invalidate() {
      pipeline.needsUpdate = true
    },
    render() {
      ao?.update()
      pipeline.render()
    },
  }
}

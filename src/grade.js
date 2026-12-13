import { ACESFilmicToneMapping, AgXToneMapping, LinearToneMapping, NeutralToneMapping, ReinhardToneMapping, RenderPipeline, SRGBColorSpace, Vector3 } from 'three/webgpu'
import { chromaticAberration } from 'three/addons/tsl/display/ChromaticAberrationNode.js'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { film } from 'three/addons/tsl/display/FilmNode.js'
import { motionBlur } from 'three/addons/tsl/display/MotionBlur.js'
import { convertToTexture, dot, float, int, mix, pass, renderOutput, smoothstep, uniform, uv, vec2, vec3, vec4 } from 'three/tsl'

export const TONE_MAPPINGS = {
  ACES: ACESFilmicToneMapping,
  AgX: AgXToneMapping,
  Neutral: NeutralToneMapping,
  Reinhard: ReinhardToneMapping,
  Linear: LinearToneMapping,
}

// Bloom tint is a raw multiplier, so its hex is read without the sRGB-to-linear conversion THREE.Color does.
function rawHex(hex) {
  const n = parseInt(hex.slice(1), 16)
  return [(n >> 16 & 255) / 255, (n >> 8 & 255) / 255, (n & 255) / 255]
}

export function createLook(renderer, scene, camera, settings) {
  const color = pass(scene, camera).getTextureNode('output')

  const u = {
    contrast: uniform(1),
    saturation: uniform(1),
    tint: uniform(new Vector3(1, 1, 1)),
    rolloff: uniform(0),
    vignette: uniform(0),
    vignetteInner: uniform(0.45),
    vignetteOuter: uniform(0.98),
    grain: uniform(0),
    aberration: uniform(0),
    aberrationScale: uniform(0.25),
    nitro: uniform(0),
  }

  const glow = bloom(color, settings.bloomStrength, settings.bloomRadius, settings.bloomThreshold)

  const lit = color.add(glow)
  const mid = float(0.18)
  // Contrast pivots on mid-grey, so deep shade dips below zero; ACES turns negatives teal.
  let graded = lit.rgb.sub(mid).mul(u.contrast).add(mid).max(0)
  const luma = dot(graded, vec3(0.2126, 0.7152, 0.0722))
  graded = mix(vec3(luma), graded, u.saturation)
  graded = graded.mul(u.tint)
  // Cool blue pull while nitro burns (matches exhaust flame).
  graded = graded.mul(mix(vec3(1, 1, 1), vec3(0.78, 0.94, 1.28), u.nitro))
  const highlights = smoothstep(float(0.45), float(1.5), luma)
  graded = graded.mul(float(1).sub(highlights.mul(u.rolloff)))

  const pipeline = new RenderPipeline(renderer)
  pipeline.outputColorTransform = false
  let toneMapping = null

  function build(name) {
    toneMapping = name
    const mapped = renderOutput(vec4(graded, lit.a), TONE_MAPPINGS[name] ?? ACESFilmicToneMapping, SRGBColorSpace)
    const edge = smoothstep(u.vignetteInner, u.vignetteOuter, uv().sub(0.5).length())
    const framed = vec4(mapped.rgb.mul(float(1).sub(edge.mul(u.vignette))), mapped.a)
    const grained = film(framed, u.grain)
    // Radial screen-space streaks from center — fake velocity, no MRT needed.
    const velocity = uv().sub(0.5).mul(u.nitro.mul(0.08))
    const blurred = motionBlur(convertToTexture(grained), velocity, int(10))
    pipeline.outputNode = chromaticAberration(blurred, u.aberration, vec2(0.5, 0.5), u.aberrationScale)
    pipeline.needsUpdate = true
  }

  function apply(s) {
    if (s.toneMapping !== toneMapping) build(s.toneMapping)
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
    u.grain.value = s.grain
    u.aberration.value = s.aberration
    u.aberrationScale.value = s.aberrationScale
  }

  apply(settings)

  return {
    apply,
    setNitro(amount) {
      u.nitro.value = amount
    },
    render() {
      pipeline.render()
    },
  }
}

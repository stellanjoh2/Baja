import { ACESFilmicToneMapping, AgXToneMapping, ClampToEdgeWrapping, LinearToneMapping, NeutralToneMapping, NoColorSpace, ReinhardToneMapping, RenderPipeline, SRGBColorSpace, TextureLoader, Vector3 } from 'three/webgpu'
import { chromaticAberration } from 'three/addons/tsl/display/ChromaticAberrationNode.js'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { motionBlur } from 'three/addons/tsl/display/MotionBlur.js'
import { convertToTexture, dot, float, int, luminance, mix, pass, renderOutput, screenUV, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl'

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
    aberration: uniform(0),
    aberrationScale: uniform(0.25),
    nitro: uniform(0),
    lensDirt: uniform(settings.lensDirt ?? 1.6),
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
  const dirt = dirtTex.sample(screenUV).rgb
  const hot = smoothstep(float(4), float(12), luminance(glow.rgb))
  const dirtAmount = u.lensDirtView.max(hot).mul(u.lensDirt)
  const lit = color.add(glow).add(vec4(dirt.mul(dirtAmount), 0))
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
  // Nitro blur and aberration are only in the chain while they do something. Each copies the
  // frame to a texture and runs another full-screen pass, and at zero strength they still ran
  // every frame. Each combination is built once and kept, so nitro switching the blur on and
  // off does not rebuild shaders mid-race.
  const want = { toneMapping: null, blur: false, aberration: false }
  const variants = new Map()
  let current = null

  function chain({ toneMapping: name, blur, aberration }) {
    const mapped = renderOutput(vec4(graded, lit.a), TONE_MAPPINGS[name] ?? ACESFilmicToneMapping, SRGBColorSpace)
    const edge = smoothstep(u.vignetteInner, u.vignetteOuter, uv().sub(0.5).length())
    let out = vec4(mapped.rgb.mul(float(1).sub(edge.mul(u.vignette))), mapped.a)
    // Radial screen-space streaks from center — fake velocity, no MRT needed.
    if (blur) out = motionBlur(convertToTexture(out), uv().sub(0.5).mul(u.nitro.mul(0.08)), int(10))
    if (aberration) out = chromaticAberration(out, u.aberration, vec2(0.5, 0.5), u.aberrationScale)
    return out
  }

  function select() {
    const key = `${want.toneMapping}|${want.blur}|${want.aberration}`
    if (key === current) return
    current = key
    if (!variants.has(key)) variants.set(key, chain(want))
    pipeline.outputNode = variants.get(key)
    pipeline.needsUpdate = true
  }

  function apply(s) {
    want.toneMapping = s.toneMapping
    want.aberration = s.aberration > 0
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
  }

  apply(settings)

  return {
    apply,
    setNitro(amount) {
      u.nitro.value = amount
      // Called every frame: only touch the pipeline when the blur actually turns on or off.
      const blur = amount > 0.001
      if (blur === want.blur) return
      want.blur = blur
      select()
    },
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
      pipeline.render()
    },
  }
}

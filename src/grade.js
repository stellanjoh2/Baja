import { ACESFilmicToneMapping, AgXToneMapping, ClampToEdgeWrapping, DataTexture, DataUtils, HalfFloatType, LinearFilter, LinearToneMapping, NeutralToneMapping, NoColorSpace, ReinhardToneMapping, RenderPipeline, RGBAFormat, SRGBColorSpace, TextureLoader, Vector3 } from 'three/webgpu'
import { chromaticAberration } from 'three/addons/tsl/display/ChromaticAberrationNode.js'
import { bloom } from 'three/addons/tsl/display/BloomNode.js'
import { gaussianBlur } from 'three/addons/tsl/display/GaussianBlurNode.js'
import { convertToTexture, dot, float, Fn, If, int, Loop, luminance, mix, pass, renderOutput, rtt, screenSize, screenUV, smoothstep, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl'
import { createAO } from './ao.js'
import { bakeCurves, curvesActive, CHANNELS, LUT_SIZE } from './colorCurves.js'
import { createNitroPortal } from './nitroPortal.js'
import { createSunMeter } from './sunMeter.js'
import { createUnderwaterLens } from './underwaterLens.js'

export const TONE_MAPPINGS = {
  ACES: ACESFilmicToneMapping,
  AgX: AgXToneMapping,
  Neutral: NeutralToneMapping,
  Reinhard: ReinhardToneMapping,
  Linear: LinearToneMapping,
}

// Nitro's acid look (acid, below): extra saturation and contrast, what it leaves of the picture in the middle and
// at the edges, and the colour of the added light with how much of it there is in each place.
const NITRO_VIVID = 0.85
const NITRO_PUNCH = 0.5
const NITRO_KEEP_MID = [0.94, 0.98, 1]
const NITRO_KEEP_EDGE = [0.3, 0.8, 1]
const NITRO_LIGHT = [0, 0.45, 1]
const NITRO_LIGHT_MID = 0.2
const NITRO_LIGHT_EDGE = 1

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
    // The acid look on its own: nitro's, or what a nitro reward leaves behind (nitroPortal.js). No streaks with that.
    acid: uniform(0),
    tiltStrength: uniform(0),
    tiltFocus: uniform(0.4),
    tiltBand: uniform(0.14),
    tiltFalloff: uniform(0.35),
    // How far out of focus the whole picture is, in the same measure as tiltStrength. Needs tilt shift to be on.
    defocus: uniform(0),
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
  const softness = tiltMask.mul(u.tiltStrength).max(u.defocus)
  const tiltRadius = softness.mul(screenSize.y.div(540))
  // The shaded frame is copied at half size for the blur, which runs at half size anyway.
  const tilted = (base) => mix(
    base,
    base === color
      ? gaussianBlur(color, tiltRadius, 4, { resolutionScale: 0.5 })
      : gaussianBlur(rtt(ao.shade(color), null, null, { resolutionScale: 0.5, depthBuffer: false }), tiltRadius, 4),
    smoothstep(float(0), float(0.25), softness),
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

  // The acid look while nitro burns, and for a moment after a nitro reward: harder, more vivid colours, and electric
  // blue light (the exhaust flame's) added on top, faint in the middle and strong at the edges. The light follows the
  // picture's own brightness, so bright sand blazes and shade stays dark; an even light only lays a fog over it.
  // Some red goes first at the edges, or blue on orange sand adds up to pink. Works on the finished picture, 0..1.
  function acid(rgb) {
    const c = rgb.clamp(0, 1)
    const luma = dot(c, vec3(0.2126, 0.7152, 0.0722))
    const vivid = mix(vec3(luma), c, u.acid.mul(NITRO_VIVID).add(1)).clamp(0, 1)
    const hard = mix(vivid, vivid.mul(vivid).mul(vec3(3).sub(vivid.mul(2))), u.acid.mul(NITRO_PUNCH))
    const rim = smoothstep(float(0.17), float(0.66), uv().sub(0.5).length())
    const keep = mix(vec3(1), mix(vec3(...NITRO_KEEP_MID), vec3(...NITRO_KEEP_EDGE), rim), u.acid)
    const light = vec3(...NITRO_LIGHT).mul(mix(float(NITRO_LIGHT_MID), float(NITRO_LIGHT_EDGE), rim))
      .mul(luma.mul(1.1).add(0.45)).mul(u.acid)
    return hard.mul(keep).add(light).clamp(0, 1)
  }

  // The color curves (colorCurves.js) as a table, read once per color at the very end, like a curves layer on the video.
  const curveData = new Uint16Array(LUT_SIZE * 4)
  const curveMap = new DataTexture(curveData, LUT_SIZE, 1, RGBAFormat, HalfFloatType)
  curveMap.minFilter = curveMap.magFilter = LinearFilter
  const curveTex = texture(curveMap)
  let baked = ''
  function bake(s) {
    const key = CHANNELS.map(([name]) => s[name]).join('|')
    if (key === baked) return
    baked = key
    bakeCurves(s, (i, r, g, b) => {
      curveData.set([r, g, b, 1].map(DataUtils.toHalfFloat), i * 4)
    })
    curveMap.needsUpdate = true
  }
  function curved(picture) {
    // From the middle of the first step to the middle of the last.
    const at = picture.rgb.clamp(0, 1).mul((LUT_SIZE - 1) / LUT_SIZE).add(0.5 / LUT_SIZE).toVar()
    const read = (x) => curveTex.sample(vec2(x, 0.5))
    return vec4(read(at.r).r, read(at.g).g, read(at.b).b, picture.a)
  }

  const portal = createNitroPortal()
  const water = createUnderwaterLens()

  // Radial streaks from the center: fake velocity, no MRT needed. The same sum as three's motionBlur (10 steps
  // on top of the pixel itself, over 10, so it lifts the picture a tenth, which the look is tuned with), but it
  // reads and finishes through the nitro reward's portal.
  const STREAKS = 10
  const lens = Fn(([frame]) => {
    const at = portal.warp(uv()).toVar()
    const velocity = uv().sub(0.5).mul(u.nitro.mul(0.08))
    const sum = vec4(0, 0, 0, 1).toVar()
    // Water on the lens (underwaterLens.js) takes the place of the streaks.
    If(water.u.bend.greaterThan(0), () => {
      sum.rgb.assign(water.read(frame, at))
    }).Else(() => {
      sum.assign(frame.sample(at))
      Loop({ start: int(1), end: int(STREAKS), type: 'int', condition: '<=' }, ({ i }) => {
        sum.addAssign(frame.sample(at.add(velocity.mul(float(i).div(STREAKS - 1).sub(0.5)))))
      })
      sum.divAssign(STREAKS)
    })
    return vec4(water.paint(portal.paint(sum.rgb, uv())), sum.a)
  })

  const pipeline = new RenderPipeline(renderer)
  pipeline.outputColorTransform = false
  // Aberration is only in the chain while it does something: it copies the frame to a texture and
  // runs another full-screen pass, and at zero strength it still ran every frame. The nitro blur
  // stays in permanently: swapping it out when nitro ended shifted the frame darker.
  // Tilt shift is left out the same way at zero strength, so its blur passes cost nothing when off.
  const want = { toneMapping: null, aberration: false, tiltShift: false, curves: false, ao: false, aoView: false }
  const variants = new Map()
  let current = null

  // A full-size copy of the picture so far. Without the depth buffer three.js adds, which nothing here reads (8 MB each).
  const flat = (node) => convertToTexture(node, null, null, { depthBuffer: false })

  function chain({ toneMapping: name, aberration, tiltShift, curves, ao: shaded, aoView }) {
    if (aoView && ao) return ao.view()
    let base = shaded ? ao.shade(color) : color
    if (tiltShift) base = tilted(base)
    const mapped = renderOutput(grade(base), TONE_MAPPINGS[name] ?? ACESFilmicToneMapping, SRGBColorSpace)
    const edge = smoothstep(u.vignetteInner, u.vignetteOuter, uv().sub(0.5).length())
    let out = vec4(acid(mapped.rgb.mul(float(1).sub(edge.mul(u.vignette)))), mapped.a)
    out = lens(flat(out))
    if (aberration) out = chromaticAberration(flat(out), u.aberration, vec2(0.5, 0.5), u.aberrationScale)
    if (curves) out = curved(out.toVar())
    return out
  }

  function select() {
    const key = `${want.toneMapping}|${want.aberration}|${want.tiltShift}|${want.curves}|${want.ao}|${want.aoView}`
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
    want.curves = curvesActive(s)
    if (want.curves) bake(s)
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
      u.acid.value = Math.max(amount, portal.tint)
    },
    // 0 is sharp. For a lens finding its focus (cameras/introLens.js).
    setDefocus(amount) {
      u.defocus.value = amount
    },
    // The burst for a nitro reward (game/nitroReward.js fires it).
    portal,
    // The lens under water and with water running off it (cameras/sink.js).
    water,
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

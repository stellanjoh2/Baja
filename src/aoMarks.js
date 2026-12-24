import { AddEquation, ConstantAlphaFactor, CustomBlending, OneFactor, OneMinusSrcAlphaFactor, SrcAlphaFactor, ZeroFactor } from 'three/webgpu'
import { output, vec4 } from 'three/tsl'

// Ambient occlusion runs on the finished frame, so materials leave it a note in the frame's alpha:
// 1 is a normal surface, 2 and up takes no occlusion, and past CAST_LIMIT it causes none either.
// The grade sets alpha back to 1. The "off" mark is far above the limit because edge pixels average
// their samples: a wire that covers a quarter of a pixel must still count.
export const CAST_LIMIT = 10
const NO_RECEIVE = 2
export const NORMAL = 1
export const OFF = 101

function mark(material, value) {
  material.outputNode = vec4(output.rgb, value)
  // A plain material's shader cache key leaves nodes out, so it could share an unmarked twin's shader.
  if (!material.isNodeMaterial) {
    const key = material.customProgramCacheKey()
    material.customProgramCacheKey = () => `${key}|ao${value}`
  }
  material.needsUpdate = true
  return material
}

// For opaque and cut-out materials. Moving leaves: no occlusion on them, still grounded by what they cast.
export const aoNoReceive = (material) => mark(material, NO_RECEIVE)

// Thin things (fences, wires, flags) that a low-resolution pass hits one frame and misses the next.
export const aoOff = (material) => mark(material, OFF)

// Blended surfaces can't write a mark, since their alpha is their opacity. They move the frame's
// alpha while blending instead; the colour blends as usual.
function blendAlpha(material, src, dst, constant) {
  material.blending = CustomBlending
  material.blendEquation = material.blendEquationAlpha = AddEquation
  material.blendSrc = SrcAlphaFactor
  material.blendDst = OneMinusSrcAlphaFactor
  material.blendSrcAlpha = src
  material.blendDstAlpha = dst
  material.blendAlpha = constant
  return material
}

// Water: triples the frame's alpha, which lifts it past NO_RECEIVE however clear the surface is.
export const aoNoReceiveBlended = (material) => blendAlpha(material, OneFactor, ConstantAlphaFactor, 3)

// Dust, smoke and spray: they write no depth, so the occlusion under them belongs to what is behind.
// Each puff hides as much of it as it hides of the background.
export const aoVeil = (material) => blendAlpha(material, ConstantAlphaFactor, OneMinusSrcAlphaFactor, NO_RECEIVE)

// Glows that only add light. They leave the frame's alpha alone: plain additive blending raises it over the whole
// quad, clear corners too, and that shows as a lighter square with no occlusion in it.
export function aoGlow(material) {
  blendAlpha(material, ZeroFactor, OneFactor, 0)
  material.blendSrc = material.blendDst = OneFactor
  return material
}

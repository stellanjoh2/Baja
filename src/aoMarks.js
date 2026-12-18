import { AddEquation, ConstantAlphaFactor, CustomBlending, OneFactor, OneMinusSrcAlphaFactor, SrcAlphaFactor } from 'three/webgpu'
import { output, vec4 } from 'three/tsl'

// Ambient occlusion runs on the finished frame, so materials leave it a note in the frame's alpha:
// 1 is a normal surface, 2 and up takes no occlusion, and past CAST_LIMIT it causes none either.
// The grade sets alpha back to 1. The "off" mark is far above the limit because edge pixels average
// their samples: a wire that covers a quarter of a pixel must still count.
export const CAST_LIMIT = 10
const NO_RECEIVE = 2
const OFF = 101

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

// For a blended surface, whose alpha is already its opacity: same colour blend as normal, and the
// frame's alpha is tripled, which lifts it past NO_RECEIVE however clear the surface is.
export function aoNoReceiveBlended(material) {
  material.blending = CustomBlending
  material.blendEquation = material.blendEquationAlpha = AddEquation
  material.blendSrc = SrcAlphaFactor
  material.blendDst = OneMinusSrcAlphaFactor
  material.blendSrcAlpha = OneFactor
  material.blendDstAlpha = ConstantAlphaFactor
  material.blendAlpha = 3
  return material
}

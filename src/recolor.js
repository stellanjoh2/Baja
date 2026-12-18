import * as THREE from 'three/webgpu'
import { distance, dot, float, materialColor, mix, smoothstep, vec3, vec4 } from 'three/tsl'

const LUMA = [0.2126, 0.7152, 0.0722]

const KEEP = [
  'name', 'map', 'normalMap', 'normalScale', 'roughness', 'roughnessMap', 'metalness', 'metalnessMap', 'aoMap',
  'emissive', 'emissiveMap', 'emissiveIntensity', 'side', 'transparent', 'opacity', 'alphaTest', 'vertexColors',
]

// Repaints one baked colour of a textured material and keeps its shading. `from` is the paint
// as it sits in the texture; texels match on chromaticity, so light and dark shades of it move
// together while whites, glass, trim and tyres stay. near/far bound the soft edge of the match.
// Returns a new node material: a colorNode on a plain material is left out of the shader cache
// key, so two repaints of similar materials would share one colour.
export function recolor(source, from, to, near = 0.12, far = 0.2) {
  const src = new THREE.Color(from)
  const dst = new THREE.Color(to)
  const srcSum = src.r + src.g + src.b
  const srcLuma = src.r * LUMA[0] + src.g * LUMA[1] + src.b * LUMA[2]
  const c = materialColor.rgb
  const sum = c.r.add(c.g).add(c.b).max(0.0001)
  const off = distance(c.div(sum), vec3(src.r / srcSum, src.g / srcSum, src.b / srcSum))
  const match = float(1).sub(smoothstep(near, far, off))
  const shade = dot(c, vec3(...LUMA)).div(srcLuma).min(1.6)
  const material = new THREE.MeshStandardNodeMaterial()
  for (const key of KEEP) if (source[key] !== undefined) material[key] = source[key]
  material.color.copy(source.color)
  material.colorNode = vec4(mix(c, vec3(dst.r, dst.g, dst.b).mul(shade), match), materialColor.a)
  return material
}

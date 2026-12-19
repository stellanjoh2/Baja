// Asphalt colour, shine and normals, shared by the road and the bridge decks.
import * as THREE from 'three/webgpu'
import {
  dot,
  float,
  max,
  mix,
  reflectVector,
  smoothstep as smoothstepNode,
  sqrt,
  uniform,
  vec3,
} from 'three/tsl'

// Matches the deck's ROAD_GAIN (1.2 on sRGB values) in bridge_blender.py.
export const ASPHALT_GAIN = 1.5
export const ASPHALT_AVG = [0.0667, 0.0628, 0.0536]
// Clearcoat in the sun's reflection. look.js sun (elevation 38, azimuth 66) until the live light copies in.
// Shine is a bit above the old 0.15 because asphaltGloss sits near 0.7 on typical tar,
// so that tar still lands on the tuned coat. The paint goes brighter and the stones fall off.
const ASPHALT_SHINE = 0.2
export const ASPHALT_SHEEN = 0.22
// Road008A's normal is only a few degrees. Without a lift the sun coat is one smooth disk.
export const ASPHALT_NORMAL = 2.4
const asphaltSun = uniform(new THREE.Vector3(0.7198, 0.6157, 0.3205))

export function setAsphaltSun(dir) {
  asphaltSun.value.copy(dir).normalize()
}

// Full coat when the view reflection points at the sun, a faint coat when it doesn't.
export function asphaltCoat(mask) {
  const align = max(dot(reflectVector, asphaltSun), 0)
  const glint = mix(float(0.2), float(1), smoothstepNode(0.55, 0.94, align))
  return mask.mul(glint).mul(ASPHALT_SHINE)
}

// Road008A roughness barely leaves 0.65–0.82, except the paint near 0.4, so a constant
// coat reads as one flat shine. These follow that map: paint glints, stones stay dull.
function asphaltWear(rough) {
  return smoothstepNode(0.42, 0.86, rough)
}

export function asphaltRoughness(rough) {
  return mix(float(0.48), float(0.9), asphaltWear(rough))
}

export function asphaltGloss(rough) {
  return mix(float(1.55), float(0.3), asphaltWear(rough))
}

export function amplifyNormal(n, scale) {
  const xy = n.xy.mul(2).sub(1).mul(scale)
  const z = sqrt(max(float(1).sub(dot(xy, xy)), 0))
  return vec3(xy, z).mul(0.5).add(0.5)
}

// The cliff rock: its shader, and the switch that turns it on. It is the rock the ground itself is painted with.
// cliffMap.js finds the cliffs. Their ground is a piece of its own (buildWorld.js), so no other ground pays for it.
import * as THREE from 'three/webgpu'
import {
  cameraViewMatrix,
  clamp,
  cross,
  dFdx,
  dFdy,
  dot,
  float,
  max,
  mix,
  normalize,
  normalWorldGeometry,
  positionWorld,
  sign,
  sin,
  smoothstep as smoothstepNode,
  texture,
  vec2,
  vec3,
  vec4,
} from 'three/tsl'
import { GROUND_LAYERS } from './groundCover.js'
import { loadGroundTexture } from './groundTextures.js'
import { WATER_LEVEL } from './terrain.js'
import { setFresnelShare } from '../seaLight.js'

// The ground's rock layer, in the same tint, so that cliffs and soil are one stone.
const ROCK = GROUND_LAYERS.find((layer) => layer.name === 'desert')
const ROCK_AVG = vec3(...ROCK.avg)
// Meters per tile. It is laid twice: as broad plates several meters across, and as the chipped surface on them.
// Neither repeats in a way the eye can follow.
const MASSES = 19
const BLOCKS = 6.3
// How far the bumps turn the light.
const BUMP = 1.7
// How much of the edge glow (seaLight.js) rock takes. In full it looks like glass.
export const ROCK_FRESNEL = 0.15

function readRock(at, tile, u, v) {
  const spot = at.div(tile).add(vec2(u, v))
  const color = texture(loadGroundTexture('desert_color', true), spot).rgb
  const bump = texture(loadGroundTexture('desert_nr', false), spot).rg.mul(2).sub(1)
  // Its cracks are its dark parts, so the brightness does for the height.
  const height = clamp(dot(color, vec3(0.2126, 0.7152, 0.0722)).sub(ROCK.mean).div(ROCK.std).mul(0.2).add(0.6), 0, 1)
  return { color, height, bump }
}

// One layer, seen along world x or z, whichever the surface faces, and with `tops` from above too.
function rockLayer(n, lift, tile, shift, tops) {
  const p = positionWorld
  const alongX = readRock(vec2(p.z, p.y.mul(lift)), tile, shift, shift)
  const alongZ = readRock(vec2(p.x, p.y.mul(lift)), tile, 0.37 + shift, 0.21)
  const x2 = n.x.mul(n.x)
  const z2 = n.z.mul(n.z)
  // The taller stone wins where two sides meet, so blocks trade places instead of ghosting.
  const lean = x2.div(max(x2.add(z2), 1e-4)).sub(0.5)
  const side = smoothstepNode(-0.07, 0.07, lean.add(alongX.height.sub(alongZ.height).mul(0.3))).toVar()
  const out = {
    color: mix(alongZ.color, alongX.color, side),
    height: mix(alongZ.height, alongX.height, side),
    bump: mix(vec3(alongZ.bump, 0), vec3(0, alongX.bump.y, alongX.bump.x), side),
  }
  if (!tops) return out
  const above = readRock(p.xz, tile, 0.61, shift)
  const top = smoothstepNode(0.62, 0.78, n.y.add(above.height.sub(out.height).mul(0.12))).toVar()
  return {
    color: mix(out.color, above.color, top),
    height: mix(out.height, above.height, top),
    bump: mix(out.bump, vec3(above.bump.x, 0, above.bump.y), top),
  }
}

// The rock at positionWorld. n: the surface's own world normal. lift: how much to squeeze the picture
// vertically, for banks that lie so far back that blocks would stretch down them. tops: for things with level tops.
// Returns the color, the height (0 crack to 1 face) and the bump as a world direction to add to n.
export function rockAt(n, lift = 1, tops = false) {
  const p = positionWorld
  const masses = rockLayer(n, lift, MASSES, 0.13, tops)
  const blocks = rockLayer(n, lift, BLOCKS, 0, tops)
  // Some stretches are whole, others shattered.
  const split = sin(p.x.mul(0.21).add(p.y.mul(0.5))).add(sin(p.z.mul(0.17).sub(p.y.mul(0.3)))).mul(0.5)
  const some = smoothstepNode(-0.5, 0.7, split).mul(0.35).add(0.6).toVar()
  return {
    color: masses.color.mul(mix(vec3(1), blocks.color.div(ROCK_AVG), some)).mul(vec3(...ROCK.tint)),
    height: mix(masses.height, blocks.height, some.mul(0.5)).toVar(),
    bump: masses.bump.mul(0.85).add(blocks.bump.mul(some)).mul(BUMP).toVar(),
  }
}

// Dark, wet stone just above the water, 1 at the waterline to 0.
export function wetNode(height) {
  return float(1).sub(smoothstepNode(0.15, 1.0, positionWorld.y.sub(WATER_LEVEL).add(height.mul(0.35))))
}

// Blown sand lying on ledges, matching the beach (GROUND_LAYERS.sand).
export const LEDGE_SAND = vec3(0.4, 0.262, 0.146)

// Cliff pieces and boulders. No UVs needed: the rock comes from where they stand.
let rockMaterial = null
export function cliffRockMaterial() {
  if (rockMaterial) return rockMaterial
  const n = normalWorldGeometry
  const drawn = normalize(cross(dFdx(positionWorld), dFdy(positionWorld)))
  // By the face itself: corners share smoothed normals, and rock laid on by those alone smears.
  const face = drawn.mul(sign(dot(drawn, n)))
  const rock = rockAt(normalize(n.add(face.mul(2))), 1, true)
  const wet = wetNode(rock.height)
  // Sand gathers in the hollows on top.
  const sand = smoothstepNode(0.72, 0.95, n.y).mul(float(1).sub(smoothstepNode(0.25, 0.6, rock.height))).mul(0.35)
  const material = new THREE.MeshStandardNodeMaterial({ metalness: 0 })
  material.name = 'CliffRock'
  material.colorNode = mix(rock.color, LEDGE_SAND, sand).mul(mix(1, 0.5, wet))
  const turned = normalize(n.add(rock.bump.mul(float(1).sub(sand))))
  material.normalNode = normalize(cameraViewMatrix.mul(vec4(turned, 0)).xyz)
  material.roughnessNode = mix(0.95, 0.55, wet)
  setFresnelShare(material, ROCK_FRESNEL)
  rockMaterial = material
  return material
}

// The switch (dev panel, ENV, Cliffs). Everything on trial is drawn in two versions, one of them hidden.
const pairs = []
let on = true
export function addCliffPair(rocky, plain) {
  pairs.push({ rocky, plain })
  show()
}

function show() {
  for (const { rocky, plain } of pairs) {
    if (rocky) rocky.visible = on
    if (plain) plain.visible = !on
  }
}

export function setCliffRock(value) {
  if (on === value) return
  on = value
  show()
}

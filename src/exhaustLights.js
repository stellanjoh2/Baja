// The light a truck's exhaust throws on the ground, its own tail and whatever it passes: cyan while it boosts, and
// orange, as strong, when the pipes pop flames. The wave of a full tank (truckSweep.js) throws the cyan one too. A point light without shadows, but not one of three's:
// adding or hiding one of those rebuilds every lit shader, and it costs its full price even when dark. This is part of
// the sky light (seaLight.js), which every lit material already has.
// Lit pixels only loop over the trucks with fire at the back right now, and nothing runs while there are none.
import * as THREE from 'three/webgpu'
import { diffuseColor, diffuseContribution, If, int, Loop, normalWorld, positionWorld, renderGroup, uniform, uniformArray, vec3 } from 'three/tsl'

// reach: m, where it has faded to nothing. core: m, where it has dropped to about half.
// back: m behind the middle of the truck, in the flames.
const NITRO = { color: new THREE.Color(0.02, 0.72, 1), power: 19.5, reach: 10.5, core: 2.4, back: 3 }
const POP = { color: new THREE.Color(1, 0.3, 0.04), power: 19.5, reach: 10.5, core: 2.4, back: 3 }
const UP = 0.7
const WRAP = 0.25 // the flames are long, so light bends a little past the edge of things
const MOST = 6 // four trucks, and room for the waves of two that boost as well

// spots: where, and the reach squared. glows: color times strength, and the core squared. The lit ones come first.
const spots = Array.from({ length: MOST }, () => new THREE.Vector4())
const glows = Array.from({ length: MOST }, () => new THREE.Vector4())
const spotNodes = uniformArray(spots, 'vec4').setGroup(renderGroup)
const glowNodes = uniformArray(glows, 'vec4').setGroup(renderGroup)
const count = uniform(0, 'int').setGroup(renderGroup)
let nitroStrength = 1
let popStrength = 1
let clock = 0

export function setExhaustLights(nitro, pop) {
  nitroStrength = nitro
  popStrength = pop
}

// Once a frame: begin, then one add per truck. heading is the truck's forward; nitro and pop 0..1.
export function beginExhaustLights(dt) {
  clock += dt
  count.value = 0
}

export function addExhaustLight(position, heading, nitro, pop) {
  const i = count.value
  if (i >= MOST) return
  const boosting = nitro > 0.02 && nitro >= pop
  const kind = boosting ? NITRO : POP
  const level = Math.min(boosting ? nitro : pop, 1) * (boosting ? nitroStrength : popStrength)
  if (!(level > 0.02)) return
  const flicker = 1 + Math.sin(clock * 47 + i * 2) * 0.08 + Math.sin(clock * 83 + i) * 0.06
  const k = kind.power * level * flicker
  spots[i].set(
    position.x - heading.x * kind.back, position.y - heading.y * kind.back + UP, position.z - heading.z * kind.back,
    kind.reach * kind.reach,
  )
  glows[i].set(kind.color.r * k, kind.color.g * k, kind.color.b * k, kind.core * kind.core)
  count.value = i + 1
}

// The wave that runs over a truck in the pits, or when it earns nitro (nitroWave.js). level 0..1.
export function addSweepLight(at, level) {
  const i = count.value
  if (i >= MOST || !(level > 0.02)) return
  const k = NITRO.power * 0.5 * level
  spots[i].set(at.x, at.y, at.z, NITRO.reach * NITRO.reach)
  glows[i].set(NITRO.color.r * k, NITRO.color.g * k, NITRO.color.b * k, NITRO.core * NITRO.core)
  count.value = i + 1
}

// Called while a lit material's shader is built.
export function addExhaustGlow({ material, context }) {
  if (material.isMeshBasicMaterial || material.isMeshBasicNodeMaterial) return
  const standard = material.isMeshStandardMaterial || material.isMeshStandardNodeMaterial
  const albedo = standard ? diffuseContribution : diffuseColor.rgb
  // Read outside the loop, or the shader would declare them where the rest of it can't see them.
  const normal = normalWorld.toVar()
  const at = positionWorld.toVar()
  const light = vec3(0).toVar()
  Loop({ start: int(0), end: count, type: 'int', condition: '<' }, ({ i }) => {
    const spot = spotNodes.element(i).toVar()
    const to = spot.xyz.sub(at).toVar()
    const d2 = to.dot(to).toVar()
    If(d2.lessThan(spot.w), () => {
      const glow = glowNodes.element(i).toVar()
      const fade = d2.div(spot.w).oneMinus()
      const near = d2.div(glow.w).add(1).reciprocal()
      const facing = normal.dot(to.mul(d2.max(0.01).inverseSqrt())).add(WRAP).div(1 + WRAP).max(0)
      light.addAssign(glow.rgb.mul(facing.mul(near).mul(fade.mul(fade)).div(Math.PI)))
    })
  })
  context.reflectedLight.directDiffuse.addAssign(light.mul(albedo))
}

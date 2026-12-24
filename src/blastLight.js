// The light an explosion throws on everything round it: trucks, rocks, palms, walls, people and ground.
// It is a point light without shadows, but not one of three's. Showing, hiding or adding one of those rebuilds every
// lit shader, and it costs its full price on every pixel even when dark. This one is always in the shaders, as part of
// the sky light (seaLight.js), behind a branch that skips it while nothing burns. Diffuse only: no highlights.
import * as THREE from 'three/webgpu'
import { diffuseColor, diffuseContribution, If, normalWorld, positionWorld, renderGroup, uniform, vec3 } from 'three/tsl'

const COLOR = new THREE.Color(1, 0.2, 0.015) // redder than it looks: the tone mapping turns bright orange to cream
const POWER = 20
const REACH = 70 // m, where it has faded to nothing
const CORE = 18 // m, where it has dropped to about half
const LIFE = 2.4 // s
const UP = 4.5 // m over the blast, the middle of the fireball
const WRAP = 0.3 // the ball is big, so light bends a little past the edge of things

const at = uniform(new THREE.Vector3()).setGroup(renderGroup)
const color = uniform(new THREE.Color(0, 0, 0)).setGroup(renderGroup)
const power = uniform(0).setGroup(renderGroup)
let age = LIFE

// One at a time: a new explosion takes the light over from the last.
export function fireBlastLight(x, y, z) {
  at.value.set(x, y + UP, z)
  age = 0
}

export function clearBlastLight() {
  age = LIFE
  power.value = 0
}

export function updateBlastLight(dt) {
  if (age >= LIFE) return
  age += dt
  if (age >= LIFE) return clearBlastLight()
  const flicker = 1 + Math.sin(age * 31) * 0.07 + Math.sin(age * 53) * 0.05
  power.value = Math.min(age / 0.05, 1) * (1 - age / LIFE) ** 1.8 * flicker
  color.value.copy(COLOR).multiplyScalar(POWER * power.value)
}

// Called while a lit material's shader is built.
export function addBlastLight({ material, context }) {
  // Unlit things (smoke, flames, flares) have no use for it, and glowing quads would show their corners.
  if (material.isMeshBasicMaterial || material.isMeshBasicNodeMaterial) return
  const standard = material.isMeshStandardMaterial || material.isMeshStandardNodeMaterial
  const albedo = standard ? diffuseContribution : diffuseColor.rgb
  // Read outside the branch, or the shader would declare them where the rest of it can't see them.
  const normal = normalWorld.toVar()
  const to = at.sub(positionWorld).toVar()
  const light = vec3(0).toVar()
  If(power.greaterThan(0), () => {
    const d2 = to.dot(to).toVar()
    const fade = d2.div(REACH * REACH).oneMinus().max(0)
    const near = d2.div(CORE * CORE).add(1).reciprocal()
    const facing = normal.dot(to.mul(d2.max(0.01).inverseSqrt())).add(WRAP).div(1 + WRAP).max(0)
    light.assign(color.mul(facing.mul(near).mul(fade.mul(fade)).div(Math.PI)))
  })
  // Out here too: the shader sets the sum to zero at its first use, which must not be inside the branch.
  context.reflectedLight.directDiffuse.addAssign(light.mul(albedo))
}

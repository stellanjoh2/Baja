// The sky/ground light, with a second ground color for things on or over the sea: their sides and
// undersides face water, not sand. It stays one light and one shader. Each mesh carries a flag that
// picks the color, so boats can share materials with props on land.
// It also carries the Fresnel (rimLight) and the light of explosions (blastLight.js)
// and exhausts (exhaustLights.js).
import * as THREE from 'three/webgpu'
import { float, mix, normalView, normalWorld, positionViewDirection, renderGroup, smoothstep, uniform } from 'three/tsl'
import { addBlastLight } from './blastLight.js'
import { addExhaustGlow } from './exhaustLights.js'

// The Fresnel: light added along the edges of everything lit, where a surface turns away from the camera.
// It sits in this light because this light is in every lit material, so it needs no pass and no draw call.
// Flat ground is all seen edge-on from the chase camera and would glow into the distance, so it has its own
// amount, and so do leaves, which would sparkle.
const rim = {
  color: uniform(new THREE.Color()).setGroup(renderGroup), // times the strength
  width: uniform(0.5).setGroup(renderGroup),
  ground: uniform(0).setGroup(renderGroup),
  leaves: uniform(0).setGroup(renderGroup),
}

export function setFresnel({ strength, radius, color, ground, leaves }) {
  rim.color.value.set(color).multiplyScalar(strength)
  rim.width.value = Math.max(radius, 0.01)
  rim.ground.value = ground
  rim.leaves.value = leaves
}

// How much of the Fresnel a material takes, for node materials only: 0 for none, or a node (0..1) where
// it varies over the surface. Set it before the material first draws.
const shares = new WeakMap()
export function setFresnelShare(material, share) {
  shares.set(material, share)
}

function rimLight(material) {
  const edge = float(1).sub(normalView.dot(positionViewDirection).clamp(0, 1))
  const glow = smoothstep(rim.width.oneMinus(), float(1), edge)
  const flat = smoothstep(float(0.5), float(0.9), normalWorld.y)
  const amount = glow.mul(mix(float(1), rim.ground, flat)).mul(shares.get(material) ?? 1)
  return rim.color.mul(material.userData.leaves ? amount.mul(rim.leaves) : amount)
}

class SeaHemisphereLightNode extends THREE.HemisphereLightNode {
  static get type() {
    return 'SeaHemisphereLightNode'
  }

  constructor(light) {
    super(light)
    this.landColorNode = this.groundColorNode
    this.seaColorNode = uniform(new THREE.Color()).setGroup(renderGroup)
    const afloat = uniform(0).onObjectUpdate(({ object }) => (object.userData.afloat ? 1 : 0))
    this.pickedColorNode = mix(this.landColorNode, this.seaColorNode, afloat)
  }

  update(frame) {
    super.update(frame)
    this.seaColorNode.value.copy(this.light.seaColor).multiplyScalar(this.light.intensity)
  }

  // The base class mixes sky with groundColorNode here, but writes the land color to it in update.
  setup(builder) {
    this.groundColorNode = this.pickedColorNode
    super.setup(builder)
    this.groundColorNode = this.landColorNode
    addBlastLight(builder)
    addExhaustGlow(builder)
    if (shares.get(builder.material) === 0) return
    builder.context.reflectedLight.directSpecular.addAssign(rimLight(builder.material))
  }
}

export class SeaHemisphereLight extends THREE.HemisphereLight {
  constructor() {
    super()
    this.seaColor = new THREE.Color()
  }
}
SeaHemisphereLight.registerNode(SeaHemisphereLightNode)

// Call before the object first draws: a mesh that never moves reads its flag only once.
export function markAfloat(root) {
  root.traverse((o) => {
    if (o.isMesh) o.userData.afloat = true
  })
}

// The sky/ground light, with a second ground color for things on or over the sea: their sides and
// undersides face water, not sand. It stays one light and one shader. Each mesh carries a flag that
// picks the color, so boats can share materials with props on land.
import * as THREE from 'three/webgpu'
import { mix, renderGroup, uniform } from 'three/tsl'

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

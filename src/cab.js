// Makes the cab a little taller than it is in baja_truck.glb, so the drivers' helmets have air under the roof. Everything
// on the roof moves up, the pillars and the cage stretch, and what is below the windows stays where it is. The truck's
// colliders (vehicle.js) are not touched, so it drives and hits things as before.
import * as THREE from 'three/webgpu'

export const CAB_RAISE = 0.08

// In the chassis' space: nothing moves below the first height, everything moves all the way above the second.
const FROM = 1.8
const TO = 2.5
const STRETCHED = /^(Cage_(Main|Brace|Rear|Center|Diag)|ConceptCab)/
const ON_ROOF = /^(Cage_Cross(001)?$|RoofPanel|RoofClamp|RackFrame|LightBar|LightPod_\d$|AntennaBase$|Whip_1$)/
// Bolted to a pillar or the cage at this height, so they go as far as it does there.
const BOLTED = [[/^Mirror(Arm)?_[LR]$/, 1.98], [/^Ext_/, 1.98], [/^Cage_Cross003$/, 2.04]]

const share = (y) => THREE.MathUtils.clamp((y - FROM) / (TO - FROM), 0, 1)

// Call once on the loaded model, before it is cloned or rigged.
export function raiseCab(model, by = CAB_RAISE) {
  const chassis = model.getObjectByName('Chassis')
  model.updateMatrixWorld(true)
  const inverse = chassis.matrixWorld.clone().invert()
  const lifts = []
  chassis.traverse((object) => {
    const amount = ON_ROOF.test(object.name) ? 1 : share(BOLTED.find(([name]) => name.test(object.name))?.[1] ?? 0)
    if (amount) lifts.push([object, amount])
    if (!object.isMesh || !STRETCHED.test(object.name)) return
    const toChassis = inverse.clone().multiply(object.matrixWorld)
    const back = toChassis.clone().invert()
    const p = new THREE.Vector3()
    const { position } = object.geometry.attributes
    for (let i = 0; i < position.count; i++) {
      p.fromBufferAttribute(position, i).applyMatrix4(toChassis)
      p.y += share(p.y) * by
      position.setXYZ(i, ...p.applyMatrix4(back).toArray())
    }
    position.needsUpdate = true
    object.geometry.computeBoundingBox()
    object.geometry.computeBoundingSphere()
  })
  for (const [object, amount] of lifts) {
    const at = object.getWorldPosition(new THREE.Vector3()).applyMatrix4(inverse)
    at.y += by * amount
    object.position.copy(object.parent.worldToLocal(at.applyMatrix4(chassis.matrixWorld)))
  }
  model.updateMatrixWorld(true)
}

// Puts the crowd's cartoon skeleton in a pose from a few plain numbers: where the hips, hands and feet are, and how the
// back leans and turns. Used while crowd.js samples its clips, so it costs nothing in the race.
// Model space: +z ahead of the person, +x to their left, y up, in the model's own size (1.59 tall).
import * as THREE from 'three/webgpu'

const X = new THREE.Vector3(1, 0, 0)
const Y = new THREE.Vector3(0, 1, 0)
// Arms longer than this share of their real length stretch, as in a cartoon.
const REACH = 0.97
// How much of an arm's stretch makes the whole arm bigger, and not just longer. At 1 it keeps its shape exactly; lower
// and it goes thin, with a point for a hand.
const PLUMP = 0.75

export function createBody(root) {
  const bones = {}
  root.traverse((o) => { if (o.isBone) bones[o.name.replace(/_\d+$/, '')] = o })
  const rest = new Map(Object.values(bones).map((bone) => [bone, [bone.position.clone(), bone.quaternion.clone(), bone.scale.clone()]]))
  const [a, b, c, d, e] = Array.from({ length: 5 }, () => new THREE.Vector3())
  const [q, r] = [new THREE.Quaternion(), new THREE.Quaternion()]
  const at = (bone, out) => out.setFromMatrixPosition(bone.matrixWorld)

  // Turns a bone, and all that hangs on it, by a turn given in model space.
  function turn(bone, by) {
    bone.parent.getWorldQuaternion(q)
    bone.quaternion.premultiply(q).premultiply(by).premultiply(q.invert())
    bone.updateMatrixWorld(true)
  }
  const spin = (bone, axis, angle) => turn(bone, r.setFromAxisAngle(axis, angle))

  // Two bones to a target. pole: the way the elbow or knee points. plump: see PLUMP.
  function limb(top, mid, end, target, pole, plump = 0) {
    at(top, a)
    at(mid, b)
    at(end, c)
    const upper = a.distanceTo(b)
    const lower = b.distanceTo(c)
    const stretch = Math.max(1, a.distanceTo(target) / ((upper + lower) * REACH))
    if (stretch > 1) {
      const bigger = stretch ** plump
      top.scale.multiplyScalar(bigger)
      mid.position.multiplyScalar(stretch / bigger)
      end.position.multiplyScalar(stretch / bigger)
      top.updateMatrixWorld(true)
    }
    const u = upper * stretch
    const l = lower * stretch
    const way = d.subVectors(target, a)
    const far = Math.max(way.length(), Math.abs(u - l) + 1e-3)
    way.normalize()
    const along = (u * u - l * l + far * far) / (2 * far)
    const out = Math.sqrt(Math.max(0, u * u - along * along))
    e.copy(pole).addScaledVector(way, -pole.dot(way)).normalize()
    const joint = e.multiplyScalar(out).addScaledVector(way, along).add(a).clone()
    turn(top, r.setFromUnitVectors(at(mid, b).sub(a).normalize(), c.subVectors(joint, a).normalize()))
    at(mid, b)
    turn(mid, r.setFromUnitVectors(at(end, c).sub(b).normalize(), d.subVectors(target, b).normalize()))
  }

  const goal = new THREE.Vector3()
  const pole = new THREE.Vector3()
  const flat = { Left: new THREE.Quaternion(), Right: new THREE.Quaternion() }

  return {
    bones,
    // Undoes a pose, before the next clip frame is laid on.
    reset() {
      for (const [bone, [position, quaternion, scale]] of rest) {
        bone.position.copy(position)
        bone.quaternion.copy(quaternion)
        bone.scale.copy(scale)
      }
      root.updateMatrixWorld(true)
    },
    // Everything is optional. hips, hands and feet: [x, y, z]. lean: forward. twist: to the left. look: the head's own turn.
    set({ hips, lean = 0, twist = 0, look = 0, nod = 0, hands = {}, feet = {} }) {
      root.updateMatrixWorld(true)
      for (const side of ['Left', 'Right']) bones[`${side}Foot`].getWorldQuaternion(flat[side])
      if (hips) {
        bones.Hips.position.copy(bones.Hips.parent.worldToLocal(goal.fromArray(hips)))
        bones.Hips.updateMatrixWorld(true)
      }
      if (lean || twist) {
        for (const name of ['Spine', 'Spine1']) {
          spin(bones[name], X, lean / 2)
          spin(bones[name], Y, twist / 2)
        }
      }
      if (lean || look || nod) {
        spin(bones.Neck, X, nod - lean * 0.8)
        spin(bones.Neck, Y, look)
      }
      for (const side of ['Left', 'Right']) {
        const out = side === 'Left' ? 1 : -1
        if (feet[side]) {
          const foot = bones[`${side}Foot`]
          limb(bones[`${side}UpLeg`], bones[`${side}Leg`], foot, goal.fromArray(feet[side]), pole.set(out * 0.35, 0, 1))
          // The sole stays flat.
          foot.parent.getWorldQuaternion(q)
          foot.quaternion.copy(q.invert().multiply(flat[side]))
          foot.updateMatrixWorld(true)
        }
        if (hands[side]) limb(bones[`${side}Arm`], bones[`${side}ForeArm`], bones[`${side}Hand`], goal.fromArray(hands[side]), pole.set(out, -0.75, -0.35), PLUMP)
      }
    },
  }
}

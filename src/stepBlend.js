import * as THREE from 'three/webgpu'

// Physics steps at a fixed 60 Hz. In slow motion that is one step every few frames, so a
// flying prop drawn straight from its body jumps once a step. While slow motion runs, the
// frame loop remembers each body's pose before a step and the prop is drawn part way from
// there to the newest pose, like the trucks. At full speed nothing is remembered or blended.
export function makeStepBlend() {
  const prev = new WeakMap()
  const from = new THREE.Vector3()
  const fromQ = new THREE.Quaternion()
  const toQ = new THREE.Quaternion()
  let live = false

  // Before a physics step. pick(item) gives the body when the list holds wrappers.
  function remember(list, pick) {
    live = true
    for (const item of list) {
      const body = pick ? pick(item) : item
      const t = body.translation()
      const r = body.rotation()
      let p = prev.get(body)
      if (!p) {
        p = { x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1 }
        prev.set(body, p)
      }
      p.x = t.x; p.y = t.y; p.z = t.z
      p.qx = r.x; p.qy = r.y; p.qz = r.z; p.qw = r.w
    }
  }

  // Once a frame, before drawing. A null alpha means full speed: draw the bodies as they are.
  function frame(alpha) {
    if (alpha === null) live = false
  }

  // Writes the pose to draw into pos and quat. True when it was blended.
  function pose(body, alpha, pos, quat) {
    const t = body.translation()
    const r = body.rotation()
    pos.set(t.x, t.y, t.z)
    quat.set(r.x, r.y, r.z, r.w)
    if (!live || alpha === null) return false
    const p = prev.get(body)
    if (!p) return false
    pos.lerpVectors(from.set(p.x, p.y, p.z), pos, alpha)
    toQ.copy(quat)
    quat.slerpQuaternions(fromQ.set(p.qx, p.qy, p.qz, p.qw), toQ, alpha)
    return true
  }

  return { remember, frame, pose }
}

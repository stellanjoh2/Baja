// Draws scattered instances in map-area groups, so the camera and the sun's shadow camera each skip the
// groups they can't see. One mesh per kind for the whole island is never off screen.
import * as THREE from 'three/webgpu'

// Where to cut is weighed in triangles: a group costs its triangles plus one draw, times how often it is in view.
// Meters of ground in view around the truck. The shadow box is 130 m wide.
const VIEW = 130
// What one more draw is worth in triangles. Higher makes fewer, larger groups.
const DRAW_COST = 6000

// A mesh's first draw takes the CPU close to a millisecond, so the groups take turns right after loading, this many
// a frame, whether in view or not. Otherwise each one would cost a hitch when the truck first comes near.
const WARM_PER_FRAME = 4
// The shadow pass and the picture each ask once a frame. Two frames' worth, so both passes get their turn.
const WARM_TESTS = 4

const _matrix = new THREE.Matrix4()
const _box = new THREE.Box3()

// Culled by its box, which fits a flat patch of ground far closer than a sphere does.
// sway: meters its vertices may move in the shader, per unit of `gain`. turn: how many tests it waits to be warmed.
class InstanceGroup extends THREE.InstancedMesh {
  isInstanceGroup = true

  // It has had its first draws, so it may be skipped along with its surroundings (stillScenery.js).
  get warmed() {
    return this.tests >= this.turn + WARM_TESTS
  }

  intersectsFrustum(frustum) {
    if (this.tests < this.turn + WARM_TESTS && ++this.tests > this.turn) return true
    _box.copy(this.boundingBox)
    if (this.sway) _box.expandByScalar(this.sway * this.gain.value)
    return frustum.intersectsBox(_box)
  }
}

const cost = (box, triangles) => (box.max.x - box.min.x + VIEW) * (box.max.z - box.min.z + VIEW) * (DRAW_COST + triangles)

// Cuts the items in two wherever it pays most, and the halves again, until it no longer pays.
function split(items, triangles, out) {
  const whole = new THREE.Box3()
  for (const item of items) whole.union(item.box)
  let best = cost(whole, items.length * triangles)
  let cut = null
  for (const axis of ['x', 'z']) {
    const sorted = [...items].sort((a, b) => a.box.min[axis] + a.box.max[axis] - b.box.min[axis] - b.box.max[axis])
    const after = new Array(sorted.length)
    const box = new THREE.Box3()
    for (let i = sorted.length - 1; i > 0; i--) after[i] = cost(box.union(sorted[i].box), (sorted.length - i) * triangles)
    box.makeEmpty()
    for (let i = 1; i < sorted.length; i++) {
      const sum = cost(box.union(sorted[i - 1].box), i * triangles) + after[i]
      if (sum < best) {
        best = sum
        cut = [sorted.slice(0, i), sorted.slice(i)]
      }
    }
  }
  if (!cut) out.push(items)
  else for (const half of cut) split(half, triangles, out)
  return out
}

// meshes: InstancedMeshes standing at the origin, finished but never drawn. Those that share geometry, material and
// shadow settings are pooled, then cut into groups. Matrices and colors are copied as they are, and
// instances scaled to nothing are left out. swayOf(mesh) gives a group's sway, and gain is the uniform that scales it.
export function addInstanceGroups(scene, meshes, swayOf, gain) {
  const pools = new Map()
  for (const mesh of meshes) {
    const key = [mesh.geometry.id, mesh.material.id, mesh.castShadow, mesh.receiveShadow, !!mesh.instanceColor].join()
    if (!pools.has(key)) pools.set(key, { mesh, items: [] })
    const { items } = pools.get(key)
    if (!mesh.geometry.boundingBox) mesh.geometry.computeBoundingBox()
    for (let i = 0; i < mesh.count; i++) {
      mesh.getMatrixAt(i, _matrix)
      if (_matrix.determinant() === 0) continue
      items.push({ mesh, i, box: new THREE.Box3().copy(mesh.geometry.boundingBox).applyMatrix4(_matrix) })
    }
  }
  let made = 0
  for (const { mesh, items } of pools.values()) {
    if (!items.length) continue
    const { geometry, material } = mesh
    const triangles = (geometry.index ?? geometry.attributes.position).count / 3
    for (const members of split(items, triangles, [])) {
      const group = new InstanceGroup(geometry, material, members.length)
      if (mesh.instanceColor) group.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(members.length * 3), 3)
      group.boundingBox = new THREE.Box3()
      members.forEach((item, j) => {
        group.instanceMatrix.array.set(item.mesh.instanceMatrix.array.subarray(item.i * 16, item.i * 16 + 16), j * 16)
        if (mesh.instanceColor) group.instanceColor.array.set(item.mesh.instanceColor.array.subarray(item.i * 3, item.i * 3 + 3), j * 3)
        group.boundingBox.union(item.box)
      })
      group.computeBoundingSphere()
      group.sway = swayOf(mesh)
      group.gain = gain
      group.tests = 0
      group.turn = Math.floor(made++ / WARM_PER_FRAME) * 2
      group.castShadow = mesh.castShadow
      group.receiveShadow = mesh.receiveShadow
      // Stands at the origin for good.
      group.matrixAutoUpdate = false
      scene.add(group)
    }
  }
}

// Shared hoist-to-fly wind. Cloth is a flat grid in local XY; the ripple grows away from the pole.
import * as THREE from 'three/webgpu'
import { Fn, positionLocal, normalLocal, uniform, vec3, float, sin, cos, cross } from 'three/tsl'
import { aoOff } from './aoMarks.js'

const phase = uniform(0)

export function advanceFlagWind(dt) {
  phase.value += dt * 5.3
}

// The waves leave the flat bounding box: pad it, and the cloth can cull.
export function padBounds(geometry, pad) {
  geometry.computeBoundingSphere()
  geometry.boundingSphere.radius += pad
  geometry.computeBoundingBox()
  geometry.boundingBox.expandByScalar(pad)
}

function wave(p, x0, width, bend) {
  const u = p.x.sub(x0).div(width).clamp(0, 1)
  const a = float(0.19).mul(u.pow(1.15))
  const k1 = p.x.mul(2.4).sub(phase).add(p.y.mul(0.8))
  const k2 = p.x.mul(4.7).sub(phase.mul(1.6)).add(p.y.mul(1.9))
  const k3 = p.x.mul(9.1).sub(phase.mul(2.3)).sub(p.y.mul(2.7))
  const dz = bend.mul(a.mul(sin(k1).add(sin(k2).mul(0.45)).add(sin(k3).mul(0.2))))
  const x = p.x.sub(a.mul(0.35).mul(float(1).sub(cos(k1))))
  const y = p.y.sub(float(0.06).mul(u).mul(u))
  return vec3(x, y, p.z.add(dz))
}

export function flagClothMaterial(src, x0, width, zSign = 1) {
  const material = new THREE.MeshStandardNodeMaterial({
    map: src.map,
    color: src.color,
    roughness: src.roughness,
    metalness: src.metalness,
    side: THREE.DoubleSide,
  })
  const hoist = float(x0)
  const span = float(width)
  const bend = float(zSign)
  material.positionNode = Fn(() => {
    const p = positionLocal
    const e = 0.03
    const c = wave(p, hoist, span, bend)
    const dx = wave(p.add(vec3(e, 0, 0)), hoist, span, bend).sub(c)
    const dy = wave(p.add(vec3(0, e, 0)), hoist, span, bend).sub(c)
    normalLocal.assign(cross(dx, dy).normalize())
    return c
  })()
  return aoOff(material)
}

// One midpoint split. Feather sails ship with 7 verts across the fly, which kinks the ripple.
function subdivide(geometry) {
  const pos = geometry.attributes.position
  const uv = geometry.attributes.uv
  const src = geometry.index ? geometry.index.array : null
  const positions = []
  const uvs = []
  for (let i = 0; i < pos.count; i++) {
    positions.push(pos.getX(i), pos.getY(i), pos.getZ(i))
    uvs.push(uv.getX(i), uv.getY(i))
  }
  const mids = new Map()
  const mid = (a, b) => {
    const key = a < b ? a * pos.count + b : b * pos.count + a
    const hit = mids.get(key)
    if (hit !== undefined) return hit
    const i = positions.length / 3
    positions.push(
      (pos.getX(a) + pos.getX(b)) / 2,
      (pos.getY(a) + pos.getY(b)) / 2,
      (pos.getZ(a) + pos.getZ(b)) / 2,
    )
    uvs.push((uv.getX(a) + uv.getX(b)) / 2, (uv.getY(a) + uv.getY(b)) / 2)
    mids.set(key, i)
    return i
  }
  const triCount = src ? src.length / 3 : pos.count / 3
  const at = (t, k) => (src ? src[t * 3 + k] : t * 3 + k)
  const indices = []
  for (let t = 0; t < triCount; t++) {
    const a = at(t, 0)
    const b = at(t, 1)
    const c = at(t, 2)
    const ab = mid(a, b)
    const bc = mid(b, c)
    const ca = mid(c, a)
    indices.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca)
  }
  const next = new THREE.BufferGeometry()
  next.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  next.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2))
  next.setIndex(indices)
  next.computeVertexNormals()
  return next
}

export function dressSail(mesh, x0, width) {
  const old = mesh.geometry
  mesh.geometry = subdivide(old)
  old.dispose()
  mesh.material = flagClothMaterial(mesh.material, x0, width)
  mesh.frustumCulled = false
}

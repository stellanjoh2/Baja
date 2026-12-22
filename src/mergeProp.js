import * as THREE from 'three/webgpu'
import { attribute } from 'three/tsl'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'

// Every mesh is a draw call of its own, and another in the shadow pass. A prop that never moves
// inside itself needs one per material, so this bakes its meshes together in the space of `root`.
// The root stays the object to move, clone and cull. Merge a template before cloning it and the
// clones share the geometry. Call it after anything that reads the parts by name or repaints them.
//
// Plain painted parts (a color, no textures, no glow) go further: color, roughness and metalness
// are stored per vertex, so a prop with five flat paints is a single draw.

const PLAIN_SKIP = ['map', 'normalMap', 'bumpMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'lightMap', 'displacementMap', 'envMap']
const paints = new Map()

function isPlain(mat) {
  return mat.type === 'MeshStandardMaterial'
    && !PLAIN_SKIP.some((key) => mat[key])
    // An output node is an ambient occlusion mark (aoMarks.js), which the shared paint doesn't carry.
    && !mat.outputNode
    && !mat.vertexColors && !mat.transparent && !mat.wireframe && !mat.flatShading && mat.alphaTest === 0
    && mat.depthWrite && mat.depthTest && mat.fog && mat.envMapIntensity === 1
    && (mat.emissiveIntensity === 0 || mat.emissive.getHex() === 0)
}

// One material for every plain part in the game, per side.
function paintMaterial(side) {
  if (!paints.has(side)) {
    const mat = new THREE.MeshStandardNodeMaterial({ side })
    mat.name = 'PropPaint'
    mat.colorNode = attribute('paint', 'vec3')
    mat.roughnessNode = attribute('finish', 'vec2').x
    mat.metalnessNode = attribute('finish', 'vec2').y
    paints.set(side, mat)
  }
  return paints.get(side)
}

function fill(count, values) {
  const array = new Float32Array(count * values.length)
  for (let i = 0; i < array.length; i++) array[i] = values[i % values.length]
  return new THREE.BufferAttribute(array, values.length)
}

function floats(source) {
  const { count, itemSize } = source
  const array = new Float32Array(count * itemSize)
  for (let i = 0; i < count; i++) for (let c = 0; c < itemSize; c++) array[i * itemSize + c] = source.getComponent(i, c)
  return new THREE.BufferAttribute(array, itemSize)
}

function bake(mesh, toRoot, plain) {
  const { attributes, index } = mesh.geometry
  const matrix = toRoot.clone().multiply(mesh.matrixWorld)
  const count = attributes.position.count
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', floats(attributes.position).applyMatrix4(matrix))
  geometry.setAttribute('normal', floats(attributes.normal).applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(matrix)))
  if (plain) {
    const { color, roughness, metalness } = mesh.material
    geometry.setAttribute('paint', fill(count, color.toArray()))
    geometry.setAttribute('finish', fill(count, [roughness, metalness]))
  } else {
    for (const name of ['uv', 'uv1', 'color']) if (attributes[name]) geometry.setAttribute(name, floats(attributes[name]))
  }
  const triangles = index ? Array.from(index.array) : Array.from({ length: count }, (_, i) => i)
  // Mirrored parts come out inside out once baked: flip their winding back.
  if (matrix.determinant() < 0) {
    for (let i = 0; i < triangles.length; i += 3) [triangles[i + 1], triangles[i + 2]] = [triangles[i + 2], triangles[i + 1]]
  }
  geometry.setIndex(triangles)
  return geometry
}

function mergeable(o) {
  return o.isMesh && !o.isSkinnedMesh && !o.isInstancedMesh && o.visible && !Array.isArray(o.material)
    && !o.material.transparent && o.geometry.attributes.normal
    && !o.geometry.attributes.tangent && !Object.keys(o.geometry.morphAttributes).length
}

// `keep(mesh)` leaves a mesh as it is, e.g. cloth whose shader waves it in its own space.
export function mergeProp(root, { keep } = {}) {
  root.updateWorldMatrix(true, true)
  const toRoot = root.matrixWorld.clone().invert()
  const groups = new Map()
  root.traverse((o) => {
    if (!mergeable(o) || keep?.(o)) return
    const plain = isPlain(o.material)
    const layout = plain ? '' : ['uv', 'uv1', 'color'].map((name) => o.geometry.attributes[name]?.itemSize ?? 0).join()
    const key = [plain ? `paint${o.material.side}` : o.material.uuid, layout, o.castShadow, o.receiveShadow, o.renderOrder].join('|')
    if (!groups.has(key)) groups.set(key, { plain, meshes: [] })
    groups.get(key).meshes.push(o)
  })

  for (const { plain, meshes } of groups.values()) {
    if (meshes.length < 2) continue
    const [first] = meshes
    const geometry = mergeGeometries(meshes.map((o) => bake(o, toRoot, plain)), false)
    const merged = new THREE.Mesh(geometry, plain ? paintMaterial(first.material.side) : first.material)
    merged.name = `${root.name || 'Prop'}_Merged`
    merged.castShadow = first.castShadow
    merged.receiveShadow = first.receiveShadow
    merged.renderOrder = first.renderOrder
    root.add(merged)
    for (const o of meshes) {
      // A part that carries others, or is the root, stays as a node that nothing draws.
      if (o === root || o.children.length) o.layers.disableAll()
      else o.removeFromParent()
    }
  }
  return root
}

import * as THREE from 'three/webgpu'
import { attribute, dot, float, texture, uniform, vec3 } from 'three/tsl'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { SUSPENSION } from './vehicle.js'

export const CORNERS = ['FL', 'FR', 'RL', 'RR']

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v))
}

// Dev-menu gain on the truck color maps. Rival clones share the GLB materials, so one pass over
// the player's model reaches every truck; repainted panels read the uniform instead.
export const COLOR_GAIN = uniform(1)

export function setTruckBrightness(model, gain) {
  COLOR_GAIN.value = gain
  model.traverse((object) => {
    if (!object.isMesh) return
    for (const mat of [object.material].flat()) {
      if (!mat.map || mat.colorNode) continue
      mat.userData.baseColor ??= mat.color.clone()
      mat.color.copy(mat.userData.baseColor).multiplyScalar(gain)
    }
  })
}

// Repaint the body panels, keeping the baked shading from the yellow texture.
export function paintTruck(model, hex) {
  if (model.userData.paintHex === hex) return
  model.userData.paintHex = hex
  const tint = new THREE.Color(hex).multiplyScalar(1.25)
  const cache = new Map()
  model.traverse((object) => {
    if (!object.isMesh) return
    const swap = (src) => {
      // The first paint replaces M_Paint_Yellow; later paints have to find that replacement too.
      if (!src || (src.name !== 'M_Paint_Yellow' && !src.userData.truckPaint)) return src
      if (cache.has(src)) return cache.get(src)
      const mat = new THREE.MeshStandardNodeMaterial({
        roughness: src.roughness,
        metalness: src.metalness,
        roughnessMap: src.roughnessMap,
        metalnessMap: src.metalnessMap,
        normalMap: src.normalMap,
        aoMap: src.aoMap,
      })
      mat.name = 'M_Paint_Yellow'
      mat.userData.truckPaint = true
      mat.map = src.map
      if (src.map) {
        const base = texture(src.map).rgb
        const shade = dot(base, vec3(0.2126, 0.7152, 0.0722)).mul(1.45)
        mat.colorNode = vec3(tint.r, tint.g, tint.b).mul(shade.min(float(1.2))).mul(COLOR_GAIN)
      } else {
        mat.colorNode = vec3(tint.r, tint.g, tint.b).mul(COLOR_GAIN)
      }
      cache.set(src, mat)
      return mat
    }
    object.material = Array.isArray(object.material) ? object.material.map(swap) : swap(object.material)
  })
}

export function rigTruck(model) {
  model.traverse((object) => {
    if (object.isMesh) {
      object.castShadow = true
      object.receiveShadow = true
    }
  })
  model.updateMatrixWorld(true)

  const chassis = model.getObjectByName('Chassis')
  const wheels = {}
  for (const corner of CORNERS) {
    const hub = chassis.getObjectByName(`Hub_${corner}`)
    const wheel = chassis.getObjectByName(`Wheel_${corner}`)
    const shock = chassis.getObjectByName(`Shock_${corner}`)
    const rest = hub.position.clone()
    const size = new THREE.Box3().setFromObject(wheel).getSize(new THREE.Vector3())
    const sorted = [size.x, size.y, size.z].sort((a, b) => a - b)
    const measured = (sorted[1] + sorted[2]) / 4
    const radius = measured > 0.4 && measured < 0.8 ? measured : 0.564
    const axle = size.x <= size.y && size.x <= size.z ? 'x' : size.y <= size.z ? 'y' : 'z'
    const arms = []
    chassis.traverse((object) => {
      if (!object.name.startsWith('Arm') && !object.name.startsWith('Radius')) return
      if (!object.name.includes(`_${corner}`)) return
      if (!object.geometry) return
      object.geometry.computeBoundingBox()
      const pivot = object.position.clone()
      const restDir = object.geometry.boundingBox.getCenter(new THREE.Vector3())
        .multiply(object.scale)
        .applyQuaternion(object.quaternion)
      const jointOffset = pivot.clone().add(restDir).sub(rest)
      arms.push({
        object,
        restQuat: object.quaternion.clone(),
        pivot,
        restDir,
        jointOffset,
      })
    })
    let shockAxis = 1
    if (shock?.geometry) {
      shock.geometry.computeBoundingBox()
      const s = shock.geometry.boundingBox.getSize(new THREE.Vector3())
      shockAxis = s.x > s.y && s.x > s.z ? 0 : s.z > s.y ? 2 : 1
    }
    wheels[corner] = { hub, wheel, shock, shockAxis, rest, radius, axle, arms, front: corner[0] === 'F' }
  }

  const corners = CORNERS.map((corner) => {
    const spec = wheels[corner]
    return { x: spec.rest.x, y: spec.rest.y, z: spec.rest.z, radius: spec.radius, front: spec.front }
  })
  const steeringWheel = chassis.getObjectByName('SteeringWheel')
  const rig = {
    model,
    chassis,
    wheels,
    corners,
    flame: createFlame(model),
    lamps: createLamps(model),
    steeringWheel,
    steeringRest: steeringWheel ? steeringWheel.quaternion.clone() : null,
  }
  // Last: the flame, lamps and wheel radius above all look parts up by name first.
  mergeStaticParts(chassis, wheels, steeringWheel)
  addShadowMeshes(chassis, wheels, steeringWheel)
  mergeMovingParts(chassis, wheels, steeringWheel)
  return rig
}

// Only the sun's shadow camera sees this layer (main.js enables it there).
export const SHADOW_LAYER = 1
// Per material side: which faces cast depends on it, and the repainted panels are single sided.
const shadowMaterials = new Map()
const shadowGeometries = new Map()

// A shadow has no colors, so two meshes can cast it for the whole truck: every part merged, with
// the hubs, wheels, shocks, arms and steering wheel as bones so it still follows poseWheels.
// 2 draws in the shadow pass instead of 68. Runs at the rest pose, before the driver is seated.
function addShadowMeshes(chassis, wheels, steeringWheel) {
  const bones = [chassis, ...movingJoints(wheels, steeringWheel)]
  chassis.updateMatrixWorld(true)
  const toChassis = chassis.matrixWorld.clone().invert()
  const sides = new Map()
  chassis.traverse((o) => {
    if (!o.isMesh || !o.castShadow || Array.isArray(o.material)) return
    if (!sides.has(o.material.side)) sides.set(o.material.side, [])
    sides.get(o.material.side).push(o)
  })

  const skeleton = restSkeleton(chassis, bones)
  for (const [side, parts] of sides) {
    // Every truck is a clone of the same model, so they share the geometry.
    if (!shadowGeometries.has(side)) {
      const baked = parts.map((o) => skinnedPart(o, bones, toChassis))
      const geometry = mergeVertices(mergeGeometries(baked, false))
      geometry.computeBoundingSphere()
      shadowGeometries.set(side, geometry)
      shadowMaterials.set(side, new THREE.MeshBasicNodeMaterial({ side }))
    }
    const geometry = shadowGeometries.get(side)
    const mesh = new THREE.SkinnedMesh(geometry, shadowMaterials.get(side))
    mesh.name = 'TruckShadow'
    mesh.castShadow = true
    mesh.layers.set(SHADOW_LAYER)
    mesh.bind(skeleton, new THREE.Matrix4())
    // Room for the wheels to droop and steer out of the rest pose.
    mesh.boundingSphere = geometry.boundingSphere.clone()
    mesh.boundingSphere.radius += 0.6
    chassis.add(mesh)
    for (const o of parts) o.castShadow = false
  }
}

// Everything poseWheels moves, in the order the skeletons number their bones.
function movingJoints(wheels, steeringWheel) {
  const joints = []
  for (const { hub, wheel, shock, arms } of Object.values(wheels)) {
    joints.push(hub, wheel, shock, ...arms.map((arm) => arm.object))
  }
  joints.push(steeringWheel)
  return joints.filter(Boolean)
}

// The pose the parts are in now is the one their merged geometry is baked at.
function restSkeleton(chassis, bones) {
  const inverses = bones.map((bone) => bone.matrixWorld.clone().invert().multiply(chassis.matrixWorld))
  return new THREE.Skeleton(bones, inverses)
}

// Every truck is a clone of the same model, so they share the geometry. Keyed by material.
const movingGeometries = new Map()

// The same trick for the picture: the moving parts use only a handful of materials, so one skinned
// mesh per material draws them all, 6 draws a truck instead of 49. The parts themselves stay in the
// scene as the bones, on no layer, so nothing draws them. Runs at the rest pose, after the shadows.
function mergeMovingParts(chassis, wheels, steeringWheel) {
  const bones = movingJoints(wheels, steeringWheel)
  chassis.updateMatrixWorld(true)
  const toChassis = chassis.matrixWorld.clone().invert()
  const parts = new Map()
  for (const bone of bones) {
    bone.traverse((o) => {
      // Wheels sit inside their hubs, so the walk meets them twice.
      if (!o.isMesh || o.isSkinnedMesh || Array.isArray(o.material)) return
      const key = finishKey(o.material) ?? o.material
      if (!parts.has(key)) parts.set(key, new Set())
      parts.get(key).add(o)
    })
  }

  const skeleton = restSkeleton(chassis, bones)
  for (const [key, objects] of parts) {
    const baking = typeof key === 'string'
    const material = baking ? finishMaterial(key, objects) : key
    if (!movingGeometries.has(key)) {
      const baked = [...objects].map((o) => {
        const geometry = skinnedPart(o, bones, toChassis, true)
        if (baking) addFinish(geometry, o.material)
        return geometry
      })
      const geometry = mergeGeometries(baked, false)
      geometry.computeBoundingSphere()
      movingGeometries.set(key, geometry)
    }
    const geometry = movingGeometries.get(key)
    const mesh = new THREE.SkinnedMesh(geometry, material)
    mesh.name = `Moving_${material.name || 'unnamed'}`
    mesh.receiveShadow = true
    mesh.bind(skeleton, new THREE.Matrix4())
    // Room for the wheels to droop and steer out of the rest pose.
    mesh.boundingSphere = geometry.boundingSphere.clone()
    mesh.boundingSphere.radius += 0.6
    chassis.add(mesh)
    for (const o of objects) o.layers.disableAll()
  }
}

// One part in chassis space, following the nearest bone above it. Positions only, unless shaded.
function skinnedPart(object, bones, toChassis, shaded = false) {
  let parent = object
  while (!bones.includes(parent)) parent = parent.parent
  const bone = bones.indexOf(parent)
  const { index, attributes } = object.geometry
  const count = attributes.position.count
  const positions = new Float32Array(count * 3)
  const skinIndex = new Uint16Array(count * 4)
  const skinWeight = new Float32Array(count * 4)
  const matrix = toChassis.clone().multiply(object.matrixWorld)
  const v = new THREE.Vector3()
  for (let i = 0; i < count; i++) {
    v.fromBufferAttribute(attributes.position, i).applyMatrix4(matrix).toArray(positions, i * 3)
    skinIndex[i * 4] = bone
    skinWeight[i * 4] = 1
  }
  const triangles = index ? Array.from(index.array) : Array.from({ length: count }, (_, i) => i)
  // Mirrored parts come out inside out once baked: flip their winding back.
  if (matrix.determinant() < 0) {
    for (let i = 0; i < triangles.length; i += 3) [triangles[i + 1], triangles[i + 2]] = [triangles[i + 2], triangles[i + 1]]
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('skinIndex', new THREE.BufferAttribute(skinIndex, 4))
  geometry.setAttribute('skinWeight', new THREE.BufferAttribute(skinWeight, 4))
  geometry.setIndex(triangles)
  if (shaded) {
    geometry.setAttribute('normal', attributes.normal.clone().applyNormalMatrix(new THREE.Matrix3().getNormalMatrix(matrix)))
    geometry.setAttribute('uv', attributes.uv.clone())
  }
  return geometry
}

// Most truck materials share one texture and differ only in finish: roughness, metalness,
// clearcoat, sheen and a steady glow. Those parts can share a single material that reads the
// finish per vertex, so the body is one draw instead of fifteen. A clearcoat or sheen of 0 adds
// exactly nothing in three's physical lighting, so parts without them look the same.
// Left out: the repainted body panels (paintTruck swaps their material) and the per-truck lamps
// (createLamps dims and lights them every frame).
const FINISH_SKIP = [
  'normalMap', 'bumpMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap', 'alphaMap', 'lightMap',
  'displacementMap', 'envMap', 'clearcoatMap', 'clearcoatRoughnessMap', 'clearcoatNormalMap', 'sheenColorMap',
  'sheenRoughnessMap', 'specularIntensityMap', 'specularColorMap',
]
const finishMaterials = new Map()

// Materials with the same key can share one finish material. Null: keep it as it is.
function finishKey(mat) {
  if (!mat.isMeshStandardMaterial || mat.isNodeMaterial || mat.userData.truckLamp || mat.userData.truckPaint) return null
  if (FINISH_SKIP.some((name) => mat[name])) return null
  if (mat.transparent || mat.alphaTest || mat.opacity !== 1 || mat.vertexColors || mat.wireframe || mat.flatShading) return null
  if (!mat.depthWrite || !mat.depthTest) return null
  if (mat.transmission || mat.iridescence || mat.anisotropy || mat.dispersion) return null
  return ['finish', mat.map?.uuid, mat.side, mat.color.getHex(), mat.envMapIntensity, mat.fog, mat.toneMapped,
    mat.ior ?? 1.5, mat.specularIntensity ?? 1, mat.specularColor?.getHex() ?? 0xffffff].join('|')
}

// One per key for every truck, so setTruckBrightness still reaches all of them through the color.
function finishMaterial(key, objects) {
  if (!finishMaterials.has(key)) {
    const src = [...objects][0].material
    const mat = new THREE.MeshPhysicalNodeMaterial({
      map: src.map,
      color: src.color,
      side: src.side,
      envMapIntensity: src.envMapIntensity,
      fog: src.fog,
      toneMapped: src.toneMapped,
      ior: src.ior ?? 1.5,
      specularIntensity: src.specularIntensity ?? 1,
    })
    if (src.specularColor) mat.specularColor.copy(src.specularColor)
    if (src.userData.baseColor) mat.userData.baseColor = src.userData.baseColor.clone()
    mat.name = 'M_TruckFinish'
    const finish = attribute('finish', 'vec4')
    const sheen = attribute('sheen', 'vec4')
    mat.roughnessNode = finish.x
    mat.metalnessNode = finish.y
    mat.clearcoatNode = finish.z
    mat.clearcoatRoughnessNode = finish.w
    mat.sheenNode = sheen.xyz
    mat.sheenRoughnessNode = sheen.w
    mat.emissiveNode = attribute('glow', 'vec3')
    finishMaterials.set(key, mat)
  }
  return finishMaterials.get(key)
}

// The part's own material, written into every vertex.
function addFinish(geometry, mat) {
  const count = geometry.attributes.position.count
  const fill = (values) => {
    const array = new Float32Array(count * values.length)
    for (let i = 0; i < array.length; i++) array[i] = values[i % values.length]
    return new THREE.BufferAttribute(array, values.length)
  }
  const sheen = mat.sheen > 0 ? mat.sheenColor.clone().multiplyScalar(mat.sheen) : new THREE.Color(0, 0, 0)
  const glow = mat.emissive.clone().multiplyScalar(mat.emissiveIntensity)
  geometry.setAttribute('finish', fill([mat.roughness, mat.metalness, mat.clearcoat ?? 0, mat.clearcoatRoughness ?? 0]))
  geometry.setAttribute('sheen', fill([sheen.r, sheen.g, sheen.b, mat.sheenRoughness ?? 1]))
  geometry.setAttribute('glow', fill([glow.r, glow.g, glow.b]))
}

// Every truck is a clone of the same model at its rest pose, so they share this geometry.
const finishGeometries = new Map()

// The truck GLB is ~280 separate meshes, each its own draw in the main and shadow passes.
// Everything that never moves relative to the chassis is baked into one mesh per material,
// and the materials that differ only in finish into one mesh between them (5 draws for the
// stock truck). Hubs, wheels, shocks, suspension arms and the steering wheel are left to
// mergeMovingParts because poseWheels moves them. Lamp materials are per truck, so they keep
// lighting on their own after the merge.
function mergeStaticParts(chassis, wheels, steeringWheel) {
  const moving = new Set()
  const keep = (object) => object?.traverse((o) => moving.add(o))
  for (const spec of Object.values(wheels)) {
    keep(spec.hub)
    keep(spec.wheel)
    keep(spec.shock)
    for (const arm of spec.arms) keep(arm.object)
  }
  keep(steeringWheel)

  chassis.updateMatrixWorld(true)
  const toChassis = chassis.matrixWorld.clone().invert()
  const groups = new Map()
  const merged = []
  chassis.traverse((o) => {
    if (o === chassis || !o.isMesh || o.isSkinnedMesh || moving.has(o) || Array.isArray(o.material)) return
    const geometry = o.geometry.index ? o.geometry.clone() : o.geometry.toNonIndexed()
    const matrix = toChassis.clone().multiply(o.matrixWorld)
    geometry.applyMatrix4(matrix)
    // Mirrored parts (negative scale) come out inside out once baked: flip their winding back.
    if (matrix.determinant() < 0 && geometry.index) {
      const idx = geometry.index.array
      for (let i = 0; i < idx.length; i += 3) [idx[i + 1], idx[i + 2]] = [idx[i + 2], idx[i + 1]]
    }
    for (const name of Object.keys(geometry.attributes)) {
      if (!['position', 'normal', 'uv'].includes(name)) geometry.deleteAttribute(name)
    }
    const key = finishKey(o.material) ?? o.material
    if (!groups.has(key)) groups.set(key, { geometries: [], objects: [], castShadow: false, receiveShadow: false })
    const group = groups.get(key)
    group.geometries.push(geometry)
    group.objects.push(o)
    group.castShadow ||= o.castShadow
    group.receiveShadow ||= o.receiveShadow
    merged.push(o)
  })

  const layouts = new Set([...groups.values()].flatMap((g) => g.geometries.map((geo) => Object.keys(geo.attributes).sort().join())))
  if (layouts.size > 1) {
    console.warn('mergeStaticParts: truck parts have different vertex layouts, leaving them unmerged', [...layouts])
    return
  }

  for (const o of merged) o.removeFromParent()
  for (const [key, group] of groups) {
    const baking = typeof key === 'string'
    const material = baking ? finishMaterial(key, group.objects) : key
    let geometry
    if (!baking) geometry = mergeGeometries(group.geometries, false)
    else {
      if (!finishGeometries.has(key)) {
        group.geometries.forEach((geo, i) => addFinish(geo, group.objects[i].material))
        finishGeometries.set(key, mergeGeometries(group.geometries, false))
      }
      geometry = finishGeometries.get(key)
    }
    const mesh = new THREE.Mesh(geometry, material)
    mesh.name = `Static_${material.name || 'unnamed'}`
    mesh.castShadow = group.castShadow
    mesh.receiveShadow = group.receiveShadow
    chassis.add(mesh)
  }
}

// Rear lamps as on a road truck: tail lamps always glow dim, the stop lamps and tail
// lenses flare when the brake pedal is down, and the reverse lamps light in reverse.
const TAIL_GLOW = 0.45
const TAIL_STOP = 2.6
const STOP_GLOW = 5
const REVERSE_GLOW = 3

function createLamps(model) {
  // Clones of the truck share materials, so each truck needs its own to light independently.
  const own = (names, color) => {
    let mat = null
    for (const name of names) {
      const mesh = model.getObjectByName(name)
      if (!mesh?.material) continue
      mat ??= mesh.material.clone()
      mat.userData.truckLamp = true
      mesh.material = mat
    }
    if (mat) {
      if (color != null) mat.emissive.setHex(color)
      mat.emissiveIntensity = 0
    }
    return mat
  }
  const stop = own(['BrakeLight_L', 'BrakeLight_R'], null)
  const tail = own(['Taillight_L', 'Taillight_R'], 0xff1a0a)
  const reverse = own(['ReverseLight_L', 'ReverseLight_R'], 0xfff4e6)
  let brakeLevel = 0
  let reverseLevel = 0
  // Lamps come on almost instantly and die off a touch slower, like a filament cooling.
  const approach = (level, on, dt) => level + ((on ? 1 : 0) - level) * (1 - Math.exp(-dt * (on ? 40 : 22)))
  const apply = () => {
    if (stop) stop.emissiveIntensity = STOP_GLOW * brakeLevel
    if (tail) tail.emissiveIntensity = TAIL_GLOW + (TAIL_STOP - TAIL_GLOW) * brakeLevel
    if (reverse) reverse.emissiveIntensity = REVERSE_GLOW * reverseLevel
  }
  apply()
  return {
    update(braking, reversing, dt) {
      brakeLevel = approach(brakeLevel, braking, dt)
      reverseLevel = approach(reverseLevel, reversing, dt)
      apply()
    },
  }
}

const hinge = new THREE.Vector3(0, 0, 1)
const tmpA = new THREE.Vector3()
const tmpB = new THREE.Vector3()
const align = new THREE.Quaternion()

// Suspension, steering and spin on the visual wheels. Writes 0..1 travel per corner into `travels`.
export function poseWheels(rig, vehicle, steer, travels) {
  CORNERS.forEach((corner, i) => {
    const spec = rig.wheels[corner]
    const length = vehicle.wheelSuspensionLength(i) ?? SUSPENSION.restLength
    const delta = clamp(SUSPENSION.restLength - length, -SUSPENSION.maxDroop, SUSPENSION.maxSqueeze)
    spec.hub.position.copy(spec.rest)
    spec.hub.position.y += delta
    spec.hub.rotation.set(0, spec.front ? steer : 0, 0)
    const spin = vehicle.wheelRotation(i) ?? 0
    spec.wheel.rotation.set(0, 0, 0)
    spec.wheel.rotation[spec.axle] = spin

    const travel = clamp(delta / SUSPENSION.maxTravel, -0.35, 1)
    if (spec.shock) {
      spec.shock.scale.set(1, 1, 1)
      spec.shock.scale.setComponent(spec.shockAxis, 1 - travel * 0.4)
    }
    for (const arm of spec.arms) {
      const target = tmpB.copy(spec.hub.position).add(arm.jointOffset).sub(arm.pivot)
      tmpA.copy(arm.restDir).projectOnPlane(hinge)
      target.projectOnPlane(hinge)
      if (tmpA.lengthSq() < 1e-6 || target.lengthSq() < 1e-6) continue
      tmpA.normalize()
      target.normalize()
      align.setFromUnitVectors(tmpA, target)
      arm.object.quaternion.copy(arm.restQuat).premultiply(align)
    }
    if (travels) travels[i] = clamp(travel, 0, 1)
  })
  // The cab wheel spins further than the road wheels so a turn reads from the driver's seat.
  // Positive steer yaws the front tires left. The column points forward, so a positive
  // spin around it looks clockwise from the seat and has to be flipped.
  if (rig.steeringWheel && rig.steeringRest) {
    rig.steeringWheel.quaternion.copy(rig.steeringRest)
    rig.steeringWheel.rotateZ(-steer * 3.5)
  }
}

// Twin exhausts under the rear bumper. The long blue jet is nitro.
// The short orange tongues are overrun: a loaded pull leaves unburnt fuel in
// the pipe, and it only lights once the throttle shuts, in a burst that thins
// out as the pipe clears. Below a jog the engine is too slow to pop. Boost
// burns that fuel in the jet, so the pipe stays quiet until the boost is off.
// A fresh throttle press coughs a short puff of soot. Holding the pedal stays
// clean, and boost burns that too.
const POP_MIN = 8
const POP_LIFT = 0.18
const POP_LOAD = 0.4
const POP_SIZE = 2
const SOOT_BURST = 0.38

function createFlame(model) {
  const bumper = model.getObjectByName('BumperR')
  const box = bumper ? new THREE.Box3().setFromObject(bumper) : new THREE.Box3(new THREE.Vector3(-1, 0.6, -2.4), new THREE.Vector3(1, 1, -2.1))
  const outer = new THREE.ConeGeometry(0.17, 1.2, 12, 1, true).translate(0, 0.6, 0).rotateX(-Math.PI / 2)
  const inner = new THREE.ConeGeometry(0.08, 0.7, 10, 1, true).translate(0, 0.35, 0).rotateX(-Math.PI / 2)
  const glow = new THREE.MeshBasicMaterial({
    color: 0x5fc8ff,
    transparent: true,
    opacity: 0.8,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  const core = new THREE.MeshBasicMaterial({
    color: 0xf2fbff,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  const popOuter = new THREE.ConeGeometry(0.18, 0.96, 9, 1, true).translate(0, 0.48, 0).rotateX(-Math.PI / 2)
  const popInner = new THREE.ConeGeometry(0.07, 0.52, 7, 1, true).translate(0, 0.26, 0).rotateX(-Math.PI / 2)
  const popGlow = new THREE.MeshBasicMaterial({
    color: 0xff4e0c,
    transparent: true,
    opacity: 0.9,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  const popCore = new THREE.MeshBasicMaterial({
    color: 0xfff0c4,
    transparent: true,
    opacity: 0.95,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  popCore.color.multiplyScalar(1.7)
  const jets = []
  const pops = []
  const y = box.min.y + (box.max.y - box.min.y) * 0.35
  for (const x of [-0.42, 0.42]) {
    const group = new THREE.Group()
    group.position.set(x, y, box.min.z - 0.02)
    const a = new THREE.Mesh(outer, glow)
    const b = new THREE.Mesh(inner, core)
    a.renderOrder = 3
    b.renderOrder = 3
    group.add(a, b)
    group.visible = false
    model.add(group)
    jets.push(group)

    const pop = new THREE.Group()
    pop.position.copy(group.position)
    const c = new THREE.Mesh(popOuter, popGlow)
    const d = new THREE.Mesh(popInner, popCore)
    c.renderOrder = 3
    d.renderOrder = 3
    pop.add(c, d)
    pop.visible = false
    model.add(pop)
    pops.push(pop)
  }
  let level = 0
  // charge: mixture left in the pipe. open: throttle has been on since the last lift.
  // gas: pedal is down. soot: seconds of tip-in smoke still left.
  const crack = { charge: 0, open: false, waitBoost: false, left: 0, wait: 0, heat: [0, 0], gas: false, soot: 0 }
  const api = {
    bang: 0,
    tip: 0,
    soot: 0,
    pipes: jets,
    sootEmit: [0, 0],
    update(on, dt, drive) {
      level += ((on ? 1 : 0) - level) * (1 - Math.exp(-dt * (on ? 18 : 10)))
      const show = level > 0.03
      for (const jet of jets) {
        jet.visible = show
        if (!show) continue
        const flicker = 0.75 + Math.random() * 0.5
        jet.scale.set(0.6 + level * 0.5, 0.6 + level * 0.5, level * flicker)
      }
      stepPops(on, dt, drive)
      const fade = Math.exp(-Math.max(0, dt) * 18)
      for (let i = 0; i < pops.length; i++) {
        crack.heat[i] *= fade
        const n = crack.heat[i]
        const pop = pops[i]
        const lit = n > 0.06 && !on
        pop.visible = lit
        if (!lit) continue
        const flicker = 0.75 + Math.random() * 0.5
        const s = (0.4 + n * 0.85) * POP_SIZE
        pop.scale.set(s, s, (0.3 + n) * flicker * POP_SIZE)
      }
      return level
    },
  }

  function arm(pace) {
    crack.left = 0.2 + crack.charge * (0.18 + 0.26 * pace)
    crack.wait = 0.008 + Math.random() * 0.018
  }

  function fire() {
    const strength = 0.5 + Math.random() * 0.5 * (0.35 + 0.65 * crack.charge)
    const both = strength > 0.72 && Math.random() < 0.4
    if (both) {
      crack.heat[0] = Math.max(crack.heat[0], strength)
      crack.heat[1] = Math.max(crack.heat[1], strength * (0.6 + Math.random() * 0.4))
      api.tip = 0
    } else {
      const side = Math.random() < 0.5 ? 0 : 1
      crack.heat[side] = Math.max(crack.heat[side], strength)
      api.tip = side === 0 ? -1 : 1
    }
    api.bang = strength
    crack.charge *= 0.84
    const gap = 0.038 + (1 - Math.min(1, crack.charge)) * 0.05
    crack.wait = gap * (0.62 + Math.random() * 0.7)
    if (Math.random() < 0.36) crack.wait *= 0.42
  }

  function stepSoot(nitroOn, dt, throttle) {
    if (throttle < 0.2) crack.gas = false
    else if (!crack.gas && throttle > 0.5) {
      crack.gas = true
      if (!nitroOn) crack.soot = SOOT_BURST
    }
    if (nitroOn) crack.soot = 0
    crack.soot = Math.max(0, crack.soot - dt)
    api.soot = nitroOn ? 0 : crack.soot / SOOT_BURST
  }

  function stepPops(nitroOn, dt, drive) {
    api.bang = 0
    api.soot = 0
    if (nitroOn) {
      crack.left = 0
      crack.heat[0] = 0
      crack.heat[1] = 0
    }
    if (!drive || dt <= 0) return
    const throttle = drive.throttle || 0
    const pace = clamp((Math.max(0, drive.speed) - POP_MIN) / 16, 0, 1)
    const loaded = throttle > POP_LOAD && pace > 0
    const closed = throttle < POP_LIFT
    if (loaded) {
      const cap = nitroOn
        ? 0.55 + 0.45 * pace
        : (0.42 + 0.58 * Math.min(1, throttle)) * (0.5 + 0.5 * pace)
      crack.charge += (cap - crack.charge) * (1 - Math.exp(-dt / (nitroOn ? 0.4 : 0.55)))
    } else if (crack.left <= 0) {
      crack.charge *= Math.exp(-dt * 0.4)
    }
    if (throttle > POP_LOAD) {
      crack.open = true
      crack.waitBoost = false
    } else if (closed && crack.open) {
      crack.open = false
      if (pace > 0.12 && crack.charge > 0.45) {
        if (nitroOn) crack.waitBoost = true
        else arm(pace)
      }
    }
    if (crack.waitBoost && !nitroOn) {
      crack.waitBoost = false
      if (closed && pace > 0.12 && crack.charge > 0.45) arm(pace)
    }
    stepSoot(nitroOn, dt, throttle)
    if (nitroOn || pace < 0.05) crack.left = 0
    if (crack.left <= 0) return
    crack.left -= dt
    crack.wait -= dt
    crack.charge = Math.max(0, crack.charge - dt * 0.4)
    if (crack.wait <= 0 && crack.left > 0 && crack.charge > 0.1) fire()
  }

  return api
}

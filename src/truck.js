import * as THREE from 'three/webgpu'
import { attribute, dot, float, materialColor, mix, output, texture, uniform, vec3, vec4 } from 'three/tsl'
import { mergeGeometries, mergeVertices } from 'three/addons/utils/BufferGeometryUtils.js'
import { NORMAL, OFF } from './aoMarks.js'
import { createAntenna } from './antenna.js'
import { createCargo } from './cargo.js'
import { createTires, rubberShare } from './tireSquash.js'
import { findLinks, poseLinks } from './truckLinks.js'
import { createSweep, sweepGlow, underBlink } from './truckSweep.js'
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
      if (!mat.map || (mat.colorNode && !mat.userData.readsColor)) continue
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
      // How burnt it is (setSoot).
      const soot = src.userData.soot ?? uniform(0)
      mat.userData.soot = soot
      if (src.map) {
        const base = texture(src.map).rgb
        const shade = dot(base, vec3(0.2126, 0.7152, 0.0722)).mul(1.45)
        mat.colorNode = vec3(tint.r, tint.g, tint.b).mul(shade.min(float(1.2))).mul(COLOR_GAIN)
      } else {
        mat.colorNode = vec3(tint.r, tint.g, tint.b).mul(COLOR_GAIN)
      }
      mat.colorNode = underBlink(mix(mat.colorNode, vec3(0.02, 0.017, 0.015), soot))
      mat.emissiveNode = sweepGlow()
      cache.set(src, mat)
      return mat
    }
    object.material = Array.isArray(object.material) ? object.material.map(swap) : swap(object.material)
  })
}

// 0 is clean paint, 1 burnt black. Only the paint of this one truck changes.
export function setSoot(model, amount) {
  if (model.userData.soot === amount) return
  model.userData.soot = amount
  model.traverse((object) => {
    for (const mat of [object.material].flat()) if (mat?.userData?.soot) mat.userData.soot.value = amount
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
    const rest = hub.position.clone()
    const size = new THREE.Box3().setFromObject(wheel).getSize(new THREE.Vector3())
    const sorted = [size.x, size.y, size.z].sort((a, b) => a - b)
    const measured = (sorted[1] + sorted[2]) / 4
    const radius = measured > 0.4 && measured < 0.8 ? measured : 0.564
    const axle = size.x <= size.y && size.x <= size.z ? 'x' : size.y <= size.z ? 'y' : 'z'
    wheels[corner] = { hub, wheel, rest, radius, axle, front: corner[0] === 'F' }
  }

  const corners = CORNERS.map((corner) => {
    const spec = wheels[corner]
    return { x: spec.rest.x, y: spec.rest.y, z: spec.rest.z, radius: spec.radius, front: spec.front }
  })
  const tires = createTires(CORNERS.map((corner) => wheels[corner]))
  const steeringWheel = chassis.getObjectByName('SteeringWheel')
  const links = findLinks(chassis)
  const cargo = createCargo(chassis)
  const antenna = createAntenna(chassis)
  const gauges = createGauges(chassis)
  lightRoof(model)
  const lights = findLights(model, chassis)
  const rig = {
    model,
    chassis,
    wheels,
    tires,
    corners,
    links,
    cargo,
    antenna,
    gauges,
    lights,
    flame: createFlame(model),
    lamps: createLamps(model),
    steeringWheel,
    steeringRest: steeringWheel ? steeringWheel.quaternion.clone() : null,
  }
  // Last: the flame, lamps and wheel radius above all look parts up by name first.
  const joints = movingJoints(rig)
  mergeStaticParts(chassis, joints)
  addShadowMeshes(chassis, joints)
  mergeMovingParts(chassis, joints)
  dropLeftovers(chassis, joints)
  rig.sweep = createSweep(model)
  return rig
}

// Only the sun's shadow camera sees this layer (main.js enables it there).
export const SHADOW_LAYER = 1
// Per material side: which faces cast depends on it, and the repainted panels are single sided.
const shadowMaterials = new Map()
const shadowGeometries = new Map()

// A shadow has no colors, so two meshes can cast it for the whole truck: every part merged, with
// the hubs, wheels, suspension links, cargo and steering wheel as bones so it still follows poseWheels.
// 2 draws in the shadow pass instead of 68. Runs at the rest pose, before the driver is seated.
function addShadowMeshes(chassis, joints) {
  const bones = [chassis, ...joints]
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

// Everything that moves on the truck, in the order the skeletons number their bones.
function movingJoints({ wheels, links, cargo, antenna, gauges, steeringWheel }) {
  const joints = []
  for (const { hub, wheel, bone } of Object.values(wheels)) joints.push(hub, wheel, bone)
  joints.push(...links.map((link) => link.object), ...cargo.items.map((item) => item.object), ...antenna.parts, ...gauges.needles, steeringWheel)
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
function mergeMovingParts(chassis, bones) {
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
        if (baking) addFinish(geometry, o)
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

// The merged meshes above draw every part, so of the parts themselves only the bones are still of use. three.js would
// walk the other 124 of each truck several times a frame. Code that kept one can still read where it sat on the truck.
function dropLeftovers(chassis, bones) {
  const used = new Set()
  const keep = (o) => { for (; o && !used.has(o); o = o.parent) used.add(o) }
  bones.forEach(keep)
  chassis.traverse((o) => { if (o.isMesh && o.layers.mask) keep(o) })
  const spare = []
  chassis.traverse((o) => { if (!used.has(o)) spare.push(o) })
  for (const o of spare) o.removeFromParent()
}

// One part in chassis space, following the nearest bone above it. Positions only, unless shaded.
function skinnedPart(object, bones, toChassis, shaded = false) {
  let parent = object
  while (!bones.includes(parent)) parent = parent.parent
  const bone = bones.indexOf(parent)
  const rubber = object.material.name === 'M_Tire' ? bones.findIndex((b) => b.name === 'Tire' && b.userData.wheel === parent.name) : -1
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
  // The wheel first, which is how wheelPart knows its parts.
  if (rubber >= 0) {
    const radii = Float32Array.from({ length: count }, (_, i) => Math.hypot(attributes.position.getY(i), attributes.position.getZ(i)))
    const outer = radii.reduce((a, b) => Math.max(a, b))
    radii.forEach((r, i) => {
      const share = rubberShare(r, outer)
      skinIndex[i * 4 + 1] = rubber
      skinWeight[i * 4] = 1 - share
      skinWeight[i * 4 + 1] = share
    })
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

// Rubber is this much brighter than its texture, and driven wheels carry sand on the tread. It fades in
// from DUST_FROM to DUST_FULL, as a share of the tire's radius. By vertex and not in the texture: every
// tread block is its own tiny island there, and the whole sidewall is about 5 texels wide.
const RUBBER_LIFT = 1.35
// What is left of the color of a burnt-out lamp.
const DEAD_GLASS = 0.07
const TIRE_SAND = new THREE.Color(0xd6c8b0)
const SAND_COVER = 0.36
const DUST_FROM = 0.8
const DUST_FULL = 1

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
    const glow = attribute('glow', 'vec4')
    // The trucks share this material, so each mesh says for itself that its truck has no power (createLamps).
    const power = uniform(1).onObjectUpdate(({ object }) => (object.userData.dead ? 0 : 1))
    mat.emissiveNode = glow.xyz.max(0).mul(power).add(sweepGlow())
    // Below zero the glow marks rubber (y) and the sand on it (x): the truck has no vertex buffer to spare.
    const rubber = materialColor.rgb.mul(mix(float(1), float(RUBBER_LIFT), glow.y.negate().clamp(0, 1)))
    const sand = vec3(TIRE_SAND.r, TIRE_SAND.g, TIRE_SAND.b).mul(COLOR_GAIN)
    // Lamp glass is nearly white, and would look lit without its glow.
    const dark = power.oneMinus().mul(glow.x.greaterThan(0).select(1 - DEAD_GLASS, 0))
    mat.colorNode = vec4(underBlink(mix(rubber, sand, glow.x.negate().clamp(0, 1)).mul(dark.oneMinus())), 1)
    mat.userData.readsColor = true
    mat.outputNode = vec4(output.rgb, glow.w)
    finishMaterials.set(key, mat)
  }
  return finishMaterials.get(key)
}

// Thin or hanging clear of the body: ambient occlusion would smear a dark patch on the door behind them.
const AO_OFF = /^(Mirror|Whip_|Antenna)/

// How sandy each vertex of a tire is, from its distance to the axle (the wheel's own X). The spare is clean.
function tireDust({ parent, geometry }) {
  const { position } = geometry.attributes
  if (!/^Wheel_/.test(parent.name)) return new Float32Array(position.count)
  const radii = Float32Array.from({ length: position.count }, (_, i) => Math.hypot(position.getY(i), position.getZ(i)))
  const outer = radii.reduce((a, b) => Math.max(a, b))
  return radii.map((r) => SAND_COVER * THREE.MathUtils.smoothstep(r / outer, DUST_FROM, DUST_FULL))
}

// The part's own material, written into every vertex, with its ambient occlusion mark (aoMarks.js).
function addFinish(geometry, object) {
  const { name, material: mat } = object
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
  geometry.setAttribute('glow', fill([glow.r, glow.g, glow.b, AO_OFF.test(name) ? OFF : NORMAL]))
  if (mat.name === 'M_Tire') tireDust(object).forEach((dust, i) => geometry.attributes.glow.setXY(i, -dust, -1))
}

// Every truck is a clone of the same model at its rest pose, so they share this geometry.
const finishGeometries = new Map()

// The truck GLB is ~280 separate meshes, each its own draw in the main and shadow passes.
// Everything that never moves relative to the chassis is baked into one mesh per material,
// and the materials that differ only in finish into one mesh between them (5 draws for the
// stock truck). The moving joints are left to mergeMovingParts. Lamp materials are per truck, so they keep
// lighting on their own after the merge.
function mergeStaticParts(chassis, joints) {
  const moving = new Set()
  for (const joint of joints) joint.traverse((o) => moving.add(o))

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
        group.geometries.forEach((geo, i) => addFinish(geo, group.objects[i]))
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

// The five roof lamps and the bar in the bumper burn all the time. 0 turns them off.
const ROOF_GLOW = 1.1
// Material name: color and strength of its steady light. The dials are backlit to read in the shade.
const LIT = { M_LightBar: [0xffeccc, ROOF_GLOW], M_Dial_Mark: [0xfff2dc, 0.45], M_Dial_Red: [0xff2a1c, 0.8] }

// Where the lamps that shine ahead and the brake lights are, in the chassis' own space, for their flares (lampFlares.js).
function findLights(model, chassis) {
  const lights = []
  const toChassis = chassis.matrixWorld.clone().invert()
  model.traverse((o) => {
    if (!o.isMesh || !['M_LightBar', 'M_Headlight', 'M_Brake'].includes(o.material.name)) return
    const box = new THREE.Box3().setFromObject(o).applyMatrix4(toChassis)
    const brake = o.material.name === 'M_Brake'
    const at = box.getCenter(new THREE.Vector3()).setZ(brake ? box.min.z : box.max.z)
    // The bar in the bumper is the one wide, flat lamp.
    const kind = brake ? 'brake' : o.material.name === 'M_Headlight' ? 'head' : box.max.x - box.min.x > 0.5 ? 'bar' : 'roof'
    lights.push({ kind, at })
  })
  return lights
}

function lightRoof(model) {
  model.traverse((object) => {
    const lit = object.isMesh && LIT[object.material.name]
    if (!lit) return
    object.material.emissive.setHex(lit[0])
    object.material.emissiveIntensity = lit[1]
  })
}

// Speedometer and rev meter in the cab. The needles are modelled at zero; a full dial is this turn,
// as in scripts/truck_upgrade_blender.py. The revs are the speed the engine sound plays at.
const GAUGE_SWEEP = THREE.MathUtils.degToRad(250)
const GAUGE_KMH = 180
const REVS_ZERO = 0.62
const REVS_FULL = 1.75

function createGauges(chassis) {
  const needles = ['Gauge_Speed', 'Gauge_Revs'].map((name) => chassis.getObjectByName(name)).filter(Boolean)
  const rest = needles.map((needle) => needle.quaternion.clone())
  const shown = [0, 0]
  return {
    needles,
    // Called for the player's truck only: nobody reads a rival's dials.
    update(dt, kmh, engineRate) {
      if (!(dt > 0)) return
      const want = [kmh / GAUGE_KMH, (engineRate - REVS_ZERO) / (REVS_FULL - REVS_ZERO)]
      needles.forEach((needle, i) => {
        // Needles have a little weight.
        shown[i] += (clamp(want[i], 0, 1) - shown[i]) * (1 - Math.exp(-dt * 14))
        needle.quaternion.copy(rest[i])
        needle.rotateY(-GAUGE_SWEEP * shown[i])
      })
    },
  }
}

// Rear lamps as on a road truck: tail lamps always glow dim, the stop lamps and tail
// lenses flare when the brake pedal is down, and the reverse lamps light in reverse.
const TAIL_GLOW = 0.45
const TAIL_STOP = 1.2
// The touch of blue keeps strong red from turning orange in the tone mapping.
const LAMP_RED = 0xff003f
const STOP_GLOW = 6.5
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
  const stop = own(['BrakeLight_L', 'BrakeLight_R'], LAMP_RED)
  const tail = own(['Taillight_L', 'Taillight_R'], LAMP_RED)
  const reverse = own(['ReverseLight_L', 'ReverseLight_R'], 0xfff4e6)
  let dead = false
  let brakeLevel = 0
  let reverseLevel = 0
  // Lamps come on almost instantly and die off a touch slower, like a filament cooling.
  const approach = (level, on, dt) => level + ((on ? 1 : 0) - level) * (1 - Math.exp(-dt * (on ? 40 : 22)))
  const apply = () => {
    if (stop) stop.emissiveIntensity = STOP_GLOW * brakeLevel
    if (tail) tail.emissiveIntensity = dead ? 0 : TAIL_GLOW + (TAIL_STOP - TAIL_GLOW) * brakeLevel
    if (reverse) reverse.emissiveIntensity = REVERSE_GLOW * reverseLevel
  }
  apply()
  return {
    // How far the brake lights are up, 0 to 1.
    get brake() { return brakeLevel },
    // A truck that has blown up: every lamp and dial goes out at once, until this is called again with false.
    kill(off) {
      dead = off
      brakeLevel = reverseLevel = 0
      model.traverse((o) => { if (o.isMesh) o.userData.dead = off })
      apply()
    },
    update(braking, reversing, dt) {
      if (dead) return
      brakeLevel = approach(brakeLevel, braking, dt)
      reverseLevel = approach(reverseLevel, reversing, dt)
      apply()
    },
  }
}

// Suspension, steering and spin on the visual wheels. Writes 0..1 travel per corner into `travels`.
// alpha: how far it is between the last two physics steps, 0 to 1.
// spins: each wheel's angle (radians) in place of what it has really rolled.
export function poseWheels(rig, vehicle, steer, alpha, travels, spins = null) {
  CORNERS.forEach((corner, i) => {
    const spec = rig.wheels[corner]
    const length = vehicle.drawnLength(i, alpha)
    const delta = clamp(SUSPENSION.restLength - length, -SUSPENSION.maxDroop, SUSPENSION.maxSqueeze)
    spec.hub.position.copy(spec.rest)
    spec.hub.position.y += delta - rig.tires.drop(i)
    spec.hub.rotation.set(0, spec.front ? steer : 0, 0)
    const spin = spins?.[i] ?? vehicle.drawnRotation(i, alpha)
    spec.wheel.rotation.set(0, 0, 0)
    spec.wheel.rotation[spec.axle] = spin

    const travel = clamp(delta / SUSPENSION.maxTravel, -0.35, 1)
    if (travels) travels[i] = clamp(travel, 0, 1)
  })
  // After the hubs, and after the cargo has moved: links hang between them.
  poseLinks(rig.links)
  // The cab wheel spins further than the road wheels so a turn reads from the driver's seat.
  // Positive steer yaws the front tires left. The column points forward, so a positive
  // spin around it looks clockwise from the seat and has to be flipped.
  if (rig.steeringWheel && rig.steeringRest) {
    rig.steeringWheel.quaternion.copy(rig.steeringRest)
    rig.steeringWheel.rotateZ(-steer * 3.5)
  }
}

// Flames from the twin exhausts, which end under the rear bumper. The long blue jet is nitro.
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
const SOOT_BURST = 0.65
// Pedal travel that counts as a press, low enough for a gentle pull on a gamepad trigger, and as a release.
const SOOT_PRESS = 0.3
const SOOT_RELEASE = 0.2

// A flame that leaves the pipe at its width, swells and runs out to a point.
function flameShape(mouth, belly, length, sides) {
  const at = [[mouth, 0], [belly * 0.82, 0.1], [belly, 0.22], [belly * 0.72, 0.48], [0, 1]]
  return new THREE.LatheGeometry(at.map(([r, y]) => new THREE.Vector2(r, y * length)), sides).rotateX(-Math.PI / 2)
}

function createFlame(model) {
  const outer = flameShape(0.044, 0.17, 1.2, 12)
  const inner = flameShape(0.03, 0.08, 0.7, 10)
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
  const popOuter = flameShape(0.03, 0.18, 0.96, 9)
  const popInner = flameShape(0.018, 0.07, 0.52, 7)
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
  // Each pipe's origin is the middle of its mouth. In order from -x to +x: `tip` below counts on it.
  for (const pipe of ['Exhaust_R', 'Exhaust_L']) {
    const group = new THREE.Group()
    model.worldToLocal(model.getObjectByName(pipe).getWorldPosition(group.position))
    // Just inside the pipe.
    group.position.z += 0.03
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
    // Light of the pops on the surroundings, 0..1 (exhaustLights.js).
    glow: 0,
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
      // Fades slower than the flames, so a burst of pops lights up as one flicker instead of a strobe.
      api.glow = on ? 0 : Math.max(api.glow * Math.exp(-Math.max(0, dt) * 6), Math.sqrt(api.bang))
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
    if (throttle < SOOT_RELEASE) crack.gas = false
    else if (!crack.gas && throttle > SOOT_PRESS) {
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

// One loose wheel as { geometry, material }, in the space of the truck's own wheel objects: give it a wheel's
// matrixWorld and it lies exactly over that wheel. Cut out of the merged moving parts.
export function wheelPart(rig) {
  const { wheel } = rig.wheels.FL
  const mesh = rig.chassis.children.find((o) => o.isSkinnedMesh && o.name === 'Moving_M_TruckFinish')
  const bone = mesh.skeleton.bones.indexOf(wheel)
  const { attributes, index } = mesh.geometry
  const places = new Map()
  const triangles = []
  for (let i = 0; i < index.count; i++) {
    const v = index.getX(i)
    if (attributes.skinIndex.getX(v) !== bone) continue
    if (!places.has(v)) places.set(v, places.size)
    triangles.push(places.get(v))
  }
  const geometry = new THREE.BufferGeometry()
  for (const [name, source] of Object.entries(attributes)) {
    if (name.startsWith('skin')) continue
    const size = source.itemSize
    const array = new Float32Array(places.size * size)
    for (const [from, to] of places) for (let k = 0; k < size; k++) array[to * size + k] = source.getComponent(from, k)
    geometry.setAttribute(name, new THREE.BufferAttribute(array, size))
  }
  geometry.setIndex(triangles)
  geometry.applyMatrix4(mesh.skeleton.boneInverses[bone])
  return { geometry, material: mesh.material, scale: wheel.scale.x }
}

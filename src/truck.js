import * as THREE from 'three/webgpu'
import { dot, float, texture, uniform, vec3 } from 'three/tsl'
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
  const tint = new THREE.Color(hex).multiplyScalar(1.25)
  const cache = new Map()
  model.traverse((object) => {
    if (!object.isMesh) return
    const swap = (src) => {
      if (!src || src.name !== 'M_Paint_Yellow') return src
      if (cache.has(src)) return cache.get(src)
      const mat = new THREE.MeshStandardNodeMaterial({
        roughness: src.roughness,
        metalness: src.metalness,
        roughnessMap: src.roughnessMap,
        metalnessMap: src.metalnessMap,
        normalMap: src.normalMap,
        aoMap: src.aoMap,
      })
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
  return {
    model,
    chassis,
    wheels,
    corners,
    flame: createFlame(model),
    lamps: createLamps(model),
    steeringWheel,
    steeringRest: steeringWheel ? steeringWheel.quaternion.clone() : null,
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
    const delta = clamp(SUSPENSION.restLength - length, -SUSPENSION.maxTravel, SUSPENSION.maxTravel)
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

// Twin exhaust flames under the rear bumper, shown while nitro burns.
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
  const jets = []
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
  }
  let level = 0
  return {
    update(on, dt) {
      level += ((on ? 1 : 0) - level) * (1 - Math.exp(-dt * (on ? 18 : 10)))
      const show = level > 0.03
      for (const jet of jets) {
        jet.visible = show
        if (!show) continue
        const flicker = 0.75 + Math.random() * 0.5
        jet.scale.set(0.6 + level * 0.5, 0.6 + level * 0.5, level * flicker)
      }
      return level
    },
  }
}

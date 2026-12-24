// Shafts of light from the player's headlights, bumper bar and roof lamps, in the sinking scene only: water shows
// the beam, dry air does not. One draw of eight flat strips that turn round their own axis to face the lens, painted
// by the shader without textures, and nothing at all on land.
import * as THREE from 'three/webgpu'
import { abs, cameraProjectionMatrix, cameraViewMatrix, cameraWorldMatrix, cross, exp, instancedBufferAttribute, length, max, mix, normalize, positionGeometry, sin, smoothstep, uniform, varying, vec3, vec4 } from 'three/tsl'

// Per kind of lamp: strength, meters long, the lamp's radius, how fast the beam widens (tangent), and how far it
// dips below the truck's own line.
const BEAMS = {
  head: { strength: 1, long: 13, radius: 0.12, widen: 0.17, dip: 0.07 },
  roof: { strength: 0.6, long: 9, radius: 0.08, widen: 0.1, dip: 0.02 },
  bar: { strength: 0.18, long: 6, radius: 0.22, widen: 0.26, dip: 0.12 },
}
// Roof lamps fan out by this much for each meter off the middle.
const FAN = 0.24
const STRENGTH = 0.85
// The strip is this much wider than the beam's edge, for the soft light round it.
const SPILL = 1.9
// The lamps' own flares are this much stronger under water, where the glare is what the shaft hangs from.
export const SUNK_FLARES = 2.5
const NEAR_COLOR = [0.92, 1, 1]
const FAR_COLOR = [0.2, 0.72, 1]

export function createLampShafts(scene, rig) {
  const lamps = rig.lights.filter((light) => BEAMS[light.kind]).map((light) => {
    const beam = BEAMS[light.kind]
    const fan = light.kind === 'roof' ? light.at.x * FAN : 0
    return { at: light.at, beam, dir: new THREE.Vector3(fan, -beam.dip, 1).normalize() }
  })
  const buffer = (size) => new THREE.InstancedBufferAttribute(new Float32Array(lamps.length * size), size)
  const spots = buffer(4).setUsage(THREE.DynamicDrawUsage) // where the lamp is, and how strong
  const dirs = buffer(3).setUsage(THREE.DynamicDrawUsage)
  const shapes = buffer(3) // long, radius, widen
  lamps.forEach(({ beam }, i) => shapes.setXYZ(i, beam.long, beam.radius, beam.widen))
  const time = uniform(0)
  const sea = uniform(0)

  const spot = instancedBufferAttribute(spots)
  const shape = instancedBufferAttribute(shapes)
  const start = cameraViewMatrix.mul(vec4(spot.xyz, 1)).xyz
  const dir = cameraViewMatrix.mul(vec4(instancedBufferAttribute(dirs), 0)).xyz
  const across = cross(dir, normalize(start))
  // How side-on the beam is seen. Into it, more lit water lies along each line of sight.
  const side = length(across)
  const half = shape.y.add(shape.x.mul(shape.z)).mul(SPILL)
  // A plain rectangle, so meters along and across stay exact in the pixels; the cone is cut out there.
  const z = positionGeometry.y.mul(shape.x)
  const s = positionGeometry.x.mul(half)
  const seen = start.add(dir.mul(z)).add(across.div(max(side, 0.001)).mul(s))

  // lights: off, or the scene's fresnel light fills the whole strip.
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, lights: false, side: THREE.DoubleSide })
  // Adds light and leaves the frame's alpha alone: that carries the ambient occlusion marks (aoMarks.js).
  material.blending = THREE.CustomBlending
  material.blendSrc = material.blendDst = THREE.OneFactor
  material.blendSrcAlpha = THREE.ZeroFactor
  material.blendDstAlpha = THREE.OneFactor
  material.vertexNode = cameraProjectionMatrix.mul(vec4(seen, 1))

  const at = varying(vec3(s, z, positionGeometry.y))
  const lamp = varying(shape)
  const view = varying(seen)
  const height = varying(cameraWorldMatrix.mul(vec4(seen, 1)).y)
  const strength = varying(spot.w.mul(smoothstep(0.06, 0.3, side)).div(max(side, 0.6)))
  const wide = lamp.y.add(at.y.mul(lamp.z))
  const off = abs(at.x).div(wide)
  // A clear cone with a hot middle, in a wide faint glow.
  const body = smoothstep(1.02, 0.68, off).mul(0.6)
  const core = exp(off.mul(off).mul(-9)).mul(0.45)
  const spill = exp(off.mul(off).mul(-1.6)).mul(smoothstep(SPILL, 1, off)).mul(0.09)
  // The same light over a wider and wider cone, less what the water takes.
  const spread = lamp.y.mul(3).div(lamp.y.mul(3).add(at.y.mul(lamp.z)))
  const reach = spread.mul(exp(at.y.mul(-0.1))).mul(smoothstep(1, 0.45, at.z))
  // Silt drifting through the beam: slow, soft clouds, no stripes.
  const t = time
  const a = sin(at.y.mul(1.3).sub(t.mul(0.5)).add(sin(at.x.mul(2.1).add(t.mul(0.35))).mul(1.4)).add(lamp.x))
  const b = sin(at.x.mul(3.7).add(sin(at.y.mul(2.3).add(t.mul(0.6))).mul(1.7)).sub(t.mul(0.4)))
  const silt = a.mul(b).mul(0.22).add(0.95)
  // Gone where it would come out of the sea, and right at the lens.
  const wet = smoothstep(0, 0.5, sea.sub(height))
  const clear = smoothstep(0.4, 3, view.z.negate())
  const murk = exp(length(view).mul(-0.025))
  material.colorNode = mix(vec3(...NEAR_COLOR), vec3(...FAR_COLOR), at.z.mul(1.5).clamp(0, 1))
    .mul(body.add(core).add(spill)).mul(reach).mul(silt).mul(wet).mul(clear).mul(murk).mul(strength).mul(STRENGTH)

  const plane = new THREE.PlaneGeometry(2, 1)
  plane.translate(0, 0.5, 0) // y from the lamp (0) to the beam's end (1)
  const mesh = new THREE.Mesh(plane, material)
  mesh.count = lamps.length
  mesh.name = 'LampShafts'
  mesh.frustumCulled = false
  mesh.renderOrder = 4 // under the bubbles and the lamps' flares
  // Visible until the first update, so its shader compiles behind the loading screen.
  scene.add(mesh)

  const v = new THREE.Vector3()
  return {
    mesh,
    // After the camera has its place. show: the lens is under water. level: the surface's height.
    update(dt, { show, level }) {
      mesh.visible = show
      if (!mesh.visible) return
      time.value += dt
      sea.value = level
      rig.chassis.updateWorldMatrix(true, false)
      lamps.forEach(({ at, beam, dir: ahead }, i) => {
        v.copy(at).applyMatrix4(rig.chassis.matrixWorld)
        spots.setXYZW(i, v.x, v.y, v.z, beam.strength)
        v.copy(ahead).transformDirection(rig.chassis.matrixWorld)
        dirs.setXYZ(i, v.x, v.y, v.z)
      })
      spots.needsUpdate = dirs.needsUpdate = true
    },
  }
}

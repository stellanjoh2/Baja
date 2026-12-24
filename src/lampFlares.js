// Flares on the trucks' roof lamps, headlights and bumper bar, and small red ones on the brake lights: a hot core, a star and a wide streak, as a film lens
// makes of a lamp that looks straight at it. A lighter cousin of the sun's flare (lensFlare.js): one draw for every
// lamp of every truck, painted by the shader without textures, and none at all while no lamp faces the camera.
import * as THREE from 'three/webgpu'
import { abs, cameraProjectionMatrix, cameraViewMatrix, exp, instancedBufferAttribute, length, max, min, mix, positionGeometry, smoothstep, uniform, varying, vec2, vec3, vec4 } from 'three/tsl'

// Half the height of the flare at NEAR meters away, per kind of lamp. Its strength, shape and colors are in look.js,
// with sliders in the dev panel under Lens > Truck lamp flares.
const SIZES = { head: 0.95, roof: 0.62, bar: 0.6, brake: 0.5 }
const NEAR = 12
// A lamp shows from this far off its axis (cosine), and is at its full strength from there.
const SIDE = 0.25
const FRONT = 0.97
const FAR = 170

// rigs: from rigTruck in truck.js, with the lamps in `lights`.
export function createLampFlares(scene, rigs) {
  const lamps = rigs.flatMap((rig) => rig.lights.map((light) => ({ rig, light })))
  // Where it is and how strong, then its size and whether it is a red one.
  const spots = new THREE.InstancedBufferAttribute(new Float32Array(lamps.length * 4), 4).setUsage(THREE.DynamicDrawUsage)
  const sizes = new THREE.InstancedBufferAttribute(new Float32Array(lamps.length * 2), 2).setUsage(THREE.DynamicDrawUsage)
  const u = {
    intensity: uniform(1), size: uniform(1), core: uniform(1), halo: uniform(1), star: uniform(1), streak: uniform(1),
    // How much wider than high the whole flare is: the streak's length.
    wide: uniform(3.4),
    color: uniform(new THREE.Color()), streakColor: uniform(new THREE.Color()), brakeColor: uniform(new THREE.Color()),
  }
  const strengths = { head: 1, roof: 1, bar: 1, brake: 1 }

  const spot = instancedBufferAttribute(spots)
  const size = instancedBufferAttribute(sizes).x
  const red = varying(instancedBufferAttribute(sizes).y)
  const seen = cameraViewMatrix.mul(vec4(spot.xyz, 1)).xyz
  const far = length(seen)
  // Drawn a little nearer than the lamp and as much smaller, so it looks the same but the hood and the ground right
  // at the truck don't cut into it. Anything further in front still hides it.
  const near = max(far.sub(min(far.mul(0.3), 2.2)).div(far), 0.01)
  const corner = positionGeometry.xy.mul(vec2(u.wide, 1)).mul(size).mul(u.size)

  // lights: off, or the scene's fresnel light fills the whole quad.
  const material = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, lights: false })
  // Adds light and leaves the frame's alpha alone: that carries the ambient occlusion marks (aoMarks.js).
  material.blending = THREE.CustomBlending
  material.blendSrc = material.blendDst = THREE.OneFactor
  material.blendSrcAlpha = THREE.ZeroFactor
  material.blendDstAlpha = THREE.OneFactor
  material.vertexNode = cameraProjectionMatrix.mul(vec4(seen.add(vec3(corner, 0)).mul(near), 1))

  const at = varying(positionGeometry.xy.mul(vec2(u.wide, 1)))
  const strength = varying(spot.w)
  const r = length(at)
  const inside = smoothstep(1, 0.35, r)
  const core = exp(r.mul(r).mul(-90)).mul(u.core)
  const halo = exp(r.mul(-6)).mul(u.halo).mul(inside)
  // Four thin points on the diagonals.
  const p = abs(at.x.add(at.y)).mul(0.707)
  const q = abs(at.x.sub(at.y)).mul(0.707)
  const star = exp(p.mul(-46).sub(q.mul(5))).add(exp(q.mul(-46).sub(p.mul(5)))).mul(u.star).mul(inside)
  const out = abs(at.x).div(u.wide).oneMinus().max(0)
  const streak = exp(abs(at.y).mul(-38)).mul(out.mul(out).mul(out)).mul(u.streak)
  material.colorNode = mix(u.color, u.brakeColor, red).mul(core.add(halo).add(star)).add(mix(u.streakColor, u.brakeColor, red).mul(streak)).mul(strength).mul(u.intensity)

  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), material)
  mesh.count = lamps.length
  mesh.name = 'LampFlares'
  mesh.frustumCulled = false
  mesh.renderOrder = 6 // over the dust and the sparks
  // Visible until the first update, so its shader compiles behind the loading screen.
  scene.add(mesh)

  const world = new THREE.Vector3()
  const ahead = new THREE.Vector3()
  let enabled = true

  return {
    mesh,
    // After the last camera of the frame has its place. boost: how much stronger the lamps that shine ahead are.
    update(camera, boost = 1) {
      let n = 0
      let last = null
      let shown = false
      if (enabled && u.intensity.value > 0) {
        for (const { rig, light } of lamps) {
          if (rig !== last) {
            last = rig
            // A burnt-out truck has no lights.
            shown = rig.model.visible && !(rig.model.userData.soot >= 0.9)
            if (shown) {
              rig.chassis.updateWorldMatrix(true, false)
              ahead.setFromMatrixColumn(rig.chassis.matrixWorld, 2).normalize()
            }
          }
          if (!shown) continue
          const brake = light.kind === 'brake'
          const lit = brake ? rig.lamps.brake : boost
          if (lit < 0.02) continue
          world.copy(light.at).applyMatrix4(rig.chassis.matrixWorld)
          const dx = camera.position.x - world.x
          const dy = camera.position.y - world.y
          const dz = camera.position.z - world.z
          const d = Math.hypot(dx, dy, dz)
          if (d > FAR || d < 0.5) continue
          const facing = ((dx * ahead.x + dy * ahead.y + dz * ahead.z) / d) * (brake ? -1 : 1)
          if (facing <= SIDE) continue
          const turned = Math.min(1, (facing - SIDE) / (FRONT - SIDE))
          const close = Math.min(1, (d - 0.5) / 5)
          const strength = strengths[light.kind] * lit * turned * turned * (3 - 2 * turned) * close * Math.min(1, (FAR - d) / 50)
          spots.setXYZW(n, world.x, world.y, world.z, strength)
          // Between a real thing, which shrinks with distance, and a flare, which does not.
          sizes.setXY(n, SIZES[light.kind] * (0.55 + 0.45 * turned) * Math.sqrt(d / NEAR), brake ? 1 : 0)
          n++
        }
      }
      mesh.count = n
      mesh.visible = n > 0
      if (n) spots.needsUpdate = sizes.needsUpdate = true
    },
    // s: the look (look.js).
    apply(s, on) {
      enabled = on
      u.intensity.value = s.lampFlares
      u.size.value = s.lampSize
      u.core.value = s.lampCore
      u.halo.value = s.lampHalo
      u.star.value = s.lampStar
      u.streak.value = s.lampStreak
      u.wide.value = s.lampStreakWidth
      u.color.value.set(s.lampColor)
      u.streakColor.value.set(s.lampStreakColor)
      strengths.head = s.lampHead
      strengths.roof = s.lampRoof
      strengths.bar = s.lampBar
      strengths.brake = s.lampBrake
      u.brakeColor.value.set(s.lampBrakeColor)
    },
  }
}

// What there is to see under water in the sinking scene: the bright, moving surface from below, and the air
// leaving the truck. Two draws, and none outside the scene.
import * as THREE from 'three/webgpu'
import { cameraPosition, cos, exp, float, Fn, instancedDynamicBufferAttribute, length, mix, positionWorld, sin, smoothstep, uniform, uv, vec2, vec3 } from 'three/tsl'
import { aoNoReceive, aoVeil } from './aoMarks.js'

const BUBBLES = 270
const DEEP = [0.01, 0.216, 0.25] // the fog's color under water (game/sky.js)
const BRIGHT = [0.5, 1.5, 1.45]

export function createUnderwater(scene) {
  const time = uniform(0)

  // Light through the waves: a few rounds of waves bending each other leave a net of thin bright lines.
  const net = Fn(([p]) => {
    const q = p.toVar()
    const sum = float(0).toVar()
    for (let i = 1; i <= 3; i++) {
      const t = time.mul(0.55 + i * 0.17)
      q.assign(p.add(vec2(cos(t.sub(q.x)).add(sin(t.add(q.y))), sin(t.sub(q.y)).add(cos(t.add(q.x))))))
      const line = length(vec2(sin(q.x.add(t)), cos(q.y.sub(t)))).max(0.05)
      sum.addAssign(float(0.22).div(line))
    }
    return sum.div(3)
  })
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide })
  const away = length(positionWorld.xz.sub(cameraPosition.xz))
  const light = net(positionWorld.xz.mul(0.9))
  // Daylight comes down in a round window overhead; further out the surface mirrors the deep.
  const window = exp(away.mul(-0.11))
  material.colorNode = mix(vec3(...DEEP), vec3(...BRIGHT), light.mul(light).mul(1.6).add(0.16).mul(window).clamp(0, 1.4))
  const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(160, 160), aoNoReceive(material))
  ceiling.name = 'SeaFromBelow'
  ceiling.rotation.x = -Math.PI / 2
  ceiling.position.y = -999 // visible until the first update, so the loading screen builds its shader
  ceiling.frustumCulled = false
  scene.add(ceiling)

  const offset = new Float32Array(BUBBLES * 3).fill(-999)
  const size = new Float32Array(BUBBLES)
  const offsetAttr = new THREE.InstancedBufferAttribute(offset, 3)
  const sizeAttr = new THREE.InstancedBufferAttribute(size, 1)
  const bubbleMat = aoVeil(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false }))
  bubbleMat.positionNode = instancedDynamicBufferAttribute(offsetAttr)
  bubbleMat.scaleNode = instancedDynamicBufferAttribute(sizeAttr)
  // A bright rim, a clear middle and a glint.
  const at = uv().sub(0.5)
  const r = at.length().mul(2)
  const rim = smoothstep(float(0.5), float(0.86), r).mul(smoothstep(float(1), float(0.88), r))
  const glint = smoothstep(float(0.2), float(0.05), at.sub(vec2(-0.14, 0.16)).length())
  bubbleMat.colorNode = vec3(0.75, 1, 1)
  bubbleMat.opacityNode = rim.mul(0.8).add(glint.mul(0.9)).add(smoothstep(float(1), float(0.9), r).mul(0.13)).clamp(0, 1)
  const sprite = new THREE.Sprite(bubbleMat)
  sprite.name = 'Bubbles'
  sprite.count = BUBBLES
  sprite.frustumCulled = false
  sprite.renderOrder = 5
  scene.add(sprite)

  const motes = Array.from({ length: BUBBLES }, () => ({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, size: 0, phase: 0 }))
  let cursor = 0
  let owed = 0
  let live = false
  const spot = new THREE.Vector3()

  function blow(model, velocity) {
    const m = motes[cursor]
    cursor = (cursor + 1) % BUBBLES
    // Out of the cab, the engine bay and the wheel arches.
    // Mostly the tail, which is the high end.
    spot.set((Math.random() - 0.5) * 1.9, 0.5 + Math.random() * 1.6, 1.8 - Math.random() ** 0.6 * 4)
    spot.applyQuaternion(model.quaternion).add(model.position)
    m.x = spot.x
    m.y = spot.y
    m.z = spot.z
    m.vx = velocity.x * 0.5 + (Math.random() - 0.5) * 1.4
    m.vy = 0.4 + Math.random()
    m.vz = velocity.z * 0.5 + (Math.random() - 0.5) * 1.4
    m.life = 3.5
    // Mostly small ones.
    m.size = 0.025 + Math.random() ** 3 * 0.17
    m.phase = Math.random() * 6.3
  }

  return {
    // show: the lens is under water. sea: the surface's height there. rate: bubbles a second.
    update(dt, { show, sea = 0, rate = 0, camera, model, velocity }) {
      ceiling.visible = sprite.visible = show
      if (!show && !rate) {
        if (live) for (const m of motes) m.life = 0
        live = false
        return
      }
      time.value += dt
      ceiling.position.set(camera.position.x, sea, camera.position.z)
      live = true
      owed = Math.min(owed + rate * dt, 40)
      for (; owed >= 1; owed--) blow(model, velocity)
      const slow = Math.exp(-2.2 * dt)
      motes.forEach((m, i) => {
        m.life -= dt
        if (m.life <= 0 || m.y > sea - 0.05) {
          m.life = 0
          size[i] = 0
          return
        }
        // Big ones rise faster, and all of them wobble.
        m.vx *= slow
        m.vz *= slow
        m.vy += (1.1 + m.size * 5 - m.vy) * (1 - slow)
        m.phase += dt * 7
        m.x += (m.vx + Math.sin(m.phase) * 0.3) * dt
        m.y += m.vy * dt
        m.z += (m.vz + Math.cos(m.phase * 0.8) * 0.3) * dt
        offset[i * 3] = m.x
        offset[i * 3 + 1] = m.y
        offset[i * 3 + 2] = m.z
        size[i] = m.size
      })
      offsetAttr.needsUpdate = true
      sizeAttr.needsUpdate = true
    },
  }
}

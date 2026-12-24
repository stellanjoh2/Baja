// What there is to see under water in the sinking scene: the bright, moving surface from below, and the air
// leaving the truck. Two draws, and none outside the scene.
import * as THREE from 'three/webgpu'
import { cameraPosition, cos, exp, float, Fn, instancedDynamicBufferAttribute, length, mix, positionGeometry, positionWorld, sin, smoothstep, uniform, uv, varying, vec2, vec3 } from 'three/tsl'
import { aoNoReceive, aoVeil } from './aoMarks.js'

const BUBBLES = 2750
const DEEP = [0.01, 0.216, 0.25] // the fog's color under water (game/sky.js)
const BRIGHT = [0.5, 1.5, 1.45]
// The surface: fine cells (m) out to FINE from its middle, where the splash's waves run, then one long one to HALF.
const CELL = 0.6
const FINE = 27
const HALF = 80

function surfaceGeometry() {
  const line = [-HALF]
  for (let i = 0; i <= (FINE * 2) / CELL; i++) line.push(i * CELL - FINE)
  line.push(HALF)
  const n = line.length
  const position = new Float32Array(n * n * 3)
  const index = []
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const v = j * n + i
      position[v * 3] = line[i]
      position[v * 3 + 2] = line[j]
      if (i + 1 < n && j + 1 < n) index.push(v, v + n, v + 1, v + 1, v + n, v + n + 1)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(position, 3))
  geometry.setIndex(index)
  return geometry
}

// impact: the splash's waves (waterImpact.js), which bend the surface from this side too.
export function createUnderwater(scene, impact) {
  const time = uniform(0)
  const middle = uniform(new THREE.Vector2())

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
  const material = new THREE.MeshBasicNodeMaterial({ side: THREE.BackSide, fog: false })
  const away = length(positionWorld.xz.sub(cameraPosition.xz))
  const waves = impact.bend(positionGeometry.xz.add(middle))
  // A trough stays shallow round the lens, or the surface would drop below it.
  const near = length(positionGeometry.xz.add(middle).sub(cameraPosition.xz))
  material.positionNode = positionGeometry.add(vec3(0, waves.x.mul(1.35).max(near.mul(-0.15).sub(0.45)), 0))
  const wave = varying(waves)
  // A slope bends the light net, a crest gathers daylight and a trough loses it: that draws the rings.
  const light = net(positionWorld.xz.add(wave.yz.mul(2.2)).mul(0.9))
  const crest = smoothstep(float(0.02), float(0.24), wave.x)
  const trough = smoothstep(float(0), float(-0.18), wave.x)
  // Fades into the fog's color by itself, or the fog would wash out the rings.
  // Daylight comes down in a round window overhead; further out the surface mirrors the deep.
  const window = exp(away.mul(-0.135))
  // The rings carry further than the net does.
  const far = exp(away.mul(-0.06))
  material.colorNode = mix(vec3(...DEEP), vec3(...BRIGHT), light.mul(light).mul(1.6).add(0.16).mul(window).mul(crest.mul(0.5).add(1)).mul(trough.mul(-0.88).add(1))
    .add(crest.mul(crest).mul(far).mul(0.95)).clamp(0, 1.4))
  const ceiling = new THREE.Mesh(surfaceGeometry(), aoNoReceive(material))
  ceiling.name = 'SeaFromBelow'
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

  const motes = Array.from({ length: BUBBLES }, () => ({ life: 0, x: 0, y: 0, z: 0, vx: 0, vy: 0, vz: 0, jetX: 0, jetY: 0, jetZ: 0, size: 0, phase: 0 }))
  let cursor = 0
  let owed = 0
  let live = false
  const spot = new THREE.Vector3()
  const push = new THREE.Vector3()

  // force: 1 as the truck slams in, 0 once it only sinks. It throws the bubbles out from the truck.
  function blow(model, velocity, force) {
    const m = motes[cursor]
    cursor = (cursor + 1) % BUBBLES
    // Torn off the truck by the water: half round the four wheels, half all along the body, a little more at the
    // tail, which is the high end.
    const side = Math.random() < 0.5 ? -1 : 1
    if (Math.random() < 0.5) spot.set(side * (0.75 + Math.random() * 0.4), 0.1 + Math.random(), (Math.random() < 0.45 ? 1.45 : -1.55) + (Math.random() - 0.5) * 1.1)
    else spot.set(side * (0.6 + Math.random() * 0.45), 0.4 + Math.random() * 1.2, 2 - Math.random() ** 0.8 * 4.2)
    spot.applyQuaternion(model.quaternion)
    const out = (force * (1 + Math.random() * 2.5)) / Math.max(0.5, Math.hypot(spot.x, spot.z))
    const outX = spot.x * out
    const outZ = spot.z * out
    spot.add(model.position)
    m.x = spot.x
    m.y = spot.y
    m.z = spot.z
    m.vx = outX + velocity.x * 0.5 + (Math.random() - 0.5) * 1.4
    m.vy = 0.4 + Math.random()
    m.vz = outZ + velocity.z * 0.5 + (Math.random() - 0.5) * 1.4
    m.jetX = m.jetY = m.jetZ = 0
    m.life = 3.5
    // Mostly small ones.
    m.size = 0.025 + Math.random() ** 3 * 0.17
    m.phase = Math.random() * 6.3
  }

  // A tire moving under water sheds bubbles off its tread. at, facing: its middle and which way it points.
  // turning: 1 steered left, -1 right, 0 not. spin: how hard it paddles, -1 to 1, forward over 0.
  // They leave far harder than the air drifting off the truck, and on the screen's clock (m/s), or slow motion would
  // take the force out of them.
  function churn(at, facing, radius, { turning = 0, spin = 0 }, velocity, count) {
    for (let n = 0; n < count; n++) {
      const m = motes[cursor]
      cursor = (cursor + 1) % BUBBLES
      const round = Math.random() * 6.3
      spot.set((Math.random() - 0.5) * 0.36, Math.cos(round) * radius, Math.sin(round) * radius)
      // Swept along by the tread, the way that end of the tire swings.
      push.set(turning * spot.z * (4 + Math.random() * 6) + (Math.random() - 0.5) * 2.2, 0, spot.z * 1.5)
      // Or carried round with it, and thrown out behind like a paddle wheel's wash.
      if (spin) {
        push.y -= spin * spot.z * 7.5
        push.z += spin * (spot.y * 5 - 5 - Math.random() * 10)
      }
      push.applyQuaternion(facing)
      spot.applyQuaternion(facing).add(at)
      m.x = spot.x
      m.y = spot.y
      m.z = spot.z
      m.vx = velocity.x * 0.5
      m.vy = 0.3 + Math.random() * 0.8
      m.vz = velocity.z * 0.5
      m.jetX = push.x
      m.jetY = push.y
      m.jetZ = push.z
      m.life = 3
      m.size = 0.025 + Math.random() ** 2.5 * 0.13
      m.phase = Math.random() * 6.3
    }
  }

  return {
    churn,
    // show: the lens is under water. sea: the surface's height there. rate: bubbles a second.
    // force: how hard the truck is hitting the water, 0 to 1. live: real seconds, where dt is the slowed world's.
    update(dt, { show, live: real = dt, sea = 0, rate = 0, force = 0, camera, model, velocity }) {
      ceiling.visible = sprite.visible = show
      if (!show && !rate) {
        if (live) for (const m of motes) m.life = 0
        live = false
        return
      }
      time.value += dt
      // Round the splash, which is never far from the lens.
      middle.value.copy(impact.middle)
      ceiling.position.set(middle.value.x, sea, middle.value.y)
      live = true
      owed = Math.min(owed + rate * dt, 80)
      for (; owed >= 1; owed--) blow(model, velocity, force)
      const slow = Math.exp(-2.2 * dt)
      const spent = Math.exp(-3 * real)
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
        m.x += (m.vx + Math.sin(m.phase) * 0.3) * dt + m.jetX * real
        m.y += m.vy * dt + m.jetY * real
        m.z += (m.vz + Math.cos(m.phase * 0.8) * 0.3) * dt + m.jetZ * real
        m.jetX *= spent
        m.jetY *= spent
        m.jetZ *= spent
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

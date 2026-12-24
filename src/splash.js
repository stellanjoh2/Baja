import * as THREE from 'three/webgpu'
import { float, instancedDynamicBufferAttribute, smoothstep, uniform, uv, vec3 } from 'three/tsl'
import { WATER_LEVEL } from './track.js'
import { aoVeil } from './aoMarks.js'

// Three crossed cards, base on y = 0, one meter tall. UVs run up each card.
function splashColumnGeometry() {
  const positions = []
  const uvs = []
  const indices = []
  for (let i = 0; i < 3; i++) {
    const a = (i * Math.PI) / 3
    const c = Math.cos(a) * 0.5
    const s = Math.sin(a) * 0.5
    const o = i * 4
    positions.push(-c, 0, -s, c, 0, s, c, 1, s, -c, 1, -s)
    uvs.push(0, 0, 1, 0, 1, 1, 0, 1)
    indices.push(o, o + 1, o + 2, o, o + 2, o + 3)
  }
  const geo = new THREE.BufferGeometry()
  geo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(positions), 3))
  geo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(uvs), 2))
  geo.setIndex(indices)
  return geo
}

// Something hitting open water: a body from the crowd, or a jetski (its spray uses the droplets alone).
// The expanding ring is the read; the sheet and droplets are the upward splash and finish first.
// Each user makes its own, sized to what it throws.
export function createSplash(scene, { rings: RING_POOL = 12, columns: COLUMN_POOL = 8, drops: DROP_POOL = 48 } = {}) {
  const DROP_GRAVITY = 16

  const ringGeo = new THREE.PlaneGeometry(1, 1)
  const columnGeo = splashColumnGeometry()

  function ringMaterial(alpha) {
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    })
    const r = uv().sub(0.5).mul(2).length()
    const rim = smoothstep(float(0.55), float(0.78), r).mul(smoothstep(float(1.04), float(0.84), r))
    const wake = smoothstep(float(0.72), float(0.18), r).mul(float(0.1))
    mat.colorNode = vec3(0.94, 0.98, 1)
    mat.opacityNode = rim.add(wake).mul(alpha).clamp(0, 1)
    return aoVeil(mat)
  }

  // soft: 1 where waves rise round the foot, or they would cut the cards off in a hard star.
  function columnMaterial(alpha, soft) {
    const mat = new THREE.MeshBasicNodeMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      fog: true,
    })
    const x = uv().x.sub(0.5).abs().mul(2)
    const y = uv().y
    const sheet = smoothstep(float(1), float(0.02), x).mul(smoothstep(float(1), float(0.0), y))
    mat.colorNode = vec3(0.95, 0.98, 1)
    const foot = smoothstep(float(0.08), float(0.34), y).oneMinus().mul(soft).oneMinus()
    mat.opacityNode = sheet.mul(foot).mul(alpha).clamp(0, 1)
    return aoVeil(mat)
  }

  const rings = []
  for (let i = 0; i < RING_POOL; i++) {
    const alpha = uniform(0)
    const mesh = new THREE.Mesh(ringGeo, ringMaterial(alpha))
    mesh.rotation.x = -Math.PI / 2
    mesh.position.y = -999 // visible until the first update, so the loading screen builds its shader
    mesh.frustumCulled = false
    mesh.renderOrder = 2
    scene.add(mesh)
    rings.push({ mesh, alpha, life: 1e-6, max: 1, from: 1, to: 1, peak: 1 })
  }

  const columns = []
  for (let i = 0; i < COLUMN_POOL; i++) {
    const alpha = uniform(0)
    const soft = uniform(0)
    const mesh = new THREE.Mesh(columnGeo, columnMaterial(alpha, soft))
    mesh.position.y = -999 // visible until the first update, so the loading screen builds its shader
    mesh.frustumCulled = false
    mesh.renderOrder = 3
    scene.add(mesh)
    columns.push({ mesh, alpha, soft, life: 1e-6, max: 1, height: 1, width: 1, peak: 1, vx: 0, vz: 0 })
  }

  const dropOff = new Float32Array(DROP_POOL * 3)
  const dropSize = new Float32Array(DROP_POOL)
  const dropAlpha = new Float32Array(DROP_POOL)
  const dropMotes = []
  for (let i = 0; i < DROP_POOL; i++) {
    dropOff[i * 3 + 1] = -999
    dropMotes.push({ x: 0, y: -999, z: 0, vx: 0, vy: 0, vz: 0, life: 0, max: 1, size: 0.2, floor: WATER_LEVEL })
  }
  const dropOffsetAttr = new THREE.InstancedBufferAttribute(dropOff, 3)
  const dropSizeAttr = new THREE.InstancedBufferAttribute(dropSize, 1)
  const dropAlphaAttr = new THREE.InstancedBufferAttribute(dropAlpha, 1)
  const dropMat = aoVeil(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false }))
  dropMat.positionNode = instancedDynamicBufferAttribute(dropOffsetAttr)
  dropMat.scaleNode = instancedDynamicBufferAttribute(dropSizeAttr)
  const disc = float(1).sub(smoothstep(float(0.06), float(0.42), uv().sub(0.5).length()))
  dropMat.colorNode = vec3(0.93, 0.98, 1)
  dropMat.opacityNode = disc.mul(instancedDynamicBufferAttribute(dropAlphaAttr)).clamp(0, 1)
  const dropSprite = new THREE.Sprite(dropMat)
  dropSprite.count = DROP_POOL
  dropSprite.frustumCulled = false
  dropSprite.renderOrder = 4
  scene.add(dropSprite)

  let ringCursor = 0
  let columnCursor = 0
  let dropCursor = 0
  let dropsLive = true

  function spawnRing(x, z, from, to, max, peak, y) {
    const ring = rings[ringCursor]
    ringCursor = (ringCursor + 1) % rings.length
    ring.life = max
    ring.max = max
    ring.from = from
    ring.to = to
    ring.peak = peak
    ring.mesh.position.set(x, y, z)
    ring.mesh.visible = true
  }

  function spawnColumn(x, z, k, level, move, soft) {
    const col = columns[columnCursor]
    columnCursor = (columnCursor + 1) % columns.length
    col.life = 0.7
    col.max = 0.7
    col.height = (1.4 + 1.35 * k) * (move?.tall ?? 1)
    col.width = (1.05 + 0.7 * k) * (move?.wide ?? 1)
    col.vx = move?.x ?? 0
    col.vz = move?.z ?? 0
    col.peak = 0.92
    col.soft.value = soft ? 1 : 0
    col.mesh.position.set(x, level + 0.02, z)
    col.mesh.rotation.y = Math.random() * Math.PI
    col.mesh.visible = true
  }

  // One droplet. It is gone when it falls back to `floor`, the sea under it.
  function drop(x, y, z, vx, vy, vz, max, size, floor = WATER_LEVEL) {
    const i = dropCursor
    dropCursor = (dropCursor + 1) % DROP_POOL
    const d = dropMotes[i]
    d.x = x
    d.y = y
    d.z = z
    d.vx = vx
    d.vy = vy
    d.vz = vz
    d.life = max
    d.max = max
    d.size = size
    d.floor = floor
    dropsLive = true
  }

  // move, for something that lands at speed: the way the water is thrown (x, z in m/s), and how tall and
  // wide the sheet is against a body's. sheet: false leaves it out. A pool of no rings makes none.
  // ringed: false where the sea itself makes the rings (waterImpact.js).
  function burst(x, z, speed, level = WATER_LEVEL, move = null, ringed = true) {
    const k = Math.min(1.4, Math.max(0.5, speed / 9))
    // Tight ripple, then the wide wake. Width is the plane, and the rim sits on its edge.
    if (RING_POOL && ringed) {
      spawnRing(x, z, 0.55, 1.5 + 1.15 * k, 0.7, 0.85, level + 0.05)
      spawnRing(x, z, 0.8, 3.4 + 3.2 * k, 1.15, 1, level + 0.08)
    }
    if (move?.sheet !== false) spawnColumn(x, z, k, level, move, !ringed)
    for (let i = 0; i < 5; i++) {
      const a = Math.random() * Math.PI * 2
      const c = Math.cos(a)
      const s = Math.sin(a)
      const out = (2.4 + Math.random() * 2.8) * (0.65 + k * 0.45)
      const up = (6.5 + Math.random() * 4.5) * (0.75 + k * 0.35)
      drop(
        x + c * 0.25,
        level + 0.35,
        z + s * 0.25,
        c * out + (move?.x ?? 0),
        up * (move?.tall ?? 1),
        s * out + (move?.z ?? 0),
        0.7 + Math.random() * 0.3,
        (0.72 + Math.random() * 0.28) * (move ? 0.6 : 1),
        level,
      )
    }
  }

  function update(dt) {
    const step = Math.min(dt, 0.05)
    for (const ring of rings) {
      if (ring.life <= 0) continue
      ring.life -= step
      if (ring.life <= 0) {
        ring.life = 0
        ring.mesh.visible = false
        ring.alpha.value = 0
        continue
      }
      const t = 1 - ring.life / ring.max
      const grow = 1 - (1 - t) * (1 - t)
      const s = ring.from + (ring.to - ring.from) * grow
      ring.mesh.scale.set(s, s, 1)
      const fadeIn = Math.min(t / 0.05, 1)
      const fadeOut = t < 0.62 ? 1 : (1 - t) / 0.38
      ring.alpha.value = ring.peak * fadeIn * fadeOut * fadeOut
    }
    for (const col of columns) {
      if (col.life <= 0) continue
      col.life -= step
      if (col.life <= 0) {
        col.life = 0
        col.mesh.visible = false
        col.alpha.value = 0
        continue
      }
      const t = 1 - col.life / col.max
      const rise = Math.min(1, Math.sqrt(t / 0.22))
      const fade = t < 0.16 ? t / 0.16 : (1 - t) / 0.84
      const w = col.width * (0.7 + 0.4 * t)
      col.mesh.position.x += col.vx * step
      col.mesh.position.z += col.vz * step
      col.mesh.scale.set(w, Math.max(col.height * rise, 0.05), w)
      col.alpha.value = col.peak * fade
    }
    dropSprite.visible = dropsLive
    if (!dropsLive) return
    dropsLive = false
    for (let i = 0; i < DROP_POOL; i++) {
      const d = dropMotes[i]
      const p = i * 3
      if (d.life <= 0) {
        if (dropSize[i] !== 0) {
          dropOff[p + 1] = -999
          dropSize[i] = 0
          dropAlpha[i] = 0
        }
        continue
      }
      d.life -= step
      d.vy -= DROP_GRAVITY * step
      d.x += d.vx * step
      d.y += d.vy * step
      d.z += d.vz * step
      const drag = Math.exp(-1.5 * step)
      d.vx *= drag
      d.vz *= drag
      if (d.life <= 0 || d.y <= d.floor) {
        d.life = 0
        dropOff[p + 1] = -999
        dropSize[i] = 0
        dropAlpha[i] = 0
        continue
      }
      dropsLive = true
      const age = 1 - d.life / d.max
      const fadeIn = Math.min(age / 0.06, 1)
      const fadeOut = age < 0.45 ? 1 : (1 - age) / 0.55
      dropOff[p] = d.x
      dropOff[p + 1] = d.y
      dropOff[p + 2] = d.z
      dropSize[i] = d.size
      dropAlpha[i] = fadeIn * fadeOut
    }
    dropOffsetAttr.needsUpdate = true
    dropSizeAttr.needsUpdate = true
    dropAlphaAttr.needsUpdate = true
  }

  return { burst, drop, update }
}

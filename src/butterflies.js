import * as THREE from 'three/webgpu'
import { attribute, float, floor, fract, int, ivec2, mix, mod, referenceAttribute, texture, textureLoad, transformNormal, transformNormalToView, uniform, varying, vec4 } from 'three/tsl'
import { GLTFLoader } from './loaders.js'
import { pointAtS, terrainHeight } from './track.js'

// Made by scripts/butterflies_slim.py: one shape, a 1 s flap, and an orange and a blue 64 px texture.
const MODEL_URL = '/models/butterflies.glb'
const FPS = 30
const FLAP_SPEED = 6
// Far larger than life, so they read from a truck at speed.
const WINGSPAN = 1.2
const NOSE_UP = 0.25
const MAX_BANK = 0.6
// Rises and sinks a little as it flies: meters, and times a second. Slower than the flap, or it shakes.
const BOB = 0.05
const BOB_SPEED = 2

// Over the green stretches of the lap. Each flies a figure eight: s is meters into the lap, side is meters
// left of the middle of the road (minus is right), along and across are half its size, up is above the
// ground, dive is how far it climbs and drops from there, and period is seconds a round.
//
// Close ones fly over the road just in front of the high chase camera, above the trucks. Their side and up
// were fitted to that camera recorded over an auto-race, to come within a few meters of the lens and still
// be in the picture. It rides 9 to 11 m up here and looks down, so at its own height they are out of view.
// Four of them have a companion about 1.5 m lower.
// Low ones stay beside the road, over any crowd: further in, tall plants hide them.
// Check them again if the chase camera, the road, or palms, plants and wires near them change.
const CLOSE = { along: 4, across: 2.6, dive: 1.2 }
const LOW = { along: 3.6, across: 1.1, dive: 0, up: 4.2 }
const SPOTS = [
  { ...LOW, s: 292, side: -8.2, period: 9, phase: 0.15, blue: 1 },
  { ...CLOSE, s: 581, side: 1, up: 8.8, period: 8, phase: 0.6, blue: 1 },
  { ...CLOSE, s: 614, side: -3.7, up: 7.8, period: 7, phase: 0.45, blue: 0 },
  { ...CLOSE, s: 617, side: -2.7, up: 6.3, period: 9, phase: 0.95, blue: 1 },
  { ...CLOSE, s: 659, side: -2.3, up: 6.4, period: 8, phase: 0.05, blue: 1 },
  { ...LOW, s: 692, side: 8.2, period: 9, phase: 0.8, blue: 1 },
  { ...CLOSE, s: 774, side: -5.9, up: 6.5, period: 9, phase: 0.3, blue: 0 },
  { ...CLOSE, s: 866, side: 5.1, up: 6.3, period: 8, phase: 0.55, blue: 1 },
  { ...CLOSE, s: 880, side: 4.1, up: 9.4, period: 7, phase: 0.9, blue: 1 },
  { ...CLOSE, s: 883, side: 3.1, up: 7.8, period: 9, phase: 0.4, blue: 0 },
  { ...LOW, s: 1168, side: 8.2, period: 8, phase: 0.25, blue: 0 },
  { ...CLOSE, s: 1183, side: -3.5, up: 9.8, period: 9, phase: 0.65, blue: 1 },
  { ...CLOSE, s: 1186, side: -2.5, up: 8.2, period: 7, phase: 0.15, blue: 1 },
  // The park inside the beach loop.
  { ...CLOSE, s: 1218, side: -4.6, up: 6.7, period: 8, phase: 0, blue: 1 },
  { ...LOW, s: 1264, side: -8.2, period: 8, phase: 0.37, blue: 0 },
  { ...CLOSE, s: 1309, side: 1.7, up: 7.8, period: 8, phase: 0.71, blue: 1 },
  { ...CLOSE, s: 1312, side: 0.7, up: 6.3, period: 7, phase: 0.2, blue: 1 },
]

// The flap is sampled once into textures (one row per frame, one texel per vertex), as for the
// seagulls, so all butterflies are one draw however many there are.
function bakeFlap(root, clip) {
  const parts = ['Body', 'WingsRear', 'WingsFront'].map((name) => {
    const mesh = root.getObjectByName(`Orange${name}`)
    const track = clip.tracks.find((t) => t.name === `Orange${name}.morphTargetInfluences`)
    return { geometry: mesh.geometry, weights: track.createInterpolant() }
  })
  const vertices = parts.reduce((n, p) => n + p.geometry.attributes.position.count, 0)
  const frames = Math.round(clip.duration * FPS)
  const bake = { position: new Uint16Array(vertices * frames * 4), normal: new Uint16Array(vertices * frames * 4) }
  const rest = new Float32Array(vertices * 3)
  const uvs = new Float32Array(vertices * 2)
  const ids = new Float32Array(vertices).map((_, i) => i)
  const indices = []
  const half = THREE.DataUtils.toHalfFloat
  const v = new THREE.Vector3()
  const move = new THREE.Vector3()
  let base = 0
  for (const { geometry, weights } of parts) {
    const { position, uv } = geometry.attributes
    for (let i = 0; i < geometry.index.count; i++) indices.push(geometry.index.getX(i) + base)
    for (let i = 0; i < position.count; i++) {
      v.fromBufferAttribute(position, i).toArray(rest, (base + i) * 3)
      uvs[(base + i) * 2] = uv.getX(i)
      uvs[(base + i) * 2 + 1] = uv.getY(i)
    }
    for (let f = 0; f < frames; f++) {
      const w = weights.evaluate((f / frames) * clip.duration)
      for (const kind of ['position', 'normal']) {
        for (let i = 0; i < position.count; i++) {
          v.fromBufferAttribute(geometry.attributes[kind], i)
          geometry.morphAttributes[kind].forEach((target, k) => v.addScaledVector(move.fromBufferAttribute(target, i), w[k]))
          if (kind === 'normal') v.normalize()
          const o = (f * vertices + base + i) * 4
          bake[kind][o] = half(v.x)
          bake[kind][o + 1] = half(v.y)
          bake[kind][o + 2] = half(v.z)
        }
      }
    }
    base += position.count
  }
  const dataTexture = (data) => {
    const tex = new THREE.DataTexture(data, vertices, frames, THREE.RGBAFormat, THREE.HalfFloatType)
    tex.needsUpdate = true
    return tex
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setIndex(indices)
  geometry.setAttribute('position', new THREE.BufferAttribute(rest, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geometry.setAttribute('flapVertex', new THREE.BufferAttribute(ids, 1))
  return { geometry, frames, positions: dataTexture(bake.position), normals: dataTexture(bake.normal) }
}

// positionNode replaces the instanced position, so the instance matrix is applied here.
function butterflyMaterial(baked, flap, orange, blue) {
  const frame = fract(flap.add(attribute('flapPhase', 'float'))).mul(baked.frames)
  const f0 = floor(frame)
  const f1 = mod(f0.add(1), float(baked.frames))
  const sample = (tex, f) => textureLoad(tex, ivec2(int(attribute('flapVertex', 'float')), int(f))).xyz
  const animated = (tex) => mix(sample(tex, f0), sample(tex, f1), fract(frame))
  const matrix = referenceAttribute('instanceMatrix', 'mat4')
  // The wings are closed shells, so back faces never show.
  const material = new THREE.MeshStandardNodeMaterial({ roughness: 0.6, metalness: 0 })
  material.name = 'Butterfly'
  material.colorNode = mix(texture(orange), texture(blue), varying(attribute('butterflyBlue', 'float')))
  material.positionNode = matrix.mul(vec4(animated(baked.positions), 1)).xyz
  material.normalNode = transformNormalToView(varying(transformNormal(animated(baked.normals), matrix))).normalize()
  return material
}

export async function createButterflies(scene) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const clip = gltf.animations[0]
  const baked = bakeFlap(gltf.scene, clip)
  const map = (color) => gltf.scene.getObjectByName(`${color}Body`).material.map
  const perInstance = (key) => new THREE.InstancedBufferAttribute(new Float32Array(SPOTS.map((p) => p[key])), 1)
  baked.geometry.setAttribute('flapPhase', perInstance('phase'))
  baked.geometry.setAttribute('butterflyBlue', perInstance('blue'))

  const flap = uniform(0)
  const mesh = new THREE.InstancedMesh(baked.geometry, butterflyMaterial(baked, flap, map('Orange'), map('Blue')), SPOTS.length)
  mesh.name = 'Butterflies'
  mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage)
  mesh.castShadow = false
  mesh.receiveShadow = true

  const paths = SPOTS.map((spot) => {
    const road = pointAtS(spot.s)
    const x = road.x + road.fz * spot.side
    const z = road.z - road.fx * spot.side
    // Above the highest ground under the path, so none dips into a slope.
    let ground = -Infinity
    for (const a of [-1, 0, 1]) {
      for (const c of [-1, 0, 1]) {
        const along = a * spot.along
        const across = c * spot.across
        ground = Math.max(ground, terrainHeight(x + road.fx * along + road.fz * across, z + road.fz * along - road.fx * across))
      }
    }
    return { ...spot, x, y: ground + spot.up, z, fx: road.fx, fz: road.fz }
  })
  // One fixed sphere round all the paths, so it is never worked out again.
  const bounds = new THREE.Box3()
  for (const p of paths) bounds.expandByPoint(new THREE.Vector3(p.x, p.y, p.z))
  mesh.boundingSphere = bounds.getBoundingSphere(new THREE.Sphere())
  mesh.boundingSphere.radius += 6

  const dummy = new THREE.Object3D()
  dummy.rotation.order = 'YXZ'
  dummy.scale.setScalar(WINGSPAN)
  let clock = 0
  function place() {
    flap.value = (clock * FLAP_SPEED / clip.duration) % 1
    for (let i = 0; i < paths.length; i++) {
      const p = paths[i]
      const rate = (Math.PI * 2) / p.period
      const a = clock * rate + p.phase * Math.PI * 2
      const along = Math.sin(a) * p.along
      const across = Math.sin(a * 2) * p.across
      // Speed and pull along and across, for where he points and how he leans.
      const va = Math.cos(a) * p.along * rate
      const vc = Math.cos(a * 2) * 2 * p.across * rate
      const pa = -along * rate * rate
      const pc = -across * 4 * rate * rate
      const speed = Math.hypot(va, vc)
      const climb = (Math.cos(a * 3) * 1.2 + Math.cos(a) * p.dive) * rate
      dummy.position.set(
        p.x + p.fx * along + p.fz * across,
        p.y + Math.sin(a * 3) * 0.4 + Math.sin(a) * p.dive + Math.sin((clock * BOB_SPEED + p.phase) * Math.PI * 2) * BOB,
        p.z + p.fz * along - p.fx * across,
      )
      // The nose is +Z and the left wing +X; a left turn drops the left wing.
      const left = (vc * pa - va * pc) / speed * -1
      dummy.rotation.set(
        -NOSE_UP - Math.atan2(climb, speed),
        Math.atan2(p.fx * va + p.fz * vc, p.fz * va - p.fx * vc),
        -Math.max(-MAX_BANK, Math.min(MAX_BANK, left / 9.81 * 2)),
      )
      dummy.updateMatrix()
      mesh.setMatrixAt(i, dummy.matrix)
    }
    mesh.instanceMatrix.needsUpdate = true
  }
  place()
  scene.add(mesh)

  return {
    mesh,
    paths,
    update(dt) {
      if (dt === 0) return
      clock += dt
      place()
    },
  }
}

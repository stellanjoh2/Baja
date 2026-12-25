import * as THREE from 'three/webgpu'
import { attribute, float, floor, fract, int, ivec2, mix, mod, referenceAttribute, textureLoad, transformNormal, transformNormalToView, uniform, varying, vec4 } from 'three/tsl'
import { GLTFLoader } from './loaders.js'
import { foodTruckSpots } from './foodTruck.js'
import { HEIGHT as TOWER_HEIGHT, SPOT as TOWER } from './lighthouse.js'
import { outputFor } from './slowmoAudio.js'
import { terrainHeight, WATER_LEVEL } from './track.js'
import { SPOT as YACHT, YAW as YACHT_YAW } from './yacht.js'
import { assetUrl } from './assetUrl.js'

const MODEL_URL = '/models/seagulls_animated.glb'
const SOUND_URL = '/sounds/510917__lydmakeren__seagulls_short.opus'
const FPS = 30
// Lighthouse, yacht and east flocks sit 60–80 m off the road, so this reaches
// farther than the crowd. Full volume once you're under a flock.
const HEAR_DIST = 150
const FULL_DIST = 28
// Sparse cries. Squared so a pass swells, then drops out on the open lap.
const GULL_LEVEL = 0.5
// One take, then silence three times its length, so cries come a quarter as often as a loop.
const CRY_REST = 3
// The baked flock is ~10 m tall. Drawn smaller so the birds read at a distance.
const FLOCK_SCALE = 0.75
// From the tower top to the middle of the flock, which leaves about 4 m of air under the birds.
const ABOVE_LAMP = 8
// Beside the hull, about level with the superstructure. The mast tops out near 23 m.
const BESIDE_YACHT = 18
// Starboard, the side that faces the beach. The beam is ~14 m, so this clears the hull.
const YACHT_SIDE = 24
// Air between the roof and the bottom of the flock. The flock is placed on its center.
const ABOVE_TRUCK = 4
const FLOCK_HALF = 5 * FLOCK_SCALE

// Skinned meshes can't be instanced, so the flap is sampled once into textures
// (one row per frame, one texel per vertex) and every cluster is one instance.
function bakeFlock(root, clip) {
  const meshes = []
  root.traverse((o) => {
    if (o.isSkinnedMesh) meshes.push(o)
  })
  let vertexCount = 0
  let indexCount = 0
  for (const mesh of meshes) {
    vertexCount += mesh.geometry.attributes.position.count
    indexCount += mesh.geometry.index.count
  }
  const frames = Math.max(1, Math.round(clip.duration * FPS))
  const mixer = new THREE.AnimationMixer(root)
  mixer.clipAction(clip).reset().play()

  const posData = new Float32Array(vertexCount * frames * 4)
  const nrmData = new Float32Array(vertexCount * frames * 4)
  const positions = new Float32Array(vertexCount * 3)
  const uvs = new Float32Array(vertexCount * 2)
  const vids = new Float32Array(vertexCount)
  const indices = new Uint16Array(indexCount)

  let v0 = 0
  let i0 = 0
  for (const mesh of meshes) {
    const geo = mesh.geometry
    const count = geo.attributes.position.count
    // The GLB interleaves its vertex data, so uv.array is the whole strided buffer: read through the accessor.
    const uv = geo.attributes.uv
    for (let v = 0; v < count; v++) {
      uvs[(v0 + v) * 2] = uv.getX(v)
      uvs[(v0 + v) * 2 + 1] = uv.getY(v)
    }
    for (let v = 0; v < count; v++) vids[v0 + v] = v0 + v
    for (let i = 0; i < geo.index.count; i++) indices[i0 + i] = geo.index.getX(i) + v0
    v0 += count
    i0 += geo.index.count
  }

  const blend = new THREE.Matrix4()
  const skin = new THREE.Matrix4()
  const post = new THREE.Matrix4()
  const p = new THREE.Vector3()
  const n = new THREE.Vector3()
  for (let f = 0; f < frames; f++) {
    mixer.setTime((f / frames) * clip.duration)
    root.updateMatrixWorld(true)
    let base = 0
    for (const mesh of meshes) {
      const { bones, boneInverses } = mesh.skeleton
      const boneMats = bones.map((bone, i) => new THREE.Matrix4().multiplyMatrices(bone.matrixWorld, boneInverses[i]))
      post.multiplyMatrices(mesh.matrixWorld, mesh.bindMatrixInverse)
      const geo = mesh.geometry
      const { position, normal, skinIndex, skinWeight } = geo.attributes
      for (let v = 0; v < position.count; v++) {
        const e = blend.elements
        e.fill(0)
        for (let k = 0; k < 4; k++) {
          const w = skinWeight.getComponent(v, k)
          if (w === 0) continue
          const m = boneMats[skinIndex.getComponent(v, k)].elements
          for (let c = 0; c < 16; c++) e[c] += m[c] * w
        }
        skin.multiplyMatrices(post, blend).multiply(mesh.bindMatrix)
        p.fromBufferAttribute(position, v).applyMatrix4(skin)
        n.fromBufferAttribute(normal, v).transformDirection(skin)
        const o = (f * vertexCount + base + v) * 4
        posData[o] = p.x
        posData[o + 1] = p.y
        posData[o + 2] = p.z
        nrmData[o] = n.x
        nrmData[o + 1] = n.y
        nrmData[o + 2] = n.z
      }
      base += position.count
    }
  }

  // Spin and place the flock around its rest center, not the model's origin.
  const min = [Infinity, Infinity, Infinity]
  const max = [-Infinity, -Infinity, -Infinity]
  for (let v = 0; v < vertexCount; v++) {
    const o = v * 4
    for (let c = 0; c < 3; c++) {
      min[c] = Math.min(min[c], posData[o + c])
      max[c] = Math.max(max[c], posData[o + c])
    }
  }
  const pivot = min.map((v, c) => (v + max[c]) * 0.5)
  const box = new THREE.Box3()
  const point = new THREE.Vector3()
  for (let i = 0; i < vertexCount * frames; i++) {
    const o = i * 4
    for (let c = 0; c < 3; c++) posData[o + c] -= pivot[c]
    point.set(posData[o], posData[o + 1], posData[o + 2])
    box.expandByPoint(point)
  }
  for (let v = 0; v < vertexCount; v++) positions.set(posData.subarray(v * 4, v * 4 + 3), v * 3)

  const dataTexture = (data) => {
    const tex = new THREE.DataTexture(data, vertexCount, frames, THREE.RGBAFormat, THREE.FloatType)
    tex.needsUpdate = true
    return tex
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geometry.setAttribute('gullVertex', new THREE.BufferAttribute(vids, 1))
  geometry.boundingBox = box
  geometry.boundingSphere = box.getBoundingSphere(new THREE.Sphere())
  return { geometry, frames, duration: clip.duration, positions: dataTexture(posData), normals: dataTexture(nrmData), map: meshes[0].material.map }
}

// positionNode replaces the instanced position, so the instance matrix is applied here.
function flockMaterial(baked, time) {
  const phase = attribute('gullPhase', 'float')
  const frame = time.add(phase).mul(FPS)
  const f0 = mod(floor(frame), float(baked.frames))
  const f1 = mod(f0.add(1), float(baked.frames))
  const between = fract(frame)
  const vid = attribute('gullVertex', 'float')
  const sample = (tex, f) => textureLoad(tex, ivec2(int(vid), int(f))).xyz
  const animated = (tex) => mix(sample(tex, f0), sample(tex, f1), between)
  const matrix = referenceAttribute('instanceMatrix', 'mat4')

  const material = new THREE.MeshStandardNodeMaterial({
    map: baked.map,
    roughness: 1,
    metalness: 0,
    side: THREE.DoubleSide,
  })
  material.positionNode = matrix.mul(vec4(animated(baked.positions), 1)).xyz
  material.normalNode = transformNormalToView(varying(transformNormal(animated(baked.normals), matrix))).normalize()
  return material
}

function overWater(x, z, alt) {
  return Math.max(terrainHeight(x, z), WATER_LEVEL) + alt
}

function clusters() {
  const rx = Math.cos(YACHT_YAW)
  const rz = -Math.sin(YACHT_YAW)
  const yachtX = YACHT.x + rx * YACHT_SIDE
  const yachtZ = YACHT.z + rz * YACHT_SIDE
  const overTrucks = foodTruckSpots().map((t, i) => ({
    x: t.x,
    y: t.roof + FLOCK_HALF + ABOVE_TRUCK,
    z: t.z,
    yaw: t.yaw,
    phase: 2.2 + i * 0.8,
  }))
  return [
    { x: TOWER.x, y: terrainHeight(TOWER.x, TOWER.z) + TOWER_HEIGHT + ABOVE_LAMP, z: TOWER.z, yaw: 0.8, phase: 0 },
    { x: yachtX, y: WATER_LEVEL + BESIDE_YACHT, z: yachtZ, yaw: YACHT_YAW, phase: 1.4 },
    ...overTrucks,
    // West of the bridge, over open water.
    { x: -176, y: overWater(-176, -36, 18), z: -36, yaw: -1.2, phase: 0.6 },
    // East of the lighthouse point.
    { x: 238, y: overWater(238, 24, 16), z: 24, yaw: -0.5, phase: 3.0 },
  ]
}

function createGullAudio(spots) {
  let ctx = null
  let gain = null
  let raw = null
  let failed = false
  let starting = null
  fetch(assetUrl(SOUND_URL))
    .then((res) => (res.ok ? res.arrayBuffer() : null))
    .then((data) => {
      raw = data
      if (!data) failed = true
    })
    .catch(() => {
      failed = true
    })

  async function start() {
    if (failed || gain || !raw) return
    const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!Ctor) {
      failed = true
      return
    }
    try {
      if (!ctx) ctx = new Ctor()
      const buffer = await ctx.decodeAudioData(raw.slice(0))
      gain = ctx.createGain()
      gain.gain.value = 0
      gain.connect(outputFor(ctx, 'world'))
      const restMs = buffer.duration * CRY_REST * 1000
      const play = () => {
        if (!gain || !ctx) return
        const source = ctx.createBufferSource()
        source.buffer = buffer
        source.connect(gain)
        source.onended = () => {
          window.setTimeout(play, restMs)
        }
        source.start()
      }
      play()
    } catch (err) {
      try {
        ctx?.close()
      } catch (closeErr) {}
      ctx = null
      gain = null
      failed = true
    }
  }

  return {
    resume() {
      if (failed) return
      if (!starting) starting = start().finally(() => { starting = null })
      if (ctx?.state === 'suspended') ctx.resume().catch(() => {})
    },
    update(listenX, listenZ, silent) {
      if (!gain || !ctx) return
      let level = 0
      if (!silent && Number.isFinite(listenX) && Number.isFinite(listenZ)) {
        let nearest = Infinity
        for (let i = 0; i < spots.length; i++) {
          const d = Math.hypot(spots[i].x - listenX, spots[i].z - listenZ)
          if (d < nearest) nearest = d
        }
        if (nearest < HEAR_DIST) {
          const fade = Math.min(1, Math.max(0, (HEAR_DIST - nearest) / (HEAR_DIST - FULL_DIST)))
          level = GULL_LEVEL * fade * fade
        }
      }
      try {
        gain.gain.setTargetAtTime(level, ctx.currentTime, 0.22)
      } catch (err) {}
    },
  }
}

export async function createSeagulls(scene) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const clip = gltf.animations[0]
  if (!clip) throw new Error('seagulls_animated.glb has no animation')
  const baked = bakeFlock(gltf.scene, clip)
  const spots = clusters()
  const phases = new Float32Array(spots.length)
  for (let i = 0; i < spots.length; i++) phases[i] = spots[i].phase
  baked.geometry.setAttribute('gullPhase', new THREE.InstancedBufferAttribute(phases, 1))

  const time = uniform(0)
  const mesh = new THREE.InstancedMesh(baked.geometry, flockMaterial(baked, time), spots.length)
  mesh.name = 'Seagulls'
  mesh.castShadow = false
  mesh.receiveShadow = false
  const dummy = new THREE.Object3D()
  for (let i = 0; i < spots.length; i++) {
    const spot = spots[i]
    dummy.position.set(spot.x, spot.y, spot.z)
    dummy.rotation.set(0, spot.yaw, 0)
    dummy.scale.setScalar(FLOCK_SCALE)
    dummy.updateMatrix()
    mesh.setMatrixAt(i, dummy.matrix)
  }
  mesh.instanceMatrix.needsUpdate = true
  mesh.computeBoundingSphere()
  scene.add(mesh)

  const audio = createGullAudio(spots)
  let clock = 0
  return {
    resume() {
      audio.resume()
    },
    show(on) {
      mesh.visible = on
    },
    update(dt, hear) {
      clock = (clock + dt) % baked.duration
      time.value = clock
      audio.update(hear?.listenX, hear?.listenZ, hear?.silent)
    },
  }
}

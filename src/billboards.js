import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { pointAtS, terrainHeight, TRACK_LENGTH } from './track.js'
import { WORLD_GROUPS } from './vehicle.js'
import { mergeProp } from './mergeProp.js'
import { assetUrl } from './assetUrl.js'

// scripts/billboard_blender.py: lattice column on the origin, ground at y = 0, art
// facing local +Z. 'Billboard_Art' carries UVs 0..1 over the 16:9 face.
const MODEL_URL = '/models/billboard.glb'
// Art is always 720p: center-cropped to 16:9 and scaled to 1280x720 from the
// textures/ originals, never stretched. A .jpg/.png is a printed sign; a .mp4 or
// .webm (muted, looping, H.264 1280x720) plays as an LED screen.
// Each sign: a shoulder spot (s meters, side +1 right of travel, lateral meters),
// an optional nudge along the way the face points (forward meters) and the art. All picked on near-flat dirt past the reset line, with a clear
// line of sight from the approach.
const SIGNS = [
  { s: 100, side: 1, lateral: 40, art: '/textures/billboards/billboard_a.jpg' },
  // Left of the far end of the tall bridge, square to the run across it. Placed by hand, as below.
  { x: -124.7, z: 109.35, yaw: 1.645, art: '/textures/billboards/billboard_b.jpg' },
  // At the end of the run south, where the road plunges off the hill to the ocean drive.
  // Placed by hand: the road it was first measured from has moved.
  { x: 31.54, z: 79.89, yaw: 2.645, art: '/textures/billboards/orby-promo.mp4' },
]
// LED screens light themselves a little: enough to read in shade, not to bloom.
const LED_GLOW = 0.35
const VIDEO = /\.(mp4|webm|mov)$/i
// The model is 25% over its Blender size: a 12 x 6.75 m face, bottom 7.9 m up.
const SCALE = 1.25
// The face turns toward the road this far back, so the approach sees it square on.
const AIM_BACK = 70
// Footing corners (column half-size plus the concrete), for the ground sample.
const FOOT = { x: 1.06 * SCALE, z: 0.86 * SCALE }
// Highest corner keeps 0.25 m of concrete lip; the footings run 2 m into the dirt
// below the origin, so the low corners never float.
const SINK = 0.2 * SCALE
// Flora and crowd keep out of this radius.
const CLEAR = 7 * SCALE
// Column only: the panel sits 6 m up.
const COLUMN = { w: 2.1 * SCALE, d: 1.7 * SCALE, h: 6.1 * SCALE }

function spotOf(sign) {
  if (sign.x !== undefined) return sign
  const p = pointAtS(((sign.s % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH)
  const lat = sign.side * sign.lateral
  let x = p.x + p.fz * lat
  let z = p.z - p.fx * lat
  const q = pointAtS((((sign.s - AIM_BACK) % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH)
  const yaw = Math.atan2(q.x - x, q.z - z)
  // Slide along the facing; the aim stays as set from the shoulder spot.
  x += Math.sin(yaw) * (sign.forward ?? 0)
  z += Math.cos(yaw) * (sign.forward ?? 0)
  return { x, z, yaw }
}

// Where they stand, for the helicopter to hop over.
export const BILLBOARD_SPOTS = SIGNS.map(spotOf)

function poseOf(sign) {
  const { x, z, yaw } = spotOf(sign)
  const c = Math.cos(yaw)
  const s = Math.sin(yaw)
  let y = -Infinity
  for (const [ax, az] of [[-1, -1], [1, -1], [-1, 1], [1, 1], [0, 0]]) {
    const lx = ax * FOOT.x
    const lz = az * FOOT.z
    y = Math.max(y, terrainHeight(x + lx * c + lz * s, z - lx * s + lz * c))
  }
  return { x, y: y - SINK, z, yaw }
}

// Flora asks nearBillboard thousands of times; work the poses out once.
let poses = null
function signPoses() {
  if (!poses) poses = SIGNS.map(poseOf)
  return poses
}

export function nearBillboard(x, z, pad = 0) {
  for (const p of signPoses()) {
    if (Math.hypot(x - p.x, z - p.z) < CLEAR + pad) return true
  }
  return false
}

// Muted, so autoplay is allowed; if the browser still holds it, the first input starts it.
function videoTexture(url) {
  const video = document.createElement('video')
  video.src = assetUrl(url)
  video.muted = true
  video.loop = true
  video.playsInline = true
  video.preload = 'auto'
  video.crossOrigin = 'anonymous'
  const start = () => video.play().catch(() => {})
  video.play().catch(() => {
    window.addEventListener('pointerdown', start, { once: true })
    window.addEventListener('keydown', start, { once: true })
  })
  return new THREE.VideoTexture(video)
}

function loadArt(loader, url) {
  return VIDEO.test(url) ? videoTexture(url) : loader.loadAsync(url)
}

// Grate, panel and steel are the same rust texture under three tints. One material, with each
// part's tint as its vertex color (color × map × tint is the same product), so mergeProp joins them.
const RUST = ['Billboard_Grate', 'Billboard_Panel', 'Billboard_Steel']

function shareRust(source) {
  const parts = RUST.map((name) => source.getObjectByName(name))
  if (parts.some((o) => !o?.isMesh || !o.material.map)) return
  const base = parts[2].material
  if (parts.some((o) => o.material.map.source !== base.map.source || o.material.side !== base.side
    || o.material.roughness !== base.roughness || o.material.metalness !== base.metalness)) return
  const rust = base.clone()
  rust.color.set(0xffffff)
  rust.vertexColors = true
  for (const o of parts) {
    const { r, g, b } = o.material.color
    const count = o.geometry.attributes.position.count
    const tint = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) tint.set([r, g, b], i * 3)
    o.geometry.setAttribute('color', new THREE.BufferAttribute(tint, 3))
    o.material = rust
  }
}

export async function createBillboards(scene, world, RAPIER) {
  const loader = new THREE.TextureLoader()
  const [gltf, ...arts] = await Promise.all([
    new GLTFLoader().loadAsync(MODEL_URL),
    ...SIGNS.map((sign) => loadArt(loader, sign.art)),
  ])
  shareRust(gltf.scene)
  const group = new THREE.Group()
  group.name = 'Billboards'
  SIGNS.forEach((sign, i) => {
    const root = gltf.scene.clone(true)
    const map = arts[i]
    map.colorSpace = THREE.SRGBColorSpace
    // glTF UVs, top-left origin.
    map.flipY = false
    map.anisotropy = 8
    const led = map.isVideoTexture
    root.traverse((o) => {
      if (!o.isMesh) return
      o.castShadow = true
      o.receiveShadow = true
      if (o.name === 'Billboard_Art') {
        // Own material per sign so the art can differ.
        o.material = o.material.clone()
        o.material.map = map
        o.material.color.set(0xffffff)
        if (led) {
          o.material.emissive.set(0xffffff)
          o.material.emissiveMap = map
          o.material.emissiveIntensity = LED_GLOW
          // Screen glass, a touch glossier than printed vinyl.
          o.material.roughness = 0.4
        }
        o.material.needsUpdate = true
      }
    })
    // After the art is on: until then that panel looks like plain paint and would merge into it.
    mergeProp(root)
    const p = signPoses()[i]
    root.name = `Billboard_${i}`
    root.userData.placeable = true
    root.position.set(p.x, p.y, p.z)
    root.rotation.y = p.yaw
    root.scale.setScalar(SCALE)
    group.add(root)

    const q = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), p.yaw)
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(COLUMN.w / 2, COLUMN.h / 2, COLUMN.d / 2)
        .setCollisionGroups(WORLD_GROUPS)
        .setFriction(0.8)
        .setTranslation(p.x, p.y + COLUMN.h / 2 - 0.5, p.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
      body,
    )
  })
  scene.add(group)
  return group
}

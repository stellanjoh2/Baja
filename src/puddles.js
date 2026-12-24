// Puddles on the asphalt of the ocean drive, where the waves come over (surf.js). Add one to PUDDLES to put it elsewhere
// on that stretch. The road is level there, so one mirrored picture of the trucks, the palms and the sky serves
// them all. It is drawn at half size, and only while a puddle is in view and near.
// What the trucks do to them is in puddleSplash.js. The wheels do not feel them.
import * as THREE from 'three/webgpu'
import {
  cameraPosition, cameraViewMatrix, dot, float, Fn, length, max, mix, normalize, positionWorld, reflect, screenUV,
  Loop, luminance, smoothstep, texture, uniform, uniformArray, uv, vec2, vec3,
} from 'three/tsl'
import { aoVeil } from './aoMarks.js'
import { loadTexture } from './loaders.js'
import { groundFace, nearestOnTrack, pointAtS } from './track.js'

// s: meters along the lap. side: meters from the middle of the road, + towards the sea. long, wide: half its size (m),
// before the edge is broken up.
export const PUDDLES = [
  { s: 700.5, side: -2.6, long: 2.6, wide: 1.2 },
  { s: 706.5, side: 2.7, long: 3.4, wide: 1.5 },
  { s: 712.5, side: -1.2, long: 1.5, wide: 0.8 },
  { s: 718.5, side: 1.7, long: 4.4, wide: 2.1 },
  { s: 724.5, side: -3, long: 2.3, wide: 1.1 },
  { s: 729.5, side: 3.2, long: 2.6, wide: 1.2 },
  { s: 736, side: -0.9, long: 4.2, wide: 1.9 },
  { s: 742.5, side: 3, long: 2.6, wide: 1.3 },
  { s: 748.5, side: -2.5, long: 2.4, wide: 1.1 },
  { s: 753.5, side: 1.5, long: 3.7, wide: 1.8 },
  { s: 760, side: -1.8, long: 2, wide: 1 },
]
// The part of the road the water map covers.
const FROM = 694
const TO = 766
const HALF = 5.6
const TEXELS = 14 // per meter
const CELL = 0.25 // of the mesh, m
const LIFT = 0.015
// The map holds how deep the water stands: 0 is its edge, below that is damp road. DAMP is where the damp ends.
const DAMP = -0.42
// Height of the mirror: the level stretch of the road.
const LEVEL = 3.1
// The puddles are gone at this distance (m), and start to go at the first.
const FADE = [85, 115]
// Drawn in the mirror. Lights are too, or everything in it is black.
export const MIRROR_LAYER = 5
const MIRROR_SCALE = 0.5
// What stands within this of the drive (m) can show in a puddle.
const NEAR = 75
// These move about, or are far but large.
const ALWAYS = ['RaceHelicopter', 'Balloons', 'Vistas', 'CruiseShip']
const NEVER = ['Seabed', 'WaterImpact', 'grass', 'Skidmarks', 'WetTracks', 'PuddleSpray', 'Puddles', 'Surf']

// Rings the wheels leave on the water: how many at once, m/s outwards, and seconds they last.
const RINGS = 14
const RING_SPEED = 1.7
const RING_LIFE = 1.8

const ease = (t) => t * t * (3 - 2 * t)
const hash = (i, j) => {
  const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453
  return s - Math.floor(s)
}
function noise(x, y) {
  const i = Math.floor(x)
  const j = Math.floor(y)
  const u = ease(x - i)
  const v = ease(y - j)
  const a = hash(i, j) + (hash(i + 1, j) - hash(i, j)) * u
  const b = hash(i, j + 1) + (hash(i + 1, j + 1) - hash(i, j + 1)) * u
  return a + (b - a) * v
}

// How deep the water stands at a spot, about -1 to 1. Bays and tongues come from the noise, not from the ovals.
export function waterDepth(s, side) {
  const lobes = (noise(s * 0.75, side * 1.05) - 0.5) * 1.15 + (noise(s * 1.9 + 40, side * 2.3) - 0.5) * 0.5
    + (noise(s * 5.1, side * 5.9 + 17) - 0.5) * 0.16
  let depth = -1
  for (const p of PUDDLES) {
    const r = Math.hypot((s - p.s) / p.long, (side - p.side) / p.wide)
    if (r < 2.2) depth = Math.max(depth, (1 - r) * 0.8 + lobes * Math.min(1, Math.max(0, 2.2 - r)))
  }
  return Math.max(-1, Math.min(1, depth))
}

const bounds = new THREE.Box2()
for (let s = FROM; s <= TO; s += 4) {
  const p = pointAtS(s)
  bounds.expandByPoint(new THREE.Vector2(p.x, p.z))
}
bounds.expandByScalar(HALF + 2)

// The same at a point in the world, and -1 anywhere away from the puddles. Water is above 0.
export function waterAt(x, z) {
  if (x < bounds.min.x || x > bounds.max.x || z < bounds.min.y || z > bounds.max.y) return -1
  const q = nearestOnTrack(x, z)
  return q.s < FROM || q.s > TO || q.dist > HALF ? -1 : waterDepth(q.s, q.lateral)
}

// Red: the depth. Green and blue: which way it slopes, along and across, for the curl of the water at its rim.
function depthMap() {
  const w = Math.round((TO - FROM) * TEXELS)
  const h = Math.round(HALF * 2 * TEXELS)
  const depth = new Float32Array(w * h)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) depth[y * w + x] = waterDepth(FROM + (x + 0.5) / TEXELS, (y + 0.5) / TEXELS - HALF)
  }
  const data = new Uint8Array(w * h * 4)
  const byte = (v) => Math.round(Math.max(0, Math.min(1, v * 0.5 + 0.5)) * 255)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const at = (i, j) => depth[Math.max(0, Math.min(h - 1, y + j)) * w + Math.max(0, Math.min(w - 1, x + i))]
      const n = (y * w + x) * 4
      data[n] = byte(at(0, 0))
      data[n + 1] = byte((at(1, 0) - at(-1, 0)) * TEXELS * 0.25)
      data[n + 2] = byte((at(0, 1) - at(0, -1)) * TEXELS * 0.25)
      data[n + 3] = 255
    }
  }
  const map = new THREE.DataTexture(data, w, h)
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.anisotropy = 8
  map.needsUpdate = true
  return map
}

// Lies on the drawn ground, and only where there is water or damp.
function puddleGeometry() {
  const cols = Math.round((TO - FROM) / CELL)
  const rows = Math.round((HALF * 2) / CELL)
  const position = []
  const at = []
  const index = []
  const made = new Map()
  const corner = (i, j) => {
    const key = i * (rows + 1) + j
    if (made.has(key)) return made.get(key)
    const s = FROM + i * CELL
    const side = j * CELL - HALF
    const p = pointAtS(s)
    const x = p.x + p.fz * side
    const z = p.z - p.fx * side
    const n = position.length / 3
    position.push(x, (groundFace(x, z)?.y ?? LEVEL) + LIFT, z)
    at.push(i / cols, j / rows)
    made.set(key, n)
    return n
  }
  const wet = (i, j) => {
    for (const u of [0, 0.5, 1]) for (const v of [0, 0.5, 1]) {
      if (waterDepth(FROM + (i + u) * CELL, (j + v) * CELL - HALF) > DAMP - 0.15) return true
    }
    return false
  }
  for (let i = 0; i < cols; i++) {
    for (let j = 0; j < rows; j++) {
      if (!wet(i, j)) continue
      const [a, b, c, d] = [corner(i, j), corner(i + 1, j), corner(i, j + 1), corner(i + 1, j + 1)]
      index.push(a, b, c, c, b, d)
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(at, 2))
  geometry.setIndex(index)
  return geometry
}

function puddleMaterial({ picture, mirrored, time, rings, sunDir, sunColor, skyAt }) {
  const material = aoVeil(new THREE.MeshBasicNodeMaterial({
    transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true,
    polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -8,
  }))
  const ripples = loadTexture('/textures/water/waternormals.ktx2')
  ripples.wrapS = ripples.wrapT = THREE.RepeatWrapping
  const world = positionWorld.xz
  const map = texture(depthMap(), uv())
  // The stones of the asphalt stand out of the shallowest water, so the edge is grainy up close.
  const grain = texture(ripples, world.mul(1.7)).r.sub(0.5).add(texture(ripples, world.yx.mul(0.63)).g.sub(0.5))
  const depth = map.r.mul(2).sub(1).add(grain.mul(0.07))
  const water = smoothstep(0, 0.035, depth)
  const damp = smoothstep(DAMP, -0.06, depth.add(grain.mul(0.2)))

  const toEye = cameraPosition.sub(positionWorld)
  const away = length(toEye)
  const eye = toEye.div(away)
  // A breath of wind, and the water curling up to its rim.
  const breeze = texture(ripples, world.div(2.7).add(time.mul(vec2(0.021, 0.013)))).xy
    .add(texture(ripples, world.div(1.9).sub(time.mul(vec2(0.017, 0.024)))).xy).sub(1)
  const rim = smoothstep(0, 0.16, depth).oneMinus()
  // The map runs along the road, which heads down world -x here; its other axis is world z.
  const curl = map.gb.mul(2).sub(1).mul(vec2(-1, 1)).mul(rim)
  // Each ring: where it started (x, z), when, and how strong.
  const stirred = Fn(() => {
    const sum = vec2(0).toVar()
    Loop(RINGS, ({ i }) => {
      const ring = rings.element(i)
      const age = time.sub(ring.z)
      const from = world.sub(ring.xy).toVar()
      const far = max(length(from), 0.05).toVar()
      const off = far.sub(age.mul(RING_SPEED)).toVar()
      const wave = off.mul(15).sin().mul(off.mul(off).mul(-5).exp())
      sum.addAssign(from.div(far).mul(wave).mul(ring.w).mul(smoothstep(0, RING_LIFE, age).oneMinus()))
    })
    return sum
  })().toVar()
  const tilt = breeze.mul(0.022).add(curl.mul(0.16)).add(stirred.mul(0.09))
  const normal = normalize(vec3(tilt.x, 1, tilt.y))
  const bounced = reflect(eye.negate(), normal)

  // The same tilt on screen, so the picture bends with the water.
  const right = vec2(cameraViewMatrix[0].x, cameraViewMatrix[2].x)
  const shift = vec2(dot(tilt, right), dot(tilt, vec2(right.y.negate(), right.x)))
  const seen = vec2(screenUV.x.oneMinus(), screenUV.y).add(shift.mul(vec2(0.35, 0.6)))
  const sky = skyAt(normalize(vec3(bounced.x, max(bounced.y, 0.03), bounced.z)))
  const shown = texture(picture, seen.clamp(0.002, 0.998)).rgb
  const reflection = mix(sky, shown, mirrored)
  // No sun in the water where a hill or a truck stands in front of it.
  const open = mix(float(1), smoothstep(0.35, 0.9, luminance(shown)), mirrored)

  // More of a mirror than real water seen from above, or the chase camera would mostly see wet road.
  const facing = max(dot(eye, normal), 0)
  const shine = mix(float(0.42), float(0.96), facing.oneMinus().pow(3))
  const toSun = max(dot(bounced, sunDir), 0)
  const glint = sunColor.mul(toSun.pow(1800).mul(8).mul(open).add(toSun.pow(60).mul(0.22)))
  // Wet grains round the water catch the sun, each at its own angle.
  const grit = texture(ripples, world.mul(2.9)).b.mul(texture(ripples, world.yx.mul(4.3)).r)
  const sparkle = sunColor.mul(smoothstep(0.5, 0.72, grit)).mul(toSun.pow(7)).mul(1.4)

  const bed = vec3(0.022, 0.018, 0.016)
  material.colorNode = Fn(() => {
    const wetRoad = bed.add(reflection.mul(0.05)).add(sparkle)
    return mix(wetRoad, mix(bed, reflection, shine).add(glint), water)
  })()
  material.opacityNode = mix(damp.mul(0.62), float(0.97), water).mul(smoothstep(FADE[0], FADE[1], away).oneMinus())
  return material
}

const box = new THREE.Box3()
const ball = new THREE.Sphere()
const closestTo = new THREE.Vector3()

// Tags everything the puddles can show. trucks: the roots of the trucks, which go everywhere.
function tagForMirror(scene, trucks) {
  const ends = [pointAtS(FROM), pointAtS((FROM + TO) / 2), pointAtS(TO)].map((p) => new THREE.Vector3(p.x, LEVEL, p.z))
  const solid = (o) => o.isMesh && ![o.material].flat().some((m) => m.transparent)
  const beside = (o) => {
    if (!o.geometry.attributes.position) return false
    if (o.isInstancedMesh) {
      if (!o.count) return false
      o.computeBoundingSphere()
      ball.copy(o.boundingSphere)
    } else {
      o.geometry.computeBoundingSphere()
      ball.copy(o.geometry.boundingSphere)
    }
    ball.applyMatrix4(o.matrixWorld)
    return ball.center.y + ball.radius > LEVEL + 0.2 && ends.some((p) => ball.distanceToPoint(p) < NEAR)
  }
  const tag = (root, all) => root.traverse((o) => {
    // An empty mask is a mesh that was merged into another: it stays hidden.
    if (o.isLight) o.layers.enable(MIRROR_LAYER)
    else if (o.isMesh && o.layers.isEnabled(0) && (all || (solid(o) && beside(o)))) o.layers.enable(MIRROR_LAYER)
  })
  scene.updateMatrixWorld()
  const trucksToo = new Set(trucks)
  for (const root of scene.children) {
    if (NEVER.includes(root.name) || root.isCamera || root.isWaterMesh) continue
    tag(root, trucksToo.has(root) || ALWAYS.includes(root.name))
  }
}

export function createPuddles(scene, { renderer, sun, sunDir, skyAt }) {
  const time = uniform(0)
  // 1: the mirrored picture. 0: only the sky, which costs next to nothing.
  const mirrored = uniform(1)
  const light = uniform(new THREE.Color(1, 1, 1))
  const stirs = Array.from({ length: RINGS }, () => new THREE.Vector4(0, 0, -99, 0))
  let nextStir = 0
  // The same kind of target as the scene's own pass (grade.js), so both share their shaders.
  const target = new THREE.RenderTarget(16, 16, { type: THREE.HalfFloatType, samples: renderer.samples, depthTexture: new THREE.DepthTexture() })
  target.texture.name = 'PuddleMirror'
  const mesh = new THREE.Mesh(puddleGeometry(), puddleMaterial({
    picture: target.texture, mirrored, time, rings: uniformArray(stirs, 'vec4'), sunDir: uniform(sunDir), sunColor: light, skyAt,
  }))
  mesh.name = 'Puddles'
  mesh.renderOrder = -1.5 // over the skidmarks, under the sea and the spray
  scene.add(mesh)

  // Rough places of the puddles, for telling whether one is in view.
  const spots = PUDDLES.map(({ s, side, long }) => {
    const p = pointAtS(s)
    return new THREE.Sphere(new THREE.Vector3(p.x + p.fz * side, LEVEL, p.z - p.fx * side), long * 1.6)
  })
  const eye = new THREE.PerspectiveCamera()
  eye.layers.set(MIRROR_LAYER)
  eye.matrixAutoUpdate = false
  const frustum = new THREE.Frustum()
  const view = new THREE.Matrix4()
  const [x, y, z] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()]
  const plane = new THREE.Plane()
  const clip = new THREE.Vector4()
  const corner = new THREE.Vector4()
  const size = new THREE.Vector2()

  function inView(camera) {
    frustum.setFromProjectionMatrix(view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse), camera.coordinateSystem)
    return spots.some((spot) => spot.distanceToPoint(camera.position) < FADE[1] && frustum.intersectsSphere(spot))
  }

  // The camera as seen in the road: under it, looking up. Its picture comes out flipped left to right.
  function placeEye(camera) {
    camera.matrixWorld.extractBasis(x, y, z)
    x.set(-x.x, x.y, -x.z)
    y.y = -y.y
    z.y = -z.y
    eye.matrixWorld.makeBasis(x, y, z)
    closestTo.setFromMatrixPosition(camera.matrixWorld)
    eye.matrixWorld.setPosition(closestTo.x, 2 * LEVEL - closestTo.y, closestTo.z)
    eye.matrixWorldAutoUpdate = false
    eye.matrixWorldInverse.copy(eye.matrixWorld).invert()
    eye.near = camera.near
    eye.far = camera.far
    eye.coordinateSystem = camera.coordinateSystem
    const e = eye.projectionMatrix.copy(camera.projectionMatrix).elements
    // Nothing below the road may show, so the near plane is laid along it (Lengyel's oblique clipping).
    plane.setFromNormalAndCoplanarPoint(closestTo.set(0, 1, 0), box.min.set(0, LEVEL - 0.05, 0)).applyMatrix4(eye.matrixWorldInverse)
    clip.set(plane.normal.x, plane.normal.y, plane.normal.z, plane.constant)
    corner.set((Math.sign(clip.x) + e[8]) / e[0], (Math.sign(clip.y) + e[9]) / e[5], -1, (1 + e[10]) / e[14])
    clip.multiplyScalar(1 / clip.dot(corner))
    e[2] = clip.x
    e[6] = clip.y
    e[10] = eye.coordinateSystem === THREE.WebGPUCoordinateSystem ? clip.z : clip.z + 1
    e[14] = clip.w
    eye.projectionMatrixInverse.copy(eye.projectionMatrix).invert()
  }

  function draw(camera) {
    renderer.getDrawingBufferSize(size)
    target.setSize(Math.max(1, Math.round(size.x * MIRROR_SCALE)), Math.max(1, Math.round(size.y * MIRROR_SCALE)))
    placeEye(camera)
    const before = renderer.getRenderTarget()
    // The shadow map from the last frame will do; a second camera would have it drawn again.
    const { autoUpdate } = sun.shadow
    sun.shadow.autoUpdate = false
    renderer.setRenderTarget(target)
    try {
      renderer.render(scene, eye)
    } finally {
      renderer.setRenderTarget(before)
      sun.shadow.autoUpdate = autoUpdate
    }
  }

  return {
    mesh,
    // A wheel in the water at x, z. strength: 0 to 1.
    stir(x, z, strength) {
      stirs[nextStir].set(x, z, time.value, strength)
      nextStir = (nextStir + 1) % RINGS
    },
    tagForMirror: (trucks) => tagForMirror(scene, trucks),
    // Once a frame, when the camera is in its final place and before the scene is drawn.
    // full: the player wants real reflections. dt: scenery time, 0 in a pause.
    update(dt, camera, full) {
      time.value += dt
      light.value.copy(sun.color)
      camera.updateMatrixWorld()
      const seen = inView(camera)
      mesh.visible = seen
      mirrored.value = full ? 1 : 0
      if (seen && full) draw(camera)
    },
    // Builds what the mirror needs behind the loading screen. Call it after a normal frame has been drawn.
    warm(camera) {
      mesh.visible = true
      draw(camera)
    },
  }
}

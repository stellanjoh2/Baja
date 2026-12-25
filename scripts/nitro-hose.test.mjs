// The nitro hose stays outside the one who holds it, all through a pit stop: running, waiting by the pump and plugging it in.
// Poses the real character as crowd.js does and measures from the hose's middle line to every triangle of the body.
// Run: node scripts/nitro-hose.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { createBody } from '../src/bodyPose.js'
import { BAY_FWD, boxPose } from '../src/pit/bays.js'
import { createCrew } from '../src/pit/crew.js'
import { CREW_CLIPS, CREW_SCALE, DOUSE } from '../src/pit/crewMoves.js'
import { WORK } from '../src/pit/pitStop.js'
import { framePoint } from '../src/track.js'

const DT = 1 / 60
const FPS = 30
const HOSE_R = 0.055
// Rings nearest the nozzle, where the hands are.
const GRIP = 0.12

// The model without its pictures, which node cannot read.
async function loadCharacter() {
  const file = readFileSync(new URL('../public/models/lowpoly_toon_characters_free_demo_animations.glb', import.meta.url))
  const size = file.readUInt32LE(12)
  const json = JSON.parse(file.subarray(20, 20 + size))
  delete json.images
  delete json.textures
  delete json.samplers
  json.materials = json.materials.map(({ name }) => ({ name }))
  const bin = file.subarray(28 + size)
  const text = Buffer.from(JSON.stringify(json))
  const head = Buffer.concat([text, Buffer.alloc((4 - (text.length % 4)) % 4, ' ')])
  const out = Buffer.concat([file.subarray(0, 20), head, file.subarray(20 + size, 28 + size), bin])
  out.writeUInt32LE(out.length, 8)
  out.writeUInt32LE(head.length, 12)
  return new GLTFLoader(new THREE.LoadingManager()).parseAsync(out.buffer.slice(out.byteOffset, out.byteOffset + out.length), '')
}
const gltf = await loadCharacter()
const root = gltf.scene
const meshes = []
root.traverse((o) => { if (o.isSkinnedMesh) meshes.push(o) })
const mixer = new THREE.AnimationMixer(root)
const body = createBody(root)
const find = (name) => gltf.animations.find((c) => c.name.split('|').pop().trim() === name)

// The body's triangles at one moment of a clip, in the model's own space.
const baked = new Map()
function shape(name, seconds) {
  const spec = CREW_CLIPS.find((c) => c.name === name)
  const clip = find(spec?.over ?? (spec ? 'Idle' : name))
  const frames = Math.max(1, Math.round((spec?.length ?? clip.duration) * FPS))
  const f = Math.floor(seconds * FPS) % frames
  const key = `${name} ${f}`
  if (baked.has(key)) return baked.get(key)
  mixer.stopAllAction()
  mixer.clipAction(clip).reset().play()
  body.reset()
  mixer.setTime(spec && !spec.over ? 0 : (f / frames) * clip.duration)
  if (spec) body.set(spec.pose(f / FPS))
  root.updateMatrixWorld(true)
  const triangles = []
  for (const mesh of meshes) {
    const { index, attributes: { position, skinIndex, skinWeight } } = mesh.geometry
    mesh.skeleton.update()
    const points = Array.from({ length: position.count }, (_, v) => mesh.applyBoneTransform(v, new THREE.Vector3().fromBufferAttribute(position, v)).applyMatrix4(mesh.matrixWorld))
    const bones = Array.from({ length: position.count }, (_, v) => {
      let k = 0
      for (let j = 1; j < 4; j++) if (skinWeight.getComponent(v, j) > skinWeight.getComponent(v, k)) k = j
      return mesh.skeleton.bones[skinIndex.getComponent(v, k)].name
    })
    for (let i = 0; i < index.count; i += 3) {
      const [a, b, c] = [0, 1, 2].map((k) => index.getX(i + k))
      const triangle = new THREE.Triangle(points[a], points[b], points[c])
      const middle = triangle.getMidpoint(new THREE.Vector3())
      const part = /Hand/.test(bones[a]) ? ' (hands)' : /Foot|Toe|(Left|Right)Leg/.test(bones[a]) ? ' (feet)' : ''
      triangles.push({ triangle, bone: bones[a], part, middle, size: Math.max(...[a, b, c].map((v) => middle.distanceTo(points[v]))) })
    }
  }
  baked.set(key, triangles)
  return triangles
}

const people = BAY_FWD.map((f) => [[-3.6, -25], [3.6, -25], [-2.5, -31.1], [2.5, -31.1], [5.2, -26.25]].map(([df, l]) => {
  const p = framePoint(f + df, l)
  return { x: p.x, y: 0, z: p.z, yaw: 0, face: 0 }
}))
let clock = 0
const api = {
  bays: people,
  hire() {}, release() {},
  act(person, name, speed) { person.playing = { name, from: clock, speed } },
  hold(person, name, seconds) { person.playing = { name, at: seconds } },
  pose(person, x, y, z, yaw) { Object.assign(person, { drawn: [x, y, z, yaw] }) },
}
const rig = (bay) => {
  const pose = boxPose(bay)
  const model = new THREE.Group()
  model.position.set(pose.x, pose.y, pose.z)
  model.rotation.y = pose.yaw
  const wheels = {}
  for (const [name, x, z] of [['FL', 1, 1.45], ['FR', -1, 1.45], ['RL', 1, -1.55], ['RR', -1, -1.55]]) {
    const wheel = new THREE.Object3D()
    wheel.position.set(x, 0.565, z)
    model.add(wheel)
    wheels[name] = { wheel }
  }
  model.updateMatrixWorld(true)
  return { model, wheels }
}

const worst = new Map()
const center = new THREE.Vector3()
const near = new THREE.Vector3()
const toBody = new THREE.Matrix4()
function measure(scene, person, label) {
  const hose = scene.children.filter((o) => o.name === 'PitNitro').find((o) => o.visible)
  if (!hose || !person.playing) return
  const { name, at, from, speed } = person.playing
  const triangles = shape(name, at ?? (clock - from) * speed)
  const [x, y, z, yaw] = person.drawn
  toBody.compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), yaw), new THREE.Vector3().setScalar(CREW_SCALE)).invert()
  const position = hose.geometry.attributes.position
  const rings = position.count / 17
  const length = hose.userData.flow.x
  for (let i = 0; i < rings; i++) {
    // Two opposite points of a ring have its middle between them.
    center.fromBufferAttribute(position, i * 17).add(near.fromBufferAttribute(position, i * 17 + 8)).multiplyScalar(0.5).applyMatrix4(toBody)
    if (Math.hypot(center.x, center.z) > 1) continue
    const left = (1 - i / (rings - 1)) * length
    if (left < GRIP) continue
    for (const { triangle, bone, part, middle, size } of triangles) {
      const key = `${label} ${name}${part}`
      // Too far off to be the closest yet.
      if (worst.has(key) && (middle.distanceTo(center) - size) * CREW_SCALE - HOSE_R >= worst.get(key).far) continue
      const far = triangle.closestPointToPoint(center, near).distanceTo(center) * CREW_SCALE - HOSE_R
      if (!(far >= worst.get(key)?.far)) worst.set(key, { far, bone, left, at: center.toArray().map((v) => v.toFixed(2)).join(' '), t: clock })
    }
  }
}

for (const fire of [true, false]) {
  const scene = new THREE.Scene()
  const wheel = { geometry: new THREE.CylinderGeometry(0.54, 0.54, 0.3).rotateZ(Math.PI / 2), material: new THREE.MeshBasicMaterial(), scale: 1.05 }
  const crew = createCrew(api, scene, wheel)
  const bay = 3
  const person = people[bay][4]
  const label = fire ? 'fire' : 'no fire'
  let step = 0
  const run = (seconds, each = () => {}) => {
    for (let t = 0; t < seconds; t += DT) {
      each()
      crew.update(DT)
      clock += DT
      if (step++ % 2 === 0) measure(scene, person, label)
    }
  }
  run(2, () => crew.ready(bay, fire))
  crew.work(bay, rig(bay), fire ? 0 : DOUSE)
  run(WORK - (fire ? 0 : DOUSE))
  crew.done(bay)
  run(5)
}
for (const [key, { far, bone, left, at, t }] of worst) console.log(`${key}: ${(far * 100).toFixed(1)} cm from ${bone}, ${left.toFixed(2)} m from the nozzle, at ${at}, ${t.toFixed(2)} s`)
// Hands and feet may touch it. On the run feet and shins go through it, when they step over the hose on the ground.
for (const [key, { far }] of worst) {
  if (key.includes('Bring') && key.endsWith('(feet)')) continue
  assert.ok(far > (key.endsWith(')') ? -0.02 : 0), `${key}: the hose is in the body`)
}
for (const name of ['Bring', 'WaitNozzle', 'Plug']) assert.ok(worst.has(`fire ${name}`), name)
console.log('nitro hose ok')

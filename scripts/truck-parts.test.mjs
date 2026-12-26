// Builds two trucks from the real model and checks what is left of each once its parts are merged: nothing that no one
// uses, and every bone still where it was. Pictures can't load here, so the materials go without them.
//   node scripts/truck-parts.test.mjs
import assert from 'node:assert/strict'
import fs from 'node:fs'
import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'
import { paintTruck, rigTruck, wheelPart } from '../src/truck.js'

globalThis.self ??= globalThis
const glb = fs.readFileSync(new URL('../public/baja_truck.glb', import.meta.url))
const size = glb.readUInt32LE(12)
const json = JSON.parse(glb.subarray(20, 20 + size))
const strip = (o) => { for (const key of Object.keys(o)) if (/Texture$/.test(key)) delete o[key]; else if (o[key] && typeof o[key] === 'object') strip(o[key]) }
json.materials.forEach(strip)
for (const key of ['textures', 'images', 'samplers']) delete json[key]
for (const key of ['extensionsUsed', 'extensionsRequired']) if (json[key]) json[key] = json[key].filter((name) => !/texture/i.test(name))
let head = Buffer.from(JSON.stringify(json))
head = Buffer.concat([head, Buffer.alloc((4 - (head.length % 4)) % 4, 32)])
const rest = glb.subarray(20 + size)
const start = Buffer.alloc(20)
;[0x46546c67, 2, 20 + head.length + rest.length, head.length, 0x4e4f534a].forEach((v, i) => start.writeUInt32LE(v, i * 4))
const file = Buffer.concat([start, head, rest])
const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
const { scene } = await loader.parseAsync(file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength), '')

for (const name of ['first', 'clone']) {
  const model = scene.clone(true)
  paintTruck(model, 0xffc400)
  const rig = rigTruck(model)
  const bones = new Set()
  model.traverse((o) => { if (o.isSkinnedMesh) o.skeleton.bones.forEach((b) => bones.add(b)) })
  const count = { all: 0, drawn: 0, bones: bones.size, idle: [] }
  model.traverse((o) => {
    count.all++
    if (o.isMesh && o.layers.mask) count.drawn++
    let needed = false
    o.traverse((c) => { if (bones.has(c) || (c.isMesh && c.layers.mask)) needed = true })
    if (!needed) count.idle.push(o.name)
  })
  for (const bone of bones) { let top = bone; while (top.parent) top = top.parent; assert.equal(top, model, `${bone.name} still hangs on the truck`) }
  assert.deepEqual(count.idle, [], 'every object left on the truck is used')
  assert.equal(count.bones, 53)
  const wheel = wheelPart(rig)
  assert.ok(wheel.geometry.index.count > 0, 'a loose wheel can still be cut out')
  console.log(`${name}: ${count.all} objects, ${count.drawn} drawn, ${count.bones} bones, ${count.idle.length} used by nobody`)
}
console.log('truck parts ok')

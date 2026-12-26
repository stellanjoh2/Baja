// What is on the right of the picture is heard on the right.
import assert from 'node:assert/strict'
import * as THREE from 'three'
import { toTheRight } from '../src/track/math.js'

const camera = new THREE.PerspectiveCamera()
const right = new THREE.Vector3()
for (let turn = 0; turn < 360; turn += 15) {
  for (let at = 0; at < 360; at += 15) {
    const f = { x: Math.sin(turn * Math.PI / 180), z: Math.cos(turn * Math.PI / 180) }
    const d = { x: 20 * Math.sin(at * Math.PI / 180), z: 20 * Math.cos(at * Math.PI / 180) }
    camera.lookAt(f.x, 0, f.z)
    camera.updateMatrixWorld()
    right.setFromMatrixColumn(camera.matrixWorld, 0)
    const seen = (d.x * right.x + d.z * right.z) / 20
    assert.ok(Math.abs(toTheRight(d.x, d.z, f.x, f.z) - seen) < 1e-6, `facing ${turn}, thing at ${at}`)
  }
}
console.log('stereo ok')

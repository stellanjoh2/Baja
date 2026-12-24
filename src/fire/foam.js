// Foam from the extinguisher: solid white lumps that swell where the jet lands, sit there for a moment and shrink away.
// The small ones are flecks flung out of it. One draw for all of them, and none while nothing is in the air.
import * as THREE from 'three/webgpu'
import { cameraPosition, mix, mx_noise_float, normalLocal, positionGeometry, positionWorld, smoothstep, varying, vec3 } from 'three/tsl'
import { aoNoReceive } from '../aoMarks.js'
import { createFlight } from './flight.js'

const COUNT = 170

export function createFoam(scene) {
  const flight = createFlight(COUNT, true)
  const { c, share, alive, at } = flight
  const seed = c.z.mul(57)
  // Up fast, and slowly down again over the last half.
  const size = mix(c.x, c.y, smoothstep(0, 0.22, share)).mul(smoothstep(1, 0.5, share)).mul(alive)
  const lump = mx_noise_float(positionGeometry.mul(1.9).add(vec3(seed, seed.mul(0.37), share.mul(0.8))))
  const material = aoNoReceive(new THREE.MeshBasicNodeMaterial({ fog: false }))
  material.positionNode = positionGeometry.mul(lump.mul(0.45).add(1)).mul(vec3(1, 0.8, 1)).mul(size).add(at)
  // Lit from above, blue-grey in the hollows. Darker than it looks: the exposure turns anything near 1 into one flat white.
  const eye = cameraPosition.sub(positionWorld).normalize()
  const light = normalLocal.y.mul(0.5).add(0.5).add(varying(lump).mul(0.5)).add(normalLocal.dot(eye).mul(0.15))
  material.colorNode = mix(vec3(0.2, 0.25, 0.33), vec3(0.6, 0.61, 0.62), smoothstep(0.3, 1.1, light))

  const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 4), material)
  mesh.count = COUNT
  mesh.frustumCulled = false
  mesh.name = 'FireFoam'
  scene.add(mesh)
  return {
    add: flight.add,
    update(dt) {
      mesh.visible = flight.update(dt)
      if (mesh.visible) mesh.count = Math.max(1, flight.used)
    },
    clear: flight.clear,
  }
}

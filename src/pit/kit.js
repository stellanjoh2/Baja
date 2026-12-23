// What a pit crew has in its hands: a wheel gun each, a new wheel, and the old one. The wheels are the truck's own.
// Two draws for all four bays, and none while nobody is at work.
import * as THREE from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { CHARCOAL, CREAM, ORANGE } from '../palette.js'

const PEOPLE = 16

// A fat air gun pointing along +z, its grip hanging from the origin.
function gunGeometry() {
  const paint = (geometry, hex) => {
    const color = new THREE.Color(hex)
    const count = geometry.attributes.position.count
    geometry.setAttribute('color', new THREE.BufferAttribute(Float32Array.from({ length: count * 3 }, (_, i) => color.toArray()[i % 3]), 3))
    return geometry
  }
  const tube = (r0, r1, length, z, sides = 12) => new THREE.CylinderGeometry(r1, r0, length, sides).rotateX(Math.PI / 2).translate(0, 0.07, z + length / 2)
  return mergeGeometries([
    paint(tube(0.088, 0.1, 0.17, -0.1), ORANGE),
    paint(tube(0.1, 0.078, 0.12, 0.07), CHARCOAL),
    paint(tube(0.106, 0.106, 0.03, 0.05), CREAM),
    paint(tube(0.04, 0.04, 0.1, 0.19, 8), 0x9a9a98),
    paint(tube(0.056, 0.056, 0.09, 0.27, 6), 0x5c5c5a),
    paint(new THREE.BoxGeometry(0.066, 0.2, 0.085).rotateX(0.16).translate(0, -0.07, -0.025), CHARCOAL),
    paint(new THREE.BoxGeometry(0.03, 0.05, 0.03).translate(0, -0.01, 0.045), ORANGE),
  ])
}

// wheel: { geometry, material } in a wheel's own space, from wheelPart in truck.js.
export function createKit(scene, wheel) {
  const guns = new THREE.InstancedMesh(gunGeometry(), new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.1 }), PEOPLE)
  const wheels = new THREE.InstancedMesh(wheel.geometry, wheel.material, PEOPLE * 2)
  guns.name = 'PitGuns'
  wheels.name = 'PitWheels'
  const none = new THREE.Matrix4().makeScale(0, 0, 0)
  for (const mesh of [guns, wheels]) {
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    for (let i = 0; i < mesh.instanceMatrix.count; i++) mesh.setMatrixAt(i, none)
    // Visible until the first update, so their shaders compile behind the loading screen.
    mesh.count = 1
    scene.add(mesh)
  }
  return {
    // Every frame: start(), then one call for each thing to draw, then finish().
    start() { guns.count = wheels.count = 0 },
    gun(matrix) { guns.setMatrixAt(guns.count++, matrix) },
    wheel(matrix) { wheels.setMatrixAt(wheels.count++, matrix) },
    finish() {
      for (const mesh of [guns, wheels]) {
        mesh.visible = mesh.count > 0
        if (mesh.visible) mesh.instanceMatrix.needsUpdate = true
      }
    },
  }
}

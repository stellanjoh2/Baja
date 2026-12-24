// What a pit crew has in its hands: a wheel gun each, a new wheel, and the old one, and one of them an extinguisher
// and then the nitro hose. The wheels are the truck's own. Seven draws for all four bays, and none while nobody is at work.
import * as THREE from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { BLUE, CHARCOAL, CREAM, ORANGE, RED } from '../palette.js'

const PEOPLE = 16
const BAYS = 4
// Straight pieces in an extinguisher's hose.
const LINKS = 7
// The same in the nitro hose, how thick it is (m), and how many bulges of liquid run along it at once, and how fast.
const FLOW_LINKS = 34
const FLOW_R = 0.055
const BULGES = 4
const PUMPING = 1.9
const EMPTY = new THREE.Color(0x20262b)
const LIQUID = new THREE.Color(0.004, 0.1, 0.8)
const BRIGHT = new THREE.Color(0.06, 0.95, 1.9)
const UP = new THREE.Vector3(0, 1, 0)

function paint(geometry, hex) {
  const color = new THREE.Color(hex)
  const count = geometry.attributes.position.count
  geometry.setAttribute('color', new THREE.BufferAttribute(Float32Array.from({ length: count * 3 }, (_, i) => color.toArray()[i % 3]), 3))
  return geometry
}

// A fat air gun pointing along +z, its grip hanging from the origin.
function gunGeometry() {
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

// A fat red extinguisher hanging from its handle, which is the origin.
function canGeometry() {
  const rod = (r, h, y, sides = 16) => new THREE.CylinderGeometry(r, r, h, sides).translate(0, y, 0)
  return mergeGeometries([
    paint(rod(0.125, 0.34, -0.31), RED),
    paint(new THREE.SphereGeometry(0.125, 16, 8).scale(1, 0.6, 1).translate(0, -0.14, 0), RED),
    paint(rod(0.129, 0.11, -0.3), CREAM),
    paint(rod(0.131, 0.035, -0.47), CHARCOAL),
    paint(rod(0.045, 0.09, -0.05, 10), CHARCOAL),
    paint(new THREE.BoxGeometry(0.04, 0.03, 0.2).translate(0, 0, 0.03), CHARCOAL),
    paint(new THREE.BoxGeometry(0.035, 0.025, 0.18).rotateX(-0.25).translate(0, 0.045, 0.03), 0x9a9a98),
  ])
}
// The horn on the end of the hose, pointing along +z from the hand.
function hornGeometry() {
  const tube = (r0, r1, length, z) => new THREE.CylinderGeometry(r1, r0, length, 14).rotateX(Math.PI / 2).translate(0, 0, z + length / 2)
  return mergeGeometries([
    paint(tube(0.032, 0.032, 0.18, -0.09), 0x5c5c5a),
    paint(tube(0.036, 0.09, 0.24, 0.08), CHARCOAL),
    paint(tube(0.094, 0.094, 0.025, 0.31), CREAM),
  ])
}

// The nitro nozzle: +z goes into the truck.
function nozzleGeometry() {
  const tube = (r0, r1, length, z) => new THREE.CylinderGeometry(r1, r0, length, 14).rotateX(Math.PI / 2).translate(0, 0, z + length / 2)
  return mergeGeometries([
    paint(tube(0.05, 0.05, 0.24, -0.16), CHARCOAL),
    paint(tube(0.085, 0.085, 0.06, 0.08), CREAM),
    paint(tube(0.075, 0.075, 0.08, 0.14), BLUE),
    paint(tube(0.05, 0.04, 0.12, 0.22), 0x9a9a98),
    paint(new THREE.BoxGeometry(0.035, 0.15, 0.05).rotateX(0.3).translate(0, -0.1, -0.02), CHARCOAL),
  ])
}

// wheel: { geometry, material } in a wheel's own space, from wheelPart in truck.js.
export function createKit(scene, wheel) {
  const painted = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.5, metalness: 0.1 })
  const guns = new THREE.InstancedMesh(gunGeometry(), painted, PEOPLE)
  const cans = new THREE.InstancedMesh(canGeometry(), painted, BAYS)
  const horns = new THREE.InstancedMesh(hornGeometry(), painted, BAYS)
  const hoses = new THREE.InstancedMesh(paint(new THREE.CylinderGeometry(0.022, 0.022, 1, 7), CHARCOAL), painted, BAYS * LINKS)
  const wheels = new THREE.InstancedMesh(wheel.geometry, wheel.material, PEOPLE * 2)
  const nozzles = new THREE.InstancedMesh(nozzleGeometry(), painted, BAYS)
  // The liquid shines through the hose, so it takes no light.
  const flows = new THREE.InstancedMesh(new THREE.CylinderGeometry(1, 1, 1, 9), new THREE.MeshBasicMaterial(), BAYS * FLOW_LINKS)
  for (let i = 0; i < BAYS * FLOW_LINKS; i++) flows.setColorAt(i, EMPTY)
  nozzles.name = 'PitNozzles'
  flows.name = 'PitNitro'
  guns.name = 'PitGuns'
  wheels.name = 'PitWheels'
  cans.name = 'PitCans'
  horns.name = 'PitHorns'
  hoses.name = 'PitHoses'
  const meshes = [guns, wheels, cans, horns, hoses, nozzles, flows]
  const none = new THREE.Matrix4().makeScale(0, 0, 0)
  for (const mesh of meshes) {
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.frustumCulled = false
    for (let i = 0; i < mesh.instanceMatrix.count; i++) mesh.setMatrixAt(i, none)
    // Visible until the first update, so their shaders compile behind the loading screen.
    mesh.count = 1
    scene.add(mesh)
  }
  const link = new THREE.Matrix4()
  const a = new THREE.Vector3()
  const b = new THREE.Vector3()
  const way = new THREE.Vector3()
  const turn = new THREE.Quaternion()
  const size = new THREE.Vector3()
  const color = new THREE.Color()
  const curve = new THREE.CubicBezierCurve3()
  // A point u (0 to 1) along a hose that hangs down between its ends.
  const hang = (from, to, u, out) => {
    out.lerpVectors(from, to, u)
    out.y -= Math.sin(u * Math.PI) * 0.2
    return out
  }

  return {
    // Every frame: start(), then one call for each thing to draw, then finish().
    start() { for (const mesh of meshes) mesh.count = 0 },
    gun(matrix) { guns.setMatrixAt(guns.count++, matrix) },
    wheel(matrix) { wheels.setMatrixAt(wheels.count++, matrix) },
    can(matrix) { cans.setMatrixAt(cans.count++, matrix) },
    horn(matrix) { horns.setMatrixAt(horns.count++, matrix) },
    nozzle(matrix) { nozzles.setMatrixAt(nozzles.count++, matrix) },
    // The nitro hose, from the pump to the back of the nozzle, which points along `out`. It bends out
    // toward `slack` and lies on the ground at height `floor`. full: how far the liquid has come, 0 to 1. time: seconds, for the bulges that run along it.
    nitro(from, to, out, slack, floor, full, time) {
      curve.v0.copy(from)
      curve.v1.lerpVectors(from, to, 0.25).addScaledVector(slack, 0.9).setY(from.y - 1.5)
      curve.v2.copy(to).addScaledVector(out, -0.7).addScaledVector(slack, 0.7).setY(to.y - 1.9)
      curve.v3.copy(to)
      const at = (u, target) => {
        curve.getPoint(u, target)
        target.y = Math.max(target.y, floor + FLOW_R)
        return target
      }
      for (let i = 0; i < FLOW_LINKS; i++) {
        const u = (i + 0.5) / FLOW_LINKS
        at(i / FLOW_LINKS, a)
        way.subVectors(at((i + 1) / FLOW_LINKS, b), a)
        const long = Math.max(way.length(), 1e-4)
        turn.setFromUnitVectors(UP, way.divideScalar(long))
        const wet = u < full
        const bulge = wet ? Math.max(0, Math.sin((u * BULGES - time * PUMPING) * Math.PI * 2)) ** 2 : 0
        const r = FLOW_R * (1 + bulge * 0.7)
        color.copy(wet ? LIQUID : EMPTY).lerp(BRIGHT, bulge)
        flows.setColorAt(flows.count, color)
        flows.setMatrixAt(flows.count++, link.compose(a.add(b).multiplyScalar(0.5), turn, size.set(r, long * 1.15, r)))
      }
      flows.instanceColor.needsUpdate = true
    },
    // Between two places in the world.
    hose(from, to, grow = 1) {
      for (let i = 0; i < LINKS; i++) {
        hang(from, to, i / LINKS, a)
        way.subVectors(hang(from, to, (i + 1) / LINKS, b), a)
        const long = Math.max(way.length(), 1e-4)
        turn.setFromUnitVectors(UP, way.divideScalar(long))
        // A little longer than it is, so the joints close.
        hoses.setMatrixAt(hoses.count++, link.compose(a.add(b).multiplyScalar(0.5), turn, size.set(grow, long * 1.12, grow)))
      }
    },
    finish() {
      for (const mesh of meshes) {
        mesh.visible = mesh.count > 0
        if (mesh.visible) mesh.instanceMatrix.needsUpdate = true
      }
    },
  }
}

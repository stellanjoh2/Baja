import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { HEIGHT as TOWER_HEIGHT, SPOT as TOWER } from './lighthouse.js'
import { mergeProp } from './mergeProp.js'
import { BLUE_DEEP, CHARCOAL, CREAM, GREEN, RED } from './palette.js'
import { terrainHeight } from './track.js'

// "Plane" by ideehochzwei, CC-BY-4.0, https://sketchfab.com/3d-models/plane-aa001f5a88f64b16b98356c042f2d5f3
const MODEL_URL = '/models/plane.glb'
const PROP_DISC_URL = '/textures/vfx/Spinning%20Helicopter%20Rotor%20Disc.png'
// A real Cessna spans 11 m. Oversized on purpose, so he reads from the road.
const WINGSPAN = 27
// Propeller tip to tip, in the propeller node's own units.
const PROP_SPAN = 0.425
const PROP_SPIN = 55

// One plain, level circle over the edge of the island, the way the cars race: clockwise seen from
// above. It passes 30 m inside the lighthouse, and nothing on the ground within 13 m of it stands
// over 20 m. He does not steer round the balloons or the helicopter.
const CENTER = { x: -45, z: -15 }
const RADIUS = 235
// Height, this far under the top of the lighthouse.
const BELOW_TOWER = 4
const SPEED = 37.5 // m/s, a lap in about 39 s
// The steady lean that balances the turn, about 31°.
const BANK = Math.atan2(SPEED * SPEED, RADIUS * 9.81)

const PAINTS = { White: CREAM, material: RED, Green_Gras: GREEN, Black: CHARCOAL, 'ND-SOB': BLUE_DEEP }

export async function createPlane(scene) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  // The file parks the plane at an angle. Its body node holds it square: nose -X, right wing -Z.
  const body = gltf.scene.getObjectByName('Plane_0')
  const prop = gltf.scene.getObjectByName('Plane-Propeller_1')
  const visual = new THREE.Group()
  visual.add(body, prop)
  visual.traverse((object) => {
    if (object.isMesh) object.material.color.set(PAINTS[object.material.name] ?? CREAM)
  })
  visual.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(body)
  const center = box.getCenter(new THREE.Vector3())
  const scale = WINGSPAN / (box.max.z - box.min.z)
  visual.scale.setScalar(scale)
  visual.position.copy(center).multiplyScalar(-scale)

  // Blades at this speed would strobe, so a spinning disc stands in, as on the helicopter.
  prop.traverse((object) => {
    if (object.isMesh) object.visible = false
  })
  const map = new THREE.TextureLoader().load(PROP_DISC_URL)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 8
  const disc = new THREE.Mesh(
    new THREE.PlaneGeometry(PROP_SPAN, PROP_SPAN),
    new THREE.MeshBasicMaterial({ map, transparent: true, depthWrite: false, side: THREE.DoubleSide }),
  )
  disc.name = 'PlanePropDisc'
  disc.rotation.y = Math.PI / 2
  disc.renderOrder = 2
  prop.add(disc)
  mergeProp(body)

  const root = new THREE.Group()
  root.name = 'Plane'
  root.add(visual)
  scene.add(root)

  const altitude = terrainHeight(TOWER.x, TOWER.z) + TOWER_HEIGHT - BELOW_TOWER
  let angle = 0
  function place() {
    root.position.set(CENTER.x + Math.cos(angle) * RADIUS, altitude, CENTER.z + Math.sin(angle) * RADIUS)
    // Growing angle is clockwise: a right turn. X rolls, and negative X drops the right wing.
    root.rotation.set(-BANK, -angle + Math.PI / 2, 0, 'YZX')
  }
  place()

  return {
    root,
    update(dt) {
      angle = (angle + (SPEED * dt) / RADIUS) % (Math.PI * 2)
      place()
      disc.rotateZ(dt * PROP_SPIN)
    },
  }
}

// The way to the pits, in the color of the player's truck, shown when truckLife.js says so: arrows on the ground from
// the road to its box in front of the tent, running toward it, and one that bounces over the entry and
// then over the box. The ground ones are for the default high camera, which looks down too steeply to see anything in
// the air further on.
import * as THREE from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { TEAM_COLORS } from '../paddock.js'
import { CHARCOAL } from '../palette.js'
import { framePoint, terrainHeight } from '../track.js'
import { BAY_FWD, BOX_LAT, toFrame, wayIn } from './bays.js'

// Seen from this far off (m).
const SEEN = 230
const ENTRY = framePoint(-46, -10.5)
// How high the tip of the bouncing arrow comes down to.
const LOW = { entry: 1.5, box: 1.7 }
// Ground arrows: meters apart, over the ground, and how fast the wave runs along them (m/s).
const GAP = 4.2
const LIFT = 0.17
const RUN = 17
const WAVE = 16

// A fat arrow pointing down, its tip at y = 0.
function arrowGeometry(grow) {
  const head = new THREE.ConeGeometry(1.05 + grow, 1.25 + grow, 4, 1).rotateX(Math.PI).rotateY(Math.PI / 4).translate(0, 0.62, 0)
  const shaft = new THREE.BoxGeometry(0.72 + grow, 1.1 + grow, 0.72 + grow).translate(0, 1.75, 0)
  return mergeGeometries([head, shaft])
}

// A flat chevron pointing along +z, with a dark edge under it so that it reads on sand. The material's color tints it.
function chevronGeometry() {
  const flat = (points, y, shade) => {
    const geometry = new THREE.ShapeGeometry(new THREE.Shape(points.map(([x, z]) => new THREE.Vector2(x, z)))).rotateX(Math.PI / 2).translate(0, y, 0)
    return geometry.setAttribute('color', new THREE.Float32BufferAttribute(new Array(geometry.attributes.position.count * 3).fill(shade), 3))
  }
  return mergeGeometries([
    flat([[-1.25, -0.75], [0, 0.35], [1.25, -0.75], [1.25, 0.1], [0, 1.2], [-1.25, 0.1]], 0, 1),
    flat([[-1.41, -1.1], [0, 0.14], [1.41, -1.1], [1.41, 0.17], [0, 1.41], [-1.41, 0.17]], -0.04, 0.03),
  ])
}

// Where the ground arrows lie for a bay, as matrices that follow the ground.
function layOut(bay) {
  const points = wayIn(bay)
  const spots = []
  let left = 0
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]
    const b = points[i]
    const length = Math.hypot(b.x - a.x, b.z - a.z)
    const fx = (b.x - a.x) / length
    const fz = (b.z - a.z) / length
    for (; left < length; left += GAP) {
      const x = a.x + fx * left
      const z = a.z + fz * left
      const height = (along, side) => terrainHeight(x + fx * along + fz * side, z + fz * along - fx * side)
      const ahead = new THREE.Vector3(fx, height(1, 0) - height(-1, 0), fz)
      ahead.y /= 2
      const across = new THREE.Vector3(fz, (height(0, 1) - height(0, -1)) / 2, -fx)
      const up = new THREE.Vector3().crossVectors(ahead, across).normalize()
      ahead.normalize()
      across.crossVectors(up, ahead)
      const matrix = new THREE.Matrix4().makeBasis(across, up, ahead)
      // Over the highest of the ground under it, or a bump comes through.
      const y = Math.max(height(0, 0), (height(1, 0) + height(-1, 0)) / 2, (height(0, 1) + height(0, -1)) / 2)
      spots.push({ matrix, x, y: y + LIFT, z })
    }
    left -= length
  }
  return spots
}

export function createPitMarker(scene) {
  const root = new THREE.Group()
  root.name = 'PitMarker'
  const paint = new THREE.MeshBasicMaterial({ fog: false })
  const groundPaint = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, fog: false })
  const face = new THREE.Mesh(arrowGeometry(0), paint)
  const edge = new THREE.Mesh(arrowGeometry(0.24), new THREE.MeshBasicMaterial({ color: CHARCOAL, side: THREE.BackSide, fog: false }))
  root.add(face, edge)
  const most = Math.max(...BAY_FWD.map((_, bay) => layOut(bay).length))
  const ground = new THREE.InstancedMesh(chevronGeometry(), groundPaint, most)
  ground.name = 'PitArrows'
  ground.frustumCulled = false
  // Visible until the first update, so both compile behind the loading screen.
  scene.add(root, ground)
  const matrix = new THREE.Matrix4()
  const size = new THREE.Vector3()
  let spots = []
  let spotsFor = -1
  let clock = 0
  let shown = 0

  function runArrows() {
    spots.forEach((spot, i) => {
      // A bump that travels toward the tent, sharp in front and trailing behind.
      const phase = (((clock * RUN - i * GAP) / WAVE) % 1 + 1) % 1
      const s = shown * (0.72 + 0.42 * (1 - phase) ** 2)
      matrix.copy(spot.matrix).scale(size.set(s, s, s)).setPosition(spot.x, spot.y, spot.z)
      ground.setMatrixAt(i, matrix)
    })
    ground.count = spots.length
    ground.instanceMatrix.needsUpdate = true
  }

  return {
    // wanted: the truck needs the pits. at: the truck.
    update(dt, wanted, bay, at) {
      const frame = toFrame(at.x, at.z)
      const turnedIn = frame.f > -44 && frame.f < 48 && frame.l > -45 && frame.l < 20
      const spot = turnedIn ? framePoint(BAY_FWD[bay], BOX_LAT) : ENTRY
      const near = Math.hypot(spot.x - at.x, spot.z - at.z) < SEEN
      shown += ((wanted && near ? 1 : 0) - shown) * (1 - Math.exp(-9 * dt))
      root.visible = ground.visible = shown > 0.02
      if (!root.visible) return
      if (spotsFor !== bay) {
        spots = layOut(bay)
        spotsFor = bay
        paint.color.set(TEAM_COLORS[bay])
        groundPaint.color.copy(paint.color)
      }
      clock += dt
      runArrows()
      // Drops and springs back up, flattening a little at the bottom.
      const hop = Math.abs(Math.sin(clock * 3.4))
      root.position.set(spot.x, terrainHeight(spot.x, spot.z) + (turnedIn ? LOW.box : LOW.entry) + hop * 1.1, spot.z)
      const squash = 0.14 * (1 - Math.min(1, hop * 4))
      root.scale.set(shown * (1 + squash), shown * (1 - squash), shown * (1 + squash))
      root.rotation.y = clock * 1.6
    },
  }
}

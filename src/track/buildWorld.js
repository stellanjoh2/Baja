// Puts the ground, the bridges, the arch and the first-turn rocks into the scene and the physics world.
import * as THREE from 'three/webgpu'
import { GLTFLoader } from '../loaders.js'
import { markGlide } from '../softProps.js'
import { PROP_GROUPS, WORLD_GROUPS } from '../vehicle.js'
import { lerp, placeYaw } from './math.js'
import { pointAtS, pointAtT } from './centerline.js'
import { closest } from './nearest.js'
import { ROAD_HALF } from './profile.js'
import {
  BRIDGE_END,
  BRIDGE_HALF,
  BRIDGE_INNER,
  bridgeAlong,
  bridgeOf,
  BRIDGES,
  DECK_LIFT,
  WING_END,
  WING_X,
} from './bridges.js'
import { terrainHeight } from './terrain.js'
import { addGroundCollider, groundGrid } from './groundMesh.js'
import { deepShade } from './deeps.js'
import { rockyTerrainMaterial, terrainMaterial } from './groundMaterial.js'
import { addLedgeRock, findCliffs, keepCliffs } from './cliffMap.js'
import { addCliffPair } from './cliffRock.js'
import { addHairpinCollider } from './hairpinWall.js'
import { bridgeDeckMaterial } from './bridgeDeck.js'
import { buildStartArch, fixedBox } from './startArch.js'

// Left of the first turn: footprint matches the old dodecahedron placeholders. Visuals are the
// outcrops flora.js hands to cliffs.js; these half-extents are for colliders.
export function firstTurnRockSpots() {
  const placeholder = new THREE.DodecahedronGeometry(1)
  placeholder.computeBoundingBox()
  const pb = placeholder.boundingBox
  const phx = (pb.max.x - pb.min.x) / 2
  const phy = (pb.max.y - pb.min.y) / 2
  const phz = (pb.max.z - pb.min.z) / 2
  const spots = []
  // The first two (t 0.06, 0.072) stood inside the t 0.06 spectator cluster: hidden by
  // the people and solid, they stopped the truck dead. The row starts past the crowd.
  // 7 and 8 (t 0.144, 0.156) sat inside the two cars parked at s 104 and 111 (parkedCars.js).
  // 2–4 (t 0.084–0.108, left of the road up the first hill) were removed on request.
  // 5 (s 87, the crest of that hill) caught trucks in auto-race: hidden and not solid, but still
  // listed so the scatter around it does not re-roll.
  // 6 (s 96, in front of the two parked cars) was removed on request, the same way.
  for (let i = 5; i < 10; i++) {
    if (i === 7 || i === 8) continue
    const specT = 0.06 + i * 0.012
    const lateral = ROAD_HALF + 3 + (i % 5) * 0.45
    const scale = 1.05 + (i % 4) * 0.22
    const pose = pointAtT(specT)
    const x = pose.x + pose.fz * lateral
    const z = pose.z - pose.fx * lateral
    spots.push({
      x,
      z,
      hidden: i === 5 || i === 6,
      width: 2 * phx * scale,
      lift: 1,
      rx: ((i % 3) - 1) * 0.18,
      ry: i * 0.9,
      rz: ((i % 2) * 2 - 1) * 0.12,
      hx: phx * scale,
      hy: phy * scale,
      hz: phz * scale,
    })
  }
  return spots
}

// The truck's hull (vehicle.js) is 0.72 m half-wide but the visible wheels and flares reach 1.25 m,
// so against the stone face alone the truck sank half a meter into the wall. barrierGlide.js now
// slides trucks along the face before the hull gets there, since a push on the hull tipped them over.
// Bumpers stand BUMPER_INSET in front of every wall face for a truck that leans far over or rolls,
// clear of the hull of one that slides upright, and tall enough that it can't ride over. They
// are in the prop group: the hull hits them, the wheel rays don't, so no wheel perches on them.
const BUMPER_INSET = 0.15
const BUMPER_HALF_T = 0.4
const BUMPER_HALF_H = 1.3

// Deck and parapets as boxes laid along the centerline, so the curved bridge holds cars
// without waiting on the model (the headless AI test never loads it).
export function addBridgeCollider(world, RAPIER) {
  for (const bridge of BRIDGES) addDeckCollider(world, RAPIER, bridge)
}

// Only the first model carries textures (scripts/bridge_share_textures.py). Both bridges wear its
// materials, so each map is downloaded and held in memory once.
async function addBridges(scene) {
  const roots = await Promise.all(BRIDGES.map(async ({ url }) => (await new GLTFLoader().loadAsync(url)).scene))
  const materials = {}
  roots[0].traverse((o) => {
    if (!o.isMesh) return
    materials[o.material.name] = o.material
    if (o.material.map) o.material.map.anisotropy = 8
  })
  BRIDGES.forEach((bridge, i) => {
    const root = roots[i]
    root.traverse((o) => {
      if (!o.isMesh) return
      // The stonework casts for the deck too. A deck that casts draws fine lines on itself and on the sand over its ends.
      o.castShadow = o.material.name !== 'BridgeDeck'
      o.receiveShadow = true
      const material = materials[o.material.name]
      o.material = material.name === 'BridgeDeck' ? bridgeDeckMaterial(material, bridge) : material
    })
    root.name = bridge.name
    root.userData.placeable = true
    placeYaw(root, bridge.pt.x, bridge.pt.z, bridge.pt.yaw, bridge.h, 0)
    if (bridge.mirror) root.scale.x = -1
    scene.add(root)
  })
}

function addDeckCollider(world, RAPIER, bridge) {
  const probe = new THREE.Object3D()
  const step = 2.5
  const deckTop = bridge.h + DECK_LIFT
  const bumperAt = BRIDGE_INNER - BUMPER_INSET + BUMPER_HALF_T
  for (let along = -BRIDGE_END + step / 2; along < BRIDGE_END; along += step) {
    const p = pointAtS(bridge.pt.s + along)
    placeYaw(probe, p.x, p.z, p.yaw, deckTop - 0.4, 0)
    fixedBox(world, RAPIER, probe, [BRIDGE_INNER, 0.4, step / 2 + 0.1])
    for (const side of [-1, 1]) {
      placeYaw(probe, p.x, p.z, p.yaw, deckTop + 0.5, side * (BRIDGE_INNER + 0.25))
      markGlide(fixedBox(world, RAPIER, probe, [0.25, 0.55, step / 2 + 0.1]))
      placeYaw(probe, p.x, p.z, p.yaw, deckTop + BUMPER_HALF_H - 0.2, side * bumperAt)
      markGlide(fixedBox(world, RAPIER, probe, [BUMPER_HALF_T, BUMPER_HALF_H, step / 2 + 0.15], PROP_GROUPS, true))
    }
  }
  const at = (along, lateral) => {
    const p = pointAtS(bridge.pt.s + along)
    return { x: p.x + p.fz * lateral, z: p.z - p.fx * lateral }
  }
  for (const end of [-1, 1]) {
    for (const side of [-1, 1]) {
      const a = at(end * BRIDGE_END, side * (BRIDGE_INNER + 0.25))
      const b = at(end * WING_END, side * WING_X)
      const dx = b.x - a.x
      const dz = b.z - a.z
      const len = Math.hypot(dx, dz)
      probe.position.set((a.x + b.x) / 2, deckTop, (a.z + b.z) / 2)
      probe.rotation.set(0, Math.atan2(dx, dz), 0)
      markGlide(fixedBox(world, RAPIER, probe, [0.25, 1.1, len / 2]))
      // Bumper on the road side of the wing, turned the same way.
      const mid = at(end * (BRIDGE_END + WING_END) / 2, 0)
      let nx = dz / len
      let nz = -dx / len
      if (nx * (mid.x - probe.position.x) + nz * (mid.z - probe.position.z) < 0) {
        nx = -nx
        nz = -nz
      }
      const off = 0.25 + BUMPER_INSET - BUMPER_HALF_T
      probe.position.set(probe.position.x + nx * off, deckTop + BUMPER_HALF_H - 0.2, probe.position.z + nz * off)
      markGlide(fixedBox(world, RAPIER, probe, [BUMPER_HALF_T, BUMPER_HALF_H, len / 2 + 0.3], PROP_GROUPS, true))
    }
  }
}

// Where the ground laps over the deck, the faces next to the road plunge down the abutment. Their
// slope would leak into the shared normals and shade the sand dark, so the lap is lit as level.
function levelMouthNormals(geometry) {
  const { position, normal } = geometry.attributes
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i)
    const z = position.getZ(i)
    if (!BRIDGES.some(({ pt }) => Math.hypot(x - pt.x, z - pt.z) <= WING_END + 4)) continue
    const q = closest(x, z)
    const along = bridgeAlong(q)
    if (along > BRIDGE_END - bridgeOf(q).hidden && along < BRIDGE_END + 2 && Math.abs(q.lateral) < BRIDGE_HALF + 1.5) normal.setXYZ(i, 0, 1, 0)
  }
}

// The dug sea floor (deeps.js) is lit as if it were flat, or its slopes show through the water.
function levelDeepNormals(geometry) {
  const { position, normal } = geometry.attributes
  for (let i = 0; i < position.count; i++) {
    const flat = deepShade(position.getX(i), position.getZ(i), position.getY(i))
    if (flat === 0) continue
    const nx = lerp(normal.getX(i), 0, flat)
    const ny = lerp(normal.getY(i), 1, flat)
    const nz = lerp(normal.getZ(i), 0, flat)
    const len = Math.hypot(nx, ny, nz)
    normal.setXYZ(i, nx / len, ny / len, nz / len)
  }
}

// Splits the triangles in two: the rocky cliffs', and all the others. Both keep using the same vertices.
function cutOutCliffs(mask, indices) {
  const cliffs = []
  const rest = []
  for (let t = 0; t < indices.length; t += 3) {
    const out = mask[indices[t]] + mask[indices[t + 1]] + mask[indices[t + 2]] > 0 ? cliffs : rest
    out.push(indices[t], indices[t + 1], indices[t + 2])
  }
  return [new Uint32Array(cliffs), new Uint32Array(rest)]
}

function cliffGround(geometry, index, material) {
  const piece = new THREE.BufferGeometry()
  for (const [name, attribute] of Object.entries(geometry.attributes)) piece.setAttribute(name, attribute)
  piece.setIndex(index)
  // Its own bounds, not those of every vertex it shares.
  const box = new THREE.Box3()
  const corner = new THREE.Vector3()
  for (const i of index.array) box.expandByPoint(corner.fromBufferAttribute(geometry.attributes.position, i))
  piece.boundingBox = box
  piece.boundingSphere = box.getBoundingSphere(new THREE.Sphere())
  const mesh = new THREE.Mesh(piece, material)
  mesh.receiveShadow = true
  return mesh
}

export function buildWorld(world, scene, RAPIER) {
  const { positions, colors, layers, uvs, road, wear, indices } = groundGrid()
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3))
  geometry.setAttribute('color', new THREE.BufferAttribute(colors, 3))
  geometry.setAttribute('layers', new THREE.BufferAttribute(layers, 4))
  geometry.setAttribute('road', new THREE.BufferAttribute(road, 4))
  geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2))
  geometry.setIndex(new THREE.BufferAttribute(indices, 1))
  geometry.computeVertexNormals()
  // x is the wear; y and z the ground normal's x and z, for slopeNormal. They share an attribute
  // because WebGPU only guarantees eight vertex buffers, and these are all of them.
  const { normal } = geometry.attributes
  const wearSlope = new Float32Array(wear.length * 3)
  for (let i = 0; i < wear.length; i++) wearSlope.set([wear[i], normal.getX(i), normal.getZ(i)], i * 3)
  geometry.setAttribute('wear', new THREE.BufferAttribute(wearSlope, 3))
  // After slopeNormal's copy above, which keeps the texture from stretching down those slopes.
  levelDeepNormals(geometry)
  levelMouthNormals(geometry)
  geometry.computeTangents()
  const cliff = findCliffs({ positions, indices, road })
  keepCliffs(positions, cliff)
  addLedgeRock(cliff, { positions, road })
  geometry.setAttribute('cliff', new THREE.BufferAttribute(cliff, 1))
  const [cliffs, rest] = cutOutCliffs(cliff, indices)
  geometry.setIndex(new THREE.BufferAttribute(rest, 1))
  const cliffIndex = new THREE.BufferAttribute(cliffs, 1)
  const rocky = cliffGround(geometry, cliffIndex, rockyTerrainMaterial())
  const plain = cliffGround(geometry, cliffIndex, terrainMaterial())
  scene.add(rocky, plain)
  addCliffPair(rocky, plain)
  const ground = new THREE.Mesh(geometry, terrainMaterial())
  ground.receiveShadow = true
  scene.add(ground)
  addGroundCollider(world, RAPIER, positions, indices)

  buildStartArch(world, scene, RAPIER)

  addBridgeCollider(world, RAPIER)
  addBridges(scene)
  addHairpinCollider(world, RAPIER)

  // Colliders only: cliffs.js draws the rocks.
  for (const p of firstTurnRockSpots()) {
    if (p.hidden) continue
    const y = terrainHeight(p.x, p.z) + p.hy * 0.45
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rx, p.ry, p.rz))
    const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(p.hx, p.hy, p.hz)
        .setCollisionGroups(WORLD_GROUPS)
        .setTranslation(p.x, y, p.z)
        .setRotation({ x: q.x, y: q.y, z: q.z, w: q.w }),
      body,
    )
  }

}

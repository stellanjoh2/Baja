// Stands the cliff pieces in the rocky banks and dresses the boulders there in the same rock.
// scripts/cliff_rocks_blender.py makes the ledges and fallen blocks. Crags are the boulder model, half buried:
// anything squarer standing on the rim reads as crates. All out of a truck's reach, so no colliders.
import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { cliffSpots } from './track/cliffMap.js'
import { addCliffPair, cliffRockMaterial } from './track/cliffRock.js'
import { hairpinOutcrops } from './track/hairpinWall.js'
import { cliffEdgeGeometry } from './cliffEdge.js'
import { smoothstep } from './track/math.js'
import { pastReach, terrainHeight, WATER_LEVEL } from './track.js'

const URL = '/models/cliff_rocks.glb'
// The headland beside the tall bridge, tried first and approved: its pieces keep their places.
const RED_ISLAND = { x0: -250, x1: -95, z0: 104, z1: 176, fade: 9 }
// All of that headland, whose boulders match each other.
const HEADLAND_Z0 = -5
const onHeadland = (x, z, z0) => x > RED_ISLAND.x0 && x < RED_ISLAND.x1 && z > z0 && z < RED_ISLAND.z1

// Where each kind belongs, as a share of the way up the bank, and how wide it is in meters. count: how many
// in each place at most. tall and deep
// reshape it, and raise lifts it out of the bank, in widths.
const KINDS = {
  Cliff_Fallen: { up: [-0.06, 0.22], width: [3.5, 7], count: { island: 14, coast: 26 }, tall: 1.15, deep: 1, raise: 0.04 },
  Cliff_Ledge: { up: [0.12, 0.72], width: [8, 13], count: { island: 13, coast: 24 }, tall: 1.7, deep: 0.85, raise: 0.02 },
  Cliff_Crag: { up: [0.3, 0.92], width: [6, 12], count: { island: 14, coast: 34 }, tall: 0.8, deep: 0.8, raise: -0.1 },
}
// The bank's top, in meters above the water.
const RIM = 12
// Meters of rise per meter. Flatter ground is no cliff.
const STEEP = 0.3
// A truck's far corner reaches 2.8 m past the reset line, plus some room.
const REACH = 4
// Each place has its own, so that one can change without moving the other's.
const SEEDS = { island: 2718, coast: 1618 }

// Rocks and pieces on the headland that no spot on the road shows, or only as a speck: behind the bigger rocks or
// down the sea side. They keep their places in the scatter and are just not drawn. World meters, [x, z].
// Found by sight lines from the low chase camera all round the lap; look again if the road or the big rocks move.
const UNSEEN = [
  // Boulders
  [-228.1, 103.7], [-195.1, 134.4], [-229.9, 73.3], [-210, 119.1], [-215.7, 132.5], [-188, 40],
  [-239.7, 73.8], [-237.8, 47.2], [-176, 140.8], [-220.2, 55.7], [-193.2, 107.3],
  // Fallen blocks
  [-180.2, 150.4], [-220.9, 123], [-230.1, 120], [-185.2, 148], [-199.9, 143.5], [-223.2, 128.5], [-167.9, 153.2], [-216.8, 125.6],
  [-211.2, 130.3], [-206.6, 132.9], [-240, 100], [-120, -2], [-242, 62], [-242, 82], [-234, 34], [-246, 78],
  // Ledges and crags
  [-218.5, 115.8], [-238, 92], [-240, 56], [-183.9, 130.8], [-236, 66],
]
const unseen = (x, z) => UNSEEN.some(([ux, uz]) => Math.hypot(ux - x, uz - z) < 0.5)

function random(seed) {
  let s = seed
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0
    return s / 4294967296
  }
}

// Which way the bank falls and how steeply, over the width of a piece.
function fall(x, z, reach) {
  const dx = terrainHeight(x + reach, z) - terrainHeight(x - reach, z)
  const dz = terrainHeight(x, z + reach) - terrainHeight(x, z - reach)
  const steep = Math.hypot(dx, dz) / (2 * reach)
  return { steep, dx: -dx / (2 * reach * (steep || 1)), dz: -dz / (2 * reach * (steep || 1)) }
}

// free(x, z, r): whether nothing else stands there.
export function placeCliffs(free) {
  const coast = cliffSpots().filter((s) => s.weight > 0.6 && !onHeadland(s.x, s.z, RED_ISLAND.z0))
  const island = (rand) => {
    const x = RED_ISLAND.x0 + rand() * (RED_ISLAND.x1 - RED_ISLAND.x0)
    const z = RED_ISLAND.z0 + rand() * (RED_ISLAND.z1 - RED_ISLAND.z0)
    return { x, z, weight: smoothstep((z - RED_ISLAND.z0) / RED_ISLAND.fade) }
  }
  return [...placeIn('island', island, free), ...placeIn('coast', (rand) => coast[Math.floor(rand() * coast.length)], free)]
}

// pick(rand): somewhere to try, and how much rock is there.
function placeIn(place, pick, free) {
  const rand = random(SEEDS[place])
  const placed = []
  for (const [name, kind] of Object.entries(KINDS)) {
    let left = kind.count[place]
    for (let tries = 0; tries < 2500 && left > 0; tries++) {
      const { x, z, weight } = pick(rand)
      const width = kind.width[0] + rand() * (kind.width[1] - kind.width[0])
      const turn = (rand() - 0.5) * (name === 'Cliff_Crag' ? 2.4 : 0.7)
      const squash = 0.85 + rand() * 0.3
      const up = (terrainHeight(x, z) - WATER_LEVEL) / RIM
      if (up < kind.up[0] || up > kind.up[1] || weight < 0.6) continue
      const r = width / 2
      const { steep, dx, dz } = fall(x, z, r * 0.5)
      if (steep < STEEP || pastReach(x, z) < r + REACH) continue
      if (placed.some((p) => Math.hypot(p.x - x, p.z - z) < (p.width + width) * 0.4)) continue
      if (!free(x, z, r * 0.7)) continue
      // Its foot goes into the bank at the low side, so no underside ever shows.
      const front = 0.42 * width
      const foot = Math.min(...[-0.4, 0, 0.4].map((s) => terrainHeight(x + dx * front - dz * s * width, z + dz * front + dx * s * width)))
      // Where the bank drops off that sharply, all of it would be under ground.
      if (terrainHeight(x, z) - foot > width * 0.45) continue
      placed.push({ name, x, z, y: foot + width * (kind.raise - 0.05), width, tall: squash * kind.tall, deep: kind.deep, yaw: Math.atan2(dx, dz) + turn })
      left--
    }
  }
  return placed
}

// The boulder, centered on its foot and 1 m each way, so that a pose sets its size.
function cragGeometry(boulder) {
  const geometry = boulder.clone()
  geometry.computeBoundingBox()
  const { min, max } = geometry.boundingBox
  geometry.translate(-(min.x + max.x) / 2, -min.y, -(min.z + max.z) / 2)
  geometry.scale(1 / (max.x - min.x), 1 / (max.y - min.y), 1 / (max.z - min.z))
  return geometry
}

// Returns the ground its pieces cover, undrawn ones too, so that the grass keeps its layout: [{ x, z, r }].
// boulders: { geometry, material, spots: [{ matrix, color }] } of the cliffs, as they looked before.
// outcrops: [{ x, y, z, width, high, turn }] standing free elsewhere: y is the ground, high the top above it. deep: its other width, if not the same.
export async function createCliffs(scene, { boulders, outcrops, free }) {
  const root = (await new GLTFLoader().loadAsync(URL)).scene
  const rock = cliffRockMaterial()
  const standing = (geometry, material, matrices, name) => {
    const mesh = new THREE.InstancedMesh(geometry, material, matrices.length)
    matrices.forEach((m, i) => mesh.setMatrixAt(i, m))
    mesh.name = name
    mesh.castShadow = true
    mesh.receiveShadow = true
    mesh.computeBoundingSphere()
    scene.add(mesh)
    return mesh
  }
  const edge = new THREE.Mesh(cliffEdgeGeometry(), rock)
  edge.name = 'CliffEdge'
  edge.castShadow = true
  edge.receiveShadow = true
  scene.add(edge)
  addCliffPair(edge, null)
  const pose = new THREE.Object3D()
  const spots = placeCliffs(free)
  const stand = (geometry, name) => {
    const mine = spots.filter((p) => p.name === name && !unseen(p.x, p.z)).map((p) => {
      pose.position.set(p.x, p.y, p.z)
      pose.rotation.set(0, p.yaw, 0)
      pose.scale.set(p.width, p.width * p.tall, p.width * p.deep)
      pose.updateMatrix()
      return pose.matrix.clone()
    })
    if (mine.length) addCliffPair(standing(geometry, rock, mine, name), null)
  }
  const shapes = []
  root.traverse((o) => {
    if (!o.isMesh) return
    if (o.name.startsWith('Outcrop')) shapes.push(o)
    else stand(o.geometry, o.name)
  })
  const standAlone = [...outcrops, ...hairpinOutcrops()]
  shapes.forEach((shape, k) => {
    const mine = standAlone.filter((_, i) => i % shapes.length === k).map((p) => {
      pose.position.set(p.x, p.y, p.z)
      pose.rotation.set(0, p.turn, 0)
      pose.scale.set(p.width, p.high, p.deep ?? p.width)
      pose.updateMatrix()
      return pose.matrix.clone()
    })
    if (mine.length) standing(shape.geometry, rock, mine, shape.name)
  })
  if (boulders.length) stand(cragGeometry(boulders[0].geometry), 'Cliff_Crag')
  for (const { geometry, material, spots: all } of boulders) {
    const old = all.filter(({ matrix: { elements: e } }) => !unseen(e[12], e[14]))
    const matrices = old.map((s) => s.matrix)
    if (!matrices.length) continue
    const plain = standing(geometry, material, matrices, 'CliffBouldersPlain')
    old.forEach((s, i) => plain.setColorAt(i, s.color))
    addCliffPair(standing(geometry, rock, matrices, 'CliffBoulders'), plain)
  }
  return spots.map((p) => ({ x: p.x, z: p.z, r: p.width * 0.4 }))
}

// Whether a boulder of this width is drawn here, in the cliffs' rock.
export function onCliff(x, z, width) {
  if (onHeadland(x, z, HEADLAND_Z0)) return true
  return cliffSpots().some((s) => s.weight > 0.5 && Math.hypot(s.x - x, s.z - z) < width / 2 + 1)
}

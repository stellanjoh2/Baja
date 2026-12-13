import * as THREE from 'three/webgpu'
import { terrainHeight } from './track.js'
import { WORLD_GROUPS } from './vehicle.js'
import { LOTS, WALL_H, SEA_WALL_H, WALL_T, PATH_W, pathLinkZ } from './neighbourhood.js'

// Builds the lots in neighbourhood.js. Swap a named group and leave its parent
// where it is. The lot origin is the pad: local +Z faces the road.

const mats = {
  stucco: new THREE.MeshStandardMaterial({ color: 0xe6ddd0, roughness: 0.88, metalness: 0 }),
  trim: new THREE.MeshStandardMaterial({ color: 0x8d5c34, roughness: 0.72, metalness: 0 }),
  shutter: new THREE.MeshStandardMaterial({ color: 0x2aa3b0, roughness: 0.5, metalness: 0.02 }),
  glass: new THREE.MeshStandardMaterial({ color: 0x1a2328, roughness: 0.25, metalness: 0.04 }),
  wood: new THREE.MeshStandardMaterial({ color: 0x6e4a30, roughness: 0.68, metalness: 0 }),
  canopy: new THREE.MeshStandardMaterial({ color: 0x1c9aab, roughness: 0.55, metalness: 0 }),
  pole: new THREE.MeshStandardMaterial({ color: 0x2a2a28, roughness: 0.6, metalness: 0.15 }),
  soil: new THREE.MeshStandardMaterial({ color: 0x6a5a3e, roughness: 0.96, metalness: 0 }),
  pave: new THREE.MeshStandardMaterial({ color: 0xc4b49a, roughness: 0.9, metalness: 0 }),
  shrub: new THREE.MeshStandardMaterial({ color: 0x3d6b45, roughness: 0.85, metalness: 0 }),
}

const VILLAS = { azul: casaAzul, palma: casaPalma, sol: casaSol, brisa: casaBrisa, nube: casaNube }

const coats = new Map()

function coat(hex, roughness) {
  const key = `${hex}:${roughness}`
  let mat = coats.get(key)
  if (!mat) {
    mat = new THREE.MeshStandardMaterial({ color: hex, roughness, metalness: 0 })
    coats.set(key, mat)
  }
  return mat
}

function tint(parts, stucco, frame) {
  return parts.map((part) => {
    if (part.mat === mats.stucco) return { ...part, mat: stucco }
    if (part.mat === mats.shutter) return { ...part, mat: frame }
    return part
  })
}

export function nearVillas(x, z, pad = 0) {
  if (LOTS.some((lot) => Math.abs(x - lot.x) < lot.hx + pad && Math.abs(z - lot.z) < lot.hz + pad)) return true
  const north = Math.max(...LOTS.map((lot) => lot.z + lot.hz)) + PATH_W + 2
  const south = Math.min(...LOTS.map((lot) => lot.z + lot.hz))
  const west = Math.min(...LOTS.map((lot) => lot.x - lot.hx))
  const east = Math.max(...LOTS.map((lot) => lot.x + lot.hx))
  return x > west - pad && x < east + pad && z > south && z < north + pad
}

function box(mat, w, h, d, x, y, z, col = false) {
  return { mat, w, h, d, x, y, z, col }
}

// y is the sill. The wall's street face is the z passed in; the frame sits just proud of it.
function windowFront(x, y, z, w, h) {
  return windowOn(x, y, z, w, h, 1)
}

function windowBack(x, y, z, w, h) {
  return windowOn(x, y, z, w, h, -1)
}

function windowOn(x, y, z, w, h, nz) {
  return [
    box(mats.glass, w, h, 0.1, x, y, z),
    box(mats.shutter, 0.28, h + 0.16, 0.12, x - w / 2 - 0.22, y - 0.08, z + nz * 0.04),
    box(mats.shutter, 0.28, h + 0.16, 0.12, x + w / 2 + 0.22, y - 0.08, z + nz * 0.04),
  ]
}

function cap(x, y, z, w, d) {
  return box(mats.trim, w, 0.4, d, x, y - 0.16, z)
}

function steps(parts, x, z0, rise, run, n, w) {
  for (let i = 0; i < n; i++) {
    parts.push(box(mats.stucco, w, rise, run, x, i * rise, z0 + (i + 0.5) * run))
  }
}

// The reference house: two-storey block, terrace wing to the west, garage and
// stair on the east, umbrellas on the wing roof.
function casaAzul() {
  const mainZ = 5.5
  const parts = [
    box(mats.stucco, 13.5, 7.8, 11, 3, 0, 0, true),
    box(mats.stucco, 9, 3.6, 9.5, -7.8, 0, 0.3, true),
    cap(3, 7.8, 0, 13.9, 11.4),
    cap(-7.8, 3.6, 0.3, 9.4, 9.9),
    box(mats.wood, 3.8, 3.1, 0.16, 6.4, 0, mainZ + 0.04),
    ...windowFront(0.2, 4.55, mainZ + 0.02, 1.15, 1.45),
    ...windowFront(2.5, 4.55, mainZ + 0.02, 1.15, 1.45),
    ...windowFront(-0.2, 1.15, mainZ + 0.02, 1.15, 1.55),
    ...windowBack(1.2, 1.15, -5.52, 1.15, 1.5),
    ...windowBack(4.6, 4.5, -5.52, 1.15, 1.4),
    ...windowBack(-7.8, 1.0, -4.48, 1.15, 1.45),
    box(mats.glass, 0.12, 2.05, 0.95, 9.82, 3.74, 4.2),
  ]
  // Loggia under the terrace wing, three dark openings toward the street.
  for (const x of [-11, -8.5, -6]) parts.push(box(mats.glass, 1.45, 2.35, 0.35, x, 0, 4.95))
  steps(parts, 10.6, 1.2, 0.44, 0.4, 8, 1.35)
  parts.push(box(mats.stucco, 1.7, 0.22, 1.8, 10.4, 3.52, 4.45))
  return parts
}

function casaPalma() {
  const front = 5
  const parts = [
    box(mats.stucco, 8.5, 7.2, 10, 0, 0, 0, true),
    box(mats.stucco, 7.2, 3.4, 7, -7.2, 0, 0.6, true),
    box(mats.stucco, 7.2, 3.4, 7, 7.2, 0, 0.6, true),
    box(mats.stucco, 4.2, 10.4, 4.2, -5.2, 0, -3.6, true),
    cap(0, 7.2, 0, 8.9, 10.4),
    cap(-7.2, 3.4, 0.6, 7.55, 7.4),
    cap(7.2, 3.4, 0.6, 7.55, 7.4),
    cap(-5.2, 10.4, -3.6, 4.55, 4.55),
    ...windowFront(-1.5, 4.2, front + 0.02, 1.05, 1.35),
    ...windowFront(1.5, 4.2, front + 0.02, 1.05, 1.35),
    ...windowFront(-7.2, 1.05, 0.6 + 3.5 + 0.02, 1.05, 1.4),
    ...windowFront(7.2, 1.05, 0.6 + 3.5 + 0.02, 1.05, 1.4),
    ...windowFront(0, 1.05, front + 0.02, 1.2, 1.7),
    ...windowBack(-1.5, 4.15, -5.02, 1.05, 1.3),
    ...windowBack(1.5, 1.1, -5.02, 1.15, 1.5),
  ]
  return parts
}

// Long house with a west tower and a low wing toward the sea.
function casaBrisa() {
  const front = 4.2
  const parts = [
    box(mats.stucco, 12.5, 7.2, 8.2, 1.2, 0, 0, true),
    box(mats.stucco, 4.2, 10.2, 4.2, -7.6, 0, -0.6, true),
    box(mats.stucco, 8.4, 3.4, 4, 1.6, 0, -4.8, true),
    cap(1.2, 7.2, 0, 12.9, 8.6),
    cap(-7.6, 10.2, -0.6, 4.55, 4.55),
    cap(1.6, 3.4, -4.8, 8.8, 4.4),
    box(mats.wood, 3.4, 2.8, 0.16, 5.2, 0, front + 0.04),
    ...windowFront(-1.2, 4.3, front + 0.02, 1.1, 1.4),
    ...windowFront(1.6, 4.3, front + 0.02, 1.1, 1.4),
    ...windowFront(1.6, 1.05, front + 0.02, 1.15, 1.5),
    ...windowBack(1.4, 1.05, -6.82, 1.1, 1.35),
    ...windowBack(-7.6, 6.3, -2.72, 0.9, 1.15),
  ]
  return parts
}

// Two wings and a street wall, open in the middle for the drive.
function casaNube() {
  const face = 7
  const parts = [
    box(mats.stucco, 5.6, 7.6, 11, -5.4, 0, 0.2, true),
    box(mats.stucco, 5.6, 4.2, 9.5, 5.4, 0, -0.8, true),
    box(mats.stucco, 6, 3.2, 3.2, -5, 0, 5.4, true),
    box(mats.stucco, 6, 3.2, 3.2, 5, 0, 5.4, true),
    cap(-5.4, 7.6, 0.2, 6, 11.4),
    cap(5.4, 4.2, -0.8, 6, 9.9),
    cap(-5, 3.2, 5.4, 6.4, 3.55),
    cap(5, 3.2, 5.4, 6.4, 3.55),
    ...windowFront(-6.2, 4.4, face + 0.02, 1.05, 1.3),
    ...windowFront(-3.8, 1.05, face + 0.02, 1.05, 1.4),
    ...windowFront(3.8, 1.05, face + 0.02, 1.05, 1.35),
    ...windowFront(6.2, 1.05, face + 0.02, 1.05, 1.35),
    ...windowBack(-5.4, 1.1, -5.32, 1.1, 1.4),
    ...windowBack(-5.4, 4.3, -5.32, 1.05, 1.2),
    ...windowBack(5.4, 1.05, -5.57, 1.1, 1.35),
  ]
  return parts
}

// Courtyard house. The street wall has a gate the truck could pass.
function casaSol() {
  const face = 7.6
  const parts = [
    box(mats.stucco, 5.2, 7, 12, -5.4, 0, 0, true),
    box(mats.stucco, 5.2, 6.2, 12, 5.4, 0, -0.3, true),
    box(mats.stucco, 5.5, 3.3, 2.8, -4.6, 0, 6.2, true),
    box(mats.stucco, 5.5, 3.3, 2.8, 4.6, 0, 6.2, true),
    cap(-5.4, 7, 0, 5.6, 12.4),
    cap(5.4, 6.2, -0.3, 5.6, 12.4),
    cap(-4.6, 3.3, 6.2, 5.85, 3.15),
    cap(4.6, 3.3, 6.2, 5.85, 3.15),
    ...windowFront(-5.6, 1.05, face + 0.02, 1.05, 1.35),
    ...windowFront(-3.2, 1.05, face + 0.02, 1.05, 1.35),
    ...windowFront(3.2, 1.05, face + 0.02, 1.05, 1.35),
    ...windowFront(5.8, 1.05, face + 0.02, 1.05, 1.35),
    ...windowFront(-5.4, 4.15, 6 + 0.02, 1.05, 1.3),
    ...windowFront(5.4, 3.7, 5.7 + 0.02, 1.05, 1.25),
    ...windowBack(-5.4, 1.1, -6.02, 1.1, 1.45),
    ...windowBack(-5.4, 4.15, -6.02, 1.05, 1.25),
    ...windowBack(5.4, 1.05, -6.32, 1.1, 1.4),
    ...windowBack(5.4, 3.55, -6.32, 1.05, 1.2),
  ]
  return parts
}

function umbrella(group, x, y, z) {
  const pole = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 2.15, 6), mats.pole)
  pole.position.set(x, y + 1.05, z)
  const canopy = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 0.08, 12), mats.canopy)
  canopy.position.set(x, y + 2.15, z)
  for (const mesh of [pole, canopy]) {
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
  }
}

function addHouse(world, parent, RAPIER, name, parts, worldX, worldY, worldZ) {
  const group = new THREE.Group()
  group.name = name
  for (const p of parts) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(p.w, p.h, p.d), p.mat)
    mesh.position.set(p.x, p.y + p.h / 2, p.z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
    if (!p.col) continue
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(worldX + p.x, worldY + p.y + p.h / 2, worldZ + p.z),
    )
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(p.w / 2, p.h / 2, p.d / 2).setCollisionGroups(WORLD_GROUPS),
      body,
    )
  }
  parent.add(group)
  return group
}

function addGarden(parent, lot, y) {
  const group = new THREE.Group()
  group.name = `Garden_${lot.id}`
  for (const bed of lot.beds) {
    const ground = terrainHeight(lot.x + bed.x, lot.z + bed.z)
    const top = Math.min(y + 0.05, ground + 0.06) - y
    const soil = new THREE.Mesh(new THREE.BoxGeometry(bed.w, 0.06, bed.d), mats.soil)
    soil.position.set(bed.x, top - 0.03, bed.z)
    soil.receiveShadow = true
    group.add(soil)
    const spots = [[bed.x, bed.z, 0.7]]
    if (bed.w > 2) {
      spots.push([bed.x - bed.w * 0.28, bed.z - bed.d * 0.22, 0.95], [bed.x + bed.w * 0.26, bed.z + bed.d * 0.18, 1.15])
    }
    for (const [x, z, h] of spots) {
      const shrub = new THREE.Mesh(new THREE.ConeGeometry(0.38, h, 5), mats.shrub)
      shrub.position.set(x, top + h / 2, z)
      shrub.castShadow = true
      group.add(shrub)
    }
  }
  parent.add(group)
}

function addDrive(parent, lot) {
  const z0 = lot.drive.toZ
  const z1 = lot.hz - WALL_T
  if (z1 - z0 < 0.4) return
  const group = new THREE.Group()
  group.name = `Pavement_${lot.id}`
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(lot.drive.w, 0.05, z1 - z0), mats.pave)
  mesh.position.set(lot.drive.x, 0.035, (z0 + z1) / 2)
  mesh.receiveShadow = true
  group.add(mesh)
  parent.add(group)
}

function subtractRange(span, cuts) {
  let parts = [span]
  for (const cut of cuts) {
    const next = []
    for (const [a, b] of parts) {
      if (cut[1] <= a || cut[0] >= b) {
        next.push([a, b])
        continue
      }
      if (cut[0] > a + 0.05) next.push([a, cut[0]])
      if (cut[1] < b - 0.05) next.push([cut[1], b])
    }
    parts = next
  }
  return parts.filter(([a, b]) => b - a > 0.35)
}

function sideCuts(lot, sign) {
  const edge = lot.x + sign * lot.hx
  const cuts = []
  for (const other of LOTS) {
    if (other.id === lot.id) continue
    const otherEdge = other.x - sign * other.hx
    if (Math.abs(edge - otherEdge) > 3) continue
    const z0 = Math.max(lot.z - lot.hz, other.z - other.hz)
    const z1 = Math.min(lot.z + lot.hz, other.z + other.hz)
    if (z1 - z0 > 0.4) cuts.push([z0 - lot.z, z1 - lot.z])
  }
  return cuts
}

function addWallRun(parent, world, RAPIER, name, segments, originX, originY, originZ, stucco) {
  if (!segments.length) return
  const group = new THREE.Group()
  group.name = name
  for (const seg of segments) {
    const alongX = seg.along === 'x'
    const w = alongX ? seg.length : WALL_T
    const d = alongX ? WALL_T : seg.length
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, seg.h, d), stucco)
    mesh.position.set(seg.x, seg.base + seg.h / 2, seg.z)
    mesh.castShadow = true
    mesh.receiveShadow = true
    group.add(mesh)
    const coping = new THREE.Mesh(new THREE.BoxGeometry(w + 0.08, 0.14, d + 0.08), mats.trim)
    coping.position.set(seg.x, seg.base + seg.h + 0.07, seg.z)
    coping.castShadow = true
    group.add(coping)
    const body = world.createRigidBody(
      RAPIER.RigidBodyDesc.fixed().setTranslation(
        originX + seg.x,
        originY + seg.base + seg.h / 2,
        originZ + seg.z,
      ),
    )
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(w / 2, seg.h / 2, d / 2).setCollisionGroups(WORLD_GROUPS),
      body,
    )
  }
  parent.add(group)
}

function seatWall(lot, y, seg) {
  const n = Math.max(2, Math.ceil(seg.length / 2))
  let drop = 0
  for (let i = 0; i <= n; i++) {
    const t = i / n - 0.5
    const lx = seg.along === 'x' ? seg.x + t * seg.length : seg.x
    const lz = seg.along === 'z' ? seg.z + t * seg.length : seg.z
    drop = Math.min(drop, terrainHeight(lot.x + lx, lot.z + lz) - y)
  }
  return { ...seg, base: drop, h: seg.h - drop }
}

function lotWalls(parent, world, RAPIER, lot, y, stucco) {
  const gap0 = lot.drive.x - lot.drive.w / 2 - 0.2
  const gap1 = lot.drive.x + lot.drive.w / 2 + 0.2
  const front = []
  for (const [a, b] of subtractRange([-lot.hx, lot.hx], [[gap0, gap1]])) {
    front.push(seatWall(lot, y, { along: 'x', x: (a + b) / 2, z: lot.hz - WALL_T / 2, length: b - a, h: WALL_H, base: 0 }))
  }
  addWallRun(parent, world, RAPIER, `Wall_${lot.id}_front`, front, lot.x, y, lot.z, stucco)
  addWallRun(parent, world, RAPIER, `Wall_${lot.id}_sea`, [
    seatWall(lot, y, { along: 'x', x: 0, z: -lot.hz + WALL_T / 2, length: lot.hx * 2, h: SEA_WALL_H, base: 0 }),
  ], lot.x, y, lot.z, stucco)
  for (const [sign, side] of [[-1, 'west'], [1, 'east']]) {
    const segments = subtractRange([-lot.hz, lot.hz], sideCuts(lot, sign)).map(([a, b]) => seatWall(lot, y, {
      along: 'z',
      x: sign * (lot.hx - WALL_T / 2),
      z: (a + b) / 2,
      length: b - a,
      h: WALL_H,
      base: 0,
    }))
    addWallRun(parent, world, RAPIER, `Wall_${lot.id}_${side}`, segments, lot.x, y, lot.z, stucco)
  }
}

function partyWalls(parent, world, RAPIER) {
  for (let i = 0; i < LOTS.length; i++) {
    for (let j = i + 1; j < LOTS.length; j++) {
      const west = LOTS[i].x < LOTS[j].x ? LOTS[i] : LOTS[j]
      const east = west === LOTS[i] ? LOTS[j] : LOTS[i]
      const x0 = west.x + west.hx
      const x1 = east.x - east.hx
      if (x1 - x0 < 0.05 || x1 - x0 > 3) continue
      const z0 = Math.max(west.z - west.hz, east.z - east.hz)
      const z1 = Math.min(west.z + west.hz, east.z + east.hz)
      if (z1 - z0 < 0.4) continue
      const y0 = Math.min(west.y, east.y)
      const y1 = Math.max(west.y, east.y)
      const highEast = east.y >= west.y
      const stucco = coat((highEast ? east : west).paint, 0.88)
      const px = highEast ? x1 + WALL_T / 2 : x0 - WALL_T / 2
      const d = z1 - z0
      const cz = (z0 + z1) / 2
      const group = new THREE.Group()
      group.name = `Wall_${west.id}_${east.id}`
      const step = y1 - y0
      if (step > 0.12) {
        const retain = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, step, d), stucco)
        retain.position.set((x0 + x1) / 2, y0 + step / 2, cz)
        retain.castShadow = true
        retain.receiveShadow = true
        group.add(retain)
        const stepBody = world.createRigidBody(
          RAPIER.RigidBodyDesc.fixed().setTranslation((x0 + x1) / 2, y0 + step / 2, cz),
        )
        world.createCollider(
          RAPIER.ColliderDesc.cuboid((x1 - x0) / 2, step / 2, d / 2).setCollisionGroups(WORLD_GROUPS),
          stepBody,
        )
      }
      const wall = new THREE.Mesh(new THREE.BoxGeometry(WALL_T, WALL_H, d), stucco)
      wall.position.set(px, y1 + WALL_H / 2, cz)
      wall.castShadow = true
      wall.receiveShadow = true
      group.add(wall)
      const coping = new THREE.Mesh(new THREE.BoxGeometry(WALL_T + 0.08, 0.14, d + 0.08), mats.trim)
      coping.position.set(px, y1 + WALL_H + 0.07, cz)
      coping.castShadow = true
      group.add(coping)
      const body = world.createRigidBody(RAPIER.RigidBodyDesc.fixed().setTranslation(px, y1 + WALL_H / 2, cz))
      world.createCollider(
        RAPIER.ColliderDesc.cuboid(WALL_T / 2, WALL_H / 2, d / 2).setCollisionGroups(WORLD_GROUPS),
        body,
      )
      parent.add(group)
    }
  }
}

const PAVE_T = 0.05
const PAVE_CLEAR = 0.08
const placedPaving = new Set()

function paveBox(group, x, z, w, d, y, pitch = 0, axis = 'x') {
  const key = `${x.toFixed(2)}:${z.toFixed(2)}:${w.toFixed(2)}:${d.toFixed(2)}`
  if (placedPaving.has(key)) return
  placedPaving.add(key)
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, PAVE_T, d), mats.pave)
  mesh.position.set(x, y, z)
  if (pitch) mesh.rotation[axis] = pitch
  mesh.receiveShadow = true
  group.add(mesh)
}

// One rectangle along X or Z. y0 and y1 are the slab centres at the two ends.
// A corner square already occupies the turn, so the run stops on that face.
function paveLeg(group, x0, z0, x1, z1, y0, y1) {
  const alongX = Math.abs(x1 - x0) >= Math.abs(z1 - z0)
  const len = alongX ? Math.abs(x1 - x0) : Math.abs(z1 - z0)
  if (len < 0.08) return
  const y = (y0 + y1) / 2
  if (alongX) {
    const rise = x0 <= x1 ? y1 - y0 : y0 - y1
    const span = Math.hypot(len, rise)
    paveBox(group, (x0 + x1) / 2, z0, span, PATH_W, y, Math.atan2(rise, len), 'z')
  } else {
    const rise = z0 <= z1 ? y1 - y0 : y0 - y1
    const span = Math.hypot(len, rise)
    paveBox(group, x0, (z0 + z1) / 2, PATH_W, span, y, -Math.atan2(rise, len), 'x')
  }
}

function gatePaths(parent) {
  const ordered = [...LOTS].sort((a, b) => a.x - b.x)
  const half = PATH_W / 2
  placedPaving.clear()
  const links = []
  for (let i = 0; i < ordered.length - 1; i++) {
    const a = ordered[i]
    const b = ordered[i + 1]
    const xa = a.x + a.drive.x
    const xb = b.x + b.drive.x
    const gy = (x) => {
      const t = Math.min(1, Math.max(0, (x - xa) / (xb - xa || 1)))
      return a.y + (b.y - a.y) * t
    }
    links.push({
      a, b, xa, xb, gy,
      za: a.z + a.hz - WALL_T,
      zb: b.z + b.hz - WALL_T,
      linkZ: pathLinkZ(a, b),
    })
  }
  // A shared corner takes the higher grade so neither run sinks into the slope.
  const landings = new Map()
  for (const link of links) {
    for (const x of [link.xa, link.xb]) {
      const key = `${x.toFixed(2)}:${link.linkZ.toFixed(2)}`
      const y = Math.max(link.gy(x - half), link.gy(x + half)) + PAVE_CLEAR
      landings.set(key, Math.max(landings.get(key) ?? -Infinity, y))
    }
  }
  for (const link of links) {
    const group = new THREE.Group()
    group.name = `Pavement_${link.a.id}_${link.b.id}`
    const yA = landings.get(`${link.xa.toFixed(2)}:${link.linkZ.toFixed(2)}`)
    const yB = landings.get(`${link.xb.toFixed(2)}:${link.linkZ.toFixed(2)}`)
    paveBox(group, link.xa, link.linkZ, PATH_W, PATH_W, yA)
    paveBox(group, link.xb, link.linkZ, PATH_W, PATH_W, yB)
    const zFace = (z) => z < link.linkZ ? link.linkZ - half : link.linkZ + half
    // The spur runs onto the drive so the joint is a step, not a dirt gap.
    const into = (z) => z < link.linkZ ? z - 0.35 : z + 0.35
    paveLeg(group, link.xa, into(link.za), link.xa, zFace(link.za), yA, yA)
    const xSign = Math.sign(link.xb - link.xa) || 1
    paveLeg(group, link.xa + xSign * half, link.linkZ, link.xb - xSign * half, link.linkZ, yA, yB)
    paveLeg(group, link.xb, into(link.zb), link.xb, zFace(link.zb), yB, yB)
    parent.add(group)
  }
}

export function addVillas(world, scene, RAPIER) {
  const neighbourhood = new THREE.Group()
  neighbourhood.name = 'Neighbourhood'
  scene.add(neighbourhood)

  for (const lot of LOTS) {
    const y = terrainHeight(lot.x, lot.z)
    const lotGroup = new THREE.Group()
    lotGroup.name = `Lot_${lot.id}`
    lotGroup.position.set(lot.x, y, lot.z)
    neighbourhood.add(lotGroup)

    const stucco = coat(lot.paint, 0.88)
    const villa = addHouse(
      world, lotGroup, RAPIER, `PlaceholderVilla_${lot.id}`,
      tint(VILLAS[lot.villa](), stucco, coat(lot.frame, 0.5)),
      lot.x, y, lot.z,
    )
    if (lot.villa === 'azul') {
      umbrella(villa, -10.2, 3.84, 0.6)
      umbrella(villa, -6.4, 3.84, -1.1)
    }
    if (lot.villa === 'brisa') umbrella(villa, 1.6, 3.4, -4.6)
    addGarden(lotGroup, lot, y)
    addDrive(lotGroup, lot)
    lotWalls(lotGroup, world, RAPIER, lot, y, stucco)
  }

  partyWalls(neighbourhood, world, RAPIER)
  gatePaths(neighbourhood)
}

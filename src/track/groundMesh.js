// The ground mesh, its collider, and which triangle lies under a point.
import { BEACHFRONT, onBeachfront, onTerrace } from '../neighbourhood.js'
import { WORLD_GROUPS } from '../vehicle.js'
import { inBay, inCoast } from './detours.js'
import { onDeepBank } from './deeps.js'
import { closest } from './nearest.js'
import { BANK_WIDTH, SHOULDER } from './profile.js'
import { islandMask } from './landform.js'
import { BAY_BANK, BAY_SHOULDER, COAST_BANK, COAST_SHOULDER } from './seaRoads.js'
import { fromFinish, paddockInside, PAVE_HALF, paveInside } from './paddockGround.js'
import { gorgeFloor, riverFloor } from './rivers.js'
import { LAKE_AT, lakeShore } from './lake.js'
import { byHairpinStep } from './hairpinStep.js'
import { curveLean } from './lean.js'
import { heightFrom, reachAt, WATER_LEVEL } from './terrain.js'
import { cornerHeight, cutAt } from './cliffCut.js'
import { turnWear } from './racingLine.js'
import { groundLayers, groundTint } from './surface.js'

// The open sea's floor is meshed too, out to the edge of the grid, so a sunk truck has something to land on:
// quads of 8 m where one can get to, 16 m further out. Past the grid lies the flat seabed quad (water.js),
// and the last row of corners comes down or up to it.
const SEABED_NEAR = 100
export const SEABED_Y = -7.5

// How many 2 m cells a quad may span.
function groundCellSpan(x, z) {
  const q = closest(x, z)
  const y = heightFrom(x, z, q)
  const land = islandMask(x, z)
  const river = riverFloor(x, z)
  const gorge = gorgeFloor(x, z)
  const inRiver = (river && river.w > 0.12) || (gorge && gorge.w > 0.12)
  const ldx = x - LAKE_AT.x
  const ldz = z - LAKE_AT.z
  const lakeR = Math.hypot(ldx, ldz)
  const lakeShoreR = lakeShore(ldx, ldz)
  const inLake = lakeShoreR >= 8 && lakeR < lakeShoreR + 36
  if (onDeepBank(x, z, y) || cutAt(x, z) > 0 || byHairpinStep(x, z, 8)) return 1
  if (y < WATER_LEVEL - 0.8 && land < 0.08 && !inRiver && !inLake && q.dist > 36) return q.dist < SEABED_NEAR ? 4 : 8
  // The terrace edge and its sand and lawns need the fine grid too.
  if (onTerrace(x, z, 6) || (z > BEACHFRONT.walkZ - 10 && onBeachfront(x, z))) return 1
  // 2 m only on the racing line, berms, canyon floor, and the pit.
  const roadside = Math.max(SHOULDER + BANK_WIDTH, reachAt(q) + 4, inCoast(q.t) ? COAST_SHOULDER.land + COAST_BANK.land + 2 : 0, inBay(q.t) ? BAY_SHOULDER.out + BAY_BANK + 2 : 0)
  if (q.dist < roadside || paddockInside(x, z) > -4) return 1
  // The gorge's banks are too steep for coarse cells.
  if (gorge && gorge.w > 0.05 && gorge.d < 18) return 1
  if (inLake || q.dist < 64 || land > 0.15) return 4
  return 8
}

// Corners of the ground mesh, in world meters.
export const GROUND = { x0: -260, x1: 260, z0: -200, z1: 200 }

export function groundGrid() {
  const { x0, x1, z0, z1 } = GROUND
  const spacing = 2
  const cols = Math.round((x1 - x0) / spacing)
  const rows = Math.round((z1 - z0) / spacing)
  const stride = cols + 1

  const spanOf = new Uint8Array(rows * cols)
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < cols; i++) {
      spanOf[j * cols + i] = groundCellSpan(x0 + (i + 0.5) * spacing, z0 + (j + 0.5) * spacing)
    }
  }

  const taken = new Uint8Array(rows * cols)
  const quads = []
  const trySize = (size) => {
    for (let j = 0; j + size <= rows; j += size) {
      for (let i = 0; i + size <= cols; i += size) {
        let ok = true
        for (let jj = j; jj < j + size && ok; jj++) {
          for (let ii = i; ii < i + size; ii++) {
            const s = spanOf[jj * cols + ii]
            if (s < size || taken[jj * cols + ii]) {
              ok = false
              break
            }
          }
        }
        if (!ok) continue
        for (let jj = j; jj < j + size; jj++) taken.fill(1, jj * cols + i, jj * cols + i + size)
        quads.push(i, j, size)
      }
    }
  }
  trySize(8)
  trySize(4)
  trySize(2)
  trySize(1)

  const used = new Uint8Array((rows + 1) * stride)
  for (let q = 0; q < quads.length; q += 3) {
    const i = quads[q]
    const j = quads[q + 1]
    const s = quads[q + 2]
    used[j * stride + i] = 1
    used[j * stride + i + s] = 1
    used[(j + s) * stride + i] = 1
    used[(j + s) * stride + i + s] = 1
  }

  const remap = new Int32Array((rows + 1) * stride)
  remap.fill(-1)
  let v = 0
  for (let n = 0; n < used.length; n++) if (used[n]) remap[n] = v++

  const at = (i, j) => remap[j * stride + i]
  const rings = []
  let extra = 0
  const collect = (ring, i0, j0, i1, j1, di, dj) => {
    let i = i0
    let j = j0
    while (i !== i1 || j !== j1) {
      const id = at(i, j)
      if (id >= 0) ring.push(id)
      i += di
      j += dj
    }
  }
  for (let q = 0; q < quads.length; q += 3) {
    const i = quads[q]
    const j = quads[q + 1]
    const s = quads[q + 2]
    const ring = []
    collect(ring, i, j, i, j + s, 0, 1)
    collect(ring, i, j + s, i + s, j + s, 1, 0)
    collect(ring, i + s, j + s, i + s, j, 0, -1)
    collect(ring, i + s, j, i, j, -1, 0)
    rings.push(ring)
    // A corner fan on an edge that finer quads have split is a vertical sliver:
    // the corner and two edge vertices share one x or one z, so the UV collapses
    // and the tangent basis streaks the ground. Those quads get an interior vertex.
    if (ring.length > 4) extra++
  }

  const count = v + extra
  const positions = new Float32Array(count * 3)
  const colors = new Float32Array(count * 3)
  const layers = new Float32Array(count * 4)
  const uvs = new Float32Array(count * 2)
  const road = new Float32Array(count * 4)
  const wear = new Float32Array(count)
  const paint = (dst, x, z) => {
    const q = closest(x, z)
    const rim = x === x0 || x === x1 || z === z0 || z === z1
    const known = cornerHeight(x, z)
    const h = Number.isNaN(known) ? heightFrom(x, z, q) : known
    const y = rim && h < WATER_LEVEL - 3 ? SEABED_Y : h
    positions[dst * 3] = x
    positions[dst * 3 + 1] = y
    positions[dst * 3 + 2] = z
    // Banking a curve moves the ground but not its paint: beach, soil and lawn stay where they were.
    const soil = curveLean(q) ? heightFrom(x, z, q, false) : y
    const col = groundTint(x, z, soil)
    colors[dst * 3] = col[0]
    colors[dst * 3 + 1] = col[1]
    colors[dst * 3 + 2] = col[2]
    layers.set(groundLayers(x, z, q, soil), dst * 4)
    wear[dst] = turnWear(x, z, q, y)
    uvs[dst * 2] = x
    uvs[dst * 2 + 1] = z
    const [end, edge] = paveInside(q)
    const tile = 2 * PAVE_HALF
    road.set([0.5 + q.lateral / tile, fromFinish(q) / tile, end, edge], dst * 4)
  }
  for (let j = 0; j <= rows; j++) {
    for (let i = 0; i <= cols; i++) {
      const dst = remap[j * stride + i]
      if (dst < 0) continue
      paint(dst, x0 + i * spacing, z0 + j * spacing)
    }
  }

  const centerOf = new Int32Array(rings.length)
  centerOf.fill(-1)
  let dst = v
  for (let r = 0; r < rings.length; r++) {
    if (rings[r].length <= 4) continue
    const i = quads[r * 3]
    const j = quads[r * 3 + 1]
    const s = quads[r * 3 + 2]
    paint(dst, x0 + (i + s * 0.5) * spacing, z0 + (j + s * 0.5) * spacing)
    centerOf[r] = dst++
  }

  const indices = new Uint32Array(rows * cols * 6)
  let t = 0
  for (let r = 0; r < rings.length; r++) {
    const ring = rings[r]
    const hub = centerOf[r]
    if (hub >= 0) {
      const n = ring.length
      for (let k = 0; k < n; k++) {
        indices[t++] = hub
        indices[t++] = ring[k]
        indices[t++] = ring[(k + 1) % n]
      }
    } else {
      const a = ring[0]
      for (let k = 1; k < ring.length - 1; k++) {
        indices[t++] = a
        indices[t++] = ring[k]
        indices[t++] = ring[k + 1]
      }
    }
  }
  const index = indices.slice(0, t)
  indexGroundFaces(positions, index, { x0, z0, spacing, cols, rows })
  return { positions, colors, layers, uvs, road, wear, indices: index }
}

// Which ground triangle covers (x, z). Built with the mesh, so a palm can sit on
// the face it is drawn on rather than the smooth height under that face.
let groundFaces = null

function indexGroundFaces(positions, indices, grid) {
  const { x0, z0, spacing, cols, rows } = grid
  const heads = new Int32Array(rows * cols)
  heads.fill(-1)
  const triOf = []
  const nextOf = []
  const tris = indices.length / 3
  for (let t = 0; t < tris; t++) {
    const ia = indices[t * 3] * 3
    const ib = indices[t * 3 + 1] * 3
    const ic = indices[t * 3 + 2] * 3
    const ax = positions[ia]
    const az = positions[ia + 2]
    const bx = positions[ib]
    const bz = positions[ib + 2]
    const cx = positions[ic]
    const cz = positions[ic + 2]
    let i0 = Math.floor((Math.min(ax, bx, cx) - x0) / spacing)
    let i1 = Math.floor((Math.max(ax, bx, cx) - x0) / spacing)
    let j0 = Math.floor((Math.min(az, bz, cz) - z0) / spacing)
    let j1 = Math.floor((Math.max(az, bz, cz) - z0) / spacing)
    if (i0 < 0) i0 = 0
    if (j0 < 0) j0 = 0
    if (i1 >= cols) i1 = cols - 1
    if (j1 >= rows) j1 = rows - 1
    for (let j = j0; j <= j1; j++) {
      const row = j * cols
      for (let i = i0; i <= i1; i++) {
        triOf.push(t)
        nextOf.push(heads[row + i])
        heads[row + i] = triOf.length - 1
      }
    }
  }
  groundFaces = { positions, indices, heads, triOf, nextOf, x0, z0, spacing, cols, rows }
}

// Height and upward normal of the ground triangle under (x, z). Null off the mesh.
export function groundFace(x, z) {
  const g = groundFaces
  if (!g) return null
  const i = Math.floor((x - g.x0) / g.spacing)
  const j = Math.floor((z - g.z0) / g.spacing)
  if (i < 0 || j < 0 || i >= g.cols || j >= g.rows) return null
  const { positions, indices } = g
  for (let n = g.heads[j * g.cols + i]; n >= 0; n = g.nextOf[n]) {
    const t = g.triOf[n]
    const ia = indices[t * 3] * 3
    const ib = indices[t * 3 + 1] * 3
    const ic = indices[t * 3 + 2] * 3
    const ax = positions[ia]
    const ay = positions[ia + 1]
    const az = positions[ia + 2]
    const bx = positions[ib]
    const by = positions[ib + 1]
    const bz = positions[ib + 2]
    const cx = positions[ic]
    const cy = positions[ic + 1]
    const cz = positions[ic + 2]
    const abx = bx - ax
    const abz = bz - az
    const acx = cx - ax
    const acz = cz - az
    const denom = abx * acz - abz * acx
    if (denom > -1e-8 && denom < 1e-8) continue
    const apx = x - ax
    const apz = z - az
    const v = (apx * acz - apz * acx) / denom
    const w = (abx * apz - abz * apx) / denom
    const u = 1 - v - w
    if (u < -1e-4 || v < -1e-4 || w < -1e-4) continue
    let nx = (by - ay) * (cz - az) - (bz - az) * (cy - ay)
    let ny = (bz - az) * (cx - ax) - (bx - ax) * (cz - az)
    let nz = (bx - ax) * (cy - ay) - (by - ay) * (cx - ax)
    const len = Math.hypot(nx, ny, nz) || 1
    nx /= len
    ny /= len
    nz /= len
    if (ny < 0) {
      nx = -nx
      ny = -ny
      nz = -nz
    }
    return { y: u * ay + v * by + w * cy, nx, ny, nz }
  }
  return null
}

export function addGroundCollider(world, RAPIER, positions, indices) {
  const groundBody = world.createRigidBody(RAPIER.RigidBodyDesc.fixed())
  world.createCollider(
    RAPIER.ColliderDesc.trimesh(positions, indices, RAPIER.TriMeshFlags.FIX_INTERNAL_EDGES).setCollisionGroups(WORLD_GROUPS),
    groundBody,
  )
  // The flat seabed round the grid: a slab along each side, its top on the drawn quad.
  const { x0, x1, z0, z1 } = GROUND
  const out = 100
  const midX = (x0 + x1) / 2
  const midZ = (z0 + z1) / 2
  const wide = (x1 - x0) / 2 + out * 2
  for (const [hx, hz, x, z] of [
    [wide, out, midX, z0 - out],
    [wide, out, midX, z1 + out],
    [out, (z1 - z0) / 2, x0 - out, midZ],
    [out, (z1 - z0) / 2, x1 + out, midZ],
  ]) {
    world.createCollider(
      RAPIER.ColliderDesc.cuboid(hx, 2, hz).setTranslation(x, SEABED_Y - 2, z).setCollisionGroups(WORLD_GROUPS),
      groundBody,
    )
  }
}

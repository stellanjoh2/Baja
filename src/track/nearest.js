// Nearest point on the centerline. Called constantly, so it keeps its scratch values between calls.
import { line, pointOn } from './centerline.js'

const SEG_N = line.length
const segAx = new Float32Array(SEG_N)
const segAz = new Float32Array(SEG_N)
const segEx = new Float32Array(SEG_N)
const segEz = new Float32Array(SEG_N)
const segL2 = new Float32Array(SEG_N)
// Segments binned on a flat grid of CELL-sized cells; cellStart/cellSegs is a CSR list per cell.
const CELL = 20
let gx0 = Infinity
let gz0 = Infinity
let gx1 = -Infinity
let gz1 = -Infinity
for (let i = 0; i < SEG_N; i++) {
  const a = line[i]
  const b = line[(i + 1) % SEG_N]
  segAx[i] = a.x
  segAz[i] = a.z
  segEx[i] = b.x - a.x
  segEz[i] = b.z - a.z
  segL2[i] = segEx[i] * segEx[i] + segEz[i] * segEz[i]
  gx0 = Math.min(gx0, Math.floor(Math.min(a.x, b.x) / CELL))
  gx1 = Math.max(gx1, Math.floor(Math.max(a.x, b.x) / CELL))
  gz0 = Math.min(gz0, Math.floor(Math.min(a.z, b.z) / CELL))
  gz1 = Math.max(gz1, Math.floor(Math.max(a.z, b.z) / CELL))
}
const GW = gx1 - gx0 + 1
const GH = gz1 - gz0 + 1
const cellStart = new Int32Array(GW * GH + 1)
const segCells = (i, visit) => {
  const ax = segAx[i]
  const az = segAz[i]
  const bx = ax + segEx[i]
  const bz = az + segEz[i]
  const ix0 = Math.floor(Math.min(ax, bx) / CELL)
  const ix1 = Math.floor(Math.max(ax, bx) / CELL)
  const iz0 = Math.floor(Math.min(az, bz) / CELL)
  const iz1 = Math.floor(Math.max(az, bz) / CELL)
  for (let ix = ix0; ix <= ix1; ix++) for (let iz = iz0; iz <= iz1; iz++) visit((iz - gz0) * GW + (ix - gx0))
}
for (let i = 0; i < SEG_N; i++) segCells(i, (c) => cellStart[c + 1]++)
for (let c = 0; c < GW * GH; c++) cellStart[c + 1] += cellStart[c]
const cellSegs = new Int32Array(cellStart[GW * GH])
{
  const fill = cellStart.slice(0, GW * GH)
  for (let i = 0; i < SEG_N; i++) segCells(i, (c) => (cellSegs[fill[c]++] = i))
}
// Rings past this many cells cover the whole grid from anywhere in the world.
const MAX_RING = Math.ceil(700 / CELL)
const seenSeg = new Uint16Array(SEG_N)
let segStamp = 1
let qBest = Infinity
let qI = 0
let qU = 0
let qDx = 0
let qDz = 0

function scanCell(ix, iz, x, z) {
  const gx = ix - gx0
  const gz = iz - gz0
  if (gx < 0 || gz < 0 || gx >= GW || gz >= GH) return
  const c = gz * GW + gx
  for (let k = cellStart[c], end = cellStart[c + 1]; k < end; k++) {
    const i = cellSegs[k]
    if (seenSeg[i] === segStamp) continue
    seenSeg[i] = segStamp
    const ex = segEx[i]
    const ez = segEz[i]
    const len2 = segL2[i]
    let u = len2 > 1e-8 ? ((x - segAx[i]) * ex + (z - segAz[i]) * ez) / len2 : 0
    if (u < 0) u = 0
    else if (u > 1) u = 1
    const dx = x - (segAx[i] + ex * u)
    const dz = z - (segAz[i] + ez * u)
    const d2 = dx * dx + dz * dz
    if (d2 < qBest) {
      qBest = d2
      qI = i
      qU = u
      qDx = dx
      qDz = dz
    }
  }
}

export function closest(x, z) {
  const ix = Math.floor(x / CELL)
  const iz = Math.floor(z / CELL)
  qBest = Infinity
  qI = 0
  qU = 0
  qDx = 0
  qDz = 0
  segStamp = (segStamp + 1) & 65535
  if (segStamp === 0) {
    seenSeg.fill(0)
    segStamp = 1
  }
  for (let ring = 0; ring < MAX_RING; ring++) {
    if (ring === 0) {
      scanCell(ix, iz, x, z)
    } else {
      for (let dx = -ring; dx <= ring; dx++) {
        scanCell(ix + dx, iz - ring, x, z)
        scanCell(ix + dx, iz + ring, x, z)
      }
      for (let dz = -ring + 1; dz <= ring - 1; dz++) {
        scanCell(ix - ring, iz + dz, x, z)
        scanCell(ix + ring, iz + dz, x, z)
      }
    }
    const bound = Math.min(
      x - (ix - ring) * CELL,
      (ix + ring + 1) * CELL - x,
      z - (iz - ring) * CELL,
      (iz + ring + 1) * CELL - z,
    )
    if (qBest <= bound * bound) break
  }
  const best = qBest
  const bi = qI
  const bu = qU
  const bdx = qDx
  const bdz = qDz
  const ex = segEx[bi]
  const ez = segEz[bi]
  const fl = Math.hypot(ex, ez) || 1
  const fx = ex / fl
  const fz = ez / fl
  const hit = pointOn(bi, bu)
  hit.dist = Math.sqrt(best)
  hit.lateral = bdx * fz - bdz * fx
  hit.fx = fx
  hit.fz = fz
  hit.yaw = Math.atan2(fx, fz)
  return hit
}

// The natural ground: hills, mesa, open country and the island outline.
import { smoothstep } from './math.js'
import { pointAtT } from './centerline.js'

function hill(x, z, cx, cz, amp, rx, rz) {
  const dx = (x - cx) / rx
  const dz = (z - cz) / rz
  return amp * Math.exp(-0.5 * (dx * dx + dz * dz))
}

// Broad mounds in world space. The road crosses them, so the lap closes
// without a seam and the ground off the racing line is the same land.
export function landform(x, z) {
  let y = Math.sin(x * 0.011 + 0.7) * 1.6 + Math.cos(z * 0.01 + x * 0.004) * 1.3
  y += hill(x, z, 103, -71, 18, 56, 48)
  y += hill(x, z, 160, 12, -2.6, 50, 40)
  y += hill(x, z, 32, 104, 21, 80, 54)
  y += hill(x, z, -140, 72, 10.5, 38, 32)
  y += hill(x, z, -78, -86, 12, 50, 38)
  y += hill(x, z, 230, -160, 12, 80, 80)
  y += hill(x, z, -215, 160, 14, 88, 88)
  y += hill(x, z, 190, 175, -6, 72, 72)
  y += hill(x, z, -235, -60, 10, 76, 76)
  y += hill(x, z, 20, -185, 8, 70, 55)
  const od = Math.hypot(x, z)
  if (od < 58) y += smoothstep(1 - od / 58) * 8
  return y + mesa(x, z)
}

// The desert in the middle of the loop stands a few meters proud of its
// surroundings, so the chicane climbs onto it from the east side and drops
// off it onto the south straight. Flat-topped (a superellipse) with a soft
// shoulder that is gone before the east road and the lake bank.
const MESA = { x: 64, z: 8, rx: 52, rz: 62, top: 0.7, edge: 0.6, rise: 4.5, north: -60, east: 116 }

function mesa(x, z) {
  const dx = (x - MESA.x) / MESA.rx
  const dz = (z - MESA.z) / MESA.rz
  const r = (dx ** 4 + dz ** 4) ** 0.25
  // The north shoulder stops short of the paddock and the start straight.
  const north = smoothstep((z - MESA.north) / 16)
  // ...and the east one stops short of the inside of the east road.
  const east = smoothstep((MESA.east - x) / 14)
  return MESA.rise * (1 - smoothstep((r - MESA.top) / MESA.edge)) * north * east
}

// Extra ridges and bowls that only fade in away from the racing line, so the
// out-of-bounds desert stops reading as a flat machine plate.
export function country(x, z) {
  let y =
    Math.sin(x * 0.021 + z * 0.015) * 3.8 +
    Math.cos(z * 0.026 - x * 0.012 + 0.9) * 3.0 +
    Math.sin(x * 0.044 - z * 0.037 + 1.7) * 1.9 +
    Math.cos(x * 0.078 + z * 0.061 + 2.4) * 1.15 +
    Math.sin(x * 0.11 - z * 0.09 + 0.3) * 0.55
  y += hill(x, z, 78, -138, 11, 38, 24)
  y += hill(x, z, -168, -18, 8.5, 32, 40)
  y += hill(x, z, 198, 88, 9.5, 36, 32)
  y += hill(x, z, -96, 138, 8, 30, 26)
  y += hill(x, z, 148, -36, -6.2, 42, 32)
  y += hill(x, z, -36, -148, 7, 34, 28)
  y += hill(x, z, -190, 40, -5, 46, 34)
  y += hill(x, z, 40, 168, 6.5, 40, 26)
  y += hill(x, z, 110, 55, -3.8, 28, 36)
  y += hill(x, z, -55, -40, 4.5, 26, 22)
  return y
}

// Irregular oval coastline elongated with the track. Returns 1 on solid land
// and 0 past the beach, so the map edge falls into open water instead of a
// rectangular shelf hanging in the void.
export function islandMask(x, z) {
  const ang = Math.atan2(z, x)
  const r = Math.hypot(x, z * 1.06)
  // Keep a wide dry apron past the berms on the short axis; elongate east-west
  // with the track, then wrinkle the shoreline so it does not read as an oval.
  const coast =
    228 +
    34 * Math.cos(ang * 2) +
    15 * Math.sin(ang * 3 + 0.45) +
    10 * Math.cos(ang * 5 - 0.9) +
    6 * Math.sin(ang * 7 + 1.8)
  return smoothstep((coast + 12 - r) / 52)
}
export const startPt = pointAtT(0)
export const START_H = landform(startPt.x, startPt.z)

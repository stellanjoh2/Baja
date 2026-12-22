// The sea floor under the lighthouse yacht, dug out so the hull floats clear of it.
import { lerp, smoothstep } from './math.js'

// Where the yacht lies. yacht.js reads these too, so the basin follows the boat.
export const YACHT_SPOT = { x: 216.86, z: -26.68 }
export const YACHT_YAW = -0.6

// The keel reaches y -3.0; the natural bottom there is as high as -2.4.
const BED = -5
// Full depth within RADIUS of the keel line, then back to the natural floor over EASE.
// The land off the port side starts about 18 m out and stays as it is.
const HALF_KEEL = 28
const RADIUS = 8
const EASE = 8
const FORE_X = Math.sin(YACHT_YAW)
const FORE_Z = Math.cos(YACHT_YAW)

export function yachtBasin(x, z, h) {
  if (h <= BED) return h
  const dx = x - YACHT_SPOT.x
  const dz = z - YACHT_SPOT.z
  const along = Math.max(Math.abs(dx * FORE_X + dz * FORE_Z) - HALF_KEEL, 0)
  const d = Math.hypot(along, dx * FORE_Z - dz * FORE_X)
  if (d >= RADIUS + EASE) return h
  return lerp(h, BED, smoothstep(1 - (d - RADIUS) / EASE))
}

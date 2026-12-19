// Level ground for the mission church inside the chicane's hairpin, as low as the ditch beside the road.
import { MISSION, MISSION_PAD } from '../missionSite.js'
import { lerp, smoothstep } from './math.js'

const RUN = 7
// Metres from the centerline: the road and its bank keep their shape up to EASE, and by FLAT the
// ground is level. That takes in the ditch, so nothing rises between it and the church.
const EASE = 9.5
const FLAT = 13.5

export function missionPad(x, z, h, q) {
  const dx = x - MISSION.x
  const dz = z - MISSION.z
  const out = Math.hypot(Math.max(MISSION_PAD.x0 - dx, dx - MISSION_PAD.x1, 0), Math.max(MISSION_PAD.z0 - dz, dz - MISSION_PAD.z1, 0)) / RUN
  if (out >= 1) return h
  return lerp(h, MISSION.y, smoothstep(1 - out) * smoothstep((q.dist - EASE) / (FLAT - EASE)))
}

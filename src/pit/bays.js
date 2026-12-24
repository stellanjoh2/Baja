// Where the pits are: the four bays of the paddock, where a truck stops for one, and the way in and out.
// Places are in the finish line's own frame: f meters past the line, l meters to its left (negative: the pit side).
import { framePoint, pointAtS, terrainHeight, TRACK_LENGTH } from '../track.js'

// Four bays centered on the finish, on the lot (f -19..19, l -34..-20). In the order of TEAM_COLORS (paddock.js).
export const BAY_FWD = [-13.8, -4.6, 4.6, 13.8]
export const BAY_LAT = -29
export const TENT = { width: 6.4, depth: 5.6 }
export const PLAYER_BAY = 3
// The nitro pump of a bay: meters ahead of the tent's middle, and toward the road from it.
export const PUMP = { f: 4.2, l: 2.9 }

const origin = framePoint(0, 0)
const ahead = framePoint(1, 0)
const FX = ahead.x - origin.x
const FZ = ahead.z - origin.z

export function toFrame(x, z) {
  const dx = x - origin.x
  const dz = z - origin.z
  return { f: dx * FX + dz * FZ, l: dx * FZ - dz * FX }
}

// The heading of a direction given in the frame, as the trucks count it (0 is +z).
export const frameYaw = (df, dl) => Math.atan2(FX * df + FZ * dl, FZ * df - FX * dl)

// A truck stops in its box out in front of its tent, on the open lot, facing the way the race goes. This far to the
// left of the finish line's middle: the crew has room on both sides, and the other trucks pass between it and the road.
export const BOX_LAT = -23.4
const PASS_LAT = -19.4

export function boxPose(bay) {
  const p = framePoint(BAY_FWD[bay], BOX_LAT)
  return { x: p.x, y: terrainHeight(p.x, p.z), z: p.z, yaw: frameYaw(1, 0) }
}

// Meters from the middle of the bay's box, or Infinity for a truck that is not on the lot around it.
export function fromBox(bay, x, z) {
  const { f, l } = toFrame(x, z)
  const past = f - BAY_FWD[bay]
  if (l > -17.5 || l < -34 || past < -9 || past > 4) return Infinity
  return Math.hypot(past, l - BOX_LAT)
}

// Where the lane leaves the road, and where a rival that wants in starts to move over (meters along the lap).
export const ENTRY_S = TRACK_LENGTH - 56
export const TURN_OFF_S = TRACK_LENGTH - 100
// Past this the lane is back on the road.
const BACK_ON = 58

const world = ([f, l]) => {
  const p = framePoint(f, l)
  return { x: p.x, z: p.z }
}
const onRoad = ([s, l]) => {
  const p = pointAtS(s)
  return { x: p.x + p.fz * l, z: p.z - p.fx * l }
}

// The way a rival drives in and out, as points in the world.
export function wayIn(bay) {
  const f = BAY_FWD[bay]
  const apron = [[-30, -14.6], [-24, -18], [-18, PASS_LAT]].filter(([at]) => at < f - 9)
  return [
    ...[[TRACK_LENGTH - 88, -2], [TRACK_LENGTH - 72, -5]].map(onRoad),
    ...[[-57, -7], [-43, -8.2], [-36, -11.6], ...apron, [f - 7.5, PASS_LAT - 0.6], [f - 3, -22.2], [f, BOX_LAT]].map(world),
  ]
}
export function wayOut(bay) {
  const f = BAY_FWD[bay]
  const apron = [[f + 4.5, BOX_LAT + 0.4], [f + 10, PASS_LAT - 0.4]].filter(([at]) => at < 21)
  return [...apron, [25, PASS_LAT], [31, -15.4], [38, -10.8], [47, -7.6], [BACK_ON + 6, -5.5], [BACK_ON + 20, -3]].map(world)
}

// Whether a place is on the way in or out of any bay, within `reach` meters. The crowd keeps off it.
let lanes = null
export function onPitLane(x, z, reach) {
  lanes ??= BAY_FWD.flatMap((_, bay) => [wayIn(bay), wayOut(bay)])
  return lanes.some((points) => points.some((b, i) => {
    if (i === 0) return false
    const a = points[i - 1]
    const dx = b.x - a.x
    const dz = b.z - a.z
    const t = Math.max(0, Math.min(1, ((x - a.x) * dx + (z - a.z) * dz) / (dx * dx + dz * dz)))
    return Math.hypot(x - a.x - dx * t, z - a.z - dz * t) < reach
  }))
}
export const backOnRoad = (x, z) => toFrame(x, z).f > BACK_ON

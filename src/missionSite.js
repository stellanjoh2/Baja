// Where the mission church stands: the middle of the chicane's hairpin, with the road on three sides.
// This file is the plan. track/missionGround.js levels the ground, mission.js builds the church and
// flora.js moves the rocks and cacti that stood here.
//
// x and z are the church's own origin, y its level ground. +Z is the front: south, toward the sun and
// the trucks coming up the east leg. y is the bottom of the ditch beside the road.
export const MISSION = { x: 62.5, y: 13.4, z: 0 }

// Level ground, in metres from the origin.
export const MISSION_PAD = { x0: -16, x1: 16, z0: -18.5, z1: 40.5 }

// Building, steps and paving, where nothing else may stand.
const KEEP = { x0: -12.2, x1: 9.4, z0: -15.8, z1: 26.8 }

// The concrete slab the church stands on, with the square in front and a walk down each side and behind.
// Metres from the origin, like the pad.
export const MISSION_SLAB = { x0: -11.4, x1: 11.25, z0: -17.45, z1: 25.2 }

// Parking in front of the square: a drive along it, then a row of bays against the bank. Open to the west.
export const MISSION_LOT = { x0: -11.4, x1: 11.25, z0: 25.2, z1: 38.2, bay: 7.4, bays: 6 }
// The sedan in one of the bays, nose to the bank.
export const MISSION_CAR = {
  x: MISSION.x + MISSION_LOT.x0 + (1.5 * (MISSION_LOT.x1 - MISSION_LOT.x0)) / MISSION_LOT.bays,
  z: MISSION.z + MISSION_LOT.z1 - 3.95,
}

export function onMissionPaving(x, z, pad = 0) {
  const dx = x - MISSION.x
  const dz = z - MISSION.z
  return [MISSION_SLAB, MISSION_LOT].some((r) => dx > r.x0 - pad && dx < r.x1 + pad && dz > r.z0 - pad && dz < r.z1 + pad)
}

// The bell tower and the nave's ridge { x, z, top }, for the helicopter to clear.
export const MISSION_TOPS = [
  { x: MISSION.x + 5.1, z: MISSION.z + 10.2, top: MISSION.y + 26 },
  { x: MISSION.x - 3, z: MISSION.z - 1, top: MISSION.y + 11.5 },
]

export function onMission(x, z, pad = 0) {
  const dx = x - MISSION.x
  const dz = z - MISSION.z
  return dx > KEEP.x0 - pad && dx < KEEP.x1 + pad && dz > KEEP.z0 - pad && dz < KEEP.z1 + pad
}

// New homes for what the scatter put here, in order. Whatever is left over is hidden, so every draw
// after it stays the same. World metres.
export const MISSION_BOULDERS = [
  { x: 62.5, z: -20.6, width: 4.6 },
  { x: 55.5, z: 44, width: 8 },
]
export const MISSION_SAGUAROS = [
  { x: 75.6, z: 17 },
  { x: 75.8, z: 32 },
  { x: 75.4, z: 25 },
  { x: 67.5, z: -18.6 },
  { x: 75.6, z: -12.8 },
  { x: 57.6, z: -19.6 },
]
export const MISSION_PEARS = [
  { x: 76, z: 5 },
  { x: 76, z: -3 },
  { x: 71, z: 41.5 },
]

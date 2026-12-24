// Ground height anywhere, built from all the pieces, and the questions the game asks about it.
import { band, hump, lerp, smoothstep, softBank } from './math.js'
import { inBay, inChicane, inCoast } from './detours.js'
import { chicaneContest, LENGTH, line, pointAtS, pointAtT } from './centerline.js'
import { closest } from './nearest.js'
import {
  BANK_START,
  BANK_WIDTH,
  DESERT_DROP,
  JUMP_LAND,
  jumpPeak,
  LIP_HEIGHT,
  LIP_WIDTH,
  OFF_LIMITS,
  RIDGE_BANK,
  ROAD_HALF,
  ROLLER_PHASE,
  ROLLER_S,
  RUT_DEPTH,
  SCRUB_HEIGHT,
  sectionAt,
  SHOULDER,
  WALL_BANK,
} from './profile.js'
import { country, islandMask, landform, START_H } from './landform.js'
import { BAY_BEACH, BAY_SHOULDER, bayAlong, bayGrade, coastGrade } from './seaRoads.js'
import { curveLean } from './lean.js'
import {
  BRIDGE_EASE,
  BRIDGE_END,
  BRIDGE_HALF,
  BRIDGE_INNER,
  bridgeAlong,
  bridgeMouth,
  bridgeOf,
  bridgePt,
  BRIDGES,
  DECK_LIFT,
  DECK_SAND,
  GORGE_EASE,
  gorgePt,
} from './bridges.js'
import { paddockGrade, paddockInside, paveInside } from './paddockGround.js'
import { gorgeCut, riverFloor } from './rivers.js'
import { centerLake } from './lake.js'
import { laneGrade, setLaneGround, villaBeach, villaTerrace } from './villaGround.js'
import { missionPad } from './missionGround.js'
import { yachtBasin } from './mooring.js'
import { digDeeps } from './deeps.js'
import { cutWall } from './cliffWalls.js'
import { bridgeBank } from './bridgeBanks.js'
import { hairpinStep } from './hairpinStep.js'
import { cutAt, cutCliffs } from './cliffCut.js'

// Wide canyons push the reset line out so their floor is drivable up to the walls.
// The beach loop pulls it in: along the park fence, so nobody cuts through, and on the outside,
// to leave room for the beach and for the rocks by the villas.
const PARK_REACH = 9.5
const SHORE_REACH = 11.8

export function reachAt(q) {
  const { w, sec } = sectionAt(q.t)
  const reach = OFF_LIMITS + (sec?.floor ?? 0) * w
  if (!inBay(q.t)) return reach
  const u = bayAlong(q)
  if (q.lateral < 0) return lerp(reach, PARK_REACH, band(u, 0.17, 0.94, 0.03))
  return lerp(reach, SHORE_REACH, band(u, 0.14, 0.97, 0.04))
}

const GRID_S = 36

setLaneGround(heightFrom)

export function heightFrom(x, z, q, leaning = true) {
  let h = landform(x, z)
  const coast = coastGrade(x, z, q)
  const bay = coast ? null : bayGrade(x, z, q)
  const graded = coast ?? bay
  const coastW = graded ? graded.w : 0
  if (graded) h = lerp(h, graded.y, coastW)
  const fromStart = Math.min(q.s, LENGTH - q.s)
  const grid = (1 - smoothstep(fromStart / GRID_S)) * (1 - smoothstep(q.dist / 22))
  h += (START_H - h) * grid

  const fromBridge = bridgeAlong(q)
  const deckFade = fromBridge <= BRIDGE_END ? 0 : smoothstep((fromBridge - BRIDGE_END) / BRIDGE_EASE)
  const ease = bridgeOf(q) === BRIDGES[1] ? GORGE_EASE[q.s > gorgePt.s ? 1 : 0] : BRIDGE_EASE
  const held = 1 - smoothstep((fromBridge - BRIDGE_END) / ease)
  const deck = held * (1 - smoothstep(Math.max(0, q.dist - ROAD_HALF) / 8))
  h += (bridgeOf(q).h - h) * deck

  const pit = smoothstep(fromStart / 30)
  const onRoad = 1 - smoothstep(Math.max(0, q.dist - ROAD_HALF) / (SHOULDER - ROAD_HALF))
  const mask = onRoad * pit
  const jumpWindow = band(q.t, jumpPeak.t - 0.04, jumpPeak.t + 0.04, 0.012)
  let jump = 0
  const ds = q.s - jumpPeak.s
  if (ds >= -16 && ds <= 0) jump = smoothstep((ds + 16) / 16)
  else if (ds > 0 && ds <= JUMP_LAND) jump = 1 - smoothstep(ds / JUMP_LAND)
  jump *= jumpWindow * 2.25

  const rollers =
    Math.sin(q.s * 0.29) * 0.9 * band(q.t, 0.118, 0.158, 0.01) +
    Math.sin((q.s - ROLLER_S) * 0.25 + ROLLER_PHASE) * 0.85 * band(q.t, 0.632, 0.665, 0.012)
  const camber = q.lateral * 0.12 * band(q.t, 0.612, 0.72, 0.02)
  h += (rollers + jump + camber) * mask
  if (leaning) h += curveLean(q)

  const trough = -RUT_DEPTH * (1 - smoothstep(q.dist / ROAD_HALF))
  const lip = LIP_HEIGHT * (1 - smoothstep(Math.abs(q.dist - ROAD_HALF - LIP_WIDTH * 0.4) / LIP_WIDTH))
  // Asphalt is laid flat, so the ruts ease out with the sand→asphalt blend.
  const paved = smoothstep(paveInside(q)[0] / 14)
  // Onto the tall bridge they ease out with the land, so the road is level from the jump to the deck.
  h += (trough * (1 - paved) * (1 - held) + lip) * deckFade

  const { w: sectionW, sec } = sectionAt(q.t)
  // Walls and ridges ease back to the plain berm where a chicane leg is about as
  // close as this road, so the ground meets the chicane's plain bank without a step.
  const steep = sectionW * (sectionW > 0 && !inChicane(q.t) && !inCoast(q.t) ? chicaneContest(x, z, q.dist) : 1)
  let drop = DESERT_DROP
  let bank = BANK_WIDTH
  let wall = 0
  if (sec?.drop) {
    drop = lerp(DESERT_DROP, sec.drop, steep)
    bank = lerp(BANK_WIDTH, RIDGE_BANK, steep)
  } else if (sec?.wall) {
    // Narrow canyons rise from the road; wide ones keep the low floor. Rise over
    // WALL_BANK so the rim eases into the plateau instead of a sheer face.
    if (!sec.floor) drop = lerp(DESERT_DROP, 0, steep)
    const at = BANK_START + sec.floor
    wall = sec.wall * steep * softBank((q.dist - at) / (WALL_BANK + sec.floor * 0.35))
  }
  // Far from the road the nearest section can flip between neighbors, so the
  // per-section shaping settles to the plain drop to keep the ground seamless.
  const far = smoothstep((q.dist - reachAt(q)) / 12)
  drop = lerp(drop, DESERT_DROP, far)
  wall *= (1 - far) * deckFade * pit
  const below = softBank((q.dist - BANK_START) / bank) * lerp(deckFade * pit, 1, far)
  const scrub =
    (Math.sin(x * 0.83 + z * 0.37) * 0.6 + Math.sin(z * 0.71 - x * 0.29 + 2.1) * 0.4) * SCRUB_HEIGHT
  h += (scrub - drop) * below * (1 - coastW) + wall

  const canyon = hump(q.t, 0.78, 0.04) * smoothstep((q.lateral - ROAD_HALF) / 18)
  h += (-12 - h) * canyon

  // Roll the far desert into natural country, then drop the island rim into the sea.
  const away = smoothstep((q.dist - 12) / 28)
  h += country(x, z) * away * (1 - coastW)
  // Other stretches of road keep their ground even if the river's footprint reaches them.
  const river = riverFloor(x, z)
  if (river && inBay(q.t)) {
    // The beach loop sets off down the river's old bank, so the cut lets go of it gradually.
    const cut = Math.max(1 - smoothstep((fromBridge - 30) / 14), smoothstep((q.dist - 12) / 14))
    h = lerp(h, Math.min(h, river.y), river.w * cut * (1 - coastW))
  } else if (river && (fromBridge < 34 || q.dist > 20)) h = lerp(h, Math.min(h, river.y), river.w)
  h = gorgeCut(x, z, h, q, fromBridge)
  h = bridgeMouth(h, q, fromBridge)
  h = paddockGrade(x, z, h, q)
  h = centerLake(x, z, h, q, heightFrom)
  const seabed = -7.5 + Math.sin(x * 0.038 + 0.5) * 1.5 + Math.cos(z * 0.044) * 1.2
  h = lerp(seabed, h, Math.max(islandMask(x, z), coastW))
  if (bay?.open) {
    const sand = bay.y - Math.max(0, q.dist - BAY_SHOULDER.out) * BAY_BEACH.slope
    h = lerp(h, Math.min(h, sand), bay.open)
  }
  // After the coast falloff, so the sea side of the terrace stays as level as the rest.
  h = villaTerrace(x, z, h, q)
  h = villaBeach(x, z, h)
  h = missionPad(x, z, h, q)
  h = yachtBasin(x, z, h)
  if (leaning) {
    h = bridgeBank(digDeeps(x, z, cutWall(h, q, reachAt(q), heightFrom), q.dist), q)
    h = hairpinStep(h, x, z, q, (ax, az) => heightFrom(ax, az, closest(ax, az)))
  }
  h = laneGrade(x, z, h, q)
  return leaning ? h - cutAt(x, z) : h
}

// Drivable surface: the ground, or the bridge deck where it spans the river.
export function terrainHeight(x, z) {
  const q = closest(x, z)
  const h = heightFrom(x, z, q)
  if (bridgeAlong(q) < BRIDGE_END && Math.abs(q.lateral) < BRIDGE_HALF) return Math.max(h, bridgeOf(q).h + DECK_LIFT)
  return h
}

// The ground before the curves were banked (lean.js), the sea was dug deeper (deeps.js)
// and the cliffs were cut (cliffWalls.js, bridgeBanks.js, hairpinStep.js, cliffCut.js). Only for deciding whether a seeded plant, rock or
// spectator fits: a spot that flips there moves every one drawn after it. Stand them on terrainHeight.
export function plotHeight(x, z) {
  const q = closest(x, z)
  const h = heightFrom(x, z, q, false)
  if (bridgeAlong(q) < BRIDGE_END && Math.abs(q.lateral) < BRIDGE_HALF) return Math.max(h, bridgeOf(q).h + DECK_LIFT)
  return h
}

// Asphalt on the bridge deck and through the finish; tires there throw no dust. The deck's sandy
// ends don't count. The height check
// keeps the riverbed below the bridge out.
export function onPavement(x, y, z) {
  const q = closest(x, z)
  const [end, edge] = paveInside(q)
  if (end > 3 && edge > 1.5) return true
  return bridgeAlong(q) < BRIDGE_END - DECK_SAND && Math.abs(q.lateral) < BRIDGE_INNER && y > bridgeOf(q).h - 1
}

// How much of the ground here is asphalt, 0 to 1, for the tires' grip. Eases in over the same stretch as the
// drawn sand-to-asphalt blend, so the grip never steps.
export function pavedShare(x, y, z) {
  const q = closest(x, z)
  const [end, edge] = paveInside(q)
  const road = smoothstep((end - 1.5) / 6) * smoothstep((edge - 0.4) / 3)
  if (road === 1 || Math.abs(q.lateral) >= BRIDGE_INNER || y <= bridgeOf(q).h - 1) return road
  return Math.max(road, smoothstep((BRIDGE_END - DECK_SAND - bridgeAlong(q)) / 6))
}

// slack: meters past the reset line that still count as in. A drop or the water never gets any.
export function isOffLimits(x, y, z, slack = 0) {
  const q = closest(x, z)
  const inPad = paddockInside(x, z) >= -2
  if (!inPad && q.dist > reachAt(q) + slack) return true
  if (!inPad && Math.hypot(x, z) < 52 && q.dist > 10 + slack) return true
  if (y < heightFrom(x, z, q) - 8) return true
  if (y < WATER_LEVEL - 0.5) return true
  return false
}

// Meters past the reset line; negative inside the drivable band.
export function pastReach(x, z) {
  const q = closest(x, z)
  return Math.min(q.dist - reachAt(q), -paddockInside(x, z))
}

// Meters from the centerline.
export function roadDistance(x, z) {
  return closest(x, z).dist
}

// Water fills the low basins and bridge canyon. Kept under the lowest road
// surface so shoreline shows without flooding the track. The ocean drive and the beach loop are
// left out: they are built to the sea, not the other way round. Lifted a metre and
// a half; docks, hulls, skis, swimmers and wakes read this and sit on it.
const WATER_CLEARANCE = 3.25
const SEA_LIFT = 1.5
function lowestRoad() {
  let low = Infinity
  for (const p of line) {
    if (inCoast(p.t) || inBay(p.t)) continue
    for (const side of [-ROAD_HALF, 0, ROAD_HALF]) {
      const x = p.x + p.fz * side
      const z = p.z - p.fx * side
      low = Math.min(low, plotHeight(x, z)) // banking a curve must not move the sea
    }
  }
  return low
}
export const WATER_LEVEL = lowestRoad() - WATER_CLEARANCE + SEA_LIFT
cutCliffs({ height: (x, z) => heightFrom(x, z, closest(x, z)), past: pastReach, water: WATER_LEVEL })

export const TRACK_LENGTH = LENGTH
export const TRACK_HALF = ROAD_HALF
export const JUMP_S = jumpPeak.s
export const BRIDGE_S = bridgePt.s
export const GORGE_S = gorgePt.s

// Debug starts partway round the lap, picked in the main menu. Nothing marks them on the map.
// Each needs about 20 m of fairly level road before it for the grid.
export const START_POINTS = [
  { name: 'Chicane', t: 0.378 },
  { name: 'Ocean drive', t: 0.4155 },
  { name: 'Waterfront', t: 0.461 },
  // Far enough back for the trucks to string out before the narrow deck.
  { name: 'Bridge', t: 0.7125 },
  { name: 'Beach loop', t: 0.825 },
].map((p) => ({ ...p, s: pointAtT(p.t).s }))

// Two columns behind the start line, or behind `lineS` metres into the lap. Slot 0 is pole.
export function gridPose(slot, lineS = LENGTH) {
  const row = Math.floor(slot / 2)
  const side = slot % 2 === 0 ? -1 : 1
  const p = pointAtS(lineS - 6 - row * 9 - (side > 0 ? 3 : 0))
  const x = p.x + p.fz * side * 2.9
  const z = p.z - p.fx * side * 2.9
  return { x, y: terrainHeight(x, z) + 0.05, z, yaw: p.yaw }
}

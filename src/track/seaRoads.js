// Grades for the two stretches down by the sea: the ocean drive and the beach loop.
import { band, lerp, smoothstep, softBank } from './math.js'
import { BAY, BRIDGE_T, COAST, inBay } from './detours.js'
import { BEFORE_BAY, LENGTH, line, pointAtS, pointAtT } from './centerline.js'
import { closest } from './nearest.js'
import { islandMask, landform } from './landform.js'

// The ocean drive carries its own grade, because the land under it runs from a 20 m hill
// to open water. Ground height is the road's height near the road and eases into the land
// around it: a bluff on the inland side, a short drop to the sea on the other.
const COAST_ROAD = 3.1
// Meters from the centerline where the ground leaves the road's height, and how far it takes to
// reach natural ground: the bluff on land, the drop where that ground is sea. The water
// meets the bank under 3 m past the edge of the road.
export const COAST_SHOULDER = { land: 7.4, sea: 6.5 }
export const COAST_BANK = { land: 13, sea: 5 }
// Share of the stretch spent going down and climbing back up.
const COAST_DOWN = 0.36
const COAST_UP = 0.56
const COAST_BOX = { x0: -80, x1: 88, z0: 52, z1: 200 }
export const coastStart = pointAtT(COAST.from)
export const coastEnd = pointAtT(COAST.to)

// 0 to 1 at a steady grade, rounded over the first and last fifth.
function steadyRamp(t) {
  const e = 0.2
  const k = 1 / (1 - e)
  if (t <= 0) return 0
  if (t >= 1) return 1
  if (t < e) return (k * t * t) / (2 * e)
  if (t > 1 - e) return 1 - (k * (1 - t) * (1 - t)) / (2 * e)
  return k * (t - e / 2)
}

const coastRoad = line
  .filter(
    (p, i) =>
      i % 2 === 0 &&
      p.x > COAST_BOX.x0 - 30 && p.x < COAST_BOX.x1 + 30 && p.z > COAST_BOX.z0 - 30 && p.z < COAST_BOX.z1,
  )
  .map((p) => {
    const u = (p.s - coastStart.s) / (coastEnd.s - coastStart.s)
    const natural = landform(p.x, p.z)
    if (u <= 0 || u >= 1) return { x: p.x, z: p.z, y: natural, on: 0 }
    const y =
      u < COAST_UP
        ? lerp(landform(coastStart.x, coastStart.z), COAST_ROAD, steadyRamp(u / COAST_DOWN))
        : lerp(COAST_ROAD, landform(coastEnd.x, coastEnd.z), steadyRamp((u - COAST_UP) / (1 - COAST_UP)))
    return { x: p.x, z: p.z, y, on: smoothstep(u / 0.06) * smoothstep((1 - u) / 0.04) }
  })

// Road height around a point and how strongly its points claim it, averaged over every leg
// nearby so the ground between two legs has no step.
function legHeight(points, x, z) {
  let sum = 0
  let y = 0
  let on = 0
  for (const p of points) {
    const w = 1 / ((p.x - x) ** 2 + (p.z - z) ** 2 + 8) ** 3
    sum += w
    y += p.y * w
    on += p.on * w
  }
  return { y: y / sum, on: on / sum }
}

// How strongly the ground follows the ocean drive (0 to 1). Null away from the stretch.
export function coastGrade(x, z, q) {
  if (x < COAST_BOX.x0 || x > COAST_BOX.x1 || z < COAST_BOX.z0 || z > COAST_BOX.z1) return null
  const natural = smoothstep((islandMask(x, z) - 0.25) / 0.5)
  const bank = lerp(COAST_BANK.sea, COAST_BANK.land, natural)
  const shoulder = lerp(COAST_SHOULDER.sea, COAST_SHOULDER.land, natural)
  const near = 1 - softBank((q.dist - shoulder) / bank)
  if (near <= 0) return null
  const leg = legHeight(coastRoad, x, z)
  return { y: leg.y, w: near * leg.on }
}

// 1 beside the ocean drive, 0 where the rest of the island's shore rules apply.
export function coastShore(q) {
  return band(q.t, COAST.from, COAST.to, 0.008) * (1 - smoothstep((q.dist - 30) / 14))
}

// The beach loop's grade, the same way: down from the bridge to the sand, level round the bay,
// and a long climb that carries on past the join so the straight has no crest to hop over.
const BAY_ROAD = 3.2
const BAY_DOWN = 0.34
const BAY_UP = 0.5
// The grade starts where the bridge's own flat ends, this far past its center, and tops out this
// far before the line.
const BAY_HEAD = 25
const BAY_TOP = 40
// Where the ground leaves the road's height, meters from the centerline. The park takes all of
// the inside.
export const BAY_SHOULDER = { out: 8, park: 26 }
export const BAY_BANK = 16
// The sand slopes from the shoulder to the water, and nothing natural stands above it.
export const BAY_BEACH = { slope: 0.14, full: 74, fade: 14 }
const BAY_BOX = { x0: -215, x1: 0, z0: -190, z1: -20 }
export const bayStart = pointAtT(BAY.from)
export const bayEnd = pointAtT(BAY.to)
const bayTop = pointAtS(LENGTH - BAY_TOP)
const bayDeck = pointAtT(BRIDGE_T)
const bayHead = pointAtS(bayDeck.s + BAY_HEAD)

// 0 at the bridge, 1 where the loop meets the straight.
export function bayAlong(q) {
  return (q.s - bayStart.s) / (bayEnd.s - bayStart.s)
}

const bayRoad = line
  .filter((p, i) => i % 2 === 0 && p.x < BAY_BOX.x1 && p.z < BAY_BOX.z1 && p.s > LENGTH / 2)
  .map((p) => {
    const u = (p.s - bayHead.s) / (bayTop.s - bayHead.s)
    const natural = landform(p.x, p.z)
    if (u <= 0 || u >= 1) return { x: p.x, z: p.z, y: natural, on: 0 }
    const y =
      u < BAY_UP
        ? lerp(landform(bayDeck.x, bayDeck.z), BAY_ROAD, steadyRamp(u / BAY_DOWN))
        : lerp(BAY_ROAD, landform(bayTop.x, bayTop.z), steadyRamp((u - BAY_UP) / (1 - BAY_UP)))
    return { x: p.x, z: p.z, y, on: smoothstep(u / 0.03) * smoothstep((1 - u) / 0.12) }
  })

// The long right-hander round the bay leans into the bend: low along the park, high toward the sea.
// Meters of height per meter across, eased in and out along the road, in shares of the loop.
const BAY_LEAN = { slope: 0.1, from: 0.2, to: 0.68, ease: 0.15 }
// Meters from the centerline where the lean starts to let go, and where it is gone: before the park
// fence on the inside, before the waterline on the outside, so both stay where they are.
const LEAN_IN = { hold: 5.2, gone: 8 }
const LEAN_OUT = { hold: 6, gone: 12 }

function bayLean(u, lateral) {
  const along = band(u, BAY_LEAN.from, BAY_LEAN.to, BAY_LEAN.ease)
  if (along <= 0) return 0
  const { hold, gone } = lateral < 0 ? LEAN_IN : LEAN_OUT
  return lateral * BAY_LEAN.slope * along * (1 - smoothstep((Math.abs(lateral) - hold) / (gone - hold)))
}

// Road height, how strongly the ground follows it, and how far the beach is opened up (0 to 1).
export function bayGrade(x, z, q) {
  if (q.s < bayHead.s || q.s > bayTop.s || x < BAY_BOX.x0 || x > BAY_BOX.x1 || z < BAY_BOX.z0 || z > BAY_BOX.z1) return null
  const u = bayAlong(q)
  const inside = q.lateral < 0 ? band(u, 0.12, 1, 0.1) : 0
  const near = 1 - softBank((q.dist - lerp(BAY_SHOULDER.out, BAY_SHOULDER.park, inside)) / BAY_BANK)
  const open =
    q.lateral > 0 ? band(u, 0.16, 0.74, 0.12) * (1 - smoothstep((q.dist - BAY_BEACH.full) / BAY_BEACH.fade)) : 0
  if (near <= 0 && open <= 0) return null
  const leg = legHeight(bayRoad, x, z)
  return { y: leg.y + bayLean(u, q.lateral), w: near * leg.on, open: open * leg.on }
}

// On the loop, in the park or on its beach: dressed by hand in flora.js, so the scatter skips it.
export function onBay(x, z) {
  const q = closest(x, z)
  return inBay(q.t) && q.dist < (q.lateral > 0 ? 44 : 34)
}

// Lap position for a scatter draw r (0 to 1). The gorge and the beach loop get no more draws than
// the stretches they replaced, so adding them left the scatter on the rest of the island where it was.
export const SCATTER_LENGTH = BEFORE_BAY.length
export function scatterS(r) {
  const s = r * SCATTER_LENGTH
  const { gorge, bay } = BEFORE_BAY
  const all = LENGTH - SCATTER_LENGTH
  if (s < gorge.from) return s
  if (s < gorge.to) return lerp(gorge.from, gorge.to + gorge.added, (s - gorge.from) / (gorge.to - gorge.from))
  if (s < bay.from) return s + gorge.added
  if (s > bay.to) return s + all
  return lerp(bay.from + gorge.added, bay.to + all, (s - bay.from) / (bay.to - bay.from))
}

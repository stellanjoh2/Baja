// How the road leans into its curves: low on the inside, high on the outside. The beach loop's long
// right-hander has its own (bayLean in seaRoads.js), and a few curves lean by themselves, on a hillside.
import { lerp, smoothstep } from './math.js'
import { LENGTH, line, pointAtT } from './centerline.js'
import { landform } from './landform.js'
import { closest } from './nearest.js'
import { bayGrade, coastGrade } from './seaRoads.js'

// `bank` is the slope the road should end up with: [t, height per meter toward +lateral], so
// a right-hander is positive and a left-hander negative. The first and last t hand back to the ground
// as it was. `out` is where the lean lets go on the outside of the curve and where it is gone, meters from the
// centerline: before the waterline and the people.
const LEANS = [
  // East S. The hill falls away to the east here, so its right-handers used to tip trucks out.
  // The bends come quickly, so the lean between them stays small.
  {
    bank: [[0.219], [0.2322, -0.03], [0.2404, 0.02], [0.249, 0.04], [0.2601, 0.03], [0.2678, -0.05], [0.2794, -0.02], [0.2929, -0.09], [0.3032, -0.095], [0.316, 0.045], [0.333, 0.045], [0.3545]],
    out: [6.7, 12],
    in: [4, 8],
  },
  // Ocean drive, the long right-hander onto the waterfront. The hilltop before it (t 0.427 to 0.44) stays as
  // it was: trucks leave the ground there, and a bank on the takeoff sends them wide into this bend. Mostly
  // the inside is lowered, since a raised edge on the sea side tipped over the ones that landed wide.
  { bank: [[0.4417], [0.4465, 0.06], [0.4538, 0.06], [0.4576]], out: [2.5, 7.5] },
  // Off the water and up the bluff.
  { bank: [[0.4646], [0.4682, 0.085], [0.4794, 0.085], [0.4836]], out: [6.6, 8] },
  // The hairpin at the top.
  { bank: [[0.4863], [0.4892, -0.085], [0.4955, -0.085], [0.4995]], out: [6.6, 9] },
  // Left-hander from the beach loop up to the finish straight.
  { bank: [[0.8835], [0.8892, -0.085], [0.8976, -0.085], [0.904]], out: [6.6, 9] },
]
// The same on the inside, unless a stretch has its own `in`. Hairpins turn round a point only 8 m in,
// where left and right swap.
const INSIDE = [5.2, 8]
const REACH = Math.max(INSIDE[1], ...LEANS.map((l) => l.out[1]))

// The slope across the road before any lean, from the ground's big shapes.
function groundSlope(p) {
  const at = (side) => {
    const x = p.x + p.fz * side
    const z = p.z - p.fx * side
    const q = closest(x, z)
    const h = landform(x, z)
    const graded = coastGrade(x, z, q) ?? bayGrade(x, z, q)
    return graded ? lerp(h, graded.y, graded.w) : h
  }
  return (at(5) - at(-5)) / 10
}

// The slope to add at each centerline sample, and where it lets go. Worked out once.
const lean = new Float32Array(line.length)
const leanEdge = new Array(line.length).fill(null)
for (const { bank, out, in: inner = INSIDE } of LEANS) {
  const knots = bank.map(([t, slope]) => ({ s: pointAtT(t).s, slope }))
  line.forEach((p, i) => {
    if (p.s <= knots[0].s || p.s >= knots.at(-1).s) return
    const k = knots.findIndex((knot) => knot.s > p.s)
    const [a, b] = [knots[k - 1], knots[k]]
    const ground = groundSlope(p)
    const add = (knot) => (knot.slope === undefined ? 0 : knot.slope - ground)
    lean[i] = lerp(add(a), add(b), smoothstep((p.s - a.s) / (b.s - a.s)))
    leanEdge[i] = { out, inner }
  })
}

function sampleAt(s) {
  let lo = 0
  let hi = line.length - 1
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1
    if (line[mid].s <= s) lo = mid
    else hi = mid - 1
  }
  return lo
}

// Meters to add to the ground at a point near the road.
export function curveLean(q) {
  if (q.dist >= REACH) return 0
  const i = sampleAt(q.s)
  const j = (i + 1) % line.length
  const edge = leanEdge[i] ?? leanEdge[j]
  if (!edge) return 0
  const s1 = j === 0 ? LENGTH : line[j].s
  const slope = lerp(lean[i], lean[j], (q.s - line[i].s) / (s1 - line[i].s || 1))
  // Raised side or lowered side.
  const [hold, gone] = slope * q.lateral > 0 ? edge.out : edge.inner
  return slope * q.lateral * (1 - smoothstep((q.dist - hold) / (gone - hold)))
}

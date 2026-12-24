// The land at the corners of both bridges: level with the deck out to a brink, then a rock face down to the water.
// It only raises ground, all of it behind the wing walls, so neither the road nor what one sees through the arches changes.
import { BRIDGE_HALF, BRIDGES, bridgeOf, DECK_LIFT, WING_END, WING_X } from './bridges.js'
import { lerp, smoothstep } from './math.js'
import { pointAtS } from './centerline.js'

// Meters from the bridge's middle: the foot of the face, and where the ground is level. One ground cell between them.
const FOOT = 19.9
const TOP = 21.9
// Level this far along the road, then easing into the land.
const ALONG = { to: 32, ease: 10 }
// How far the face at the outer side runs out on its way down.
const RUN = 2.8
const FALL = 0.03
// How wide the level ground is, in meters from the road's middle: for each bridge the near end, then the far one,
// each left (-1) and right (1) of travel. The tall bridge's left side meets the headland's wall.
const WIDE = {
  StoneBridge: { near: { '-1': 14, 1: 14 }, far: { '-1': 14, 1: 14 } },
  TallBridge: { near: { '-1': 16, 1: 18 }, far: { '-1': 17.8, 1: 20 } },
}

export function bridgeBank(h, q) {
  const bridge = bridgeOf(q)
  const past = q.s - bridge.pt.s
  const along = Math.abs(past)
  const side = Math.abs(q.lateral)
  if (along <= FOOT || along >= ALONG.to + ALONG.ease || side <= BRIDGE_HALF - 0.1) return h
  const wide = WIDE[bridge.name][past < 0 ? 'near' : 'far'][q.lateral < 0 ? -1 : 1]
  // Past the wing walls the road's shoulder is left alone.
  const inner = along < WING_END ? 1 : smoothstep((side - WING_X) / 2)
  const share = smoothstep((along - FOOT) / (TOP - FOOT)) * (1 - smoothstep((along - ALONG.to) / ALONG.ease)) * (1 - smoothstep((side - wide) / RUN)) * inner
  if (share === 0) return h
  const level = bridge.h + DECK_LIFT - Math.max(0, side - WING_X) * FALL
  return Math.max(h, lerp(h, level, share))
}

// The brinks, for cliffEdge.js: from beside the bridge along the river, round the corner and back along the road.
export function bankBrinks() {
  return BRIDGES.flatMap(({ name, pt }) => [-1, 1].flatMap((end) => [-1, 1].map((side) => {
    const wide = WIDE[name][end < 0 ? 'near' : 'far'][side]
    const at = (along, lateral) => {
      const p = pointAtS(pt.s + end * along)
      return { x: p.x + p.fz * side * lateral, z: p.z - p.fx * side * lateral }
    }
    const line = []
    for (let l = BRIDGE_HALF + 0.3; l < wide; l++) line.push(at(TOP - 0.4, l))
    for (let a = TOP; a < ALONG.to + 4; a++) line.push(at(a, wide + 0.3))
    return line
  })))
}

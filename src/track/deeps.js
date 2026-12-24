// Where trucks go off into the water the floor is dug deeper, so one sinks for the whole scene
// (cameras/sink.js) instead of landing on the bottom. Only ground already well under water moves:
// the beaches, the waterline and the shallows that just splash stay as they are.
import { clamp, lerp, smoothstep } from './math.js'

// The floor is dug from this height down, 2 m under the sea. Not worked out from WATER_LEVEL, which
// itself comes from the ground height.
const FROM = -0.7
// The flat floor of the open sea, outside the grid. Ours slopes down to it over the last meters, so it never
// climbs back up into a trench: at most `steep` meters down for each one it already lies under FROM.
// x and z are kept in step with GROUND in groundMesh.js.
export const SEABED_Y = -14
const EDGE = { x: 260, z: 200, from: 2, over: 40, steep: 1.5 }
// Near a bridge the floor stays above the feet of its piers, or they would hang in the water.
const PIERS = { clear: 19, ease: 8 }

// Seaward the sides are gentle: a steep one takes the sun differently and shows through the water.
// path: the middle of the stretch. Full depth within `radius` meters of it, none past `ease` more.
// dig: the most it goes down. steep: meters down for each meter the floor already lies under FROM.
// piers: the lowest the floor may go beside the bridge there, a little over the bottom of the model.
const DEEPS = [
  { name: 'Ocean drive', path: [[-34, 192], [40, 190], [95, 172]], radius: 24, ease: 24, dig: 12, steep: 2 },
  { name: 'Tall bridge river', path: [[-80, 76], [-90, 95], [-94, 118]], radius: 24, ease: 8, dig: 12, steep: 4, piers: -6.3 },
  { name: 'Tall bridge river mouth', path: [[-95, 160], [-90, 170], [-60, 188]], radius: 24, ease: 24, dig: 12, steep: 4 },
  { name: 'Stone bridge river, seaward', path: [[-205, 2], [-165, -10]], radius: 20, ease: 14, dig: 5, steep: 2.5, piers: -3.2 },
  { name: 'Stone bridge river, inland', path: [[-128, -22], [-108, -16]], radius: 12, ease: 6, dig: 5, steep: 2.5, piers: -3.2 },
  { name: 'Beach loop', path: [[-207, -112], [-192, -145], [-155, -178], [-138, -177]], radius: 22, ease: 24, dig: 12, steep: 2 },
  { name: 'South-east bay', path: [[95, 172], [122, 148], [146, 120], [160, 114]], radius: 20, ease: 24, dig: 12, steep: 2 },
]

// The rocks standing in the sea off the beach loop (BOULDERS in flora.js) rest on the old floor:
// it stays within `radius` meters of their middle.
const ROCKS = { ease: 12, at: [{ x: -172, z: -153, radius: 8 }, { x: -148, z: -155.8, radius: 4 }, { x: -130, z: -154.5, radius: 4 }] }

function fromPath(path, x, z) {
  let near = Infinity
  for (let i = 1; i < path.length; i++) {
    const [ax, az] = path[i - 1]
    const dx = path[i][0] - ax
    const dz = path[i][1] - az
    const t = clamp(((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz), 0, 1)
    near = Math.min(near, Math.hypot(x - ax - dx * t, z - az - dz * t))
  }
  return near
}

// 1 at the edge of the grid, 0 inside.
const nearEdge = (x, z) => 1 - smoothstep((Math.min(EDGE.x - Math.abs(x), EDGE.z - Math.abs(z)) - EDGE.from) / EDGE.over)

// h: the ground so far. roadDist: meters from the middle of the road.
export function digDeeps(x, z, h, roadDist) {
  if (h >= FROM) return h
  let down = 0
  for (const deep of DEEPS) {
    const off = fromPath(deep.path, x, z) - deep.radius
    if (off >= deep.ease) continue
    let dig = Math.min(deep.dig, (FROM - h) * deep.steep)
    if (deep.piers) dig = lerp(clamp(h - deep.piers, 0, dig), dig, smoothstep((roadDist - PIERS.clear) / PIERS.ease))
    down = Math.max(down, dig * (1 - smoothstep(off / deep.ease)))
  }
  for (const rock of ROCKS.at) down *= smoothstep((Math.hypot(x - rock.x, z - rock.z) - rock.radius) / ROCKS.ease)
  const seaward = clamp(h - SEABED_Y, 0, (FROM - h) * EDGE.steep)
  return h - lerp(down, seaward, nearEdge(x, z))
}

function inDeeps(x, z) {
  return DEEPS.some((deep) => fromPath(deep.path, x, z) < deep.radius + deep.ease + 4)
}

// Whether this spot is on the bank of a deep: too steep there for coarse ground cells, which would
// pull the dry side down with the floor.
export function onDeepBank(x, z, h) {
  return h < FROM + 3.2 && h > FROM - 4 && inDeeps(x, z)
}

// How much the floor there is shaded as if it lay flat, 0 to 1, for the same reason.
export function deepShade(x, z, y) {
  const flat = smoothstep((FROM - 1.5 - y) / 3)
  return flat > 0 && (nearEdge(x, z) > 0 || inDeeps(x, z)) ? flat : 0
}

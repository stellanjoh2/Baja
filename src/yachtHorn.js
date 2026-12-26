// The yachts blow their horns as the player's truck comes past, once each time.
import { BRIDGE, SPOT } from './yacht.js'
import { pointAtS, TRACK_LENGTH } from './track.js'

// The horn starts this far before the road is nearest to the yacht (m), so the blast rolls over the truck as it passes.
const LEAD = 40
// The truck is there when it is this near that point of the road (m), and must get this far away before the next blast.
const NEAR = 24
const AWAY = 90

// Where on the road each yacht's horn starts. The order is that of HORNS in scripts/beach_sounds.py.
export const HORN_SPOTS = [SPOT, BRIDGE].map(({ x, z }) => {
  let best = 0
  let least = Infinity
  for (let s = 0; s < TRACK_LENGTH; s += 2) {
    const p = pointAtS(s)
    const d = Math.hypot(p.x - x, p.z - z)
    if (d < least) {
      least = d
      best = s
    }
  }
  const from = pointAtS((best - LEAD + TRACK_LENGTH) % TRACK_LENGTH)
  return { yacht: { x, z }, x: from.x, z: from.z }
})

// blow(which, x, z): sounds that yacht's horn, from where it lies.
export function createYachtHorns(blow) {
  const armed = HORN_SPOTS.map(() => true)
  // Every frame of a race, with where the truck is.
  return ({ x, z }) => HORN_SPOTS.forEach((spot, i) => {
    const d = Math.hypot(x - spot.x, z - spot.z)
    if (d > AWAY) armed[i] = true
    else if (d < NEAR && armed[i]) {
      armed[i] = false
      blow(i, spot.yacht.x, spot.yacht.z)
    }
  })
}

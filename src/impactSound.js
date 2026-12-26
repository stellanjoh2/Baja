// Which metal sounds a hit on a truck's body makes, and how loud: a knock, crunching panels or a full smash, from
// how hard it was, with stone in it off a wall and a scratch on top when two trucks tear past each other.
// The takes are in public/sounds/impacts.opus, packed by scripts/impact_sounds.py, which is also where to swap one.
// They are all equally loud there. The dull thud under every hit is bump() in juice.js.
import { IMPACT_SOUNDS } from './impactSoundMap.js'
import { clamp } from './track/math.js'

// The hardest hits. The softest play at the share SOFTEST of it.
const LEVEL = 2.4
const SOFTEST = 0.3
// m/s: nothing below the first, full from the second (trucks) or the third (walls, which are met faster).
const LEAST = 1
const FULL_TRUCK = 12
const FULL_WALL = 16
// m/s from which panels crunch, and from which it is a smash.
const CRUNCH = 3.5
const SMASH = 9
// Off a wall the stone is heard throughout, and a smash joins it from here.
const SMASH_WALL = 14
const SMASH_WALL_SHARE = 0.75
// Trucks sliding past each other (m/s): the scratch starts at the first and is full at the second.
const SLIDE_FROM = 2
const SLIDE_FULL = 12
const SCRATCH_SHARE = 0.65
// One crash into a wall is reported by the bounce, the glide rule and the physics alike, up to this far apart
// (s, m). Only the first is heard, unless a later one is this many times harder.
const SAME_TIME = 0.25
const SAME_PLACE = 8
const HARDER = 1.5

// strength: how fast the two met, m/s. slide: how fast they passed each other, m/s.
export function hitSounds(strength, { wall = false, slide = 0 } = {}) {
  if (strength < LEAST) return []
  const hard = clamp((strength - LEAST) / ((wall ? FULL_WALL : FULL_TRUCK) - LEAST), 0, 1)
  const level = LEVEL * (SOFTEST + (1 - SOFTEST) * hard)
  const sounds = []
  if (strength < CRUNCH) sounds.push({ kind: 'tap', level })
  else if (wall) {
    sounds.push({ kind: 'wall', level })
    if (strength >= SMASH_WALL) sounds.push({ kind: 'smash', level: level * SMASH_WALL_SHARE })
  } else sounds.push({ kind: strength < SMASH ? 'hit' : 'smash', level })
  const tear = clamp((slide - SLIDE_FROM) / (SLIDE_FULL - SLIDE_FROM), 0, 1)
  if (tear > 0) sounds.push({ kind: 'scratch', level: LEVEL * SCRATCH_SHARE * tear })
  return sounds
}

export function createImpactPicker() {
  const last = {}
  let walls = []
  return {
    // Where a take of this kind is in the file, [start, length]. Never the same one twice in a row.
    take(kind) {
      const takes = IMPACT_SOUNDS[kind]
      let i = (Math.random() * takes.length) | 0
      if (i === last[kind]) i = (i + 1) % takes.length
      last[kind] = i
      return takes[i]
    },
    // Whether this wall hit is one already heard. now: seconds.
    heard(strength, x, z, now) {
      walls = walls.filter((hit) => now - hit.now < SAME_TIME)
      if (walls.some((hit) => Math.hypot(x - hit.x, z - hit.z) < SAME_PLACE && strength < hit.strength * HARDER)) return true
      walls.push({ strength, x, z, now })
      return false
    },
  }
}

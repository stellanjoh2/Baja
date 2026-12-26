// A lap past the two yachts sounds each horn once, just before the road is nearest to it, and again on the next lap.
import assert from 'node:assert/strict'
import { createYachtHorns } from '../src/yachtHorn.js'
import { pointAtS, TRACK_LENGTH } from '../src/track.js'

// The models can't load here.
process.on('unhandledRejection', () => {})
const heard = []
let s = 0
const pass = createYachtHorns((which, x, z) => {
  const p = pointAtS(s % TRACK_LENGTH)
  heard.push({ which, s: Math.round(s), away: Math.round(Math.hypot(p.x - x, p.z - z)) })
})
// 30 m/s at 60 frames a second, twice round.
for (; s < TRACK_LENGTH * 2; s += 0.5) pass(pointAtS(s % TRACK_LENGTH))
console.log(heard)
assert.deepEqual(heard.map((h) => h.which), [0, 1, 0, 1])
for (const h of heard) assert.ok(h.away < 100, 'the horn sounds near the yacht')
console.log('yacht horn ok')

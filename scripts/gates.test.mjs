// A race finishes wherever the truck drives in bounds, and a shortcut never skips a checkpoint.
// Run: node scripts/gates.test.mjs
import assert from 'node:assert/strict'
import { crossedGate, createRace, nextGateOnRoad, onGate } from '../src/race.js'
import { GATES, nearestOnTrack, pointAtS, pointAtT, TRACK_LENGTH as L } from '../src/track.js'

const wrap = (s) => ((s % L) + L) % L
const gap = (a, b) => { const d = wrap(b - a); return d > L / 2 ? d - L : d }

// Three laps `latAt(s)` meters to the side of the centerline, with the checks simulate.js makes each step.
function drive(latAt, speed = 35) {
  const race = createRace()
  race.phase = 'racing'
  const at = (s) => {
    const p = pointAtS(wrap(s))
    const lat = latAt(wrap(s))
    return { x: p.x + p.fz * lat, z: p.z - p.fx * lat }
  }
  let from = at(-5)
  let fromS = null
  let cuts = 0
  let d = -5
  for (; d < 3 * L + 30 && race.phase === 'racing'; d += speed / 60) {
    const to = at(d)
    race.gateLock -= 1 / 60
    GATES.forEach((g, i) => { if (crossedGate(from.x, from.z, to.x, to.z, g)) onGate(race, i) })
    const s = nearestOnTrack(to.x, to.z).s
    if (race.phase === 'racing' && fromS != null) {
      const gate = nextGateOnRoad(race, fromS, s)
      if (gate === 'passed') onGate(race, race.nextGate)
      else if (gate) cuts++
    }
    fromS = s
    from = to
  }
  return { finished: race.phase === 'finished', at: d, cuts }
}

for (const lat of [0, 4, -4, 6, -6, 7, -7, 8, -8, 9, -9]) {
  const r = drive(() => lat)
  assert.ok(r.finished && r.cuts === 0, `${lat} m wide all race: ${JSON.stringify(r)}`)
  assert.ok(Math.abs(r.at - 3 * L) < 12, `${lat} m wide finishes at the line: ${r.at - 3 * L}`)
}
// On the road, but wide past one checkpoint.
for (const g of GATES) for (const lat of [7.5, -7.5, 9, -9]) {
  const gs = pointAtT(g.t).s
  const r = drive((s) => lat * Math.max(0, Math.min(1, (40 - Math.abs(gap(gs, s))) / 15)), 45)
  assert.ok(r.finished && r.cuts === 0, `wide past ${g.name} by ${lat}`)
}

const race = createRace()
race.phase = 'racing'
GATES.forEach((g, i) => {
  race.nextGate = i
  const gs = pointAtT(g.t).s
  assert.equal(nextGateOnRoad(race, wrap(gs - 1), wrap(gs + 1)), 'passed')
  assert.equal(nextGateOnRoad(race, wrap(gs - 20), wrap(gs + 16)), 'passed', 'a clipped corner')
  assert.equal(nextGateOnRoad(race, wrap(gs - 30), wrap(gs + 31)), 'cut', 'a shortcut')
  assert.equal(nextGateOnRoad(race, wrap(gs + 1), wrap(gs - 1)), null, 'backwards')
  assert.equal(nextGateOnRoad(race, wrap(gs + 1), wrap(gs + 2)), null, 'already past')
})
console.log('gates: all passed')

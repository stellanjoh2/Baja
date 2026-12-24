// The damage rules (src/game/damage.js): what hits cost, when an engine smokes and burns, and when a truck is out.
import assert from 'node:assert/strict'
import { burnStep, createHealth, DAMAGE, FIRE, hit, hitCost, hitPeople, HITS, lastGasp, repair, SMOKE, smokeOf } from '../src/game/damage.js'

const DT = 1 / 60
const wait = (s, seconds) => { for (let t = 0; t < seconds; t += DT) burnStep(s, DT) }

// Light touches are free, harder ones cost more, up to a limit.
for (const [kind, rule] of Object.entries(HITS)) {
  assert.equal(hitCost(kind, rule.from), 0, kind)
  assert.ok(hitCost(kind, 12) < hitCost(kind, 20) || hitCost(kind, 12) === rule.most * DAMAGE, kind)
  assert.equal(hitCost(kind, 500), rule.most * DAMAGE, kind)
}
// One crash reported over several steps is paid once.
let s = createHealth()
hit(s, 'wall', 12)
const after = s.health
burnStep(s, DT)
hit(s, 'wall', 9)
assert.equal(s.health, after)
wait(s, 1)
hit(s, 'wall', 9)
assert.ok(s.health < after)

// From driving to dead always goes through a fire.
s = createHealth()
s.health = FIRE + 0.01
assert.equal(hit(s, 'wall', 100, 400), 'fire')
assert.ok(s.burning && s.health > 0)
// The rest of that crash can't finish it.
wait(s, 0.5)
assert.equal(hit(s, 'truck', 100, 400), null)
wait(s, 1.2)
assert.equal(hit(s, 'wall', 100, 400), 'out')
assert.equal(hit(s, 'truck', 30), null)

// The fire leaves time to reach the pits from anywhere on the lap at 60 km/h, and then ends it.
for (const toPit of [0, 300, 900, 1424]) {
  s = createHealth()
  s.health = 0.15
  hit(s, 'wall', 12, toPit)
  assert.ok(s.burning)
  wait(s, toPit / (60 / 3.6))
  assert.ok(!s.out, `burnt out ${toPit} m from the pits`)
  wait(s, 200)
  assert.ok(s.out)
}
// Water sets it off only at the very end: not when healthy, not when it has just caught fire.
s = createHealth()
assert.ok(!lastGasp(s))
s.health = 0.12
hit(s, 'wall', 8, 900)
assert.ok(s.burning && !lastGasp(s))
while (!lastGasp(s)) burnStep(s, DT)
assert.ok(!s.out && s.health > 0 && s.health < 0.03)
wait(s, 200)
assert.ok(lastGasp(s))
// Sheltered in the pits it waits.
s = createHealth()
s.health = 0.12
hit(s, 'wall', 8, 0)
const kept = s.health
for (let i = 0; i < 6000; i++) burnStep(s, DT, true)
assert.equal(s.health, kept)

// Mended, and untouchable for a moment.
repair(s)
assert.equal(s.health, 1)
assert.ok(!s.burning)
assert.equal(hit(s, 'wall', 30), null)
wait(s, 3)
assert.equal(hit(s, 'wall', 30), 'hurt')

s = createHealth()
assert.equal(smokeOf(s), 0)
s.health = SMOKE - 0.01
assert.ok(smokeOf(s) > 0.3)
s = createHealth()
hitPeople(s, 40)
assert.ok(s.health > 0.85)
// A crowd sets an engine on fire at worst. It never ends a truck.
for (let i = 0; i < 80; i++) { hitPeople(s, 40, 400); s.shield = 0 }
assert.ok(s.burning && !s.out && s.health > 0)
console.log('damage ok')

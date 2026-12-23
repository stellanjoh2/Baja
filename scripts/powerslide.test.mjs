// What counts as a good powerslide. Run: node scripts/powerslide.test.mjs
import assert from 'node:assert/strict'
import { createPowerslide } from '../src/game/powerslide.js'

const DT = 1 / 60
// Each part: [seconds, what differs from a good right-hand slide at 20 m/s, 40° of bend a second].
function run(parts) {
  const ends = []
  let failed = 0
  let lost = 0
  const slide = createPowerslide((good) => ends.push(good), () => failed++, () => lost++)
  let course = 0
  for (const [seconds, change = {}] of parts) {
    if (change.respawn) slide.reset()
    const s = { sliding: true, dir: 1, angle: 0.4, speed: 20, rate: 0.7, offRoad: false, hit: false, ...change }
    for (let t = 0; t < seconds; t += DT) {
      course -= s.dir * s.rate * DT
      slide.step(DT, { ...s, vx: Math.sin(course) * s.speed, vz: Math.cos(course) * s.speed })
    }
  }
  return { ends, failed, lost, charge: slide.charge }
}
const judge = (...parts) => run(parts).ends
const fails = (...parts) => run(parts).failed
const straight = { sliding: false, angle: 0, rate: 0 }
const out = [2, straight]

assert.deepEqual(judge([3], out), [true], 'a long clean slide')
assert.deepEqual(judge([3, { dir: -1 }], out), [true], 'and to the left')
assert.deepEqual(judge([3]), [], 'nothing is said while it lasts')
assert.deepEqual(judge([1.2], out), [false], 'too short')
assert.deepEqual(judge([3, { angle: 0.18 }], out), [false], 'too shallow')
assert.deepEqual(judge([3, { rate: 0.1 }], out), [false], 'down a straight')
assert.deepEqual(judge([0.6], [0.6, { dir: -1 }], [0.6], [0.6, { dir: -1 }], out), [true], 'linked round an S')
assert.deepEqual(judge([1.3], [0.2, { sliding: false }], [1.3], out), [true], 'a short correction does not split it')
assert.deepEqual(judge([1.3], [0.5, { sliding: false }], [1.3], out), [true], 'nor does a longer countersteer')
assert.deepEqual(judge([1.3], [0.9, { sliding: false }], [1.3], out), [false, false], 'a real break does')
assert.deepEqual(judge([2.5], [DT, { hit: true }], [0.5], out), [false], 'a hit')
assert.deepEqual(judge([2.5], [0.1, { sliding: false, hit: true }], out), [false], 'a hit on the way out')
assert.deepEqual(judge([2], [0.8, { offRoad: true }], out), [false], 'off the road')
assert.deepEqual(judge([2.8], [0.2, { offRoad: true }], out), [true], 'a wheel over the edge is fine')
assert.deepEqual(judge([3], [2, { ...straight, speed: 9 }]), [false], 'lost its speed')
assert.deepEqual(judge([2.5], [1, { ...out[1], respawn: true }]), [], 'a respawn')
// The way out
assert.deepEqual(judge([3], [0.35, straight]), [], 'nothing is said until it is over')
assert.deepEqual(judge([3], [0.35, straight], [DT, { ...straight, hit: true }], out), [false], 'a crash right after')
assert.deepEqual(judge([3], [0.5, straight]), [true], 'paid within half a second')
assert.deepEqual(judge([3], [0.6, straight], [DT, { ...straight, hit: true }], out), [true], 'a crash well after')
assert.deepEqual(judge([2.6], [0.4, { offRoad: true }], [0.2, { ...straight, offRoad: true }], out), [false], 'off the road right after')
assert.deepEqual(judge([3], [0.3, straight], [2, { ...straight, angle: 1.2 }]), [false], 'a spin right after')
assert.deepEqual(judge([3], [0.4, straight], [3, { dir: -1 }], out), [true, true], 'straight into the next slide')
assert.deepEqual(judge([3], [0.3, straight], [2, { ...straight, respawn: true }]), [], 'a respawn on the way out')

// When a failure is told
assert.equal(fails([3], out), 0, 'not after a good one')
assert.equal(fails([1.2], out), 0, 'not when it just ends early')
assert.equal(fails([0.5], [DT, { hit: true }], out), 0, 'not for a slide that barely began')
assert.equal(fails([3, { rate: 0.05 }], [DT, { hit: true }], out), 0, 'not on a straight')
assert.equal(fails([1.5], [DT, { hit: true }]), 1, 'at once when it hits something')
assert.equal(fails([1.5], [DT, { hit: true }], [1], [DT, { hit: true }], out), 1, 'only once a slide')
assert.equal(fails([2], [0.6, { offRoad: true }], out), 1, 'off the road')
assert.equal(fails([3], [0.3, straight], [DT, { ...straight, hit: true }]), 1, 'a crash right after a good one')
assert.equal(fails([1.4], [0.6, straight], [DT, { ...straight, hit: true }], out), 1, 'a crash right after a short one')
assert.equal(fails([3], [0.3, straight], [2, { ...straight, angle: 1.2 }]), 1, 'a spin right after')
assert.equal(fails([3], [0.3, straight], [2, { ...straight, speed: 0.5 }]), 1, 'spun to a stop')
assert.equal(fails([2.5], [1, { ...out[1], respawn: true }]), 0, 'not after a respawn')

// The meter
const charge = (...parts) => run(parts).charge
const losses = (...parts) => run(parts).lost
assert.equal(charge([1, straight]), 0, 'empty when driving straight')
assert.ok(charge([0.5]) > 0.2 && charge([1]) > charge([0.5]) && charge([1.5]) < 1, 'grows with the slide')
assert.equal(charge([2.5]), 1, 'full when it would pay')
assert.ok(charge([3, { angle: 0.18 }]) < 1, 'never full when too shallow')
assert.ok(charge([3, { rate: 0.1 }]) < 0.5, 'nor down a straight')
assert.equal(charge([3], [0.4, straight]), 1, 'stays full on the way out')
assert.equal(charge([3], out), 0, 'empty once paid')
assert.equal(charge([1.5], [DT, { hit: true }], [1]), 0, 'and once ruined')
assert.equal(losses([3], out), 0, 'nothing lost on a good one')
assert.equal(losses([1.5], out), 1, 'lost when it ends early')
assert.equal(losses([0.5], out), 0, 'a short one just goes away')
assert.equal(losses([1.5], [DT, { hit: true }], [1], out), 1, 'lost once when it hits something')
assert.equal(losses([1.4], [0.7, straight], [DT, { ...straight, hit: true }], out), 1, 'and once when it ended early first')
console.log('powerslide checks passed')

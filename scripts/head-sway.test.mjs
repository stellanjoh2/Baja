// The drivers' heads go the right way in turns, braking, jumps, landings and crashes, stay inside their limits, look the
// same at any frame rate and come to rest. Run: node scripts/head-sway.test.mjs
import assert from 'node:assert/strict'
import { SWAY, createSway } from '../src/headSway.js'

const UP = { x: 0, y: 1, z: 0 }

// accel(t): the truck's acceleration in its own frame, [left, up, ahead] in m/s2.
function run(accel, seconds, fps = 60) {
  const sway = createSway()
  const seen = { side: [0, 0], ahead: [0, 0], lift: [0, 0] }
  const dt = 1 / fps
  let last = { side: 0, ahead: 0, lift: 0 }
  for (let i = 0; i < Math.round(seconds * fps); i++) {
    const [x, y, z] = accel(i * dt).map((a) => a * dt)
    sway.update(dt, { x, y, z }, UP)
    for (const key in seen) {
      const v = sway.out[key]
      assert.ok(Number.isFinite(v))
      const most = (key === 'lift' ? 0.7 : 5.5) * dt
      assert.ok(Math.abs(v - last[key]) <= most, `${key} snaps by ${v - last[key]} in a frame`)
      seen[key] = [Math.min(seen[key][0], v), Math.max(seen[key][1], v)]
    }
    last = { ...sway.out }
  }
  return { seen, end: { ...sway.out } }
}
// A knock of dv m/s spread over 0.05 s.
const knock = (t, at, dv) => (t >= at && t < at + 0.05 ? dv / 0.05 : 0)
const show = (name, { seen }) => console.log(name.padEnd(28), Object.entries(seen)
  .map(([k, [a, b]]) => (k === 'lift' ? `lift ${(a * 100).toFixed(1)} to ${(b * 100).toFixed(1)} cm` : `${k} ${a.toFixed(2)} to ${b.toFixed(2)}`)).join('   '))

const turn = run((t) => [t < 1.5 ? 10 : 0, 0, 0], 5)
show('left turn', turn)
assert.ok(turn.seen.side[0] < -0.17, 'a left turn throws the head right')
assert.ok(turn.seen.side[1] > 0.03, 'and it swings back past the middle')

const brake = run((t) => [0, 0, t < 1 ? -9 : 0], 5)
show('braking', brake)
assert.ok(brake.seen.ahead[1] > 0.17, 'braking throws the head forward')

const jump = run((t) => [0, (t > 0.2 && t < 1 ? -9.81 : 0) + knock(t, 1, 7), 0], 6)
show('jump and landing', jump)
assert.ok(jump.seen.lift[1] > 0.015, 'the head floats in the air')
assert.ok(jump.seen.lift[0] < -0.015 && jump.seen.ahead[1] > 0.17, 'and dives on the landing')

const bump = run((t) => [0, knock(t, 0.2, 1.2) + knock(t, 0.35, -1.2), 0], 5)
show('small bump', bump)
assert.ok(bump.seen.ahead[1] < 0.15, 'a small bump is only a small nod')

const crash = run((t) => [knock(t, 0.2, 12), 0, knock(t, 0.2, -20)], 6)
show('crash', crash)
for (const [name, { seen, end }] of Object.entries({ turn, brake, jump, bump, crash })) {
  assert.ok(Math.max(-seen.side[0], seen.side[1]) <= SWAY.side, `${name}: too far to the side`)
  assert.ok(seen.ahead[1] <= SWAY.ahead + SWAY.side * SWAY.sideAhead, `${name}: too far ahead`)
  assert.ok(seen.ahead[0] >= -SWAY.back, `${name}: into the headrest`)
  assert.ok(Math.abs(end.side) + Math.abs(end.ahead) + Math.abs(end.lift) < 0.01, `${name}: doesn't come to rest`)
}
// The same drive at other frame rates.
const drive = (t) => [6 * Math.sin(t * 2), knock(t, 1, 5), knock(t, 2, -6)]
const at60 = run(drive, 4)
for (const fps of [20, 30, 120, 240]) {
  const other = run(drive, 4, fps)
  for (const key of ['side', 'ahead']) for (const k of [0, 1]) {
    assert.ok(Math.abs(other.seen[key][k] - at60.seen[key][k]) < 0.035, `${key} differs at ${fps} fps: ${other.seen[key][k]} and ${at60.seen[key][k]}`)
  }
}
console.log('ok')

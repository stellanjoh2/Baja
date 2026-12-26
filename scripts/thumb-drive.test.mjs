// What a finger on the one-thumb controller does. Run: node scripts/thumb-drive.test.mjs
import assert from 'node:assert/strict'
import { createThumbDrive, THUMB } from '../src/thumbDrive.js'
import { NITRO } from '../src/vehicle.js'

const VIEW = { width: 390, height: 844 }
const FRAME = 1000 / 60

// A finger on a drive. Moves are spread over their time as a 60 Hz screen sends them; steps go on all the while,
// several a frame, as the game's do.
function rig({ stepping = true, ...options } = {}) {
  const heard = { reverse: 0, denied: 0 }
  const drive = createThumbDrive({ onReverse: () => heard.reverse++, onDenied: () => heard.denied++, ...options })
  let now = 1000
  let x = 0
  let y = 0
  let boosts = 0
  let was = false
  const watch = () => {
    if (drive.out.nitro && !was) boosts++
    was = drive.out.nitro
  }
  const step = () => {
    if (stepping) for (let i = 0; i < 3; i++) drive.step(now)
    watch()
  }
  const r = {
    drive,
    heard,
    out: drive.out,
    get boosts() { return boosts },
    get now() { return now },
    down(px, py, view = VIEW) {
      x = px
      y = py
      drive.down(1, x, y, now, view)
      watch()
      return r
    },
    // By dx, dy in ms.
    by(dx, dy, ms) {
      const frames = Math.max(1, Math.round(ms / FRAME))
      const from = { x, y }
      for (let i = 1; i <= frames; i++) {
        now += ms / frames
        x = from.x + (dx * i) / frames
        y = from.y + (dy * i) / frames
        drive.move(1, x, y, now)
        watch()
        step()
      }
      return r
    },
    // Still, with no events at all.
    wait(ms) {
      for (let t = 0; t < ms; t += FRAME) {
        now += FRAME
        step()
      }
      return r
    },
    up() {
      drive.up(1)
      watch()
      return r
    },
  }
  return r
}
const still = { steer: 0, gas: false, brake: false, nitro: false }

assert.equal(THUMB.tankNeeded, NITRO.minStart, 'the flick asks for what the nitro needs')

// Hold to drive, from either side of the screen
for (const x of [90, 195, 300]) {
  const r = rig().down(x, 700)
  assert.deepEqual(r.out, { ...still, gas: true }, `gas at once, wheels straight, at ${x}`)
  assert.equal(r.by(65, 0, 200).out.steer, 1, 'full lock to the right')
  assert.equal(r.by(-130, 0, 300).out.steer, -1, 'and to the left')
  r.by(65, 0, 200)
  assert.ok(Math.abs(r.out.steer) < 1e-9, 'straight again back in the middle')
  assert.equal(r.boosts, 0)
}

// Steering
{
  const r = rig().down(195, 700)
  assert.equal(r.by(6, 0, 50).out.steer, 0, 'the first 6 points do nothing')
  const small = r.by(4, 0, 50).out.steer
  assert.ok(small > 0 && small < 0.08, 'and there is no jump after them')
  let last = small
  for (let i = 0; i < 55; i++) {
    const { steer } = r.by(1, 0, FRAME).out
    assert.ok(steer > last && steer - last < 0.04, 'smooth all the way')
    last = steer
  }
  assert.equal(last, 1)
  assert.equal(r.by(200, 0, 200).out.steer, 1, 'and no further')
}
{
  const at = (kmh, dx) => {
    const r = rig()
    r.drive.setSpeed(kmh)
    return r.down(195, 700).by(dx, 0, 100).out.steer
  }
  assert.ok(at(150, 30) < at(0, 30), 'gentler at speed')
  assert.equal(at(150, 65), 1, 'with the same full lock')
}

// A long turn with a boost in the middle of it
{
  const r = rig().down(120, 720).by(40, 0, 150).wait(2000)
  const { steer } = r.out
  assert.ok(steer > 0.4)
  r.by(0, -60, 100)
  assert.equal(r.out.nitro, true, 'the flick boosts')
  assert.equal(r.out.steer, steer, 'on the same steering')
  assert.equal(r.out.gas, true)
  r.wait(THUMB.burstMs - 100)
  assert.equal(r.out.nitro, true)
  r.wait(200)
  assert.equal(r.out.nitro, false, 'one burst, ended with the finger still')
  assert.equal(r.out.steer, steer)
  r.wait(3000)
  assert.equal(r.boosts, 1)
  r.by(0, 50, 300).wait(200).by(0, -60, 100)
  assert.equal(r.boosts, 2, 'and another flick is another burst')
  r.by(0, 60, 100).by(0, -60, 100)
  assert.equal(r.boosts, 2, 'not one while it burns')
}
assert.equal(rig().down(195, 700).wait(500).by(20, -60, 110).boosts, 1, 'a flick on a slant')
assert.equal(rig().down(195, 700).by(0, -50, 170).boosts, 1, 'a slower one, in time')
assert.equal(rig().down(195, 700).by(0, -44, 100).boosts, 0, 'a short one')
assert.equal(rig().down(195, 700).wait(500).by(0, -300, 1500).boosts, 0, 'a slow drift up')

// Quick corrections: a thumb swings in an arc, so it rises and falls as it sweeps
{
  const r = rig().down(195, 700)
  for (let i = 0; i < 12; i++) r.by(i % 2 ? 110 : -110, i % 2 ? 35 : -35, 120)
  assert.equal(r.boosts, 0, 'no boost')
  assert.equal(r.heard.reverse, 0, 'no reverse')
  for (let i = 0; i < 6; i++) r.by(60, -50, 90).by(-60, 50, 90)
  assert.equal(r.boosts, 0, 'nor with a steep arc')
}

// Reverse
{
  const r = rig().down(195, 600).by(0, 60, 80)
  assert.equal(r.out.brake, false, 'not at once')
  r.wait(170)
  assert.deepEqual(r.out, { ...still, brake: true }, 'after a still 150 ms')
  assert.equal(r.heard.reverse, 1)
  assert.equal(r.by(-40, 0, 100).out.steer < -0.4, true, 'steering stays')
  assert.equal(r.by(0, -25, 100).out.brake, true, 'still reversing 35 below')
  r.by(0, -70, 100)
  assert.deepEqual([r.out.gas, r.out.brake, r.boosts], [true, false, 0], 'gas again, and the way up is no boost')
  r.by(0, -60, 100)
  assert.equal(r.boosts, 0, 'nor the rest of the same movement')
  r.wait(200).by(0, -60, 100)
  assert.equal(r.boosts, 1, 'a flick of its own is')
}
{
  const r = rig().down(195, 600).by(0, 70, 60).by(0, -70, 60)
  assert.deepEqual([r.boosts, r.heard.reverse], [0, 0], 'a dip and back is neither')
  const s = rig().down(195, 600).by(0, 50, 60).wait(1000)
  assert.equal(s.out.brake, false, 'too short a pull')
  const b = rig().down(195, 600).by(0, -60, 100)
  assert.equal(b.out.nitro, true)
  b.by(0, 130, 100).wait(170)
  assert.deepEqual(b.out, { ...still, brake: true }, 'reverse ends a burst')
}
// Out of a crash: back up on lock, then away again
{
  const r = rig().down(280, 640).by(60, 65, 150).wait(1500)
  assert.ok(r.out.brake && r.out.steer > 0.8)
  r.by(-120, -65, 160).wait(1000)
  assert.ok(r.out.gas && r.out.steer < -0.8 && !r.out.brake)
  assert.equal(r.boosts, 0)
}

// Edges and the bottom
for (const [x, dir] of [[8, 1], [382, -1]]) {
  const r = rig().down(x, 700)
  assert.equal(r.out.steer, 0, 'nothing by itself at the edge')
  assert.ok(Math.abs(r.by(5 * dir, 0, 60).out.steer) === 0, 'nor from a wobble')
  assert.equal(r.by(60 * dir, 0, 100).out.steer, dir, 'the open side has its full slide')
  assert.equal(r.drive.touch.originX, x, 'and the middle stays where the finger landed')
}
{
  const r = rig().down(40, 700)
  assert.equal(r.by(-36, 0, 100).out.steer, -1, 'full lock in the room there is')
}
{
  const r = rig().down(195, VIEW.height - 44)
  assert.equal(r.drive.touch.pull, 40)
  assert.equal(r.by(0, 41, 60).wait(200).out.brake, true, 'reverse fits above the bottom')
  assert.equal(r.by(0, -18, 60).out.brake, true)
  assert.equal(r.by(0, -4, 60).out.gas, true, 'and gives gas back in step')
}
assert.equal(rig().down(195, VIEW.height - 5).by(0, -200, 200).boosts, 0, 'swiping the app away is no boost')
assert.equal(rig().down(195, VIEW.height - 5).wait(300).by(0, -60, 100).boosts, 1, 'a finger resting there can')

// The tank
{
  const r = rig()
  r.drive.setTank(0.1)
  r.down(195, 700).by(0, -60, 100)
  assert.deepEqual([r.boosts, r.heard.denied], [0, 1], 'an empty tank says so, once')
  r.drive.setTank(0.5)
  r.wait(300)
  assert.equal(r.boosts, 0, 'and does not come later by itself')
  assert.equal(r.by(0, -60, 100).boosts, 1)
}

// Before GO a finger may be down already
{
  const r = rig()
  r.drive.setLive(false)
  r.down(195, 700).by(0, -60, 100)
  assert.deepEqual([r.out.gas, r.boosts], [true, 0])
  r.drive.setLive(true)
  assert.equal(r.wait(300).out.gas, true)
}

// A second finger
{
  const r = rig().down(120, 700).by(40, 0, 100)
  const before = { ...r.out }
  assert.equal(r.drive.down(2, 300, 650, r.now, VIEW), false)
  r.drive.move(2, 200, 400, r.now + 20)
  r.drive.up(2)
  assert.deepEqual(r.out, before, 'changes nothing')
  assert.equal(r.up().out.gas, false)
}

// Letting go, from every state, and whatever ends it
for (const end of ['up', 'cancel']) {
  for (const into of [(r) => r.by(50, 0, 100), (r) => r.by(50, -60, 100), (r) => r.by(50, 60, 100).wait(300), (r) => r.by(0, 60, 100)]) {
    const r = into(rig().down(195, 640))
    end === 'up' ? r.up() : r.drive.cancel()
    assert.deepEqual(r.out, still)
    r.drive.move(1, 100, 500, r.now + 10)
    assert.deepEqual(r.wait(1000).out, still, 'nothing sticks or comes back')
    r.down(250, 700)
    assert.deepEqual(r.out, { ...still, gas: true }, 'a new touch starts fresh')
    assert.deepEqual([r.drive.touch.originX, r.drive.touch.originY], [250, 700])
    assert.deepEqual(r.wait(500).out, { ...still, gas: true })
  }
}

// A hitch: the steps run on, then what the finger did meanwhile arrives with its own times
{
  const r = rig().down(195, 700).wait(100)
  const from = r.now
  r.drive.step(from + 400)
  r.drive.move(1, 195, 640, from + 390)
  r.drive.step(from + 400)
  assert.equal(r.out.nitro, false, 'a slow drift during it is no flick')
}

console.log('thumb-drive: ok')

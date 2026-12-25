// Every race driver's head fits the body and the cab: right format, foot of the neck down in the collar and narrower than
// it at any head turn, helmet clear of the roof. Run it after adding a head.
// Run: node scripts/race-driver.test.mjs
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { CAB_RAISE } from '../src/cab.js'
import { SWAY } from '../src/headSway.js'
import { HEADS } from '../src/raceDriver.js'

const ROOF = 2.568 + CAB_RAISE
const AIR = 0.05
// The collar in the chassis' space: middle, and the height the neck has to reach below.
const COLLAR = [0.4, 1.935, -0.045]
const SEAT = [0.4, 1.2, 0.05]
const SEAT_SCALE = 0.78
const JOINT = [0, 0.977849, -0.096945]
// The neck joint, which the head sways from.
const NECK = [0, 0.873875, -0.070388]
const REST = [0, -0.012224, -0.096627]

function readModel(url) {
  const file = readFileSync(new URL(`../public${url}`, import.meta.url))
  const size = file.readUInt32LE(12)
  const json = JSON.parse(file.subarray(20, 20 + size))
  const body = file.subarray(28 + size)
  assert.equal(json.meshes.length, 1, `${url}: one mesh`)
  const [primitive, ...more] = json.meshes[0].primitives
  assert.equal(more.length, 0, `${url}: one material`)
  const node = json.nodes.find((n) => n.mesh === 0)
  assert.ok(!node.translation && !node.rotation && !node.scale && !node.matrix, `${url}: transforms applied`)
  const at = json.accessors[primitive.attributes.POSITION]
  const start = (json.bufferViews[at.bufferView].byteOffset ?? 0) + (at.byteOffset ?? 0)
  const points = Array.from({ length: at.count }, (_, i) => [0, 1, 2].map((k) => body.readFloatLE(start + i * 12 + k * 4)))
  const view = json.bufferViews[json.images[0].bufferView]
  const picture = body.subarray(view.byteOffset, view.byteOffset + view.byteLength)
  if (json.images[0].mimeType === 'image/png') {
    assert.equal(picture[25], 6, `${url}: the picture needs alpha, which marks the paint`)
    assert.ok(picture.readUInt32BE(16) <= 512, `${url}: picture too large`)
  }
  return { points, triangles: json.accessors[primitive.indices].count / 3 }
}

const body = readModel('/models/driver_body.glb')
assert.ok(body.triangles <= 900, 'body triangles')
// How wide the collar is at its rim.
const rim = body.points.filter(([x, y, z]) => y > COLLAR[1] && Math.hypot(x - COLLAR[0], z - COLLAR[2]) < 0.2)
assert.ok(rim.length > 5, 'the body has a collar')
const collar = Math.max(...rim.map(([x, , z]) => Math.hypot(x - COLLAR[0], z - COLLAR[2])))

for (const { url, scale, up, ahead } of HEADS.values()) {
  const { points, triangles } = readModel(url)
  assert.ok(triangles <= 1400, `${url}: ${triangles} triangles`)
  // From the head joint, in the driver's frame, then turned as far as gaze.js goes.
  const local = points.map(([x, y, z]) => [x * scale, y * scale + up, z * scale + ahead].map((v, k) => v + REST[k] - JOINT[k]))
  let highest = -9
  let widest = 0
  let lowest = 9
  // Looking up and down, and thrown about as far as the head goes (headSway.js).
  const swayed = [[0, 0, 0], [0, SWAY.ahead, -SWAY.down], [0, -SWAY.back, SWAY.up]]
  for (const side of [SWAY.side, -SWAY.side]) {
    const most = SWAY.side * SWAY.sideAhead
    swayed.push([side, most + SWAY.ahead, -SWAY.down], [side, most - SWAY.back, SWAY.up])
  }
  for (const pitch of [-0.6, 0, 0.6]) for (const [side, ahead, lift] of swayed) {
    for (const [x, y, z] of local) {
      const looked = [x, y * Math.cos(pitch) + z * Math.sin(pitch), z * Math.cos(pitch) - y * Math.sin(pitch)]
        .map((v, k) => v + JOINT[k] - NECK[k])
      // To the side first, then forward, as gaze.js does.
      const [a, b] = [looked[0] * Math.cos(side) + looked[1] * Math.sin(side), looked[1] * Math.cos(side) - looked[0] * Math.sin(side)]
      const at = [a, b * Math.cos(ahead) - looked[2] * Math.sin(ahead), looked[2] * Math.cos(ahead) + b * Math.sin(ahead)]
        .map((v, k) => SEAT[k] + SEAT_SCALE * (v + NECK[k]) + (k === 1 ? lift : 0))
      highest = Math.max(highest, at[1])
      if (y > -0.14) continue // only the foot of the neck
      lowest = Math.min(lowest, at[1])
      widest = Math.max(widest, Math.hypot(at[0] - COLLAR[0], at[2] - COLLAR[2]))
    }
  }
  console.log(`${url}: ${triangles} triangles, ${((ROOF - highest) * 100).toFixed(1)} cm to the roof, `
    + `neck foot ${((COLLAR[1] - lowest) * 100).toFixed(1)} cm down and ${(widest * 100).toFixed(1)} cm wide in a ${(collar * 100).toFixed(1)} cm collar`)
  assert.ok(ROOF - highest > AIR, `${url}: too close to the roof`)
  assert.ok(COLLAR[1] - lowest > 0.05, `${url}: the neck ends above the collar`)
  assert.ok(widest < collar, `${url}: the neck comes out of the collar when the head turns`)
}
console.log('ok')

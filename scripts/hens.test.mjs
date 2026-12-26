// Drives trucks through the hens round the church, at many speeds and places across the road, and checks that none
// ever touches a hen, and that every hen stays between the barriers. Then leaves the hens alone and checks that no two
// stand inside each other. Also that no hen ever turns faster, or starts to turn more abruptly, than it may.
//   node scripts/hens.test.mjs
import * as THREE from 'three/webgpu'
import { CHURCH_EDGE, HEN_CONFIG, placeHens } from '../src/churchHens.js'
import { RoadsideHens } from '../src/hens.js'
import { nearestOnTrack, pointAtS, terrainHeight } from '../src/track.js'

const DT = 1 / 60
// Half the truck's width and length, its height, and half a hen's body.
const TRUCK = { half: 1.1, long: 2.3, top: 1.95 }
const BODY = 0.42
const clip = (name) => new THREE.AnimationClip(name, 1, [new THREE.NumberKeyframeTrack('.visible', [0], [1])])
const model = { scene: new THREE.Object3D(), animations: ['Idle', 'Peck', 'Walk', 'Alert', 'Panic', 'Takeoff', 'Flight', 'Landing'].map(clip) }

let passes = 0
let touched = 0
let hens = 0
let widest = 0
let widestChurch = 0
// Hens that fled more than once in a pass, and how many of those climbed over the next truck from the air.
let twice = 0
let midair = 0
// The most a hen turned in one frame, and the most that changed from one frame to the next, in degrees.
let turned = 0
let jerk = 0
const bad = {}
const LANES = [-4, -2.5, -1, 0, 1, 2.5, 4, 5.75]
// All speeds, or only those given: node scripts/hens.test.mjs 30 60
const speeds = process.argv.slice(2).map(Number)
for (const kmh of speeds.length ? speeds : [30, 60, 90, 130, 170]) {
  for (const lane of LANES) {
    for (let round = 0; round < 6; round++) {
      const flocks = new RoadsideHens({ scene: new THREE.Scene(), model, getGroundHeight: terrainHeight, config: HEN_CONFIG })
      placeHens(flocks)
      hens += flocks.hens.length
      const fled = new Map()
      const inAir = new Set()
      for (const name of ['_startle', '_climb']) {
        const own = flocks[name]
        flocks[name] = function (h, th) {
          fled.set(h, (fled.get(h) ?? 0) + 1)
          if (name === '_climb') inAir.add(h)
          own.call(this, h, th)
        }
      }
      const eye = new THREE.Vector3()
      // One truck, three nose to tail in different lanes, or three about a second apart.
      const speed = kmh / 3.6
      const field = [[0], [0, -14, -30], [0, -speed * 0.9, -speed * 2.1]][round % 3].map((back, i) => ({
        s: 330 + back, lane: i ? LANES[(LANES.indexOf(lane) + i * 3) % LANES.length] : lane,
        model: new THREE.Object3D(), velocity: new THREE.Vector3(), fx: 0, fz: 1,
      }))
      const hit = new Set()
      while (field.at(-1).s < 600) {
        for (const t of field) {
          t.s += speed * DT
          const p = pointAtS(t.s)
          t.model.position.set(p.x + p.fz * t.lane, 0, p.z - p.fx * t.lane)
          t.model.position.y = terrainHeight(t.model.position.x, t.model.position.z)
          t.velocity.set(p.fx * speed, 0, p.fz * speed)
          t.model.rotation.y = p.yaw
          t.fx = p.fx
          t.fz = p.fz
        }
        const lead = field[0]
        eye.copy(lead.model.position).add({ x: -lead.fx * 8, y: 3, z: -lead.fz * 8 })
        flocks.update(DT, eye, field)
        for (const h of flocks.hens) {
          const step = (h.yaw - (h.wasYaw ?? h.yaw)) * 180 / Math.PI
          turned = Math.max(turned, Math.abs(step))
          if (Math.abs(step) > Math.abs(h.wasStep ?? 0)) jerk = Math.max(jerk, Math.abs(step - (h.wasStep ?? 0)))
          h.wasYaw = h.yaw
          h.wasStep = step
          const { lateral } = nearestOnTrack(h.pos.x, h.pos.z)
          widest = Math.max(widest, -lateral)
          widestChurch = Math.max(widestChurch, lateral)
          for (const t of field) {
            const dx = h.pos.x - t.model.position.x
            const dz = h.pos.z - t.model.position.z
            const along = Math.abs(dx * t.fx + dz * t.fz)
            const side = Math.abs(dx * t.fz - dz * t.fx)
            if (along < TRUCK.long + BODY && side < TRUCK.half + BODY && h.lift < TRUCK.top) hit.add(h)
          }
        }
      }
      passes++
      touched += hit.size
      twice += [...fled.values()].filter((n) => n > 1).length
      midair += inAir.size
      if (hit.size) bad[`${kmh} km/h, ${lane} m${field.length > 1 ? ', three trucks' : ''}`] = (bad[`${kmh} km/h, ${lane} m${field.length > 1 ? ', three trucks' : ''}`] ?? 0) + hit.size
    }
  }
}
// Hens on the ground, a minute after a truck went by: how long any two stay closer than CLOSE, and how often.
const CLOSE = 0.8
let pairTime = 0
let closeTime = 0
let longest = 0
for (let round = 0; round < 12; round++) {
  const flocks = new RoadsideHens({ scene: new THREE.Scene(), model, getGroundHeight: terrainHeight, config: HEN_CONFIG })
  placeHens(flocks)
  const mid = pointAtS(465)
  const eye = new THREE.Vector3(mid.x, 30, mid.z)
  const truck = { model: new THREE.Object3D(), velocity: new THREE.Vector3() }
  const since = new Map()
  for (let t = 0; t < 70; t += DT) {
    const p = pointAtS(330 + t * 25)
    truck.model.position.set(p.x + p.fz * 3, 0, p.z - p.fx * 3)
    truck.model.rotation.y = p.yaw
    truck.velocity.set(p.fx * 25, 0, p.fz * 25)
    flocks.update(DT, eye, t < 11 ? [truck] : [])
    flocks.hens.forEach((a, i) => flocks.hens.slice(i + 1).forEach((b, j) => {
      if (a.home.x !== b.home.x || a.lift > 0.1 || b.lift > 0.1) return
      const key = i * 100 + j
      const close = Math.hypot(a.pos.x - b.pos.x, a.pos.z - b.pos.z) < CLOSE
      pairTime += DT
      if (close) closeTime += DT
      since.set(key, close ? (since.get(key) ?? 0) + DT : 0)
      longest = Math.max(longest, since.get(key))
    }))
  }
}
const share = closeTime / pairTime
console.log(`hens closer than ${CLOSE} m: ${(share * 100).toFixed(2)}% of the time, longest ${longest.toFixed(1)} s`)
console.log(`${passes} passes, ${hens} hens: ${touched} touched, widest ${widest.toFixed(2)} m out, ${widestChurch.toFixed(2)} m on the church side, ${twice} fled again from another truck, ${midair} climbed over one from the air`)
console.log(`fastest turn ${turned.toFixed(1)} degrees a frame, sharpest start ${jerk.toFixed(1)}`)
if (touched) console.log(bad)
process.exit(touched || turned > 9 || jerk > 2 || share > 0.01 || longest > 3 || widest > HEN_CONFIG.maxRoadDistance + 0.4 || widestChurch > CHURCH_EDGE + 0.4 ? 1 : 0)

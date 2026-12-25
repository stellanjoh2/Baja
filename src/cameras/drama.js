// The two shots about the state of the truck: the pit stop, and the truck blowing up. The lens leaves the live camera
// and comes back to it, as in crash.js, except after the end: then it whips round the blast, and the news helicopter films the wreck until the race is started again.
import RAPIER from '@dimforge/rapier3d-compat'
import * as THREE from 'three/webgpu'
import { seaAt } from '../game/sinking.js'
import { game } from '../game/state.js'
import { BAY_FWD, BAY_LAT, TENT, toFrame } from '../pit/bays.js'
import { DOUSE, FULL, PULL } from '../pit/crewMoves.js'
import { WORK } from '../pit/pitStop.js'
import { settings } from '../settings.js'
import { setSlowmo, setTimeRamp } from '../slowmoAudio.js'
import { clamp } from '../track/math.js'
import { framePoint, terrainHeight } from '../track.js'
import { damp, motionShare, smooth01 } from './spring.js'

// Real seconds the lens takes out to the shot, and home again.
const TRAVEL = 0.5
const HOME = 0.7
// The pit shot lets go once the truck is this far (m) out of its box, or this long (s) after it drives off.
const AWAY = 5.5
const FREE_MOST = 1.1
// The pit stop in cuts. f and l: ahead of the box, and from the finish line's middle as in pit/bays.js (the box is
// at l -23.4, the tents behind it). h: over the ground. Pairs are start and end. from: seconds into the work.
// aim: over the truck's place. at and to: where the lens looks at first (0, 0 if not given) and at the end, ahead and to the left of the truck's middle.
// The people and tools are very low poly: stay 7 m or more from the crew at work, and do not zoom in on them.
// fire: only when there is one to put out. roll: how far the picture leans (degrees). As in the
// trailers it keeps moving a little all through a shot and is never level. ramped: the lens is quick at both ends and
// nearly hangs in the middle, with the time ramps below, and it moves the same way across the cuts (to the left).
const CUTS = [
  // Rolling in, from up ahead: the truck comes to the lens, the tents beside it.
  { from: -9, f: [9, 6.9], l: [-19.1, -20.2], h: [1.45, 1], aim: [1.15, 0.95], to: [0.5, 0.4], roll: [-2.5, -5.5], fov: [48, 37], length: 2.6 },
  // From high up on the road side, down onto the hood: the extinguisher on the left, the burning hood on the right.
  { from: 0, fire: true, f: [9.4, 8.5], l: [-16.6, -17.2], h: [6.2, 5.6], aim: [1, 1.1], at: [2, 0], to: [1.6, 0], roll: [3, 6], fov: [47, 43], length: 2.2 },
  // From behind on the road side, past the two at work there, as the wheels come off.
  { from: DOUSE + 0.35, f: [-10.8, -7.2], l: [-16.8, -16], h: [1.4, 2], aim: [1, 0.9], to: [-0.2, 0.5], roll: [-3, -7], fov: [42, 38], length: 2.1, ramped: true },
  // From ahead: the front wheel drilled tight, and the nitro running from the pump into the nose.
  { from: DOUSE + 2.35, f: [8.2, 10.8], l: [-16.6, -17.4], h: [2.9, 2.3], aim: [0.9, 1], at: [1.6, -0.2], to: [1.3, -0.3], roll: [3, 7], fov: [42, 38], length: 2, ramped: true },
  // On the ground beside the way out as it drives off.
  { from: WORK - 0.65, f: [9, 9.8], l: [-19.4, -18.9], h: [0.7, 0.95], aim: [1, 1], to: [0, 0], roll: [-2.5, -6], fov: [43, 54], length: 2.1 },
]

// Time ramps of the player's stop: [seconds into the work, the world's speed]. Quick through the cuts, and slow as the
// wheels come off and as the light runs over the full truck. Together they add about 0.7 s to a stop
// without a fire. The race clock and the rivals slow with it, so nobody loses anything.
const RAMPS = [
  [0, 1], [0.7, 0.75], [1.4, 0.85], [2, 1], [DOUSE + 0.4, 1.3], [DOUSE + PULL - 0.65, 1.3], [DOUSE + PULL - 0.05, 0.5], [DOUSE + PULL + 0.22, 0.5],
  [DOUSE + 2.4, 1.35], [FULL - 0.45, 1.3], [FULL, 0.55], [FULL + 0.65, 0.6], [WORK, 1],
]
// Quick, nearly still halfway, and quick again.
const hang = (v) => v + (0.65 * Math.sin(v * Math.PI * 2)) / (Math.PI * 2)
function rampAt(time) {
  const i = RAMPS.findIndex(([t]) => t > time)
  if (i < 1) return 1
  const [[t0, a], [t1, b]] = [RAMPS[i - 1], RAMPS[i]]
  return a + (b - a) * smooth01((time - t0) / (t1 - t0))
}

// The end. Time hangs at SLOW just after the flash, for this long, and comes back.
const SLOW = 0.2
const SLOW_FROM = 0.1
const SLOW_UNTIL = 1.25
const SLOW_OUT = 0.9
const OUT_TRAVEL = 0.42
// The gimbal move, as in the trailer: low and fast round the blast, nearly still while time hangs, then on round as it
// comes back, up and in on the wreck. The two swings overlap a little, so it never quite stops. from and length: seconds.
const SWINGS = [
  { from: 0, length: 1.3, turn: 2.15 },
  { from: 1.1, length: 1.8, turn: 2 },
]
const SWUNG = 2.9
// Start and end of the move. h: over the wreck. roll: degrees, against the turn at first and into it at the end.
const OUT = { radius: [13, 9], h: [1, 3.4], roll: [-9, 7], fov: [58, 46] }
// Behind the results card it drifts on (radians a second), backing off to this far.
const OUT_TURN = 0.22
const OUT_REST = 11.5
// With slow-motion shots turned off: the plain slow circle.
const CALM = { radius: [15.5, 10], h: 3.2, turn: 0.3, fov: 46 }
// A hill or wall in the way: the lens climbs over it, in these steps (m), and looks this far ahead (radians) to do it in time.
const CLIMBS = [0, 1.5, 3, 5, 7.5, 10]
const LOOK_AHEAD = [0, 0.35, 0.7]
// A wreck that still slides takes the lens with it, maybe into a cliff: it also looks at the ground it will be over in this many seconds.
const DRIFT_AHEAD = [0.15, 0.3, 0.45, 0.6, 0.75, 0.9, 1.05]
// How fast the shot follows the wreck (per second).
const FOLLOW = 4
// Things thinner than this (m), such as palms and poles, may sweep past in front.
const THIN = 1.4
const TENTS_HIGH = 6.4
// Then a cut to the news helicopter circling over the wreck: when (s), and his zoom in on it, from wide, a touch too
// far, and back. sway: how unsteady the operator's hand is.
const NEWS = { from: 4, wide: 46, tight: 23, zoomAt: 0.7, zoom: 1.1, sway: 0.007, roll: -3 }
// How far off (m, level) he may be to film it from where he is, and the least he is over it. Otherwise he is put in place.
const NEWS_OFF = [12, 45]
const NEWS_OVER = 12
// The results card comes up after this many seconds, over the burning wreck. Sooner without the helicopter.
const CARD = 6.2
const CARD_CALM = 2.7

export function createDramaCam({ world, car, camera, heli }) {
  const { model, driverActor } = car
  // name: '', 'pit' or 'out'. home: seconds since the pit shot let go, or -1.
  const shot = { name: '', truck: null, t: 0, free: 0, home: -1, cut: -1, angle: 0, side: 1, climb: 0, climbV: 0, news: false, x: 0, y: 0, z: 0 }
  const basePos = new THREE.Vector3()
  const baseQuat = new THREE.Quaternion()
  const pos = new THREE.Vector3()
  const aim = new THREE.Vector3()
  const quat = new THREE.Quaternion()
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 })
  let slowed = false
  let roll = 0

  function start(name, truck) {
    // The setting turns the camera off, but the end still needs a picture behind the card.
    if (name === 'pit' && !settings.crashCam) return
    Object.assign(shot, { name, truck, t: 0, free: 0, home: -1, cut: -1 })
    const { x, y, z } = model.position
    Object.assign(shot, { x, y: y + 1, z, angle: Math.atan2(camera.position.x - x, camera.position.z - z), climb: 0, climbV: 0, news: false })
    if (name !== 'out') return
    shot.side = clearerSide()
    shot.climb = climbFrom(shot.angle, radiusAt(0), heightAt(0))
  }

  function stop() {
    shot.name = ''
    if (slowed) setSlowmo(0)
    setTimeRamp(1)
    slowed = false
  }

  function scale() {
    if (!shot.name || game.online || !settings.crashCam) return 1
    if (shot.name === 'pit') return shot.truck.pit.stage === 'work' ? rampAt(shot.truck.pit.time) : 1
    return 1 - (1 - SLOW) * Math.min(smooth01((shot.t - SLOW_FROM) / 0.08), 1 - smooth01((shot.t - SLOW_UNTIL) / SLOW_OUT))
  }

  // Before the world moves. dt: real time.
  function advance(dt) {
    if (!shot.name) return
    shot.t += dt
    if (shot.name === 'pit' && !shot.truck.pit.on) shot.free += dt
    if (shot.home >= 0) {
      shot.home += dt
      if (shot.home >= HOME) return stop()
    }
    const slow = scale()
    const pit = shot.name === 'pit'
    setTimeRamp(pit ? slow : 1)
    if (pit) return
    if (slow < 1 || slowed) setSlowmo((1 - slow) / (1 - SLOW))
    slowed = slow < 1
  }

  // Puts the shot in pos, aim and the returned field of view.
  function filmPit() {
    const { pit } = shot.truck
    // It stays for the truck driving off.
    if (!pit.on && shot.home < 0 && (shot.free > FREE_MOST || toFrame(model.position.x, model.position.z).f > BAY_FWD[pit.bay] + AWAY)) {
      shot.home = 0
      // The live camera is behind the truck again, wherever it points now.
      game.cameraSnap = true
    }
    const time = pit.stage === 'work' ? pit.time : pit.on ? -1 : 9
    let i = CUTS.length - 1
    while (CUTS[i].from > time || (CUTS[i].fire && !pit.fire)) i--
    if (i !== shot.cut) {
      shot.cut = i
      shot.cutAt = shot.t
    }
    const cut = CUTS[i]
    const v = (shot.t - shot.cutAt) / cut.length
    const u = cut.ramped ? hang(Math.min(v, 1.3)) : smooth01(v) * 0.75 + clamp(v, 0, 1.6) * 0.25
    const at = (pair) => pair[0] + (pair[1] - pair[0]) * u
    const p = framePoint(BAY_FWD[pit.bay] + at(cut.f), at(cut.l))
    pos.set(p.x, terrainHeight(p.x, p.z) + at(cut.h), p.z)
    // Along the box, which is how the truck stands.
    const ahead = framePoint(1, 0)
    const start = framePoint(0, 0)
    const [atF, atL] = cut.at ?? [0, 0]
    const toF = atF + (cut.to[0] - atF) * u
    const toL = atL + (cut.to[1] - atL) * u
    aim.copy(model.position)
    aim.x += (ahead.x - start.x) * toF + (ahead.z - start.z) * toL
    aim.y += at(cut.aim)
    aim.z += (ahead.z - start.z) * toF - (ahead.x - start.x) * toL
    roll = THREE.MathUtils.degToRad(at(cut.roll)) * motionShare()
    return at(cut.fov)
  }

  // How high to fly to clear the tents: over them, and less and less until 5 m away.
  function overTents(x, z) {
    const { f, l } = toFrame(x, z)
    const df = Math.max(0, Math.abs(f) - BAY_FWD.at(-1) - TENT.width / 2 - 0.6)
    const dl = Math.max(0, Math.abs(l - BAY_LAT) - TENT.depth / 2 - 0.6)
    return TENTS_HIGH * (1 - smooth01(Math.hypot(df, dl) / 5))
  }

  const between = ([a, b], u) => a + (b - a) * u

  // How far round the blast the lens is at t, and how far out and up. u: how much of the move is done.
  const swung = (t) => SWINGS.reduce((sum, s) => sum + s.turn * smooth01((t - s.from) / s.length), 0)
  const radiusAt = (t) => between(OUT.radius, smooth01(t / SWUNG)) + (OUT_REST - OUT.radius[1]) * smooth01((t - SWUNG) / 5)
  const heightAt = (t) => between(OUT.h, smooth01((t - 0.5) / (SWUNG - 0.5)))

  // Whether something wide stands between the wreck and a lens at this angle: two lines of sight side by side both stop.
  function walled(cx, cy, cz, angle, radius, height) {
    const sin = Math.sin(angle)
    const cos = Math.cos(angle)
    const rise = height - 0.8
    const far = Math.hypot(radius, rise)
    ray.dir = { x: (sin * radius) / far, y: rise / far, z: (cos * radius) / far }
    for (const across of [-THIN / 2, THIN / 2]) {
      ray.origin = { x: cx + cos * across, y: cy + 0.8, z: cz - sin * across }
      // A little past the lens, so it doesn't sit against a wall either.
      if (!world.castRay(ray, far + 0.6, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC)) return false
    }
    return true
  }

  // How far the lens must climb to see the wreck from this angle.
  function climbAt(cx, cy, cz, angle, radius, height) {
    return CLIMBS.find((up) => !walled(cx, cy, cz, angle, radius, height + up)) ?? CLIMBS.at(-1)
  }

  // The same for the lens on its way there: also over the ground, the sea and the tents under it.
  function climbFrom(angle, radius, height) {
    let climb = 0
    for (const ahead of LOOK_AHEAD) {
      const a = angle + shot.side * ahead
      const x = shot.x + Math.sin(a) * radius
      const z = shot.z + Math.cos(a) * radius
      climb = Math.max(climb, floorAt(x, z) - shot.y - height, climbAt(shot.x, shot.y, shot.z, a, radius, height))
    }
    return climb
  }

  // The climb it takes to clear the ground on its way with the wreck, which it follows at speed vx, vy, vz.
  function climbForDrift(vx, vy, vz, angleAt, radius, height) {
    let climb = 0
    for (const s of DRIFT_AHEAD) {
      const cx = shot.x + vx * s
      const cz = shot.z + vz * s
      // It can't fall through the ground.
      const cy = Math.max(shot.y + vy * s, Math.min(shot.y, terrainHeight(cx, cz) + 1))
      const a = angleAt(shot.t + s)
      climb = Math.max(climb, floorAt(cx + Math.sin(a) * radius, cz + Math.cos(a) * radius) - cy - height)
    }
    return climb
  }

  const floorAt = (x, z) => Math.max(terrainHeight(x, z), seaAt(x, z)) + Math.max(1.3, overTents(x, z))

  // Which way round has less in the way: 1 or -1. Either will do in the open.
  function clearerSide() {
    const cost = (side) => {
      let sum = 0
      for (let t = 0.3; t <= SWUNG; t += 0.2) sum += climbAt(shot.x, shot.y, shot.z, shot.angle + side * swung(t), radiusAt(t), heightAt(t))
      return sum
    }
    const gain = cost(-1) - cost(1)
    return gain === 0 ? (Math.random() < 0.5 ? -1 : 1) : Math.sign(gain)
  }

  // On the cut: from where the helicopter is, if he has the wreck in sight, or else from the nearest place that does.
  function callNews() {
    shot.news = true
    const { lens } = heli.gimbal
    const dx = lens.x - shot.x
    const dz = lens.z - shot.z
    const off = Math.hypot(dx, dz)
    const over = lens.y - shot.y
    const from = Math.atan2(dx, dz)
    if (off > NEWS_OFF[0] && off < NEWS_OFF[1] && over > NEWS_OVER && !walled(shot.x, shot.y, shot.z, from, off, over)) return
    const { radius, alt } = heli.wreckOrbit
    let angle = from
    for (let i = 0; i < 12; i++) {
      // Out from his side of it, a step to the left, then to the right.
      const a = from + Math.ceil(i / 2) * (i % 2 ? 1 : -1) * (Math.PI / 6)
      if (walled(shot.x, shot.y, shot.z, a, radius, alt)) continue
      angle = a
      break
    }
    heli.placeOverWreck(shot.x, shot.y, shot.z, angle)
  }

  function filmNews() {
    const t = shot.t - NEWS.from
    const share = motionShare()
    pos.copy(heli.gimbal.lens)
    aim.set(shot.x, shot.y, shot.z)
    const wave = (f, phase) => Math.sin(t * f + phase)
    // The hand is as unsteady in the picture however far away the wreck is.
    const sway = NEWS.sway * pos.distanceTo(aim) * share
    aim.x += (wave(1.3, 0.4) * 0.7 + wave(2.9, 1.7) * 0.3) * sway
    aim.y += (wave(1.7, 1.1) * 0.65 + wave(3.4, 0.2) * 0.35) * sway
    aim.z += (wave(1.1, 2) * 0.7 + wave(2.6, 0.8) * 0.3) * sway
    roll = THREE.MathUtils.degToRad(NEWS.roll + wave(0.8, 0.5)) * share
    const u = smooth01((t - NEWS.zoomAt) / NEWS.zoom)
    const over = 3 * smooth01((t - NEWS.zoomAt - NEWS.zoom * 0.6) / 0.5) * (1 - smooth01((t - NEWS.zoomAt - NEWS.zoom) / 0.8))
    return between([NEWS.wide, NEWS.tight], u) - over + wave(0.35, 0) * u
  }

  function filmOut(dt) {
    const follow = 1 - Math.exp(-FOLLOW * dt)
    shot.x += (model.position.x - shot.x) * follow
    // A wreck that sinks leaves the lens on the surface.
    const wreckY = Math.max(model.position.y, seaAt(model.position.x, model.position.z)) + 1
    shot.y += (wreckY - shot.y) * follow
    shot.z += (model.position.z - shot.z) * follow
    const bold = settings.crashCam
    const share = motionShare()
    const { t, side } = shot
    if (bold && t >= NEWS.from) {
      if (!shot.news) callNews()
      return filmNews()
    }
    const u = smooth01(t / SWUNG)
    const angleAt = (at) => shot.angle + side * share * (bold ? swung(at) + OUT_TURN * Math.max(0, at - SWUNG + 0.6) * smooth01((at - SWUNG + 0.6) / 1.2) : CALM.turn * at)
    const angle = angleAt(t)
    const radius = bold ? radiusAt(t) : between(CALM.radius, smooth01(t / 6))
    const height = bold ? heightAt(t) : CALM.h
    // Up in good time, and slowly down again.
    const drift = climbForDrift((model.position.x - shot.x) * FOLLOW, (wreckY - shot.y) * FOLLOW, (model.position.z - shot.z) * FOLLOW, angleAt, radius, height)
    const climb = Math.max(climbFrom(angle, radius, height), drift)
    ;[shot.climb, shot.climbV] = damp(shot.climb, shot.climbV, climb, climb > shot.climb ? 5 : 1.5, 1, dt)
    const x = shot.x + Math.sin(angle) * radius
    const z = shot.z + Math.cos(angle) * radius
    pos.set(x, Math.max(shot.y + height + shot.climb, floorAt(x, z) - 0.4), z)
    aim.set(shot.x, shot.y + 0.9 * Math.exp(-t * 0.8), shot.z)
    if (bold) roll = THREE.MathUtils.degToRad(between(OUT.roll, u)) * side * share
    // The blast hits the lens.
    const shake = 0.42 * Math.exp(-3.4 * shot.t) * (settings.shake / 100) * motionShare()
    pos.x += Math.sin(shot.t * 61) * shake
    pos.y += Math.sin(shot.t * 73 + 1) * shake
    aim.x += Math.sin(shot.t * 47 + 2) * shake
    return bold ? between(OUT.fov, u) : CALM.fov
  }

  const filming = (hudFree) => shot.name !== '' && !game.placeMode && !game.photo.on && !hudFree

  // After every other camera. Returns whether it had the lens.
  function update(dt, hudFree) {
    if (!filming(hudFree)) return false
    basePos.copy(camera.position)
    baseQuat.copy(camera.quaternion)
    const baseFov = camera.fov
    const live = game.paused ? 0 : dt
    const out = shot.name === 'out'
    roll = 0
    const fov = out ? filmOut(live) : filmPit()
    const w = smooth01(shot.t / (out ? OUT_TRAVEL : TRAVEL)) * (shot.home >= 0 ? 1 - smooth01(shot.home / HOME) : 1)
    camera.position.lerpVectors(basePos, pos, w)
    camera.position.y = Math.max(camera.position.y, terrainHeight(camera.position.x, camera.position.z) + 0.5)
    camera.up.set(0, 1, 0)
    camera.lookAt(aim)
    camera.rotateZ(roll)
    quat.copy(camera.quaternion)
    camera.quaternion.copy(baseQuat).slerp(quat, w)
    camera.fov = baseFov + (fov - baseFov) * w
    camera.updateProjectionMatrix()
    if (w > 0.35) {
      if (driverActor) driverActor.visible = true
      heli.root.visible = !shot.news
    }
    return true
  }

  const cardAt = () => (settings.crashCam ? CARD : CARD_CALM)

  return {
    shot, start, stop, scale, advance, update,
    // The HUD is put away for the shot, but the results card must show.
    hidesHud: (hudFree) => filming(hudFree) && !(shot.name === 'out' && shot.t >= cardAt()) && shot.home < HOME * 0.4,
    cardReady: () => shot.name !== 'out' || shot.t >= cardAt(),
  }
}

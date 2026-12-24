// The two shots about the state of the truck: the pit stop, and the truck blowing up. The lens leaves the live camera
// and comes back to it, as in crash.js, except after the end: then it circles the wreck until the race is started again.
import * as THREE from 'three/webgpu'
import { seaAt } from '../game/sinking.js'
import { game } from '../game/state.js'
import { BAY_FWD, BAY_LAT, TENT, toFrame } from '../pit/bays.js'
import { DOUSE } from '../pit/crewMoves.js'
import { WORK } from '../pit/pitStop.js'
import { settings } from '../settings.js'
import { setSlowmo } from '../slowmoAudio.js'
import { clamp } from '../track/math.js'
import { framePoint, terrainHeight } from '../track.js'
import { motionShare, smooth01 } from './spring.js'

// Real seconds the lens takes out to the shot, and home again.
const TRAVEL = 0.5
const HOME = 0.7
// The pit shot lets go once the truck is this far (m) out of its box, or this long (s) after it drives off.
const AWAY = 5.5
const FREE_MOST = 1.1
// The pit stop in cuts. f and l: ahead of the box, and from the finish line's middle as in pit/bays.js (the box is
// at l -23.4, the tents behind it). h: over the ground. Pairs are start and end. from: seconds into the work.
// aim: over the truck's place. at and to: where the lens looks at first (0, 0 if not given) and at the end, ahead and to the left of the truck's middle.
// fire: only when there is one to put out. roll: how far the picture leans (degrees).
const CUTS = [
  // Rolling in, from up ahead: the truck comes to the lens, the tents beside it.
  { from: -9, f: [9, 6.9], l: [-19.1, -20.2], h: [1.45, 1], aim: [1.15, 0.95], to: [0.5, 0.4], roll: [-2.5, 1.5], fov: [48, 37], length: 2.6 },
  // From high up on the road side, down onto the hood: the extinguisher on the left, the burning hood on the right.
  { from: 0, fire: true, f: [6.6, 5.6], l: [-19, -19.5], h: [5, 4.4], aim: [1.1, 1.2], at: [2.5, 0], to: [2.1, 0], roll: [-2, 1.5], fov: [48, 42], length: 2.2 },
  // Low behind the rear wheel, along the two at work on the road side: in on the wheel as it comes off.
  { from: DOUSE + 0.35, f: [-6.4, -5], l: [-19.1, -20.3], h: [0.65, 1.05], aim: [1.1, 0.8], to: [-1, 0.9], roll: [3.5, -2.5], fov: [48, 35], length: 2.45 },
  // Over the hood from the tent side, past the one with the extinguisher: down to the front wheel as it is drilled tight.
  { from: DOUSE + 2.8, f: [6, 5.4], l: [-24.6, -24.9], h: [2.4, 1.8], aim: [1.1, 0.75], to: [1.1, -0.8], roll: [-3.5, 2.5], fov: [50, 36], length: 1.55 },
  // On the ground beside the way out as it drives off.
  { from: WORK - 0.65, f: [7.4, 8.3], l: [-20.6, -20], h: [0.55, 0.8], aim: [1, 1], to: [0, 0], roll: [2.5, -1.5], fov: [43, 54], length: 1.7 },
]

// The end. Time hangs at SLOW just after the flash, for this long, and comes back.
const SLOW = 0.2
const SLOW_FROM = 0.1
const SLOW_UNTIL = 1.25
const SLOW_OUT = 0.9
const OUT_TRAVEL = 0.42
const OUT_RADIUS = [15.5, 10]
const OUT_TURN = 0.3
const TENTS_HIGH = 6.4
// The results card comes up after this many seconds, over the burning wreck.
const CARD = 2.7

export function createDramaCam({ car, camera, heli }) {
  const { model, driverActor } = car
  // name: '', 'pit' or 'out'. home: seconds since the pit shot let go, or -1.
  const shot = { name: '', truck: null, t: 0, free: 0, home: -1, cut: -1, angle: 0, x: 0, y: 0, z: 0 }
  const basePos = new THREE.Vector3()
  const baseQuat = new THREE.Quaternion()
  const pos = new THREE.Vector3()
  const aim = new THREE.Vector3()
  const quat = new THREE.Quaternion()
  let slowed = false
  let roll = 0

  function start(name, truck) {
    // The setting turns the camera off, but the end still needs a picture behind the card.
    if (name === 'pit' && !settings.crashCam) return
    Object.assign(shot, { name, truck, t: 0, free: 0, home: -1, cut: -1 })
    const { x, y, z } = model.position
    Object.assign(shot, { x, y: y + 1, z, angle: Math.atan2(camera.position.x - x, camera.position.z - z) })
  }

  function stop() {
    shot.name = ''
    if (slowed) setSlowmo(0)
    slowed = false
  }

  function scale() {
    if (shot.name !== 'out' || game.online || !settings.crashCam) return 1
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
    const u = smooth01((shot.t - shot.cutAt) / cut.length) * 0.75 + clamp((shot.t - shot.cutAt) / cut.length, 0, 1.6) * 0.25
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

  function filmOut(dt) {
    const follow = 1 - Math.exp(-4 * dt)
    shot.x += (model.position.x - shot.x) * follow
    // A wreck that sinks leaves the lens on the surface.
    shot.y += (Math.max(model.position.y, seaAt(model.position.x, model.position.z)) + 1 - shot.y) * follow
    shot.z += (model.position.z - shot.z) * follow
    shot.angle += OUT_TURN * motionShare() * dt
    const radius = OUT_RADIUS[0] + (OUT_RADIUS[1] - OUT_RADIUS[0]) * smooth01(shot.t / 6)
    const x = shot.x + Math.sin(shot.angle) * radius
    const z = shot.z + Math.cos(shot.angle) * radius
    pos.set(x, Math.max(shot.y + 3.2, terrainHeight(x, z) + Math.max(1.3, overTents(x, z))), z)
    aim.set(shot.x, shot.y + 0.9 * Math.exp(-shot.t * 0.8), shot.z)
    // The blast hits the lens.
    const shake = 0.42 * Math.exp(-3.4 * shot.t) * (settings.shake / 100) * motionShare()
    pos.x += Math.sin(shot.t * 61) * shake
    pos.y += Math.sin(shot.t * 73 + 1) * shake
    aim.x += Math.sin(shot.t * 47 + 2) * shake
    return 46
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
      heli.root.visible = true
    }
    return true
  }

  return {
    shot, start, stop, scale, advance, update,
    // The HUD is put away for the shot, but the results card must show.
    hidesHud: (hudFree) => filming(hudFree) && !(shot.name === 'out' && shot.t >= CARD) && shot.home < HOME * 0.4,
    cardReady: () => shot.name !== 'out' || shot.t >= CARD,
  }
}

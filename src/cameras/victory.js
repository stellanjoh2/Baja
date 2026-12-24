// The end of a race: the truck crosses the line in slow motion past a camera at the roadside, then the picture cuts
// between the truck, the TV helicopter and the island for as long as the results card is up.
import * as THREE from 'three/webgpu'
import RAPIER from '@dimforge/rapier3d-compat'
import { game } from '../game/state.js'
import { SPOT as LIGHTHOUSE, HEIGHT as TOWER } from '../lighthouse.js'
import { MISSION } from '../missionSite.js'
import { settings } from '../settings.js'
import { setSlowmo } from '../slowmoAudio.js'
import { nearestOnTrack, pointAtS, terrainHeight, TRACK_HALF, WATER_LEVEL } from '../track.js'
import { BRIDGES } from '../track/bridges.js'
import { clamp } from '../track/math.js'
import { motionShare, smooth01 } from './spring.js'

const DEG = Math.PI / 180

// The photo finish: seconds it lasts, how slow time gets, and when it is let go again.
const PHOTO = 3
const SLOW = 0.24
const SLOW_UNTIL = 1.35
const SLOW_OUT = 0.6
// Meters past the truck where that camera stands, off the edge of the asphalt, and its height.
const PHOTO_AHEAD = 9
const PHOTO_EDGE = 0.6
const PHOTO_UP = 0.75
// It zooms to keep about this many meters around the truck in the height of the picture, within these limits (degrees).
const PHOTO_FRAME = 7
const PHOTO_FOV = [20, 56]
// How hard the truck brakes after the line (m/s²), to know where it will stand when a shot is planned.
const BRAKING = 7
// The results card is on the left of a wide window and at the foot of an upright one, so the subject moves the other
// way by this share of half the picture.
const CARD_SHIFT = 0.3
const CARD_SHIFT_UP = 0.36
// Closest a lens may come to a spectator, and to the ground or the sea.
const ELBOW_ROOM = 1.5
const CLEARANCE = 0.45

const tower = terrainHeight(LIGHTHOUSE.x, LIGHTHOUSE.z)
const gorge = BRIDGES.find((b) => b.name === 'TallBridge')

// Each shot circles its subject. Pairs are start and end, and the lens moves between them the whole time.
// of: 'truck', 'plane' and 'balloon' move and are followed; 'heli' is filmed through the helicopter's own camera;
// otherwise [x, y, z] in the world. angle: degrees round it, 0 is ahead of its nose, or world +Z for a place.
// radius, height: meters from the subject. up: how far over it the lens aims. roll: lean in degrees.
// swing: eases in and out, for a big turn. Truck shots may be mirrored or turned to get a clear view.
const SHOTS = [
  // All the way round it, fast through the middle.
  { of: 'truck', length: 5.5, angle: [-160, 75], radius: [9.5, 7], height: [2.6, 1.1], up: [0.7, 0.9], fov: [46, 38], roll: [-5, 4], swing: true },
  { of: 'heli', length: 4.5, fov: [40, 15], roll: [3, 6] },
  // Round the lamp with the sea behind it.
  { of: [LIGHTHOUSE.x, tower + TOWER * 0.72, LIGHTHOUSE.z], length: 5, angle: [-150, -95], radius: [46, 36], height: [5, 12], up: [0, 0], fov: [42, 38], roll: [5, 2] },
  // Low in front of the bumper, pushing in.
  { of: 'truck', length: 4.5, angle: [38, 14], radius: [8.4, 6.4], height: [0.55, 0.85], up: [1, 1], fov: [44, 34], roll: [4, -3] },
  // Beside the plane from the sea side, with the whole island under it.
  { of: 'plane', length: 5, angle: [125, 60], radius: [56, 50], height: [7, 3], up: [0, 0], fov: [44, 40], roll: [-3, -7] },
  // Along the side, from the rear wheel up to the driver.
  { of: 'truck', length: 4.2, angle: [118, 62], radius: [6.6, 6], height: [0.6, 1.7], up: [0.6, 1.1], fov: [40, 34], roll: [-3, 3] },
  // Low over the river under the tall bridge, climbing until the road over it shows.
  { of: [gorge.pt.x, gorge.h - 3, gorge.pt.z], length: 5, angle: [180, 138], radius: [44, 40], height: [4, 16], up: [0, 0], fov: [44, 40], roll: [-4, -2] },
  // Up and away from behind it, until the road and the sea open out.
  { of: 'truck', length: 5.5, angle: [168, 205], radius: [6, 21], height: [1.2, 15], up: [1, 0.5], fov: [44, 50], roll: [2, 6], swing: true },
  { of: 'balloon', length: 5, angle: [150, 195], radius: [58, 50], height: [6, -3], up: [0, 0], fov: [42, 40], roll: [3, 6] },
  { of: [MISSION.x, MISSION.y + 11, MISSION.z + 6], length: 5, angle: [38, -8], radius: [54, 47], height: [3, 13], up: [0, 0], fov: [44, 40], roll: [-5, -2] },
]
// The balloon that is filmed, by its place in balloons.js, and the middle of its height over the basket's floor.
const BALLOON = 7
const BALLOON_MIDDLE = 15
// Ways to turn a truck shot when something is in the way: mirrored or not, and degrees further round.
const TURNS = [0, 35, -35, 70, -70, 110, -110, 180].flatMap((turn) => [[1, turn], [-1, turn]])
const LOOKS = [0, 0.25, 0.5, 0.75, 1]
// Spectators further from the truck than this are in no truck shot's way, wherever it rolls to a stop.
const NEARBY = 90

export function createVictoryCam({ world, race, car, crowd, heli, plane, balloons, camera }) {
  const { model, velocity, forward, driverActor } = car
  const shot = { on: false, t: 0, index: -1, at: 0, base: 0, mirror: 1 }
  const spot = new THREE.Vector3()
  const subject = new THREE.Vector3()
  const pos = new THREE.Vector3()
  const aim = new THREE.Vector3()
  const shadow = new THREE.Vector3()
  const ray = new RAPIER.Ray({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 0 })
  let slowed = false
  // The spectators near the truck, picked at each cut to it.
  let people = []

  // Auto-race has its own broadcast cuts, and a truck that blew up has its shot in drama.js.
  const wanted = () => race.phase === 'finished' && !race.out && !game.autoRace

  function start() {
    Object.assign(shot, { on: true, t: 0, index: -1, at: 0 })
    // On the side of the road the truck is further from, so it never runs the lens over.
    const here = nearestOnTrack(model.position.x, model.position.z)
    const side = here.lateral > 0 ? -1 : 1
    const speed = Math.hypot(velocity.x, velocity.z)
    // Friends' clocks can't slow down, so there the camera stands further off to see as much.
    const ahead = game.online || !settings.crashCam ? clamp(speed * 0.8, PHOTO_AHEAD, 26) : PHOTO_AHEAD
    const road = pointAtS(here.s + ahead)
    const out = side * (TRACK_HALF + PHOTO_EDGE)
    spot.set(road.x + road.fz * out, 0, road.z - road.fx * out)
    spot.y = ground(spot.x, spot.z) + PHOTO_UP
    aim.copy(model.position)
    aim.y += 0.8
  }

  function stop() {
    shot.on = false
    if (slowed) setSlowmo(0)
    slowed = false
  }

  function scale() {
    if (!shot.on || game.online || !settings.crashCam) return 1
    return SLOW + (1 - SLOW) * smooth01((shot.t - SLOW_UNTIL) / SLOW_OUT)
  }

  // Before the world moves. dt: real time.
  function advance(dt) {
    if (!wanted()) {
      if (shot.on) stop()
      return
    }
    if (!shot.on) start()
    else shot.t += dt
    const slow = scale()
    if (slow < 1 || slowed) setSlowmo((1 - slow) / (1 - SLOW))
    slowed = slow < 1
  }

  const ground = (x, z) => Math.max(terrainHeight(x, z), WATER_LEVEL)
  const pair = ([a, b], u) => a + (b - a) * u

  // Where the subject is now, in `subject`. Returns which way its nose points.
  function follow(s) {
    if (s.of === 'truck') {
      subject.copy(model.position)
      return shot.base
    }
    if (s.of === 'plane') {
      subject.copy(plane.root.position)
      // His nose is -X.
      return plane.root.rotation.y - Math.PI / 2
    }
    if (s.of === 'balloon') {
      balloons.where(BALLOON, subject)
      subject.y += BALLOON_MIDDLE
      return 0
    }
    subject.set(...s.of)
    return 0
  }

  function placeAt(s, u, base, mirror) {
    const angle = base + pair(s.angle, u) * mirror * DEG
    const radius = pair(s.radius, u)
    pos.set(subject.x + Math.sin(angle) * radius, 0, subject.z + Math.cos(angle) * radius)
    pos.y = Math.max(subject.y + pair(s.height, u), ground(pos.x, pos.z) + CLEARANCE)
  }

  // How much stands between the lens and the truck over the whole move: walls, hills and people.
  function blocked(s, base, mirror) {
    let bad = 0
    const speed = Math.hypot(velocity.x, velocity.z)
    // Seconds' worth of its speed it still rolls.
    const roll = speed / (2 * BRAKING)
    for (const u of LOOKS) {
      const on = roll * Math.min(1, u * 2.5)
      subject.copy(model.position)
      subject.x += velocity.x * on
      subject.z += velocity.z * on
      subject.y += ground(subject.x, subject.z) - ground(model.position.x, model.position.z)
      placeAt(s, u, base, mirror)
      const dx = pos.x - subject.x
      const dy = pos.y - subject.y - 1
      const dz = pos.z - subject.z
      const far = Math.hypot(dx, dy, dz)
      ray.origin = { x: subject.x, y: subject.y + 1, z: subject.z }
      ray.dir = { x: dx / far, y: dy / far, z: dz / far }
      // A little past the lens, so it doesn't sit against a wall either.
      if (world.castRay(ray, far + 0.6, true, RAPIER.QueryFilterFlags.EXCLUDE_DYNAMIC)) bad += 2
      for (const p of people) {
        const px = p.x - subject.x
        const pz = p.z - subject.z
        const k = clamp((px * dx + pz * dz) / (dx * dx + dz * dz), 0, 1)
        if (Math.hypot(px - dx * k, pz - dz * k) > (k === 1 ? ELBOW_ROOM : 0.6)) continue
        // Up high it looks over their heads.
        if (subject.y + 1 + dy * k > ground(p.x, p.z) + 2.6) continue
        bad += 1
        break
      }
    }
    return bad
  }

  function cut(index) {
    shot.index = index
    shot.at = shot.t
    const s = SHOTS[index]
    if (s.of !== 'truck') return
    const yaw = Math.atan2(forward.x, forward.z)
    shot.base = yaw
    const { x, z } = model.position
    people = crowd.spots.filter((p) => Math.abs(p.x - x) < NEARBY && Math.abs(p.z - z) < NEARBY)
    let least = Infinity
    for (const [mirror, turn] of TURNS) {
      const bad = blocked(s, yaw + turn * DEG, mirror)
      if (bad >= least) continue
      least = bad
      shot.base = yaw + turn * DEG
      shot.mirror = mirror
      if (bad === 0) break
    }
  }

  function filmPhoto(dt) {
    pos.copy(spot)
    subject.copy(model.position)
    subject.y += 0.8
    // The operator is a touch late, and more so as it rushes by.
    aim.lerp(subject, 1 - Math.exp(-14 * dt))
    const fit = 2 * Math.atan(PHOTO_FRAME / 2 / pos.distanceTo(subject)) / DEG
    camera.fov = clamp(fit, ...PHOTO_FOV)
    return (6 - 9 * smooth01(shot.t / PHOTO)) * motionShare()
  }

  function filmShot() {
    if (shot.index < 0) cut(0)
    else if (shot.t - shot.at >= SHOTS[shot.index].length) cut((shot.index + 1) % SHOTS.length)
    const s = SHOTS[shot.index]
    const raw = clamp((shot.t - shot.at) / s.length, 0, 1)
    // Reduced camera motion travels half as far, around the middle of the same move.
    const u = 0.5 + ((s.swing ? smooth01(raw) * 0.8 + raw * 0.2 : raw) - 0.5) * motionShare()
    if (s.of === 'heli') {
      pos.copy(heli.gimbal.lens)
      aim.copy(heli.gimbal.aim)
      subject.copy(model.position)
      camera.fov = pair(s.fov, smooth01((raw - 0.15) / 0.5))
      return pair(s.roll, u)
    }
    const base = follow(s)
    placeAt(s, u, base, s.of === 'truck' ? shot.mirror : 1)
    aim.copy(subject)
    aim.y += pair(s.up, u)
    camera.fov = pair(s.fov, u)
    return pair(s.roll, u)
  }

  // After the driving cameras, before the crash, sinking and pit shots, which leave from it. Returns whether it had
  // the lens.
  function update(dt, hudFree) {
    if (!shot.on || hudFree || game.placeMode || game.photo.on) return false
    const photo = shot.t < PHOTO
    const roll = photo ? filmPhoto(game.paused ? 0 : dt) : filmShot()
    camera.position.copy(pos)
    camera.up.set(0, 1, 0)
    camera.lookAt(aim)
    if (!photo) {
      const half = Math.tan(camera.fov * DEG / 2)
      if (camera.aspect > 1) camera.rotateY(Math.atan(CARD_SHIFT * half * camera.aspect))
      else camera.rotateX(-Math.atan(CARD_SHIFT_UP * half))
    }
    camera.rotateZ(roll * DEG)
    camera.updateProjectionMatrix()
    if (driverActor) driverActor.visible = true
    heli.root.visible = photo || SHOTS[shot.index].of !== 'heli'
    shadow.copy(subject)
    return true
  }

  return {
    advance,
    update,
    stop,
    scale,
    shadow,
    // The results card waits for the photo finish, which has the screen to itself.
    cardReady: () => (shot.on ? shot.t >= PHOTO : !wanted()),
    // For checking a shot in dev: which one, and how far into it, 0 to 1. -1 is the photo finish.
    show(index, u = 0.5) {
      if (index < 0) shot.t = u * PHOTO
      else {
        shot.t = Math.max(shot.t, PHOTO)
        cut(index)
        shot.at = shot.t - u * SHOTS[index].length
      }
    },
    shot,
    SHOTS,
  }
}

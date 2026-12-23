// The start menu: slow aerial shots around the grid, one after another, with a short dip to dark between them.
import * as THREE from 'three/webgpu'
import { gridPose, terrainHeight } from '../track.js'
import { game } from '../game/state.js'
import { clamp } from '../track/math.js'
import { motionShare, smooth01 } from './spring.js'

// Seconds a shot lasts, and how long the picture takes to go dark at its end and come back.
const HOLD = 13
const DIP = 0.5
// The menu panel covers the left of a wide window, so the grid sits right of centre by this share of half the width.
const PANEL_SHIFT = 0.24
const CLEARANCE = 4
// Whom the helicopter's camera is on: from which second of the shot, and the grid slot. The player's truck is last.
const WATCH = [[0, 0], [3, 3], [6, 1], [9, 3]]
// Seconds it takes to swing from one truck to the next.
const SWING = 1.1
const DEG = Math.PI / 180

// Each shot circles its aim point. Pairs are start and end; it moves between them at a steady pace.
// aim: meters from the middle of the grid: along the road, toward the sea, up.
// angle: 0 is behind the trucks, 90 out on the sea side, 180 in front, -90 inland.
// radius and height: from the aim point. roll: a slight lean, in degrees. shadow: where the shadow map sits, as aim.
// heli: the TV helicopter is in the shot, flying up the road beside the grid: along, toward the sea and up, as aim. The
// aim point then rides along with him, and `aim` is meters from him instead.
const SHOTS = [
  // In from the sea, over the villas.
  { aim: [[0, 30, 4], [0, 14, 2]], angle: [62, 84], radius: [170, 140], height: [48, 40], fov: [34, 32], roll: [4, 3], shadow: [0, 55] },
  // Helicopter circling from inland, with the villas and the sea behind the trucks.
  { aim: [[4, 0, 1], [6, 0, 1]], angle: [-28, -72], radius: [44, 40], height: [21, 17], fov: [42, 40], roll: [-3, -5] },
  // High above, looking almost straight down while the road turns slowly underneath.
  { aim: [[2, 0, 0], [12, 0, 0]], angle: [8, 34], radius: [16, 20], height: [62, 52], fov: [40, 40], roll: [0, 0] },
  // Close beside the TV helicopter's nose, with the camera under it turning to the trucks below, one after another.
  { heli: { along: [-17, -9], sea: [-25, -23], height: [13, 12] }, aim: [[6, 3, -2.8], [5.5, 3, -2.8]], angle: [-106, -84], radius: [12, 11], height: [3.4, 3], fov: [42, 40], roll: [-1, -2] },
  // From ahead, looking back past the start arch at the trucks.
  { aim: [[-2, 0, 2], [-2, 0, 2]], angle: [212, 238], radius: [50, 44], height: [15, 18], fov: [38, 36], roll: [-4, -3] },
  // Rising up from behind the grid until the road ahead opens out.
  { aim: [[4, 0, 2], [24, 0, 2]], angle: [-10, -3], radius: [30, 66], height: [8, 36], fov: [46, 46], roll: [3, 4] },
]

export function createMenuCam({ camera, heli }) {
  const front = gridPose(0)
  const back = gridPose(3)
  const mid = { x: (front.x + back.x) / 2, y: (front.y + back.y) / 2, z: (front.z + back.z) / 2 }
  const fx = Math.sin(front.yaw)
  const fz = Math.cos(front.yaw)
  // Toward the sea, square to the road.
  const sx = fz
  const sz = -fx
  const aim = new THREE.Vector3()
  const shadow = new THREE.Vector3()
  const craft = new THREE.Vector3()
  const watch = new THREE.Vector3()
  const was = new THREE.Vector3()
  let live = false
  let shot = 0
  let t = 0

  const place = (out, along, sea, up) => out.set(mid.x + fx * along + sx * sea, mid.y + up, mid.z + fz * along + sz * sea)

  function next() {
    shot = (shot + 1) % SHOTS.length
    t = 0
  }

  // Slowly up the road beside the grid, his own camera going from truck to truck. He passes them rather than circling,
  // so it has to turn the whole way.
  function flyHeli(path, at) {
    const float = motionShare()
    place(craft, at(path.along), at(path.sea), at(path.height) + Math.sin(t * 0.9) * 0.25 * float)
    let i = 0
    while (i < WATCH.length - 1 && t >= WATCH[i + 1][0]) i++
    const [since, slot] = WATCH[i]
    slotAt(watch, slot)
    if (i > 0) watch.lerp(slotAt(was, WATCH[i - 1][1]), 1 - smooth01((t - since) / SWING))
    const lean = (1.5 + Math.sin(t * 0.63) * 0.9 * float) * DEG
    heli.stage(craft.x, craft.y, craft.z, front.yaw, lean, (2.5 + Math.sin(t * 0.47 + 1.3) * 0.6 * float) * DEG, watch)
  }

  function slotAt(out, slot) {
    const p = gridPose(slot)
    return out.set(p.x, p.y + 1, p.z)
  }

  function update(dt) {
    live = true
    t += dt
    if (t >= HOLD) next()
    const s = SHOTS[shot]
    // Reduced camera motion travels half as far, around the middle of the same move.
    const u = 0.5 + (t / HOLD - 0.5) * motionShare()
    const at = ([a, b]) => a + (b - a) * u
    const [from, to] = s.aim
    place(aim, at([from[0], to[0]]), at([from[1], to[1]]), at([from[2], to[2]]))
    if (s.heli) {
      flyHeli(s.heli, at)
      aim.x += craft.x - mid.x
      aim.y += craft.y - mid.y
      aim.z += craft.z - mid.z
    } else heli.unstage()
    const angle = at(s.angle) * DEG
    const radius = at(s.radius)
    const along = -Math.cos(angle) * radius
    const sea = Math.sin(angle) * radius
    // Barely there: the slow float of a craft holding its line.
    const float = motionShare()
    const x = aim.x + fx * along + sx * sea
    const z = aim.z + fz * along + sz * sea
    const y = aim.y + at(s.height) + Math.sin(t * 0.7) * 0.25 * float
    camera.position.set(x, Math.max(y, terrainHeight(x, z) + CLEARANCE), z)
    camera.up.set(0, 1, 0)
    camera.lookAt(aim)
    // Narrow windows see less to the sides, so the lens opens up to keep the whole grid in.
    const wide = Math.tan(at(s.fov) * DEG / 2) * clamp(1.5 / camera.aspect, 1, 1.7)
    camera.fov = 2 * Math.atan(wide) / DEG
    if (camera.aspect > 1) camera.rotateY(Math.atan(PANEL_SHIFT * wide * camera.aspect))
    camera.rotateZ(at(s.roll) * DEG + Math.sin(t * 0.43 + 1) * 0.006 * float)
    camera.updateProjectionMatrix()
    if (s.shadow) place(shadow, s.shadow[0], s.shadow[1], 0)
    else place(shadow, 0, 0, 0)
    game.hud.setMenuDip(1 - clamp(Math.min(t, HOLD - t) / DIP, 0, 1))
  }

  // Coming back to the menu opens on the next shot.
  function leave() {
    if (!live) return
    live = false
    heli.unstage()
    next()
    game.hud.setMenuDip(0)
  }

  // For checking a shot in dev: which one, and how far into it, 0 to 1.
  function show(index, u = 0.5) {
    shot = index
    t = u * HOLD
  }

  return { update, leave, show, shadow }
}

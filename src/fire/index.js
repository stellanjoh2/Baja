// All the fire in the game: a smoking engine, a burning one, the extinguisher, and a truck blowing up.
import { clearBlastLight, fireBlastLight, updateBlastLight } from '../blastLight.js'
import { createBlobs, FIREBALL, FLAME } from './blobs.js'
import { createGroundBurst } from './groundBurst.js'
import { BLACK, createPuffs, GREY, WHITE } from './puffs.js'

const rand = (a, b) => a + Math.random() * (b - a)
// Wind that leans the smoke, as in juice.js.
const WIND = { x: 0.7, z: 0.35 }
// The hood, in truck space.
const HOOD = { y: 1.72, z: 1.35, halfX: 0.5, halfZ: 0.5 }
const GRAVITY = -14
// Embers of an explosion, each with a trail of smoke this many puffs long.
const EMBERS = 9
const TRAIL = 22

export function createFire(scene) {
  const puffs = createPuffs(scene)
  const blobs = createBlobs(scene)
  const ground = createGroundBurst(scene)

  // A point on the hood. forward, left and up: the truck's own directions.
  function hood(at, { forward, left, up }, out) {
    const x = rand(-HOOD.halfX, HOOD.halfX)
    const z = HOOD.z + rand(-HOOD.halfZ, HOOD.halfZ)
    out.x = at.x + left.x * x + up.x * HOOD.y + forward.x * z
    out.y = at.y + left.y * x + up.y * HOOD.y + forward.y * z
    out.z = at.z + left.z * x + up.z * HOOD.y + forward.z * z
    return out
  }
  const p = { x: 0, y: 0, z: 0 }

  // How many of something to make this frame at `rate` a second. debt is kept by the caller.
  function due(debt, key, rate, dt) {
    debt[key] = Math.min((debt[key] ?? 0) + rate * dt, 6)
    const n = Math.floor(debt[key])
    debt[key] -= n
    return n
  }

  // One truck's engine for one frame. smoke: 0 to 1. fire: 0 to 1. v: how it moves.
  // Everything is spread over the frame's travel, or a fast truck leaves clumps.
  function engine(debt, dt, at, axes, v, smoke, fire) {
    if (dt <= 0) return
    for (let n = due(debt, 'smoke', smoke * (fire > 0 ? 30 : 24), dt); n > 0; n--) {
      const late = Math.random() * dt
      hood(at, axes, p)
      const keep = rand(0.55, 0.78)
      puffs.smoke(p.x - v.x * late, p.y - v.y * late + 0.1, p.z - v.z * late,
        v.x * keep + WIND.x + rand(-0.5, 0.5), Math.max(0, v.y * 0.3) + rand(1.8, 3), v.z * keep + WIND.z + rand(-0.5, 0.5), {
          life: rand(1.2, 1.9) * (fire > 0 ? 1.2 : 1), size0: rand(0.8, 1.2), size1: rand(3, 4.4) * (0.75 + smoke * 0.45),
          kind: fire > 0 ? BLACK : GREY, drag: 1.5, pull: 0.5,
          strength: 0.45 + 0.55 * smoke, lit: fire * 0.8,
        })
    }
    if (fire <= 0) return
    for (let n = due(debt, 'flame', 34 * fire, dt); n > 0; n--) {
      const late = Math.random() * dt
      hood(at, axes, p)
      const keep = rand(0.7, 0.92)
      blobs.add(p.x - v.x * late, p.y - v.y * late - 0.08, p.z - v.z * late,
        v.x * keep + rand(-0.5, 0.5), v.y * 0.8 + rand(1.6, 3.6), v.z * keep + rand(-0.5, 0.5),
        { life: rand(0.34, 0.62), size0: rand(0.36, 0.62), size1: rand(0.16, 0.28), kind: FLAME, drag: 1.4, pull: 3 })
    }
    for (let n = due(debt, 'glow', 9 * fire, dt); n > 0; n--) {
      hood(at, axes, p)
      puffs.glow(p.x, p.y + 0.2, p.z, v.x, v.y, v.z, { life: 0.22, size0: 2.6, size1: 3.4, drag: 0.4, bright: 0.35 })
    }
    for (let n = due(debt, 'spark', 13 * fire, dt); n > 0; n--) {
      hood(at, axes, p)
      puffs.spark(p.x, p.y, p.z, v.x * 0.7 + rand(-2, 2), v.y + rand(2.5, 6), v.z * 0.7 + rand(-2, 2),
        { life: rand(0.4, 0.9), width: 0.022, streak: 0.04, drag: 1.2, pull: -5 })
    }
  }

  // White clouds over the hood: the crew puts it out.
  function douse(debt, dt, at, axes) {
    for (let n = due(debt, 'douse', 26, dt); n > 0; n--) {
      hood(at, axes, p)
      puffs.smoke(p.x, p.y, p.z, axes.forward.x * 1.5 + rand(-2, 2), rand(0.6, 2.2), axes.forward.z * 1.5 + rand(-2, 2),
        { life: rand(0.8, 1.4), size0: 0.5, size1: rand(1.8, 2.8), kind: WHITE, drag: 2.4, pull: 0.3, strength: 0.6 })
    }
  }

  // The extinguisher's jet, from its mouth { x, y, z } along { dx, dy, dz }: thin and fast, and wide where it lands.
  function spray(debt, dt, jet) {
    for (let n = due(debt, 'spray', 70, dt); n > 0; n--) {
      const speed = rand(8.5, 10.5)
      const late = Math.random() * dt * speed
      puffs.smoke(jet.x + jet.dx * late, jet.y + jet.dy * late, jet.z + jet.dz * late,
        jet.dx * speed + rand(-0.6, 0.6), jet.dy * speed + rand(-0.5, 0.5), jet.dz * speed + rand(-0.6, 0.6),
        { life: rand(0.45, 0.65), size0: 0.14, size1: rand(0.9, 1.4), kind: WHITE, drag: 2.2, pull: -0.6, strength: 0.85 })
    }
  }

  // A wheel gun biting: a few short sparks at a wheel.
  function wrench(x, y, z, nx, nz) {
    for (let i = 0; i < 5; i++) {
      puffs.spark(x, y, z, nx * rand(1, 4) + rand(-2, 2), rand(0.5, 4), nz * rand(1, 4) + rand(-2, 2),
        { life: rand(0.18, 0.4), width: 0.016, streak: 0.04, drag: 1.5, pull: -12 })
    }
  }

  // floor: the ground under it. v: how the truck was moving, which the ball leans along.
  function explode(x, y, z, v, floor) {
    const dx = v.x * 0.18
    const dz = v.z * 0.18
    ground.fire(x, y + 0.4, z)
    fireBlastLight(x, y, z)
    puffs.glow(x, y + 0.6, z, dx, 0, dz, { life: 0.16, size0: 10, size1: 22, drag: 1, bright: 2.4 })
    // The halo sits in the middle of the ball, so the front of it stays clear and the glow shows all round.
    puffs.glow(x, y + 2.2, z, dx, 1, dz, { life: 1.7, size0: 16, size1: 30, drag: 1, bright: 0.85 })
    puffs.glow(x, y + 2.2, z, dx, 1, dz, { life: 1.2, size0: 9, size1: 17, drag: 1, bright: 0.8 })
    // The ball: a hot heart, then bulges thrown out round it, the biggest low down.
    blobs.add(x, y + 0.8, z, dx, 2.4, dz, { life: 1.05, size0: 0.8, size1: 2.5, kind: FIREBALL, drag: 2.2, pull: 1.2 })
    for (let i = 0; i < 15; i++) {
      const a = (i / 15) * Math.PI * 2 * 3 + rand(-0.4, 0.4)
      const lift = rand(0.02, 1)
      const out = rand(5, 11) * (1 - lift * 0.45)
      const big = rand(0.85, 1.75) * (1.15 - lift * 0.3)
      blobs.add(x + Math.cos(a) * 0.5, y + 0.5 + lift * 0.6, z + Math.sin(a) * 0.5,
        Math.cos(a) * out + dx, lift * rand(6, 12) + 0.5, Math.sin(a) * out + dz,
        { life: rand(0.75, 1.35), size0: 0.4, size1: big, kind: FIREBALL, drag: 3.4, pull: 1.6, delay: rand(0, 0.07) })
    }
    // A second, smaller burst as the tank goes.
    for (let i = 0; i < 6; i++) {
      const a = Math.random() * Math.PI * 2
      blobs.add(x, y + 1.6, z, Math.cos(a) * rand(2, 5) + dx, rand(5, 9), Math.sin(a) * rand(2, 5) + dz,
        { life: rand(0.8, 1.2), size0: 0.3, size1: rand(0.8, 1.4), kind: FIREBALL, drag: 2.6, pull: 2, delay: rand(0.22, 0.36) })
    }
    // Black smoke boils up out of it and stays.
    for (let i = 0; i < 26; i++) {
      const a = Math.random() * Math.PI * 2
      const out = rand(0.5, 4.5)
      puffs.smoke(x + Math.cos(a) * out * 0.3, y + rand(0.3, 2), z + Math.sin(a) * out * 0.3,
        Math.cos(a) * out + dx + WIND.x, rand(1.5, 6.5), Math.sin(a) * out + dz + WIND.z,
        { life: rand(2, 3.8), size0: 1.6, size1: rand(4.5, 7.5), kind: BLACK, drag: 1.3, pull: 0.7, strength: 1, lit: 1, delay: rand(0.3, 1) })
    }
    for (let i = 0; i < 80; i++) {
      const a = Math.random() * Math.PI * 2
      const up = Math.random()
      const speed = rand(9, 27)
      puffs.spark(x, y + 0.7, z, Math.cos(a) * speed * (1 - up * 0.6), up * speed * 0.8 + 2, Math.sin(a) * speed * (1 - up * 0.6),
        { life: rand(0.45, 1.25), width: rand(0.03, 0.085), streak: rand(0.03, 0.06), drag: 1.7, pull: GRAVITY, extra: 1.2 })
    }
    // Burning lumps on high arcs, each drawing a line of smoke behind it.
    for (let i = 0; i < EMBERS; i++) {
      const a = (i / EMBERS) * Math.PI * 2 + rand(-0.2, 0.2)
      const out = rand(6, 14)
      const vx = Math.cos(a) * out + dx
      const vz = Math.sin(a) * out + dz
      const vy = rand(8, 15)
      const life = rand(1.1, 1.75)
      const size = rand(0.15, 0.28)
      blobs.add(x, y + 0.8, z, vx, vy, vz, { life, size0: size * 1.2, size1: size * 0.6, kind: FLAME, drag: 0.25, pull: GRAVITY })
      puffs.glow(x, y + 0.8, z, vx, vy, vz, { life: life * 1.15, size0: size * 13, size1: size * 9, drag: 0.25, pull: GRAVITY, bright: 1.5 })
      for (let k = 1; k <= TRAIL; k++) {
        const t = (k / TRAIL) * life * 0.92
        const reach = (1 - Math.exp(-0.25 * t)) / 0.25
        const py = y + 0.8 + vy * reach + (GRAVITY / 2) * t * t
        if (py < floor) break
        puffs.smoke(x + vx * reach, py, z + vz * reach, WIND.x, 0.3, WIND.z,
          { life: rand(0.8, 1.3), size0: size * 1.3, size1: size * 3, kind: GREY, drag: 1, pull: 0.2, strength: 0.85, lit: 1, delay: t })
      }
    }
  }

  return {
    engine, douse, spray, wrench, explode,
    update(dt) {
      puffs.update(dt)
      blobs.update(dt)
      ground.update(dt)
      updateBlastLight(dt)
    },
    clear() {
      puffs.clear()
      blobs.clear()
      ground.clear()
      clearBlastLight()
    },
  }
}

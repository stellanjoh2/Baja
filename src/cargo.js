// The load in the bed: spare wheel, cases and fuel can. They only rest there. When the truck jolts they
// lag behind, hop, tip and clatter back, and the straps (truckLinks.js) keep them from getting far.
// Looks only: nothing here pushes on the truck.
import * as THREE from 'three/webgpu'

const GRAVITY = 9.81
// Straps: free play before they bite, how hard they pull after that, and the furthest a hop gets (m).
const SLACK = 0.02
const STRAP = 130
const STRAP_DAMP = 2.5
const HOP_MAX = 0.2
// Share of the speed kept when a piece drops back on the bed.
const BOUNCE = 0.38
// Sliding about on the bed: pull back to its place, damping, furthest it goes (m).
const SLIDE = 170
const SLIDE_DAMP = 7
const SLIDE_MAX = 0.03
// The small load glides across the bed in a turn: a much softer pull back, and only its neighbors and the
// bed sides stop it. BED_SIDE is how far out they reach, GAP keeps faces from touching (m).
const GLIDE = 40
const BED_SIDE = 0.715
const GAP = 0.006
const KNOCK = 0.25
// Tipping: pull back upright and damping. Loose while it is off the bed.
const RIGHT = 150
const RIGHT_AIR = 40
const TIP_DAMP = 5
// A jolt (m/s in one step) above this is the truck being put back on the road, not a bump.
const RESET_JOLT = 14
const JOLT_MAX = 5

// How each piece takes a jolt: hop and tip strength, and its largest tip (radians). The small load is
// strapped looser than the spare wheel: a softer strap lets a big jump throw it higher, a small bump
// moves it hardly more. strap and top stand in for STRAP and HOP_MAX.
const FEEL = {
  Cargo_Spare: { hop: 0.9, tip: 0.55, max: 0.11 },
  Cargo_Case: { hop: 1.05, tip: 0.8, max: 0.1, strap: 90, top: 0.3, glide: true },
  Cargo_Roll: { hop: 1.1, tip: 0.7, max: 0.16, strap: 110, top: 0.3 },
  Cargo_Jerry: { hop: 1.2, tip: 1.2, max: 0.15, strap: 88, top: 0.3, glide: true },
  Cargo_Ammo: { hop: 1.35, tip: 1.1, max: 0.17, strap: 90, top: 0.3, glide: true },
}

const { clamp } = THREE.MathUtils
const quat = new THREE.Quaternion()
const inverse = new THREE.Quaternion()
const spin = new THREE.Vector3()
const speed = new THREE.Vector3()
const jolt = new THREE.Vector3()
const down = new THREE.Vector3()
const tip = new THREE.Quaternion()
const euler = new THREE.Euler()

export function createCargo(chassis) {
  const items = chassis.children.filter((o) => o.name.startsWith('Cargo_')).map((object, i) => {
    const box = new THREE.Box3().setFromObject(object)
    const size = box.getSize(new THREE.Vector3())
    return {
      object,
      feel: FEEL[object.name] ?? FEEL.Cargo_Case,
      rest: object.position.clone(),
      restQuat: object.quaternion.clone(),
      half: { x: size.x / 2, z: size.z / 2 },
      left: box.min.x, right: box.max.x, height: size.y,
      // Every other landing tips it the other way, starting differently per piece.
      side: i % 2 ? 1 : -1,
      off: new THREE.Vector3(),
      vel: new THREE.Vector3(),
      tipX: 0, tipZ: 0, rateX: 0, rateZ: 0,
      last: new THREE.Vector3(),
      ready: false,
      base: null,
    }
  })
  for (const item of items) item.base = items.find((o) => o.object.name === item.object.userData.on) ?? null
  // What stands on another piece moves after it.
  items.sort((a, b) => !!a.base - !!b.base)

  // Side by side across the bed, in order.
  const row = items.filter((item) => item.feel.glide).sort((a, b) => a.rest.x - b.rest.x)

  // How far a piece reaches to each side now, its lean included.
  const leftOf = (item) => item.left + item.off.x - item.height * Math.max(0, Math.sin(item.tipZ))
  const rightOf = (item) => item.right + item.off.x + item.height * Math.max(0, -Math.sin(item.tipZ))

  // Keep the row apart and between the bed sides. way: 1 pushes to the right, -1 to the left.
  function pack(way) {
    let edge = -BED_SIDE
    let next = null
    for (let i = 0; i < row.length; i++) {
      const item = row[way > 0 ? i : row.length - 1 - i]
      const over = edge + (next ? GAP : 0) - (way > 0 ? leftOf(item) : -rightOf(item))
      if (over > 0) {
        item.off.x += over * way
        const other = next ? next.vel.x : 0
        const hit = (other - item.vel.x) * way
        if (hit > 0) {
          // Two pieces share the knock, the bed side gives it back.
          const kick = hit * (1 + KNOCK) * way * (next ? 0.5 : 1)
          item.vel.x += kick
          if (next) next.vel.x -= kick
        }
      }
      edge = way > 0 ? rightOf(item) : -leftOf(item)
      next = item
    }
  }

  function still(item) {
    item.off.set(0, 0, 0)
    item.vel.set(0, 0, 0)
    item.tipX = item.tipZ = item.rateX = item.rateZ = 0
  }

  function step(item, h) {
    const { off, vel, feel, base } = item
    vel.addScaledVector(down, h)
    const floor = base ? base.off.y : 0
    const over = off.y - floor - SLACK
    if (over > 0) vel.y -= ((feel.strap ?? STRAP) * over + STRAP_DAMP * vel.y) * h
    const grip = Math.exp(-SLIDE_DAMP * h)
    // What lies on another piece rides along with it.
    const home = base ? base.off.x : 0
    vel.x = (vel.x - (feel.glide ? GLIDE : SLIDE) * (off.x - home) * h) * grip
    vel.z = (vel.z - SLIDE * off.z * h) * grip
    off.addScaledVector(vel, h)
    if (Math.abs(off.z) > SLIDE_MAX) {
      off.z = Math.sign(off.z) * SLIDE_MAX
      vel.z *= -0.3
    }
    if (!feel.glide) {
      const least = Math.max(home - SLIDE_MAX, base ? -BED_SIDE - item.left : -1)
      const most = Math.min(home + SLIDE_MAX, base ? BED_SIDE - item.right : 1)
      if (off.x < least || off.x > most) {
        off.x = clamp(off.x, least, most)
        vel.x = base ? base.vel.x : vel.x * -0.3
      }
    }
    const top = floor + (feel.top ?? HOP_MAX)
    if (off.y > top) {
      off.y = top
      vel.y = Math.min(vel.y, 0)
    }
    if (off.y < floor) {
      const hit = (base ? base.vel.y : 0) - vel.y
      off.y = floor
      if (hit > 0.3) {
        vel.y += hit * (1 + BOUNCE)
        // It never lands flat: one edge first.
        item.side = -item.side
        item.rateX += item.side * Math.min(hit, 3) * 0.35 * feel.tip
        item.rateZ += item.side * Math.min(hit, 3) * 0.5 * feel.tip
      } else if (hit > 0) vel.y += hit
    }
    const right = off.y > floor + 0.01 ? RIGHT_AIR : RIGHT
    const calm = Math.exp(-TIP_DAMP * h)
    item.rateX = (item.rateX - right * item.tipX * h) * calm
    item.rateZ = (item.rateZ - right * item.tipZ * h) * calm
    item.tipX += item.rateX * h
    item.tipZ += item.rateZ * h
    if (Math.abs(item.tipX) > feel.max) { item.tipX = Math.sign(item.tipX) * feel.max; item.rateX *= -0.35 }
    if (Math.abs(item.tipZ) > feel.max) { item.tipZ = Math.sign(item.tipZ) * feel.max; item.rateZ *= -0.35 }
  }

  function pose(item) {
    const { object, off, base } = item
    object.position.copy(item.rest)
    if (base) {
      // Carried along by the piece under it.
      object.position.sub(base.rest).applyQuaternion(tip.copy(base.object.quaternion).multiply(inverse.copy(base.restQuat).invert())).add(base.object.position)
      object.position.y += off.y - base.off.y
      object.position.x += off.x - base.off.x
      object.position.z += off.z - base.off.z
    } else object.position.add(off)
    // Tipping turns it about its lower edge, not through the bed.
    object.position.y += item.half.x * Math.abs(Math.sin(item.tipZ)) + item.half.z * Math.abs(Math.sin(item.tipX))
    object.quaternion.setFromEuler(euler.set(item.tipX, 0, item.tipZ)).multiply(item.restQuat)
    if (base) object.quaternion.premultiply(tip)
  }

  return {
    items,
    // dt is game time: 0 while paused. Works from the body's velocity, not from the drawn position, so an
    // uneven frame rate doesn't shake the load.
    update(dt, body) {
      if (!(dt > 0)) return
      const v = body.linvel()
      const w = body.angvel()
      const r = body.rotation()
      quat.set(r.x, r.y, r.z, r.w)
      inverse.copy(quat).invert()
      down.set(0, -GRAVITY, 0).applyQuaternion(inverse)
      const time = Math.min(dt, 0.1)
      const steps = Math.ceil(time * 120)
      for (const item of items) {
        // How fast the bed moves right under this piece.
        speed.copy(item.rest).applyQuaternion(quat)
        speed.crossVectors(spin.set(w.x, w.y, w.z), speed)
        speed.x += v.x
        speed.y += v.y
        speed.z += v.z
        jolt.subVectors(speed, item.last)
        item.last.copy(speed)
        if (!item.ready || jolt.length() > RESET_JOLT) {
          item.ready = true
          still(item)
        } else {
          inverse.copy(quat).invert()
          jolt.applyQuaternion(inverse).clampLength(0, JOLT_MAX)
          item.vel.y -= jolt.y * item.feel.hop
          item.vel.x -= jolt.x * 0.4
          item.vel.z -= jolt.z * 0.4
          item.rateX -= jolt.z * item.feel.tip
          item.rateZ += jolt.x * item.feel.tip
        }
      }
      for (let i = 0; i < steps; i++) {
        for (const item of items) step(item, time / steps)
        pack(1)
        pack(-1)
      }
      for (const item of items) pose(item)
    },
  }
}

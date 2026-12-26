// Truck bumps, objects hit and fences broken: the sound and the camera thump for each.
import { forEachShellContact } from '../vehicle.js'
import { createBumpSparks } from './bumpSparks.js'
import { isSoft } from '../softProps.js'
import { clamp } from '../track/math.js'
import { rumbleHit, rumbleScrape } from './rumble.js'

// report: what each truck hit and how hard (truckLife.js), for the damage.
export function createContacts({ world, car, truckBodies, juice, chase, fpsCam, hudMotion, report }) {
  const { body } = car
  // The chase camera's thump, the HUD's rattle and the controller's, from the same knock.
  const kickCam = (intensity, side) => {
    chase.kick(intensity, side)
    hudMotion.hit(intensity, side)
    rumbleHit(intensity)
  }
  // Truck-on-truck bumps: velocities from before the step give the closing speed the contact removed.
  const BUMP_REARM = 0.25
  // A crash into wood sounds like this share of its speed into another truck.
  const TRUNK = 0.4
  const preStepVel = truckBodies.map(() => ({ x: 0, y: 0, z: 0 }))
  const bumpSparks = createBumpSparks({ world, truckBodies, preStepVel, scrape: juice.scrape, touched: report.wall })
  const lastBump = new Map()
  const lastObjectBump = new Map()
  let touchingPairs = new Set()
  let touchingObjects = new Set()
  let bumpClock = 0

  function beforeStep() {
    truckBodies.forEach((b, i) => {
      const v = b.linvel()
      preStepVel[i].x = v.x
      preStepVel[i].y = v.y
      preStepVel[i].z = v.z
    })
  }

  function detectBumps(dt) {
    bumpClock += dt
    const touchingNow = new Set()
    forEachShellContact(world, truckBodies, (i, j) => {
      const key = i * truckBodies.length + j
      touchingNow.add(key)
      if (touchingPairs.has(key) || bumpClock - (lastBump.get(key) ?? -Infinity) < BUMP_REARM) return
      const a = preStepVel[i]
      const b = preStepVel[j]
      const closing = Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z)
      if (closing < 1) return
      lastBump.set(key, bumpClock)
      const pa = truckBodies[i].translation()
      const pb = truckBodies[j].translation()
      // Whoever drove harder at the other did the ramming.
      const toward = (v, sign) => sign * (v.x * (pb.x - pa.x) + v.z * (pb.z - pa.z))
      report.truck(i, j, closing, toward(a, 1) > toward(b, -1) ? i : j)
      juice.bump(closing, (pa.x + pb.x) / 2, (pa.z + pb.z) / 2, i === 0)
      // How hard they drove into each other counts in full.
      // Speed that only slid past is a scrape and counts for a third.
      const dx = pb.x - pa.x
      const dz = pb.z - pa.z
      const gap = Math.hypot(dx, dz) || 1
      const square = ((a.x - b.x) * dx + (a.z - b.z) * dz) / gap
      const slide = Math.abs((a.x - b.x) * dz - (a.z - b.z) * dx) / gap
      const ram = Math.max(square, closing / 3)
      juice.crash(ram, (pa.x + pb.x) / 2, (pa.z + pb.z) / 2, i === 0, { slide })
      if (i === 0) {
        const right = bodyRight()
        const side = (pb.x - pa.x) * right.x + (pb.z - pa.z) * right.z
        kickCam(clamp((closing - 1) / 8, 0, 1.25), Math.sign(side) || 1)
        fpsCam.ram(ram, dx / gap, dz / gap)
      }
    })
    touchingPairs = touchingNow
    detectObjectHits()
    bumpSparks.step(dt)
  }

  // broke: how many planks and posts came loose, each with its own thud.
  function noteFenceBreak(who, speed, x, z, broke) {
    report.fence(who, speed)
    juice.bump(speed * 0.6, x, z, who === 0)
    juice.woodBreak(broke, speed, x, z, who === 0)
    bumpSparks.fence(who, speed, x, z)
    if (who === 0) kickCam(clamp(speed / 30, 0.15, 0.8), Math.random() < 0.5 ? -1 : 1)
  }

  // One step of a truck on the roadside barriers (barrierGlide.js): sparks for as long as it lasts,
  // and a knock as it gets there.
  function noteScrape(who, touch, dt) {
    juice.scrape(dt, touch)
    if (who === 0) rumbleScrape()
    if (touch.first) report.wall(who, touch.into)
    if (!touch.first || touch.into < 1.5) return
    juice.bump(touch.into * 0.6, touch.x, touch.z, who === 0)
    if (who !== 0) return
    const right = bodyRight()
    kickCam(clamp((touch.into - 1.5) / 14, 0, 1.25), Math.sign(touch.nx * right.x + touch.nz * right.z) || 1)
  }

  // The player's truck thrown back off something solid (crashBounce.js). onWall: a barrier or bridge wall,
  // where noteScrape has already made the thud and the sparks.
  function noteCrash(touch, dt, onWall = false) {
    const { x, z, nx, nz, into } = touch
    fpsCam.ram(into, -nx, -nz)
    const soft = !onWall && isSoft(touch.collider)
    if (!soft) juice.crash(into, x, z, true, { wall: true })
    // A trunk doesn't ring, but the truck's nose still crumples on it.
    else if (touch.wood) juice.crash(into * TRUNK, x, z, true)
    if (onWall) return
    report.wall(0, into, soft)
    juice.scrape(dt, { ...touch, soft })
    juice.bump(into * 0.6, x, z, true)
    const right = bodyRight()
    kickCam(clamp((into - 1.5) / 8, 0, 1.25), Math.sign(nx * right.x + nz * right.z) || 1)
  }

  function bodyRight() {
    const q = body.rotation()
    return {
      x: 1 - 2 * (q.y * q.y + q.z * q.z),
      z: 2 * (q.x * q.z - q.w * q.y),
    }
  }

  // Hull is the first collider. Shells only meet other trucks, so barriers,
  // rocks and walls show up here. Ground contacts point up and are ignored.
  function detectObjectHits() {
    const hull = body.collider(0)
    const pre = preStepVel[0]
    const post = body.linvel()
    const dvx = post.x - pre.x
    const dvz = post.z - pre.z
    const hitSpeed = Math.hypot(dvx, dvz)
    const touchingNow = new Set()
    let struck = false
    world.contactPairsWith(hull, (other) => {
      if (other.parent()?.handle === body.handle) return
      const handle = other.handle
      touchingNow.add(handle)
      if (struck || touchingObjects.has(handle)) return
      if (bumpClock - (lastObjectBump.get(handle) ?? -Infinity) < BUMP_REARM) return
      world.contactPair(hull, other, (manifold) => {
        if (struck || Math.abs(manifold.normal().y) > 0.55 || hitSpeed < 1.5) return
        struck = true
        lastObjectBump.set(handle, bumpClock)
        const right = bodyRight()
        const side = dvx * right.x + dvz * right.z
        kickCam(clamp((hitSpeed - 1.5) / 8, 0, 1.25), Math.sign(side) || 1)
      })
    })
    touchingObjects = touchingNow
  }

  return {
    beforeStep,
    detectBumps,
    noteFenceBreak,
    noteScrape,
    noteCrash,
    get clock() {
      return bumpClock
    },
  }
}

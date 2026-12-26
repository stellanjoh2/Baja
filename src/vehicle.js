import RAPIER from '@dimforge/rapier3d-compat'

// Raycast suspension plus a combined-slip tire with a relaxation length.
// Grip is a force from slip, not a constraint that cancels lateral speed in one frame.
// That constraint is what made the truck yaw itself into a spin on uneven ground.
const MASS = 2720
const GRAVITY = 9.81
const REST = 0.34
// Travel either side of ride height that the HUD bars and shocks are scaled to.
const TRAVEL = 0.18
// How far a tire may reach down, and how far it may rise into the body.
const DROOP = 0.3
const SQUEEZE = 0.29
// The same rise limit for a turned front tire, one entry per 0.05 rad of steer. A turned
// tire meets the body behind the arch long before the fender. Measured on the truck mesh by
// scripts/clearance.mjs with 1.5 cm to spare; vehicle.test.mjs checks it against the mesh.
const STEER_STEP = 0.05
const STEER_ROOM = [0.29, 0.29, 0.29, 0.29, 0.29, 0.28, 0.265, 0.245, 0.2, 0.15, 0.118, 0.096, 0.08, 0.07, 0.061, 0.054]
function tireRoom(steer) {
  const at = Math.min(Math.abs(steer) / STEER_STEP, STEER_ROOM.length - 1.001)
  const i = Math.floor(at)
  return STEER_ROOM[i] + (STEER_ROOM[i + 1] - STEER_ROOM[i]) * (at - i)
}
// In the air the wheel returns here, just off ride height, instead of hanging
// at full travel. Accel and brake pitch stay on the ground.
const AIR_HANG = 0.04
const AIR_RETURN = 12
// The physics finds the ground up to DROOP below a tucked wheel and reaches it within one step. The drawn wheel falls
// there instead: how fast it picks up speed (m/s²), and its top speed (m/s). Only drawn, never felt.
const DRAWN_FALL = 60
const DRAWN_FALL_MAX = 4
// A drawn wheel this far (m) off the ground the physics already stands on carries nothing yet, so its rubber stays round.
const DRAWN_CLEAR = 0.05
// How fast (m/s) a front tire gets its full reach back once it lands from a boost lift.
const DROOP_RETURN = 0.4
const STATIC = (MASS * GRAVITY) / 4
const SLACK = { load: 0, along: 0, across: 0, sunk: 0 }
const SPRING = 32000
// Extra spring on the average of all four wheels, so the nose can still pitch
// while the body stays at ride height.
const HEAVE = 30000
// Share of the pitch spring given back, so throttle squat and brake dive settle deeper.
const PITCH_GIVE = 0.1
// Share of the roll spring given back, so a held corner lays the body well over.
const ROLL_GIVE = 0.6
// Extra give while the driver is on the pedals, so a hard stop digs the nose in
// and a launch lifts it. It eases in and out with the pedal, and bumps and
// landings off the pedals keep the stiffer spring.
const DIVE_GIVE = 0.65
const SQUAT_GIVE = 0.82
const GIVE_RATE = 8
// Speed (m/s) below which the brake dive eases off, so the nose is already coming up at the stop.
const DIVE_EASE = 9
const PRELOAD = STATIC
const BUMP = 272000
// Soft anti-roll. The front bar stays stiffer than the rear.
const ARB_FRONT = 2400
const ARB_REAR = 1600
// The last stretch before the rise limit firms up, so a deep lean or dive eases onto the stop.
const STOP_LEAD = 0.07
const STOP_RATE = 110000
const STOP_RETURN = 0.2
// Springs push along the body, so a squat pushed the truck back and a lean pushed it out of
// the corner. This share of that tilt is taken out again, so the sway costs no pace.
const PUSH_UPRIGHT = 0.5
const POWER = 280000
const MAX_AXLE = 10240
// Extra engine for a person driving, off the boost only: it fades out as the nitro comes in, so a burn is as
// fast as before. Their truck squats and sways more than the rivals' (input.steady), and that cost it pace on
// every straight and climb.
const DRIVER_POWER = 0.3
const DRIVER_TORQUE = 0.12
// Steep climbs are held back by the rear tires, not the engine, so uphill a person also gets this much more
// drive grip. Full from CLIMB_FULL, the rise per meter along the slope.
const DRIVER_CLIMB = 0.2
const CLIMB_FULL = 0.2
// Low gear while the truck is slow: more axle torque, and enough extra rear
// grip to put it down. Full below LOW_FULL m/s, gone by LOW_END, so a crawl
// up a hill or a reverse has pull without raising speed on the straights.
const LOW_FULL = 4
const LOW_END = 8
const LOW_TORQUE = 0.7
const LOW_GRIP = 0.38
// Extra rear grip for putting power down, forward drive only, so braking and cornering grip stay
// as they were. Nothing below DRIVE_FROM m/s (it lifted the front wheels at launch), full from DRIVE_FULL.
const DRIVE_GRIP = 0.1
const DRIVE_FROM = 8
const DRIVE_FULL = 16
// Low-range reverse. The front axle takes the share the rear cannot hold,
// which is what climbs a grade with the nose pointing downhill.
const REVERSE = 0.85
// Brake torque per wheel. The last of the pedal adds enough to stop all four
// wheels dead at any load; lighter braking keeps them turning. The AI drives
// with input.steady, which skips the lock-up and the extra dive, squat and roll: its
// corner speeds are planned for rolling tires, and it ran off the road without it.
const BRAKE_F = 4240
const BRAKE_R = 2400
const BRAKE_LOCK = 12000
const LOCK_PEDAL = 0.75
// Pedal lag. Quick at a crawl, so a hill start bites before the truck rolls back.
const DRIVE_RISE = 6
const LOW_DRIVE_RISE = 9
// A half-pressed trigger in low gear gives about two thirds pull. A straight
// line left nothing to climb with once the slope had taken its share.
const LOW_PEDAL = 0.4
const CORNER_F = 7.2
const CORNER_R = 8.6
// Normal driving. The fronts were already at the limit, so more lock only
// scrubbed. Two fifths more lateral bite, given back as a slide builds.
// The AI's corner speeds (TUNE.lateral in ai.js) are planned for this grip.
const TURN = 0.4
// More bite for a person driving, over TURN, so the truck turns in sooner and holds a tighter line at speed.
// The front gets more of it, or it would only push wide less. Slides keep the grip they are tuned for.
const DRIVER_TURN_F = 0.3
const DRIVER_TURN_R = 0.22
// Only while steering, full from KEEN_STEER, so straight running and the way it comes off a wall stay as they were.
const KEEN_STEER = 0.35
// It goes again as the truck slides sideways (rad) or gets very fast (m/s): that much grip would trip it over.
const KEEN_SLIDE = [0.15, 0.35]
const KEEN_FAST = [24, 32]
// Asphalt grips a little more than sand for a person driving: a higher side limit, a quicker bite (the front
// most, so it turns in tighter) and shorter braking. Sand is the feel everything above is tuned for.
// Slides keep their own grip, and launches too: more drive grip there lifts the front wheels.
const PAVED_SIDE = 0.08
const PAVED_BITE_F = 0.14
const PAVED_BITE_R = 0.1
const PAVED_BRAKE = 0.1
const LONG_STIFF = 10.5
const MU_LAT = 1.12
const MU_LONG = 1.05
const RELAX_LONG = 0.14
const RELAX_LAT = 0.42
// Tire force builds with distance rolled, so near standstill it took a full
// second to arrive: the wheels were turned and the truck went straight on.
// These are the slowest speeds (m/s) the build-up runs at, for drive and for side grip.
const CRAWL_LONG = 1.2
const CRAWL_LAT = 3
// Extra side stiffness at a crawl, so the truck follows the front wheels
// instead of pushing wide. Full below BITE_FULL m/s, gone by BITE_END, so
// hairpins gain from it and fast corners drive as before.
const LOW_CORNER_F = 0.8
const LOW_CORNER_R = 0.5
const BITE_FULL = 6
const BITE_END = 13
const SIDE_VISCOUS = 5600
const LOW_SIDE_VISCOUS = 10000
// One wheel is never allowed to push much more than five times its share of the
// weight; a spike above that at the rear kicks the tail up and flips the truck forward.
const SUSP_CAP = STATIC * 5
const DAMPER_RATE = 3
// Soft at the slow speeds of weight transfer, firm once a wheel is moving
// fast enough to be a landing or a whoop. The nose can rise on throttle and
// dive on the brakes, then settle, without pogoing off bumps.
const BUMP_LOW = 1050
const BUMP_HIGH = 3500
const REBOUND_LOW = 1500
const REBOUND_HIGH = 8000
const DAMPER_KNEE = 0.55
// Pitch damping. The springs are soft enough that without it a hard stop hits the stop and bounces.
const PITCH_DAMP = 12000
// Drift: handbrake or trail braking into a turn unloads the rear and lets it step out.
// Throttle with steering holds the slide; past MAX_BETA the rear grips again.
const DRIFT_REAR_GRIP = 0.55
const DRIFT_YAW = 9000
const DRIFT_HOLD_FADE = 0.3
const DRIFT_FADE = 2.4
const MAX_BETA = 1.0
// Power drift: a handbrake tap into a turn starts it, and throttle keeps it going for as long as
// the driver steers into the turn. Steering sets the slide angle (rad) and the line: in is wide and
// tight, neutral is shallow and opens up. Letting go, countersteering, lifting off or braking all
// end it, but only when held: a short correction is part of a long slide.
// Without this a short tap died at once and a longer one spun the truck to a stop.
const FLOW_FROM = 8
const FLOW_END = 5
const FLOW_IN = 0.56
const FLOW_NEUTRAL = 0.3
const FLOW_PULL = 0.14
const FLOW_SWING = 1.6
const FLOW_GRACE = 0.35
// Seconds of neutral steering or countersteer before the drift starts to fade.
const FLOW_NEUTRAL_HOLD = 1
const FLOW_COUNTER_HOLD = 0.8
// Everything that answers a countersteer in a slide works this much harder from half lock against it: the nose, the
// line and the front wheels. The truck's weight eats most of it: 0.2 catches a slide about 10% sooner.
const FLOW_COUNTER_QUICK = 0.2
const FLOW_FILL = 2.5
const FLOW_NEUTRAL_FADE = 0.6
const FLOW_COUNTER_FADE = 1.8
const FLOW_LIFT_FADE = 1.5
// Sideways pull (m/s²) toward the inside of the turn at full, neutral and counter steering. The tires
// alone give about 10 whatever the steering does, so a slide ran wide and only the handbrake tightened it.
const FLOW_ARC_IN = 16.5
const FLOW_ARC_NEUTRAL = 7
const FLOW_ARC_COUNTER = 0
// How hard the line is held to that, and the most it may add to the tires (m/s²).
const FLOW_ARC_CHASE = 2.5
const FLOW_ARC_MAX = 7.5
// How loose the rear is in a power drift, against a full handbrake slide. Looser runs wide:
// at 0.1 the drift follows about the same line as a full-lock turn on grip.
const FLOW_LOOSE = 0.1
// Yaw control that holds the angle: how hard it chases it, and the torque it may use.
const FLOW_CHASE = 3.2
const FLOW_YAW = 42000
const FLOW_YAW_MAX = 38000
// The front wheels follow the slide on their own, like a driver catching it.
const FLOW_CATCH = 0.85
const FLOW_STEER = 0.35
// Share of the speed the sideways tires scrub off that is given back on full throttle,
// so the engine still accelerates the truck. Top speed and hills stay the engine's business.
const FLOW_CARRY = 0.9
// Full steering gives back less, so a tight line costs a little speed and can be held through a hairpin.
const FLOW_CARRY_IN = 0.84
// Plain cornering loosens the rear with speed so the tail swings wider in fast turns.
// Nothing below CARVE_LOW m/s, full effect from CARVE_HIGH m/s.
const CARVE_REAR_LOOSEN = 0.2
const CARVE_LOW = 8
const CARVE_HIGH = 22
// The lever builds over a fraction of a second and drops fast on release, so a tap flicks the
// rear and the engine is back at once. With throttle and steering the power drift takes over.
const PULL_RISE = 5
const PULL_FALL = 18
// Nitro pushes through the center of mass, so the surge itself does not pitch.
// The rear tires twist the chassis instead: as the burn hits, the nose rears up, the
// front tires clear the ground for about half a second, and the truck drops back
// onto them while the burn goes on. It only works with the rear wheels down, so a
// jump cannot be steered or wheelied in the air.
const NITRO_FORCE = 10500
const NITRO_POWER = 0.6
const LIFT_RISE = 0.1
const LIFT_HOLD = 0.35
const LIFT_FADE = 0.15
// Seconds off the boost before the next burn kicks again, so tapping it cannot hold a wheelie.
const LIFT_REARM = 0.7
// Kick as a multiple of what holds the front axle up, and the nose angle where it lets go.
const LIFT_KICK = 2.5
const LIFT_NOSE = 0.4
const LIFT_NOSE_FADE = 0.08
const LIFT_DAMP = 9000
// Extra weight over the nose once the kick lets go, as a share of what holds the front axle up,
// so the front drops faster than it rose.
// It needs ground to land on: once the ground under the front tires falls LIFT_EDGE meters below
// the slope the rear stands on, the nose comes down gently instead of diving off the edge.
const LIFT_DROP = 0.85
const LIFT_EDGE = 0.3
const LIFT_LOOK = 1.5
// Seconds the straps take to stop the body.
const LIFT_STRAP = 0.035
// Shorter hops of the front tires than this (s) are ripples, not slams.
const SLAM_AIR = 0.12
// Hydraulic stop for the front after a slam: for SLAM_CATCH seconds it brakes the last part of the
// spring's travel, stopping the nose in about SLAM_STOP seconds, or the tires sink into the ground.
const SLAM_CATCH = 0.25
const SLAM_STOP = 0.03
const SLAM_FROM = 0.05
// The front tires are the steering. With both of them off the ground, yaw
// dies quickly and the burn holds a straight line.
const NITRO_STRAIGHT = 42000

export const SUSPENSION = { restLength: REST, maxTravel: TRAVEL, maxDroop: DROOP, maxSqueeze: SQUEEZE, tireRoom }

// Both front wheels share one angle. A light truck's mechanical stop is about
// 42°. It stays available at hairpin speeds, which is what tightens a slow
// turn, and blends into the smaller race rack once the truck is moving fast.
const PARK_LOCK = 0.73
export function steerLock(speed, drift = 0) {
  const crawl = 1 / (1 + speed * 0.18)
  const race = (0.46 + 0.18 * crawl) / (1 + speed * 0.04 * (1 - drift * 0.7))
  const along = (speed * speed) / (speed * speed + 36)
  return race + (PARK_LOCK - race) * (1 - along)
}

// delay: W is also nose-down, so a short hop over a bump must not get air control.
export const AIR = { pitch: 1792, roll: 1344, gravity: 1.4, delay: 0.3 }
// A real jump lands heavier, so the impact settles the truck instead of kicking
// a wheel up and flipping it. The extra mass drops off once the landing is done.
const LAND_MASS = 1.2
const LAND_HOLD = 0.5
// Share of their grip the tires lose right after a crash (input.loose, crashBounce.js).
const LOOSE_GRIP = 0.85
const COM = { x: 0, y: 0.6, z: 0.1 }
const INERTIA = { x: 3360, y: 6400, z: 1440 }

// Rapier's addTorque persists after landing, so air input goes in as this step's impulse.
export function airControl(body, pitch, roll, dt) {
  const q = body.rotation()
  const torque = rotate(q, { x: -pitch * AIR.pitch, y: 0, z: -roll * AIR.roll })
  body.applyTorqueImpulse(scale(torque, dt), true)
}

// Burn and refill rates are per second of a full tank, so a full one lasts 3 s.
export const NITRO = { burn: 1 / 3, refill: 1 / 10, minStart: 0.2, refillDelay: 0.8 }

// A pit stop fills the tank this far (game/truckLife.js). Everything else fills it to 1 at most.
export const DOUBLE_TANK = 2

export function createNitro(amount = 1) {
  return { amount, active: false, cooldown: 0 }
}

// Adds to a tank, up to `most`. One that already holds more keeps it.
export function fillNitro(tank, add, most = 1) {
  tank.amount = Math.max(tank.amount, Math.min(most, tank.amount + add))
}

export function stepNitro(tank, want, dt) {
  const canStart = tank.active || tank.amount >= NITRO.minStart
  if (want && canStart && tank.amount > 0) {
    tank.active = true
    tank.amount = Math.max(0, tank.amount - NITRO.burn * dt)
    tank.cooldown = NITRO.refillDelay
    if (tank.amount <= 0) tank.active = false
  } else {
    tank.active = false
    tank.cooldown = Math.max(0, tank.cooldown - dt)
    if (tank.cooldown <= 0) fillNitro(tank, NITRO.refill * dt)
  }
  return tank.active ? 1 : 0
}

// The sideways pull a power drift holds by steering (m/s²), for a driver that plans it (ai.js).
export const FLOW_ARC = { into: FLOW_ARC_IN, neutral: FLOW_ARC_NEUTRAL, counter: FLOW_ARC_COUNTER }

// A held power drift fills the tank on top of the normal refill. Nothing for the first second, then
// faster the longer it lasts, so one long slide always beats several short ones. A 3.5 s slide is worth
// about a third of a tank. `most` stops circling on the spot from filling it.
// rates: tank per second. gap: seconds a correction or a hop may interrupt the slide.
export const DRIFT_NITRO = { from: 1, full: 3, low: 0.08, high: 0.16, most: 0.5, slip: 0.15, speed: 8, gap: 0.65 }

export function createDriftNitro() {
  return { time: 0, away: 0, earned: 0 }
}

export function inPowerDrift(vehicle, speed) {
  return vehicle.flow >= 0.5 && vehicle.slide >= DRIFT_NITRO.slip && speed >= DRIFT_NITRO.speed && vehicle.grounded >= 2
}

// Returns what this step added. Burning pauses it: spending and earning at once would never run dry.
export function stepDriftNitro(run, tank, vehicle, speed, dt) {
  if (!inPowerDrift(vehicle, speed)) {
    run.away += dt
    if (run.away > DRIFT_NITRO.gap) run.time = run.earned = 0
    return 0
  }
  run.away = 0
  run.time += dt
  if (tank.active || run.time < DRIFT_NITRO.from) return 0
  const held = clamp((run.time - DRIFT_NITRO.from) / (DRIFT_NITRO.full - DRIFT_NITRO.from), 0, 1)
  const rate = DRIFT_NITRO.low + (DRIFT_NITRO.high - DRIFT_NITRO.low) * held
  const add = Math.max(0, Math.min(rate * dt, DRIFT_NITRO.most - run.earned, 1 - tank.amount))
  run.earned += add
  tank.amount += add
  return add
}

// Collision groups are (membership << 16) | filter.
// The small hull carries the truck on the ground; the shell is the visible truck
// and only meets other shells, so a bigger shape cannot change how it drives.
const GROUP_WORLD = 0x1
const GROUP_HULL = 0x2
const GROUP_SHELL = 0x4
// Thin roadside props (fences): the hull bumps them, the wheel rays pass
// through, so a truck can't end up perched on a rail.
const GROUP_PROP = 0x8
export const WORLD_GROUPS = (GROUP_WORLD << 16) | 0xffff
export const PROP_GROUPS = (GROUP_PROP << 16) | 0xffff
// Stops loose things (cones) but no part of a truck.
export const SCENERY_GROUPS = (0x20 << 16) | GROUP_WORLD
export const HULL_GROUPS = (GROUP_HULL << 16) | GROUP_WORLD | GROUP_PROP
const SHELL_GROUPS = (GROUP_SHELL << 16) | GROUP_SHELL
// Going under (game/sinking.js) the shell meets the ground as well, or the nose sinks into the seabed.
const SUNK_GROUPS = (GROUP_SHELL << 16) | GROUP_WORLD
const RAY_GROUPS = (GROUP_WORLD << 16) | GROUP_WORLD

// Half extents and centers in truck space, measured from baja_truck.glb.
const SHELL = [
  { half: [1.0, 0.42, 2.5], at: [0, 1.45, 0] }, // body, bumper to bumper
  { half: [1.25, 0.42, 0.62], at: [0, 0.92, 1.45] }, // front wheels and flares
  { half: [1.25, 0.42, 0.62], at: [0, 0.92, -1.55] }, // rear wheels and flares
  { half: [0.86, 0.4, 1.4], at: [0, 2.25, -0.7] }, // cage and roof
]
const SHELL_ROUND = 0.08
const SHELL_GRIP = 0.3
// How much of the closing speed two trucks bump apart with.
const SHELL_BOUNCE = 0.25

export function createTruckBody(world) {
  const body = world.createRigidBody(
    RAPIER.RigidBodyDesc.dynamic()
      .setCanSleep(false)
      .setCcdEnabled(true),
  )
  world.createCollider(
    RAPIER.ColliderDesc.cuboid(0.72, 0.32, 1.15)
      .setTranslation(0, 0.85, -0.05)
      .setFriction(0.06)
      .setRestitution(0)
      .setCollisionGroups(HULL_GROUPS),
    body,
  )
  for (const { half, at } of SHELL) {
    world.createCollider(
      RAPIER.ColliderDesc.roundCuboid(half[0] - SHELL_ROUND, half[1] - SHELL_ROUND, half[2] - SHELL_ROUND, SHELL_ROUND)
        .setTranslation(at[0], at[1], at[2])
        .setDensity(0)
        .setFriction(SHELL_GRIP)
        .setRestitution(SHELL_BOUNCE)
        .setCollisionGroups(SHELL_GROUPS),
      body,
    )
  }
  configureChassis(body)
  return body
}

// on: the visible truck lands on the ground, not only the small hull. Never while it drives.
// grip: its friction, more for a wreck that has to lie still on its belly.
export function setShellSolid(body, on, grip = SHELL_GRIP) {
  for (let k = 1; k <= SHELL.length; k++) {
    body.collider(k).setCollisionGroups(on ? SUNK_GROUPS : SHELL_GROUPS)
    body.collider(k).setFriction(grip)
  }
}

// Calls touching(i, j, manifold) for each pair of bodies (i < j) whose shells are in contact after the last step.
export function forEachShellContact(world, bodies, touching) {
  const index = new Map(bodies.map((body, i) => [body.handle, i]))
  const seen = new Set()
  for (let i = 0; i < bodies.length; i++) {
    const body = bodies[i]
    for (let k = 0; k < body.numColliders(); k++) {
      const shell = body.collider(k)
      if (shell.collisionGroups() !== SHELL_GROUPS) continue
      world.contactPairsWith(shell, (other) => {
        const j = index.get(other.parent()?.handle)
        if (j === undefined || j <= i) return
        const key = i * bodies.length + j
        if (seen.has(key)) return
        world.contactPair(shell, other, (manifold) => {
          if (seen.has(key) || manifold.numContacts() === 0) return
          seen.add(key)
          touching(i, j, manifold)
        })
      })
    }
  }
}

export function applyDrag(body, dt) {
  const v = body.linvel()
  const horiz = Math.hypot(v.x, v.z)
  if (horiz <= 0.4) return
  const drag = 3.4 * horiz * horiz * dt
  body.applyImpulse({ x: (-v.x / horiz) * drag, y: 0, z: (-v.z / horiz) * drag }, true)
}

export function placeBody(body, vehicle, { x, y, z, yaw }) {
  body.setTranslation({ x, y, z }, true)
  body.setRotation({ x: 0, y: Math.sin(yaw / 2), z: 0, w: Math.cos(yaw / 2) }, true)
  body.setLinvel({ x: 0, y: 0, z: 0 }, true)
  body.setAngvel({ x: 0, y: 0, z: 0 }, true)
  body.resetForces(true)
  body.resetTorques(true)
  body.setGravityScale(1, true)
  vehicle.reset()
}

export function configureChassis(body) {
  body.setLinearDamping(0.025)
  body.setAngularDamping(0.3)
  // Yaw inertia is the heavy one so a bump cannot whip the nose around.
  // The mass sits just above the axle, forward of center, so the truck leans
  // and dives but the front still has the grip that keeps a straight line stable.
  setChassisMass(body, 1)
}

function setChassisMass(body, scale) {
  body.setAdditionalMassProperties(
    MASS * scale,
    COM,
    { x: INERTIA.x * scale, y: INERTIA.y * scale, z: INERTIA.z * scale },
    { x: 0, y: 0, z: 0, w: 1 },
    true,
  )
}

// paveAt(x, y, z): how much of the ground there is asphalt, 0 to 1. Without it, everything drives like sand.
export function createVehicle(world, body, corners, paveAt = null) {
  const spec = symmetrize(corners)
  const wheels = spec.map((wheel) => ({
    ...wheel,
    length: REST,
    // As drawn: the length, how fast it is reaching down, and the length and turn before the last step.
    drawn: REST,
    falling: 0,
    drawnWas: REST,
    rotationWas: 0,
    droop: DROOP,
    rotation: 0,
    omega: 0,
    fx: 0,
    fy: 0,
    grounded: false,
    susp: 0,
    slip: 0,
    sunk: 0,
    nx: 0,
    ny: 1,
    nz: 0,
    cx: 0,
    cy: 0,
    cz: 0,
  }))
  let steerAngle = 0
  let steerWas = 0
  let grounded = 0
  let drive = 0
  let drift = 0
  let pull = 0
  let flow = 0
  // Pace of the slide's answer to the steering, 1 unless countersteering.
  let flowQuick = 1
  let flowDir = 0
  let flowAngle = 0
  let flowLift = 0
  let flowIdle = 0
  let flowArc = 0
  let slide = 0
  let course = 0
  let courseRate = 0
  let braking = false
  let brakePedal = 0
  let reverseGear = false
  let airTime = 0
  let plant = 0
  let massScale = 1
  let burn = 0
  let rest = LIFT_REARM
  let lift = 0
  // Seconds both front tires have been up, and the speed (m/s) they last slapped down at.
  let frontAir = 0
  let frontSlam = 0
  let caught = 0
  let pedalGive = 0
  // Standing still or moved by the pit stop, so the ground's push on the tires is not a real one.
  let still = false
  // The wheels have been blown off: nothing holds the truck up or drives it.
  let bare = false

  function setMassScale(scale) {
    if (scale === massScale) return
    massScale = scale
    setChassisMass(body, scale)
  }

  function reset() {
    drive = 0
    drift = 0
    pull = 0
    flow = 0
    flowAngle = 0
    flowIdle = 0
    flowArc = 0
    slide = 0
    courseRate = 0
    braking = false
    brakePedal = 0
    reverseGear = false
    steerAngle = 0
    grounded = 0
    airTime = 0
    plant = 0
    burn = 0
    rest = LIFT_REARM
    lift = 0
    frontAir = 0
    frontSlam = 0
    caught = 0
    pedalGive = 0
    setMassScale(1)
    for (const wheel of wheels) {
      wheel.length = REST
      wheel.drawn = REST
      wheel.falling = 0
      wheel.droop = DROOP
      wheel.rotation = 0
      wheel.omega = 0
      wheel.fx = 0
      wheel.fy = 0
      wheel.grounded = false
      wheel.susp = 0
      wheel.slip = 0
    }
    rememberStep()
  }

  // Before every physics step, so the wheels can be drawn part way between two steps like the body.
  function rememberStep() {
    steerWas = steerAngle
    for (const wheel of wheels) {
      wheel.drawnWas = wheel.drawn
      wheel.rotationWas = wheel.rotation
    }
  }

  // limit: how far the wheel may rise into the body.
  function drawWheel(wheel, limit, dt) {
    const fall = Math.min(wheel.falling + DRAWN_FALL * dt, DRAWN_FALL_MAX)
    const next = Math.min(wheel.length, Math.max(wheel.drawn + fall * dt, REST - limit))
    wheel.falling = Math.max(0, (next - wheel.drawn) / dt)
    wheel.drawn = next
  }

  // off: the truck has lost its wheels, until this is called again with false.
  function shedWheels(off) {
    if (bare === off) return
    bare = off
    reset()
    // The bare hubs are pushed up by the ground the truck lies on.
    if (off) for (const wheel of wheels) wheel.length = wheel.drawn = wheel.drawnWas = REST - SQUEEZE * 0.6
  }

  // A crash stops the drivetrain and ends any drift, so neither fights the way the truck is thrown.
  function knock() {
    drive = drift = pull = flow = courseRate = 0
    for (const wheel of wheels) wheel.omega = wheel.fx = wheel.fy = 0
  }

  // How far into a power drift the truck is (flow, 0 to 1), which way, and the angle it holds.
  // The AI only drifts where it means to (input.drift, ai.js). Elsewhere its plans are left alone.
  function stepFlow(dt, input, steer, speed, sideSpeed, ground, lin) {
    const heading = Math.atan2(lin.x, lin.z)
    const turned = Math.atan2(Math.sin(heading - course), Math.cos(heading - course)) / dt
    course = heading
    courseRate = ground > 3 ? courseRate + (clamp(turned, -2, 2) - courseRate) * (1 - Math.exp(-dt * 10)) : 0
    if (input.steady && !input.drift) {
      flow = Math.max(0, flow - dt * FLOW_COUNTER_FADE)
      return
    }
    const throttle = input.throttle ?? 0
    const brake = input.brake ?? 0
    const angle = Math.atan2(sideSpeed, Math.max(speed, 0.1))
    flowLift = throttle > 0.3 ? 0 : flowLift + dt
    if (input.handbrake && grounded >= 2 && ground > FLOW_FROM && flowLift < FLOW_GRACE && Math.abs(steer) > 0.2) {
      const dir = Math.sign(steer)
      if (flow === 0 || dir !== flowDir) {
        flowAngle = Math.max(0, angle * dir)
        flowArc = Math.max(0, -courseRate * dir * ground)
      }
      flowDir = dir
      flow = Math.min(1, flow + dt * PULL_RISE * 2)
    }
    if (flow === 0) return
    const into = steer * flowDir
    flowIdle = into > 0.2 ? 0 : flowIdle + dt
    if (flowLift > FLOW_GRACE || brake > 0.1 || ground < FLOW_END || speed < 1) flow -= dt * FLOW_LIFT_FADE
    else if (into > 0.2) flow += dt * FLOW_FILL
    else if (into < -0.2) flow -= flowIdle > FLOW_COUNTER_HOLD ? dt * FLOW_COUNTER_FADE : 0
    else if (flowIdle > FLOW_NEUTRAL_HOLD) flow -= dt * FLOW_NEUTRAL_FADE
    flow = clamp(flow, 0, 1)
    const wide = into > 0 ? FLOW_NEUTRAL + (FLOW_IN - FLOW_NEUTRAL) * into : FLOW_NEUTRAL * (1 + into)
    const target = (wide + FLOW_PULL * pull) * flow
    flowQuick = 1 + FLOW_COUNTER_QUICK * clamp(-into * 2, 0, 1)
    flowAngle += clamp(target - flowAngle, -FLOW_SWING * flowQuick * dt, FLOW_SWING * flowQuick * dt)
    const arc = FLOW_ARC_NEUTRAL + (into > 0 ? FLOW_ARC_IN - FLOW_ARC_NEUTRAL : FLOW_ARC_NEUTRAL - FLOW_ARC_COUNTER) * into
    flowArc += (arc - flowArc) * (1 - Math.exp(-dt * 10 * flowQuick))
  }

  function step(dt, input) {
    if (dt <= 0) return
    // This Rapier build does not clear user forces or the torque from
    // addForceAtPoint. Both have to be cleared or the pitch moment stacks up.
    body.resetForces(true)
    body.resetTorques(true)
    if (bare) return
    const throttleIn = input.throttle ?? 0
    const steerIn = input.steer ?? 0
    pull = input.handbrake ? Math.min(1, pull + dt * PULL_RISE) : Math.max(0, pull - dt * PULL_FALL)
    const nitro = clamp(input.nitro ?? 0, 0, 1.5)
    // Last frame's contact. The rack has to be chosen before this step's raycast.
    const frontsUp = nitro > 0
      && !wheels[0].grounded && !wheels[1].grounded
      && (wheels[2].grounded || wheels[3].grounded)
    const steerCmd = frontsUp ? 0 : steerIn
    let brakeIn = input.brake ?? 0

    const tr = body.translation()
    const rq = body.rotation()
    const lv = body.linvel()
    const pos = { x: tr.x, y: tr.y, z: tr.z }
    const q = { x: rq.x, y: rq.y, z: rq.z, w: rq.w }
    const lin = { x: lv.x, y: lv.y, z: lv.z }
    const up = rotate(q, { x: 0, y: 1, z: 0 })
    const fwd = rotate(q, { x: 0, y: 0, z: 1 })
    const left = rotate(q, { x: 1, y: 0, z: 0 })
    const down = scale(up, -1)
    const speed = Math.max(dot(lin, fwd), 0)
    const sideSpeed = dot(lin, left)
    const ground = Math.hypot(speed, sideSpeed)
    const beta = ground > 3 ? Math.atan2(Math.abs(sideSpeed), Math.max(speed, 0.1)) : 0
    slide = beta
    if (ground > 6 && grounded > 0) {
      const kick = Math.max(pull, brakeIn * Math.abs(steerCmd) * 0.8)
      drift = Math.max(drift, kick)
    }
    stepFlow(dt, input, steerCmd, speed, sideSpeed, ground, lin)
    const holding = throttleIn > 0.3 && Math.abs(steerCmd) > 0.2 && beta > 0.12
    drift -= dt * (holding ? DRIFT_HOLD_FADE : DRIFT_FADE)
    if (beta > MAX_BETA) drift -= dt * 3
    drift = clamp(drift, 0, 1)
    // The power drift decides how loose the rear is while it runs, so a long pull can't spin it.
    drift += (FLOW_LOOSE - drift) * flow * (1 - pull)
    const carveSpeed = clamp((ground - CARVE_LOW) / (CARVE_HIGH - CARVE_LOW), 0, 1)
    const carve = 1 / (1 + CARVE_REAR_LOOSEN * Math.abs(steerCmd) * carveSpeed * (1 - drift))

    // Quick rack near standstill, like power steering; it settles with speed.
    // Drift still speeds the rack so a slide can be caught with countersteer.
    // Backing up gives up lock with speed too; full lock at any reverse speed spun it.
    const roll = Math.abs(dot(lin, fwd))
    const bite = 1 - clamp((roll - BITE_FULL) / (BITE_END - BITE_FULL), 0, 1)
    const crawl = 1 / (1 + roll * 0.18)
    const slideSteer = clamp(Math.atan2(sideSpeed, Math.max(speed, 0.1)) * FLOW_CATCH - steerCmd * FLOW_STEER, -0.6, 0.6)
    const rackTarget = -steerCmd * steerLock(roll, drift)
    const steerTarget = rackTarget + (slideSteer - rackTarget) * flow
    // Rack speed. Writing the target in one step pops the front tires to the new angle.
    const steerRate = (1.4 + 1.8 * crawl + drift * 1.8) * (1 + (flowQuick - 1) * flow)
    steerAngle += clamp(steerTarget - steerAngle, -steerRate * dt, steerRate * dt)

    const rise = tireRoom(steerAngle)
    const maxToi = REST + DROOP + wheels[0].radius + 0.15
    for (const wheel of wheels) {
      const limit = wheel.front ? rise : SQUEEZE
      // A boost lifts the front off the ground, so the tires must not chase it all the way down.
      // It keeps that shorter reach until it touches down. Giving it back in the air tucked
      // the tires up and then snapped them 20 cm to the ground in one frame.
      const rearPlanted = wheels[2].grounded || wheels[3].grounded
      if (wheel.front && lift > 0.05) wheel.droop = TRAVEL
      else if (wheel.grounded) wheel.droop = Math.min(DROOP, wheel.droop + DROOP_RETURN * dt)
      else if (!rearPlanted) wheel.droop = DROOP
      const droop = wheel.droop
      const origin = add(pos, rotate(q, { x: wheel.x, y: wheel.y + REST, z: wheel.z }))
      const hit = world.castRayAndGetNormal(
        new RAPIER.Ray(origin, down),
        // A lifted front looks further down, to know how far below it the ground is.
        wheel.front && droop < DROOP ? maxToi + LIFT_LOOK : maxToi,
        false,
        undefined,
        RAY_GROUPS,
        undefined,
        body,
      )
      const raw = hit ? hit.timeOfImpact - wheel.radius : REST + DROOP + 1
      wheel.gap = hit ? raw - REST : LIFT_LOOK
      let ny = hit ? hit.normal.y : 0
      let nx = hit ? hit.normal.x : 0
      let nz = hit ? hit.normal.z : 0
      if (ny < 0) {
        nx = -nx
        ny = -ny
        nz = -nz
      }
      const planted = !!hit && ny > 0.42 && raw <= REST + droop + 0.02
      wheel.grounded = planted
      if (!planted) {
        // A boost with the nose up leaves the front tires reached down, so the
        // gap stays a few centimetres. A real jump still tucks them up.
        const reaching = wheel.front && droop < DROOP && rearPlanted
        const hang = REST + (reaching ? TRAVEL : AIR_HANG)
        wheel.length += (hang - wheel.length) * (1 - Math.exp(-dt * AIR_RETURN))
        wheel.length = Math.max(wheel.length, REST - limit)
        drawWheel(wheel, limit, dt)
        wheel.susp = 0
        wheel.slip = 0
        wheel.fx = 0
        wheel.fy = 0
        continue
      }
      const hardpointVel = body.velocityAtPoint(origin)
      // Speed toward the ground, not along the strut. With the body pitched or leaned, the
      // strut also sees the truck's own road speed, and the damper carried the body on it.
      const closing = -(hardpointVel.x * nx + hardpointVel.y * ny + hardpointVel.z * nz) / Math.max(up.x * nx + up.y * ny + up.z * nz, 0.3)
      // Damper uses the hardpoint's current speed. A one-frame length difference
      // lags the spring and pumps energy into pitch.
      const rate = clamp(closing, -DAMPER_RATE, DAMPER_RATE)
      wheel.length = clamp(raw, REST - limit, REST + droop)
      drawWheel(wheel, limit, dt)
      wheel.sunk = Math.max(0, REST - limit - raw)
      const compression = REST - Math.min(raw, REST + droop)
      let susp = PRELOAD + SPRING * compression
      susp += damperForce(rate)
      const deep = REST - raw - (limit - STOP_LEAD)
      if (deep > 0) {
        // A turned front tire has little room. Its stop is softer, or a landing on full lock
        // would throw the nose up.
        const firm = 0.3 + 0.7 * (limit / SQUEEZE)
        const stop = firm * ((Math.min(deep, STOP_LEAD) ** 2 / STOP_LEAD) * STOP_RATE + Math.max(deep - STOP_LEAD, 0) * BUMP)
        // Rubber gives back less than it takes, so a hard hit does not throw the truck back up.
        susp += rate < 0 ? stop * STOP_RETURN : stop
      }
      wheel.susp = susp
      const nlen = Math.hypot(nx, ny, nz) || 1
      wheel.nx = wheel.nx * 0.35 + (nx / nlen) * 0.65
      wheel.ny = wheel.ny * 0.35 + (ny / nlen) * 0.65
      wheel.nz = wheel.nz * 0.35 + (nz / nlen) * 0.65
      const nl = Math.hypot(wheel.nx, wheel.ny, wheel.nz) || 1
      wheel.nx /= nl
      wheel.ny /= nl
      wheel.nz /= nl
      const contact = add(origin, scale(down, hit.timeOfImpact))
      wheel.cx = contact.x
      wheel.cy = contact.y
      wheel.cz = contact.z
    }

    couple(wheels[0], wheels[1], ARB_FRONT)
    couple(wheels[2], wheels[3], ARB_REAR)
    if (!input.steady) {
      giveRoll(wheels[0], wheels[1])
      giveRoll(wheels[2], wheels[3])
    }
    let heaveSum = 0
    let heaveN = 0
    let frontSum = 0
    let frontN = 0
    let rearSum = 0
    let rearN = 0
    for (const wheel of wheels) {
      if (!wheel.grounded) continue
      const compression = REST - wheel.length
      heaveSum += compression
      heaveN++
      if (wheel.front) {
        frontSum += compression
        frontN++
      } else {
        rearSum += compression
        rearN++
      }
    }
    if (heaveN > 0) {
      const heave = (HEAVE * heaveSum) / heaveN
      for (const wheel of wheels) if (wheel.grounded) wheel.susp += heave
    }
    // Eases off over the last few m/s, so the tail is already coming down at the stop.
    const onBrakes = speed > 1.35 && throttleIn < 0.2 ? brakeIn * clamp(speed / DIVE_EASE, 0, 1) : 0
    const onPower = brakeIn < 0.05 ? throttleIn : 0
    const calm = plant > 0 || input.steady
    const giveTarget = calm ? 0 : Math.max(DIVE_GIVE * onBrakes, SQUAT_GIVE * onPower)
    pedalGive += (giveTarget - pedalGive) * (1 - Math.exp(-dt * GIVE_RATE))
    // Bleed the front-to-rear split only. Heave and roll are unchanged, and the
    // tire still stops short of the body.
    if (frontN > 0 && rearN > 0) {
      const pitch = (frontSum / frontN - rearSum / rearN) / 2
      const bleed = (PITCH_GIVE + pedalGive) * SPRING * pitch
      for (const wheel of wheels) {
        if (wheel.grounded) wheel.susp += wheel.front ? -bleed : bleed
      }
    }
    for (const wheel of wheels) wheel.susp = clamp(wheel.susp, 0, SUSP_CAP)

    const throttle = throttleIn * (1 - Math.min(1, brakeIn))
    const rearOmega = (wheels[2].omega + wheels[3].omega) * 0.5
    // Holding the brake at a stop shifts into reverse once the truck actually rolls back;
    // like a real gearbox it stays there until the driver accelerates or it rolls forward.
    const along = dot(lin, fwd)
    if (throttleIn > 0.2 || along > 0.5) reverseGear = false
    // The crawl pedal is reverse before the gear flag latches, so a hill that has
    // not started rolling yet still gets the front axle.
    let fourByFour = false
    const low = 1 - clamp((Math.abs(along) - LOW_FULL) / (LOW_END - LOW_FULL), 0, 1)
    // Gear off road speed while crawling, so a spinning tire on a hill stays in the low gear.
    // At speed, gear off the wheels, which is the constant-power curve.
    const wheelOmega = Math.max(Math.abs(rearOmega), 7)
    const roadGear = Math.max(Math.abs(along) / (wheels[2].radius || 0.56), 7)
    const gearOmega = wheelOmega + (Math.min(wheelOmega, roadGear) - wheelOmega) * low
    // input.engine and input.keen: the share of a person's extra engine and bite that a rival gets (DIFFICULTY in ai.js).
    const offBoost = (input.steady ? input.engine ?? 0 : 1) * (1 - Math.min(1, nitro))
    const powered = (POWER * (1 + NITRO_POWER * nitro + DRIVER_POWER * offBoost)) / gearOmega
    const axleCap = MAX_AXLE * (1 + LOW_TORQUE * low + DRIVER_TORQUE * offBoost * (1 - low))
    const urge = Math.min(axleCap, powered)
    const pedalCurve = 1 - LOW_PEDAL * low
    let driveTarget = 0
    if (brakeIn > 0.15 && speed < 1.35 && throttleIn < 0.2) {
      if (along < -0.3) reverseGear = true
      fourByFour = true
      driveTarget = -Math.pow(brakeIn, pedalCurve) * urge * REVERSE
      brakeIn = 0
    } else {
      if (throttle > 0.02) {
        driveTarget = Math.pow(throttle, pedalCurve) * urge
      } else if (brakeIn < 0.08) {
        driveTarget = -clamp(rearOmega * 22, -768, 768)
      }
      driveTarget *= 1 - pull
    }
    drive += (driveTarget - drive) * (1 - Math.exp(-dt * (DRIVE_RISE + (LOW_DRIVE_RISE - DRIVE_RISE) * low)))
    const frontDriven = fourByFour && drive < 0
    const pulling = clamp(drive / 2000, 0, 1) * clamp((speed - DRIVE_FROM) / (DRIVE_FULL - DRIVE_FROM), 0, 1)
    // Off the ground under the rear wheels, not the nose, so a wheelie on the boost is not a climb.
    const flatLen = Math.hypot(fwd.x, fwd.z) || 1
    const uphill = -((wheels[2].nx + wheels[3].nx) * fwd.x + (wheels[2].nz + wheels[3].nz) * fwd.z) / (2 * flatLen)
    const climbing = input.steady || drive <= 0 ? 0 : clamp(uphill / CLIMB_FULL, 0, 1)
    const grip = 1 + (LOW_GRIP * low + DRIVE_GRIP * pulling + DRIVER_CLIMB * climbing) * (1 - drift)
    const [torqueFL, torqueFR, torqueL, torqueR] = driveAxles(drive, wheels, grip, frontDriven)
    // The pedal lights the brake lamps, the handbrake does not. Backing up on the pedal is reverse, not braking.
    brakePedal = clamp(input.brake ?? 0, 0, 1)
    braking = brakePedal > 0.05 && !reverseGear
    // Idle on the ground needs static grip. The viscous tire clamp below is for
    // pitch-induced slip while rolling; at a crawl it would let the truck slide.
    // Crawl + pedal is reverse engagement, so that path must stay out of park.
    const crawlBrake = brakePedal > 0.15 && ground < 1.35 && throttleIn < 0.2
    const parked =
      grounded >= 3 &&
      ground < 0.85 &&
      throttleIn < 0.08 &&
      nitro < 0.01 &&
      !reverseGear &&
      !crawlBrake

    still = parked || !!input.held

    const lockTorque = input.steady ? 0 : BRAKE_LOCK * clamp((brakeIn - LOCK_PEDAL) / (1 - LOCK_PEDAL), 0, 1)
    let push = up
    if (!input.steady && heaveN === 4) {
      const flat = norm(wheels.reduce((sum, wheel) => add(sum, { x: wheel.nx, y: wheel.ny, z: wheel.nz }), { x: 0, y: 0, z: 0 }))
      push = norm(add(scale(up, 1 - PUSH_UPRIGHT), scale(flat, PUSH_UPRIGHT)))
    }
    grounded = 0
    let scrub = 0
    let paved = 0
    if (paveAt && !input.steady) {
      const at = body.translation()
      paved = paveAt(at.x, at.y, at.z) * (1 - drift) * (1 - flow)
    }
    // Extra side grip for a rival that hunts somebody (RUTHLESS in ai.js).
    const claw = 1 + (input.steady ? input.claw ?? 0 : 0)
    const hold = 1 - LOOSE_GRIP * clamp(input.loose ?? 0, 0, 1)
    const fade = (v, [from, to]) => 1 - clamp((v - from) / (to - from), 0, 1)
    const keen = (input.steady ? input.keen ?? 0 : 1) * (1 - flow) * Math.min(1, Math.abs(steerCmd) / KEEN_STEER) * fade(beta, KEEN_SLIDE) * fade(ground, KEEN_FAST)
    for (let i = 0; i < wheels.length; i++) {
      const wheel = wheels[i]
      const driveTorque = i === 0 ? torqueFL : i === 1 ? torqueFR : i === 2 ? torqueL : i === 3 ? torqueR : 0
      let brakeTorque = brakeIn * (wheel.front ? BRAKE_F : BRAKE_R) + lockTorque
      if (!wheel.front) brakeTorque += 5760 * pull
      if (!wheel.grounded) {
        const inertia = wheel.front ? 2.4 : 12.8
        wheel.omega += (driveTorque / inertia) * dt
        const bleed = brakeTorque / inertia * dt
        if (Math.abs(wheel.omega) <= bleed) wheel.omega = 0
        else wheel.omega -= Math.sign(wheel.omega) * bleed
        wheel.omega *= 1 / (1 + dt * 0.35)
        wheel.omega = clamp(wheel.omega, -180, 180)
        wheel.rotation += wheel.omega * dt
        continue
      }
      grounded++
      const normal = { x: wheel.nx, y: wheel.ny, z: wheel.nz }
      // In a slow turn the inner front wheel needs more angle than the outer.
      // Sharing one angle had the two tires pushing against each other.
      const steered = wheel.front
        ? steerAngle + (ackermann(steerAngle, wheel.x, wheels[0].z - wheels[2].z) - steerAngle) * bite
        : 0
      const wheelFwd = norm(reject(add(scale(fwd, Math.cos(steered)), scale(left, Math.sin(steered))), normal))
      let wheelLeft = norm(reject(add(scale(left, Math.cos(steered)), scale(fwd, -Math.sin(steered))), normal))
      wheelLeft = norm(reject(wheelLeft, wheelFwd))
      const vel = body.velocityAtPoint({ x: wheel.cx, y: wheel.cy, z: wheel.cz })
      const vLong = vel.x * wheelFwd.x + vel.y * wheelFwd.y + vel.z * wheelFwd.z
      const vLat = vel.x * wheelLeft.x + vel.y * wheelLeft.y + vel.z * wheelLeft.z
      const freeRoll = wheel.front && !frontDriven && brakeTorque === 0
      const slipVel = wheel.omega * wheel.radius - vLong
      wheel.slip = Math.hypot(slipVel, vLat)
      const ref = Math.max(roll, 5)
      const kappa = slipVel / ref
      const alpha = Math.atan2(vLat, ref)
      const load = Math.max(wheel.susp, 0)
      const sens = Math.pow(clamp(load / STATIC, 0.25, 3.5), -0.12)
      let muLat = MU_LAT * sens * hold
      let muLong = MU_LONG * sens * hold
      if (!wheel.front || frontDriven) muLong *= grip
      const turn = (1 + (TURN + (wheel.front ? DRIVER_TURN_F : DRIVER_TURN_R) * keen) * (1 - drift)) * claw
      muLat *= turn * (1 + PAVED_SIDE * paved)
      muLong *= 1 + PAVED_BRAKE * paved * brakeIn
      let corner = (wheel.front ? CORNER_F : CORNER_R) * load * turn
      corner *= 1 + (wheel.front ? LOW_CORNER_F : LOW_CORNER_R) * bite * (1 - drift)
      corner *= 1 + (wheel.front ? PAVED_BITE_F : PAVED_BITE_R) * paved
      if (!wheel.front) {
        muLat *= 1 - DRIFT_REAR_GRIP * drift
        corner *= (1 - 0.4 * drift) * carve
      }
      // Handbrake unload is for slides, not for holding still on the grid.
      if (!wheel.front && !parked) {
        muLat *= 1 - 0.4 * pull
        corner *= 1 - 0.5 * pull
      }
      const peakLong = muLong * load
      const peakLat = muLat * load
      let targetLong
      let targetLat
      if (parked) {
        // Static friction: cancel patch velocity up to the friction circle so an
        // idle truck does not creep from suspension settle or a mild slope.
        // In the pits the truck is already held (input.held). A second hold here fought that one, and the wheels and
        // springs shook back and forth on every step.
        const share = input.held ? 0 : MASS / 4
        const invDt = 1 / Math.max(dt, 1 / 120)
        targetLong = clamp(-vLong * share * invDt, -peakLong, peakLong)
        targetLat = clamp(-vLat * share * invDt, -peakLat, peakLat)
      } else {
        targetLong = shape(LONG_STIFF * load, kappa, peakLong)
        // A few centimetres per second of slip, such as the ground speed under a
        // pitching chassis, must not be allowed to grow into a full friction force.
        const viscous = 6400 * Math.abs(slipVel)
        targetLong = clamp(targetLong, -viscous, viscous)
        if (freeRoll) targetLong *= 1 - bite
        targetLat = -shape(corner, alpha, peakLat)
        const sideViscous = (SIDE_VISCOUS + LOW_SIDE_VISCOUS * bite) * Math.abs(vLat)
        targetLat = clamp(targetLat, -sideViscous, sideViscous)
        if (Math.abs(vLong) > 0.3) targetLong -= Math.sign(vLong) * 0.028 * load
      }
      const limit = Math.hypot(
        peakLong > 1 ? targetLong / peakLong : 0,
        peakLat > 1 ? targetLat / peakLat : 0,
      )
      if (limit > 1) {
        targetLong /= limit
        targetLat /= limit
      }
      if (parked) {
        wheel.fx = targetLong
        wheel.fy = targetLat
      } else {
        const patch = Math.max(Math.hypot(vLong, vLat), Math.abs(slipVel))
        const longBlend = 1 - Math.exp((-dt * Math.max(patch, CRAWL_LONG)) / RELAX_LONG)
        const latBlend = 1 - Math.exp((-dt * Math.max(patch, CRAWL_LAT)) / RELAX_LAT)
        wheel.fx += (targetLong - wheel.fx) * longBlend
        wheel.fy += (targetLat - wheel.fy) * latBlend
      }
      const held = Math.hypot(
        peakLong > 1 ? wheel.fx / peakLong : 0,
        peakLat > 1 ? wheel.fy / peakLat : 0,
      )
      if (held > 1) {
        wheel.fx /= held
        wheel.fy /= held
      }

      // Geared to the drivetrain in reverse, so the front wheels carry its inertia too.
      const inertia = wheel.front && !frontDriven ? 2.4 : 12.8
      if (parked) {
        // Static grip means no slip: the tire rolls with the ground. Feeding the holding
        // force back as torque spun the unbraked front wheels up on the grid.
        wheel.omega = vLong / wheel.radius
      } else {
        const next = wheel.omega + ((driveTorque - wheel.fx * wheel.radius) / inertia) * dt
        const brakeStep = (brakeTorque / inertia) * dt
        if (Math.abs(next) <= brakeStep) wheel.omega = 0
        else wheel.omega = next - Math.sign(next) * brakeStep
        // A light wheel with no torque on it just rolls with the ground. Stepping it
        // through the tire force overshoots every frame, which dragged the front
        // and used up the side grip a slow turn needs.
        if (freeRoll) wheel.omega += (vLong / wheel.radius - wheel.omega) * bite
      }
      wheel.omega = clamp(wheel.omega, -180, 180)
      wheel.rotation += wheel.omega * dt

      if (flow > 0) scrub -= (wheel.fy * dot(wheelLeft, lin)) / Math.max(ground, 1)
      body.addForceAtPoint(
        {
          x: push.x * wheel.susp + wheelFwd.x * wheel.fx + wheelLeft.x * wheel.fy,
          y: push.y * wheel.susp + wheelFwd.y * wheel.fx + wheelLeft.y * wheel.fy,
          z: push.z * wheel.susp + wheelFwd.z * wheel.fx + wheelLeft.z * wheel.fy,
        },
        { x: wheel.cx, y: wheel.cy, z: wheel.cz },
        true,
      )
    }

    if (grounded >= 2) {
      const av = body.angvel()
      const pitchRate = av.x * left.x + av.y * left.y + av.z * left.z
      body.addTorque(scale(left, -pitchRate * PITCH_DAMP), true)
    }

    if (grounded > 0 && drift > 0.01 && !frontsUp) {
      const yaw = -steerCmd * DRIFT_YAW * drift * clamp(ground / 12, 0, 1) * (1 - flow)
      body.addTorque(scale(up, yaw), true)
    }
    if (flow > 0 && grounded >= 2 && !frontsUp) {
      // Yaw is positive to the left, so a right-hand drift (flowDir 1) holds a negative angle.
      const angle = Math.atan2(-sideSpeed, speed)
      const want = courseRate - clamp(flowDir * flowAngle + angle, -0.6, 0.6) * FLOW_CHASE * flowQuick
      const torque = clamp((want - dot(body.angvel(), up)) * FLOW_YAW, -FLOW_YAW_MAX * flowQuick, FLOW_YAW_MAX * flowQuick)
      body.addTorque(scale(up, torque * flow), true)
      const tightness = clamp(steerCmd * flowDir, 0, 1)
      const carry = (Math.max(scrub, 0) * (FLOW_CARRY + (FLOW_CARRY_IN - FLOW_CARRY) * tightness) * flow * throttle * (1 - pull)) / Math.max(ground, 1)
      body.addForce(scale(reject(lin, up), carry), true)
      // Bends the line, not the nose, and through the center of mass so it adds no body roll.
      // courseRate is positive to the left.
      const bend = clamp((-flowDir * flowArc - courseRate * ground) * FLOW_ARC_CHASE * flowQuick, -FLOW_ARC_MAX * flowQuick, FLOW_ARC_MAX * flowQuick)
      const inward = (MASS * bend * flow * (grounded / 4)) / Math.max(Math.hypot(lin.x, lin.z), 1)
      body.addForce(reject({ x: lin.z * inward, y: 0, z: -lin.x * inward }, up), true)
    }

    if (nitro > 0 && grounded >= 2) {
      body.addForce(scale(fwd, NITRO_FORCE * nitro * (grounded / 4)), true)
    }

    // Added on top of whatever the tires already push. Taking that push back
    // off left nothing to see once the rears were loaded.
    const frontDown = (wheels[0].grounded ? 1 : 0) + (wheels[1].grounded ? 1 : 0)
    const rearDown = (wheels[2].grounded ? 1 : 0) + (wheels[3].grounded ? 1 : 0)
    if (frontDown === 0) frontAir += dt
    else {
      // The nose dropping onto its front tires with the rear still planted. A whole jump is not this.
      if (frontAir > SLAM_AIR && rearDown > 0) {
        const wheel = wheels[0].grounded ? wheels[0] : wheels[1]
        const vel = body.velocityAtPoint(add(pos, rotate(q, { x: 0, y: wheel.y, z: wheel.z })))
        frontSlam = Math.max(frontSlam, -(vel.x * wheel.nx + vel.y * wheel.ny + vel.z * wheel.nz))
        caught = SLAM_CATCH
      }
      frontAir = 0
    }
    if (caught > 0) {
      caught -= dt
      const deep = REST - (wheels[0].length + wheels[1].length) / 2
      const grip = clamp((deep - SLAM_FROM) / 0.12, 0, 1)
      if (frontDown === 2 && rearDown > 0 && grip > 0) {
        const arm = wheels[0].z - COM.z
        const vel = body.velocityAtPoint(add(pos, rotate(q, { x: 0, y: COM.y, z: wheels[0].z })))
        const fall = -dot(vel, up)
        // What the front axle feels of the truck's mass, since the hit both stops and turns it.
        const felt = 1 / (1 / MASS + (arm * arm) / INERTIA.x)
        if (fall > 0) {
          const push = (felt * fall * grip) / SLAM_STOP
          body.addForce(scale(up, push), true)
          body.addTorque(scale(left, -push * arm), true)
        }
      }
    }
    if (nitro > 0 && frontDown === 0 && rearDown > 0) {
      const av = body.angvel()
      const yawRate = av.x * up.x + av.y * up.y + av.z * up.z
      body.addTorque(scale(up, -yawRate * NITRO_STRAIGHT), true)
    }
    if (nitro > 0) {
      if (rest >= LIFT_REARM && rearDown > 0) burn = 0
      rest = 0
    } else rest += dt
    // Runs between taps too, so only holding the boost gets the full lift.
    burn += dt
    // Full lock halves the kick, since the front tires cannot steer while they are up.
    const kick = nitro > 0
      ? clamp(burn / LIFT_RISE, 0, 1) * clamp((LIFT_HOLD + LIFT_FADE - burn) / LIFT_FADE, 0, 1) * (1 - 0.5 * Math.abs(steerIn))
      : 0
    lift = Math.max(kick, lift - dt / LIFT_FADE)
    // Still up from a boost: the short front reach marks it, so jumps and bumps are left alone.
    const dropping = frontDown === 0 && wheels[0].droop < DROOP && wheels[1].droop < DROOP
    if ((lift > 0 || dropping) && rearDown === 2) {
      const nx = (wheels[2].nx + wheels[3].nx) / 2
      const ny = (wheels[2].ny + wheels[3].ny) / 2
      const nz = (wheels[2].nz + wheels[3].nz) / 2
      // Nose angle against the ground under the truck, so it lifts the same on a climb.
      const nose = fwd.x * nx + fwd.y * ny + fwd.z * nz
      const room = clamp((LIFT_NOSE - nose) / LIFT_NOSE_FADE, 0, 1)
      const hold = MASS * GRAVITY * (COM.z - wheels[2].z)
      const av = body.angvel()
      const pitchRate = av.x * left.x + av.y * left.y + av.z * left.z
      const frontGap = (wheels[0].gap + wheels[1].gap) / 2
      const rearGap = (wheels[2].gap + wheels[3].gap) / 2
      const edge = frontGap - rearGap - nose * (wheels[0].z - wheels[2].z)
      const firm = clamp((LIFT_EDGE - edge) / 0.2, 0, 1)
      // The damping smooths the climb. On the way down it goes with the kick, so nothing holds the nose up.
      const damp = LIFT_DAMP * (pitchRate > 0 ? kick + (lift - kick) * (1 - firm) : lift)
      const drop = dropping ? LIFT_DROP * (1 - kick) * firm : 0
      body.addTorque(scale(left, hold * (drop - LIFT_KICK * kick * room) - pitchRate * damp), true)
      // A real weight on the front axle pulls the truck down as well as turning it. Turning alone, let go
      // mid-climb, threw the rear off the ground.
      body.addForce(scale({ x: nx, y: ny, z: nz }, (-hold * drop) / (wheels[0].z - COM.z)), true)
      // Limit straps: only the nose should fly, so the body stops rising once the rear springs stretch.
      const stretch = clamp(((wheels[2].length + wheels[3].length) / 2 - REST) / 0.04, 0, 1)
      const climb = lin.x * nx + lin.y * ny + lin.z * nz
      if (climb > 0) body.addForce(scale({ x: nx, y: ny, z: nz }, (-MASS * climb * stretch * firm) / LIFT_STRAP), true)
    }

    // Weight only while the wheels are on the ground. A bounce mid-landing
    // keeps the timer, so the next touch is heavy too.
    if (grounded === 0) airTime += dt
    else {
      if (airTime > AIR.delay) plant = LAND_HOLD
      airTime = 0
    }
    if (plant > 0) {
      setMassScale(grounded > 0 ? LAND_MASS : 1)
      plant = Math.max(0, plant - dt)
    } else setMassScale(1)
  }

  return {
    step,
    reset,
    knock,
    shedWheels,
    rememberStep,
    wheelSuspensionLength: (i) => wheels[i].length,
    wheelRotation: (i) => wheels[i].rotation,
    // The same for drawing. alpha: how far it is from the last step but one to the last, 0 to 1.
    drawnLength: (i, alpha = 1) => wheels[i].drawnWas + (wheels[i].drawn - wheels[i].drawnWas) * alpha,
    drawnRotation: (i, alpha = 1) => wheels[i].rotationWas + (wheels[i].rotation - wheels[i].rotationWas) * alpha,
    drawnSteer: (alpha = 1) => steerWas + (steerAngle - steerWas) * alpha,
    wheelIsInContact: (i) => wheels[i].grounded,
    wheelSlip: (i) => wheels[i].slip,
    // What squeezes the tire (tireSquash.js): its load and the ground's push along and across it, as shares of the
    // resting load, and how deep (m) a hard hit has pressed it into the ground. The force that holds a standing truck
    // flips from step to step, above all in the pits, so it is left out or the rubber would tremble.
    wheelStrain(i) {
      const { grounded: down, susp, fx, fy, sunk, length, drawn } = wheels[i]
      const share = down ? clamp(1 - (length - drawn) / DRAWN_CLEAR, 0, 1) / STATIC : 0
      return share ? { load: susp * share, along: still ? 0 : fx * share, across: still ? 0 : fy * share, sunk } : SLACK
    },
    get grounded() {
      return grounded
    },
    // Angle (rad) between where the truck points and where it goes.
    get slide() {
      return slide
    },
    // Which way a power drift turns: 1 right, -1 left.
    get flowDir() {
      return flowDir
    },
    get flow() {
      return flow
    },
    // Speed (m/s) of the hardest front slam since the last call, 0 if none. Reading it clears it.
    takeFrontSlam() {
      const hit = frontSlam
      frontSlam = 0
      return hit
    },
    get steerAngle() {
      return steerAngle
    },
    get braking() {
      return braking
    },
    get brakePedal() {
      return braking ? brakePedal : 0
    },
    get reversing() {
      return reverseGear
    },
  }
}

// Reverse locks the transfer case. Torque follows the axle that can hold it,
// so the loaded front wheels pull when the nose is pointing downhill.
function driveAxles(drive, wheels, muScale, fourByFour) {
  if (!fourByFour) {
    const [left, right] = splitAxle(drive, wheels[2], wheels[3], muScale)
    return [0, 0, left, right]
  }
  const capF = axleHold(wheels[0], wheels[1], muScale)
  const capR = axleHold(wheels[2], wheels[3], muScale)
  const mag = Math.abs(drive)
  const sign = Math.sign(drive)
  const sum = capF + capR
  let front = 0
  let rear = 0
  if (sign && mag > 1 && sum > 1) {
    front = Math.min(capF, (mag * capF) / sum)
    rear = Math.min(capR, (mag * capR) / sum)
  }
  const [fl, fr] = splitAxle(sign * front, wheels[0], wheels[1], muScale)
  const [rl, rr] = splitAxle(sign * rear, wheels[2], wheels[3], muScale)
  return [fl, fr, rl, rr]
}

function axleHold(left, right, muScale) {
  const cap = (wheel) => (wheel.grounded ? MU_LONG * muScale * wheel.susp * wheel.radius : 0)
  return 2 * Math.min(cap(left), cap(right))
}

function splitAxle(axleTorque, left, right, muScale = 1) {
  const sign = Math.sign(axleTorque)
  const mag = Math.abs(axleTorque)
  if (mag < 1 || !sign) return [0, 0]
  const cap = (wheel) => (wheel.grounded ? MU_LONG * muScale * wheel.susp * wheel.radius : 0)
  const capL = cap(left)
  const capR = cap(right)
  // An open diff cannot send more torque than the lighter wheel can hold,
  // so one wheel in a rut cannot shove the truck sideways.
  let share = Math.min(mag * 0.5, Math.min(capL, capR))
  let bias = 0
  if (left.susp > STATIC * 0.5 && right.susp > STATIC * 0.5) {
    bias = clamp((right.omega - left.omega) * 112, -576, 576)
    if (bias > 0) bias = Math.min(bias, capL - share, share)
    else bias = Math.max(bias, -(capR - share), -share)
  }
  return [sign * (share + bias), sign * (share - bias)]
}

function damperForce(rate) {
  const bump = rate >= 0
  const low = bump ? BUMP_LOW : REBOUND_LOW
  const high = bump ? BUMP_HIGH : REBOUND_HIGH
  const v = Math.abs(rate)
  const force = v <= DAMPER_KNEE ? low * v : low * DAMPER_KNEE + high * (v - DAMPER_KNEE)
  return Math.sign(rate) * force
}

function couple(left, right, rate) {
  if (!left.grounded || !right.grounded) return
  const diff = (REST - left.length) - (REST - right.length)
  left.susp += rate * diff
  right.susp -= rate * diff
}

function giveRoll(left, right) {
  if (!left.grounded || !right.grounded) return
  const bleed = (ROLL_GIVE * SPRING * (right.length - left.length)) / 2
  left.susp -= bleed
  right.susp += bleed
}

// Steer angle for one front wheel so both roll around the same point.
function ackermann(angle, x, wheelbase) {
  const t = Math.tan(angle)
  return Math.atan2(wheelbase * t, wheelbase - x * t)
}

function shape(slope, slip, peak) {
  if (peak < 1) return 0
  const x = (slope * slip) / peak
  return (peak * x) / Math.sqrt(1 + x * x)
}

function symmetrize(corners) {
  const y = corners.reduce((sum, corner) => sum + corner.y, 0) / corners.length
  const radius = corners.reduce((sum, corner) => sum + corner.radius, 0) / corners.length
  const front = corners.filter((corner) => corner.front)
  const rear = corners.filter((corner) => !corner.front)
  const track = (pair) => pair.reduce((sum, corner) => sum + Math.abs(corner.x), 0) / pair.length
  const along = (pair) => pair.reduce((sum, corner) => sum + corner.z, 0) / pair.length
  return [
    { x: track(front), y, z: along(front), radius, front: true },
    { x: -track(front), y, z: along(front), radius, front: true },
    { x: track(rear), y, z: along(rear), radius, front: false },
    { x: -track(rear), y, z: along(rear), radius, front: false },
  ]
}

function rotate(q, v) {
  const tx = 2 * (q.y * v.z - q.z * v.y)
  const ty = 2 * (q.z * v.x - q.x * v.z)
  const tz = 2 * (q.x * v.y - q.y * v.x)
  return {
    x: v.x + q.w * tx + (q.y * tz - q.z * ty),
    y: v.y + q.w * ty + (q.z * tx - q.x * tz),
    z: v.z + q.w * tz + (q.x * ty - q.y * tx),
  }
}

function add(a, b) {
  return { x: a.x + b.x, y: a.y + b.y, z: a.z + b.z }
}

function scale(a, s) {
  return { x: a.x * s, y: a.y * s, z: a.z * s }
}

function dot(a, b) {
  return a.x * b.x + a.y * b.y + a.z * b.z
}

function reject(v, n) {
  return add(v, scale(n, -dot(v, n)))
}

function norm(v) {
  const l = Math.hypot(v.x, v.y, v.z)
  if (l < 1e-8) return { x: 0, y: 0, z: 1 }
  return scale(v, 1 / l)
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v))
}

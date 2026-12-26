// The shockwave of an exploding truck: how fast it throws each kind of thing. Everything loose asks here
// (crowd.js, cones.js, looseCacti.js, fences.js, barriers.js, looseWheels.js, beachBall.js, game/truckLife.js).
// Tested by scripts/blast.test.mjs.

// reach: how far it is felt (m). push and lift: speed right beside the blast, outward and up (m/s).
export const WAVE = {
  people: { reach: 18, push: 19, lift: 9.5 },
  cones: { reach: 24, push: 24, lift: 11 },
  cacti: { reach: 14, push: 15, lift: 8 },
  fences: { reach: 12, push: 17, lift: 6 },
  // 240 kg each: they fly less far than the rest.
  gates: { reach: 15, push: 15, lift: 7 },
  // Those of a truck that blew up before (looseWheels.js).
  wheels: { reach: 18, push: 15, lift: 11 },
  // The giant beach ball: all air.
  ball: { reach: 26, push: 27, lift: 13 },
  trucks: { reach: 16, push: 9, lift: 4.2 },
}
// What is left of it at the edge of its reach.
const EDGE = 0.22

// What the wave from `at` does to something at `p` (both {x, y, z}): null out of reach, else its new speed
// (x, y, z), the way it goes over the ground (dx, dz) and how strong it was there (power, 1 to EDGE).
// loose: how much it varies from one thing to the next, so a row of them doesn't fly as one.
export function waveAt(at, p, { reach, push, lift }, loose = 0.18) {
  let dx = p.x - at.x
  let dz = p.z - at.z
  const flat = Math.hypot(dx, dz)
  const far = Math.hypot(flat, p.y - at.y)
  if (far > reach) return null
  if (flat < 0.05) {
    const a = Math.random() * Math.PI * 2
    dx = Math.sin(a)
    dz = Math.cos(a)
  } else {
    dx /= flat
    dz /= flat
  }
  const power = EDGE + (1 - EDGE) * (1 - far / reach)
  const vary = () => 1 + (Math.random() * 2 - 1) * loose
  const out = push * power * vary()
  return { x: dx * out, y: lift * power * vary(), z: dz * out, dx, dz, power }
}

// Throws a physics body and sends it tumbling top over foot, away from the blast. tumble: rad/s right beside it.
// Speed it already had is kept in part, so something in the air is turned rather than stopped.
export function throwBody(body, wave, tumble) {
  const v = body.linvel()
  body.setLinvel({ x: v.x * 0.4 + wave.x, y: Math.max(0, v.y) * 0.4 + wave.y, z: v.z * 0.4 + wave.z }, true)
  const turn = tumble * wave.power * (0.7 + Math.random() * 0.6)
  body.setAngvel({ x: wave.dz * turn, y: (Math.random() - 0.5) * turn, z: -wave.dx * turn }, true)
}

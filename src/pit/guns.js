// When the wheel guns run in a stop, once the fire is out: every wheel off, then every wheel on. The sound (wheelGunSound.js), the sparks
// and the crew (crew.js) all go by this list. at: seconds into the work. wheel: as WHEELS.
import { WHEEL_OFF, WHEEL_ON } from '../wheelGunSound.js'
import { DOUSE, OFF, ON, SEAT } from './crewMoves.js'

// Left front, right front, left rear, right rear, in truck space (x is left).
export const WHEELS = [{ x: 1.28, z: 1.45 }, { x: -1.28, z: 1.45 }, { x: 1.28, z: -1.55 }, { x: -1.28, z: -1.55 }]

// Never quite together, as four people are not. How long (s) each waits before they start.
export const GAPS = [0, 0.22, 0.1, 0.3]
const order = (kind, from, length) => GAPS.map((gap, wheel) => ({ kind, wheel, at: DOUSE + from + gap, length }))

// The clunk is the new wheel going on. The times are those of the crew's moves.
export const GUNS = [...order('off', OFF, WHEEL_OFF.length), ...order('clunk', SEAT, 0), ...order('on', ON, WHEEL_ON.length)].sort((a, b) => a.at - b.at)

// Whether this gun is hammering at `time`, and not only spinning: that is when it throws sparks.
export function hammering(gun, time) {
  const t = time - gun.at
  if (gun.kind === 'off') return t >= 0 && t < WHEEL_OFF.hammer
  return gun.kind === 'on' && t >= WHEEL_ON.length - WHEEL_ON.hammer - WHEEL_ON.puff && t < WHEEL_ON.length - WHEEL_ON.puff
}

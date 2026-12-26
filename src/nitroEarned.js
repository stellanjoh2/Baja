// What earns nitro on a landing, and the note every truck leaves when it is paid, so that everyone can see it: the wave
// over the truck (nitroWave.js) and a friend's computer (net/remoteTruck.js) both read it.

// What each one pays, as a share of a full tank.
export const REWARD = { powerslide: 1, stuckIt: 0.5, overtake: 0.1 }
// The reward comes this long after the touchdown (s), so the thud lands first and then the nitro wave.
export const STUCK_IT_DELAY = 0.2
// Seconds in the air that make it a jump.
const JUMP = 0.4

// A clean landing: a real jump, the roof within about 26° of upright, and not still tumbling. Yaw rate does not count.
export function stuckIt(airTime, { x: qx, y: qy, z: qz, w: qw }, spin) {
  if (!(airTime > JUMP)) return false
  const ux = 2 * (qx * qy - qz * qw)
  const uy = 1 - 2 * (qx * qx + qz * qz)
  const uz = 2 * (qw * qx + qy * qz)
  if (uy < 0.9) return false
  const yaw = spin.x * ux + spin.y * uy + spin.z * uz
  return spin.x * spin.x + spin.y * spin.y + spin.z * spin.z - yaw * yaw < 1.35 * 1.35
}

// who: the player's car, or a racer from ai.js. amount: as in REWARD.
export function noteEarned(who, amount) {
  who.earned = Math.max(who.earned ?? 0, amount)
  // For the packets of a friend race: how many so far, and what the last one was.
  who.rewards = (who.rewards ?? 0) + 1
  who.lastReward = amount
}

// What it has earned since the last time this was asked, or 0.
export function takeEarned(who) {
  const amount = who.earned ?? 0
  who.earned = 0
  return amount
}

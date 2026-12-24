// How much a truck can take: health from 1 to 0, what each kind of hit costs, when the engine smokes, when it
// catches fire, and when the truck is out. Only the rules. truckLife.js decides what happens then.
// Nothing here knows about the screen or the physics. Tested by scripts/damage.test.mjs.

// The engine smokes below SMOKE and burns below FIRE.
export const SMOKE = 0.5
export const FIRE = 0.1

// How hard everything below hits, for every truck alike. Turn this one to make the whole game rougher or kinder.
export const DAMAGE = 0.5

// Each kind of hit: speeds (m/s) under `from` cost nothing, then `per` for every m/s over it, `most` at once.
export const HITS = {
  // Into another truck: how fast the two closed on each other.
  truck: { from: 2.5, per: 0.022, most: 0.38 },
  // Barriers, walls, rocks, parked cars: the speed straight into it.
  wall: { from: 3, per: 0.019, most: 0.38 },
  // The same into something that gives, such as wood.
  soft: { from: 4, per: 0.009, most: 0.16 },
  fence: { from: 5, per: 0.0022, most: 0.05 },
}
// Every spectator thrown, and the most one step may cost.
const PERSON = 0.018
const PERSON_MOST = 0.12
const LEFT_BY_PEOPLE = 0.015
// Another truck blowing up beside it, at no distance at all.
const BLAST = 0.16

// Two hits of the same kind closer than this (s) are one crash: only what the second adds counts.
const SAME = 0.35
// One blow never takes a truck from driving to dead. It leaves this much, so there is always a fire first.
const LEFT_BURNING = 0.055
// The fire eats what is left in time to reach the pits and then some: seconds per meter to go, and a margin.
const BURN_PACE = 1 / 13
const BURN_SPARE = 14
const BURN_LEAST = 30
// Nothing can touch it for this long (s) after it catches fire, or the same crash would finish it off.
const GRACE = 1.5
// As good as gone: this little health, or this many seconds of fire, left. Water then sets it off (truckLife.js).
const LAST_HEALTH = 0.02
const LAST_SECONDS = 12

export function createHealth() {
  return { health: 1, burning: false, burn: 0, out: false, shield: 0, clock: 0, last: {} }
}

export function resetHealth(state) {
  Object.assign(state, createHealth())
}

export function hitCost(kind, speed) {
  const rule = HITS[kind]
  return DAMAGE * Math.min(rule.most, Math.max(0, speed - rule.from) * rule.per)
}

// Takes `cost` off. toPit: meters of road to the pit entry, for how long the fire gives it.
// Returns null, 'hurt', 'fire' (it has just caught fire) or 'out'.
export function hurt(state, cost, toPit = 0) {
  if (state.out || state.shield > 0 || !(cost > 0)) return null
  const next = state.health - cost
  if (!state.burning) {
    state.health = Math.max(next, LEFT_BURNING)
    if (state.health >= FIRE) return 'hurt'
    state.burning = true
    state.burn = state.health / Math.max(BURN_LEAST, toPit * BURN_PACE + BURN_SPARE)
    state.shield = GRACE
    return 'fire'
  }
  state.health = Math.max(0, next)
  if (state.health > 0) return 'hurt'
  state.out = true
  return 'out'
}

// A hit of a kind in HITS, at a speed. share: how much of it lands on this truck.
export function hit(state, kind, speed, toPit, share = 1) {
  const cost = hitCost(kind, speed) * share
  if (cost <= 0) return null
  const last = state.last[kind]
  const again = last && state.clock - last.at < SAME
  const extra = again ? Math.max(0, cost - last.cost) : cost
  state.last[kind] = { at: state.clock, cost: again ? Math.max(cost, last.cost) : cost }
  return hurt(state, extra, toPit)
}

// People wear a truck down, but only something harder ends it.
export function hitPeople(state, n, toPit) {
  const cost = DAMAGE * Math.min(PERSON_MOST, n * PERSON)
  return hurt(state, state.burning ? Math.min(cost, state.health - LEFT_BY_PEOPLE) : cost, toPit)
}

// near: 1 right beside it, 0 at the edge of the blast.
export const hitBlast = (state, near, toPit) => hurt(state, DAMAGE * BLAST * near, toPit)

// One physics step. sheltered: in the pits, where the fire waits.
export function burnStep(state, dt, sheltered = false) {
  state.clock += dt
  state.shield = Math.max(0, state.shield - dt)
  if (!state.burning || state.out || sheltered) return null
  state.health = Math.max(0, state.health - state.burn * dt)
  if (state.health > 0) return null
  state.out = true
  return 'out'
}

// About to blow up, or already has.
export function lastGasp(state) {
  if (state.out) return true
  return state.burning && (state.health <= LAST_HEALTH || state.health < state.burn * LAST_SECONDS)
}

// Good as new, and untouchable for `shield` seconds.
export function repair(state, shield = 2.5) {
  resetHealth(state)
  state.shield = shield
}

// What the engine shows: 0 to 1 of smoke, building from SMOKE down to FIRE.
export function smokeOf(state) {
  if (state.out || state.health >= SMOKE) return 0
  return state.burning ? 1 : 0.35 + 0.65 * (SMOKE - state.health) / (SMOKE - FIRE)
}

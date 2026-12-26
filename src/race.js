import { GATES, pointAtT, TRACK_LENGTH } from './track.js'

// Bumped when the lap's length changes, last for the gorge and its tall bridge: old times no longer compare.
const BEST_KEY = 'madcup-best-lap-gorge'
const EPS = 1e-8

// The opening before the start lights, in seconds: the flight in over the villas, and the cut to the helicopter's nose
// camera partway through it (cameras/introLens.js).
export const FLIGHT = 13
export const LENS_CUT = 7.1
export const MAP_INTRO = FLIGHT + LENS_CUT

function cross(ax, az, bx, bz) {
  return ax * bz - az * bx
}

function readBestLap() {
  try {
    const raw = localStorage.getItem(BEST_KEY)
    if (raw == null || String(raw).trim() === '') return null
    const value = Number(raw)
    if (!Number.isFinite(value) || value < 0) return null
    return value
  } catch {
    return null
  }
}

function miss() {
  return { advanced: false, finished: false, lapDone: false }
}

export function formatTime(seconds) {
  if (seconds == null || !Number.isFinite(seconds)) return '—'
  const sign = seconds < 0 ? '-' : ''
  const total = Math.round(Math.abs(seconds) * 100)
  const minutes = Math.floor(total / 6000)
  const rem = total % 6000
  const secs = Math.floor(rem / 100)
  const hundredths = rem % 100
  return `${sign}${minutes}:${String(secs).padStart(2, '0')}.${String(hundredths).padStart(2, '0')}`
}

// Inclusive 2D segment test. Endpoints count; collinear overlap does not.
// Direction is the movement dotted with the gate forward.
export function crossedGate(px, pz, x, z, gate) {
  const rx = x - px
  const rz = z - pz
  if (Math.hypot(rx, rz) < 0.02) return false
  const sx = gate.bx - gate.ax
  const sz = gate.bz - gate.az
  const denom = cross(rx, rz, sx, sz)
  if (Math.abs(denom) <= EPS) return false
  const qpx = gate.ax - px
  const qpz = gate.az - pz
  const t = cross(qpx, qpz, sx, sz) / denom
  const u = cross(qpx, qpz, rx, rz) / denom
  if (t < -EPS || t > 1 + EPS || u < -EPS || u > 1 + EPS) return false
  return rx * gate.fx + rz * gate.fz > 0
}

// The farthest the nearest road point moves in one step from running wide or clipping a corner is about 36 m.
// Shortcuts that skip a checkpoint start at 61 m.
const CUT = 50

// The next checkpoint, for a truck whose nearest road point went from one spot on the lap to another in a step.
// The painted line is only as wide as the asphalt, so this counts a truck that passes it on the shoulder.
// 'passed', 'cut' for a shortcut past it, else null.
export function nextGateOnRoad(state, fromS, toS) {
  const wrap = (s) => ((s % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH
  const moved = wrap(toS - fromS)
  // Past half a lap it is rolling backwards.
  if (moved === 0 || moved > TRACK_LENGTH / 2) return null
  const toGate = wrap(pointAtT(GATES[state.nextGate].t).s - fromS)
  if (toGate === 0 || toGate > moved) return null
  return moved > CUT ? 'cut' : 'passed'
}

export function createRace() {
  return {
    phase: 'menu',
    intro: 0,
    // The opening was cut short, or there was none.
    skipped: false,
    countdown: 0,
    lap: 1,
    nextGate: 1,
    lastGate: 0,
    raceTime: 0,
    lapTime: 0,
    lastLapTime: null,
    bestLap: readBestLap(),
    improved: false,
    gateLock: 0,
    shortLap: false,
    // The player's truck blew up: the phase is 'finished', without a finish.
    out: false,
    // When it did. The clock runs on for the others.
    outTime: 0,
  }
}

// `fromS`: the player's spot on the lap for a debug start partway round, else null.
export function begin(state, fromS = null) {
  if (state.phase !== 'menu' && state.phase !== 'finished') return
  state.phase = 'countdown'
  state.out = false
  // Villa flight and the nose camera, then an overview of the grid, then the usual 3-2-1 lights.
  state.intro = MAP_INTRO
  state.skipped = false
  state.countdown = 5
  state.lap = 1
  state.nextGate = 1
  state.lastGate = 0
  state.raceTime = 0
  state.lapTime = 0
  state.lastLapTime = null
  state.improved = false
  state.gateLock = 0
  // Lap 1 is then only part of a lap, so it must not count as a best lap.
  state.shortLap = fromS != null
  if (fromS == null) return
  // The flight ends over the start line, so go straight to the lights.
  state.intro = 0
  state.skipped = true
  state.countdown = 3
  const ahead = GATES.findIndex((g, i) => i > 0 && pointAtT(g.t).s > fromS)
  state.nextGate = Math.max(0, ahead)
  state.lastGate = (state.nextGate || GATES.length) - 1
}

export function canSkipIntro(state) {
  return state.phase === 'countdown' && (state.intro > 0 || state.countdown > 3)
}
// Cuts the flight and the grid overview, landing on the first red light.
export function skipIntro(state) {
  if (!canSkipIntro(state)) return false
  state.intro = 0
  state.skipped = true
  state.countdown = 3
  return true
}

export function tick(state, dt) {
  if (state.phase === 'countdown') {
    let step = dt
    if (state.intro > 0) {
      state.intro -= step
      if (state.intro > 0) return
      step = -state.intro
      state.intro = 0
    }
    state.countdown -= step
    if (state.countdown <= 0) {
      state.phase = 'racing'
      state.raceTime = 0
      state.lapTime = 0
    }
    return
  }
  if (state.phase !== 'racing' && !state.out) return
  state.raceTime += dt
  state.lapTime += dt
  if (state.gateLock > 0) state.gateLock -= dt
}

// Start lights: one red per second on 3-2-1, then green for the first second of racing.
// GO appears on the same step the trucks are released, never before.
export function countdownLabel(state) {
  if (state.phase === 'countdown') {
    const n = Math.ceil(state.countdown)
    if (n > 3) return ''
    return String(Math.max(1, n))
  }
  if (state.phase === 'racing' && state.raceTime < GO_HOLD) return 'GO'
  return ''
}

export function startLights(state) {
  if (state.phase === 'countdown') {
    const n = Math.ceil(state.countdown)
    if (n > 3) return null
    return { red: clampLights(4 - n), go: false }
  }
  if (state.phase === 'racing' && state.raceTime < GO_HOLD) return { red: 0, go: true }
  return null
}

const GO_HOLD = 1

function clampLights(n) {
  return Math.max(1, Math.min(3, n))
}

export function onGate(state, gateIndex) {
  if (state.phase !== 'racing' || state.gateLock > 0) return miss()
  if (gateIndex !== state.nextGate) return miss()
  state.lastGate = gateIndex
  state.gateLock = 0.6
  if (gateIndex === 0) {
    state.lastLapTime = state.lapTime
    const better = !state.shortLap && (state.bestLap == null || state.lapTime < state.bestLap)
    state.shortLap = false
    if (better) {
      state.bestLap = state.lapTime
      state.improved = true
      try { localStorage.setItem(BEST_KEY, String(state.bestLap)) } catch {}
    }
    if (state.lap >= 3) {
      state.phase = 'finished'
      return { advanced: true, finished: true, lapDone: true }
    }
    state.lap += 1
    state.lapTime = 0
    state.nextGate = 1
    return { advanced: true, finished: false, lapDone: true }
  }
  state.nextGate = gateIndex === GATES.length - 1 ? 0 : gateIndex + 1
  return { advanced: true, finished: false, lapDone: false }
}

// Controller vibration: knocks that fade out (hits, landings, nose slams) over a light bed (nitro, loose
// ground, sliding). contacts.js reports the hits, truckVisuals.js the rest, once a frame.
// strong is the heavy, slow motor and weak the light, fast one. Both run 0..1.
import { clamp } from '../track/math.js'
import { onSettings, settings } from '../settings.js'

// A new effect replaces the one playing, so each outlasts the gap to the next. If frames stop, it ends by itself.
const SEND_EVERY = 0.05
const EFFECT_MS = 200
// How fast a knock dies out (1/s).
const STRONG_FADE = 9
const WEAK_FADE = 14
// Below this a motor only hums.
const FLOOR = 0.03

// Drop speeds (m/s) where a landing is first felt, and where it is full.
const LAND_MIN = 2.5
const LAND_FULL = 13
const SLAM_MIN = 3
const SLAM_FULL = 7

const NITRO_KICK = 0.55
const NITRO_WEAK = 0.24
const NITRO_STRONG = 0.08
const GROUND_WEAK = 0.13
const SLIDE_WEAK = 0.16
const SCRAPE_WEAK = 0.4
// Speed (m/s) where loose ground is felt in full.
const GROUND_SPEED = 28

const knock = { strong: 0, weak: 0 }
let nitroWas = false
let sinceSent = Infinity
let playing = null

function add(strong, weak) {
  knock.strong = Math.max(knock.strong, clamp(strong, 0, 1))
  knock.weak = Math.max(knock.weak, clamp(weak, 0, 1))
}

function send(actuator, strong, weak, ms) {
  try {
    actuator.playEffect('dual-rumble', {
      startDelay: 0, duration: ms, strongMagnitude: strong, weakMagnitude: weak,
    })?.catch?.(() => {})
  } catch {}
}

function stop() {
  if (!playing) return
  try { playing.reset?.()?.catch?.(() => {}) } catch {}
  playing = null
}

// The player's truck hit something. intensity is the camera thump's, 0..1.25.
export function rumbleHit(intensity) {
  add(0.3 + 0.7 * intensity, 0.2 + 0.6 * intensity)
}

// Called every step the player's truck slides along a barrier or bridge wall.
export function rumbleScrape() {
  add(0, SCRAPE_WEAK)
}

// dt is real time, so a knock fades at its own pace in slow motion. pad is null when nobody plays on one.
// live is false whenever the player isn't driving: paused, countdown, auto-race, finished.
export function updateRumble(dt, pad, live, { impact, frontSlam, nitro, speed, slip, wheels }) {
  const actuator = pad?.vibrationActuator
  const share = settings.rumble / 100
  if (!live || !actuator?.playEffect || share === 0) {
    knock.strong = knock.weak = 0
    nitroWas = false
    sinceSent = Infinity
    stop()
    return
  }
  const before = knock.strong
  if (impact > LAND_MIN) {
    const hard = clamp((impact - LAND_MIN) / (LAND_FULL - LAND_MIN), 0, 1)
    add(0.3 + 0.7 * hard, 0.15 + 0.45 * hard)
  } else if (frontSlam > SLAM_MIN) {
    const hard = clamp((frontSlam - SLAM_MIN) / (SLAM_FULL - SLAM_MIN), 0, 1)
    add(0.25 + 0.45 * hard, 0.1 + 0.25 * hard)
  }
  const burning = nitro > 0.1
  if (burning && !nitroWas) add(NITRO_KICK, 0.3)
  nitroWas = burning

  let down = 0
  let loose = 0
  for (const wheel of wheels) {
    if (!wheel.grounded) continue
    down++
    if (!wheel.paved) loose++
  }
  const pace = clamp(Math.abs(speed) / GROUND_SPEED, 0, 1)
  const bedWeak = NITRO_WEAK * clamp(nitro, 0, 1)
    + GROUND_WEAK * (loose / 4) * pace
    + SLIDE_WEAK * (down / 4) * clamp(slip, 0, 1)
  const bedStrong = NITRO_STRONG * clamp(nitro, 0, 1)

  let strong = clamp(knock.strong + bedStrong, 0, 1) * share
  let weak = clamp(knock.weak + bedWeak, 0, 1) * share
  if (strong < FLOOR) strong = 0
  if (weak < FLOOR) weak = 0
  sinceSent += dt
  // A fresh knock goes out at once. Everything else waits its turn.
  if (!strong && !weak) stop()
  else if (sinceSent >= SEND_EVERY || knock.strong > before + 0.1) {
    if (playing !== actuator) stop()
    send(actuator, strong, weak, EFFECT_MS)
    playing = actuator
    sinceSent = 0
  }
  knock.strong *= Math.exp(-STRONG_FADE * dt)
  knock.weak *= Math.exp(-WEAK_FADE * dt)
}

// Moving the slider plays a pulse at the new strength.
export function previewRumbleOn(getPad) {
  onSettings((key) => {
    const actuator = getPad()?.vibrationActuator
    if (key === 'rumble' && settings.rumble > 0 && actuator?.playEffect) {
      send(actuator, 0.6 * settings.rumble / 100, 0.4 * settings.rumble / 100, 160)
    }
  })
}

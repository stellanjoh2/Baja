// Watching the rest of the race after the player's truck has blown up: which truck, the camera on it, and when it is over.
// The driving cameras, the sound and the gauges look at game.watching while it is set.
import * as THREE from 'three/webgpu'
import { RACE_DISTANCE } from '../ai.js'
import { TRACK_LENGTH } from '../track.js'
import { game } from './state.js'

const LAPS = Math.round(RACE_DISTANCE / TRACK_LENGTH)
// The results card comes back this long (s) after the last truck is home or out.
const OVER = 3

const done = (r) => (r.remote ? r.remote.finishTime != null : r.racer.finished)
const timeOf = (r) => (r.remote ? r.remote.finishTime : r.racer.finishTime)
// Those over the line by their times, then the others by how far they are.
function leads(a, b) {
  if (done(a) && done(b)) return timeOf(a) < timeOf(b)
  if (done(a) !== done(b)) return done(a)
  return a.racer.progress.value > b.racer.progress.value
}

export function createSpectate({ race, rivals, life, chase, dramaCam }) {
  const still = new THREE.Vector3()
  const calm = { throttle: 0, brake: 0, steer: 0 }
  const said = new Set()
  let endT = 0
  let over = false

  // A rival as the chase camera sees a truck (cameras/chase.js).
  const viewOf = (r) => ({
    model: r.model,
    body: r.body,
    forward: r.heading,
    // A wreck that is gone is parked under the world, and the lens stays where it was.
    get velocity() { return r.gone ? still : r.velocity },
    get kmh() { return r.gone ? 0 : Math.abs(r.heading.dot(r.velocity)) * 3.6 },
    get lateral() { return r.gone ? 0 : r.heading.z * r.velocity.x - r.heading.x * r.velocity.z },
    get nitroVisual() { return r.gone ? 0 : r.nitroVisual },
    get input() { return r.gone || r.out ? calm : r.racer.input },
    get steerAngle() { return r.vehicle.steerAngle },
    get grounded() { return r.gone ? 4 : r.grounded },
    hasLanded: true,
  })

  function watch(r) {
    game.watching = r
    chase.follow(viewOf(r))
    game.cameraSnap = true
  }

  // Something left to see: a truck that still races.
  const canStart = () => race.out && rivals.running().some((r) => !done(r))

  function start() {
    if (game.watching || !canStart()) return
    dramaCam.stop()
    said.clear()
    for (const r of rivals.running()) if (done(r)) said.add(r)
    over = false
    endT = 0
    // The leader of those still racing.
    watch(rivals.running().filter((r) => !done(r)).reduce((a, b) => (leads(b, a) ? b : a)))
  }

  // dir: 1 for the next truck, -1 for the one before.
  function step(dir) {
    if (!game.watching || over) return
    const list = rivals.list.filter((r) => !r.out || r === game.watching)
    const at = list.indexOf(game.watching)
    const next = list[(at + dir + list.length) % list.length]
    if (next && next !== game.watching) watch(next)
  }

  function stop() {
    if (!game.watching) return
    game.watching = null
    over = false
    chase.follow(null)
    game.cameraSnap = true
  }

  // Every frame. dt: world time.
  function update(dt) {
    if (!game.watching || over) return
    const running = rivals.running()
    // Its wreck has gone, or the friend has left.
    if ((game.watching.gone || !rivals.list.includes(game.watching)) && running.length) {
      watch(running.reduce((a, b) => (leads(b, a) ? b : a)))
    }
    for (const r of running) {
      if (!done(r) || said.has(r)) continue
      said.add(r)
      // Friends say theirs in net/friendRace.js.
      if (!r.remote) game.hud.callout(`${life.nameOfRival(r).toUpperCase()} FINISHED`, 2)
    }
    endT = running.every(done) ? endT + dt : 0
    if (endT > OVER) over = true
  }

  return {
    canStart, start, step, stop, update,
    // Whether the results card is away for it.
    get live() { return !!game.watching && !over },
    place: (r) => 1 + rivals.running().filter((o) => o !== r && leads(o, r)).length,
    lap: (r) => Math.min(LAPS, Math.max(1, Math.floor(r.racer.progress.value / TRACK_LENGTH) + 1)),
    winner() {
      const home = rivals.running().filter(done)
      return home.length ? home.reduce((a, b) => (leads(b, a) ? b : a)) : null
    },
  }
}

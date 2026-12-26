// Records how the player drives, to build better rivals from. Dev server only: main.js never makes it in a build.
// Every solo race is sent to scripts/vite-drive-log.js in pieces as it is driven, so nothing is lost if the page closes.
import { DIFFICULTY } from './ai.js'
import { TRACK_LENGTH } from './track.js'

const ROUTE = '/__dev/drive-log'
// Every second physics step: 30 rows a second.
const EVERY = 2
// Rows in a piece: five seconds, small enough for sendBeacon (64 KB) as the page closes.
const PIECE = 150

const PLAYER = [
  'step', 'time', 'lap', 's', 'lat', 'progress', 'x', 'y', 'z', 'qx', 'qy', 'qz', 'qw', 'vx', 'vy', 'vz', 'speed', 'side', 'yawRate',
  'grounded', 'steer', 'throttle', 'brake', 'handbrake', 'pitch', 'nitro', 'tank', 'steerAngle', 'slide', 'flow', 'flowDir',
  'slides', 'health', 'held', 'wet',
]
const RIVAL = ['s', 'lat', 'progress', 'x', 'y', 'z', 'yaw', 'speed', 'steer', 'throttle', 'brake', 'nitro', 'health', 'away']

// A small message near the bottom of the screen for a few seconds, with a red dot. Styled here: no player ever sees it.
export function toast(text) {
  const node = document.createElement('div')
  node.setAttribute('role', 'status')
  node.style.cssText = 'position:fixed;left:50%;bottom:72px;transform:translateX(-50%);z-index:5;display:flex;align-items:center;gap:10px;'
    + 'padding:10px 16px;border-radius:999px;background:rgba(16,14,12,0.85);color:#f6f1e6;font:600 16px system-ui,sans-serif;pointer-events:none'
  const dot = document.createElement('span')
  dot.style.cssText = 'width:10px;height:10px;border-radius:50%;background:#ff4b3e'
  node.append(dot, text)
  document.body.append(node)
  const fade = node.animate([{ opacity: 0 }, { opacity: 1, offset: 0.06 }, { opacity: 1, offset: 0.9 }, { opacity: 0 }], 4000)
  fade.onfinish = () => node.remove()
}

export function createDriveLog({ race, car, rivals, life, game }) {
  const columns = [...PLAYER, ...rivals.list.flatMap((r) => RIVAL.map((name) => `${r.spec.name}.${name}`))]
  let run = null
  // One piece at a time, in order.
  let line = Promise.resolve()
  let failed = false

  const url = (id, part) => `${ROUTE}?id=${id}&part=${part}`
  function post(id, part, body) {
    line = line.then(() => fetch(url(id, part), { method: 'POST', body })).then((res) => {
      if (!res.ok) throw new Error(`${res.status}`)
    }).catch((error) => {
      if (!failed) console.warn('Drive log: not saved.', error)
      failed = true
    })
  }

  function start() {
    const id = `race-${new Date().toISOString().slice(0, 19).replace('T', '-').replaceAll(':', '')}`
    const level = game.hud.difficulty()
    run = {
      id,
      rows: new Float32Array(PIECE * columns.length),
      n: 0,
      step: 0,
      info: {
        id, columns, rate: 60 / EVERY, trackLength: TRACK_LENGTH, level, levelKnobs: DIFFICULTY[level],
        rivals: rivals.list.map((r) => r.spec.name), startPoint: car.startPoint?.name ?? null, pad: car.input?.padName ?? null,
        laps: [], end: 'unfinished',
      },
      lap: race.lap,
    }
    post(id, 'info', JSON.stringify(run.info))
    // Said once the server has it, so the message can be trusted.
    line.then(() => toast(failed ? 'Recording failed' : 'Recording gameplay session'))
  }

  const piece = () => run.rows.slice(0, run.n * columns.length)
  function sendRows() {
    if (run.n) post(run.id, 'rows', piece())
    run.n = 0
  }

  // end: 'finished', 'exploded', or 'left' for a restart or the menu.
  function stop(end) {
    if (end === 'finished') run.info.laps.push(race.lastLapTime)
    Object.assign(run.info, { end, raceTime: run.time, place: end === 'finished' ? car.finishPlace : null })
    sendRows()
    post(run.id, 'info', JSON.stringify(run.info))
    line.then(showCount)
    run = null
  }

  function write() {
    const { rows } = run
    let k = run.n * columns.length
    const put = (v) => { rows[k++] = Number(v ?? 0) }
    const { view: me, input, vehicle } = car
    const q = car.body.rotation()
    for (const v of [
      run.step, race.raceTime, race.lap, me.s, me.lat, car.progress.value, me.x, me.y, me.z, q.x, q.y, q.z, q.w, me.vx, me.vy, me.vz,
      me.speed, me.side, me.yawRate, me.grounded, input.steer, input.throttle, input.brake, input.handbrake, input.pitch, input.nitro,
      car.nitro.amount, vehicle.steerAngle, vehicle.slide, vehicle.flow, vehicle.flowDir, car.slides, life.player.health.health,
      life.holds(0), car.wet,
    ]) put(v)
    for (const { racer } of rivals.list) {
      const o = racer.me
      for (const v of [
        o.s, o.lat, racer.progress.value, o.x, o.y, o.z, Math.atan2(o.fwd.x, o.fwd.z), o.speed, racer.input.steer, racer.input.throttle,
        racer.input.brake, racer.input.nitro, racer.health?.health, life.away(racer),
      ]) put(v)
    }
    run.n++
    if (run.n === PIECE) sendRows()
  }

  // The number of races kept, in the developer's window on the main menu.
  let note = null
  function showCount() {
    fetch(ROUTE).then((res) => (res.ok ? res.text() : null)).then((n) => {
      const menu = document.querySelector('.dev-menu')
      if (n == null || !menu) return
      if (!note) {
        note = document.createElement('div')
        note.className = 'dev-menu-label'
        menu.append(note)
      }
      note.textContent = failed ? 'Recording failed: see the console' : `Races recorded: ${n}`
    }).catch(() => {})
  }
  showCount()

  addEventListener('pagehide', () => {
    if (run?.n) navigator.sendBeacon(url(run.id, 'rows'), new Blob([piece()]))
    if (run) run.n = 0
  })

  return {
    // After each physics step.
    step() {
      const racing = race.phase === 'racing' && !game.autoRace && !game.online
      // A new race that began without this one ending is a restart.
      if (run && (!racing || race.raceTime < run.time)) stop(race.phase !== 'finished' ? 'left' : race.out ? 'exploded' : 'finished')
      if (!racing) return
      if (!run) start()
      if (race.lap !== run.lap) {
        run.info.laps.push(race.lastLapTime)
        run.lap = race.lap
      }
      run.time = race.raceTime
      if (run.step % EVERY === 0) write()
      run.step++
    },
  }
}

// Off since the ULTRA-PRO rivals were made from the recordings. Turn on to record solo races again.
export const RECORD_RACES = false

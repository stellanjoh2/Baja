// Reads the races that src/driveLog.js recorded. On its own: `node scripts/drive_log.mjs` lists them all, and
// `node scripts/drive_log.mjs <id>` or `last` compares the player with the rivals, stretch by stretch.
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

export const FOLDER = fileURLToPath(new URL('../recordings', import.meta.url))

// The race's info, and at(row, 'speed') or at(row, 'Vega.speed') for its rows.
export function readLog(id, folder = FOLDER) {
  const info = JSON.parse(readFileSync(join(folder, `${id}.json`), 'utf8'))
  const raw = readFileSync(join(folder, `${id}.f32`))
  const width = info.columns.length
  const count = Math.floor(raw.length / 4 / width)
  const data = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + count * width * 4))
  const col = Object.fromEntries(info.columns.map((name, i) => [name, i]))
  // The last piece can overtake the one before as the page closes.
  const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => data[a * width + col.step] - data[b * width + col.step])
  return { info, count, at: (row, name) => data[order[row] * width + col[name]] }
}

export const listLogs = (folder = FOLDER) => readdirSync(folder).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5)).sort()

// When a truck came by each mark along the race, in seconds. who: '' for the player, or 'Vega.'.
export function passTimes(log, who, every) {
  const times = []
  for (let row = 1; row < log.count; row++) {
    const a = log.at(row - 1, `${who}progress`)
    const b = log.at(row, `${who}progress`)
    for (let k = Math.max(0, Math.ceil(a / every)); k * every <= b; k++) {
      times[k] ??= log.at(row - 1, 'time') + (log.at(row, 'time') - log.at(row - 1, 'time')) * (b > a ? Math.max(0, k * every - a) / (b - a) : 0)
    }
  }
  return times
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const wanted = process.argv[2]
  const ids = listLogs()
  if (!wanted) {
    for (const id of ids) {
      const { info, count } = readLog(id)
      console.log(`${id}  ${info.level.padEnd(5)}  ${info.end.padEnd(10)}  ${(count / info.rate).toFixed(0).padStart(4)} s  laps ${info.laps.map((t) => t.toFixed(2)).join(' / ') || '-'}  place ${info.place ?? '-'}${info.startPoint ? `  from ${info.startPoint}` : ''}`)
    }
  } else {
    const log = readLog(wanted === 'last' ? ids.at(-1) : wanted)
    const parts = 15
    const every = log.info.trackLength / parts
    const who = ['', ...log.info.rivals.map((name) => `${name}.`)]
    const passes = who.map((w) => passTimes(log, w, every))
    console.log(`${log.info.id}: best seconds over each stretch of the lap`)
    console.log(['from s', 'you', ...log.info.rivals].map((x) => x.padStart(8)).join(''))
    for (let p = 0; p < parts; p++) {
      const best = passes.map((times) => Math.min(...[0, 1, 2].map((lap) => times[lap * parts + p + 1] - times[lap * parts + p]).filter(Number.isFinite)))
      console.log([(p * every).toFixed(0), ...best.map((t) => (Number.isFinite(t) ? t.toFixed(2) : '-'))].map((x) => x.padStart(8)).join(''))
    }
  }
}

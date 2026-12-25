// Draws the mouse cursor, a chunky arrow, into public/cursor/ at 1x and 2x: node scripts/cursor_art.mjs
// Needs Google Chrome, which turns the SVG below into see-through PNGs. The tip (HOT) must match
// public/cursor/cursor.css.
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

const CHROME = process.env.CHROME ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
const OUT = fileURLToPath(new URL('../public/cursor/', import.meta.url))
const WIDTH = 46 // CSS pixels
const HEIGHT = 58
const HOT = 6 // the tip, from the left and from the top

const ARROW = 'M0 0 V38 L9.5 30.5 L15.5 44 L25 40 L19 27 H31 Z'
const CREAM = ['#fffbf2', '#f6ecd2', '#d9b878']
const ORANGE = ['#ffc04a', '#ff9a1f', '#d9560b']
const POSES = {
  point: { colors: CREAM, scale: 1 },
  hover: { colors: ORANGE, scale: 1 },
  press: { colors: ORANGE, scale: 0.88 },
}

// Chrome can hang after saving the picture, so it is closed as soon as it says the file is written.
const run = (args) => new Promise((done, fail) => {
  const chrome = spawn(CHROME, args, { stdio: ['ignore', 'ignore', 'pipe'] })
  let log = ''
  const timer = setTimeout(() => chrome.kill('SIGKILL'), 30000)
  chrome.stderr.on('data', (text) => {
    log += text
    if (log.includes('written to file')) chrome.kill()
  })
  chrome.on('error', fail)
  // Not 'close': a helper process of Chrome's can keep the pipe open.
  chrome.on('exit', () => {
    clearTimeout(timer)
    chrome.stderr.destroy()
    if (log.includes('written to file')) done()
    else fail(new Error(`Chrome saved no picture:\n${log}`))
  })
})
const dir = mkdtempSync(join(tmpdir(), 'cursor-'))
const jobs = []
for (const [name, { colors, scale }] of Object.entries(POSES)) {
  // The outline and hard shadow are ink; the fill has slightly rounded corners of its own.
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${WIDTH}" height="${HEIGHT}" style="display:block">
    <defs><linearGradient id="fill" gradientUnits="userSpaceOnUse" x1="0" y1="0" x2="0" y2="44">
      <stop offset="0" stop-color="${colors[0]}"/><stop offset=".5" stop-color="${colors[1]}"/><stop offset="1" stop-color="${colors[2]}"/>
    </linearGradient></defs>
    <g transform="translate(${HOT} ${HOT}) scale(${scale})" stroke-linejoin="round" stroke-linecap="round">
      <path d="${ARROW}" transform="translate(0 2.5)" fill="#141210" stroke="#141210" stroke-width="9"/>
      <path d="${ARROW}" fill="#141210" stroke="#141210" stroke-width="9"/>
      <path d="${ARROW}" fill="url(#fill)" stroke="url(#fill)" stroke-width="2"/>
      <path d="M3.2 8.5 V28" fill="none" stroke="#fff" stroke-opacity=".85" stroke-width="2.6"/>
    </g></svg>`
  const page = join(dir, `${name}.html`)
  writeFileSync(page, `<body style="margin:0">${svg}`)
  for (const x of [1, 2]) {
    jobs.push(run(['--headless=new', '--disable-gpu', '--hide-scrollbars', '--mute-audio', '--no-first-run',
      '--disable-extensions', '--disable-background-networking', `--user-data-dir=${join(dir, `${name}${x}`)}`,
      '--default-background-color=00000000', `--force-device-scale-factor=${x}`, `--window-size=${WIDTH},${HEIGHT}`,
      `--screenshot=${join(OUT, `${name}${x === 2 ? '@2x' : ''}.png`)}`, `file://${page}`]))
  }
}
await Promise.all(jobs)
rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 })

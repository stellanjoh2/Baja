// Records a walkthrough of the interface's animations to an MP4, from the preview page (ui.html).
// Needs the dev server (npx vite) and ffmpeg. The world behind is the preview's still picture.
//   node scripts/record_ui_video.mjs [out.mp4] [width] [height]
// Frames come from Chrome's screencast with their own timestamps, so the video keeps real timing.
// A drawn cursor shows the pointer and a caption names each part; neither is part of the game.
import { execFileSync } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const require = createRequire(import.meta.url)
const { chromium } = require('playwright')

const OUT = resolve(process.argv[2] ?? 'bounce-club-ui.mp4')
const W = Number(process.argv[3] ?? 1600)
const H = Number(process.argv[4] ?? 900)
const URL_BASE = process.env.PREVIEW_URL ?? 'http://localhost:5173'
const FPS = 30

const browser = await chromium.launch()
const page = await browser.newPage({ viewport: { width: W, height: H } })
const errors = []
page.on('pageerror', (e) => errors.push(String(e)))
await page.goto(`${URL_BASE}/ui.html#Menu`)
await page.waitForFunction(() => globalThis.__preview)

// The loading screen from index.html, a drawn cursor, and a caption, all added to the preview page.
await page.evaluate(async () => {
  const html = await (await fetch('/index.html')).text()
  const doc = new DOMParser().parseFromString(html, 'text/html')
  const css = [...doc.querySelectorAll('style')].map((s) => s.textContent).join('\n')
  const from = css.indexOf('#loading {')
  const to = css.indexOf('.btn {', from)
  const style = document.createElement('style')
  style.textContent = `body > ${css.slice(from, to)}`
  document.head.append(style)
  document.body.append(doc.getElementById('loading'))
  document.querySelector('.preview-bar').style.display = 'none'

  const extra = document.createElement('style')
  extra.textContent = `
    #rec-cursor { position: fixed; left: 0; top: 0; z-index: 100; width: 26px; height: 26px; pointer-events: none;
      transform: translate(-100px, -100px); filter: drop-shadow(0 2px 3px rgba(0,0,0,.5)); transition: scale .08s; }
    #rec-cursor.down { scale: .85; }
    #rec-caption { position: fixed; left: 50%; bottom: 18px; z-index: 100; transform: translateX(-50%);
      padding: 6px 14px; border-radius: 999px; background: rgba(0,0,0,.6); color: #f6ecd2;
      font: 600 14px/1.2 ui-sans-serif, system-ui; letter-spacing: .04em; opacity: 0; transition: opacity .3s; }
    #rec-caption.on { opacity: 1; }`
  document.head.append(extra)
  const cursor = document.createElement('div')
  cursor.id = 'rec-cursor'
  cursor.innerHTML = '<svg viewBox="0 0 24 24" width="26" height="26"><path d="M3 2l7 19 2.6-7.6L20 11z" fill="#fff" stroke="#141210" stroke-width="2" stroke-linejoin="round"/></svg>'
  document.body.append(cursor)
  addEventListener('mousemove', (e) => { cursor.style.transform = `translate(${e.clientX - 3}px, ${e.clientY - 2}px)` }, true)
  addEventListener('mousedown', () => cursor.classList.add('down'), true)
  addEventListener('mouseup', () => cursor.classList.remove('down'), true)
  const caption = document.createElement('div')
  caption.id = 'rec-caption'
  document.body.append(caption)
  globalThis.__caption = (text) => {
    caption.textContent = text ?? ''
    caption.classList.toggle('on', !!text)
  }
  // The menu sits behind the loading screen until it hands over, as in the game.
  const { hud } = globalThis.__preview
  hud.setOff(true)
})

// Screencast: every changed frame with its time.
const frames = []
const cdp = await page.context().newCDPSession(page)
cdp.on('Page.screencastFrame', async ({ data, metadata, sessionId }) => {
  frames.push({ data, t: metadata.timestamp })
  await cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
})
await cdp.send('Page.startScreencast', { format: 'jpeg', quality: 90, maxWidth: W, maxHeight: H, everyNthFrame: 1 })

const wait = (ms) => page.waitForTimeout(ms)
const caption = (text) => page.evaluate((t) => globalThis.__caption(t), text)
const run = (fn, arg) => page.evaluate(fn, arg)
async function moveTo(selector, { steps = 18 } = {}) {
  const box = await page.locator(selector).first().boundingBox()
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps })
}
async function click(selector) {
  await moveTo(selector)
  await wait(120)
  await page.mouse.down()
  await wait(90)
  await page.mouse.up()
}
const tab = (name) => `.settings-tab:text-is("${name}")`

await page.mouse.move(W * 0.7, H * 0.6)

// 1. Loading, then the menu.
await caption('Loading → menu')
for (const v of [0.12, 0.3, 0.46, 0.64, 0.8, 0.92]) {
  await run((x) => {
    const fill = document.querySelector('.load-fill')
    fill.style.transform = `translateX(${(x - 1) * 100}%)`
    document.querySelector('.load-pct').textContent = `${Math.round(x * 100)}%`
    document.querySelector('.load-stage').textContent = x < 0.5 ? 'Building track' : 'Compiling shaders'
  }, v)
  await wait(320)
}
await run(() => {
  document.querySelector('.load-fill').style.transform = 'translateX(0%)'
  document.querySelector('.load-pct').textContent = '100%'
})
await wait(400)
await run(() => {
  const el = document.getElementById('loading')
  el.classList.add('is-done')
  dispatchEvent(new Event('bounce:ready'))
  setTimeout(() => el.remove(), 800)
})
await wait(2200)

// 2. Menu buttons.
await caption('Menu: hover and press')
await moveTo('.menu .btn:text-is("AUTO-RACE")')
await wait(350)
await moveTo('.menu .btn:text-is("RACE")')
await wait(350)
await moveTo('.menu .start-opt:text-is("Chicane")')
await wait(250)
await click('.menu .start-opt:text-is("Chicane")')
await wait(300)
await click('.menu .start-opt:text-is("Start line")')
await wait(400)

// 3. Settings.
await caption('Settings')
await click('.menu .btn:text-is("SETTINGS")')
await wait(900)
await click(tab('Effects'))
await wait(650)
await click('#set-bloom')
await wait(400)
await click('#set-bloom')
await wait(400)
await click(tab('Sound'))
await wait(650)
{
  const box = await page.locator('#set-musicVolume').boundingBox()
  const y = box.y + box.height / 2
  await page.mouse.move(box.x + box.width - 14, y, { steps: 12 })
  await page.mouse.down()
  await page.mouse.move(box.x + box.width * 0.35, y, { steps: 20 })
  await page.mouse.move(box.x + box.width * 0.8, y, { steps: 16 })
  await page.mouse.move(box.x + box.width - 2, y, { steps: 10 })
  await page.mouse.up()
}
await wait(400)
await click(tab('HUD'))
await wait(650)
await click(tab('Camera'))
await wait(650)
await click('.settings .btn:text-is("BACK")')
await wait(800)

// 4. Race start: the wipe, then the lights.
await caption('RACE → screen wipe → start lights')
await run(() => {
  const { hud, racing } = globalThis.__preview
  hud.onPlay(() => hud.transition(() => {
    racing({ phase: 'countdown', lights: { red: 0, go: false } })
    hud.setOff(false)
  }))
})
await click('.menu .btn:text-is("RACE")')
await click('.menu .btn:text-is("HARD")')
await page.mouse.move(W * 0.62, H * 0.55, { steps: 20 })
await wait(1500)
for (const red of [1, 2, 3]) {
  await run((r) => globalThis.__preview.hud.setRace({ phase: 'countdown', lights: { red: r, go: false } }), red)
  await wait(700)
}
await run(() => globalThis.__preview.racing({ lights: { red: 0, go: true }, position: '4th / 4', lap: 'LAP 1 / 3', bestText: '—' }))
await wait(1000)

// 5. Racing: speed, place and lap changes, nitro, a callout.
await caption('Race HUD: places, laps, nitro, callouts')
await run(async () => {
  const { hud, lap, rivals } = globalThis.__preview
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
  let place = '4th / 4'
  let lapText = 'LAP 1 / 3'
  let best = '—'
  const race = (t) => hud.setRace({ phase: 'racing', lights: null, lap: lapText, raceTime: `0:${String(12 + Math.floor(t)).padStart(2, '0')}.${String(Math.floor((t % 1) * 100)).padStart(2, '0')}`, lapTime: '0:12.40', bestText: best, position: place })
  const start = performance.now()
  let nitro = 1
  for (let i = 0; i < 300; i++) {
    const t = (performance.now() - start) / 1000
    if (t > 7) break
    hud.setSpeed(Math.min(142, 40 + t * 22))
    const boosting = t > 1 && t < 3.2
    nitro = boosting ? Math.max(0.08, nitro - 0.012) : Math.min(1, nitro + (t > 4.4 ? 0.02 : 0.004))
    hud.setNitro(nitro, boosting)
    if (t > 1.6 && place === '4th / 4') place = '3rd / 4'
    if (t > 2.8 && place === '3rd / 4') place = '2nd / 4'
    if (t > 4 && lapText === 'LAP 1 / 3') {
      lapText = 'LAP 2 / 3'
      best = '1:01.77'
    }
    if (Math.abs(t - 5) < 0.02) hud.callout('STUCK IT', 1, true)
    race(t)
    hud.setMinimap(lap, 150 - t * 10, 90 - t * 6, 0.8 + t * 0.1, rivals)
    await sleep(16)
  }
})
await wait(500)

// 6. Pause and settings over it.
await caption('Pause')
await run(() => globalThis.__preview.hud.setPaused(true))
await wait(1000)
await moveTo('.pause .btn:text-is("RESTART RACE")')
await wait(300)
await moveTo('.pause .btn:text-is("SETTINGS")')
await wait(200)
await click('.pause .btn:text-is("SETTINGS")')
await wait(1100)
await page.keyboard.press('Escape')
await run(() => globalThis.__preview.hud.closeSettings())
await wait(700)
await click('.pause .btn:text-is("RESUME")')
await run(() => globalThis.__preview.hud.setPaused(false))
await wait(700)

// 7. Results.
await caption('Results')
await run(() => globalThis.__preview.racing({ phase: 'finished', position: '1st / 4' }))
await run(() => globalThis.__preview.hud.setFinished('3:07.42', '1st place · New best lap'))
await page.mouse.move(W * 0.7, H * 0.75, { steps: 10 })
await wait(2600)
await moveTo('.finish .btn')
await wait(500)

// 8. Back to the menu through the wipe.
await caption('DRIVE AGAIN → back to the menu')
await run(() => {
  const { hud } = globalThis.__preview
  hud.onAgain(() => hud.transition(() => {
    hud.setFinished(null)
    hud.setRace({ phase: 'menu', lights: null })
    hud.setMenuVisible(true)
  }))
})
await click('.finish .btn')
await page.mouse.move(W * 0.55, H * 0.5, { steps: 20 })
await wait(2400)
await caption(null)
await wait(500)

await cdp.send('Page.stopScreencast')
await browser.close()
if (errors.length) console.warn('page errors:', errors)

// Frames to MP4: each frame lasts until the next one, at a steady FPS.
const dir = mkdtempSync(join(tmpdir(), 'ui-rec-'))
const list = []
frames.forEach((f, i) => {
  const name = join(dir, `f${String(i).padStart(5, '0')}.jpg`)
  writeFileSync(name, Buffer.from(f.data, 'base64'))
  const next = frames[i + 1]?.t ?? f.t + 0.5
  list.push(`file '${name}'`, `duration ${Math.max(0.001, next - f.t).toFixed(4)}`)
})
list.push(`file '${join(dir, `f${String(frames.length - 1).padStart(5, '0')}.jpg`)}'`)
writeFileSync(join(dir, 'list.txt'), list.join('\n'))
execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', join(dir, 'list.txt'),
  '-vf', `fps=${FPS},scale=${W}:${H}:flags=lanczos,format=yuv420p`, '-c:v', 'libx264', '-preset', 'slow', '-crf', '18',
  '-movflags', '+faststart', OUT])
rmSync(dir, { recursive: true, force: true })
const span = frames.length ? frames.at(-1).t - frames[0].t : 0
console.log(`${OUT}: ${frames.length} frames over ${span.toFixed(1)} s`)

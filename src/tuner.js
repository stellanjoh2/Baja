import { TONE_MAPPINGS } from './grade.js'
import { LOOK } from './look.js'

const STORAGE_KEY = 'mad-cup-look-v4'

const SECTIONS = [
  ['Exposure', [
    ['exposure', 'Exposure', 0.2, 3, 0.01],
    ['toneMapping', 'Tone mapping', Object.keys(TONE_MAPPINGS)],
  ]],
  ['Bloom', [
    ['bloomStrength', 'Intensity', 0, 3, 0.01],
    ['bloomRadius', 'Radius', 0, 1, 0.01],
    ['bloomThreshold', 'Threshold', 0, 2, 0.01],
    ['bloomTint', 'Tint'],
  ]],
  ['Sun', [
    ['sunColor', 'Color'],
    ['sunIntensity', 'Intensity', 0, 8, 0.05],
    ['sunElevation', 'Elevation', 5, 89, 0.5],
    ['sunAzimuth', 'Azimuth', -180, 180, 1],
  ]],
  ['Sun flare', [
    ['flareColor', 'Color'],
    ['flareSize', 'Size', 0, 2000, 1],
    ['flareGhost1Size', 'Ghost 1 size', 0, 400, 1],
    ['flareGhost1Dist', 'Ghost 1 distance', 0, 1.5, 0.01],
    ['flareGhost2Size', 'Ghost 2 size', 0, 400, 1],
    ['flareGhost2Dist', 'Ghost 2 distance', 0, 1.5, 0.01],
    ['flareGhost3Size', 'Ghost 3 size', 0, 400, 1],
    ['flareGhost3Dist', 'Ghost 3 distance', 0, 1.5, 0.01],
    ['flareGhost4Size', 'Ghost 4 size', 0, 400, 1],
    ['flareGhost4Dist', 'Ghost 4 distance', 0, 1.5, 0.01],
  ]],
  ['Ambient', [
    ['skyColor', 'Sky color'],
    ['groundColor', 'Ground color'],
    ['hemiIntensity', 'Intensity', 0, 4, 0.05],
  ]],
  ['Atmosphere', [
    ['background', 'Sky'],
    ['fogColor', 'Fog color'],
    ['fogOpacity', 'Opacity', 0, 1, 0.01],
    ['fogNear', 'Fog start', 0, 400, 1],
    ['fogFar', 'Fog end', 10, 600, 1],
  ]],
  ['Grade', [
    ['contrast', 'Contrast', 0.5, 2, 0.01],
    ['saturation', 'Saturation', 0, 2.5, 0.01],
    ['tintR', 'Tint red', 0.5, 1.5, 0.01],
    ['tintG', 'Tint green', 0.5, 1.5, 0.01],
    ['tintB', 'Tint blue', 0.5, 1.5, 0.01],
    ['highlightRolloff', 'Highlight rolloff', 0, 0.6, 0.01],
  ]],
  ['Lens', [
    ['vignette', 'Vignette', 0, 1, 0.01],
    ['vignetteInner', 'Vignette inner', 0, 1, 0.01],
    ['vignetteOuter', 'Vignette outer', 0.05, 1.2, 0.01],
    ['grain', 'Grain', 0, 1, 0.01],
    ['aberration', 'Chromatic aberration', 0, 1, 0.01],
    ['aberrationScale', 'Aberration scale', 0, 2, 0.01],
  ]],
  ['Cars', [
    ['carBrightness', 'Colormap brightness', 0.25, 2.5, 0.01],
  ]],
  ['Palms', [
    ['palmBrightness', 'Colormap brightness', 0.25, 2.5, 0.01],
  ]],
]

function load() {
  try {
    const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    if (saved) return { ...LOOK, ...saved }
  } catch {}
  return { ...LOOK }
}

function decimals(step) {
  return Math.max(0, -Math.floor(Math.log10(step)))
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    document.body.append(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  }
}

// Hidden look-dev panel on P. Tweaks persist in localStorage until reset.
export function createTuner(onChange) {
  const settings = load()
  const controls = new Map()

  const root = document.createElement('div')
  root.className = 'tuner'
  root.hidden = true
  root.innerHTML = '<div class="tuner-head"><span>LOOK</span><span class="tuner-key">P to close</span></div>'
  const body = document.createElement('div')
  body.className = 'tuner-body'
  root.append(body)

  const changed = () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
    onChange(settings)
  }

  for (const [title, fields] of SECTIONS) {
    const section = document.createElement('details')
    section.open = true
    section.innerHTML = `<summary>${title}</summary>`
    for (const [key, label, ...range] of fields) {
      const row = document.createElement('label')
      row.className = 'tuner-row'
      row.innerHTML = `<span class="tuner-label">${label}</span>`
      let input
      let readout = null
      if (Array.isArray(range[0])) {
        input = document.createElement('select')
        for (const option of range[0]) input.add(new Option(option, option))
        input.addEventListener('change', () => { settings[key] = input.value; changed() })
      } else if (range.length === 0) {
        input = document.createElement('input')
        input.type = 'color'
        input.addEventListener('input', () => { settings[key] = input.value; changed() })
      } else {
        const [min, max, step] = range
        input = document.createElement('input')
        input.type = 'range'
        Object.assign(input, { min, max, step })
        readout = document.createElement('span')
        readout.className = 'tuner-value'
        input.addEventListener('input', () => {
          settings[key] = Number(input.value)
          readout.textContent = settings[key].toFixed(decimals(step))
          changed()
        })
      }
      row.append(input)
      if (readout) row.append(readout)
      section.append(row)
      controls.set(key, { input, readout, step: range[2] })
    }
    body.append(section)
  }

  const sync = () => {
    for (const [key, { input, readout, step }] of controls) {
      input.value = settings[key]
      if (readout) readout.textContent = Number(settings[key]).toFixed(decimals(step))
    }
  }

  const actions = document.createElement('div')
  actions.className = 'tuner-actions'
  const copy = document.createElement('button')
  copy.className = 'btn'
  copy.textContent = 'COPY SETTINGS'
  copy.addEventListener('click', async () => {
    await copyText(`export const LOOK = ${JSON.stringify(settings, null, 2)}\n`)
    copy.textContent = 'COPIED'
    setTimeout(() => { copy.textContent = 'COPY SETTINGS' }, 1200)
  })
  const reset = document.createElement('button')
  reset.className = 'btn'
  reset.textContent = 'RESET'
  reset.addEventListener('click', () => {
    Object.assign(settings, LOOK)
    localStorage.removeItem(STORAGE_KEY)
    sync()
    onChange(settings)
  })
  actions.append(copy, reset)
  root.append(actions)
  // A focused slider would also eat the arrow keys used for steering.
  root.addEventListener('change', (event) => event.target.blur())
  document.body.append(root)
  sync()

  window.addEventListener('keydown', (event) => {
    if (event.code !== 'KeyP' || event.repeat) return
    root.hidden = !root.hidden
    if (!root.hidden && document.pointerLockElement) document.exitPointerLock()
  })

  return { settings }
}

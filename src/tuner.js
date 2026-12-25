import { createCurveEditor } from './curveEditor.js'
import { TONE_MAPPINGS } from './grade.js'
import { LOOK } from './look.js'

const STORAGE_KEY = 'mad-cup-look-v4'

// Each tab is a list of groups: [headline, [[section, [fields]]]]. An empty section name shows no subtitle.
// What happens to the finished picture.
const POST = [
  ['Color', [
    ['Exposure', [
      ['exposure', 'Exposure', 0.2, 3, 0.01],
      ['toneMapping', 'Tone mapping', Object.keys(TONE_MAPPINGS)],
      ['highlightRolloff', 'Highlight rolloff', 0, 0.6, 0.01],
    ]],
    ['Grade', [
      ['contrast', 'Contrast', 0.5, 2, 0.01],
      ['saturation', 'Saturation', 0, 2.5, 0.01],
      ['tintR', 'Tint red', 0.5, 1.5, 0.01],
      ['tintG', 'Tint green', 0.5, 1.5, 0.01],
      ['tintB', 'Tint blue', 0.5, 1.5, 0.01],
    ]],
    // On the finished picture, after everything else.
    ['Curves', [
      ['curvesOn', 'Use curves', true],
      ['curves', 'Curves', 'curves'],
    ]],
  ]],
  ['Glow and shade', [
    ['Bloom', [
      ['bloomStrength', 'Intensity', 0, 3, 0.01],
      ['bloomRadius', 'Radius', 0, 1, 0.01],
      ['bloomThreshold', 'Threshold', 0, 2, 0.01],
      ['bloomTint', 'Tint'],
    ]],
    // Drawn by the sky light, not a pass (seaLight.js).
    ['Fresnel', [
      ['fresnelStrength', 'Intensity (0 is off)', 0, 3, 0.01],
      ['fresnelRadius', 'Radius', 0.05, 1, 0.01],
      ['fresnelColor', 'Color'],
      ['fresnelGround', 'On flat ground', 0, 1, 0.01],
      ['fresnelLeaves', 'On leaves', 0, 1, 0.01],
    ]],
    ['Ambient occlusion', [
      ['aoStrength', 'Strength (0 is off)', 0, 4, 0.05],
      ['aoRadius', 'Radius (m)', 0.1, 4, 0.05],
      ['aoSunlit', 'In sunlight', 0, 1, 0.01],
    ]],
  ]],
  ['Lens', [
    ['Sun flare', [
      ['flareIntensity', 'Sun intensity', 0, 3, 0.01],
      ['flareGhostIntensity', 'Ghost intensity', 0, 8, 0.01],
      ['flareScale', 'Scale', 0, 3, 0.01],
      // On the HDRI, so a match holds when the sky turns. The sunlight has its own pair.
      ['flareSkyElevation', 'Elevation', -5, 89, 0.1],
      ['flareSkyAzimuth', 'Azimuth', -180, 180, 0.1],
    ]],
    ['Truck lamp flares', [
      ['lampFlares', 'Strength', 0, 3, 0.01],
      ['lampSize', 'Size', 0.2, 4, 0.01],
      ['lampHead', 'Headlights', 0, 3, 0.01],
      ['lampRoof', 'Roof lamps', 0, 3, 0.01],
      ['lampBar', 'Bumper bar', 0, 3, 0.01],
      ['lampBrake', 'Brake lights', 0, 3, 0.01],
      ['lampCore', 'Core', 0, 15, 0.1],
      ['lampHalo', 'Halo', 0, 3, 0.01],
      ['lampStar', 'Star', 0, 4, 0.01],
      ['lampStreak', 'Streak', 0, 4, 0.01],
      ['lampStreakWidth', 'Streak length', 1, 10, 0.1],
      ['lampColor', 'Color'],
      ['lampStreakColor', 'Streak color'],
      ['lampBrakeColor', 'Brake light color'],
    ]],
    ['Lens dirt', [
      ['lensDirt', 'Strength', 0, 4, 0.01],
      ['lensDirtThreshold', 'Threshold', 0.1, 12, 0.1],
      ['lensDirtTint', 'Tint'],
    ]],
    ['Vignette', [
      ['vignette', 'Strength', 0, 1, 0.01],
      ['vignetteInner', 'Inner edge', 0, 1, 0.01],
      ['vignetteOuter', 'Outer edge', 0.05, 1.2, 0.01],
    ]],
    ['Chromatic aberration', [
      ['aberration', 'Strength', 0, 1, 0.01],
      ['aberrationScale', 'Scale', 0, 2, 0.01],
    ]],
    // Focus height runs from 0 at the bottom of the screen to 1 at the top.
    ['Tilt shift', [
      ['tiltStrength', 'Blur (0 is off)', 0, 2, 0.01],
      ['tiltFocus', 'Focus height', 0, 1, 0.01],
      ['tiltBand', 'Sharp band', 0, 0.5, 0.01],
      ['tiltFalloff', 'Falloff', 0.02, 1, 0.01],
    ]],
  ]],
]

// The world and its light.
const ENV = [
  ['Light', [
    ['Sun', [
      ['sunColor', 'Color'],
      ['sunIntensity', 'Intensity', 0, 8, 0.05],
      ['sunElevation', 'Elevation', 5, 89, 0.5],
      ['sunAzimuth', 'Azimuth', -180, 180, 1],
      ['sunShadowOpacity', 'Shadow opacity', 0, 1, 0.01],
    ]],
    ['Ambient', [
      ['hemiIntensity', 'Intensity', 0, 4, 0.05],
      ['skyColor', 'Sky color'],
      ['groundColor', 'Ground color'],
      ['seaGroundColor', 'Ground color at sea'],
    ]],
  ]],
  ['Sky and air', [
    ['Sky', [
      ['hdriBrightness', 'HDRI brightness', 0, 8, 0.01],
      ['hdriRotation', 'HDRI rotation', -180, 180, 1],
      ['background', 'Background color'],
      ['vistaRotation', 'Mountain rotation', -180, 180, 1],
    ]],
    ['Fog', [
      ['fogColor', 'Color'],
      ['fogOpacity', 'Opacity', 0, 1, 0.01],
      ['fogNear', 'Start', 0, 400, 1],
      ['fogFar', 'End', 10, 600, 1],
      ['seaHorizonHaze', 'Sea horizon haze', 0, 1, 0.01],
    ]],
    ['Jungle dust', [
      ['dustMotes', 'Motes (0 is off)', 0, 3, 0.05],
      ['dustClouds', 'Clouds (0 is off)', 0, 3, 0.05],
    ]],
  ]],
  // From the beach outward.
  ['Ocean', [
    ['Foam', [
      ['waterFoam', 'Color'],
      ['waterFoamAmount', 'Strength', 0, 1, 0.01],
      ['waterFoamWidth', 'Width', 0.1, 3, 0.05, ' m'],
    ]],
    ['Shallows and lagoon', [
      ['waterShallow', 'Shallows color'],
      ['waterShallowWidth', 'Shallows width', 2, 100, 1, ' m'],
      ['waterSandCover', 'Shallows opacity', 0, 1, 0.01],
      ['waterLagoon', 'Lagoon color'],
      ['waterLagoonWidth', 'Lagoon width', 2, 130, 1, ' m'],
      ['waterReef', 'Reef color'],
      ['waterReefAmount', 'Reef strength', 0, 1, 0.01],
    ]],
    ['Open and deep water', [
      ['waterColor', 'Open water color'],
      ['waterDeep', 'Deep water color'],
      ['waterDeepStart', 'Deep starts at', 0, 100, 1, ' m'],
      ['waterDeepFade', 'Deep fade', 2, 100, 1, ' m'],
    ]],
    ['Reflections', [
      ['waterReflection', 'Reflection'],
      ['waterDeepReflection', 'Deep reflection'],
      ['waterGlitter', 'Sun glitter', 0, 3, 0.01],
    ]],
    ['Waves', [
      // Past about 2 the parked boats show their undersides.
      ['waterWaveHeight', 'Height', 0, 3, 0.05],
      ['waterWaveContrast', 'Contrast', 0, 3, 0.05],
    ]],
  ]],
  ['Plants', [
    ['Foliage', [
      ['palmBrightness', 'Brightness', 0.25, 2.5, 0.01],
      ['foliageHue', 'Hue', -180, 180, 1],
      ['foliageGloss', 'Glossiness', 0, 1, 0.01],
      ['foliageMetallic', 'Metallic', 0, 1, 0.01],
      ['wind', 'Wind sway', 0, 3, 0.05],
    ]],
    ['Grass', [
      ['grassBrightness', 'Brightness', 0.25, 2.5, 0.01],
      ['grassHue', 'Hue', -180, 180, 1],
    ]],
  ]],
  ['Cliffs', [
    ['', [
      ['cliffRock', 'Rocky cliffs', true],
    ]],
  ]],
  ['Objects', [
    ['', [
      ['nitroLight', 'Nitro light (0 is off)', 0, 4, 0.05],
      ['popLight', 'Exhaust pop light (0 is off)', 0, 4, 0.05],
      ['carBrightness', 'Car brightness', 0.25, 2.5, 0.01],
      ['cruiseShipBrightness', 'Cruise ship brightness', 0, 3, 0.01],
      ['woodBrightness', 'Wood brightness', 0.25, 2.5, 0.01],
      ['woodSaturation', 'Wood saturation', 0, 2.5, 0.01],
    ]],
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

// One labelled control bound to settings[key]. range: [options], [true] for a checkbox, [] for a
// color, or [min, max, step, unit] for a slider. sync() shows a value changed elsewhere.
export function makeRow(settings, key, label, range, changed) {
  const row = document.createElement('label')
  row.className = 'tuner-row'
  row.innerHTML = `<span class="tuner-label">${label}</span>`
  const [min, max, step, unit = ''] = range
  let input
  let sync = () => { input.value = settings[key] }
  if (Array.isArray(min)) {
    input = document.createElement('select')
    for (const option of min) input.add(new Option(option, option))
    input.addEventListener('change', () => { settings[key] = input.value; changed() })
    row.append(input)
  } else if (min === true) {
    input = document.createElement('input')
    input.type = 'checkbox'
    input.addEventListener('change', () => { settings[key] = input.checked; changed() })
    sync = () => { input.checked = settings[key] }
    row.append(input)
  } else if (range.length === 0) {
    input = document.createElement('input')
    input.type = 'color'
    input.addEventListener('input', () => { settings[key] = input.value; changed() })
    row.append(input)
  } else {
    input = document.createElement('input')
    input.type = 'range'
    Object.assign(input, { min, max, step })
    const readout = document.createElement('span')
    readout.className = 'tuner-value'
    const show = () => { readout.textContent = Number(settings[key]).toFixed(decimals(step)) + unit }
    input.addEventListener('input', () => {
      settings[key] = Number(input.value)
      show()
      changed()
    })
    sync = () => {
      input.value = settings[key]
      show()
    }
    row.append(input, readout)
  }
  sync()
  return { row, sync }
}

// A folding group under a yellow headline. addRow(key, label, range) makes and returns one row element.
export function makeGroup([title, sections], addRow) {
  const group = document.createElement('details')
  group.className = 'tuner-group'
  group.open = true
  group.innerHTML = `<summary>${title}</summary>`
  for (const [name, fields] of sections) {
    const section = document.createElement('div')
    section.className = 'tuner-section'
    if (name) section.innerHTML = `<div class="tuner-sub">${name}</div>`
    for (const [key, label, ...range] of fields) section.append(addRow(key, label, range))
    group.append(section)
  }
  return group
}

// Hidden look-dev panel on P. Tweaks persist in localStorage until reset.
// onClose runs when the panel closes. While keepOpen() is true, P only stows it: out of sight, nothing
// reset. onStow(stowed) reports that.
export function createTuner(onChange, { onClose, keepOpen, onStow } = {}) {
  const settings = load()
  const syncs = []

  const root = document.createElement('div')
  root.className = 'tuner'
  root.hidden = true
  root.innerHTML = '<div class="tuner-head"><span>DEV MODE</span><span class="tuner-key">P to close</span></div><div class="tuner-tabs"></div>'
  const changed = () => {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(settings))
    onChange(settings)
  }

  const sync = () => { for (const update of syncs) update() }

  // Copy and reset cover every setting, whichever tab they are pressed on.
  function makeActions() {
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
    reset.textContent = 'RESET ALL'
    reset.addEventListener('click', () => {
      Object.assign(settings, LOOK)
      localStorage.removeItem(STORAGE_KEY)
      sync()
      onChange(settings)
    })
    actions.append(copy, reset)
    return actions
  }

  function makePage(groups) {
    const page = document.createElement('div')
    page.className = 'tuner-page'
    const body = document.createElement('div')
    body.className = 'tuner-body'
    for (const group of groups) {
      body.append(makeGroup(group, (key, label, range) => {
        const made = range[0] === 'curves'
          ? createCurveEditor(settings, changed)
          : makeRow(settings, key, label, range, changed)
        syncs.push(made.sync)
        return made.row
      }))
    }
    page.append(body, makeActions())
    // A focused slider would also eat the arrow keys used for steering.
    page.addEventListener('change', (event) => event.target.blur())
    return page
  }

  document.body.append(root)

  const tabs = []
  const select = (tab) => {
    for (const other of tabs) {
      other.page.hidden = other !== tab
      other.button.classList.toggle('is-on', other === tab)
    }
    tab.onSelect?.()
  }
  function addTab(label, tabPage, onSelect) {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = label
    const tab = { button, page: tabPage, onSelect }
    button.addEventListener('click', () => {
      button.blur()
      select(tab)
    })
    root.querySelector('.tuner-tabs').append(button)
    if (tabPage.parentNode !== root) root.append(tabPage)
    tabPage.hidden = tabs.length > 0
    button.classList.toggle('is-on', tabs.length === 0)
    tabs.push(tab)
  }
  addTab('POST', makePage(POST))
  addTab('ENV', makePage(ENV))

  function setOpen(open) {
    root.hidden = !open
    root.classList.remove('is-stowed')
    // Opens on the last tab added: Photomode, which freezes the race at once. The others are one click away.
    select(open ? tabs.at(-1) : tabs[0])
    if (!open) onClose?.()
    else if (document.pointerLockElement) document.exitPointerLock()
  }

  function toggleStowed() {
    onStow?.(root.classList.toggle('is-stowed'))
  }

  window.addEventListener('keydown', (event) => {
    if (event.code !== 'KeyP' || event.repeat) return
    if (!root.hidden && keepOpen?.()) toggleStowed()
    else setOpen(root.hidden)
  })

  return {
    settings,
    addTab,
    close: () => setOpen(false),
    toggleStowed,
    setHint(text) { root.querySelector('.tuner-key').textContent = text },
  }
}

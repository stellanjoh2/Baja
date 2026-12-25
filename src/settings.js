// The player's settings: what exists, the defaults, saving, and telling the game when one changes.
// The settings screen in hud.js is built from SECTIONS, so a setting added here shows up there by itself.
// What each one does is wired in src/game/applySettings.js. See docs/ui-guide.md, Settings.

import { TRACKS } from './tracks.js'

const STORAGE_KEY = 'bounce-club-settings-v4'
// Every save holds all settings, old defaults included, so a changed default leaves the older saves behind.
// Newest first, with what is not taken from each: the speedometer was on until v3, Show HUD off in v1,
// and the radio started on another song until v4.
const OLD_SAVES = [
  ['bounce-club-settings-v3', ['track']],
  ['bounce-club-settings-v2', ['hudSpeed', 'track']],
  ['bounce-club-settings-v1', ['hudSpeed', 'hud', 'track']],
]

// type: 'toggle' (on/off), 'slider' (min, max, step, unit) or 'choice' (options: [value, label]).
// Sliders in % are stored as 0..100. needs: a toggle that has to be on for this one to matter (shown dimmed).
export const SECTIONS = [
  {
    id: 'video',
    label: 'Video',
    items: [
      { key: 'renderScale', label: 'Render resolution', type: 'slider', min: 50, max: 100, step: 5, unit: '%', default: 100,
        hint: 'Lower is faster and softer' },
      { key: 'shadows', label: 'Shadows', type: 'toggle', default: true },
      { key: 'shadowQuality', label: 'Shadow detail', type: 'choice', default: 'high', needs: 'shadows',
        options: [['low', 'Low'], ['medium', 'Medium'], ['high', 'High']] },
      { key: 'brightness', label: 'Brightness', type: 'slider', min: 50, max: 150, step: 5, unit: '%', default: 100 },
      { key: 'colour', label: 'Colour', type: 'slider', min: 0, max: 150, step: 5, unit: '%', default: 100 },
      { key: 'showFps', label: 'Show FPS', type: 'toggle', default: false,
        hint: 'Frame rate, renderer and resolution. Also ?fps in the address' },
    ],
  },
  {
    id: 'effects',
    label: 'Effects',
    items: [
      { key: 'bloom', label: 'Bloom', type: 'toggle', default: true },
      { key: 'ambientOcclusion', label: 'Ambient occlusion', type: 'toggle', default: true },
      { key: 'reflections', label: 'Puddle reflections', type: 'toggle', default: true,
        hint: 'Trucks and palms mirrored in the wet road by the sea. Off shows only the sky' },
      { key: 'sunFlare', label: 'Sun flare', type: 'toggle', default: true },
      { key: 'lensDirt', label: 'Lens dirt', type: 'toggle', default: true },
      { key: 'tiltShift', label: 'Tilt-shift blur', type: 'toggle', default: true },
      { key: 'vignette', label: 'Vignette', type: 'toggle', default: true },
      { key: 'aberration', label: 'Chromatic aberration', type: 'toggle', default: true },
      { key: 'nitroBlur', label: 'Nitro blur', type: 'toggle', default: true },
      { key: 'nitroPortal', label: 'Nitro reward burst', type: 'toggle', default: true },
      { key: 'haze', label: 'Distance haze', type: 'toggle', default: true },
      { key: 'wind', label: 'Swaying plants', type: 'toggle', default: true },
    ],
  },
  {
    id: 'sound',
    label: 'Sound',
    items: [
      { key: 'sound', label: 'Sound', type: 'toggle', default: true },
      { key: 'masterVolume', label: 'Master volume', type: 'slider', min: 0, max: 100, step: 5, unit: '%', default: 100, needs: 'sound',
        hint: "Everything except friends' voices" },
      { key: 'music', label: 'Music', type: 'toggle', default: true },
      { key: 'musicVolume', label: 'Music volume', type: 'slider', min: 0, max: 100, step: 5, unit: '%', default: 100, needs: 'music' },
      { key: 'track', label: 'Radio', type: 'choice', default: TRACKS[0].id, needs: 'music',
        options: TRACKS.map(({ id, name }) => [id, name]), hint: 'Also Q, or left on the D-pad, while driving' },
      { key: 'engineVolume', label: 'Engines', type: 'slider', min: 0, max: 100, step: 5, unit: '%', default: 100, needs: 'sound' },
      { key: 'sfxVolume', label: 'Effects', type: 'slider', min: 0, max: 100, step: 5, unit: '%', default: 100, needs: 'sound',
        hint: 'Bumps, landings, nitro, gravel, start lights' },
      { key: 'worldVolume', label: 'World', type: 'slider', min: 0, max: 100, step: 5, unit: '%', default: 100, needs: 'sound',
        hint: 'Crowd, wind, helicopter, seagulls' },
      { key: 'voiceVolume', label: 'Voice', type: 'slider', min: 0, max: 100, step: 5, unit: '%', default: 100, needs: 'sound',
        hint: "Friends' microphones, and what the rivals say" },
      { key: 'rivalVoices', label: 'Rival voices', type: 'toggle', default: true, needs: 'sound',
        hint: 'What the rivals and Buzz say, with their pictures and speech bubbles' },
      { key: 'uiSounds', label: 'Interface sounds', type: 'toggle', default: true, needs: 'sound',
        hint: 'Menus, race messages, the race order and results' },
    ],
  },
  {
    id: 'hud',
    label: 'HUD',
    items: [
      { key: 'hud', label: 'Show HUD', type: 'toggle', default: true, hint: 'Also H while racing' },
      { key: 'uiMotion', label: 'Interface animations', type: 'toggle', default: true,
        hint: 'Screen wipes, pop-ins and HUD movement' },
      { key: 'touchControls', label: 'Touch controls', type: 'choice', default: 'auto',
        options: [['auto', 'Auto'], ['on', 'On'], ['off', 'Off']], hint: 'Auto shows them on touch screens' },
      { key: 'rumble', label: 'Controller vibration', type: 'slider', min: 0, max: 100, step: 5, unit: '%', default: 100,
        hint: 'Hits, landings, nitro and loose ground' },
      { key: 'hudScale', label: 'HUD size', type: 'slider', min: 70, max: 150, step: 5, unit: '%', default: 100 },
      { key: 'units', label: 'Speed in', type: 'choice', default: 'kmh', options: [['kmh', 'km/h'], ['mph', 'mph']] },
      { key: 'hudPosition', label: 'Position', type: 'toggle', default: true },
      { key: 'hudTimes', label: 'Race and lap time', type: 'toggle', default: true },
      { key: 'hudBest', label: 'Best lap', type: 'toggle', default: true },
      { key: 'hudMinimap', label: 'Minimap', type: 'toggle', default: true },
      { key: 'hudSpeed', label: 'Speedometer', type: 'toggle', default: false },
      { key: 'hudHealth', label: 'Health bar', type: 'toggle', default: true },
      { key: 'hudNitro', label: 'Nitro bar', type: 'toggle', default: true },
      { key: 'hudLights', label: 'Start lights', type: 'toggle', default: true },
      { key: 'hudCallouts', label: 'Callouts', type: 'toggle', default: true },
      { key: 'hudStatus', label: 'Status line', type: 'toggle', default: true, hint: 'Messages such as a reset' },
    ],
  },
  {
    id: 'camera',
    label: 'Camera',
    items: [
      { key: 'camera', label: 'Starting camera', type: 'choice', default: 'high',
        options: [['high', 'Chase'], ['close', 'Close'], ['fps', 'Driver'], ['top', 'Top']] },
      { key: 'fov', label: 'Field of view', type: 'slider', min: -10, max: 20, step: 1, unit: '°', default: 0,
        hint: 'Added to the camera\u2019s own' },
      { key: 'reducedMotion', label: 'Reduced camera motion', type: 'toggle', default: false,
        hint: 'Halves sway, tilt, zoom and shake while driving. Helps with motion sickness' },
      { key: 'shake', label: 'Camera shake', type: 'slider', min: 0, max: 100, step: 5, unit: '%', default: 100 },
      { key: 'crashCam', label: 'Slow-motion crash shots', type: 'toggle', default: true },
      { key: 'intro', label: 'Race intro flight', type: 'toggle', default: true },
    ],
  },
]

const DEFAULTS = Object.fromEntries(SECTIONS.flatMap((s) => s.items.map((i) => [i.key, i.default])))
const ITEMS = Object.fromEntries(SECTIONS.flatMap((s) => s.items.map((i) => [i.key, i])))

function valid(item, value) {
  if (item.type === 'toggle') return typeof value === 'boolean'
  if (item.type === 'slider') return Number.isFinite(value) && value >= item.min && value <= item.max
  return item.options.some(([v]) => v === value)
}

function load() {
  const out = { ...DEFAULTS }
  try {
    let saved = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? 'null')
    for (const [key, dropped] of OLD_SAVES) {
      if (saved) break
      saved = JSON.parse(localStorage.getItem(key) ?? 'null')
      if (saved) for (const name of dropped) delete saved[name]
    }
    if (saved) for (const [key, value] of Object.entries(saved)) if (ITEMS[key] && valid(ITEMS[key], value)) out[key] = value
  } catch {}
  return out
}

// Read freely. Change only through setSetting, so it is saved and everyone hears about it.
export const settings = load()

const listeners = new Set()

// fn(key, value) on every change, and fn(null) once for all of them on resetSettings.
export function onSettings(fn) {
  listeners.add(fn)
  return () => listeners.delete(fn)
}

function save() {
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify(settings)) } catch {}
}

export function setSetting(key, value) {
  const item = ITEMS[key]
  if (!item || !valid(item, value) || settings[key] === value) return
  settings[key] = value
  save()
  for (const fn of listeners) fn(key, value)
}

// Everything in one section back to its default, or every section with no id.
export function resetSettings(sectionId = null) {
  for (const section of SECTIONS) {
    if (sectionId && section.id !== sectionId) continue
    for (const item of section.items) settings[item.key] = item.default
  }
  save()
  for (const fn of listeners) fn(null)
}

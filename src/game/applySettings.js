// What the player's settings (src/settings.js) do to the game: the look, shadows, resolution, sound and
// the starting camera. The HUD applies its own (hud.js); the cameras read camera shake, reduced
// camera motion and crash shots straight from settings; main.js adds the field of view and drops the nitro blur.
import { setVolume } from '../slowmoAudio.js'
import { onSettings, settings } from '../settings.js'
import { game, PLAY_CAMS } from './state.js'

// Settings that change the look, which applyLook folds in through playerLook.
const LOOK_KEYS = new Set([
  'brightness', 'colour', 'bloom', 'ambientOcclusion', 'sunFlare', 'lensDirt', 'tiltShift', 'vignette',
  'aberration', 'haze', 'wind',
])
const SOUND_KEYS = new Set(['sound', 'masterVolume', 'music', 'musicVolume', 'track', 'engineVolume', 'sfxVolume', 'worldVolume'])
const SHADOW_SIZE = { low: 1024, medium: 2048, high: 2560 }

// The tuner's look with the player's settings on top. An effect switched off is set to the value that
// turns it off in grade.js (which then leaves its pass out) or in the sky.
export function playerLook(s) {
  return {
    ...s,
    exposure: s.exposure * (settings.brightness / 100),
    saturation: s.saturation * (settings.colour / 100),
    bloomStrength: settings.bloom ? s.bloomStrength : 0,
    aoStrength: settings.ambientOcclusion ? s.aoStrength : 0,
    flareIntensity: settings.sunFlare ? s.flareIntensity : 0,
    flareGhostIntensity: settings.sunFlare ? s.flareGhostIntensity : 0,
    lensDirt: settings.lensDirt ? s.lensDirt : 0,
    tiltStrength: settings.tiltShift ? s.tiltStrength : 0,
    vignette: settings.vignette ? s.vignette : 0,
    aberration: settings.aberration ? s.aberration : 0,
    fogOpacity: settings.haze ? s.fogOpacity : 0,
    wind: settings.wind ? s.wind : 0,
  }
}

// The PLAY_CAMS index the Starting camera setting asks for.
function startCam() {
  return Math.max(0, PLAY_CAMS.indexOf(settings.camera))
}

// ?fps in the address shows the counter whatever the setting says.
const FPS_IN_URL = new URLSearchParams(location.search).has('fps')

export function connectSettings({ sun, juice, refreshLook, fitView, debug }) {
  function apply(key) {
    const all = key == null
    if (all || LOOK_KEYS.has(key)) refreshLook()
    if (all || key === 'shadows' || key === 'shadowQuality') {
      // Both rebuild the lit materials' shaders once, so the switch can hitch for a moment.
      sun.castShadow = settings.shadows
      const size = SHADOW_SIZE[settings.shadowQuality] ?? 2560
      sun.shadow.mapSize.set(size, size)
    }
    if (all || key === 'renderScale') fitView()
    if (all || SOUND_KEYS.has(key)) {
      setVolume({ master: settings.sound ? settings.masterVolume / 100 : 0, world: settings.worldVolume / 100 })
      juice.setVolumes({
        engine: settings.engineVolume / 100,
        sfx: settings.sfxVolume / 100,
        music: settings.musicVolume / 100,
        world: settings.worldVolume / 100,
      })
      juice.setMuted(!settings.sound)
      juice.setTrack(settings.track)
      // Only on a change: turning music on starts it, and that should not happen on every volume nudge.
      if (juice.isMusicOn() !== settings.music) juice.setMusicOn(settings.music)
    }
    if (all || key === 'showFps') debug.setStats(settings.showFps || FPS_IN_URL)
    if (all || key === 'camera') {
      game.playCam = startCam()
      game.cameraSnap = true
    }
  }
  apply(null)
  onSettings(apply)
}

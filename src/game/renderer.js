// The renderer, its size, and the three.js Inspector.
import * as THREE from 'three/webgpu'
import { startTextures } from '../loaders.js'
import { settings } from '../settings.js'
import { actions } from './input.js'
import { game } from './state.js'

// Some phones have WebGPU but stall or lose it while loading. The game then notes that here and starts over on
// WebGL2, and stays on it for a week before it tries WebGPU again. ?webgl in the address does the same for one visit.
const PLAIN_KEY = 'bounce-club-webgl-until'
const PLAIN_FOR = 7 * 24 * 3600 * 1000

function wantsWebGL() {
  if (new URLSearchParams(location.search).has('webgl')) return true
  try { return Number(localStorage.getItem(PLAIN_KEY)) > Date.now() } catch { return false }
}

// Starts over on WebGL2. False if that is what already runs, or it can't be noted for the next start.
export function fallBackToWebGL(renderer) {
  if (!renderer.backend.isWebGPUBackend) return false
  try { localStorage.setItem(PLAIN_KEY, String(Date.now() + PLAIN_FOR)) } catch { return false }
  location.reload()
  return true
}

export async function createRenderer() {
  const renderer = new THREE.WebGPURenderer({ antialias: true, forceWebGL: wantsWebGL() })
  // Settles only if the graphics card drops the game.
  const lost = new Promise((resolve) => {
    const report = renderer.onDeviceLost
    renderer.onDeviceLost = (info) => {
      report.call(renderer, info)
      resolve(info)
    }
  })
  const MAX_RENDER_WIDTH = 1920
  const MAX_RENDER_HEIGHT = 1080
  const fitRenderer = () => {
    // Photo mode can crop the view to a picture format, and renders larger for the frame it saves.
    const { w, h } = game.photo?.frame() ?? { w: innerWidth, h: innerHeight }
    // Render resolution in the settings scales the game's own; photo mode keeps its full size.
    const scale = settings.renderScale / 100
    renderer.setPixelRatio(game.photo?.pixelRatio(w, h) ?? Math.min(devicePixelRatio, 2, MAX_RENDER_WIDTH / w, MAX_RENDER_HEIGHT / h) * scale)
    renderer.setSize(w, h)
    renderer.domElement.style.margin = `${(innerHeight - h) / 2}px 0 0 ${(innerWidth - w) / 2}px`
  }
  fitRenderer()
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.shadowMap.enabled = true
  document.body.prepend(renderer.domElement)
  await renderer.init()
  // Dev only: ?tex=256 in the address tries the game with smaller textures (textureCap.js).
  if (import.meta.env.DEV) {
    const cap = Number(new URLSearchParams(location.search).get('tex'))
    if (cap >= 4) (await import('./textureCap.js')).capTextures(renderer, cap)
  }
  startTextures(renderer)
  const backend = renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2'

  // F5, dev only: the three.js Inspector (live fps, CPU and GPU time per pass, draw calls,
  // memory, frame timeline). Loaded on first use. Hidden, it is detached from the renderer
  // and GPU timestamps are off, so it costs nothing while you are not looking at it.
  if (import.meta.env.DEV) {
    const idle = renderer.inspector
    let inspector = null
    let loading = false
    actions.toggleInspector = async () => {
      // The first load can take a few seconds; extra presses meanwhile would toggle it straight back off.
      if (loading) return
      if (!inspector) {
        loading = true
        try {
          const { Inspector } = await import('three/addons/inspector/Inspector.js')
          inspector = new Inspector()
        } finally {
          loading = false
        }
      }
      if (renderer.inspector !== inspector) {
        renderer.inspector = inspector
        inspector.setVisible(true)
      } else {
        inspector.setVisible(false)
        renderer.inspector = idle
        renderer.backend.trackTimestamp = false
      }
    }
  }

  return { renderer, backend, fitRenderer, lost }
}

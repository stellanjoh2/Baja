// The loading screen: the logo, and a bar with the current step, until the first frame.

const loadingEl = document.getElementById('loading')
const stageEl = loadingEl?.querySelector('.load-stage')
const pctEl = loadingEl?.querySelector('.load-pct')
const fillEl = loadingEl?.querySelector('.load-fill')

// How far along each step in main.js starts. Files load alongside the first steps and can push the
// bar further on their own, up to FILES_SHARE. The bar never moves back.
const STEPS = {
  'Starting physics': 0.04,
  'Loading sky': 0.12,
  'Loading truck': 0.26,
  'Building track': 0.42,
  'Placing crowd': 0.55,
  'Planting': 0.64,
  'Loading props': 0.72,
  'Compiling shaders': 0.88,
}
const FILES_SHARE = 0.8

let stage = 'Loading'
let shown = 0

function setBar(value) {
  shown = Math.max(shown, Math.min(1, value))
  if (fillEl) fillEl.style.transform = `translateX(${(shown - 1) * 100}%)`
  if (pctEl) pctEl.textContent = `${Math.round(shown * 100)}%`
}

export function showLoading(next) {
  if (next) stage = next
  if (stageEl) stageEl.textContent = stage
  if (next in STEPS) setBar(STEPS[next])
}

export function showProgress(done, total) {
  if (total > 0) setBar((done / total) * FILES_SHARE)
}

// share: 0 to 1 of the shaders built.
export function showCompiled(share) {
  const from = STEPS['Compiling shaders']
  setBar(from + (0.99 - from) * share)
}

// The bar finishes filling, then the screen plays its way out (index.html, is-done). 'bounce:ready' on
// window tells the interface to play the menu in underneath.
export function hideLoading() {
  if (!loadingEl) return
  setBar(1)
  loadingEl.style.pointerEvents = 'none'
  const calm = matchMedia('(prefers-reduced-motion: reduce)').matches
  setTimeout(() => {
    loadingEl.classList.add('is-done')
    window.dispatchEvent(new Event('bounce:ready'))
    setTimeout(() => loadingEl.remove(), calm ? 0 : 800)
  }, calm ? 0 : 380)
}

export function showLoadError(error) {
  if (loadingEl?.isConnected) {
    loadingEl.classList.add('is-error')
    if (stageEl) stageEl.textContent = error.stack || error.message
  }
  console.error(error)
}

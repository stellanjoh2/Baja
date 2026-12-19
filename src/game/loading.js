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

export function hideLoading() {
  if (!loadingEl) return
  setBar(1)
  loadingEl.classList.add('is-done')
  loadingEl.style.pointerEvents = 'none'
  setTimeout(() => loadingEl.remove(), 400)
}

export function showLoadError(error) {
  if (loadingEl?.isConnected) {
    loadingEl.classList.add('is-error')
    if (stageEl) stageEl.textContent = error.stack || error.message
  }
  console.error(error)
}

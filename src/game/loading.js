// The loading text over the page until the first frame.

const loadingEl = document.getElementById('loading')
let loadingStage = 'Loading'
let loadingFiles = ''

export function showLoading(stage) {
  if (stage) loadingStage = stage
  if (loadingEl) loadingEl.textContent = `${loadingStage}…${loadingFiles}`
}

export function showProgress(done, total) {
  loadingFiles = done < total ? `  ${done}/${total}` : ''
  showLoading()
}

export function hideLoading() {
  loadingEl?.remove()
}

export function showLoadError(error) {
  if (loadingEl?.isConnected) loadingEl.textContent = error.stack || error.message
  console.error(error)
}

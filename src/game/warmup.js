// Builds every shader the game needs behind the loading screen, so no frame stalls on one later.
//
// The scene is drawn into the look's own target (grade.js), not the canvas: its pipelines differ in
// format and in the tone mapping baked into each shader, so compiling for the canvas built pipelines
// that were never used, and the first frames then built the real ones while the menu faded in.
// Objects out of the loading camera's view are included too, or they compiled mid-race when first seen.
//
// Some phones never finish: a pipeline that never comes back, or a graphics card that drops the game. So it
// gives up when nothing has been built for STALLED seconds, and returns false for main.js to deal with.
const STALLED = 15
// The last wait only makes the first frames smoother, so the game goes on without it after this long (s).
const SETTLE = 5

const wait = (seconds) => new Promise((resolve) => setTimeout(resolve, seconds * 1000))

// lost: a promise that settles if the graphics card drops the game. onProgress: gets 0 to 1.
// more: draws anything else that needs its shaders built, after the first whole frame.
export async function warmPipelines({ renderer, scene, grade, lost, onProgress, more }) {
  const culled = []
  scene.traverse((o) => {
    if (o.frustumCulled && (o.isMesh || o.isLine || o.isPoints || o.isSprite)) {
      o.frustumCulled = false
      culled.push(o)
    }
  })
  let quiet = 0
  let watch = 0
  const stalled = new Promise((resolve) => {
    // Counted in ticks, not by the clock: building blocks the page for seconds, or it may be in the background.
    watch = setInterval(() => {
      if (!document.hidden && ++quiet >= STALLED) resolve(false)
    }, 1000)
  })
  const gone = lost.then(() => false)
  // The pass has no way to pass a progress callback on, so it is slipped in here.
  const compile = renderer.compileAsync
  renderer.compileAsync = (s, camera) => compile.call(renderer, s, camera, null, (event) => {
    quiet = 0
    onProgress(event.loaded / event.total)
  })
  try {
    const built = grade.scenePass.compileAsync(renderer).then(() => true)
    if (!(await Promise.race([built, stalled, gone]))) return false
    // One frame through the whole look builds the shadow and effect passes, with every shadow caster
    // in it; the wait lets the graphics card finish them before the loading screen goes.
    grade.render()
    more?.()
  } finally {
    clearInterval(watch)
    delete renderer.compileAsync
    for (const o of culled) o.frustumCulled = true
  }
  const settled = renderer.backend.device?.queue.onSubmittedWorkDone().then(() => true, () => true)
  return Promise.race([settled ?? true, wait(SETTLE).then(() => true), gone])
}

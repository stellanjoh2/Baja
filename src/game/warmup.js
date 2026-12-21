// Builds every shader the game needs behind the loading screen, so no frame stalls on one later.
//
// The scene is drawn into the look's own target (grade.js), not the canvas: its pipelines differ in
// format and in the tone mapping baked into each shader, so compiling for the canvas built pipelines
// that were never used, and the first frames then built the real ones while the menu faded in.
// Objects out of the loading camera's view are included too, or they compiled mid-race when first seen.
export async function warmPipelines({ renderer, scene, grade }) {
  const culled = []
  scene.traverse((o) => {
    if (o.frustumCulled && (o.isMesh || o.isLine || o.isPoints || o.isSprite)) {
      o.frustumCulled = false
      culled.push(o)
    }
  })
  try {
    await grade.scenePass.compileAsync(renderer)
    // One frame through the whole look builds the shadow and effect passes, with every shadow caster
    // in it; the wait lets the graphics card finish them before the loading screen goes.
    grade.render()
  } finally {
    for (const o of culled) o.frustumCulled = true
  }
  await renderer.backend.device?.queue.onSubmittedWorkDone()
}

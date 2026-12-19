// How much of the sun the last drawn frame leaves uncovered. Reads the scene's depth, so everything
// that was drawn counts: mountains, palms, trucks, the cockpit. See-through things (water, dust,
// clouds) write no depth and cover nothing.
import * as THREE from 'three/webgpu'
import { Fn, float, Loop, cos, sin, sqrt, texture, uniform, vec2, vec4 } from 'three/tsl'

const SAMPLES = 24
const RADIUS = 0.012 // of the screen height

export function createSunMeter(renderer, depthTexture) {
  const target = new THREE.RenderTarget(1, 1, { depthBuffer: false })
  const sun = uniform(new THREE.Vector2())
  const aspect = uniform(1)
  const depth = texture(depthTexture)
  const material = new THREE.NodeMaterial()
  material.fragmentNode = Fn(() => {
    const open = float(0).toVar()
    Loop(SAMPLES, ({ i }) => {
      const r = sqrt(float(i).add(0.5).div(SAMPLES)).mul(RADIUS)
      const a = float(i).mul(2.399963)
      // Off screen there is nothing to read, so the nearest edge answers for it.
      const at = sun.add(vec2(cos(a).div(aspect), sin(a)).mul(r)).clamp(0.002, 0.998)
      // Only bare sky keeps the cleared depth.
      open.addAssign(depth.sample(at).r.greaterThanEqual(1).select(1, 0))
    })
    return vec4(open.div(SAMPLES), 0, 0, 1)
  })()
  const quad = new THREE.QuadMesh(material)
  quad.name = 'SunMeter'

  let reading = false
  const meter = {
    open: 0,
    // Looks at the last frame, so `x` and `y` are where the sun was in it (-1 to 1). The answer comes
    // back from the GPU a frame or two later. One question at a time.
    measure(x, y, screenAspect) {
      if (reading) return
      reading = true
      sun.value.set(x * 0.5 + 0.5, 0.5 - y * 0.5)
      aspect.value = screenAspect
      const before = renderer.getRenderTarget()
      renderer.setRenderTarget(target)
      quad.render(renderer)
      renderer.setRenderTarget(before)
      renderer.readRenderTargetPixelsAsync(target, 0, 0, 1, 1)
        .then((pixel) => { meter.open = pixel[0] / 255 })
        .catch(() => {})
        .finally(() => { reading = false })
    },
  }
  return meter
}

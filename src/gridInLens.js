// The start grid mirrored in the lens of the helicopter's nose camera, for the one shot in the race intro that closes in on
// it (cameras/introLens.js): a preview of the view through that lens, which comes next. Everywhere else the lens
// mirrors only sky and sand (helicopter.js).
// A cheat. When the camera stops on us the grid is far off to its side, where a true mirror would show a sliver of it at
// the rim. So the picture is taken from the lens towards the grid, and laid round the direction the lens looks back at
// us in. It still follows the mirror's own angles, so the grid slides into the glass as the camera turns to us.
import * as THREE from 'three/webgpu'
import { dot, float, mix, reflectVector, smoothstep, texture, uniform, vec2, vec3 } from 'three/tsl'
import { glassView } from './cameras/introLens.js'

// Pixels across. The glass is about 370 across on a 1080p screen at its closest.
const SIZE = 512
// What the glass takes in from rim to rim, in degrees.
const FOV = 58
// The glass is a shallow dome: at its rim the mirrored direction is off by this much, as the tangent of half the angle.
const RIM = 0.53
// How much larger the middle is than the rim makes it: 1 is flat, less bulges more.
const BULGE = 0.4
// The rim goes darker, as thick glass does: to this share.
const RIM_DARK = 0.18
// A sheen of the sky over the picture, so it reads as glass: this much of what the lens mirrors otherwise.
const SHEEN = 0.14
// Its own grade: a little darker, more contrast round mid-grey, and colder, as shares of red, green and blue.
const EXPOSURE = 0.85
const CONTRAST = 1.1
const MID = 0.18
const COLD = [0.8, 0.97, 1.2]

const target = new THREE.RenderTarget(SIZE, SIZE, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture() })
target.texture.name = 'GridInLens'
const shown = uniform(0)
// The direction the glass looks back at us in, and what is right and up from there.
const axis = uniform(new THREE.Vector3(0, 0, 1))
const right = uniform(new THREE.Vector3(1, 0, 0))
const up = uniform(new THREE.Vector3(0, 1, 0))

// Lays the grid over `seen`, what the lens mirrors otherwise.
export function gridOver(seen) {
  const at = vec2(dot(reflectVector, right), dot(reflectVector, up)).div(dot(reflectVector, axis).add(1).max(0.05)).div(RIM)
  const out = at.length()
  const spot = at.mul(mix(float(BULGE), 1, out.mul(out).min(1.5)))
  const picture = texture(target.texture, vec2(spot.x, spot.y.negate()).mul(0.5).add(0.5).clamp(0.002, 0.998)).rgb
  const graded = picture.mul(EXPOSURE).sub(MID).mul(CONTRAST).add(MID).max(0).mul(vec3(...COLD))
  const glass = graded.mul(mix(1, RIM_DARK, smoothstep(0.5, 1.08, out))).add(seen.mul(SHEEN))
  return mix(seen, glass, smoothstep(1.05, 1.35, out).oneMinus().mul(shown))
}

export function createGridInLens({ renderer, scene, sun, heli }) {
  // The same kind of target as the scene's own pass (grade.js), so both share their shaders.
  target.samples = renderer.samples
  const eye = new THREE.PerspectiveCamera(FOV, 1, 0.3, 600)
  const view = glassView()
  axis.value.copy(view.axis)
  right.value.crossVectors(axis.value, THREE.Object3D.DEFAULT_UP).normalize()
  up.value.crossVectors(right.value, axis.value)

  function draw() {
    eye.position.copy(heli.gimbal.lens)
    eye.lookAt(view.grid)
    eye.updateMatrixWorld()
    const before = renderer.getRenderTarget()
    const { visible } = heli.root
    // The shadow map from the last frame will do; a second camera would have it drawn again.
    const { autoUpdate } = sun.shadow
    sun.shadow.autoUpdate = false
    heli.root.visible = false
    renderer.setRenderTarget(target)
    try {
      renderer.render(scene, eye)
    } finally {
      renderer.setRenderTarget(before)
      heli.root.visible = visible
      sun.shadow.autoUpdate = autoUpdate
    }
  }

  return {
    // Once a frame, before the scene is drawn. The trucks stand still on the grid, so one picture, taken on the cut to
    // the shot, does for all of it.
    update(on) {
      if (on && !shown.value) draw()
      shown.value = on ? 1 : 0
    },
    // Builds what the picture needs behind the loading screen.
    warm: draw,
  }
}

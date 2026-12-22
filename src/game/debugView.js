// Views over the picture: wireframe, then unlit (F4, dev), and the frame and triangle counter (F, Show FPS in the
// settings, or ?fps in the address, so a phone can show it too).
import * as THREE from 'three/webgpu'
import { color, vec4 } from 'three/tsl'
import { actions } from './input.js'

// `getCamera`, because the camera is made after this. `onView` runs after a switch.
export function createDebugView({ renderer, scene, getCamera, onView }) {
  // F4 steps through these.
  const VIEWS = ['normal', 'wireframe', 'unlit']
  let view = 'normal'
  // Wireframe: force every mesh through one wire material so density reads clearly.
  const wireMat = new THREE.MeshBasicNodeMaterial({ color: 0x44ffc4, fog: false, wireframe: true })
  // A fixed output, or three multiplies in each instance's tint: the ground-matched boulders came out blue.
  wireMat.outputNode = vec4(color(0x44ffc4), 1)
  const wireSaved = new Map()
  // Unlit: the game's own materials with lighting switched off, so only their color (and glow) is left.
  // Basic materials and the water have no lighting to switch off.
  const unlitSaved = new Map()
  function setUnlit(mat) {
    if (!mat || unlitSaved.has(mat) || !(mat.isMeshStandardMaterial || mat.isMeshStandardNodeMaterial)) return
    // A plain material has no `lights` of its own; three copies it over when it converts the material.
    unlitSaved.set(mat, { own: Object.hasOwn(mat, 'lights'), lights: mat.lights, outputNode: mat.outputNode })
    mat.lights = false
    // Occlusion marks and the far islands' haze, both of which belong to the finished picture.
    if (mat.outputNode) mat.outputNode = null
    mat.needsUpdate = true
  }
  function restoreLit() {
    for (const [mat, was] of unlitSaved) {
      if (was.own) mat.lights = was.lights
      else delete mat.lights
      if (was.outputNode) mat.outputNode = was.outputNode
      mat.needsUpdate = true
    }
    unlitSaved.clear()
  }
  const wireHud = document.createElement('div')
  wireHud.className = 'wire-hud'
  document.body.append(wireHud)
  function countWorldPolys(root) {
    let tris = 0
    let meshes = 0
    root.traverseVisible((obj) => {
      // Merged parts (mergeProp.js, truck.js) stay in the scene on no layer.
      if (!obj.isMesh || !obj.geometry || !obj.layers.test(getCamera().layers)) return
      const geo = obj.geometry
      const pos = geo.attributes.position
      if (!pos) return
      const verts = geo.index ? geo.index.count : pos.count
      const instances = obj.isInstancedMesh ? obj.count : 1
      tris += (verts / 3) * instances
      meshes++
    })
    return { tris: Math.round(tris), meshes }
  }
  // F: the same counter over the normal picture. The F4 views always show it.
  // Text updates twice a second: readable, and the scene walk stays off most frames.
  let statsOn = false
  let statsFrames = 0
  let statsSince = performance.now()
  let statsRate = ''
  function resetStats() {
    statsFrames = 0
    statsSince = performance.now()
    statsRate = '-- fps'
    wireHud.classList.toggle('is-on', statsOn || view !== 'normal')
    drawStats()
  }
  function refreshStats() {
    if (!statsOn && view === 'normal') return
    statsFrames++
    const span = performance.now() - statsSince
    if (span < 500) return
    statsRate = `${Math.round((statsFrames * 1000) / span)} fps · ${(span / statsFrames).toFixed(1)} ms`
    statsFrames = 0
    statsSince += span
    drawStats()
  }
  function drawStats() {
    if (!statsOn && view === 'normal') return
    const { tris, meshes } = countWorldPolys(scene)
    const draw = renderer.info.render.drawCalls
    const gl = renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2'
    const { width, height } = renderer.domElement
    wireHud.textContent = `${view === 'normal' ? '' : `${view.toUpperCase()}  F4\n`}${statsRate}\n${gl} · ${width}×${height} px\n${tris.toLocaleString()} tris · ${meshes} meshes · ${draw} draws`
  }
  actions.toggleStats = () => {
    statsOn = !statsOn
    resetStats()
  }
  function setStats(on) {
    if (statsOn === !!on) return
    statsOn = !!on
    resetStats()
  }
  actions.cycleDebugView = () => {
    view = VIEWS[(VIEWS.indexOf(view) + 1) % VIEWS.length]
    // Put the real materials back first, whichever view is next.
    for (const [obj, mat] of wireSaved) obj.material = mat
    wireSaved.clear()
    restoreLit()
    if (view === 'wireframe') {
      scene.traverse((obj) => {
        if (!obj.isMesh || wireSaved.has(obj)) return
        wireSaved.set(obj, obj.material)
        obj.material = wireMat
      })
    } else if (view === 'unlit') {
      scene.traverse((obj) => {
        if (obj.isMesh) [obj.material].flat().forEach(setUnlit)
      })
    }
    onView()
    resetStats()
  }

  return {
    refreshStats,
    setStats,
    // Wireframe or unlit: drawn straight to the screen, without fog, sky or post effects.
    get raw() {
      return view !== 'normal'
    },
  }
}

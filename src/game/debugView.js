// Views over the picture: wireframe (F4, dev) and the frame and triangle counter (F, Show FPS in the
// settings, or ?fps in the address, so a phone can show it too).
import * as THREE from 'three/webgpu'
import { color, vec4 } from 'three/tsl'
import { actions } from './input.js'

// `getCamera`, because the camera is made after this. `onWireframe` runs after a switch.
export function createDebugView({ renderer, scene, getCamera, onWireframe }) {
  // F4: force every mesh through one wire material so density reads clearly.
  let wireframeOn = false
  const wireMat = new THREE.MeshBasicNodeMaterial({ color: 0x44ffc4, fog: false, wireframe: true })
  // A fixed output, or three multiplies in each instance's tint: the ground-matched boulders came out blue.
  wireMat.outputNode = vec4(color(0x44ffc4), 1)
  const wireSaved = new Map()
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
  // F: the same counter over the normal picture. The wireframe view always shows it.
  // Text updates twice a second: readable, and the scene walk stays off most frames.
  let statsOn = false
  let statsFrames = 0
  let statsSince = performance.now()
  let statsRate = ''
  function resetStats() {
    statsFrames = 0
    statsSince = performance.now()
    statsRate = '-- fps'
    wireHud.classList.toggle('is-on', statsOn || wireframeOn)
    drawStats()
  }
  function refreshStats() {
    if (!statsOn && !wireframeOn) return
    statsFrames++
    const span = performance.now() - statsSince
    if (span < 500) return
    statsRate = `${Math.round((statsFrames * 1000) / span)} fps · ${(span / statsFrames).toFixed(1)} ms`
    statsFrames = 0
    statsSince += span
    drawStats()
  }
  function drawStats() {
    if (!statsOn && !wireframeOn) return
    const { tris, meshes } = countWorldPolys(scene)
    const draw = renderer.info.render.drawCalls
    const gl = renderer.backend.isWebGPUBackend ? 'WebGPU' : 'WebGL2'
    const { width, height } = renderer.domElement
    wireHud.textContent = `${wireframeOn ? 'WIREFRAME  F4\n' : ''}${statsRate}\n${gl} · ${width}×${height} px\n${tris.toLocaleString()} tris · ${meshes} meshes · ${draw} draws`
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
  actions.toggleWireframe = () => {
    wireframeOn = !wireframeOn
    if (wireframeOn) {
      scene.traverse((obj) => {
        if (!obj.isMesh || wireSaved.has(obj)) return
        wireSaved.set(obj, obj.material)
        obj.material = wireMat
      })
    } else {
      for (const [obj, mat] of wireSaved) obj.material = mat
      wireSaved.clear()
    }
    onWireframe()
    resetStats()
  }

  return {
    refreshStats,
    setStats,
    get wireframe() {
      return wireframeOn
    },
  }
}

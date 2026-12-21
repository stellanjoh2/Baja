import * as THREE from 'three/webgpu'

// Same axis colors as Orby's transform gizmo.
const AXIS_COLOR = { x: 0xff00c4, y: 0xc4ff00, z: 0x00c4ff }
const CLICK_PX = 14
// A handle grabs when the pointer is this close to it on screen, so thin arrows and rings are easy to hit.
const HANDLE_PX = 24
const ARROW_FROM = 0.1
const ARROW_TO = 0.82
const RING_RADIUS = 1.05
const RING_STEPS = 48

function wrapAngle(a) {
  return Math.atan2(Math.sin(a), Math.cos(a))
}

function formatPose(pose) {
  let line = `${pose.name}  x: ${pose.x.toFixed(2)}  y: ${pose.y.toFixed(2)}  z: ${pose.z.toFixed(2)}  yaw: ${pose.yaw.toFixed(3)}`
  if (Math.abs(pose.pitch) > 0.001 || Math.abs(pose.roll) > 0.001) {
    line += `  pitch: ${pose.pitch.toFixed(3)}  roll: ${pose.roll.toFixed(3)}`
  }
  if (pose.scale) line += `  scale: ${pose.scale.x.toFixed(2)} ${pose.scale.y.toFixed(2)} ${pose.scale.z.toFixed(2)}`
  return line
}

function poseScale(obj) {
  const s = obj.scale
  if (Math.abs(s.x - 1) < 0.01 && Math.abs(s.y - 1) < 0.01 && Math.abs(s.z - 1) < 0.01) return null
  return { x: s.x, y: s.y, z: s.z }
}

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text)
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    document.body.append(area)
    area.select()
    document.execCommand('copy')
    area.remove()
  }
}

// Dev-only grab tool. M pauses the race. A click selects, like Orby, and the gimbal moves it.
export function createPlacer(scene, camera, dom, onActive) {
  const raycaster = new THREE.Raycaster()
  const pointer = new THREE.Vector2()
  const plane = new THREE.Plane()
  const hit = new THREE.Vector3()
  const worldPos = new THREE.Vector3()
  const next = new THREE.Vector3()
  const forward = new THREE.Vector3()
  const right = new THREE.Vector3()
  const normal = new THREE.Vector3()
  const upAxis = new THREE.Vector3(0, 1, 0)
  const arm = new THREE.Vector3()
  const euler = new THREE.Euler(0, 0, 0, 'YXZ')
  const poseEuler = new THREE.Euler(0, 0, 0, 'YXZ')
  const spin = new THREE.Quaternion()
  const gimbalQuat = new THREE.Quaternion()
  const bounds = new THREE.Box3()
  const gimbal = new THREE.Group()
  gimbal.name = 'PlacerGimbal'
  gimbal.visible = false
  gimbal.frustumCulled = false
  const axisMat = {}
  for (const [name, color] of Object.entries(AXIS_COLOR)) {
    const mat = new THREE.MeshBasicMaterial({
      color,
      transparent: true,
      opacity: 0.55,
      depthTest: false,
      depthWrite: false,
      fog: false,
      toneMapped: false,
    })
    axisMat[name] = mat
    gimbal.add(gimbalArrow(name, mat), gimbalRing(name, mat))
  }
  scene.add(gimbal)

  let active = false
  let selected = null
  let dragging = false
  let gesture = null
  let gizmo = null
  let clickAt = null
  let clickObj = null
  let clickShift = false
  let lookYaw = 0
  let lookPitch = 0
  const touched = new Set()
  let rootsCache = []
  let rootsAt = 0

  const root = document.createElement('div')
  root.className = 'placer'
  root.hidden = true
  root.innerHTML = `
    <div class="placer-head"><span>PLACE</span><span class="placer-key">M close</span></div>
    <div class="placer-tools">
      <button class="btn" type="button" data-tool="grab">GRAB</button>
      <button class="btn" type="button" data-tool="rotate">ROTATE</button>
      <button class="btn" type="button" data-tool="move">MOVE</button>
    </div>
    <div class="placer-name">Click a yacht, house, tent, bridge, or island</div>
    <div class="placer-pose"></div>
    <div class="placer-help">G grabs on the ground, shift lifts. R turns with the rings. T slides on an arrow.
RESET TURN undoes rotation, RESET ALL puts it back.
Right-drag looks. WASD flies, QE up and down.
Copy the line and paste it back to save.</div>
    <div class="placer-tools">
      <button class="btn placer-reset-turn" type="button">RESET TURN</button>
      <button class="btn placer-reset-all" type="button">RESET ALL</button>
    </div>
    <button class="btn placer-copy" type="button">COPY</button>
  `
  const nameEl = root.querySelector('.placer-name')
  const poseEl = root.querySelector('.placer-pose')
  const copyBtn = root.querySelector('.placer-copy')
  const toolBtns = [...root.querySelectorAll('[data-tool]')]
  const resetTurnBtn = root.querySelector('.placer-reset-turn')
  const resetAllBtn = root.querySelector('.placer-reset-all')
  // Each object's pose when it was first selected, so a messed-up turn or move can be undone.
  const originals = new Map()
  let tool = 'grab'
  copyBtn.disabled = true
  resetTurnBtn.disabled = true
  resetAllBtn.disabled = true
  resetTurnBtn.addEventListener('click', () => {
    resetSelected(false)
    resetTurnBtn.blur()
  })
  resetAllBtn.addEventListener('click', () => {
    resetSelected(true)
    resetAllBtn.blur()
  })
  for (const btn of toolBtns) {
    btn.addEventListener('click', () => {
      setTool(btn.dataset.tool)
      btn.blur()
    })
  }
  setTool('grab')
  copyBtn.addEventListener('click', async () => {
    const text = payload()
    if (!text) return
    await copyText(text)
    copyBtn.textContent = 'COPIED'
    setTimeout(() => { copyBtn.textContent = 'COPY' }, 1200)
    copyBtn.blur()
  })
  document.body.append(root)

  function roots() {
    const now = performance.now()
    if (now - rootsAt < 500) return rootsCache
    rootsAt = now
    rootsCache = []
    scene.traverse((obj) => {
      if (obj.userData.placeable) rootsCache.push(obj)
    })
    return rootsCache
  }

  function setPointer(event) {
    const rect = dom.getBoundingClientRect()
    pointer.x = ((event.clientX - rect.left) / rect.width) * 2 - 1
    pointer.y = -((event.clientY - rect.top) / rect.height) * 2 + 1
  }

  function readPose(obj) {
    poseEuler.setFromQuaternion(obj.quaternion, 'YXZ')
    const anchor = obj.userData.placeAnchor
    if (anchor) {
      return {
        name: obj.name || 'Object',
        x: anchor.x + obj.position.x,
        y: anchor.y + obj.position.y,
        z: anchor.z + obj.position.z,
        yaw: wrapAngle((anchor.yaw || 0) + poseEuler.y),
        pitch: wrapAngle(poseEuler.x),
        roll: wrapAngle(poseEuler.z),
        scale: poseScale(obj),
      }
    }
    obj.getWorldPosition(worldPos)
    return {
      name: obj.name || 'Object',
      x: worldPos.x,
      y: worldPos.y,
      z: worldPos.z,
      yaw: wrapAngle(poseEuler.y),
      pitch: wrapAngle(poseEuler.x),
      roll: wrapAngle(poseEuler.z),
      scale: poseScale(obj),
    }
  }

  function lineFor(obj) {
    return formatPose(readPose(obj))
  }

  function payload() {
    const lines = []
    if (selected) lines.push(lineFor(selected))
    for (const obj of touched) {
      if (obj === selected) continue
      lines.push(lineFor(obj))
    }
    return lines.join('\n')
  }

  function showPose() {
    if (!selected) {
      nameEl.textContent = 'Click a yacht, house, tent, bridge, or island'
      poseEl.textContent = ''
      copyBtn.disabled = true
      resetTurnBtn.disabled = true
      resetAllBtn.disabled = true
      gimbal.visible = false
      return
    }
    remember(selected)
    const pose = readPose(selected)
    const deg = (rad) => `${(rad * 180 / Math.PI).toFixed(1)}°`
    const extra = [...touched].filter((obj) => obj !== selected).length
    nameEl.textContent = pose.name
    const size = pose.scale ? `\nscale ${pose.scale.x.toFixed(2)}  ${pose.scale.y.toFixed(2)}  ${pose.scale.z.toFixed(2)}` : ''
    poseEl.textContent = `x ${pose.x.toFixed(2)}    y ${pose.y.toFixed(2)}    z ${pose.z.toFixed(2)}
yaw ${pose.yaw.toFixed(3)}  ${deg(pose.yaw)}    pitch ${pose.pitch.toFixed(3)}  ${deg(pose.pitch)}    roll ${pose.roll.toFixed(3)}  ${deg(pose.roll)}${size}${extra ? `\ncopy also includes ${extra} other${extra === 1 ? '' : 's'}` : ''}`
    copyBtn.disabled = false
    resetTurnBtn.disabled = false
    resetAllBtn.disabled = false
    poseGimbal()
  }

  function remember(obj) {
    if (originals.has(obj)) return
    originals.set(obj, {
      position: obj.position.clone(),
      quaternion: obj.quaternion.clone(),
      scale: obj.scale.clone(),
    })
  }

  // Turn only: undo the rotation but keep the object's center where it is now.
  // All: put it back exactly where it started and drop it from the copy list.
  function resetSelected(all) {
    if (!selected || dragging) return
    const start = originals.get(selected)
    if (!start) return
    if (all) {
      selected.position.copy(start.position)
      selected.quaternion.copy(start.quaternion)
      selected.scale.copy(start.scale)
      touched.delete(selected)
      showPose()
      return
    }
    selected.updateMatrixWorld(true)
    bounds.setFromObject(selected)
    const before = bounds.isEmpty() ? null : bounds.getCenter(new THREE.Vector3())
    selected.quaternion.copy(start.quaternion)
    selected.updateMatrixWorld(true)
    selected.getWorldPosition(worldPos)
    if (before) {
      bounds.setFromObject(selected)
      if (!bounds.isEmpty()) worldPos.add(before).sub(bounds.getCenter(next))
    }
    writeWorld(selected, worldPos)
  }

  function writeWorld(obj, world) {
    next.copy(world)
    obj.parent.worldToLocal(next)
    obj.position.copy(next)
    touched.add(obj)
    showPose()
  }

  function poseGimbal() {
    gimbal.visible = !!(active && selected)
    if (!gimbal.visible) return
    selected.updateMatrixWorld(true)
    bounds.setFromObject(selected)
    if (bounds.isEmpty()) selected.getWorldPosition(gimbal.position)
    else bounds.getCenter(gimbal.position)
    selected.getWorldQuaternion(gimbalQuat)
    gimbal.quaternion.copy(gimbalQuat)
    const dist = Math.max(camera.position.distanceTo(gimbal.position), 0.5)
    const height = 2 * Math.tan(THREE.MathUtils.degToRad(camera.fov) * 0.5) * dist
    gimbal.scale.setScalar(Math.max(height * 0.12, 0.35))
    applyTool()
    gimbal.updateMatrixWorld(true)
  }

  function applyTool() {
    const showWidget = active && selected && tool !== 'grab'
    gimbal.visible = showWidget
    gimbal.traverse((obj) => {
      const handle = obj.userData.handle
      if (!handle) return
      obj.visible = (tool === 'move' && handle.mode === 'translate') || (tool === 'rotate' && handle.mode === 'rotate')
    })
    for (const btn of toolBtns) btn.classList.toggle('is-on', btn.dataset.tool === tool)
  }

  function setTool(next) {
    tool = next
    applyTool()
    if (selected) poseGimbal()
  }

  function startGrab(shiftKey) {
    selected.getWorldPosition(worldPos)
    bounds.setFromObject(selected)
    const center = bounds.isEmpty() ? worldPos : bounds.getCenter(next)
    if (shiftKey) {
      camera.getWorldDirection(forward)
      forward.y = 0
      if (forward.lengthSq() < 1e-6) forward.set(0, 0, 1)
      plane.setFromNormalAndCoplanarPoint(forward.normalize(), center)
    } else {
      plane.setFromNormalAndCoplanarPoint(upAxis, center)
    }
    if (!raycaster.ray.intersectPlane(plane, hit)) return false
    gizmo = { mode: 'grab', vertical: shiftKey, point: hit.clone(), origin: worldPos.clone() }
    dragging = true
    return true
  }

  function setHover(axis) {
    for (const name of Object.keys(axisMat)) axisMat[name].opacity = name === axis ? 1 : 0.55
  }

  function axisWorld(name, out) {
    out.set(name === 'x' ? 1 : 0, name === 'y' ? 1 : 0, name === 'z' ? 1 : 0)
    return out.applyQuaternion(gimbal.quaternion).normalize()
  }

  const screenA = new THREE.Vector3()
  const screenB = new THREE.Vector3()

  function toScreen(v, rect) {
    v.project(camera)
    const front = v.z > -1 && v.z < 1
    v.set((v.x + 1) * 0.5 * rect.width, (1 - v.y) * 0.5 * rect.height, front ? 1 : 0)
    return v
  }

  function segmentPx(px, py, a, b) {
    const dx = b.x - a.x
    const dy = b.y - a.y
    const len = dx * dx + dy * dy
    const t = len > 0 ? THREE.MathUtils.clamp(((px - a.x) * dx + (py - a.y) * dy) / len, 0, 1) : 0
    return Math.hypot(px - (a.x + dx * t), py - (a.y + dy * t))
  }

  function axisPoint(axis, along, out) {
    return out.set(axis === 'x' ? along : 0, axis === 'y' ? along : 0, axis === 'z' ? along : 0)
  }

  function ringPoint(axis, angle, out) {
    const c = Math.cos(angle) * RING_RADIUS
    const n = Math.sin(angle) * RING_RADIUS
    if (axis === 'x') return out.set(0, c, n)
    if (axis === 'y') return out.set(c, 0, n)
    return out.set(c, n, 0)
  }

  // Picks the handle nearest the pointer on screen, and only handles of the current tool.
  // Hidden meshes still take raycasts, which is how hidden rings used to start a turn in MOVE.
  function pickHandle(event) {
    if (!gimbal.visible || tool === 'grab') return null
    const rect = dom.getBoundingClientRect()
    const px = event.clientX - rect.left
    const py = event.clientY - rect.top
    const mode = tool === 'move' ? 'translate' : 'rotate'
    let best = null
    let bestPx = HANDLE_PX
    for (const axis of Object.keys(AXIS_COLOR)) {
      if (mode === 'translate') {
        toScreen(gimbal.localToWorld(axisPoint(axis, ARROW_FROM, screenA)), rect)
        toScreen(gimbal.localToWorld(axisPoint(axis, ARROW_TO, screenB)), rect)
        if (!screenA.z || !screenB.z) continue
        // An arrow pointing at the camera is a dot and cannot be dragged along, so skip it.
        if (Math.hypot(screenB.x - screenA.x, screenB.y - screenA.y) < 14) continue
        const d = segmentPx(px, py, screenA, screenB)
        if (d < bestPx) { bestPx = d; best = axis }
        continue
      }
      toScreen(gimbal.localToWorld(ringPoint(axis, 0, screenA)), rect)
      for (let i = 1; i <= RING_STEPS; i++) {
        toScreen(gimbal.localToWorld(ringPoint(axis, (i / RING_STEPS) * Math.PI * 2, screenB)), rect)
        if (screenA.z && screenB.z) {
          const d = segmentPx(px, py, screenA, screenB)
          if (d < bestPx) { bestPx = d; best = axis }
        }
        screenA.copy(screenB)
      }
    }
    return best ? { handle: { mode, axis: best } } : null
  }

  function pick(event) {
    setPointer(event)
    raycaster.setFromCamera(pointer, camera)
    const hitMesh = raycaster.intersectObjects(roots(), true)[0]
    if (!hitMesh) return null
    let node = hitMesh.object
    while (node && !node.userData.placeable) node = node.parent
    return node
  }

  function startGizmo(handle) {
    const axis = axisWorld(handle.axis, new THREE.Vector3())
    bounds.setFromObject(selected)
    const center = bounds.isEmpty() ? selected.getWorldPosition(new THREE.Vector3()) : bounds.getCenter(new THREE.Vector3())
    if (handle.mode === 'rotate') {
      plane.setFromNormalAndCoplanarPoint(axis, center)
    } else {
      camera.getWorldDirection(forward)
      normal.crossVectors(axis, forward).cross(axis)
      if (normal.lengthSq() < 1e-8) normal.copy(forward)
      plane.setFromNormalAndCoplanarPoint(normal.normalize(), center)
    }
    if (!raycaster.ray.intersectPlane(plane, hit)) return false
    gizmo = { mode: handle.mode, axis, point: hit.clone(), center }
    dragging = true
    setHover(handle.axis)
    return true
  }

  function dragGizmo() {
    if (!raycaster.ray.intersectPlane(plane, hit)) return
    if (gizmo.mode === 'grab') {
      next.copy(hit).sub(gizmo.point).add(gizmo.origin)
      if (gizmo.vertical) {
        next.x = gizmo.origin.x
        next.z = gizmo.origin.z
      } else {
        next.y = gizmo.origin.y
      }
      writeWorld(selected, next)
      return
    }
    if (gizmo.mode === 'translate') {
      const travel = next.copy(hit).sub(gizmo.point).dot(gizmo.axis)
      gizmo.point.copy(hit)
      selected.getWorldPosition(worldPos)
      worldPos.addScaledVector(gizmo.axis, travel)
      writeWorld(selected, worldPos)
      return
    }
    arm.copy(gizmo.point).sub(gizmo.center)
    next.copy(hit).sub(gizmo.center)
    if (arm.lengthSq() < 1e-6 || next.lengthSq() < 1e-6) return
    const delta = Math.atan2(normal.crossVectors(arm, next).dot(gizmo.axis), arm.dot(next))
    gizmo.point.copy(hit)
    spin.setFromAxisAngle(gizmo.axis, delta)
    selected.getWorldPosition(worldPos)
    arm.copy(worldPos).sub(gizmo.center).applyQuaternion(spin)
    selected.quaternion.premultiply(spin)
    worldPos.copy(gizmo.center).add(arm)
    writeWorld(selected, worldPos)
  }

  function applyLook() {
    euler.set(lookPitch, lookYaw, 0)
    camera.quaternion.setFromEuler(euler)
    camera.up.set(0, 1, 0)
  }

  function setActive(on) {
    if (active === on) return
    active = on
    root.hidden = !on
    dragging = false
    gesture = null
    gizmo = null
    if (on) {
      euler.setFromQuaternion(camera.quaternion, 'YXZ')
      lookYaw = euler.y
      lookPitch = THREE.MathUtils.clamp(euler.x, -1.45, 1.45)
      rootsAt = 0
    } else {
      dom.style.cursor = ''
      gimbal.visible = false
      setHover(null)
    }
    onActive(on)
    if (on) showPose()
  }

  dom.addEventListener('pointerdown', (event) => {
    if (!active || event.target?.closest?.('.placer')) return
    if (event.button === 2) {
      gesture = 'look'
      dom.setPointerCapture(event.pointerId)
      event.preventDefault()
      return
    }
    if (event.button !== 0) return
    const handle = selected && pickHandle(event)
    if (handle && startGizmo(handle.handle)) {
      gesture = 'gizmo'
      dom.setPointerCapture(event.pointerId)
      dom.style.cursor = 'grabbing'
      return
    }
    gesture = 'click'
    clickAt = { x: event.clientX, y: event.clientY }
    clickShift = event.shiftKey
    clickObj = pick(event)
  })

  window.addEventListener('pointermove', (event) => {
    if (!active) return
    if (gesture === 'look') {
      lookYaw -= event.movementX * 0.0022
      lookPitch = THREE.MathUtils.clamp(lookPitch - event.movementY * 0.0022, -1.45, 1.45)
      applyLook()
      return
    }
    if (gesture === 'gizmo') {
      setPointer(event)
      raycaster.setFromCamera(pointer, camera)
      dragGizmo()
      return
    }
    if (gesture === 'click' && tool === 'grab' && clickObj && clickAt) {
      const moved = Math.hypot(event.clientX - clickAt.x, event.clientY - clickAt.y)
      if (moved >= CLICK_PX) {
        selected = clickObj
        showPose()
        setPointer(event)
        raycaster.setFromCamera(pointer, camera)
        if (startGrab(clickShift)) {
          gesture = 'gizmo'
          dom.setPointerCapture(event.pointerId)
          dom.style.cursor = 'grabbing'
        }
        return
      }
    }
    if (gesture === 'click' || event.target?.closest?.('.placer')) return
    const handle = selected && pickHandle(event)
    setHover(handle ? handle.handle.axis : null)
    dom.style.cursor = handle ? 'grab' : ''
  })

  window.addEventListener('pointerup', (event) => {
    if (!active) return
    if (gesture === 'click' && clickAt && event.button === 0) {
      const moved = Math.hypot(event.clientX - clickAt.x, event.clientY - clickAt.y)
      if (moved < CLICK_PX) {
        selected = clickObj
        showPose()
      }
    }
    gesture = null
    gizmo = null
    dragging = false
    clickAt = null
    clickObj = null
    dom.style.cursor = ''
    setHover(null)
  })

  dom.addEventListener('contextmenu', (event) => {
    if (active) event.preventDefault()
  })

  window.addEventListener('keydown', (event) => {
    if (event.repeat || event.metaKey || event.ctrlKey || event.altKey) return
    if (event.code === 'KeyM') {
      setActive(!active)
      return
    }
    if (!active) return
    if (event.code === 'Escape') setActive(false)
    if (event.code === 'KeyG') setTool('grab')
    if (event.code === 'KeyR') setTool('rotate')
    if (event.code === 'KeyT') setTool('move')
  })

  function nudge(dt, keys) {
    if (!selected || dragging) return
    const fine = keys.has('ShiftLeft') || keys.has('ShiftRight')
    const step = (fine ? 2.5 : 12) * dt
    let dx = 0
    let dy = 0
    let dz = 0
    if (keys.has('ArrowLeft')) dx -= step
    if (keys.has('ArrowRight')) dx += step
    if (keys.has('ArrowUp')) dz -= step
    if (keys.has('ArrowDown')) dz += step
    if (keys.has('BracketLeft')) dy -= step
    if (keys.has('BracketRight')) dy += step
    if (!dx && !dy && !dz) return
    selected.getWorldPosition(worldPos)
    worldPos.x += dx
    worldPos.y += dy
    worldPos.z += dz
    writeWorld(selected, worldPos)
  }

  function fly(dt, keys) {
    const boost = keys.has('ShiftLeft') || keys.has('ShiftRight')
    const speed = (boost ? 70 : 22) * dt
    forward.set(0, 0, -1).applyQuaternion(camera.quaternion)
    right.set(1, 0, 0).applyQuaternion(camera.quaternion)
    if (keys.has('KeyW')) camera.position.addScaledVector(forward, speed)
    if (keys.has('KeyS')) camera.position.addScaledVector(forward, -speed)
    if (keys.has('KeyD')) camera.position.addScaledVector(right, speed)
    if (keys.has('KeyA')) camera.position.addScaledVector(right, -speed)
    if (keys.has('KeyE') || keys.has('Space')) camera.position.y += speed
    if (keys.has('KeyQ') || keys.has('ControlLeft')) camera.position.y -= speed
    applyLook()
  }

  return {
    get active() { return active },
    close: () => setActive(false),
    update(dt, keys) {
      if (!active) return
      if (!dragging) fly(dt, keys)
      else applyLook()
      nudge(dt, keys)
      if (selected) poseGimbal()
    },
  }
}

function gimbalArrow(axis, material) {
  const group = new THREE.Group()
  const shaft = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.55, 8), material)
  shaft.position.y = 0.34
  const head = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.22, 10), material)
  head.position.y = 0.7
  group.add(shaft, head)
  if (axis === 'x') group.rotation.z = -Math.PI / 2
  if (axis === 'z') group.rotation.x = Math.PI / 2
  const handle = { mode: 'translate', axis }
  group.traverse((obj) => {
    obj.userData.handle = handle
    obj.frustumCulled = false
    obj.renderOrder = 10
  })
  return group
}

function gimbalRing(axis, material) {
  const mesh = new THREE.Mesh(new THREE.TorusGeometry(RING_RADIUS, 0.06, 8, 48), material)
  if (axis === 'x') mesh.rotation.y = Math.PI / 2
  if (axis === 'y') mesh.rotation.x = Math.PI / 2
  mesh.userData.handle = { mode: 'rotate', axis }
  mesh.frustumCulled = false
  mesh.renderOrder = 10
  return mesh
}

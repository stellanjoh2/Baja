// The two simple cameras: flying free, and straight down.
import * as THREE from 'three/webgpu'
import { terrainHeight } from '../track.js'
import { actions, keys } from '../game/input.js'
import { game } from '../game/state.js'
import { clamp } from '../track/math.js'

export function createFreeCam({ camera, canvas }) {
  const freeCam = { on: false, yaw: 0, pitch: 0 }
  const freeEuler = new THREE.Euler(0, 0, 0, 'YXZ')
  const tmpA = new THREE.Vector3()
  const tmpB = new THREE.Vector3()

  actions.armFreeCam = () => {
    freeEuler.setFromQuaternion(camera.quaternion, 'YXZ')
    freeCam.yaw = freeEuler.y
    freeCam.pitch = freeEuler.x
    freeCam.on = true
    canvas.requestPointerLock()
  }

  // Hands the view back to the truck.
  function release() {
    if (freeCam.on) {
      freeCam.on = false
      game.cameraSnap = true
      if (document.pointerLockElement === canvas) document.exitPointerLock()
    }
  }

  function turn(event) {
    freeCam.yaw -= event.movementX * 0.0022
    freeCam.pitch = clamp(freeCam.pitch - event.movementY * 0.0022, -1.45, 1.45)
  }

  function update(dt) {
    if (!freeCam.on) actions.armFreeCam()
    freeEuler.set(freeCam.pitch, freeCam.yaw, 0)
    camera.quaternion.setFromEuler(freeEuler)
    camera.up.set(0, 1, 0)
    const boost = keys.has('ShiftLeft') || keys.has('ShiftRight')
    const speed = (boost ? 55 : 18) * dt
    tmpA.set(0, 0, -1).applyQuaternion(camera.quaternion)
    tmpB.set(1, 0, 0).applyQuaternion(camera.quaternion)
    if (keys.has('KeyW')) camera.position.addScaledVector(tmpA, speed)
    if (keys.has('KeyS')) camera.position.addScaledVector(tmpA, -speed)
    if (keys.has('KeyD')) camera.position.addScaledVector(tmpB, speed)
    if (keys.has('KeyA')) camera.position.addScaledVector(tmpB, -speed)
    if (keys.has('KeyE') || keys.has('Space')) camera.position.y += speed
    if (keys.has('KeyQ') || keys.has('ControlLeft')) camera.position.y -= speed
    camera.fov = 60
    camera.updateProjectionMatrix()
  }

  return {
    release,
    turn,
    update,
    get on() {
      return freeCam.on
    },
  }
}

export function createTopCam({ car, camera }) {
  const { model, forward } = car
  const look = new THREE.Vector3()
  const topCam = { ready: false, yaw: 0, x: 0, y: 0, z: 0 }

  function update(dt) {
    const yaw = Math.atan2(forward.x, forward.z)
    const pace = clamp(car.kmh / 132, 0, 1)
    const height = 18 + pace * 8
    const back = 2
    const ahead = 5 + pace * 6
    if (!topCam.ready) topCam.yaw = yaw
    else {
      const err = Math.atan2(Math.sin(yaw - topCam.yaw), Math.cos(yaw - topCam.yaw))
      topCam.yaw += err * (1 - Math.exp(-5 * dt))
    }
    const fx = Math.sin(topCam.yaw)
    const fz = Math.cos(topCam.yaw)
    const tx = model.position.x - fx * back
    const ty = Math.max(model.position.y + height, terrainHeight(model.position.x - fx * back, model.position.z - fz * back) + 3)
    const tz = model.position.z - fz * back
    if (!topCam.ready) {
      topCam.x = tx
      topCam.y = ty
      topCam.z = tz
      topCam.ready = true
    } else {
      const k = 1 - Math.exp(-7 * dt)
      topCam.x += (tx - topCam.x) * k
      topCam.y += (ty - topCam.y) * k
      topCam.z += (tz - topCam.z) * k
    }
    camera.position.set(topCam.x, topCam.y, topCam.z)
    look.set(model.position.x + fx * ahead, model.position.y + 0.4, model.position.z + fz * ahead)
    camera.up.set(0, 1, 0)
    camera.lookAt(look)
    camera.fov = 50
    camera.updateProjectionMatrix()
  }

  function leave() {
    topCam.ready = false
  }

  return { update, leave }
}

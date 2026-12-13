import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { pointAtS, terrainHeight, TRACK_LENGTH } from './track.js'

const MODEL_URL = '/models/low_poly_helicopter.glb'
const SOUND_URL = '/sounds/heli-loop.wav'
// Raw mesh is ~5 km in FBX units; this lands near a 10 m news ship.
const SCALE = 0.0019
const HEAR_DIST = 140
const FULL_DIST = 36
const HELI_LEVEL = 0.22
// High coverage vs low chase — he mostly hangs above, then drops in on you.
const HIGH_ALT = 36
const LOW_ALT = 10
const HIGH_LEAD = 28
const LOW_LEAD = 6
const HIGH_SIDE = 24
const LOW_SIDE = 5
const CIRCUIT_SPEED = 28
const LOW_CYCLE = 26
const LOW_START = 15
const LOW_END = 21

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v))
}

function smooth01(t) {
  const u = clamp(t, 0, 1)
  return u * u * (3 - 2 * u)
}

// Quiet hover over the grid — tiny drift only, kept in sync with the cine cam.
export function cineHeliPose(shot, u, pack, yaw) {
  const t = smooth01(u)
  const fx = Math.sin(yaw)
  const fz = Math.cos(yaw)
  const rx = fz
  const rz = -fx
  // Idle station: ahead of the pack, camera-left, barely creeping, clear of the gantry.
  let side = -4.2
  let back = 5.5
  let alt = 11.5
  if (shot === 5) {
    side = -4.4 + t * 0.5
    back = 5.5
    alt = 11.2 + t * 0.4
  } else if (shot === 4) {
    side = -3.8 + t * 1.5
    back = 5.5 + t * 0.5
    alt = 11.6 + t * 1.5
  } else {
    side = -2.0 + t * 3.5
    back = 6.0 + t * 1.2
    alt = 13.0 + t * 4
  }
  return {
    x: pack.x + fx * back + rx * side,
    y: pack.y + alt,
    z: pack.z + fz * back + rz * side,
    fx,
    fz,
    rx,
    rz,
  }
}

function createHeliAudio() {
  let ctx = null
  let gain = null
  let raw = null
  let failed = false
  let starting = null
  fetch(SOUND_URL)
    .then((res) => res.arrayBuffer())
    .then((data) => {
      raw = data
    })
    .catch(() => {})

  async function start() {
    if (failed || gain || !raw) return
    const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext
    if (!Ctor) {
      failed = true
      return
    }
    try {
      if (!ctx) ctx = new Ctor()
      const buffer = await ctx.decodeAudioData(raw.slice(0))
      const source = ctx.createBufferSource()
      source.buffer = buffer
      source.loop = true
      gain = ctx.createGain()
      gain.gain.value = 0
      source.connect(gain)
      gain.connect(ctx.destination)
      source.start()
    } catch (err) {
      try {
        ctx?.close()
      } catch (closeErr) {}
      ctx = null
      gain = null
      failed = true
    }
  }

  return {
    resume() {
      if (failed) return
      if (!starting) starting = start().finally(() => { starting = null })
      if (ctx?.state === 'suspended') ctx.resume().catch(() => {})
    },
    update(hx, hz, listenX, listenZ, silent) {
      if (!gain || !ctx) return
      let level = 0
      if (!silent) {
        const d = Math.hypot(hx - listenX, hz - listenZ)
        if (d < HEAR_DIST) {
          const fade = clamp((HEAR_DIST - d) / (HEAR_DIST - FULL_DIST), 0, 1)
          level = HELI_LEVEL * fade * fade
        }
      }
      try {
        gain.gain.setTargetAtTime(level, ctx.currentTime, 0.18)
      } catch (err) {}
    },
  }
}

export async function createHelicopter(scene) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const visual = gltf.scene
  const clip = gltf.animations.find((a) => a.name === 'Main') || gltf.animations[0]
  // Bake the clip's first hover pose onto the body, then only animate rotors.
  const heliNode = visual.getObjectByName('Helicopter')
  if (clip && heliNode) {
    for (const track of clip.tracks) {
      if (track.name === 'Helicopter.quaternion' && track.values.length >= 4) {
        heliNode.quaternion.set(track.values[0], track.values[1], track.values[2], track.values[3])
      }
      if (track.name === 'Helicopter.position' && track.values.length >= 3) {
        heliNode.position.set(track.values[0], track.values[1], track.values[2])
      }
    }
  }
  visual.scale.setScalar(SCALE)
  visual.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(visual)
  const center = box.getCenter(new THREE.Vector3())
  visual.position.sub(center)
  visual.traverse((object) => {
    if (!object.isMesh) return
    object.castShadow = true
    object.receiveShadow = true
    const mats = Array.isArray(object.material) ? object.material : [object.material]
    for (const mat of mats) {
      if (!mat) continue
      mat.side = THREE.FrontSide
      mat.metalness = Math.min(mat.metalness ?? 0.2, 0.35)
      mat.roughness = Math.max(mat.roughness ?? 0.55, 0.45)
    }
  })

  const root = new THREE.Group()
  root.name = 'RaceHelicopter'
  root.add(visual)
  scene.add(root)

  const mixer = new THREE.AnimationMixer(visual)
  let rotorAnim = false
  if (clip) {
    const rotors = clip.clone()
    rotors.tracks = clip.tracks.filter((track) => /Propeller/i.test(track.name))
    if (rotors.tracks.length) {
      const action = mixer.clipAction(rotors)
      action.setLoop(THREE.LoopRepeat, Infinity)
      action.play()
      rotorAnim = true
    }
  }
  const mainRotor = visual.getObjectByName('Propeller_2')
  const tailRotor = visual.getObjectByName('Propeller')

  const audio = createHeliAudio()
  let s = 0
  let clock = 0
  let bank = 0
  let lowBlend = 0
  let sideSign = 1
  let wasLow = false
  let armedCine = false
  let cineInit = false
  let px = 0
  let py = HIGH_ALT
  let pz = 0
  let pvx = 0
  let pvy = 0
  let pvz = 0

  function damp(value, vel, target, omega, zeta, dt) {
    const accel = omega * omega * (target - value) - 2 * zeta * omega * vel
    vel += accel * dt
    return [value + vel * dt, vel]
  }

  // Nose is model -X; +90° aligns it with travel heading (fx, fz).
  function faceHeading(fx, fz, pitch = 0, bankAmt = 0) {
    const yaw = Math.atan2(fx, fz) + Math.PI / 2
    root.rotation.set(pitch, yaw, bankAmt, 'YXZ')
  }

  function spinRotors(dt) {
    if (rotorAnim) return
    if (mainRotor) mainRotor.rotateY(dt * 22)
    if (tailRotor) tailRotor.rotateX(dt * 32)
  }

  function lowPassAmount(t) {
    const cycle = ((t % LOW_CYCLE) + LOW_CYCLE) % LOW_CYCLE
    if (cycle < LOW_START || cycle > LOW_END) return 0
    const u = (cycle - LOW_START) / (LOW_END - LOW_START)
    // Ease in, hold, ease out — a clear dive onto the car.
    if (u < 0.22) return smooth01(u / 0.22)
    if (u > 0.72) return smooth01((1 - u) / 0.28)
    return 1
  }

  function poseCircuit(along, side, alt, dt) {
    const here = pointAtS(along)
    const ahead = pointAtS(along + 18)
    const rx = here.fz
    const rz = -here.fx
    const x = here.x + rx * side
    const z = here.z + rz * side
    const y = terrainHeight(x, z) + alt
    root.position.set(x, y, z)
    const turn = Math.atan2(ahead.fx, ahead.fz) - Math.atan2(here.fx, here.fz)
    const turnErr = Math.atan2(Math.sin(turn), Math.cos(turn))
    const bankT = clamp(-turnErr * 1.4 - (side / 50) * 0.12, -0.28, 0.28)
    bank += (bankT - bank) * (1 - Math.exp(-2.6 * dt))
    faceHeading(ahead.fx, ahead.fz, 0.03, bank)
    px = x
    py = y
    pz = z
  }

  function followCar(sample, dt) {
    const yaw = sample.yaw || 0
    const fx = Math.sin(yaw)
    const fz = Math.cos(yaw)
    const rx = fz
    const rz = -fx
    const wantLow = lowPassAmount(clock)
    lowBlend += (wantLow - lowBlend) * (1 - Math.exp(-(wantLow > lowBlend ? 1.8 : 1.1) * dt))
    const low = lowBlend
    // Flip flanks when a low pass ends so the next dive comes from the other side.
    if (wasLow && wantLow < 0.05) sideSign = -sideSign
    wasLow = wantLow > 0.2

    const weave = Math.sin(clock * 0.19) * (1 - low * 0.75)
    const lead = HIGH_LEAD + (LOW_LEAD - HIGH_LEAD) * low + Math.sin(clock * 0.13) * 4 * (1 - low)
    const side = (HIGH_SIDE + (LOW_SIDE - HIGH_SIDE) * low) * sideSign + weave * 10
    const alt = HIGH_ALT + (LOW_ALT - HIGH_ALT) * low + Math.sin(clock * 0.11) * 3 * (1 - low)

    const carX = sample.carX
    const carY = sample.carY
    const carZ = sample.carZ
    const tx = carX + fx * lead + rx * side
    const tz = carZ + fz * lead + rz * side
    const floor = terrainHeight(tx, tz) + 4.5
    const ty = Math.max(carY + alt, floor)

    // Tighter spring when diving so he locks onto the car; looser up high.
    const omega = 1.6 + low * 2.2
    const zeta = 0.78
    ;[px, pvx] = damp(px, pvx, tx, omega, zeta, dt)
    ;[py, pvy] = damp(py, pvy, ty, omega * 0.9, zeta, dt)
    ;[pz, pvz] = damp(pz, pvz, tz, omega, zeta, dt)
    root.position.set(px, py, pz)

    const bankT = clamp(-side * 0.01, -0.3, 0.3)
    bank += (bankT - bank) * (1 - Math.exp(-2.8 * dt))
    faceHeading(fx, fz, 0.05 + low * 0.04, bank)
    if (Number.isFinite(sample.s)) s = sample.s
  }

  // Idle circuit before a race so the desert still has air traffic.
  poseCircuit(40, HIGH_SIDE, HIGH_ALT, 1 / 60)

  return {
    root,
    resume() {
      audio.resume()
    },
    reset(along = 40) {
      s = along
      clock = 0
      bank = 0
      lowBlend = 0
      sideSign = 1
      wasLow = false
      pvx = pvy = pvz = 0
      armedCine = true
      cineInit = false
      poseCircuit(s, HIGH_SIDE * 0.45, HIGH_ALT - 6, 1 / 60)
    },
    update(dt, sample) {
      const step = sample.paused ? 0 : clamp(dt, 0, 0.05)
      clock += step
      mixer.update(step)

      const cineShot = sample.cineShot || 0

      spinRotors(step)

      // Shots 5-3: soft idle hover, then peel onto the player follow.
      if (cineShot >= 3 && cineShot <= 5 && armedCine && sample.pack) {
        const u = sample.cineU ?? 0
        const yaw = sample.yaw || 0
        const pose = cineHeliPose(cineShot, u, sample.pack, yaw)
        if (!cineInit) {
          px = pose.x
          py = pose.y
          pz = pose.z
          pvx = pvy = pvz = 0
          cineInit = true
        }
        // Gentle spring so he drifts, not teleports, between open beats.
        const omega = cineShot === 5 ? 1.3 : 1.7
        ;[px, pvx] = damp(px, pvx, pose.x, omega, 0.95, step || 1 / 60)
        ;[py, pvy] = damp(py, pvy, pose.y, omega, 0.95, step || 1 / 60)
        ;[pz, pvz] = damp(pz, pvz, pose.z, omega, 0.95, step || 1 / 60)
        root.position.set(px, py, pz)
        const bankT = cineShot === 5 ? -0.02 : cineShot === 4 ? -0.02 + smooth01(u) * 0.03 : -0.03 + smooth01(u) * 0.05
        bank += (bankT - bank) * (1 - Math.exp(-2.2 * (step || 1 / 60)))
        faceHeading(pose.fx, pose.fz, 0, bank)
        s = sample.s ?? s
      } else if (sample.follow && Number.isFinite(sample.carX)) {
        if (cineShot > 0 && cineShot < 3) armedCine = false
        followCar(sample, step || 1 / 60)
      } else {
        if (step > 0) s += CIRCUIT_SPEED * step
        s = ((s % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH
        const side = HIGH_SIDE + 12 * Math.sin(clock * 0.17)
        const alt = HIGH_ALT + 6 * Math.sin(clock * 0.13)
        poseCircuit(s, side, alt, step || 1 / 60)
      }

      audio.update(root.position.x, root.position.z, sample.listenX, sample.listenZ, sample.paused || sample.silent)
    },
  }
}

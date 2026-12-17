import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { outputFor } from './slowmoAudio.js'
import { nearStartArch, onPavement, pointAtS, terrainHeight, TRACK_LENGTH } from './track.js'

const MODEL_URL = '/models/low_poly_helicopter.glb'
const SOUND_URL = '/sounds/heli-loop.opus'
const MAIN_ROTOR_DISC_URL = '/textures/vfx/Spinning%20Helicopter%20Rotor%20Disc.png'
const TAIL_ROTOR_DISC_URL = '/textures/vfx/Snurrande%20rotor%20med%20metallnav.png'
// Raw mesh is ~5 km in FBX units; this lands near a 20 m news ship.
const SCALE = 0.0038
// Propeller_2 spans ~4170 units across before SCALE (~15.9 m in world), then +5%.
const MAIN_ROTOR_SPAN = 4379
// Tail blades tip-to-tip ~372 units, then +5%, still inside the fenestron rim.
const TAIL_ROTOR_SPAN = 382
// Fast enough that the yellow tip arcs read as a continuous blur.
const MAIN_ROTOR_SPIN = 48
const TAIL_ROTOR_SPIN = 64
const HEAR_DIST = 140
const FULL_DIST = 36
// Close pass, still under the music.
const HELI_LEVEL = 0.22 * 10 ** (8 / 20)
// High coverage vs low chase — he mostly hangs above, then drops in on you.
const HIGH_ALT = 36
const LOW_ALT = 12
const HIGH_LEAD = 28
const LOW_LEAD = 11
const HIGH_SIDE = 24
const LOW_SIDE = 10
const CIRCUIT_SPEED = 28
const LOW_CYCLE = 26
const LOW_START = 15
const LOW_END = 21
// Skids hang 3.66 m under the root. This leaves them about 3.9 m off the dirt:
// clear of heads, barriers and flag poles, close enough to throw rotor wash.
const SKIM_ALT = 7.6
// Root height that keeps the skids about 1.2 m above the arch crown.
const ARCH_CLEAR = 14

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v))
}

function smooth01(t) {
  const u = clamp(t, 0, 1)
  return u * u * (3 - 2 * u)
}

// One high pass for the whole open, keyed on seconds since the intro started
// so the countdown hero shot doesn't rewind him onto the roofs.
export function cineHeliPose(shot, u, pack, yaw, time = 0) {
  const fx = Math.sin(yaw)
  const fz = Math.cos(yaw)
  const rx = fz
  const rz = -fx
  const t = time
  const side = -14 + t * 1.15
  const back = 14 - t * 0.7
  const alt = 18 + Math.sin(t * 0.5) * 1.1 + (shot === 3 ? (u || 0) * 2 : 0)
  const vSide = 1.15
  const vBack = -0.7
  const hx = fx * vBack + rx * vSide
  const hz = fz * vBack + rz * vSide
  const h = Math.hypot(hx, hz) || 1
  return {
    x: pack.x + fx * back + rx * side,
    y: pack.y + alt,
    z: pack.z + fz * back + rz * side,
    fx: hx / h,
    fz: hz / h,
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
      gain.connect(outputFor(ctx))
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

  // Disc textures replace both prop clips; we spin the hubs ourselves.
  const mainRotor = visual.getObjectByName('Propeller_2')
  const tailRotor = visual.getObjectByName('Propeller')
  const loader = new THREE.TextureLoader()
  function loadDiscMap(url) {
    const map = loader.load(url)
    map.colorSpace = THREE.SRGBColorSpace
    map.anisotropy = 8
    return map
  }
  function addRotorDisc(hub, name, span, map, layFlat, offset) {
    if (!hub) return
    hub.traverse((object) => {
      if (object.isMesh) object.visible = false
    })
    const disc = new THREE.Mesh(
      new THREE.PlaneGeometry(span, span),
      new THREE.MeshBasicMaterial({
        map,
        transparent: true,
        depthWrite: false,
        side: THREE.DoubleSide,
      }),
    )
    disc.name = name
    if (layFlat) disc.rotation.x = -Math.PI / 2
    if (offset) disc.position.copy(offset)
    disc.renderOrder = 2
    hub.add(disc)
  }
  addRotorDisc(mainRotor, 'MainRotorDisc', MAIN_ROTOR_SPAN, loadDiscMap(MAIN_ROTOR_DISC_URL), true)
  // Propeller blades sit in local XY (parent already yaws 90° into the fin). Center on the tip AABB.
  addRotorDisc(tailRotor, 'TailRotorDisc', TAIL_ROTOR_SPAN, loadDiscMap(TAIL_ROTOR_DISC_URL), false, new THREE.Vector3(-0.2, 4.61, 4.35))

  const audio = createHeliAudio()
  let s = 0
  let clock = 0
  let bank = 0
  let lowBlend = 0
  let skim = 0
  let hfx = 0
  let hfz = 1
  let wash = 0
  let hvx = 0
  let hvz = 0
  let sideSign = 1
  let sideBlend = 1
  let nose = 0
  let wasLow = false
  let armedCine = false
  let cineInit = false
  let px = 0
  let py = HIGH_ALT
  let pz = 0
  let pvx = 0
  let pvy = 0
  let pvz = 0

  function damp(value, vel, target, omega, zeta, dt, minAccel, maxAccel) {
    let accel = omega * omega * (target - value) - 2 * zeta * omega * vel
    if (minAccel != null) accel = clamp(accel, minAccel, maxAccel)
    vel += accel * dt
    return [value + vel * dt, vel]
  }

  // Nose is model -X; +90° aligns it with travel heading (fx, fz).
  function faceHeading(fx, fz, pitch = 0, bankAmt = 0) {
    hfx = fx
    hfz = fz
    const yaw = Math.atan2(fx, fz) + Math.PI / 2
    root.rotation.set(pitch, yaw, bankAmt, 'YXZ')
  }

  function spinRotors(dt) {
    if (mainRotor) mainRotor.rotateY(dt * MAIN_ROTOR_SPIN)
    // Disc sits in local XY; spin around Z so it stays flush with the fenestron.
    if (tailRotor) tailRotor.rotateZ(dt * TAIL_ROTOR_SPIN)
  }

  function lowPassAmount(t) {
    const cycle = ((t % LOW_CYCLE) + LOW_CYCLE) % LOW_CYCLE
    if (cycle < LOW_START || cycle > LOW_END) return 0
    const u = (cycle - LOW_START) / (LOW_END - LOW_START)
    // Longer ease in than out — the dive should gather, then still have a beat on the car.
    if (u < 0.3) return smooth01(u / 0.3)
    if (u > 0.76) return smooth01((1 - u) / 0.24)
    return 1
  }

  // The bottom of a low pass: down near the dirt long enough to raise a cloud, then back up.
  function skimAmount(t) {
    const cycle = ((t % LOW_CYCLE) + LOW_CYCLE) % LOW_CYCLE
    if (cycle < LOW_START || cycle > LOW_END) return 0
    const u = (cycle - LOW_START) / (LOW_END - LOW_START)
    if (u < 0.18 || u > 0.82) return 0
    if (u < 0.32) return smooth01((u - 0.18) / 0.14)
    if (u > 0.68) return smooth01((0.82 - u) / 0.14)
    return 1
  }

  // The start arch's crown is 9.1 m, and the finish flags stand in that same box.
  function archAhead(x, z, fx, fz) {
    if (nearStartArch(x, z)) return true
    for (let d = 12; d <= 60; d += 12) {
      if (nearStartArch(x + fx * d, z + fz * d)) return true
    }
    return false
  }

  function poseCircuit(along, side, alt, dt, settle) {
    const here = pointAtS(along)
    const ahead = pointAtS(along + 18)
    const rx = here.fz
    const rz = -here.fx
    const x = here.x + rx * side
    const z = here.z + rz * side
    const ground = terrainHeight(x, z)
    let y = ground + alt
    if (settle) {
      // Carry height over a drop instead of tracing the ground.
      const descending = y < py - 0.35
      ;[py, pvy] = damp(py, pvy, y, descending ? 1.15 : 1.85, descending ? 1.12 : 0.9, dt, -7, descending ? 8 : 16)
      const floorY = ground + 6
      if (py < floorY) {
        py = floorY
        if (pvy < 0) pvy = 0
      }
      y = py
    } else {
      py = y
      pvy = 0
    }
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
    // Dive in slower than the climb back out, so the drop has some mass behind it.
    const lowRate = wantLow > lowBlend ? 1.3 : 1.05
    lowBlend += (wantLow - lowBlend) * (1 - Math.exp(-lowRate * dt))
    const low = lowBlend
    // Flip flanks when a low pass ends so the next dive comes from the other side.
    if (wasLow && wantLow < 0.05) sideSign = -sideSign
    wasLow = wantLow > 0.2
    sideBlend += (sideSign - sideBlend) * (1 - Math.exp(-0.38 * dt))

    const weave = Math.sin(clock * 0.19) * (1 - low * 0.75)
    const lead = HIGH_LEAD + (LOW_LEAD - HIGH_LEAD) * low + Math.sin(clock * 0.13) * 4 * (1 - low)
    const side = (HIGH_SIDE + (LOW_SIDE - HIGH_SIDE) * low) * sideBlend + weave * 10
    const alt = HIGH_ALT + (LOW_ALT - HIGH_ALT) * low + Math.sin(clock * 0.11) * 3 * (1 - low)

    const carX = sample.carX
    const carY = sample.carY
    const carZ = sample.carZ
    const tx = carX + fx * lead + rx * side
    const tz = carZ + fz * lead + rz * side
    const surface = terrainHeight(tx, tz)
    const arch = archAhead(tx, tz, fx, fz) || nearStartArch(px, pz)
    let wantSkim = skimAmount(clock) * low
    // Asphalt throws nothing, same as the tires, so don't dive there either.
    if (wantSkim > 0 && (arch || onPavement(tx, surface + 0.4, tz))) wantSkim = 0
    const skimRate = wantSkim > skim ? 1.35 : 1.6
    skim += (wantSkim - skim) * (1 - Math.exp(-skimRate * dt))
    const normalY = Math.max(carY + alt, surface + 6.4)
    // Never under the truck, and never through the ground beside a drop.
    const skimY = Math.max(surface + SKIM_ALT, carY + 6)
    let ty = normalY + (Math.min(skimY, normalY) - normalY) * skim
    if (arch) ty = Math.max(ty, surface + ARCH_CLEAR)

    // Stay with the truck sideways. On the way down, cap the sink so a drop
    // builds and flares instead of getting reeled onto the target.
    const omega = 1.6 + low * 2.2
    const zeta = 0.9
    const descending = ty < py - 0.35
    const yOmega = descending ? omega * 0.72 : omega * 1.45
    const yZeta = descending ? 1.05 : 0.9
    ;[px, pvx] = damp(px, pvx, tx, omega, zeta, dt)
    ;[py, pvy] = damp(py, pvy, ty, yOmega, yZeta, dt, -8, descending ? 9 : 16)
    ;[pz, pvz] = damp(pz, pvz, tz, omega, zeta, dt)
    // Safety net if a fast arrival still has him low inside the arch.
    if (nearStartArch(px, pz)) {
      const safe = Math.max(terrainHeight(px, pz) + ARCH_CLEAR, carY + LOW_ALT)
      if (py < safe) {
        py = safe
        pvy = 0
      }
    }
    root.position.set(px, py, pz)

    const bankT = clamp(-side * 0.01, -0.3, 0.3)
    bank += (bankT - bank) * (1 - Math.exp(-2.0 * dt))
    // Nose dips with the sink and eases level as the drop flares out.
    const sink = clamp(-pvy, 0, 16)
    const noseT = clamp(0.04 + low * 0.02 - skim * 0.04 + sink * 0.006, -0.05, 0.16)
    nose += (noseT - nose) * (1 - Math.exp(-1.5 * dt))
    faceHeading(fx, fz, nose, bank)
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
      skim = 0
      hfx = 0
      hfz = 1
      wash = 0
      hvx = 0
      hvz = 0
      sideSign = 1
      sideBlend = 1
      nose = 0
      wasLow = false
      pvx = pvy = pvz = 0
      armedCine = true
      cineInit = false
      poseCircuit(s, HIGH_SIDE * 0.45, HIGH_ALT - 6, 1 / 60)
    },
    update(dt, sample) {
      const step = sample.paused ? 0 : clamp(dt, 0, 0.05)
      clock += step

      const cineShot = sample.cineShot || 0

      spinRotors(step)

      // Shots 5-3: high moving pass, then peel onto the player follow.
      if (cineShot >= 3 && cineShot <= 5 && armedCine && sample.pack) {
        const u = sample.cineU ?? 0
        const yaw = sample.yaw || 0
        const pose = cineHeliPose(cineShot, u, sample.pack, yaw, sample.cineTime || 0)
        if (!cineInit) {
          px = pose.x
          py = pose.y
          pz = pose.z
          pvx = pvy = pvz = 0
          cineInit = true
        }
        const omega = 2.6
        ;[px, pvx] = damp(px, pvx, pose.x, omega, 1, step || 1 / 60)
        ;[py, pvy] = damp(py, pvy, pose.y, omega, 1, step || 1 / 60)
        ;[pz, pvz] = damp(pz, pvz, pose.z, omega, 1, step || 1 / 60)
        root.position.set(px, py, pz)
        const bankT = -0.12
        bank += (bankT - bank) * (1 - Math.exp(-1.4 * (step || 1 / 60)))
        faceHeading(pose.fx, pose.fz, 0.05, bank)
        s = sample.s ?? s
        skim += (0 - skim) * (1 - Math.exp(-2.2 * (step || 1 / 60)))
      } else if (sample.follow && Number.isFinite(sample.carX)) {
        if (cineShot > 0 && cineShot < 3) armedCine = false
        followCar(sample, step || 1 / 60)
      } else {
        if (step > 0) s += CIRCUIT_SPEED * step
        s = ((s % TRACK_LENGTH) + TRACK_LENGTH) % TRACK_LENGTH
        const side = HIGH_SIDE + 12 * Math.sin(clock * 0.17)
        const alt = HIGH_ALT + 6 * Math.sin(clock * 0.13)
        poseCircuit(s, side, alt, step || 1 / 60, true)
        skim += (0 - skim) * (1 - Math.exp(-2.2 * (step || 1 / 60)))
      }

      const ground = terrainHeight(root.position.x, root.position.z)
      const clearance = root.position.y - ground
      wash = sample.paused ? 0 : clamp((10.6 - clearance) / 4.4, 0, 1)
      hvx = pvx
      hvz = pvz

      audio.update(root.position.x, root.position.z, sample.listenX, sample.listenZ, sample.paused || sample.silent)
    },
    get wash() {
      return wash
    },
    get vx() {
      return hvx
    },
    get vz() {
      return hvz
    },
    get hx() {
      return hfx
    },
    get hz() {
      return hfz
    },
  }
}

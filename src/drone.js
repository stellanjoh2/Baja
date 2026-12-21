import * as THREE from 'three/webgpu'
import { GLTFLoader } from './loaders.js'
import { nearStartArch, terrainHeight } from './track.js'
import { outputFor } from './slowmoAudio.js'

const MODEL_URL = '/models/low_poly_drone.glb'
// Longest axis after the file's own node scale. Much smaller than the 20 m helicopter.
const SPAN = 2.4
// Off to the flank and a little behind the chase cam, then in beside the car.
const AWAY_LEAD = -8
const AWAY_SIDE = 16
const AWAY_ALT = 11
const TRACK_LEAD = 6.2
const TRACK_SIDE = 5.2
const TRACK_ALT = 4
const IN_TIME = 2.5
const OUT_TIME = 2.2
const FIRST_WAIT = 6
const WAIT_MIN = 20
const WAIT_VAR = 16
const TRACK_MIN = 7
const TRACK_VAR = 4
const MIN_ALT = 1.8
// Flight model. The drone is a point mass pushed by one thrust vector: it can only
// accelerate sideways by tilting, the tilt takes time, and it can only climb or sink
// so hard. That's what gives it weight: it swings wide, overshoots a little and
// has to plan its climbs.
const G = 9.81
// ~40 deg of tilt in its slot, up to ~56 deg when it has fallen well out of it
// and is flying flat out to catch up.
const MAX_TILT = 0.7
const SPORT_TILT = 0.98
const SPORT_ERR = 24
const MAX_CLIMB = 7.5
const MAX_SINK = 5
// How fast the airframe can re-point its thrust.
const ATT_TAU = 0.2
// Slot-keeping springs: loose enough to see it carry momentum, a touch underdamped.
const TRACK_OMEGA = 2.9
const AWAY_OMEGA = 1.9
const SLOT_ZETA = 0.72
// Fastest it will close on its slot, over the car's own speed; and climb/sink rates.
const REL_SPEED = 20
const CLIMB_SPEED = 9
const SINK_SPEED = 5
// The car's own acceleration fed forward, partly, so the drone keeps up without being glued.
const CAR_ACC_FF = 0.6
const CAR_ACC_TAU = 0.3
// Small gusts, in m/s^2.
const GUST = 0.45
const YAW_RATE_MAX = 1.5
const YAW_ACC = 4.5
// Seconds of the drone's own flight checked for the arch, at this step.
const ARCH_LOOK = 3
const ARCH_LOOK_STEP = 0.25
const ARCH_PAD = 3
// Last-resort floor inside the arch: above the 9.1 m crown, rotors included.
const ARCH_HARD = 9.8
// Finish arch crown is 9.1 m and the beam crosses the road. Cruise height is
// under it, so the drone has to be above the crown, rotors included.
const ARCH_CLEAR = 11
// ~11.5 rev/s. Fast enough to read as a buzz, and not a multiple of the
// 3-blade repeat, so the blades don't strobe into looking stopped.
const ROTOR_SPIN = 72
// Same spinning-disc texture as the helicopter's main rotor, in place of the polygon blades.
const ROTOR_DISC_URL = '/textures/vfx/Spinning%20Helicopter%20Rotor%20Disc.png'
// Rotor blades reach ~1041 units from the hub in the mesh's own space, so the disc spans
// tip to tip like the polygon blades did. Blades sit between y -27 and 65 there.
const ROTOR_DISC_SPAN = 2 * 1041
const ROTOR_DISC_Y = 20

// Procedural whizz, modelled on a recorded quadcopter pass: four motors near the same pitch
// that beat against each other (the fast wobble), their 2nd and 3rd harmonics as loud as the
// fundamental, and a hiss band from the props around 4 kHz. Only heard when it is right by the
// camera: full inside NEAR, gone past HEAR, both in metres.
const WHIZZ_NEAR = 5.25
const WHIZZ_HEAR = 19.5
const WHIZZ_LEVEL = 0.48
// Motor fundamental at hover, Hz. The reference sits near 320; this is a little higher and thinner.
const WHIZZ_PITCH = 380
// Detuned motors, as ratios of the fundamental. Their beats land around 8 to 50 Hz.
const WHIZZ_MOTORS = [1, 1.022, 1.046, 1.13]
// Harmonic amplitudes of one motor, fundamental first.
const WHIZZ_HARMONICS = [1, 0.85, 1, 0.45, 0.32, 0.22, 0.14, 0.09]
const WHIZZ_HISS = 0.55
const WHIZZ_HISS_HZ = 4200
// Doppler, exaggerated so a swoop past the lens bends the pitch you can hear.
const WHIZZ_DOPPLER = 2.5
const SOUND_SPEED = 343
// Suspend the audio clock after this long silent, so it costs nothing while the drone is away.
const WHIZZ_IDLE = 2

function createDroneAudio() {
  let ctx = null
  let failed = false
  let nodes = null
  let quietFor = 0
  let lastLX = 0
  let lastLY = 0
  let lastLZ = 0
  let haveListener = false
  // Camera velocity, smoothed, for the Doppler shift.
  let lvx = 0
  let lvy = 0
  let lvz = 0

  function build() {
    const real = new Float32Array(WHIZZ_HARMONICS.length + 1)
    const imag = new Float32Array(WHIZZ_HARMONICS.length + 1)
    WHIZZ_HARMONICS.forEach((a, i) => {
      imag[i + 1] = a
    })
    const wave = ctx.createPeriodicWave(real, imag)
    const tone = ctx.createBiquadFilter()
    tone.type = 'lowpass'
    tone.frequency.value = 3000
    tone.Q.value = 0.7
    const pan = ctx.createStereoPanner()
    const level = ctx.createGain()
    level.gain.value = 0
    tone.connect(pan)
    pan.connect(level)
    level.connect(outputFor(ctx, 'world'))
    const motors = WHIZZ_MOTORS.map((ratio) => {
      const osc = ctx.createOscillator()
      osc.setPeriodicWave(wave)
      osc.frequency.value = WHIZZ_PITCH * ratio
      const g = ctx.createGain()
      g.gain.value = 1 / WHIZZ_MOTORS.length
      osc.connect(g)
      g.connect(tone)
      osc.start()
      return { osc, ratio }
    })
    const noise = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate)
    const data = noise.getChannelData(0)
    for (let i = 0; i < data.length; i++) data[i] = Math.random() * 2 - 1
    const hiss = ctx.createBufferSource()
    hiss.buffer = noise
    hiss.loop = true
    const band = ctx.createBiquadFilter()
    band.type = 'bandpass'
    band.frequency.value = WHIZZ_HISS_HZ
    band.Q.value = 0.9
    const hissGain = ctx.createGain()
    hissGain.gain.value = WHIZZ_HISS
    hiss.connect(band)
    band.connect(hissGain)
    hissGain.connect(tone)
    hiss.start()
    return { tone, pan, level, motors, band }
  }

  return {
    resume() {
      if (failed) return
      const Ctor = globalThis.AudioContext || globalThis.webkitAudioContext
      if (!Ctor) {
        failed = true
        return
      }
      try {
        if (!ctx) ctx = new Ctor()
        if (!nodes) nodes = build()
        if (ctx.state === 'suspended' && quietFor < WHIZZ_IDLE) ctx.resume().catch(() => {})
      } catch (err) {
        try {
          ctx?.close()
        } catch (closeErr) {}
        ctx = null
        nodes = null
        failed = true
      }
    },
    // dt in real seconds. silent: muted, paused, hidden or riding on the drone itself.
    update(dt, x, y, z, vx, vy, vz, load, l, silent) {
      if (!nodes || !ctx || !(dt > 0)) return
      // The listener's own velocity, from its movement. A jump means a camera cut: start over.
      const jx = l.x - lastLX
      const jy = l.y - lastLY
      const jz = l.z - lastLZ
      lastLX = l.x
      lastLY = l.y
      lastLZ = l.z
      if (!haveListener || jx * jx + jy * jy + jz * jz > 400) {
        haveListener = true
        lvx = lvy = lvz = 0
      } else {
        const k = expK(0.08, dt)
        lvx += (jx / dt - lvx) * k
        lvy += (jy / dt - lvy) * k
        lvz += (jz / dt - lvz) * k
      }
      const dx = x - l.x
      const dy = y - l.y
      const dz = z - l.z
      const d = Math.hypot(dx, dy, dz) || 1e-3
      const near = silent ? 0 : smooth01((WHIZZ_HEAR - d) / (WHIZZ_HEAR - WHIZZ_NEAR))
      if (near <= 0) {
        quietFor += dt
        if (quietFor < WHIZZ_IDLE) {
          try {
            nodes.level.gain.setTargetAtTime(0, ctx.currentTime, 0.06)
          } catch (err) {}
        } else if (ctx.state === 'running') ctx.suspend().catch(() => {})
        return
      }
      if (ctx.state === 'suspended') ctx.resume().catch(() => {})
      quietFor = 0
      // Closing speed along the line between them, positive when it comes at the camera.
      const closing = -((vx - lvx) * dx + (vy - lvy) * dy + (vz - lvz) * dz) / d
      const doppler = clamp(SOUND_SPEED / (SOUND_SPEED - clamp(closing * WHIZZ_DOPPLER, -120, 120)), 0.72, 1.45)
      const pitch = WHIZZ_PITCH * clamp(0.9 + 0.1 * load, 0.86, 1.08) * doppler
      const side = clamp((dx * l.rx + dz * l.rz) / d, -1, 1)
      const now = ctx.currentTime
      try {
        for (const m of nodes.motors) m.osc.frequency.setTargetAtTime(pitch * m.ratio, now, 0.04)
        nodes.band.frequency.setTargetAtTime(WHIZZ_HISS_HZ * doppler, now, 0.04)
        // Duller at the edge of hearing, bright and thin when it is right by the lens.
        nodes.tone.frequency.setTargetAtTime(2400 + near * near * 13000, now, 0.05)
        nodes.pan.pan.setTargetAtTime(side * 0.85, now, 0.05)
        nodes.level.gain.setTargetAtTime(WHIZZ_LEVEL * near * near * clamp(0.85 + 0.15 * load, 0.8, 1.15), now, 0.04)
      } catch (err) {}
    },
  }
}

function clamp(v, a, b) {
  return Math.max(a, Math.min(b, v))
}

function smooth01(t) {
  const u = clamp(t, 0, 1)
  return u * u * (3 - 2 * u)
}

function expK(tau, dt) {
  return 1 - Math.exp(-dt / tau)
}

// The beam is thin, and the climb takes a fraction of a second, so the rise
// starts while the arch is still ahead.
function archAhead(x, z, fx, fz) {
  if (nearStartArch(x, z)) return true
  for (let d = 12; d <= 36; d += 12) {
    if (nearStartArch(x + fx * d, z + fz * d)) return true
  }
  return false
}

export async function createDrone(scene) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  const visual = gltf.scene
  // The glTF already scales the mesh by 0.01. Fit the loaded bounds, don't scale the raw vertices.
  visual.updateMatrixWorld(true)
  const fitted = new THREE.Box3().setFromObject(visual)
  const fittedSize = fitted.getSize(new THREE.Vector3())
  const longest = Math.max(fittedSize.x, fittedSize.y, fittedSize.z) || 1
  visual.scale.multiplyScalar(SPAN / longest)
  visual.updateMatrixWorld(true)
  const box = new THREE.Box3().setFromObject(visual)
  visual.position.sub(box.getCenter(new THREE.Vector3()))
  visual.traverse((object) => {
    if (!object.isMesh) return
    object.castShadow = true
    object.receiveShadow = true
    // Sketchfab left a pile of unused UV sets with huge coordinates.
    const geo = object.geometry
    if (!geo) return
    for (const name of Object.keys(geo.attributes)) {
      if (name !== 'position' && name !== 'normal' && name !== 'uv') geo.deleteAttribute(name)
    }
  })

  const root = new THREE.Group()
  root.name = 'RaceDrone'
  root.visible = false
  root.add(visual)
  scene.add(root)

  const blades = []
  visual.traverse((object) => {
    if (object.name.startsWith('Rotor')) blades.push(object)
  })
  const discMap = new THREE.TextureLoader().load(ROTOR_DISC_URL)
  discMap.colorSpace = THREE.SRGBColorSpace
  discMap.anisotropy = 8
  const discMaterial = new THREE.MeshBasicMaterial({
    map: discMap,
    transparent: true,
    depthWrite: false,
    side: THREE.DoubleSide,
  })
  const discGeometry = new THREE.PlaneGeometry(ROTOR_DISC_SPAN, ROTOR_DISC_SPAN)
  // Each pivot takes the blade's place and name, so the spin below still reads CW/CCW from it.
  const rotors = blades.map((blade) => {
    blade.visible = false
    const pivot = new THREE.Group()
    pivot.name = blade.name
    pivot.position.copy(blade.position)
    pivot.position.y += ROTOR_DISC_Y
    const disc = new THREE.Mesh(discGeometry, discMaterial)
    disc.name = `${blade.name}_Disc`
    disc.rotation.x = -Math.PI / 2
    disc.renderOrder = 2
    pivot.add(disc)
    blade.parent.add(pivot)
    return pivot
  })

  const audio = createDroneAudio()
  let phase = 'wait'
  let phaseT = 0
  let phaseDur = FIRST_WAIT
  let side = 1
  let exitSide = -1
  let wasLive = false
  let clock = 0
  let hfx = 0
  let hfz = 1
  let yawRate = 0
  let spinPhase = 0
  // Achieved acceleration from thrust (gravity already balanced out).
  let ax = 0
  let ay = 0
  let az = 0
  // Smoothed car acceleration, for feed-forward.
  let cax = 0
  let cay = 0
  let caz = 0
  let lastVX = 0
  let lastVY = 0
  let lastVZ = 0
  const upV = new THREE.Vector3()
  const fwdV = new THREE.Vector3()
  const rightV = new THREE.Vector3()
  const basis = new THREE.Matrix4()
  let px = 0
  let py = 30
  let pz = 0
  let pvx = 0
  let pvy = 0
  let pvz = 0

  function awaySlot() {
    return { lead: AWAY_LEAD, side: AWAY_SIDE * side, alt: AWAY_ALT }
  }

  function trackSlot(wobble) {
    const n = wobble ? 1 : 0
    return {
      lead: TRACK_LEAD + Math.sin(clock * 0.9) * 1.6 * n,
      side: (TRACK_SIDE + Math.sin(clock * 1.35 + 0.6) * 1.05 * n) * side,
      alt: TRACK_ALT + Math.sin(clock * 1.1) * 0.4 * n,
    }
  }

  function blendSlot(a, b, e, dip) {
    return {
      lead: a.lead + (b.lead - a.lead) * e,
      side: a.side + (b.side - a.side) * e,
      alt: a.alt + (b.alt - a.alt) * e - dip,
    }
  }

  function desired() {
    const e = smooth01(phaseDur > 0 ? phaseT / phaseDur : 1)
    if (phase === 'wait') return awaySlot()
    if (phase === 'in') return blendSlot(awaySlot(), trackSlot(false), e, Math.sin(e * Math.PI) * 2.2)
    if (phase === 'track') return trackSlot(true)
    return blendSlot(
      trackSlot(false),
      { lead: AWAY_LEAD, side: AWAY_SIDE * exitSide, alt: AWAY_ALT },
      e,
      Math.sin(e * Math.PI) * 1.2,
    )
  }

  function advance() {
    phaseT = 0
    if (phase === 'wait') {
      phase = 'in'
      phaseDur = IN_TIME
      return
    }
    if (phase === 'in') {
      phase = 'track'
      phaseDur = TRACK_MIN + Math.random() * TRACK_VAR
      return
    }
    if (phase === 'track') {
      phase = 'out'
      phaseDur = OUT_TIME
      exitSide = -side
      return
    }
    side = exitSide
    phase = 'wait'
    phaseDur = WAIT_MIN + Math.random() * WAIT_VAR
  }

  // Model +Z is the nose. Yaw matches the truck: forward is (sin yaw, cos yaw).
  // The body's up axis follows the thrust vector, so it leans into whatever it is doing.
  function orient(tx, ty, tz) {
    upV.set(tx, ty, tz)
    if (upV.lengthSq() < 1e-6) upV.set(0, 1, 0)
    upV.normalize()
    // Never tip past the tilt limit on screen, whatever a clamp let through.
    const minUp = Math.cos(SPORT_TILT + 0.05)
    if (upV.y < minUp) {
      const h = Math.hypot(upV.x, upV.z) || 1
      const sh = Math.sqrt(1 - minUp * minUp)
      upV.set((upV.x / h) * sh, minUp, (upV.z / h) * sh)
    }
    fwdV.set(hfx, 0, hfz)
    fwdV.addScaledVector(upV, -fwdV.dot(upV)).normalize()
    rightV.crossVectors(upV, fwdV)
    basis.makeBasis(rightV, upV, fwdV)
    root.quaternion.setFromRotationMatrix(basis)
  }

  function snapSlot(slot, sample) {
    const yaw = sample.yaw || 0
    const fx = Math.sin(yaw)
    const fz = Math.cos(yaw)
    px = sample.carX + fx * slot.lead + fz * slot.side
    pz = sample.carZ + fz * slot.lead - fx * slot.side
    py = Math.max(sample.carY + slot.alt, terrainHeight(px, pz) + MIN_ALT)
    pvx = sample.velX || 0
    pvy = sample.velY || 0
    pvz = sample.velZ || 0
    lastVX = pvx
    lastVY = pvy
    lastVZ = pvz
    ax = ay = az = 0
    cax = cay = caz = 0
    yawRate = 0
    hfx = fx
    hfz = fz
    root.position.set(px, py, pz)
    orient(0, G, 0)
  }

  // Will the drone's own path, or its slot's, cross the arch in the next few seconds?
  function archInPath(tx, tz, fx, fz) {
    if (archAhead(tx, tz, fx, fz) || nearStartArch(px, pz, ARCH_PAD)) return true
    for (let t = ARCH_LOOK_STEP; t <= ARCH_LOOK; t += ARCH_LOOK_STEP) {
      if (nearStartArch(px + pvx * t, pz + pvz * t, ARCH_PAD)) return true
    }
    return false
  }

  // The camera's position and right vector, for the whizz.
  const listen = { x: 0, y: 0, z: 0, rx: 1, rz: 0 }

  return {
    root,
    resume() {
      audio.resume()
    },
    reset() {
      phase = 'wait'
      phaseT = 0
      phaseDur = FIRST_WAIT
      side = Math.random() < 0.5 ? 1 : -1
      exitSide = -side
      wasLive = false
      clock = 0
      root.visible = false
    },
    update(dt, sample) {
      const live = !!sample.live && Number.isFinite(sample.carX)
      if (sample.listen) {
        listen.x = sample.listen.x
        listen.y = sample.listen.y
        listen.z = sample.listen.z
        listen.rx = sample.listen.rx
        listen.rz = sample.listen.rz
      }
      if (!live) {
        wasLive = false
        root.visible = false
        audio.update(dt, px, py, pz, 0, 0, 0, 1, listen, true)
        return
      }
      if (!wasLive) {
        wasLive = true
        phase = 'wait'
        phaseT = 0
        phaseDur = FIRST_WAIT
        snapSlot(awaySlot(), sample)
      }
      root.visible = true

      const step = sample.paused ? 0 : clamp(dt, 0, 0.05)
      clock += step
      // Rotors run a little faster under load.
      const load = Math.hypot(ax, ay + G, az) / G
      spinPhase += step * ROTOR_SPIN * clamp(0.85 + 0.15 * load, 0.8, 1.15)
      for (const rotor of rotors) {
        rotor.rotation.y = rotor.name.startsWith('RotorCCW') ? -spinPhase : spinPhase
      }
      if (!sample.paused) {
        phaseT += step
        if (phaseT >= phaseDur) advance()
      }

      const yaw = sample.yaw || 0
      const fx = Math.sin(yaw)
      const fz = Math.cos(yaw)
      const slot = desired()
      const tx = sample.carX + fx * slot.lead + fz * slot.side
      const tz = sample.carZ + fz * slot.lead - fx * slot.side
      let ty = sample.carY + slot.alt
      const ground = terrainHeight(tx, tz)
      if (ty < ground + MIN_ALT) ty = ground + MIN_ALT
      // Terrain coming up under its own path.
      for (let t = 0.5; t <= 1.5; t += 0.5) {
        const g = terrainHeight(px + pvx * t, pz + pvz * t) + MIN_ALT
        if (ty < g) ty = g
      }
      const clearing = archInPath(tx, tz, fx, fz)
      if (clearing) ty = Math.max(ty, ground + ARCH_CLEAR, terrainHeight(px, pz) + ARCH_CLEAR)
      // Hop over the truck rather than through it.
      const cdx = px - sample.carX
      const cdz = pz - sample.carZ
      const carNear = cdx * cdx + cdz * cdz < 25
      if (carNear) ty = Math.max(ty, sample.carY + 3)

      if (step > 0) {
        const vx = sample.velX || 0
        const vy = sample.velY || 0
        const vz = sample.velZ || 0
        // Car acceleration, smoothed and capped so a respawn or a landing doesn't yank the drone.
        const k = expK(CAR_ACC_TAU, step)
        cax += (clamp((vx - lastVX) / step, -12, 12) - cax) * k
        cay += (clamp((vy - lastVY) / step, -12, 12) - cay) * k
        caz += (clamp((vz - lastVZ) / step, -12, 12) - caz) * k
        lastVX = vx
        lastVY = vy
        lastVZ = vz

        // Cascaded like a real flight controller: slot error asks for a velocity
        // (capped, relative to the car), and velocity error asks for a tilt. Capping the
        // velocity is what stops a saturated drone orbiting its slot instead of closing in.
        const omega = phase === 'track' ? TRACK_OMEGA : AWAY_OMEGA
        const kv = 2 * SLOT_ZETA * omega
        const kp = omega / (2 * SLOT_ZETA)
        let rvx = kp * (tx - px)
        let rvz = kp * (tz - pz)
        const rv = Math.hypot(rvx, rvz)
        if (rv > REL_SPEED) {
          rvx *= REL_SPEED / rv
          rvz *= REL_SPEED / rv
        }
        let cx = kv * (vx + rvx - pvx) + cax * CAR_ACC_FF
        let cz = kv * (vz + rvz - pvz) + caz * CAR_ACC_FF
        // Height holds stiffer than the slot, and harder still when something is in the way.
        const urgent = (clearing || carNear) && py < ty - 0.3
        const yOmega = urgent ? 3.2 : omega * 1.1
        const rvy = clamp((yOmega / 2) * (ty - py), -SINK_SPEED, CLIMB_SPEED)
        let cy = 2 * yOmega * (vy + rvy - pvy) + cay * CAR_ACC_FF
        // Turbulence.
        cx += (Math.sin(clock * 1.7 + 0.3) * 0.6 + Math.sin(clock * 4.3 + 1.1) * 0.4) * GUST
        cz += (Math.sin(clock * 1.3 + 2.1) * 0.6 + Math.sin(clock * 3.7 + 0.4) * 0.4) * GUST
        cy += (Math.sin(clock * 2.1 + 0.8) * 0.6 + Math.sin(clock * 5.3 + 2.6) * 0.4) * GUST * 0.6

        cy = clamp(cy, -MAX_SINK, MAX_CLIMB)
        // Climbing hard steals thrust from tilt, so it can't also turn as hard.
        const slotErr = Math.hypot(tx - px, tz - pz)
        const tilt = MAX_TILT + (SPORT_TILT - MAX_TILT) * smooth01((slotErr - 4) / SPORT_ERR)
        const hLim = G * Math.tan(tilt) * clamp(1 - Math.max(0, cy) / (MAX_CLIMB * 3), 0.75, 1)
        const h = Math.hypot(cx, cz)
        if (h > hLim) {
          cx *= hLim / h
          cz *= hLim / h
        }

        // The airframe takes a moment to tilt onto the new thrust vector.
        const ka = expK(ATT_TAU, step)
        ax += (cx - ax) * ka
        ay += (cy - ay) * ka
        az += (cz - az) * ka

        pvx += ax * step
        pvy += ay * step
        pvz += az * step
        px += pvx * step
        py += pvy * step
        pz += pvz * step

        // Last-resort floors. The planning above should keep these from ever firing.
        const floorY = terrainHeight(px, pz) + 1
        if (py < floorY) {
          py = floorY
          if (pvy < 0) pvy = 0
        }
        if (nearStartArch(px, pz)) {
          const safe = terrainHeight(px, pz) + ARCH_HARD
          if (py < safe) {
            py = safe
            if (pvy < 0) pvy = 0
          }
        }
        if (cdx * cdx + cdz * cdz < 9 && py < sample.carY + 1.8) {
          py = sample.carY + 1.8
          if (pvy < 0) pvy = 0
        }

        // Heading: face where it's flying, turned with a limited, eased yaw rate.
        const sp = Math.hypot(pvx, pvz)
        const aimX = sp > 3 ? pvx : fx
        const aimZ = sp > 3 ? pvz : fz
        const want = Math.atan2(aimX, aimZ)
        const cur = Math.atan2(hfx, hfz)
        const err = Math.atan2(Math.sin(want - cur), Math.cos(want - cur))
        const rateT = clamp(err * 2.2, -YAW_RATE_MAX, YAW_RATE_MAX)
        yawRate += clamp(rateT - yawRate, -YAW_ACC * step, YAW_ACC * step)
        const next = cur + yawRate * step
        hfx = Math.sin(next)
        hfz = Math.cos(next)
      }
      root.position.set(px, py, pz)
      orient(ax, ay + G, az)
      audio.update(dt, px, py, pz, pvx, pvy, pvz, load, listen, !!(sample.paused || sample.silent))
    },
  }
}

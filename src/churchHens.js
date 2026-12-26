// Three flocks of hens on the road round the mission church: beside it on the way in, in the hairpin behind it
// and on the way out. How they behave is in hens.js, their sounds in henSound.js. Trucks can never touch them.
import { RoadsideHens } from './hens.js'
import { HenSounds } from './henSound.js'
import { GLTFLoader } from './loaders.js'
import { settings } from './settings.js'
import { pointAtS, terrainHeight } from './track.js'

// The road round the church, in metres along the lap.
const FROM = 340
const TO = 590
// Each flock: where along the lap, and how far from the middle of the road, + toward the church. They stand on the side
// where the player and the rivals drive least, halfway out to the fence or barrier there. radius: how far they wander.
const FLOCKS = [
  { s: 408, lateral: 5.75, radius: 2.4 },
  { s: 465, lateral: -4.15, radius: 1.6 },
  { s: 522, lateral: 5.75, radius: 2.4 },
]
// How far out they may go. Outer side: inside the barriers and cones, from 5.8 m. Church side: inside the fences, at 9 m.
const EDGE = 5.3
export const CHURCH_EDGE = 8.2
// Metres from the camera: full volume within NEAR, silent past FAR.
const NEAR = 12
const FAR = 80
const LEVEL = 0.75

// The rivals and Buzz remark on it when a hen comes this near the middle of the player's truck, 3.4 m from its side, at
// this speed or more (m, m/s). Nearly every lap has a flock that gets that close.
const CLOSE = 4.5
const FAST = 8
// He has to be this far from every hen before the next pass counts (m).
const GONE = 15

export function placeHens(hens) {
  const road = []
  for (let s = FROM; s <= TO; s += 2) {
    const { x, z, fx, fz } = pointAtS(s)
    // sx, sz: toward the church.
    road.push({ x, z, sx: fz, sz: -fx, edge: CHURCH_EDGE })
  }
  hens.road = road
  for (const { s, lateral, radius } of FLOCKS) {
    const p = pointAtS(s)
    hens.addFlock(p.x + p.fz * lateral, p.z - p.fx * lateral, radius)
  }
}

export const HEN_CONFIG = { maxRoadDistance: EDGE }

// onDust: juice.scuff, the same dust the tires raise.
export async function createChurchHens(scene, onDust) {
  const model = await new GLTFLoader().loadAsync('/models/hen.glb')
  model.scene.traverse((o) => {
    if (o.isMesh) o.castShadow = o.receiveShadow = true
  })
  const ear = { x: 0, y: 0, z: 0 }
  let sounds = null
  const hens = new RoadsideHens({
    scene,
    model,
    getGroundHeight: terrainHeight,
    config: HEN_CONFIG,
    onDust,
    onSound(type, at) {
      if (!sounds || !settings.sound) return
      const d = Math.hypot(at.x - ear.x, at.y - ear.y, at.z - ear.z)
      const near = Math.min(1, (FAR - d) / (FAR - NEAR))
      if (near > 0) sounds.play(type, near ** 1.5)
    },
  })
  placeHens(hens)
  let closePasses = 0
  let passing = false
  function watchPlayer({ model: { position }, velocity }) {
    let nearest = Infinity
    for (const { pos } of hens.hens) nearest = Math.min(nearest, Math.hypot(pos.x - position.x, pos.z - position.z))
    if (nearest > GONE) passing = false
    else if (!passing && nearest < CLOSE && Math.hypot(velocity.x, velocity.z) > FAST) {
      passing = true
      closePasses++
    }
  }
  return {
    hens,
    // How many times the player has driven very close past them, for rivalTalk.js.
    get closePasses() { return closePasses },
    // After a tap or key: browsers allow no sound before that.
    resume() {
      if (sounds) sounds.resume()
      else sounds = new HenSounds(LEVEL)
    },
    // trucks: the player's first, then the rivals', each with model and velocity.
    update(dt, camera, trucks) {
      Object.assign(ear, { x: camera.position.x, y: camera.position.y, z: camera.position.z })
      hens.update(dt, camera.position, trucks)
      if (dt) watchPlayer(trucks[0])
    },
    // For the VFX tab: a hen's worth of feathers and noise at a truck, wherever it is.
    feathers(at) {
      hens.onDust(at, hens.config.scale, 5)
      hens.fx.burst(at, hens.config.scale, hens.config.featherBurst[1], hens.config.featherHeight)
      hens.onSound('startled', at)
      hens.onSound('flap', at)
    },
  }
}

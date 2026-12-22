// Dust hanging in the air of the jungle: small motes that catch the sun, and big faint clouds between the
// plants. They give the air some depth to drive through. Nothing here reacts to the trucks.
//
// Every mote and cloud has a fixed home and wanders round it in the shader, so the processor only moves a
// clock. A stretch is one draw for its motes and one for its clouds, and none when the camera is far from it.
import * as THREE from 'three/webgpu'
import {
  cameraPosition, cameraViewMatrix, cameraWorldMatrix, cos, dot, float, floor, instancedBufferAttribute, mix, mod, normalize,
  positionGeometry, sin, smoothstep, texture, uniform, uv, varying, vec2, vec3, vec4,
} from 'three/tsl'
import { aoVeil } from './aoMarks.js'
import { LOOK } from './look.js'
import { PUFF_ACROSS, PUFF_GAIN, PUFF_SHAPES, PUFF_SPAN, puffGeometry, puffTexture } from './puffs.js'
import { pointAtS, terrainHeight } from './track.js'

// Stretches of the lap with dusty air. from and to are meters into the lap, side is the range in meters left
// of the middle of the road (minus is right), up is above the ground. The high camera rides about 10 m up,
// so motes reach above it: those that pass close to the lens give most of the depth.
// Each stretch has its own seed, so changing one leaves the others as they were.
const STRETCHES = [
  { seed: 4711, zones: [
    // The green park inside the beach loop, until the plants give way to the finish straight.
    { from: 1166, to: 1326, motes: { count: 2600, side: [-27, 10], up: [0.4, 11] }, clouds: { count: 34, side: [-26, -5], up: [2, 5] } },
    // The lawns on the sea side, where the road comes off the bridge.
    { from: 1160, to: 1212, motes: { count: 0 }, clouds: { count: 8, side: [6, 20], up: [2, 4] } },
  ] },
  { seed: 1492, zones: [
    // The end of the ocean drive: the grass on the inland side, and over the road.
    { from: 758, to: 828, motes: { count: 1050, side: [-28, 7], up: [0.4, 11] }, clouds: { count: 13, side: [-27, -8], up: [2, 5] } },
    // The palms on the sea side, past the barrier. The water ends just before.
    { from: 793, to: 822, motes: { count: 220, side: [7, 24], up: [0.4, 11] }, clouds: { count: 5, side: [9, 21], up: [2, 4] } },
  ] },
]
// Further than this from the box round a stretch, none of it is drawn.
const DRAW_RANGE = 90

const MOTE_SIZE = [0.07, 0.24]
const CLOUD_SIZE = [10, 17]
// Looks beige in the game: the color grade adds a lot of blue. Not yellow, which is the player's.
const MOTE_COLOR = [1, 0.63, 0.27]
const CLOUD_COLOR = [0.95, 0.74, 0.45]
const MOTE_ALPHA = 0.75
// Clouds stack up when you look along the park: at 0.2 they washed out the barrier and the road ahead.
const CLOUD_ALPHA = 0.1

const clock = uniform(0)
const moteAmount = uniform(LOOK.dustMotes)
const cloudAmount = uniform(LOOK.dustClouds)

// From applyLook (game/sky.js).
export function setAmbientDust(motes, clouds) {
  moteAmount.value = motes
  cloudAmount.value = clouds
}

function mulberry32(seed) {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Highest ground under a cloud, so on a slope it fades out before the uphill side cuts it.
function groundUnder(x, z, reach) {
  let top = terrainHeight(x, z)
  for (const [dx, dz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) top = Math.max(top, terrainHeight(x + dx * reach, z + dz * reach))
  return top
}

// home: x, y, z, size. traits: four random numbers, 0 to 1. floor: the ground below.
function scatter(zones, kind, sizes, rand) {
  const home = []
  const traits = []
  const floors = []
  const pick = ([a, b]) => a + (b - a) * rand()
  for (const zone of zones) {
    const { count, side, up } = zone[kind]
    for (let i = 0; i < count; i++) {
      const road = pointAtS(pick([zone.from, zone.to]))
      const off = pick(side)
      const x = road.x + road.fz * off
      const z = road.z - road.fx * off
      // Squared, so most are small and a few are large.
      const size = sizes[0] + (sizes[1] - sizes[0]) * rand() ** 2
      const ground = kind === 'clouds' ? groundUnder(x, z, size * 0.3) : terrainHeight(x, z)
      floors.push(ground)
      home.push(x, ground + pick(up), z, size)
      traits.push(rand(), rand(), rand(), rand())
    }
  }
  return {
    count: floors.length,
    floorNode: instancedBufferAttribute(new THREE.InstancedBufferAttribute(new Float32Array(floors), 1)),
    home: new Float32Array(home),
    homeNode: instancedBufferAttribute(new THREE.InstancedBufferAttribute(new Float32Array(home), 4)),
    traitNode: instancedBufferAttribute(new THREE.InstancedBufferAttribute(new Float32Array(traits), 4)),
  }
}

// A slow wander: two waves an axis, so the path never visibly repeats.
function wander(traits, reach, pace) {
  const phase = traits.mul(Math.PI * 2)
  const t = clock.mul(pace).mul(traits.w.mul(0.6).add(0.7))
  return vec3(
    sin(t.add(phase.x)).add(sin(t.mul(2.3).add(phase.y)).mul(0.35)),
    sin(t.mul(0.8).add(phase.z)).mul(0.6).add(sin(t.mul(1.9).add(phase.x)).mul(0.25)),
    sin(t.mul(0.9).add(phase.y)).add(sin(t.mul(2.1).add(phase.z)).mul(0.35)),
  ).mul(reach)
}

const depthOf = (at) => cameraViewMatrix.mul(vec4(at, 1)).z.negate()
// 1 looking into the sun, where dust in the air lights up, and 0 with the sun behind.
const towardSun = (at, sun) => dot(normalize(at.sub(cameraPosition)), sun).mul(0.5).add(0.5).pow(3)

function moteMaterial(dust, sun) {
  const material = aoVeil(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false }))
  const { homeNode: home, traitNode: traits } = dust
  const at = home.xyz.add(wander(traits, 0.8, 0.45))
  const depth = depthOf(at)
  // Never thinner than about two pixels, or it flickers: it gets fainter instead.
  const size = home.w.max(depth.mul(0.0022))
  const thin = home.w.div(size)
  const seen = smoothstep(float(0.5), float(1.6), depth).mul(float(1).sub(smoothstep(float(45), float(85), depth)))
  // Turning in the light: dim most of the time, with a short bright glint.
  const glint = sin(clock.mul(traits.y.mul(1.4).add(0.8)).add(traits.x.mul(40))).mul(0.5).add(0.5).pow(5)
  const sunny = towardSun(at, sun)
  const alpha = seen.mul(thin).mul(glint.mul(0.6).add(0.4)).mul(moteAmount).mul(MOTE_ALPHA)
  material.positionNode = at
  // Zero size once faded, so it draws no pixels.
  material.scaleNode = size.mul(alpha.greaterThan(0.004).select(float(1), float(0)))
  material.colorNode = varying(vec3(...MOTE_COLOR).mul(glint.mul(sunny.mul(1.2).add(0.5)).add(0.9)))
  // A small core in a soft glow. A plain dot reads as snow.
  const disc = float(1).sub(uv().sub(0.5).length().mul(2)).max(0)
  material.opacityNode = disc.mul(disc).mul(varying(alpha)).clamp(0, 1)
  return material
}

function cloudMaterial(dust, sun, puffs) {
  const material = aoVeil(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false }))
  const { homeNode: home, traitNode: traits } = dust
  const at = home.xyz.add(wander(traits, 2.2, 0.16))
  const depth = depthOf(at)
  // Gone well before it reaches the lens: a cloud over the whole picture costs the most and only greys it.
  const seen = smoothstep(float(3), float(12), depth)
  const alpha = seen.mul(sin(clock.mul(0.22).add(traits.x.mul(40))).mul(0.25).add(0.75)).mul(cloudAmount).mul(CLOUD_ALPHA)
  material.positionNode = at
  material.scaleNode = home.w.mul(alpha.greaterThan(0.002).select(float(1), float(0)))
  const turn = traits.y.mul(Math.PI * 2).add(clock.mul(traits.z.sub(0.5)).mul(0.06))
  material.rotationNode = turn
  const shape = floor(traits.w.mul(PUFF_SHAPES)).min(PUFF_SHAPES - 1)
  const tile = vec2(mod(shape, PUFF_ACROSS), floor(shape.div(PUFF_ACROSS)))
  const puffUv = varying(positionGeometry.xy.div(PUFF_SPAN).add(0.5).add(tile).div(PUFF_ACROSS))
  // Height over the ground across the cloud, fading to nothing before the ground can cut a line through it.
  const corner = positionGeometry.xy.mul(home.w)
  const right = corner.x.mul(cos(turn)).sub(corner.y.mul(sin(turn)))
  const upward = corner.x.mul(sin(turn)).add(corner.y.mul(cos(turn)))
  const height = varying(at.y.add(right.mul(cameraWorldMatrix.element(0).y)).add(upward.mul(cameraWorldMatrix.element(1).y)).sub(dust.floorNode))
  const lifted = smoothstep(float(0.2), float(3.5), height)
  material.colorNode = varying(vec3(...CLOUD_COLOR).mul(mix(float(0.85), float(1.25), towardSun(at, sun))))
  material.opacityNode = texture(puffs, puffUv).r.mul(varying(alpha.mul(PUFF_GAIN))).mul(lifted).clamp(0, 1)
  return material
}

function createStretch(scene, { seed, zones }, sun, puffs) {
  const rand = mulberry32(seed)
  const motes = scatter(zones, 'motes', MOTE_SIZE, rand)
  const clouds = scatter(zones, 'clouds', CLOUD_SIZE, rand)

  const layer = (name, dust, material, geometry, renderOrder) => {
    const sprite = new THREE.Sprite(material)
    if (geometry) sprite.geometry = geometry
    sprite.name = name
    sprite.count = dust.count
    sprite.frustumCulled = false
    sprite.renderOrder = renderOrder
    scene.add(sprite)
    return sprite
  }
  // Clouds first, so motes shine in front of them, and both under the dust the trucks throw up.
  const cloudLayer = layer('Dust clouds', clouds, cloudMaterial(clouds, sun, puffs), puffGeometry(), 1)
  const moteLayer = layer('Dust motes', motes, moteMaterial(motes, sun), null, 1.5)

  const box = new THREE.Box3()
  const point = new THREE.Vector3()
  for (const { home } of [motes, clouds]) {
    for (let i = 0; i < home.length; i += 4) box.expandByPoint(point.fromArray(home, i))
  }
  return {
    update(camera) {
      const near = box.distanceToPoint(camera.position) < DRAW_RANGE
      moteLayer.visible = near && moteAmount.value > 0
      cloudLayer.visible = near && cloudAmount.value > 0
    },
  }
}

// sunDir points at the sun and is kept up to date by the sky.
export function createAmbientDust(scene, sunDir) {
  const sun = uniform(sunDir)
  const puffs = puffTexture()
  const stretches = STRETCHES.map((stretch) => createStretch(scene, stretch, sun, puffs))
  return {
    update(dt, camera) {
      clock.value += dt
      for (const stretch of stretches) stretch.update(camera)
    },
  }
}

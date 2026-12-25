// Water thrown up out of a puddle by a tire: torn shreds of a thin sheet, fine drops and mist. The surf's spray
// (surf.js) is made for waves meters high, and reads as white blobs this close to the ground.
// Each bit flies on its own in the vertex shader, so only new ones are written.
import * as THREE from 'three/webgpu'
import {
  attribute, cameraPosition, cameraViewMatrix, exp, float, floor, length, max, mix, mod, normalize, positionGeometry,
  smoothstep, step, texture, uv, varying, vec2, vec3,
} from 'three/tsl'
import { aoVeil } from './aoMarks.js'

export const SHRED = 0
export const DROPS = 1
export const MIST = 2

const G = 9.8
// How solid each looks where it is thickest.
const SHRED_THICK = 0.62
const DROP_THICK = 0.9
const MIST_THICK = 0.3
// Seconds of flight each bit is smeared over, and the most times longer that makes it.
const SMEAR = 0.075
const SMEAR_MAX = 1.7
// Thin water shows what is behind it, a little cool. Where it is whipped up it is white.
const THIN = vec3(0.5, 0.61, 0.65)
const WHITE = vec3(0.93, 0.96, 0.97)

// ACROSS x ACROSS pictures, the way of flight along x. The lower half are shreds, the upper half loose drops.
// r: how much water covers the spot, which stays right when seen small. g: mist. b: what goes last as it breaks up.
const ACROSS = 4
const TILE = 128
function sprayShapes() {
  const size = TILE * ACROSS
  const water = new Float32Array(size * size)
  const data = new Uint8Array(size * size * 4)
  const ease = (t) => t * t * (3 - 2 * t)
  // Remembered, as the noise asks for the same corners over and over. They lie between -5 and 574.
  const SPAN = 640
  const BELOW = 16
  const corners = new Float64Array(SPAN * SPAN).fill(-1)
  const hash = (i, j) => {
    const at = (i + BELOW) * SPAN + j + BELOW
    if (corners[at] >= 0) return corners[at]
    const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453
    return (corners[at] = s - Math.floor(s))
  }
  const noise = (x, y) => {
    const i = Math.floor(x)
    const j = Math.floor(y)
    const u = ease(x - i)
    const v = ease(y - j)
    const a = hash(i, j) + (hash(i + 1, j) - hash(i, j)) * u
    const b = hash(i, j + 1) + (hash(i + 1, j + 1) - hash(i, j + 1)) * u
    return a + (b - a) * v
  }
  // A drop with a soft rim, `long` times longer than it is wide.
  const drop = (ox, oy, x, y, r, long, thick) => {
    for (let j = Math.max(0, Math.floor(y - r - 1)); j <= Math.min(TILE - 1, y + r + 1); j++) {
      for (let i = Math.max(0, Math.floor(x - r * long - 1)); i <= Math.min(TILE - 1, x + r * long + 1); i++) {
        const cover = Math.min(1, Math.max(0, (1 - Math.hypot((i - x) / long, j - y) / (r + 0.5)) * (r + 0.5)))
        const n = (oy + j) * size + ox + i
        water[n] = Math.max(water[n], cover * thick)
      }
    }
  }
  for (let t = 0; t < ACROSS * ACROSS; t++) {
    const ox = (t % ACROSS) * TILE
    const oy = Math.floor(t / ACROSS) * TILE
    const shred = t < (ACROSS * ACROSS) / 2
    for (let j = 0; j < TILE; j++) {
      for (let i = 0; i < TILE; i++) {
        const n = (oy + j) * size + ox + i
        const x = (i + 0.5) / TILE
        const y = (j + 0.5) / TILE
        const far = Math.hypot(x - 0.5, y - 0.5) * 2
        // Nothing reaches the edge of the picture, or its square would show.
        const rim = ease(Math.min(1, Math.max(0, (1 - far) / 0.45)))
        const seed = t * 37
        const bend = (noise(x * 3 + seed, y * 3) - 0.5) * 0.5
        if (shred) {
          // Strings of water where two noises cross their middle, on a thin film full of holes.
          const strings = Math.max(
            1 - Math.abs(noise(x * 4.5 + seed, (y + bend) * 9) - 0.5) * 8,
            (1 - Math.abs(noise(x * 11 + seed + 9, (y + bend) * 17) - 0.5) * 6) * 0.65,
          )
          const film = (noise(x * 4 + seed + 5, (y + bend) * 9) - 0.42) * 1.1
          const ragged = noise(x * 6 + seed + 21, y * 8) * 0.6 + noise(x * 15 + seed, y * 19) * 0.4
          const torn = ease(Math.min(1, Math.max(0, (ragged + rim * 0.75 - 0.72) / 0.35)))
          water[n] = Math.min(1, Math.max(0, strings) * 0.8 + Math.max(0, film) * 0.45) * torn * rim
        }
        const wisps = noise(x * 4 + seed, y * 4 + bend * 5) * 0.55 + noise(x * 9 + seed, y * 9) * 0.3 + noise(x * 19, y * 19 + seed) * 0.15
        data[n * 4 + 1] = Math.min(1, Math.max(0, (wisps - 0.25) * 1.7)) * rim * 255
        data[n * 4 + 2] = (noise(x * 7 + seed + 3, y * 9) * 0.65 + noise(x * 17 + seed, y * 21) * 0.35) * 255
      }
    }
    // Many tiny drops and a few larger.
    for (let k = 0; k < (shred ? 80 : 130); k++) {
      const a = Math.random() * Math.PI * 2
      const far = Math.sqrt(Math.random()) * 58
      const r = 0.45 + 1.9 * Math.random() ** 4
      drop(ox, oy, 64 + Math.cos(a) * far, 64 + Math.sin(a) * far, r, 1 + Math.random() * 1.2, 0.55 + Math.random() * 0.45)
    }
  }
  for (let n = 0; n < size * size; n++) {
    data[n * 4] = water[n] * 255
    data[n * 4 + 3] = 255
  }
  const map = new THREE.DataTexture(data, size, size)
  map.magFilter = THREE.LinearFilter
  map.minFilter = THREE.LinearMipmapLinearFilter
  map.generateMipmaps = true
  map.anisotropy = 4
  map.needsUpdate = true
  return map
}

// count: how many bits can be in the air at once.
export function createPuddleSpray(time, count) {
  const quad = new THREE.PlaneGeometry(1, 1)
  const geometry = new THREE.InstancedBufferGeometry()
  geometry.index = quad.index
  geometry.setAttribute('position', quad.attributes.position)
  geometry.setAttribute('uv', quad.attributes.uv)
  geometry.instanceCount = count
  const attr = (name) => {
    const a = new THREE.InstancedBufferAttribute(new Float32Array(count * 4), 4).setUsage(THREE.DynamicDrawUsage)
    geometry.setAttribute(name, a)
    return a
  }
  const from = attr('sprayFrom') // where, and when
  const throwing = attr('sprayThrow') // m/s, and seconds to live
  const look = attr('sprayLook') // size, which picture, mist (1) or water (0), drag
  from.array.fill(-1e3)
  throwing.array.fill(1)

  const material = aoVeil(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: true }))
  const born = attribute('sprayFrom', 'vec4')
  const go = attribute('sprayThrow', 'vec4')
  const kind = attribute('sprayLook', 'vec4')
  const soft = kind.z
  const age = max(time.sub(born.w), 0)
  const life = age.div(go.w)
  const alive = step(life, 1).mul(step(0.0001, age))
  // Thrown, slowed by the air and pulled down: mist hangs, water falls.
  const slowed = exp(age.mul(kind.w).negate())
  const carried = slowed.oneMinus().div(kind.w)
  const pull = mix(float(G), float(1.1), soft)
  const centre = born.xyz.add(go.xyz.mul(carried)).sub(vec3(0, pull.mul(age.sub(carried)).div(kind.w), 0))
  const speed = go.xyz.mul(slowed).sub(vec3(0, pull.mul(carried), 0))
  const right = vec3(cameraViewMatrix[0].x, cameraViewMatrix[1].x, cameraViewMatrix[2].x)
  const up = vec3(cameraViewMatrix[0].y, cameraViewMatrix[1].y, cameraViewMatrix[2].y)
  // Water lies along its flight on screen and smears with it. Mist lies any way round.
  const flight = vec2(speed.dot(right), speed.dot(up))
  const spin = kind.y.mul(2.4)
  const along = normalize(mix(flight, vec2(spin.cos(), spin.sin()), soft).add(vec2(0.0001, 0)))
  const smear = length(flight).mul(SMEAR).min(SMEAR_MAX).mul(soft.oneMinus()).add(1)
  // The bits drift apart as they fly.
  const grown = kind.x.mul(mix(float(0.45), float(1.2), life.sqrt())).mul(life.mul(soft).add(1)).mul(alive)
  const corner = positionGeometry.xy.mul(vec2(smear, 1)).mul(grown)
  const turned = vec2(corner.x.mul(along.x).sub(corner.y.mul(along.y)), corner.x.mul(along.y).add(corner.y.mul(along.x)))
  material.positionNode = centre.add(right.mul(turned.x)).add(up.mul(turned.y))

  const n = floor(kind.y)
  const tile = vec2(mod(n, ACROSS), floor(n.div(ACROSS)))
  const shape = texture(sprayShapes(), varying(uv().add(tile).div(ACROSS)))
  const spent = varying(life)
  const mist = varying(soft)
  const thick = varying(mix(float(SHRED_THICK), float(DROP_THICK), step((ACROSS * ACROSS) / 2, n)))
  // One close to the lens would cover the screen.
  const clear = varying(smoothstep(0.8, 3.5, length(cameraPosition.sub(centre))))
  // Breaks up bit by bit, instead of fading as one.
  const gone = spent.mul(1.25).sub(0.25)
  const water = shape.r.mul(smoothstep(gone, gone.add(0.25), shape.b)).mul(thick)
  const cloud = shape.g.mul(spent.oneMinus()).mul(smoothstep(0, 0.15, spent)).mul(MIST_THICK)
  material.colorNode = mix(THIN, WHITE, smoothstep(0.1, 0.75, shape.r).max(mist.mul(0.75)))
  material.opacityNode = mix(water, cloud, mist).mul(clear)

  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'PuddleSpray'
  mesh.renderOrder = 4
  mesh.frustumCulled = false

  let head = 0
  return {
    mesh,
    // what: SHRED, DROPS or MIST.
    add(now, x, y, z, vx, vy, vz, seconds, size, what, drag) {
      const o = head * 4
      head = (head + 1) % count
      const half = (ACROSS * ACROSS) / 2
      const picture = what === SHRED ? Math.random() * half : what === DROPS ? half + Math.random() * half : Math.random() * half * 2
      from.array.set([x, y, z, now], o)
      throwing.array.set([vx, vy, vz, seconds], o)
      look.array.set([size, picture, what === MIST ? 1 : 0, drag], o)
      from.needsUpdate = throwing.needsUpdate = look.needsUpdate = true
    },
  }
}

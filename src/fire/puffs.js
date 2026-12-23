// Soft smoke for engines, wrecks and explosions, and the glow and sparks that go with fire. Three draws at most.
import * as THREE from 'three/webgpu'
import { cameraPosition, cameraViewMatrix, cross, float, floor, max, mix, mod, normalize, positionGeometry, smoothstep, texture, uv, varying, vec2, vec3, vec4 } from 'three/tsl'
import { aoVeil } from '../aoMarks.js'
import { PUFF_ACROSS, PUFF_GAIN, PUFF_SHAPES, PUFF_SPAN, puffGeometry, puffTexture } from '../puffs.js'
import { createFlight } from './flight.js'

const SMOKE = 420
const GLOW = 48
const SPARKS = 260

// Kinds of smoke: thin grey from a hurt engine, black from a burning one, and white from the extinguisher.
export const GREY = 0
export const BLACK = 1
export const WHITE = 2

function smokeMesh(flight) {
  const { c, d, share, alive } = flight
  const material = aoVeil(new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, fog: true }))
  const grow = share.oneMinus().pow(3).oneMinus()
  const size = mix(c.x, c.y, grow)
  // Smoke off the hood blows back over the lens. It is gone before it gets there, so the road stays in view.
  const depth = cameraViewMatrix.mul(vec4(flight.at, 1)).z.negate()
  const clear = smoothstep(1.5, 4.5, depth.sub(size.mul(0.25)))
  material.positionNode = flight.at
  material.scaleNode = size.mul(alive).mul(clear.greaterThan(0.01).select(1, 0))
  material.rotationNode = c.z.mul(40).add(share.mul(c.z.sub(0.5)).mul(3))
  const shape = floor(c.z.mul(977).fract().mul(PUFF_SHAPES))
  const tile = vec2(mod(shape, PUFF_ACROSS), floor(shape.div(PUFF_ACROSS)))
  const inTile = positionGeometry.xy.div(PUFF_SPAN).add(0.5).clamp(0.004, 0.996)
  const lumps = texture(puffTexture(), varying(tile.add(inTile).div(PUFF_ACROSS))).r.mul(PUFF_GAIN)
  const grey = mix(vec3(0.34, 0.33, 0.325), vec3(0.62, 0.61, 0.6), share)
  const black = mix(vec3(0.02, 0.017, 0.016), vec3(0.085, 0.078, 0.075), share)
  const base = mix(mix(grey, black, c.w.clamp(0, 1)), vec3(0.86, 0.87, 0.88), c.w.sub(1).clamp(0, 1))
  // Lit from above, and from the fire under it while it is young (d.z).
  const lit = positionGeometry.y.mul(0.5).add(1)
  const ember = vec3(1.3, 0.3, 0.03).mul(d.z).mul(share.mul(5).oneMinus().max(0).pow(2))
  material.colorNode = varying(base.mul(lit).add(ember))
  const fade = smoothstep(0, 0.08, share).mul(share.oneMinus().pow(0.9)).mul(d.w).mul(clear)
  material.opacityNode = lumps.mul(varying(fade)).clamp(0, 1)
  const mesh = new THREE.Sprite(material)
  mesh.geometry = puffGeometry()
  mesh.count = SMOKE
  mesh.renderOrder = 4
  mesh.name = 'FireSmoke'
  return mesh
}

// A soft round light: the flash of an explosion, and the glow round a burning engine.
function glowMesh(flight) {
  const { c, d, share, alive } = flight
  const material = new THREE.SpriteNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false })
  material.positionNode = flight.at
  material.scaleNode = mix(c.x, c.y, share.oneMinus().pow(2).oneMinus()).mul(alive)
  const r = uv().sub(0.5).length().mul(2)
  const body = float(1).sub(r).max(0).pow(2.4)
  material.colorNode = varying(mix(vec3(1.7, 0.36, 0.02), vec3(1.4, 0.15, 0.004), share).mul(share.oneMinus().pow(1.5)).mul(d.z)).mul(body)
  const mesh = new THREE.Sprite(material)
  mesh.count = GLOW
  mesh.renderOrder = 5
  mesh.name = 'FireGlow'
  return mesh
}

// Short hot streaks that point the way they fly.
function sparkMesh(flight) {
  const { c, d, share, alive, at, speed } = flight
  const toEye = cameraPosition.sub(at)
  const across = normalize(cross(speed, toEye).add(vec3(0, 1e-4, 0)))
  const left = share.oneMinus()
  const width = max(toEye.length().mul(0.0016), c.x).mul(left).mul(alive)
  const material = aoVeil(new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false }))
  material.positionNode = at
    .add(speed.mul(positionGeometry.y.mul(c.y).mul(left.mul(0.7).add(0.3)).mul(alive)))
    // Fat at the head, thin at the tail.
    .add(across.mul(positionGeometry.x.mul(width).mul(positionGeometry.y.add(1))))
  material.colorNode = varying(mix(vec3(3.4, 1.9, 0.6), vec3(1.7, 0.32, 0.03), share.mul(1.3).clamp(0, 1)).mul(d.z.add(1)))
  material.opacityNode = varying(smoothstep(1, 0.75, share))
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(2, 1).translate(0, -0.5, 0), material)
  mesh.count = SPARKS
  mesh.renderOrder = 6
  mesh.name = 'FireSparks'
  return mesh
}

export function createPuffs(scene) {
  const layers = [[createFlight(SMOKE), smokeMesh], [createFlight(GLOW), glowMesh], [createFlight(SPARKS), sparkMesh]]
    .map(([flight, build]) => {
      const mesh = build(flight)
      mesh.frustumCulled = false
      // Visible until the first update, so its shader compiles behind the loading screen.
      scene.add(mesh)
      return { flight, mesh }
    })
  const [smoke, glow, spark] = layers.map((layer) => layer.flight.add)
  return {
    // strength: how solid. lit: how much fire shows in it at first.
    smoke: (x, y, z, vx, vy, vz, { strength = 0.7, lit = 0, ...look }) => smoke(x, y, z, vx, vy, vz, { ...look, u: lit, v: strength }),
    glow: (x, y, z, vx, vy, vz, { bright = 1, ...look }) => glow(x, y, z, vx, vy, vz, { ...look, u: bright }),
    // width in meters, and how much of its flight (s) a streak covers. extra: brighter by this much.
    spark: (x, y, z, vx, vy, vz, { width = 0.035, streak = 0.05, extra = 0, ...look }) => spark(x, y, z, vx, vy, vz, { ...look, size0: width, size1: streak, u: extra }),
    update(dt) { for (const { flight, mesh } of layers) mesh.visible = flight.update(dt) },
    clear() { for (const { flight } of layers) flight.clear() },
  }
}

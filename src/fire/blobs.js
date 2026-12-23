// Cartoon fire: solid lumpy balls, white hot inside, orange, then red, with a dark crust that eats them up.
// Small ones are the flames on an engine, big ones the fireball of an explosion. One draw for all of them.
import * as THREE from 'three/webgpu'
import { cameraPosition, float, mix, mx_noise_float, normalLocal, positionGeometry, positionWorld, smoothstep, varying, vec3 } from 'three/tsl'
import { aoNoReceive } from '../aoMarks.js'
import { createFlight } from './flight.js'

const COUNT = 150

export const FLAME = 0
export const FIREBALL = 1

export function createBlobs(scene) {
  // Each one is near a thousand corners shaped by noise, so only those in the air are drawn.
  const flight = createFlight(COUNT, true)
  const { c, share, alive, at, age } = flight
  const seed = c.z.mul(57)
  const kind = c.w.clamp(0, 1)
  const material = aoNoReceive(new THREE.MeshBasicNodeMaterial({ fog: false }))
  // Flames start full and shrink to nothing. Fireballs burst open and stay big until the crust eats them.
  const flame = share.oneMinus().pow(0.8).mul(smoothstep(-0.25, 0.12, share))
  const burst = share.mul(3.2).clamp(0, 1).oneMinus().pow(3).oneMinus()
  const size = mix(mix(c.x, c.y, share).mul(flame), mix(c.x, c.y, burst).mul(smoothstep(1, 0.86, share)), kind)
  const boil = vec3(seed, age.mul(mix(float(-3.2), float(-0.9), kind)), seed.mul(0.37))
  const lump = mx_noise_float(positionGeometry.mul(1.5).add(boil))
  const small = mx_noise_float(positionGeometry.mul(3.4).add(boil.mul(1.7)))
  // Rising flames are drawn out into tongues.
  const tall = vec3(1, mix(float(1.55), float(1), kind), 1)
  const local = positionGeometry.mul(lump.mul(0.42).add(small.mul(0.14)).add(1)).mul(tall)
  material.positionNode = local.mul(size.mul(alive)).add(at)

  // Heat: cools with age, hollows are hotter than the bulges, tops stay hotter than the base.
  const bulge = varying(lump)
  const up = varying(positionGeometry.y)
  const old = varying(share)
  const ball = varying(kind)
  const detail = mx_noise_float(varying(positionGeometry.mul(2.6).add(boil.mul(1.3))))
  const eye = cameraPosition.sub(positionWorld).normalize()
  const facing = normalLocal.dot(eye).clamp(0, 1)
  const cool = mix(old.mul(0.95), old.mul(1.25), ball)
  const heat = mix(float(1.02), float(0.86), ball).sub(cool).add(detail.mul(0.3)).sub(bulge.mul(0.3)).add(up.mul(mix(float(-0.12), float(0.34), ball)))
    .add(facing.sub(0.62).mul(0.5))
  // The bloom starts at a brightness of 1.28 (look.js), which counts green far more than red. On an engine only white
  // passes it. A fireball's gold does too, while its red and crust stay dark, or the lumps melt into one glare.
  const crust = vec3(0.04, 0.017, 0.012)
  const red = mix(vec3(0.6, 0.065, 0.012), vec3(1.3, 0.07, 0.008), ball)
  const orange = mix(vec3(1.25, 0.32, 0.022), vec3(2.9, 0.4, 0.012), ball)
  const gold = mix(vec3(1.75, 0.86, 0.1), vec3(3.7, 0.98, 0.02), ball)
  const white = mix(vec3(2.5, 1.85, 0.85), vec3(4.2, 1.6, 0.12), ball)
  // Tight steps between flat colors, or it looks like plastic instead of a drawing.
  let color = mix(crust, red, smoothstep(0.1, 0.2, heat))
  color = mix(color, orange, smoothstep(0.27, 0.38, heat))
  color = mix(color, gold, smoothstep(0.56, 0.66, heat))
  color = mix(color, white, smoothstep(0.84, 0.95, heat))
  material.colorNode = color
  // Holes open where it is coldest.
  const holes = detail.mul(0.5).add(0.5).add(bulge.mul(-0.25))
  material.maskNode = holes.greaterThan(smoothstep(0.52, 1, old).mul(ball).mul(1.05))

  const mesh = new THREE.Mesh(new THREE.IcosahedronGeometry(1, 3), material)
  mesh.count = COUNT
  mesh.frustumCulled = false
  mesh.name = 'FireBlobs'
  scene.add(mesh)
  return {
    add: flight.add,
    update(dt) {
      mesh.visible = flight.update(dt)
      if (mesh.visible) mesh.count = Math.max(1, flight.used)
    },
    clear: flight.clear,
  }
}

// The advertising banner behind the plane: a line off the tail, a bridle, a pole and a long cloth.
// The cloth is the finish flags' (flagWind.js), scaled up, with the BOUNCE CLUB logo on it.
import * as THREE from 'three/webgpu'
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js'
import { frontFacing, select, texture, uv, vec2 } from 'three/tsl'
import { aoOff } from './aoMarks.js'
import { flagClothMaterial, padBounds } from './flagWind.js'

const LOGO_URL = '/textures/logo.webp'
// One check, and the print around it, in pixels.
const CELL = 128
const PRINT_W = CELL * 14
const PRINT_H = CELL * 4
const LOGO_H = 476
// The wind is tuned for a 3 m flag, so the cloth is built at about that size and scaled up, waves and all.
const CLOTH_H = 1.5
const CLOTH_W = (CLOTH_H * PRINT_W) / PRINT_H
const SCALE = 6
// The wind moves cloth this long at most ~0.55 off its rest shape.
const WAVE_PAD = 0.7
// Tail to the knot, and knot to the pole, in meters.
const LINE = 8
const BRIDLE = 6
// The banner hangs this far under the tail.
const DROP = 1.5
const ROPE_R = 0.05
const POLE_R = 0.12
// Takes the glare off the white cloth in full sun.
const DIM = 0.82

async function printMap() {
  const logo = await new THREE.ImageLoader().loadAsync(LOGO_URL)
  const canvas = document.createElement('canvas')
  canvas.width = PRINT_W
  canvas.height = PRINT_H
  const g = canvas.getContext('2d')
  g.fillStyle = '#f2f0ea'
  g.fillRect(0, 0, PRINT_W, PRINT_H)
  // Two columns of the finish flag's checks at each end.
  g.fillStyle = '#141414'
  for (const x of [0, 1, 12, 13]) {
    for (let y = 0; y < 4; y++) if ((x + y) % 2 === 0) g.fillRect(x * CELL, y * CELL, CELL, CELL)
  }
  const w = (LOGO_H * logo.width) / logo.height
  g.drawImage(logo, (PRINT_W - w) / 2, (PRINT_H - LOGO_H) / 2, w, LOGO_H)
  const map = new THREE.CanvasTexture(canvas)
  map.colorSpace = THREE.SRGBColorSpace
  map.anisotropy = 8
  return map
}

function rod(from, to, radius) {
  const along = to.clone().sub(from)
  const turn = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), along.clone().normalize())
  return new THREE.CylinderGeometry(radius, radius, along.length(), 5)
    .applyQuaternion(turn)
    .translate(...from.clone().add(to).multiplyScalar(0.5))
}

// Lives in the plane's level frame: nose -X, the middle of his circle at -Z. The circle never changes,
// so the whole tow is a fixed shape along it, and only the cloth moves.
export async function createPlaneBanner(tail, circleRadius) {
  const map = await printMap()
  // Where the circle runs, x meters behind the plane.
  const offset = (x) => Math.sqrt(circleRadius * circleRadius - x * x) - circleRadius

  const poleX = tail.x + LINE + BRIDLE
  const midY = tail.y - DROP
  const half = (CLOTH_H * SCALE) / 2

  const geometry = new THREE.PlaneGeometry(CLOTH_W, CLOTH_H, 84, 12).translate(CLOTH_W / 2, 0, 0)
  const { position } = geometry.attributes
  for (let i = 0; i < position.count; i++) {
    position.setZ(i, (offset(poleX + position.getX(i) * SCALE) - offset(poleX)) / SCALE)
  }
  padBounds(geometry, WAVE_PAD)

  const material = flagClothMaterial({ map, color: new THREE.Color(0xffffff), roughness: 0.84, metalness: 0 }, 0, CLOTH_W)
  // The logo reads the right way round from both sides.
  material.colorNode = texture(map, vec2(select(frontFacing, uv().x, uv().x.oneMinus()), uv().y)).mul(DIM)
  const cloth = new THREE.Mesh(geometry, material)
  cloth.name = 'PlaneBannerCloth'
  cloth.scale.setScalar(SCALE)
  cloth.position.set(poleX, midY, offset(poleX))

  const knot = new THREE.Vector3(tail.x + LINE, midY, offset(tail.x + LINE))
  const top = new THREE.Vector3(poleX, midY + half, offset(poleX))
  const bottom = new THREE.Vector3(poleX, midY - half, offset(poleX))
  const rigging = new THREE.Mesh(
    mergeGeometries([
      rod(tail, knot, ROPE_R),
      rod(knot, top, ROPE_R),
      rod(knot, bottom, ROPE_R),
      rod(bottom, top, POLE_R),
    ]),
    aoOff(new THREE.MeshStandardMaterial({ color: 0x2a2a2a, roughness: 0.8 })),
  )
  rigging.name = 'PlaneBannerRigging'

  const banner = new THREE.Group()
  banner.name = 'PlaneBanner'
  banner.add(cloth, rigging)
  return banner
}

// The sky picture (an HDR photo all the way round), stored in 4 bytes a pixel instead of 8, and a half-size copy of it
// for the light it throws. The format, three 9-bit colors that share an exponent, holds a .hdr file's 8 bits in full.
import * as THREE from 'three/webgpu'
import { HDRLoader } from 'three/addons/loaders/HDRLoader.js'

// The most the format holds.
const MOST = 65408
// What a color is multiplied by for each of the 32 exponents.
const SCALES = Array.from({ length: 32 }, (_, e) => 2 ** (24 - e))

// data: r, g, b and an unused fourth, top row first. The graphics card wants the bottom row first, and can't turn this format over by itself.
function pack(data, width, height) {
  const out = new Uint32Array(width * height)
  for (let y = 0; y < height; y++) {
    let from = (height - 1 - y) * width * 4
    for (let at = y * width, end = at + width; at < end; at++, from += 4) {
      const r = Math.min(data[from], MOST)
      const g = Math.min(data[from + 1], MOST)
      const b = Math.min(data[from + 2], MOST)
      const most = Math.max(r, g, b)
      // The shared exponent: the largest color fills its 9 bits.
      let e = most < 2 ** -16 ? 0 : 31 - Math.clz32(most * 65536)
      // Rounded up to 512, it needs the next one.
      if (most * SCALES[e] >= 511.5) e++
      const scale = SCALES[e]
      out[at] = (e << 27) | ((b * scale + 0.5) << 18) | ((g * scale + 0.5) << 9) | (r * scale + 0.5)
    }
  }
  const map = new THREE.DataTexture(out, width, height, THREE.RGBFormat, THREE.UnsignedInt5999Type)
  map.mapping = THREE.EquirectangularReflectionMapping
  map.colorSpace = THREE.LinearSRGBColorSpace
  map.minFilter = map.magFilter = THREE.LinearFilter
  map.needsUpdate = true
  return map
}

function halve(data, width, height) {
  const [w, h] = [width / 2, height / 2]
  const out = new Float32Array(w * h * 4)
  const row = width * 4
  let at = 0
  for (let y = 0; y < h; y++) {
    for (let a = y * 2 * row, end = a + row; a < end; a += 8, at += 4) {
      out[at] = (data[a] + data[a + 4] + data[a + row] + data[a + row + 4]) / 4
      out[at + 1] = (data[a + 1] + data[a + 5] + data[a + row + 1] + data[a + row + 5]) / 4
      out[at + 2] = (data[a + 2] + data[a + 6] + data[a + row + 2] + data[a + row + 6]) / 4
    }
  }
  return out
}

// Cosine-weighted mean radiance of the upper half of the sky. The file's first row is the zenith.
// Times environmentIntensity, this is what an upward-facing Lambert surface gets per unit albedo.
function upwardDiffuse(data, width, height, step = 4) {
  const sum = [0, 0, 0]
  let weight = 0
  for (let y = 0; y < height / 2; y += step) {
    const elev = Math.PI / 2 - ((y + 0.5) / height) * Math.PI
    const w = Math.sin(elev) * Math.cos(elev)
    for (let x = 0; x < width; x += step) {
      const i = (y * width + x) * 4
      for (let c = 0; c < 3; c++) sum[c] += data[i + c] * w
      weight += w
    }
  }
  return sum.map((v) => v / weight)
}

// sky: the picture itself. light: for scene.environment, whose blurred copies then take a quarter of the memory.
export async function loadSkyMap(url) {
  const { image: { data, width, height } } = await new HDRLoader().setDataType(THREE.FloatType).loadAsync(url)
  return {
    sky: pack(data, width, height),
    light: pack(halve(data, width, height), width / 2, height / 2),
    diffuse: upwardDiffuse(data, width, height),
  }
}

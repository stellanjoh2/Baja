// A rock surface through rows of points, chipped into flat faces.
import * as THREE from 'three/webgpu'
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js'

// 0..1, the same every load.
export function chip(a, b, c = 0) {
  const v = Math.sin(a * 127.1 + b * 311.7 + c * 74.7) * 43758.5453
  return v - Math.floor(v)
}

// strips: each a list of rows of [x, y, z], every row equally long. Seen from the front the rows run left to right
// and each row top to bottom.
export function rockStrips(strips) {
  const positions = []
  const indices = []
  for (const rows of strips) {
    const base = positions.length / 3
    const wide = rows[0].length
    for (const row of rows) for (const p of row) positions.push(...p)
    for (let i = 0; i + 1 < rows.length; i++) {
      for (let k = 0; k + 1 < wide; k++) {
        const a = base + i * wide + k
        const [b, c, d] = [a + 1, a + wide, a + wide + 1]
        // Quads split either way, or the faces line up in a zigzag.
        if (chip(i, k, base) < 0.5) indices.push(a, b, c, c, b, d)
        else indices.push(a, b, d, a, d, c)
      }
    }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3))
  geometry.setIndex(indices)
  return toCreasedNormals(geometry, 0.55)
}

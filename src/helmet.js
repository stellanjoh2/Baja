// The race drivers' open-face helmet, after the ones in their portraits: a painted shell, a thick rubber rim around the
// face and the neck, ear covers, steel buttons and a radio mic. Built here instead of in a model file, because
// driver.js bakes it into the same mesh as the suit, so it costs no download and no draw of its own.
//
// Everything is in the character's own bind pose: feet at y 0, the nose toward +Z, their left toward +X. The head is a
// ball 0.80 wide with its middle at y 1.23, its top at 1.59 and ears out to x 0.44.
import * as THREE from 'three/webgpu'

// Flat at the back, where the headrest is.
const RX = 0.47
const RZ = 0.44
const MID_Z = 0.035
const TOP = 1.675 // the roof of the cab is right above it (SEAT_Y in driver.js)

// From the top down: [height, share of the full width]. The last ring above the face is the brow.
const CROWN = [[1.64, 0.4], [1.535, 0.755], [1.4, 0.945]]
// Below the brow the shell only runs around the sides and the back.
const SIDES = [[1.25, 1], [1.12, 0.985], [1.0, 0.92]]
// The columns, degrees around from the nose. The third is the edge of the face opening...
const AROUND = [0, 25, 50, 80, 110, 145, 180]
const EDGE = 2
// ...which curves back at the temples and forward again at the cheeks, one for each ring in SIDES.
const EDGE_AT = [61, 61, 54]
// The brow is an arch: this much lower at each column out to the edge.
const BROW_DOWN = [0, 0.008, 0.045]
// The neck line rises toward the back, and the corner under the cheek is cut off. One for each column from the edge.
const NECK_UP = [0.035, 0, 0.012, 0.04, 0.055]

// How far the rim stands out from the shell and past its edge, and how deep it reaches in, to the head.
const RIM = [[0, 0], [0.024, 0.008], [0.02, 0.05], [-0.16, 0.042]]

const rad = THREE.MathUtils.degToRad

// A point on the shell: height, share of the full width, degrees around from the nose toward their left.
function onShell(y, share, around) {
  const a = rad(around)
  return new THREE.Vector3(Math.sin(a) * RX * share, y, MID_Z + Math.cos(a) * RZ * share)
}

// The width at any height, for what sits on the shell.
function shareAt(y) {
  const rings = [[TOP, 0], ...CROWN, ...SIDES]
  const i = rings.findIndex(([h]) => h <= y)
  const [h1, s1] = rings[i]
  const [h0, s0] = rings[i - 1]
  return s0 + ((h0 - y) / (h0 - h1)) * (s1 - s0)
}

// Collects points and faces, then smooths them into one geometry.
function part(cloth) {
  const points = []
  const faces = []
  return {
    point: (p) => points.push(p.clone()) - 1,
    face: (...ids) => {
      for (let i = 2; i < ids.length; i++) faces.push(ids[0], ids[i - 1], ids[i])
    },
    // Quads between two rows of points, counterclockwise seen from outside when `b` is below `a` and they run to the right.
    strip(a, b, closed = false) {
      const n = a.length
      for (let i = 0; i < (closed ? n : n - 1); i++) this.face(a[i], b[i], b[(i + 1) % n], a[(i + 1) % n])
    },
    done() {
      const geometry = new THREE.BufferGeometry()
      geometry.setAttribute('position', new THREE.Float32BufferAttribute(points.flatMap((p) => p.toArray()), 3))
      // V runs up half a palette cell, which is how the suit is shaded: darker at the bottom, lighter on top.
      const v = (y) => 0.01 + 0.48 * THREE.MathUtils.clamp((y - 1) / (TOP - 1), 0, 1)
      geometry.setAttribute('uv', new THREE.Float32BufferAttribute(points.flatMap((p) => [0.5, v(p.y)]), 2))
      geometry.setIndex(faces)
      geometry.computeVertexNormals()
      return { cloth, geometry }
    },
  }
}

// The painted shell, and the loop of points around its open edge.
function buildShell() {
  const shell = part('shell')
  // All the way around, from the back over their right side to the nose and on over the left.
  const all = [...AROUND.slice(1).reverse().map((a) => -a), ...AROUND.slice(0, -1)]
  const browAt = (a) => onShell(CROWN[2][0] - (BROW_DOWN[AROUND.indexOf(Math.abs(a))] ?? BROW_DOWN[EDGE]), CROWN[2][1], a)
  const rings = CROWN.map(([y, share], ring) => all.map((a) => shell.point(ring === 2 ? browAt(a) : onShell(y, share, a))))
  const top = shell.point(new THREE.Vector3(0, TOP, MID_Z))
  rings[0].forEach((id, i) => shell.face(top, id, rings[0][(i + 1) % all.length]))
  shell.strip(rings[0], rings[1], true)
  shell.strip(rings[1], rings[2], true)

  // From the edge on their left, around the back, to the edge on their right.
  const half = AROUND.slice(EDGE)
  const back = [...half, ...half.slice(0, -1).reverse().map((a) => 360 - a)]
  const mirror = (i) => Math.min(i, back.length - 1 - i)
  const spots = SIDES.map(([y, share], ring) => back.map((a, i) => {
    const edge = i === 0 ? EDGE_AT[ring] : i === back.length - 1 ? 360 - EDGE_AT[ring] : a
    return onShell(y + (ring === SIDES.length - 1 ? NECK_UP[mirror(i)] : 0), share, edge)
  }))
  const brow = back.map((a) => rings[2][all.indexOf(a >= 180 ? a - 360 : a)])
  let above = brow
  for (const row of spots) {
    const ids = row.map((p) => shell.point(p))
    shell.strip(above, ids)
    above = ids
  }

  const last = back.length - 1
  const loop = [
    ...AROUND.slice(0, EDGE + 1).reverse().map((a) => browAt(-a)),
    ...AROUND.slice(1, EDGE + 1).map(browAt),
    ...spots.map((row) => row[0]),
    ...spots[SIDES.length - 1].slice(1, last),
    ...spots.map((row) => row[last]).reverse(),
  ]
  return { shell: shell.done(), loop }
}

// A fat rubber bead along the open edge that also closes the gap to the head, so nobody sees inside the shell.
function buildRim(loop) {
  const rim = part('rubber')
  const n = loop.length
  const middle = new THREE.Vector3(0, 1.24, MID_Z)
  const rows = RIM.map(() => [])
  loop.forEach((p, i) => {
    const along = loop[(i + 1) % n].clone().sub(loop[(i + n - 1) % n]).normalize()
    const out = p.clone().sub(middle)
    out.set(out.x / RX ** 2, out.y / 0.44 ** 2, out.z / RZ ** 2).normalize()
    // Away from the shell, along its surface: down at the brow, forward at the cheeks, down at the neck.
    const past = new THREE.Vector3().crossVectors(along, out).normalize()
    RIM.forEach(([lift, over], row) => {
      rows[row].push(rim.point(p.clone().addScaledVector(out, lift).addScaledVector(past, over)))
    })
  })
  for (let i = 1; i < rows.length; i++) rim.strip(rows[i - 1], rows[i], true)
  return rim.done()
}

// Rings of points around a line sticking out of the head: [[radius, distance along it]...].
function rings(to, at, out, sides, sizes) {
  const right = new THREE.Vector3(0, 1, 0).cross(out).normalize()
  const up = new THREE.Vector3().crossVectors(out, right)
  return sizes.map(([radius, far]) => Array.from({ length: sides }, (_, i) => {
    const a = (i + 0.5) / sides * Math.PI * 2
    return to.point(at.clone().addScaledVector(out, far)
      .addScaledVector(right, Math.cos(a) * radius).addScaledVector(up, Math.sin(a) * radius))
  }))
}

// A steel button. Its foot is sunk into what it sits on.
function button(steel, at, out, radius) {
  const [foot, face] = rings(steel, at, out, 6, [[radius, -0.02], [radius * 0.8, radius * 0.42]])
  steel.strip(face, foot, true)
  steel.face(...face)
}

function buildDetails() {
  const steel = part('steel')
  const cover = part('shell')
  const seam = part('rubber')
  const mic = part('rubber')
  const shellSpot = (y, around) => {
    const at = onShell(y, shareAt(y), around)
    const out = new THREE.Vector3(at.x / RX ** 2, (y - 1.24) / 0.44 ** 2, (at.z - MID_Z) / RZ ** 2).normalize()
    return [at, out]
  }
  for (const around of [-52, 0, 52]) button(steel, ...shellSpot(1.475, around), 0.042)
  for (const around of [-145, 180, 145]) button(steel, ...shellSpot(1.13, around), 0.028)

  // Ear covers: a dark foot that reads as the seam around them, and a painted face.
  for (const side of [-1, 1]) {
    const at = new THREE.Vector3(side * RX, 1.185, 0.01)
    const out = new THREE.Vector3(side, 0, 0)
    const [foot, lip] = rings(seam, at, out, 8, [[0.142, -0.07], [0.142, 0.008]])
    seam.strip(lip, foot, true)
    const [edge, face] = rings(cover, at, out, 8, [[0.142, 0.008], [0.112, 0.026]])
    cover.strip(face, edge, true)
    cover.face(...face)
    button(steel, at.clone().addScaledVector(out, 0.026), out, 0.032)
  }

  // The mic, from their left cheek to in front of the mouth: a bent three-sided arm and a foam ball.
  const arm = [[0.4, 1.1, 0.24], [0.36, 1.06, 0.37], [0.235, 1.075, 0.405]].map((p) => new THREE.Vector3(...p))
  const hoops = arm.map((p, i) => {
    const along = arm[Math.min(i + 1, 2)].clone().sub(arm[Math.max(i - 1, 0)]).normalize()
    return rings(mic, p, along, 3, [[0.016, 0]])[0]
  })
  mic.strip(hoops[1], hoops[0], true)
  mic.strip(hoops[2], hoops[1], true)
  const foam = new THREE.IcosahedronGeometry(0.058)
  const corners = new Map()
  const ids = Array.from({ length: foam.attributes.position.count }, (_, i) => {
    const p = new THREE.Vector3().fromBufferAttribute(foam.attributes.position, i)
    const key = p.toArray().map((x) => x.toFixed(3)).join()
    if (!corners.has(key)) corners.set(key, mic.point(p.add(arm[2])))
    return corners.get(key)
  })
  for (let i = 0; i < ids.length; i += 3) mic.face(ids[i], ids[i + 1], ids[i + 2])
  return [steel, cover, seam, mic].map((p) => p.done())
}

let parts = null

// [{ cloth, geometry }], where cloth names an entry of CLOTH in driver.js. The same ones every time: copy, don't change.
export function helmetParts() {
  if (!parts) {
    const { shell, loop } = buildShell()
    parts = [shell, buildRim(loop), ...buildDetails()]
  }
  return parts
}

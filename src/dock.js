import * as THREE from 'three/webgpu'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { terrainHeight, WATER_LEVEL } from './track.js'
import { LOTS } from './neighbourhood.js'

const MODEL_URL = '/models/dock_kit.glb'

// Deck sits this far above the sea. The ramp climbs RISE over one 4 m piece,
// so its shore end meets the bank at DECK + RISE. Pieces are authored in
// Blender with +Y forward and +Z up; the glTF export turns that into +Y up
// and travel along -Z. A piece's rotation.y of -heading keeps that -Z aimed
// along the pier, and positive heading is a right turn.
const DECK = 1.05
const RISE = 0.9
const SCALE = 2
const RUN = 4
const POST = 1.36
const BERTH_POST = 2.26
const FLARE = 1.15

const RIGHT_30 = bend(Math.PI / 6, true)
const LEFT_30 = bend(Math.PI / 6, false)
const RIGHT_90 = bend(Math.PI / 2, true)
const LEFT_90 = bend(Math.PI / 2, false)

const PIECES = {
  Dock_Straight: {
    exit: [0, -RUN],
    dHead: 0,
    posts: [[POST, 0], [-POST, 0], [POST, -RUN], [-POST, -RUN]],
  },
  Dock_Ramp: {
    exit: [0, -RUN],
    dHead: 0,
    posts: [[POST, -RUN], [-POST, -RUN]],
  },
  Dock_Berth: {
    exit: [0, -RUN],
    dHead: 0,
    posts: [
      [POST, 0], [-POST, 0],
      [BERTH_POST, -FLARE], [-BERTH_POST, -FLARE],
      [BERTH_POST, -RUN], [-BERTH_POST, -RUN],
    ],
  },
  Dock_Bend30_R: RIGHT_30,
  Dock_Bend30_L: LEFT_30,
  Dock_Corner90_R: RIGHT_90,
  Dock_Corner90_L: LEFT_90,
  Dock_Tee_R: tee(1),
  Dock_Tee_L: tee(-1),
}

function bend(angle, right) {
  const sign = right ? 1 : -1
  const radius = RUN / angle
  const ex = sign * radius * (1 - Math.cos(angle))
  const ez = -radius * Math.sin(angle)
  const tx = sign * Math.sin(angle)
  const tz = -Math.cos(angle)
  const rx = -tz
  const rz = tx
  return {
    exit: [ex, ez],
    dHead: sign * angle,
    posts: [
      [POST, 0], [-POST, 0],
      [ex + rx * POST, ez + rz * POST],
      [ex - rx * POST, ez - rz * POST],
    ],
  }
}

function tee(sign) {
  const mid = RUN / 2
  const branch = [
    [sign * POST, -(mid - POST)],
    [sign * POST, -(mid + POST)],
    [sign * RUN, -(mid - POST)],
    [sign * RUN, -(mid + POST)],
  ]
  return {
    exit: [0, -RUN],
    dHead: 0,
    branch: { exit: [sign * RUN, -mid], dHead: sign * Math.PI / 2, name: 'Dock_Straight' },
    posts: [[POST, 0], [-POST, 0], [POST, -RUN], [-POST, -RUN], ...branch],
  }
}

function rot(x, z, theta) {
  const c = Math.cos(theta)
  const s = Math.sin(theta)
  return [x * c + z * s, -x * s + z * c]
}

function walk(x, z, dx, dz, target) {
  let prevH = terrainHeight(x, z)
  let prev = 0
  for (let s = 1; s <= 80; s += 1) {
    const h = terrainHeight(x + dx * s, z + dz * s)
    if ((prevH - target) * (h - target) <= 0 && prevH !== h) {
      const t = (target - prevH) / (h - prevH)
      const u = prev + (s - prev) * Math.max(0, Math.min(1, t))
      return { x: x + dx * u, z: z + dz * u }
    }
    prevH = h
    prev = s
  }
  return null
}

function seawardFrom(x, z) {
  const south = terrainHeight(x, z - 24)
  const north = terrainHeight(x, z + 24)
  return south < north ? [0, -1] : [0, 1]
}

function landward(x, z) {
  let best = { h: -Infinity, x: 0, z: 1 }
  for (let i = 0; i < 24; i++) {
    const a = (i / 24) * Math.PI * 2
    const dx = Math.cos(a)
    const dz = Math.sin(a)
    const h = terrainHeight(x + dx * 36, z + dz * 36)
    if (h > best.h) best = { h, x: dx, z: dz }
  }
  return best
}

function prepare(root) {
  root.traverse((o) => {
    if (!o.isMesh) return
    o.castShadow = true
    o.receiveShadow = true
    const mats = Array.isArray(o.material) ? o.material : [o.material]
    for (const mat of mats) {
      if (!mat) continue
      if (mat.map) mat.map.anisotropy = 8
      if (o.geometry?.getAttribute('color')) mat.vertexColors = true
    }
  })
}

function assemble(templates, chain) {
  const root = new THREE.Group()
  const seen = new Set()
  let px = 0
  let pz = 0
  let heading = 0

  const put = (name, x, z, head) => {
    const src = templates.get(name)
    const obj = src.clone(true)
    obj.position.set(x, 0, z)
    obj.rotation.y = -head
    obj.name = name
    root.add(obj)
  }

  const postsOf = (spec, x, z, head) => {
    for (const [lx, lz] of spec.posts) {
      const [ox, oz] = rot(lx, lz, -head)
      const key = `${(x + ox).toFixed(2)},${(z + oz).toFixed(2)}`
      if (seen.has(key)) continue
      seen.add(key)
      put('Dock_Post', x + ox, z + oz, 0)
    }
  }

  const add = (name) => {
    const spec = PIECES[name]
    const x = px
    const z = pz
    const head = heading
    put(name, x, z, head)
    postsOf(spec, x, z, head)
    if (spec.branch) {
      const [bx, bz] = rot(spec.branch.exit[0], spec.branch.exit[1], -head)
      const next = { px, pz, heading }
      px = x + bx
      pz = z + bz
      heading = head + spec.branch.dHead
      add(spec.branch.name)
      px = next.px
      pz = next.pz
      heading = next.heading
    }
    const [ex, ez] = rot(spec.exit[0], spec.exit[1], -head)
    px += ex
    pz += ez
    heading += spec.dHead
  }

  for (const name of chain) add(name)
  return root
}

function segmentDist(a, b, p) {
  const abx = b.x - a.x
  const abz = b.z - a.z
  const len2 = abx * abx + abz * abz
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * abx + (p.z - a.z) * abz) / len2))
  return Math.hypot(a.x + abx * t - p.x, a.z + abz * t - p.z)
}

function placePier(templates, spot) {
  const deckY = WATER_LEVEL + DECK
  let shore = walk(spot.x, spot.z, spot.seekX, spot.seekZ, deckY + RISE * SCALE)
  if (!shore) {
    console.warn(`dock ${spot.name}: no shoreline`)
    return null
  }
  let chain = spot.chain
  if (spot.keep) {
    const full = ['Dock_Ramp', 'Dock_Straight', 'Dock_Straight', 'Dock_Berth']
    const reach = 16 * SCALE
    const gap = 16
    const endOf = (from) => ({
      x: from.x + spot.outX * reach,
      z: from.z + spot.outZ * reach,
    })
    const clear = (from) => segmentDist(from, endOf(from), spot.keep) >= gap
    const afloat = (from) => {
      const end = endOf(from)
      const mid = { x: from.x + spot.outX * reach * 0.65, z: from.z + spot.outZ * reach * 0.65 }
      return terrainHeight(end.x, end.z) < WATER_LEVEL + 0.4
        && terrainHeight(mid.x, mid.z) < WATER_LEVEL + 0.4
    }
    const usable = (from) => clear(from) && afloat(from)
    const home = shore
    if (!usable(shore)) {
      const rx = -spot.outZ
      const rz = spot.outX
      let shifted = null
      for (const sign of [1, -1]) {
        for (const slide of [22, 36]) {
          const hit = walk(shore.x + rx * sign * slide, shore.z + rz * sign * slide, spot.seekX, spot.seekZ, deckY + RISE * SCALE)
            || walk(shore.x + rx * sign * slide, shore.z + rz * sign * slide, -spot.seekX, -spot.seekZ, deckY + RISE * SCALE)
          if (hit && usable(hit)) { shifted = hit; break }
        }
        if (shifted) break
      }
      shore = shifted || home
    }
    if (usable(shore)) chain = full
    else {
      shore = home
      const room = (Math.hypot(spot.keep.x - shore.x, spot.keep.z - shore.z) - gap) / SCALE
      chain = room >= 12
        ? ['Dock_Ramp', 'Dock_Straight', 'Dock_Berth']
        : ['Dock_Ramp', 'Dock_Berth']
    }
  }
  const root = assemble(templates, chain)
  root.name = spot.name
  root.userData.placeable = true
  root.position.set(shore.x, deckY, shore.z)
  root.rotation.y = Math.atan2(-spot.outX, -spot.outZ)
  root.scale.setScalar(SCALE)
  return root
}

export async function createDocks(scene) {
  const gltf = await new GLTFLoader().loadAsync(MODEL_URL)
  prepare(gltf.scene)
  const templates = new Map()
  for (const name of ['Dock_Post', ...Object.keys(PIECES)]) {
    const obj = gltf.scene.getObjectByName(name)
    if (!obj) throw new Error(`dock kit is missing ${name}`)
    templates.set(name, obj)
  }

  const villa = ['Dock_Ramp', 'Dock_Straight', 'Dock_Tee_R', 'Dock_Berth']
  const bay = ['Dock_Ramp', 'Dock_Straight', 'Dock_Straight', 'Dock_Berth']
  const spots = []

  for (const lot of [LOTS[0], LOTS[2]]) {
    const x = lot.x
    const z = lot.z - lot.hz
    const [dx, dz] = seawardFrom(x, z)
    spots.push({ name: `Dock_Villa${lot.id}`, x, z, seekX: dx, seekZ: dz, outX: dx, outZ: dz, chain: villa })
  }

  for (const boat of [
    { name: 'Dock_BayNorth', x: 96, z: 179 },
    { name: 'Dock_BayEast', x: 232, z: 16 },
  ]) {
    const land = landward(boat.x, boat.z)
    spots.push({
      name: boat.name,
      x: boat.x,
      z: boat.z,
      seekX: land.x,
      seekZ: land.z,
      outX: -land.x,
      outZ: -land.z,
      chain: bay,
      keep: boat,
    })
  }

  const piers = []
  for (const spot of spots) {
    const pier = placePier(templates, spot)
    if (!pier) continue
    scene.add(pier)
    piers.push(pier)
  }
  return piers
}

// Alongside the walkway, opposite the tee. The ramp is on the beach, so the
// stern starts on the straight deck. The hull also passes the flared berth,
// and that piling sets how far off the walkway it sits.
export function berthOnWalkway(pier, halfBeam, halfLength) {
  pier.updateMatrixWorld(true)
  const gap = 0.55
  const localX = -(BERTH_POST + gap / SCALE + halfBeam / SCALE)
  const localZ = -RUN * 1.7 - halfLength / SCALE
  const p = new THREE.Vector3(localX, 0, localZ).applyMatrix4(pier.matrixWorld)
  return {
    name: 'FishingBoatVilla',
    x: p.x,
    z: p.z,
    yaw: pier.rotation.y + Math.PI,
  }
}

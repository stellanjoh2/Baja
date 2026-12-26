// Scenery that stands still for good, kept out of the per-frame work three.js does for every object: working out where
// it is, and asking of each piece, in the picture and again in the shadow pass, whether it is in view.
// It all hangs under one node. That node skips the first job, and answers the second for a whole stretch of the map at
// a time. Nothing looks different: each piece in a stretch that is in view is still tested by itself.
import * as THREE from 'three/webgpu'

// What may be frozen, by the name its file gives it. Anything code moves after loading must stay out: the test in the
// page is __baja.still.moved(), which lists frozen things whose place has been changed since.
const STILL = new RegExp(`^(${[
  'Neighbourhood', 'PitDressing', 'SpareTires', 'Billboards', 'PowerLine', 'Paddock', 'ParkedCars', 'Lighthouse', 'Mission',
  'StartArch', 'StartArchFlags', 'FinishFlag(Left|Right)', 'TvVan', 'FoodTrucks', 'RoadBarriers', 'StoneBridge', 'TallBridge',
  'Dock_.*', 'Yacht.*', 'CruiseShip', 'FishingBoat.*', 'DayBoat.*', 'Vistas', 'Beach(Sunbed|Umbrella)\\d+', 'BeachBar',
  'CliffEdge', 'Cliff_.*', 'CliffBoulders.*', 'Outcrop_.*',
].join('|')})$`)
const isStill = (o) => o.isInstanceGroup || STILL.test(o.name)

// Meters. Stretches are squares this wide, and anything wider than LARGE is left to its own test.
const CELL = 90
const LARGE = 180
// Room round a stretch for what its shaders move: hulls on the swell, flags in the wind.
const SPARE = 3

const _box = new THREE.Box3()
const _size = new THREE.Vector3()
const _middle = new THREE.Vector3()
const _view = new THREE.Matrix4()
const _frustum = new THREE.Frustum()

class StillScenery extends THREE.Object3D {
  constructor() {
    super()
    this.name = 'StillScenery'
    this.areas = []
    this.frozen = false
    // three.js calls update(camera) on an LOD at the start of every pass, with the camera that pass draws from.
    this.isLOD = true
    this.autoUpdate = true
    // The puddles' mirror camera sees a layer of its own, and has to ask too.
    this.layers.enableAll()
  }

  update(camera) {
    if (!this.frozen) return
    _view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    _frustum.setFromProjectionMatrix(_view, camera.coordinateSystem, camera.reversedDepth)
    for (const area of this.areas) {
      if (!area.box) continue
      // Plants are each drawn once right after loading (instanceGroups.js), in view or not.
      if (!area.warm && !(area.warm = area.plants.every((o) => o.warmed))) continue
      _box.copy(area.box)
      if (area.sway) _box.expandByScalar(area.sway * area.gain.value)
      area.node.visible = _frustum.intersectsBox(_box)
    }
  }

  updateMatrixWorld(force) {
    if (!this.frozen) super.updateMatrixWorld(force)
  }
}

const each = (roots, fn) => { for (const root of roots) root.traverse(fn) }

export function createStillScenery(scene) {
  const map = new StillScenery()
  const roots = scene.children.filter(isStill)
  // Which nodes this froze, so that thaw() leaves the ones that were fixed before alone.
  const held = new Set()
  scene.add(map)

  function hold(node) {
    if (!node.matrixAutoUpdate) return
    node.matrixAutoUpdate = false
    held.add(node)
  }
  // Some models arrive after their group does. Their parts would never get their place.
  // Once the code that adds one is done with it, for it may set the place last.
  function late({ child }) {
    queueMicrotask(() => {
      if (!map.frozen || !child.parent) return
      child.updateWorldMatrix(true, true)
      child.traverse(hold)
      child.traverse(listen)
      measure()
    })
  }
  const listen = (node) => { if (!node.hasEventListener('childadded', late)) node.addEventListener('childadded', late) }

  const cells = new Map()
  function areaOf(key) {
    if (!cells.has(key)) {
      const node = new THREE.Object3D()
      map.add(node)
      const area = { node, box: null, members: [], plants: [], warm: false, sway: 0, gain: null }
      cells.set(key, area)
      map.areas.push(area)
    }
    return cells.get(key)
  }

  for (const root of roots) {
    root.updateWorldMatrix(true, true)
    _box.setFromObject(root).getSize(_size)
    let culled = !_box.isEmpty() && _size.x < LARGE && _size.z < LARGE
    root.traverse((o) => { if (!o.frustumCulled) culled = false })
    _box.getCenter(_middle)
    const area = areaOf(culled ? `${Math.floor(_middle.x / CELL)},${Math.floor(_middle.z / CELL)}` : 'all')
    area.always = !culled
    area.members.push(root)
    if (root.isInstanceGroup) {
      area.plants.push(root)
      if (root.sway) { area.sway = Math.max(area.sway, root.sway); area.gain = root.gain }
    }
    area.node.add(root)
  }

  function measure() {
    for (const area of map.areas) {
      if (area.always) continue
      area.box = new THREE.Box3()
      for (const root of area.members) area.box.union(_box.setFromObject(root))
      area.box.expandByScalar(SPARE)
    }
  }

  function freeze() {
    if (map.frozen) return
    map.updateMatrixWorld(true)
    each([map], hold)
    each(roots, listen)
    measure()
    map.frozen = true
  }

  // For the placing tool, which moves things by hand.
  function thaw() {
    map.frozen = false
    for (const node of held) node.matrixAutoUpdate = true
    held.clear()
    for (const area of map.areas) area.node.visible = true
  }

  // Frozen things that code has moved since, by name: none, or the list above is wrong.
  function moved() {
    const names = new Set()
    const now = new THREE.Matrix4()
    for (const node of held) {
      now.compose(node.position, node.quaternion, node.scale)
      if (now.elements.some((v, i) => Math.abs(v - node.matrix.elements[i]) > 1e-6)) {
        let root = node
        while (root.parent && !roots.includes(root)) root = root.parent
        names.add(`${root.name}/${node.name || node.type}`)
      }
    }
    return [...names]
  }

  freeze()
  return { map, roots, freeze, thaw, moved }
}

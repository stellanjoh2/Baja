// A rock edge along the brink of every cliff: the ground mesh is too coarse for a sharp one. Each is a strip that
// starts under the sand on top, juts out over the drop and goes back into the face below.
import { bankGrid, underScreen } from './track/cliffCut.js'
import { bankBrinks } from './track/bridgeBanks.js'
import { hairpinBrink } from './track/hairpinStep.js'
import { closest } from './track/nearest.js'
import { groundFace } from './track/groundMesh.js'
import { smoothstep } from './track/math.js'
import { chip, rockStrips } from './track/rockStrip.js'
import { onTerrace } from './neighbourhood.js'
import { pastReach, terrainHeight, WATER_LEVEL } from './track.js'

// Meters between rows, and the shortest edge worth having.
const STEP = 1.3
const SHORTEST = 9
// How much lower the ground has to be 3 m out from an edge.
const DROP = 1.5
// Lower than this above the water it is the shore, not a brink.
const ABOVE_WATER = 3.5
// The strip across: meters out from the brink, and up from the ground there. `out` and `up` vary by `ragged`.
const PROFILE = [
  { out: -1.1, up: -0.3, ragged: 0.3 },
  { out: -0.35, up: 0.1, ragged: 0.35 },
  { out: 0.55, up: 0.08, ragged: 0.45 },
  { out: 0.8, up: -0.75, ragged: 0.45 },
  { out: 1.05, up: -1.8, ragged: 0.5 },
  { out: 0.95, up: -3.2, ragged: 0.3 },
]

const heightAt = (x, z) => groundFace(x, z)?.y ?? terrainHeight(x, z)

// Lines round the banks, by marching squares over the grid of banks, blurred so they don't step.
function outlines() {
  const { x0, z0, cell, cols, rows, bank } = bankGrid()
  const soft = new Float32Array(cols * rows)
  for (let j = 1; j < rows - 1; j++) {
    for (let i = 1; i < cols - 1; i++) {
      const v = j * cols + i
      soft[v] = (bank[v] * 4 + (bank[v - 1] + bank[v + 1] + bank[v - cols] + bank[v + cols]) * 2 + bank[v - cols - 1] + bank[v - cols + 1] + bank[v + cols - 1] + bank[v + cols + 1]) / 16
    }
  }
  const links = new Map()
  const points = new Map()
  // The crossing on the grid edge from corner a to corner b, named by the edge.
  const cross = (a, b) => {
    const key = Math.min(a, b) * 2 + (Math.abs(a - b) === 1 ? 0 : 1)
    if (!points.has(key)) {
      const t = (0.5 - soft[a]) / (soft[b] - soft[a])
      const at = (v) => [x0 + (v % cols) * cell, z0 + Math.floor(v / cols) * cell]
      const [ax, az] = at(a)
      const [bx, bz] = at(b)
      points.set(key, { x: ax + (bx - ax) * t, z: az + (bz - az) * t })
      links.set(key, [])
    }
    return key
  }
  for (let j = 0; j < rows - 1; j++) {
    for (let i = 0; i < cols - 1; i++) {
      const v = j * cols + i
      const ring = [v, v + 1, v + cols + 1, v + cols]
      const cuts = []
      for (let k = 0; k < 4; k++) {
        const [a, b] = [ring[k], ring[(k + 1) % 4]]
        if (soft[a] >= 0.5 !== soft[b] >= 0.5) cuts.push(cross(a, b))
      }
      for (let k = 0; k + 1 < cuts.length; k += 2) {
        links.get(cuts[k]).push(cuts[k + 1])
        links.get(cuts[k + 1]).push(cuts[k])
      }
    }
  }
  const seen = new Set()
  const lines = []
  const follow = (start) => {
    const line = []
    let at = start
    while (at !== undefined) {
      seen.add(at)
      line.push(points.get(at))
      at = links.get(at).find((n) => !seen.has(n))
    }
    return line
  }
  for (const [key, to] of links) if (to.length === 1 && !seen.has(key)) lines.push(follow(key))
  for (const key of links.keys()) if (!seen.has(key)) lines.push(follow(key))
  return lines
}

function smooth(line, times, keys) {
  for (let n = 0; n < times; n++) {
    const was = line.map((p) => ({ ...p }))
    for (let i = 1; i + 1 < line.length; i++) for (const k of keys) line[i][k] = (was[i - 1][k] + was[i][k] * 2 + was[i + 1][k]) / 4
  }
}

function resample(line) {
  const out = [{ ...line[0] }]
  let left = STEP
  for (let i = 1; i < line.length; i++) {
    let [ax, az] = [line[i - 1].x, line[i - 1].z]
    const { x: bx, z: bz } = line[i]
    let d = Math.hypot(bx - ax, bz - az)
    while (d >= left) {
      ax += ((bx - ax) * left) / d
      az += ((bz - az) * left) / d
      out.push({ x: ax, z: az })
      d -= left
      left = STEP
    }
    left -= d
  }
  return out
}

// Sets the way out over the drop, (nx, nz), on every point.
function face(line) {
  line.forEach((p, i) => {
    const a = line[Math.max(0, i - 2)]
    const b = line[Math.min(line.length - 1, i + 2)]
    const d = Math.hypot(b.x - a.x, b.z - a.z) || 1
    p.nx = (b.z - a.z) / d
    p.nz = -(b.x - a.x) / d
  })
}

// The runs of an outline that are a brink, facing out to their left or right alike.
function brinks(outline) {
  smooth(outline, 3, ['x', 'z'])
  const line = resample(outline)
  if (line.length < 4) return []
  face(line)
  const runs = []
  for (const way of [1, -1]) {
    let run = []
    const close = () => {
      if ((run.length - 1) * STEP >= SHORTEST) runs.push(run)
      run = []
    }
    for (const p of line) {
      const out = (d) => heightAt(p.x + p.nx * d * way, p.z + p.nz * d * way)
      const good = out(0) > WATER_LEVEL + ABOVE_WATER && out(0) - out(3) > DROP && out(-3) > out(0) - 0.6 && !onTerrace(p.x, p.z, 6) && !underScreen(p.x, p.z)
      if (good) run.push({ x: p.x, z: p.z, nx: p.nx * way, nz: p.nz * way })
      else close()
    }
    close()
  }
  return runs
}

// Moves the points of a run onto the bend in the ground, which is where the drop starts.
function settle(run, byHand) {
  for (const p of run) {
    let best = -Infinity
    for (let d = -2.5; d <= 2.5; d += 0.25) {
      const h = (e) => heightAt(p.x + p.nx * (d + e), p.z + p.nz * (d + e))
      const bend = h(0) - (h(-1) + h(1)) / 2 - Math.abs(d) * 0.03
      if (bend > best) {
        best = bend
        p.shift = d
      }
    }
  }
  smooth(run, 3, ['shift'])
  for (const p of run) {
    p.x += p.nx * p.shift
    p.z += p.nz * p.shift
    p.y = heightAt(p.x, p.z)
  }
  smooth(run, 1, ['x', 'z', 'y'])
  // Never into a truck's way.
  return byHand ? run : run.filter((p) => pastReach(p.x, p.z) > 0.2)
}

// The brinks laid by hand, wherever the ground really drops there.
function laid(outline) {
  smooth(outline, 2, ['x', 'z'])
  const line = resample(outline)
  face(line)
  const drop = (p, way) => heightAt(p.x, p.z) - heightAt(p.x + p.nx * 3 * way, p.z + p.nz * 3 * way)
  const way = line.reduce((sum, p) => sum + drop(p, 1) - drop(p, -1), 0) > 0 ? 1 : -1
  for (const p of line) {
    p.nx *= way
    p.nz *= way
  }
  settle(line, true)
  const runs = [[]]
  for (const p of line) {
    if (heightAt(p.x - p.nx * 0.5, p.z - p.nz * 0.5) - heightAt(p.x + p.nx * 3, p.z + p.nz * 3) > DROP) runs.at(-1).push(p)
    else runs.push([])
  }
  return runs.filter((run) => run.length > 3)
}

export function cliffEdgeGeometry() {
  const strips = []
  const runs = [...outlines().flatMap(brinks).map((run) => settle(run, false)), ...[...bankBrinks(), hairpinBrink().map(({ x, z }) => ({ x, z }))].flatMap(laid)]
  for (const line of runs) {
    if (line.length < 4) continue
    // Rows run left to right as seen from out over the drop.
    const [a, b] = [line[0], line[1]]
    if ((b.x - a.x) * a.nz - (b.z - a.z) * a.nx < 0) line.reverse()
    const held = [line[0], line.at(-1)].map((p) => closest(p.x, p.z).dist < 8.5)
    strips.push(
      line.map((p, i) => {
        // Whole where it meets a bridge, or thinning out into the ground.
        const end = Math.min(held[0] ? Infinity : i, held[1] ? Infinity : line.length - 1 - i)
        const whole = smoothstep(end / 3)
        // Slabs a few meters long that stand out by turns, with chips between.
        const slab = chip(Math.floor(i / 3), Math.round(line[0].x), 7) - 0.4
        return PROFILE.map(({ out, up, ragged }, k) => {
          const push = out * (0.4 + 0.6 * whole) + (k > 1 ? slab * 0.7 : 0) * whole + (chip(p.x, p.z, k) - 0.5) * ragged * 2 * whole
          const x = p.x + p.nx * push
          const z = p.z + p.nz * push
          // The top lies on the ground behind the brink; the rest hangs from the brink's own height.
          const from = k < 2 ? heightAt(x, z) : p.y
          const rise = up + (k === 1 || k === 2 ? chip(p.z, p.x, k) * 0.2 : k > 2 ? (chip(p.z, p.x, k) - 0.5) * ragged : 0)
          return [x, from + (k === 0 ? up : rise) - (1 - whole) * 0.8, z]
        })
      }),
    )
  }
  return rockStrips(strips)
}

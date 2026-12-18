import { FloatType, HalfFloatType, NearestFilter, RedFormat, RGFormat, Vector2 } from 'three/webgpu'
import { Fn, If, Loop, PI2, cos, cross, dot, float, floor, int, ivec2, luminance, max, min, mix, normalize, rtt, sin, smoothstep, uniform, uv, vec2, vec3, vec4 } from 'three/tsl'
import { CAST_LIMIT } from './aoMarks.js'

const SCALE = 1 / 3 // resolution of the AO passes, per axis
const SAMPLES = 8 // per pixel; the 4x4 dither and the blur after it make that 128 spread directions
const MAX_RADIUS = 0.12 // of the screen height, so a close-up does not scatter its reads (slow)
const GONE = 50000 // metres; fits the half-float passes
const FADE_NEAR = 70 // metres: occlusion fades out over this range
const FADE_FAR = 130

// Real-time ambient occlusion from the depth buffer alone, so the scene is not drawn a second time.
// 1. Low resolution: distance, one read per pixel. Multisampled depth is slow to read, so only here.
// 2. Low resolution: a few dithered distance reads around each pixel.
// 3. Low resolution: a 4x4 blur, the size of the dither tile, that stops at depth edges.
// 4. Full resolution, inside the grade: the nearest blurred pixels on the same surface.
// Passes 2 and 3 store (openness, distance).
export function createAO(renderer, camera, depthNode, colorNode) {
  const u = {
    strength: uniform(1),
    radius: uniform(1),
    sunlit: uniform(0.5),
    tan: uniform(new Vector2(1, 1)), // half view size at distance 1
    clip: uniform(new Vector2(0.1, 900)),
    full: uniform(new Vector2(1, 1)),
    low: uniform(new Vector2(1, 1)),
  }

  const distanceAt = (at) => {
    const d = depthNode.sample(at).r
    return u.clip.x.mul(u.clip.y).div(u.clip.y.sub(d.mul(u.clip.y.sub(u.clip.x))))
  }
  const snap = (at) => floor(at.mul(u.low)).add(0.5).div(u.low)
  // A low-resolution pixel holds the distance of one full-resolution pixel. Its position must use
  // that pixel's centre, or flat ground occludes itself. At half size, centres fall exactly between
  // full-resolution pixels, so the nudge keeps rounding from picking a different side each row.
  const source = (low) => floor(floor(low.mul(u.low)).add(0.5).mul(u.full).div(u.low).add(0.25)).add(0.5).div(u.full)
  const viewAt = (low) => {
    const z = distance.sample(low).r.toVar()
    const at = source(low).toVar()
    return vec3(at.x.mul(2).sub(1).mul(u.tan.x).mul(z), float(1).sub(at.y.mul(2)).mul(u.tan.y).mul(z), z.negate())
  }
  const texture = (node, type = HalfFloatType, format = RGFormat) => {
    const target = rtt(node, null, null, { resolutionScale: SCALE, type, format, depthBuffer: false })
    target.value.minFilter = target.value.magFilter = NearestFilter
    return target
  }

  // Surfaces marked as casting nothing are moved out of reach, so every later step ignores them.
  const distance = texture(Fn(() => {
    const at = source(uv()).toVar()
    return vec4(colorNode.sample(at).a.lessThan(CAST_LIMIT).select(distanceAt(at), GONE), 0, 0, 1)
  })(), FloatType, RedFormat)

  const raw = texture(Fn(() => {
    const at = snap(uv()).toVar()
    const p = viewAt(at).toVar()
    const z = p.z.negate().toVar()
    const open = float(1).toVar()

    If(z.lessThan(FADE_FAR), () => {
      // Surface normal from the neighbours; the closer one on each axis is on the same surface.
      const px = u.low.reciprocal().toVar()
      const r = viewAt(at.add(vec2(px.x, 0))).sub(p).toVar()
      const l = p.sub(viewAt(at.sub(vec2(px.x, 0)))).toVar()
      const d = viewAt(at.add(vec2(0, px.y))).sub(p).toVar()
      const t = p.sub(viewAt(at.sub(vec2(0, px.y)))).toVar()
      const dx = r.z.abs().lessThan(l.z.abs()).select(r, l)
      const dy = d.z.abs().lessThan(t.z.abs()).select(d, t)
      const n = normalize(cross(dy, dx)).toVar()

      // Each pixel of a 4x4 tile turns and pushes the spiral its own way.
      const cell = ivec2(floor(uv().mul(u.low))).toVar()
      const turn = float(cell.x.add(cell.y).bitAnd(int(3)).mul(4).add(cell.x.bitAnd(int(3)))).div(16).toVar()
      const push = float(cell.y.sub(cell.x).bitAnd(int(3))).add(0.5).div(4).toVar()
      const reach = min(u.radius.div(z.mul(u.tan.y).mul(2)), MAX_RADIUS).toVar()
      const aspect = u.full.y.div(u.full.x)
      const r2 = u.radius.mul(u.radius).toVar()

      const sum = float(0).toVar()
      Loop(SAMPLES, ({ i }) => {
        const step = float(i).add(push).div(SAMPLES).toVar()
        const angle = float(i).mul(0.381966).add(turn).mul(PI2).toVar()
        const to = at.add(vec2(cos(angle).mul(aspect), sin(angle)).mul(step).mul(reach)).toVar()
        const v = viewAt(snap(to)).sub(p).toVar()
        const vv = dot(v, v).toVar()
        const rise = dot(v, n).div(max(vv.sqrt(), 0.001)).sub(0.12).max(0)
        const near = float(1).sub(vv.div(r2)).max(0)
        // Off-screen reads would repeat the border pixel.
        const inside = to.x.greaterThan(0).and(to.x.lessThan(1)).and(to.y.greaterThan(0)).and(to.y.lessThan(1))
        sum.addAssign(inside.select(rise.mul(near), 0))
      })
      const shut = sum.div(SAMPLES).mul(4.5).min(1)
      open.assign(float(1).sub(shut.mul(float(1).sub(smoothstep(FADE_NEAR, FADE_FAR, z)))))
    })
    return vec4(open, z, 0, 1)
  })())

  // Flat ground seen at a low angle changes distance fast from pixel to pixel, more so far away.
  const sameSurface = (a, b) => float(1).sub(a.sub(b).abs().div(b.mul(0.03).add(b.mul(b).mul(0.0015)))).max(0)

  const soft = texture(Fn(() => {
    const at = floor(uv().mul(u.low)).add(0.5).toVar()
    const z = raw.sample(at.div(u.low)).g.toVar()
    const sum = vec2(0).toVar()
    Loop(16, ({ i }) => {
      const offset = vec2(float(i.bitAnd(int(3))), float(i.shiftRight(int(2)))).sub(2)
      const s = raw.sample(at.add(offset).div(u.low)).rg.toVar()
      const w = sameSurface(s.g, z).toVar()
      sum.addAssign(vec2(s.r.mul(w), w))
    })
    return vec4(sum.x.div(sum.y.max(0.0001)), z, 0, 1)
  })())

  const openness = Fn(() => {
    const here = uv().toVar()
    const z = distanceAt(here).toVar()
    const grid = here.mul(u.low).sub(0.5).toVar()
    const base = floor(grid).toVar()
    const f = grid.sub(base).toVar()
    const sum = vec2(0).toVar()
    for (const [x, y] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const s = soft.sample(base.add(vec2(x + 0.5, y + 0.5)).div(u.low)).rg.toVar()
      const w = (x ? f.x : f.x.oneMinus()).mul(y ? f.y : f.y.oneMinus()).mul(sameSurface(s.g, z).add(0.001)).toVar()
      sum.addAssign(vec2(s.r.mul(w), w))
    }
    return sum.x.div(sum.y.max(0.00001)).clamp(0, 1).pow(u.strength)
  })

  // 1 on a normal surface, 0 on one marked to take no occlusion, between the two behind dust. Cubed,
  // since lit dust outshines the dark things behind it: they fade from the mix faster than it covers them.
  const receives = (color) => float(2).sub(color.a).clamp(0, 1).pow(3)

  return {
    u,
    // The scene colour with occlusion. Sun-bright pixels keep part of their light: occlusion
    // blocks the sky, not the sun. This also spares dust and spray, which write no depth.
    shade: Fn(([color]) => {
      const bright = smoothstep(float(0.15), float(0.9), luminance(color.rgb))
      const spared = bright.mul(u.sunlit.oneMinus()).oneMinus().mul(receives(color)).oneMinus()
      const k = mix(openness(), float(1), spared)
      return vec4(color.rgb.mul(k), color.a)
    }),
    view: Fn(() => vec4(vec3(mix(float(1), openness(), receives(colorNode))), 1)),
    // Once per frame, before the pipeline renders.
    update() {
      const e = camera.projectionMatrix.elements
      u.tan.value.set(1 / e[0], 1 / e[5])
      u.clip.value.set(camera.near, camera.far)
      renderer.getDrawingBufferSize(u.full.value)
      u.low.value.copy(u.full.value).multiplyScalar(SCALE).floor()
    },
  }
}

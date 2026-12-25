// Color curves on the finished picture, as in After Effects: points on a 0 to 255 square, joined by a smooth line.
// A curve is kept as text, "in,out in,out ...", so look.js holds it on one line and a copy of the settings is a real copy.
export const FLAT = '0,0 255,255'
// Settings key, button label and line color of each curve. The first one works on all three colors.
export const CHANNELS = [
  ['curveRGB', 'RGB', '#f6f1e6'],
  ['curveR', 'Red', '#ff6257'],
  ['curveG', 'Green', '#5fd66f'],
  ['curveB', 'Blue', '#62a0ff'],
]
export const LUT_SIZE = 256

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

export function readPoints(text) {
  const points = String(text ?? FLAT).trim().split(/\s+/).map((pair) => pair.split(',').map(Number))
  const good = points.length > 1 && points.every(([x, y], i) => Number.isFinite(x) && Number.isFinite(y) && (!i || x > points[i - 1][0]))
  return good ? points : readPoints(FLAT)
}

export const writePoints = (points) => points.map((p) => p.join(',')).join(' ')

// A natural cubic spline through the points, level outside the first and last. Takes and gives 0 to 255.
export function curveThrough(points) {
  const n = points.length
  // The bend (second derivative) at every point, none at the ends.
  const bend = new Array(n).fill(0)
  const carry = new Array(n).fill(0)
  for (let i = 1; i < n - 1; i++) {
    const [[x0, y0], [x1, y1], [x2, y2]] = points.slice(i - 1, i + 2)
    const share = (x1 - x0) / (x2 - x0)
    const p = share * bend[i - 1] + 2
    bend[i] = (share - 1) / p
    carry[i] = (6 * ((y2 - y1) / (x2 - x1) - (y1 - y0) / (x1 - x0)) / (x2 - x0) - share * carry[i - 1]) / p
  }
  bend[n - 1] = 0
  for (let i = n - 2; i >= 0; i--) bend[i] = bend[i] * bend[i + 1] + carry[i]
  return (x) => {
    if (x <= points[0][0]) return clamp(points[0][1], 0, 255)
    if (x >= points[n - 1][0]) return clamp(points[n - 1][1], 0, 255)
    let i = 1
    while (points[i][0] < x) i++
    const [x0, y0] = points[i - 1]
    const [x1, y1] = points[i]
    const h = x1 - x0
    const a = (x1 - x) / h
    const b = 1 - a
    return clamp(a * y0 + b * y1 + ((a * a * a - a) * bend[i - 1] + (b * b * b - b) * bend[i]) * h * h / 6, 0, 255)
  }
}

// False when the curves would change nothing, so grade.js can leave them out.
export function curvesActive(s) {
  return !!s.curvesOn && CHANNELS.some(([key]) => (s[key] ?? FLAT) !== FLAT)
}

// Calls put(step, r, g, b), 0 to 1, for every step of the table. Each color's own curve first, then the shared one.
export function bakeCurves(s, put) {
  const [all, ...own] = CHANNELS.map(([key]) => curveThrough(readPoints(s[key])))
  for (let i = 0; i < LUT_SIZE; i++) {
    const x = i / (LUT_SIZE - 1) * 255
    put(i, ...own.map((curve) => all(curve(x)) / 255))
  }
}

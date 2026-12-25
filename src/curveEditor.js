import { CHANNELS, curveThrough, FLAT, readPoints, writePoints } from './colorCurves.js'

// Closest a click may land to a point and still take hold of it, and how far outside the box a point is let go, in curve units.
const GRAB = 12
const DROP = 28

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))

// The Curves box in the P panel (tuner.js). Click the line to add a point, drag to move it, drag it out of the box or
// double-click it to remove it. Returns the same { row, sync } as makeRow there.
export function createCurveEditor(settings, changed) {
  const row = document.createElement('div')
  row.className = 'curves'
  row.innerHTML = `<div class="curves-tabs"></div>
    <svg viewBox="-6 -6 267 267"><path class="curves-grid" d="M0 0H255V255H0ZM63.75 0V255M127.5 0V255M191.25 0V255M0 63.75H255M0 127.5H255M0 191.25H255M0 255L255 0"/><g></g></svg>
    <div class="curves-foot"><span></span><button type="button">Reset curve</button></div>`
  const svg = row.querySelector('svg')
  const drawing = svg.querySelector('g')
  const readout = row.querySelector('.curves-foot span')
  let channel = CHANNELS[0]
  let points = []
  let held = -1
  // Time of the last added point: the second half of a double-click on the empty line must not remove it again.
  let addedAt = -Infinity

  const buttons = CHANNELS.map((entry) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.textContent = entry[1]
    button.style.setProperty('--curve', entry[2])
    button.addEventListener('click', () => {
      button.blur()
      channel = entry
      sync()
    })
    row.querySelector('.curves-tabs').append(button)
    return button
  })

  function line(key) {
    const curve = curveThrough(readPoints(settings[key]))
    let d = ''
    for (let x = 0; x <= 255; x += 3) d += `${x ? 'L' : 'M'}${x} ${(255 - curve(x)).toFixed(1)}`
    return d
  }

  function draw() {
    // Bent curves of the other channels stay visible, faintly.
    const others = CHANNELS.filter((c) => c !== channel && settings[c[0]] !== FLAT)
      .map(([key, , color]) => `<path class="curves-line is-other" stroke="${color}" d="${line(key)}"/>`).join('')
    const dots = points.map(([x, y], i) => `<circle cx="${x}" cy="${255 - y}" r="${i === held ? 6 : 4.5}" fill="${channel[2]}"/>`).join('')
    drawing.innerHTML = `${others}<path class="curves-line" stroke="${channel[2]}" d="${line(channel[0])}"/>${dots}`
    readout.textContent = held >= 0 ? `In ${points[held][0]}  Out ${points[held][1]}` : 'Click to add, drag out to remove'
    buttons.forEach((button, i) => {
      button.classList.toggle('is-on', CHANNELS[i] === channel)
      button.classList.toggle('is-bent', settings[CHANNELS[i][0]] !== FLAT)
    })
  }

  function sync() {
    held = -1
    points = readPoints(settings[channel[0]])
    draw()
  }

  function commit() {
    settings[channel[0]] = writePoints(points)
    draw()
    changed()
  }

  function at(event) {
    const p = new DOMPoint(event.clientX, event.clientY).matrixTransform(svg.getScreenCTM().inverse())
    return [p.x, 255 - p.y]
  }

  function nearest([x, y]) {
    let best = -1
    let reach = GRAB
    points.forEach((p, i) => {
      const d = Math.hypot(p[0] - x, p[1] - y)
      if (d < reach) { best = i; reach = d }
    })
    return best
  }

  svg.addEventListener('pointerdown', (event) => {
    if (event.button !== 0) return
    event.preventDefault()
    const spot = at(event)
    held = nearest(spot)
    if (held < 0) {
      const x = clamp(Math.round(spot[0]), 0, 255)
      // Beside a point there may be no free step left.
      if (points.some((p) => p[0] === x)) return
      points.push([x, clamp(Math.round(spot[1]), 0, 255)])
      points.sort((a, b) => a[0] - b[0])
      held = points.findIndex((p) => p[0] === x)
      addedAt = performance.now()
      commit()
    }
    svg.setPointerCapture(event.pointerId)
    draw()
  })

  svg.addEventListener('pointermove', (event) => {
    if (held < 0) return
    const [x, y] = at(event)
    const inner = held > 0 && held < points.length - 1
    if (inner && (x < -DROP || x > 255 + DROP || y < -DROP || y > 255 + DROP)) {
      points.splice(held, 1)
      held = -1
      commit()
      return
    }
    const low = held > 0 ? points[held - 1][0] + 1 : 0
    const high = held < points.length - 1 ? points[held + 1][0] - 1 : 255
    points[held] = [clamp(Math.round(x), low, high), clamp(Math.round(y), 0, 255)]
    commit()
  })

  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    svg.addEventListener(type, () => {
      if (held < 0) return
      held = -1
      draw()
    })
  }

  svg.addEventListener('dblclick', (event) => {
    const i = nearest(at(event))
    if (i <= 0 || i === points.length - 1 || performance.now() - addedAt < 600) return
    points.splice(i, 1)
    commit()
  })

  row.querySelector('.curves-foot button').addEventListener('click', (event) => {
    event.currentTarget.blur()
    settings[channel[0]] = FLAT
    sync()
    changed()
  })

  sync()
  return { row, sync }
}

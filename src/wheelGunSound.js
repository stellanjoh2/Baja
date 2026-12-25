// The pit crew's wheel guns, made from nothing: an air motor's whine, the hammer that beats inside the gun when the
// nut is tight, the ring of the socket, and the air let out at the end. Each take is worked out once into a buffer
// and played like a recording.

// A tight nut first: the hammer beats it loose, then the motor runs away with it.
export const WHEEL_OFF = { length: 0.85, hammer: 0.42 }
// Runs the nut on, and hammers when it seats. puff: the air at the end.
export const WHEEL_ON = { length: 0.95, hammer: 0.45, puff: 0.12 }
const TAKES = 2
// Ringing steel: how high (Hz), how loud, and how long (s).
const RING = [[1480, 0.5, 0.034], [2370, 0.75, 0.026], [3640, 0.55, 0.018], [5230, 0.4, 0.012], [7100, 0.2, 0.008]]
const TAIL = 0.12
// One turn of the motor's tone: seven overtones, each a little weaker than the last.
const MOTOR = Float32Array.from({ length: 4096 }, (_, i) => {
  let sum = 0
  for (let k = 1; k <= 7; k++) sum += Math.sin((2 * Math.PI * i * k) / 4096) / k ** 0.85
  return sum
})

// Repeatable noise, so a take is the same every time.
function noiseFrom(seed) {
  let s = seed >>> 0
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0
    return s / 2147483648 - 1
  }
}
// The motor's tone and the gear's over it, by how many turns each has made.
const whineAt = (phase, gear) => MOTOR[Math.floor((phase % 1) * MOTOR.length)] * 0.3 + Math.sin(2 * Math.PI * gear) * 0.12
const ramp = (t, from, to) => Math.max(0, Math.min(1, (t - from) / (to - from)))

function finish(data, rate, level) {
  // A little drive glues the layers, as a small loud tool does to a microphone.
  let top = 1e-6
  for (let i = 0; i < data.length; i++) {
    data[i] = Math.tanh(data[i] * 1.5)
    top = Math.max(top, Math.abs(data[i]))
  }
  const fade = Math.round(rate * 0.012)
  for (let i = 0; i < data.length; i++) data[i] *= (level / top) * Math.min(1, (data.length - i) / fade)
  return data
}

// Adds a dying sine. Each sample comes from the two before it, which is far cheaper than asking for every sine.
function ring(data, start, rate, hz, level, long) {
  const step = (2 * Math.PI * hz) / rate
  const fall = Math.exp(-1 / (rate * long))
  const a = 2 * fall * Math.cos(step)
  const b = -fall * fall
  let before = 0
  let now = level * fall * Math.sin(step)
  const end = Math.min(data.length, start + Math.round(rate * long * 6))
  for (let i = start; i < end; i++) {
    data[i] += before
    const next = a * now + b * before
    before = now
    now = next
  }
}

function strike(data, rate, at, power, tune, noise) {
  const start = Math.round(at * rate)
  const partial = (hz, loud, long) => ring(data, start, rate, hz * tune, loud * power, long)
  partial(165, 0.9, 0.018)
  for (const [hz, loud, long] of RING) partial(hz, loud * 0.55, long)
  let left = 0.9 * power
  const fall = Math.exp(-1 / (rate * 0.0022))
  for (let i = start; i < data.length && left > 0.002; i++, left *= fall) data[i] += noise() * left
}

// kind: 'off' or 'on'. Returns samples at `rate`.
export function wheelGun(kind, rate, take = 0) {
  const off = kind === 'off'
  const { length, hammer } = off ? WHEEL_OFF : WHEEL_ON
  const noise = noiseFrom(977 + take * 131 + (off ? 0 : 57))
  const tune = 1 + take * 0.07
  const data = new Float32Array(Math.round((length + TAIL) * rate))
  const seat = off ? 0 : length - hammer - WHEEL_ON.puff
  const stop = off ? length - 0.06 : length - WHEEL_ON.puff
  let phase = 0
  let gear = 0
  let air = 0
  for (let i = 0; i < data.length; i++) {
    const t = i / rate
    // Turns of the motor as a tone: it labors while the hammer works, and screams when the nut runs free.
    const hz = tune * (off
      ? 360 + 60 * ramp(t, 0, hammer) + 820 * ramp(t, hammer, hammer + 0.2) ** 0.7
      : 300 + 900 * ramp(t, 0, 0.17) ** 0.6 - 760 * ramp(t, seat - 0.02, seat + 0.05))
    const on = ramp(t, 0, 0.012) * (1 - ramp(t, stop, stop + 0.05))
    phase += hz / rate
    gear += (hz * 2.71) / rate
    const whine = whineAt(phase, gear)
    // The air comes out in puffs as the vanes pass, bright and raspy.
    const raw = noise()
    air += (raw - air) * 0.32
    const breath = (raw - air) * (0.35 + 0.65 * Math.abs(Math.sin(Math.PI * phase))) * (0.28 + hz / 2600)
    const hiss = (raw - air) * 0.5 * ramp(t, stop, stop + 0.01) * Math.exp(-Math.max(0, t - stop) / 0.045)
    data[i] = (whine * 0.6 + breath * 0.75) * on + hiss
  }
  // The hammer: quick blows, never quite even, slowing a little as the nut seats.
  const from = off ? 0.008 : seat
  let n = 0
  for (let t = from; t < from + hammer; n++) {
    const into = (t - from) / hammer
    strike(data, rate, t, (off ? 0.8 + 0.2 * into : 0.65 + 0.4 * into) * (0.88 + 0.12 * noise()), tune * (1 + 0.02 * noise()), noise)
    t += 1 / ((off ? 34 + 12 * into : 43 - 9 * into) * (1 + 0.05 * noise()))
  }
  return finish(data, rate, 0.9)
}

// The same kind of motor, small and well oiled, for a machine that only has to turn something: no hammer, just the teeth
// of its gears ticking by, and one pitch (`hz`) from start to stop. `breath`: how much air is in it. `ticks` a second,
// each `tick` as hard as a full blow. Not set to any level.
export function smallMotor(length, rate, { hz, breath, ticks, tick }) {
  const noise = noiseFrom(613 + hz)
  const data = new Float32Array(Math.round(length * rate))
  let phase = 0
  let gear = 0
  let air = 0
  for (let i = 0; i < data.length; i++) {
    const t = i / rate
    const on = ramp(t, 0, 0.03) * (1 - ramp(t, length - 0.05, length))
    // It sags a little as it starts and stops.
    const pace = hz * (0.93 + 0.07 * on)
    phase += pace / rate
    gear += (pace * 2.71) / rate
    const raw = noise()
    air += (raw - air) * 0.32
    data[i] = (whineAt(phase, gear) * 0.6 + (raw - air) * breath * (0.35 + 0.65 * Math.abs(Math.sin(Math.PI * phase)))) * on
  }
  for (let t = 0.02; t < length - 0.05; t += (1 + 0.06 * noise()) / ticks) strike(data, rate, t, tick * (0.85 + 0.15 * noise()), 1.15, noise)
  // The last tooth settles as it stops.
  strike(data, rate, length - 0.05, tick * 1.6, 1, noise)
  const fade = Math.round(rate * 0.012)
  for (let i = Math.max(0, data.length - fade); i < data.length; i++) data[i] *= (data.length - i) / fade
  return data
}

// A wheel let down against the hub or the ground: rubber first, then a dull ring.
export function wheelClunk(rate) {
  const noise = noiseFrom(4211)
  const data = new Float32Array(Math.round(rate * 0.24))
  let soft = 0
  for (let i = 0; i < data.length; i++) {
    const t = i / rate
    soft += (noise() - soft) * 0.09
    data[i] = Math.sin(2 * Math.PI * (92 - 60 * t) * t) * Math.exp(-t / 0.055) + soft * 2.2 * Math.exp(-t / 0.03)
      + (Math.sin(2 * Math.PI * 640 * t) * 0.16 + Math.sin(2 * Math.PI * 1130 * t) * 0.1) * Math.exp(-t / 0.045)
  }
  return finish(data, rate, 0.8)
}

// The takes as audio buffers, one made every few frames after the sound starts, so none of them is felt.
export function createWheelGuns(ctx) {
  const takes = { off: [], on: [], clunk: [] }
  const jobs = [['clunk', 0]]
  for (let take = 0; take < TAKES; take++) jobs.push(['off', take], ['on', take])
  const make = () => {
    const [kind, take] = jobs.shift()
    const data = kind === 'clunk' ? wheelClunk(ctx.sampleRate) : wheelGun(kind, ctx.sampleRate, take)
    const buffer = ctx.createBuffer(1, data.length, ctx.sampleRate)
    buffer.copyToChannel(data, 0)
    takes[kind].push(buffer)
    if (jobs.length > 0) setTimeout(make, 60)
  }
  setTimeout(make, 400)
  return { pick: (kind, i) => takes[kind][i % Math.max(1, takes[kind].length)] ?? null }
}

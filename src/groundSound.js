// Procedural tire sound on loose ground, for the player's truck. Three grounds, each built from what
// makes its noise:
// - sand: thousands of grains a second pouring off the tread, a soft uneven hush
// - gravel: stones struck one by one, heard apart at a crawl and as a roar at speed
// - grass: blades whipping past in short swishes, over soft soil
// A low body under all three carries the weight of the truck.
// Everything is noise, never a tone: pitched knocks blur into a gobbling voice.

// Rate of the baked loops. Nothing here reaches above 12 kHz, and half the rate bakes in half the time.
const RATE = 24000
// Loop lengths, s. All different, so the layers never line up the same way twice.
const SAND_LOOP = 5.3
const CHIPS_LOOP = 4.7
const STONES_LOOP = 6.1
const GRASS_LOOP = 5.9
const BODY_LOOP = 4.3

// Grains a second in the sand. Fewer sounds like a rain stick, more like plain hiss.
const SAND_GRAINS = 3200
// Hits a second at full speed: small chips blurring together, and stones big enough to hear one by one.
const CHIPS = 420
const STONES = 34
// Swishes a second in the grass.
const SWISHES = 46

// Ground speed (m/s) where rolling is first heard and where it is full.
const SLOW = 0.8
const FAST = 26
// How much duller each ground is at a crawl than at full speed: lowpass, Hz.
const SAND_TOP = [600, 2100]
const CHIPS_TOP = [1000, 1900]
const STONES_TOP = [1200, 1800]
const GRASS_TOP = [2200, 5200]
// The body's lowpass on [sand, gravel, grass], Hz, and how loud it is under each.
const BODY_TOP = [260, 420, 200]
const BODY_SHARE = [0.39, 0.35, 0.6]
// Pitch lift in a full slide.
const DIG_LIFT = 0.2
// Gravel sings a little more: higher still, and brighter on top of that.
const GRAVEL_LIFT = 0.32
const GRAVEL_BRIGHT = 0.25

// Loudness of the layers. Every loop is baked to the same RMS, so these compare directly.
const SAND_LEVEL = 0.57
const CHIPS_LEVEL = 0.57
const STONES_LEVEL = 0.74
const GRASS_LEVEL = 0.75
const BODY_LEVEL = 0.8
const BAKED_RMS = 0.12
// All of it, into the sfx bus. Full gravel is about 3 dB under one engine on full gas.
// Sand is a few dB lower: it is most of the lap and must not tire the ear.
const LEVEL = 6.6

const clamp = (v, a, b) => Math.max(a, Math.min(b, v))
const between = ([a, b], k) => a + (b - a) * k
const white = () => Math.random() * 2 - 1

// Brings both channels to BAKED_RMS and rounds off the rare spikes, which would only eat headroom.
function level(channels) {
  let sum = 0
  for (const data of channels) for (const v of data) sum += v * v
  const k = BAKED_RMS / Math.sqrt(sum / (channels.length * channels[0].length) || 1)
  const top = 0.5
  for (const data of channels) {
    for (let i = 0; i < data.length; i++) data[i] = Math.tanh((data[i] * k) / top) * top
  }
  return channels
}

function stereo(seconds) {
  const length = Math.round(seconds * RATE)
  return [new Float32Array(length), new Float32Array(length)]
}

// One-pole filter coefficient.
const pole = (hz) => 1 - Math.exp((-2 * Math.PI * hz) / RATE)

// A slow random wave that ends where it starts: about `hz` bumps a second, 0..1.
function drift(length, hz) {
  const count = Math.max(4, Math.round((length / RATE) * hz))
  const points = Float32Array.from({ length: count }, Math.random)
  return (i) => {
    const at = (i / length) * count
    const n = Math.floor(at)
    const t = at - n
    return points[n % count] + (points[(n + 1) % count] - points[n % count]) * t * t * (3 - 2 * t)
  }
}

export function bakeSand() {
  const channels = stereo(SAND_LOOP)
  const length = channels[0].length
  // Sand comes off the tread in surges, shared by both ears so they breathe together.
  const surge = drift(length, 3.5)
  const flutter = drift(length, 17)
  const low = pole(2400)
  const cut = pole(330)
  for (const data of channels) {
    const grains = new Float32Array(length)
    for (let n = 0; n < SAND_GRAINS * SAND_LOOP; n++) {
      grains[Math.floor(Math.random() * length)] += white() * (0.4 + Math.random() ** 4 * 1.6)
    }
    let a = 0
    let b = 0
    let c = 0
    // Two rounds, so the end runs into the start without a click.
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < length; i++) {
        a += (grains[i] + white() * 0.09 - a) * low
        b += (a - b) * low
        c += (b - c) * cut
        data[i] = (b - c) * (0.5 + 0.55 * surge(i) + 0.3 * flutter(i))
      }
    }
  }
  return level(channels)
}

// One struck stone: a burst of noise in a wide band round `hz`, off to one side by `pan` (0..1).
function strike(channels, at, hz, decay, size, pan) {
  const [left, right] = channels
  const length = left.length
  const n = Math.floor(decay * 6 * RATE)
  const low = pole(hz * 1.5)
  const cut = pole(hz * 0.5)
  const fall = Math.exp(-1 / (decay * RATE))
  const l = Math.sqrt(1 - pan) * size
  const r = Math.sqrt(pan) * size
  let a = 0
  let b = 0
  let c = 0
  let env = 1
  for (let i = 0; i < n; i++) {
    a += (white() - a) * low
    b += (a - b) * low
    c += (b - c) * cut
    // A few samples of attack: a knock, not a click.
    const v = (b - c) * env * Math.min(1, (i + 1) / 8)
    env *= fall
    const j = (at + i) % length
    left[j] += v * l
    right[j] += v * r
  }
}

export function bakeChips() {
  const channels = stereo(CHIPS_LOOP)
  for (let n = 0; n < CHIPS * CHIPS_LOOP; n++) {
    const at = Math.floor(Math.random() * channels[0].length)
    strike(channels, at, 900 + Math.random() * 1700, 0.002 + Math.random() * 0.004, 0.3 + Math.random() ** 2 * 0.7, 0.15 + Math.random() * 0.7)
  }
  return level(channels)
}

export function bakeStones() {
  const channels = stereo(STONES_LOOP)
  for (let n = 0; n < STONES * STONES_LOOP; n++) {
    const at = Math.floor(Math.random() * channels[0].length)
    // Many small, few big. A bigger stone is louder, duller and rings off slower.
    const big = Math.random() ** 2.2
    const hz = 1500 - 1000 * big + white() * 150
    const decay = 0.005 + 0.011 * big
    const size = 0.35 + 0.65 * big
    const pan = 0.1 + Math.random() * 0.8
    strike(channels, at, hz, decay, size, pan)
    // It skips once or twice more, quieter and closer together.
    let gap = 0.03 + Math.random() * 0.04
    let after = at
    for (let k = 0, hops = Math.floor(Math.random() * 3); k < hops; k++) {
      after += Math.floor(gap * RATE)
      gap *= 0.6
      strike(channels, after, hz * 1.15, decay * 0.7, size * 0.45 ** (k + 1), pan)
    }
  }
  return level(channels)
}

export function bakeGrass() {
  const channels = stereo(GRASS_LOOP)
  const [left, right] = channels
  const length = left.length
  for (let n = 0; n < SWISHES * GRASS_LOOP; n++) {
    const at = Math.floor(Math.random() * length)
    const long = Math.floor((0.03 + Math.random() * 0.09) * RATE)
    const size = 0.25 + Math.random() ** 2 * 0.75
    const pan = 0.1 + Math.random() * 0.8
    const l = Math.sqrt(1 - pan) * size
    const r = Math.sqrt(pan) * size
    // The blades bend, then snap back: the swish opens up as it goes and stops sooner than it came.
    const from = pole(900 + Math.random() * 700)
    const to = pole(2600 + Math.random() * 2600)
    const cut = pole(750)
    const peak = 0.55 + Math.random() * 0.25
    let a = 0
    let b = 0
    for (let i = 0; i < long; i++) {
      const t = i / long
      const swell = t < peak ? t / peak : (1 - t) / (1 - peak)
      a += (white() - a) * (from + (to - from) * t)
      b += (a - b) * cut
      const v = (a - b) * swell * swell
      const j = (at + i) % length
      left[j] += v * l
      right[j] += v * r
    }
  }
  return level(channels)
}

export function bakeBody() {
  const channels = stereo(BODY_LOOP)
  const length = channels[0].length
  const bumps = drift(length, 9)
  const low = pole(260)
  const cut = pole(75)
  for (const data of channels) {
    const noise = Float32Array.from({ length }, white)
    let a = 0
    let b = 0
    for (let round = 0; round < 2; round++) {
      for (let i = 0; i < length; i++) {
        a += (noise[i] - a) * low
        b += (a - b) * cut
        data[i] = (a - b) * (0.45 + 0.8 * bumps(i))
      }
    }
  }
  return level(channels)
}

// What the tires say: how loud each ground is, how fast they roll and how hard they dig, all 0..1.
// Each wheel: grounded, paved, and ground: shares of [sand, gravel, grass] under it. dig(wheel) is its slide, 0..1.
export function groundMix(wheels, speed, dig, out = { shares: [0, 0, 0], pace: 0, dig: 0, loud: 0 }) {
  const { shares } = out
  shares.fill(0)
  let slide = 0
  let loose = 0
  for (const w of wheels) {
    if (!w.grounded || w.paved) continue
    loose++
    slide += dig(w)
    for (let i = 0; i < 3; i++) shares[i] += w.ground[i]
  }
  const count = wheels.length || 1
  out.pace = clamp((speed - SLOW) / (FAST - SLOW), 0, 1)
  out.dig = slide / count
  // Digging in is heard even from a standstill.
  out.loud = Math.sqrt(loose / count) * clamp(out.pace ** 0.9 * 0.8 + out.dig * 0.45, 0, 1)
  // Square roots, so a blend of two grounds is as loud as either alone.
  for (let i = 0; i < 3; i++) shares[i] = loose ? Math.sqrt(shares[i] / loose) : 0
  return out
}

function toBuffer(ctx, channels) {
  const buffer = ctx.createBuffer(channels.length, channels[0].length, RATE)
  channels.forEach((data, i) => buffer.copyToChannel(data, i))
  return buffer
}

// Builds the voice into ctx, silent. `out` is not connected anywhere.
export function createGroundVoice(ctx) {
  const out = ctx.createGain()
  out.gain.value = LEVEL

  function layer(channels, top) {
    const source = ctx.createBufferSource()
    source.buffer = toBuffer(ctx, channels)
    source.loop = true
    const low = ctx.createBiquadFilter()
    low.type = 'lowpass'
    low.frequency.value = top
    low.Q.value = 0.5
    const gain = ctx.createGain()
    gain.gain.value = 0
    source.connect(low).connect(gain).connect(out)
    source.start()
    return { source, low, gain }
  }
  const sand = layer(bakeSand(), SAND_TOP[0])
  const chips = layer(bakeChips(), CHIPS_TOP[0])
  const stones = layer(bakeStones(), STONES_TOP[0])
  const grass = layer(bakeGrass(), GRASS_TOP[0])
  const body = layer(bakeBody(), BODY_TOP[0])
  const layers = [sand, chips, stones, grass, body]
  const mix = groundMix([], 0, () => 0)

  function set({ source, low, gain }, now, loud, hz, rate) {
    gain.gain.setTargetAtTime(loud, now, 0.07)
    low.frequency.setTargetAtTime(hz, now, 0.1)
    source.playbackRate.setTargetAtTime(rate, now, 0.1)
  }

  return {
    out,
    // hear 0..1 is how well the camera hears the truck.
    update(now, wheels, speed, hear, dig) {
      const { shares, pace, dig: slide, loud } = groundMix(wheels, speed, dig, mix)
      const [onSand, onGravel, onGrass] = shares
      const lift = 1 + DIG_LIFT * slide
      const stony = 1 + GRAVEL_LIFT * slide
      const bright = stony * (1 + GRAVEL_BRIGHT * slide)
      const volume = loud * hear
      set(sand, now, SAND_LEVEL * volume * onSand, between(SAND_TOP, pace) * lift, (0.7 + 0.4 * pace) * lift)
      // Chips take over from the single stones as the speed comes up, and in a slide.
      const blur = clamp(pace * 1.1 + slide * 0.4, 0, 1)
      set(chips, now, CHIPS_LEVEL * volume * onGravel * (0.25 + 0.75 * blur), between(CHIPS_TOP, pace) * bright, (0.6 + 0.5 * pace) * stony)
      set(stones, now, STONES_LEVEL * volume * onGravel * (1.25 - 0.45 * blur), between(STONES_TOP, pace) * bright, (0.55 + 0.6 * pace) * stony)
      set(grass, now, GRASS_LEVEL * volume * onGrass, between(GRASS_TOP, pace) * lift, (0.6 + 0.6 * pace) * lift)
      let top = 0
      let share = 0
      let all = 0
      for (let i = 0; i < 3; i++) {
        const s = shares[i] * shares[i]
        top += BODY_TOP[i] * s
        share += BODY_SHARE[i] * s
        all += s
      }
      set(body, now, BODY_LEVEL * volume * share, all ? top / all : BODY_TOP[0], 0.75 + 0.45 * pace)
    },
    silence(now) {
      for (const { gain } of layers) gain.gain.setTargetAtTime(0, now, 0.015)
    },
  }
}

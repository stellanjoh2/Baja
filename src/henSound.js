import { assetUrl } from './assetUrl.js'
import { HEN_SOUNDS } from './henSoundMap.js'
import { outputFor } from './slowmoAudio.js'

// The hens' recorded clucks, squawks and wingbeats, all in public/sounds/hens.opus, packed by scripts/hen_sounds.py,
// which is also where to swap a take. Recordings only: until they have loaded, the hens are silent.
const URL = '/sounds/hens.opus'
// The takes are equally loud in the file. This is how loud each kind plays.
const LEVELS = { cluck: 0.6, startled: 1, flap: 0.7 }
// Sounds at once, at most: a whole flock up, and up again for the next truck.
const MOST = 20

export class HenSounds {
  // Create after a tap or key: browsers allow no sound before that.
  constructor(volume = 0.9) {
    const ctx = new (window.AudioContext || window.webkitAudioContext)()
    this.ctx = ctx
    this.out = ctx.createGain()
    this.out.gain.value = volume
    const limit = ctx.createDynamicsCompressor()
    limit.threshold.value = -10
    limit.ratio.value = 12
    // The volume settings and slow motion.
    this.out.connect(limit).connect(outputFor(ctx, 'world'))
    this.busy = 0
    this.last = {}
    this.buffer = null
    this.resume()
    this.load()
  }

  // Phones suspend sound again until the page is touched.
  resume() {
    if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {})
  }

  async load() {
    try {
      const file = await fetch(assetUrl(URL))
      if (!file.ok) throw new Error(file.status)
      this.buffer = await this.ctx.decodeAudioData(await file.arrayBuffer())
    } catch (error) {
      console.warn('The hen sounds did not load', error)
    }
  }

  // type: cluck, startled or flap. loudness: 0 to 1, from the distance.
  play(type, loudness = 1) {
    if (!this.buffer || loudness < 0.03 || this.busy >= MOST) return
    // Never the same take twice in a row.
    const takes = HEN_SOUNDS[type]
    let i = (Math.random() * takes.length) | 0
    if (i === this.last[type]) i = (i + 1) % takes.length
    this.last[type] = i
    const source = this.ctx.createBufferSource()
    const level = this.ctx.createGain()
    source.buffer = this.buffer
    // Every hen sounds a little different.
    source.playbackRate.value = 0.88 + Math.random() * 0.3
    level.gain.value = LEVELS[type] * loudness
    source.connect(level).connect(this.out)
    source.start(this.ctx.currentTime + Math.random() * 0.04, ...takes[i])
    this.busy++
    source.onended = () => this.busy--
  }
}

// Hen sounds. Plays recorded files when loaded, otherwise falls back to small synthesised ones.
// Create after a user tap (browser audio rule).
//   const sounds = new HenSounds();
//   sounds.load({ cluck: ['sfx/cluck1.mp3', 'sfx/cluck2.mp3'], startled: ['sfx/startled1.mp3'], flap: ['sfx/flap1.mp3'] });
export class HenSounds {
  constructor(ctx = new (window.AudioContext || window.webkitAudioContext)(), volume = 0.9) {
    this.ctx = ctx; this.out = ctx.createGain(); this.out.gain.value = volume; 
    const limit = ctx.createDynamicsCompressor(); limit.threshold.value = -10; limit.ratio.value = 12;
    this.out.connect(limit).connect(ctx.destination);
    try { if (navigator.audioSession) navigator.audioSession.type = 'playback'; } catch {}   // iPhone: play even in silent mode
    this.resume();
    this.busy = 0; this.buffers = {};
  }
  /** Call from a tap handler. Phones start and re-suspend audio until the user touches the page. */
  resume() { if (this.ctx.state !== 'running') this.ctx.resume().catch(() => {}); }
  /** @param {Record<string,string[]>} files  urls per type: cluck, startled, flap */
  async load(files) {
    await Promise.all(Object.entries(files).flatMap(([type, urls]) => urls.map(async (url) => {
      try {
        const r = await fetch(url);
        if (!r.ok) throw new Error(r.status);
        (this.buffers[type] ??= []).push(await this.ctx.decodeAudioData(await r.arrayBuffer()));
      } catch (e) { console.warn('HenSounds: could not load', url, e); }
    })));
  }
  _sample(list, loudness) {
    const c = this.ctx, s = c.createBufferSource(), g = c.createGain();
    s.buffer = list[Math.random() * list.length | 0];
    s.playbackRate.value = 0.88 + Math.random() * 0.3;      // every hen sounds a little different
    g.gain.value = loudness;
    s.connect(g).connect(this.out); s.start(c.currentTime + Math.random() * 0.04);
    this.busy++; s.onended = () => this.busy--;
  }
  _tone(at, dur, f0, f1, vol) {
    const c = this.ctx, o = c.createOscillator(), b = c.createBiquadFilter(), g = c.createGain();
    o.type = 'sawtooth'; o.frequency.setValueAtTime(f0, at); o.frequency.exponentialRampToValueAtTime(f1, at + dur);
    b.type = 'bandpass'; b.frequency.value = 1300; b.Q.value = 2.5;
    g.gain.setValueAtTime(0.0001, at); g.gain.exponentialRampToValueAtTime(Math.max(0.001, vol * 1.8), at + 0.012); g.gain.exponentialRampToValueAtTime(0.0001, at + dur);
    o.connect(b).connect(g).connect(this.out); o.start(at); o.stop(at + dur + 0.02);
    this.busy++; o.onended = () => this.busy--;
  }
  /** loudness 0..1, usually from distance */
  play(type, loudness = 1) {
    if (loudness < 0.03 || this.busy > 14) return;
    if (this.buffers[type]?.length) return this._sample(this.buffers[type], loudness);
    const t = this.ctx.currentTime + Math.random() * 0.03, p = 0.85 + Math.random() * 0.35;
    if (type === 'cluck') { const n = 1 + (Math.random() * 3 | 0); for (let i = 0; i < n; i++) this._tone(t + i * 0.17, 0.08, 520 * p, 330 * p, 0.35 * loudness); }
    else if (type === 'startled') { this._tone(t, 0.07, 600 * p, 700 * p, 0.6 * loudness); this._tone(t + 0.1, 0.32, 720 * p, 1150 * p, loudness); }
    else if (type === 'flap') for (let i = 0; i < 4; i++) this._tone(t + i * 0.08, 0.04, 150 * p, 90, 0.4 * loudness);
  }
}

// Voice chat in a race with friends. Off until they press MIC; then on until they mute.
// state: 'asking', 'on', 'muted', or 'blocked' (not allowed, or no microphone).
import { onSettings, settings } from '../settings.js'

// Friend speech arrives quiet next to the race, and an <audio> tag cannot go above the stream.
// Makeup puts talk in front of the engines at 100% Voice volume. The compressor catches a hot mic.
const VOICE_MAKEUP = 6
// A friend counts as talking over this loudness (rms, before the makeup), and for this long after (ms), so the
// speech bubble doesn't blink between words.
const TALK_FROM = 0.012
const TALK_HOLD = 450

export function createVoice(onState) {
  let state = 'asking'
  let stream = null
  let room = null
  let sent = false
  let asking = false
  // peerId -> { speaker, source, meter, heardAt }
  const heard = new Map()

  let ctx = null
  let gain = null

  function set(next) {
    state = next
    onState(next)
  }

  // Master volume is left out on purpose: turning the game down keeps friends as loud as before.
  function level() {
    if (!settings.sound) return 0
    return (settings.voiceVolume / 100) * VOICE_MAKEUP
  }

  function applyLevel() {
    const next = level()
    if (gain && ctx) gain.gain.setTargetAtTime(next, ctx.currentTime, 0.03)
    const live = !!(gain && ctx && ctx.state === 'running')
    for (const entry of heard.values()) {
      // Until Web Audio is running, keep the old tag playback so a friend is still heard.
      entry.speaker.muted = live || next <= 0
      if (!live) entry.speaker.volume = Math.max(0, Math.min(1, next))
    }
  }

  function unlock() {
    if (ctx?.state === 'suspended') ctx.resume().then(applyLevel).catch(() => {})
  }

  function ensureGraph() {
    if (ctx) {
      if (ctx.state === 'suspended') ctx.resume().catch(() => {})
      return
    }
    const AC = window.AudioContext || window.webkitAudioContext
    if (!AC) return
    ctx = new AC()
    gain = ctx.createGain()
    gain.gain.value = level()
    const hold = ctx.createDynamicsCompressor()
    hold.threshold.value = -10
    hold.knee.value = 8
    hold.ratio.value = 8
    hold.attack.value = 0.003
    hold.release.value = 0.12
    gain.connect(hold)
    hold.connect(ctx.destination)
    ctx.addEventListener('statechange', applyLevel)
    if (ctx.state === 'suspended') ctx.resume().then(applyLevel).catch(() => {})
  }

  function makeSpeaker() {
    // Chrome can keep a remote WebRTC stream silent unless an element is also pulling it.
    const speaker = document.createElement('audio')
    speaker.autoplay = true
    speaker.muted = true
    speaker.setAttribute('playsinline', '')
    speaker.hidden = true
    document.body.appendChild(speaker)
    return speaker
  }

  function dropPeer(peerId) {
    const entry = heard.get(peerId)
    if (!entry) return
    try { entry.source?.disconnect() } catch {}
    try { entry.meter?.disconnect() } catch {}
    entry.speaker.srcObject = null
    entry.speaker.remove()
    heard.delete(peerId)
  }

  function dropAll() {
    for (const id of [...heard.keys()]) dropPeer(id)
  }

  function play(peerId, friendStream) {
    if (!peerId) return
    if (!friendStream) {
      dropPeer(peerId)
      applyLevel()
      return
    }
    let entry = heard.get(peerId)
    if (!entry) {
      entry = { speaker: makeSpeaker(), source: null, meter: null, heardAt: -Infinity }
      heard.set(peerId, entry)
    }
    entry.speaker.srcObject = friendStream
    entry.speaker.play().catch(() => {})
    ensureGraph()
    try { entry.source?.disconnect() } catch {}
    entry.source = null
    if (!ctx || !gain) {
      applyLevel()
      return
    }
    entry.source = ctx.createMediaStreamSource(friendStream)
    if (!entry.meter) {
      entry.meter = ctx.createAnalyser()
      entry.meter.fftSize = 1024
      entry.meter.connect(gain)
    }
    entry.source.connect(entry.meter)
    applyLevel()
  }

  onSettings((key) => {
    if (key == null || key === 'sound' || key === 'voiceVolume') applyLevel()
  })
  window.addEventListener('pointerdown', unlock)
  window.addEventListener('keydown', unlock)
  window.addEventListener('padpress', unlock)

  function share() {
    if (!stream || !room || sent) return
    sent = true
    room.addVoice(stream)
  }

  async function ask() {
    if (stream || asking) return
    asking = true
    set('asking')
    try {
      // Echo cancelling keeps the game and friends' own voices out of it without headphones, mostly.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      // Unplugged, or taken back in the browser.
      stream.getAudioTracks()[0].addEventListener('ended', () => {
        stream = null
        sent = false
        set('blocked')
      })
      set('on')
      share()
      ensureGraph()
    } catch {
      set('blocked')
    } finally {
      asking = false
    }
  }

  const wave = new Float32Array(1024)

  return {
    ask,
    // Is this friend speaking right now? Asked every frame of a race.
    talking(peerId, now = performance.now()) {
      const entry = heard.get(peerId)
      if (!entry?.meter) return false
      entry.meter.getFloatTimeDomainData(wave)
      let sum = 0
      for (const v of wave) sum += v * v
      if (Math.sqrt(sum / wave.length) > TALK_FROM) entry.heardAt = now
      return now - entry.heardAt < TALK_HOLD
    },
    get state() {
      return state
    },
    // One friend's voice, for the tests. The first stream still in the mix.
    get heard() {
      return heard.values().next().value?.speaker.srcObject ?? null
    },
    // Friends came or went, or the room has just opened.
    meet(next) {
      room = next
      const live = new Set(room?.peerIds ?? [])
      for (const id of [...heard.keys()]) if (!live.has(id)) dropPeer(id)
      if (stream && room?.peerIds?.length) {
        // A new peer needs the stream; addStream is safe to call again for the room.
        sent = false
        share()
      }
      if (!room?.peerIds?.length) sent = false
    },
    hear(friendStream, peerId) {
      play(peerId ?? 'friend', friendStream)
    },
    toggle() {
      if (!stream) {
        ask()
        return
      }
      const on = state !== 'on'
      for (const track of stream.getAudioTracks()) track.enabled = on
      set(on ? 'on' : 'muted')
    },
    stop() {
      stream?.getTracks().forEach((track) => track.stop())
      dropAll()
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
      window.removeEventListener('padpress', unlock)
      ctx?.close().catch(() => {})
      ctx = null
      gain = null
    },
  }
}

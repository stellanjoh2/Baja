// Voice chat in a race against a friend. Off until they press MIC; then on until they mute.
// state: 'asking', 'on', 'muted', or 'blocked' (not allowed, or no microphone).
import { onSettings, settings } from '../settings.js'

// Friend speech arrives quiet next to the race, and an <audio> tag cannot go above the stream.
// Makeup puts talk in front of the engines at 100% Voice volume. The compressor catches a hot mic.
const VOICE_MAKEUP = 3.2

export function createVoice(onState) {
  let state = 'asking'
  let stream = null
  let room = null
  let sentTo = null
  let asking = false
  // Chrome can keep a remote WebRTC stream silent unless an element is also pulling it.
  const speaker = document.createElement('audio')
  speaker.autoplay = true
  speaker.muted = true
  speaker.setAttribute('playsinline', '')
  speaker.hidden = true
  document.body.appendChild(speaker)

  let ctx = null
  let gain = null
  let source = null

  function set(next) {
    state = next
    onState(next)
  }

  function level() {
    if (!settings.sound) return 0
    return (settings.masterVolume / 100) * (settings.voiceVolume / 100) * VOICE_MAKEUP
  }

  function applyLevel() {
    const next = level()
    if (gain && ctx) gain.gain.setTargetAtTime(next, ctx.currentTime, 0.03)
    // Until Web Audio is running, keep the old tag playback so a friend is still heard.
    const live = !!(gain && ctx && ctx.state === 'running')
    speaker.muted = live || next <= 0
    if (!live) speaker.volume = Math.max(0, Math.min(1, next))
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

  function dropSource() {
    try {
      source?.disconnect()
    } catch {}
    source = null
  }

  function play(friendStream) {
    speaker.srcObject = friendStream
    speaker.play().catch(() => {})
    if (!friendStream) {
      dropSource()
      return
    }
    ensureGraph()
    dropSource()
    if (!ctx || !gain) {
      applyLevel()
      return
    }
    source = ctx.createMediaStreamSource(friendStream)
    source.connect(gain)
    applyLevel()
  }

  onSettings((key) => {
    if (key == null || key === 'sound' || key === 'masterVolume' || key === 'voiceVolume') applyLevel()
  })
  window.addEventListener('pointerdown', unlock)
  window.addEventListener('keydown', unlock)

  function share() {
    if (!stream || !room || room.friend === sentTo) return
    sentTo = room.friend
    if (sentTo) room.addVoice(stream)
  }

  async function ask() {
    if (stream || asking) return
    asking = true
    set('asking')
    try {
      // Echo cancelling keeps the game and the friend's own voice out of it without headphones, mostly.
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: true },
      })
      // Unplugged, or taken back in the browser.
      stream.getAudioTracks()[0].addEventListener('ended', () => {
        stream = null
        sentTo = null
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

  return {
    ask,
    get state() {
      return state
    },
    // The friend's voice, for the tests.
    get heard() {
      return speaker.srcObject
    },
    // The friend came or went, or the room has just opened.
    meet(next) {
      room = next
      if (!room?.friend) play(null)
      share()
    },
    hear(friendStream) {
      play(friendStream)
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
      play(null)
      speaker.remove()
      window.removeEventListener('pointerdown', unlock)
      window.removeEventListener('keydown', unlock)
      ctx?.close().catch(() => {})
      ctx = null
      gain = null
    },
  }
}

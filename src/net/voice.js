// Voice chat in a race against a friend: always on once the browser is allowed the microphone.
// state: 'asking', 'on', 'muted', or 'blocked' (not allowed, or no microphone).

export function createVoice(onState) {
  let state = 'asking'
  let stream = null
  let room = null
  let sentTo = null
  let asking = false
  const speaker = document.createElement('audio')
  speaker.autoplay = true

  function set(next) {
    state = next
    onState(next)
  }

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
      if (!room?.friend) speaker.srcObject = null
      share()
    },
    hear(friendStream) {
      speaker.srcObject = friendStream
      speaker.play().catch(() => {})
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
      speaker.srcObject = null
    },
  }
}

// The connection to a friend: a Trystero room for the introduction and the messages that must arrive, and a
// channel of our own that may drop packets for the trucks. Trystero is loaded only when a race with a friend opens.

const APP_ID = 'bounce-club-friend-race'
// No 0/O or 1/I/L, so a code can be read out loud.
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
// Our channel's number on the shared connection. Trystero's own is the first one, 0 or 1.
const TRUCK_CHANNEL = 40
const PING = 1
const PONG = 2
export const STATE = 3

export function makeCode() {
  return [...crypto.getRandomValues(new Uint8Array(8))].map((n) => LETTERS[n % LETTERS.length]).join('')
}

// on: { join(), leave(), message(data), packet(view), voice(stream), error(code) }. lag is extra one-way delay in ms, for testing.
export async function openRoom(code, on, lag = 0) {
  const { joinRoom } = await import('trystero')
  const room = joinRoom({ appId: APP_ID, password: code, maxUsers: 2, identity: 'none' }, code)
  const talk = room.makeAction('race')
  const { peerId: me } = await room.getSelf()
  let friend = null
  let channel = null
  let closed = false
  let pingTimer = 0
  let announced = false
  // Round trips, newest last: { rtt, offset }, where offset is the friend's clock minus this one.
  let trips = []

  const later = (fn) => (lag ? setTimeout(fn, lag) : fn())

  function ping() {
    if (channel?.readyState === 'open') {
      const view = new DataView(new ArrayBuffer(9))
      view.setUint8(0, PING)
      view.setFloat64(1, performance.now())
      send(view.buffer)
    }
    pingTimer = setTimeout(ping, trips.length < 8 ? 120 : 1000)
  }

  function receive(data) {
    const now = performance.now()
    if (!(data instanceof ArrayBuffer) || data.byteLength < 1) return
    const view = new DataView(data)
    const kind = view.getUint8(0)
    if (kind === PING && data.byteLength === 9) {
      const back = new DataView(new ArrayBuffer(17))
      back.setUint8(0, PONG)
      back.setFloat64(1, view.getFloat64(1))
      back.setFloat64(9, now)
      send(back.buffer)
    } else if (kind === PONG && data.byteLength === 17) {
      const rtt = now - view.getFloat64(1)
      trips.push({ rtt, offset: view.getFloat64(9) - (now - rtt / 2) })
      if (trips.length > 12) trips.shift()
    } else if (kind === STATE) on.packet(view)
  }

  function send(buffer) {
    later(() => {
      // A backed-up channel means old news is queued. Skipping is better than adding to it.
      if (channel?.readyState === 'open' && channel.bufferedAmount < 4096) channel.send(buffer)
    })
  }

  function announce() {
    if (closed || announced || channel?.readyState !== 'open') return
    announced = true
    clearTimeout(pingTimer)
    ping()
    on.join()
  }

  const stops = [
    room.onPeerJoin(({ peerId }) => {
      if (friend || closed) return
      const connection = room.getPeers()[peerId]?.connection
      if (!connection) return
      friend = peerId
      trips = []
      announced = false
      // Both sides open the same numbered channel, so neither has to wait for the other's.
      channel = connection.createDataChannel('truck', { negotiated: true, id: TRUCK_CHANNEL, ordered: false, maxRetransmits: 0 })
      channel.binaryType = 'arraybuffer'
      channel.onmessage = (event) => receive(event.data)
      channel.onopen = announce
      if (channel.readyState === 'open') announce()
    }),
    room.onPeerLeave(({ peerId }) => {
      if (peerId !== friend) return
      friend = null
      channel = null
      announced = false
      trips = []
      clearTimeout(pingTimer)
      on.leave()
    }),
    room.onPeerStream((stream, { peerId }) => {
      if (peerId === friend) on.voice(stream)
    }),
    room.onError((error) => on.error(error.code)),
  ]
  talk.onMessage((data, { peerId }) => {
    if (peerId === friend) on.message(data)
  })

  const best = () => trips.reduce((a, b) => (!a || b.rtt < a.rtt ? b : a), null)

  function medianRtt() {
    if (!trips.length) return null
    const sorted = trips.map((trip) => trip.rtt).sort((a, b) => a - b)
    const mid = Math.floor(sorted.length / 2)
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  }

  return {
    // One side leads: it starts the race, and its clock is the one both use.
    get leads() {
      return !!friend && me < friend
    },
    get synced() {
      return trips.length >= 5
    },
    // Typical round trip in ms, for the HUD. Clock sync still uses the shortest trip.
    get ping() {
      return medianRtt()
    },
    // What the shared clock adds to performance.now().
    get clockOffset() {
      return friend && me > friend ? best()?.offset ?? 0 : 0
    },
    get friend() {
      return friend
    },
    addVoice(stream) {
      if (friend) room.addStream(stream, { target: friend }).catch((error) => console.warn('Voice could not be sent', error))
    },
    send,
    say(data) {
      if (friend) later(() => talk.send(data, { target: friend }).catch(() => {}))
    },
    close() {
      closed = true
      clearTimeout(pingTimer)
      for (const stop of stops) stop()
      channel?.close()
      room.leave().catch(() => {})
    },
  }
}

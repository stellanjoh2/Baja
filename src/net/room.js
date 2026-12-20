// The connection to friends: a Trystero room for the introduction and the messages that must arrive, and a
// channel of our own per peer that may drop packets for the trucks. Trystero is loaded only when a race opens.

const APP_ID = 'bounce-club-friend-race'
// No 0/O or 1/I/L, so a code can be read out loud.
const LETTERS = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
// Our channel's number on the shared connection. Trystero's own is the first one, 0 or 1.
const TRUCK_CHANNEL = 40
const PING = 1
const PONG = 2
export const STATE = 3
// Host plus three friends.
const MAX_USERS = 4

export function makeCode() {
  return [...crypto.getRandomValues(new Uint8Array(8))].map((n) => LETTERS[n % LETTERS.length]).join('')
}

// on: { join(peerId), leave(peerId), message(data, peerId), packet(view, peerId), voice(stream, peerId), error(code) }.
// lag is extra one-way delay in ms, for testing.
export async function openRoom(code, on, lag = 0) {
  const { joinRoom } = await import('trystero')
  const room = joinRoom({ appId: APP_ID, password: code, maxUsers: MAX_USERS, identity: 'none' }, code)
  const talk = room.makeAction('race')
  const { peerId: me } = await room.getSelf()
  // peerId -> { channel, trips, announced }
  const peers = new Map()
  let closed = false
  let pingTimer = 0
  // The peer whose clock everyone follows. Null until the lobby agrees who hosts; then a peer id, or `me`.
  let clockHost = null
  // Host: peers whose clocks must be in sync before start. Null means every connected peer.
  let syncIds = null

  const later = (fn) => (lag ? setTimeout(fn, lag) : fn())

  function ping() {
    const now = performance.now()
    for (const peer of peers.values()) {
      if (peer.channel?.readyState !== 'open') continue
      const view = new DataView(new ArrayBuffer(9))
      view.setUint8(0, PING)
      view.setFloat64(1, now)
      sendTo(peer.channel, view.buffer)
    }
    if (!peers.size) return
    const warming = [...peers.values()].some((peer) => peer.trips.length < 8)
    pingTimer = setTimeout(ping, warming ? 120 : 1000)
  }

  function receive(peerId, data) {
    const peer = peers.get(peerId)
    if (!peer) return
    const now = performance.now()
    if (!(data instanceof ArrayBuffer) || data.byteLength < 1) return
    const view = new DataView(data)
    const kind = view.getUint8(0)
    if (kind === PING && data.byteLength === 9) {
      const back = new DataView(new ArrayBuffer(17))
      back.setUint8(0, PONG)
      back.setFloat64(1, view.getFloat64(1))
      back.setFloat64(9, now)
      sendTo(peer.channel, back.buffer)
    } else if (kind === PONG && data.byteLength === 17) {
      const rtt = now - view.getFloat64(1)
      peer.trips.push({ rtt, offset: view.getFloat64(9) - (now - rtt / 2) })
      if (peer.trips.length > 12) peer.trips.shift()
    } else if (kind === STATE) on.packet(view, peerId)
  }

  function sendTo(channel, buffer) {
    later(() => {
      // A backed-up channel means old news is queued. Skipping is better than adding to it.
      if (channel?.readyState === 'open' && channel.bufferedAmount < 4096) channel.send(buffer)
    })
  }

  function send(buffer) {
    for (const peer of peers.values()) sendTo(peer.channel, buffer)
  }

  function announce(peerId) {
    const peer = peers.get(peerId)
    if (closed || !peer || peer.announced || peer.channel?.readyState !== 'open') return
    peer.announced = true
    if (peers.size === 1) {
      clearTimeout(pingTimer)
      ping()
    }
    on.join(peerId)
  }

  function drop(peerId) {
    const peer = peers.get(peerId)
    if (!peer) return
    try { peer.channel?.close() } catch {}
    peers.delete(peerId)
    if (!peers.size) clearTimeout(pingTimer)
    on.leave(peerId)
  }

  const stops = [
    room.onPeerJoin(({ peerId }) => {
      if (closed || peers.has(peerId)) return
      const connection = room.getPeers()[peerId]?.connection
      if (!connection) return
      const peer = { channel: null, trips: [], announced: false }
      peers.set(peerId, peer)
      // Both sides open the same numbered channel, so neither has to wait for the other's.
      const channel = connection.createDataChannel('truck', { negotiated: true, id: TRUCK_CHANNEL, ordered: false, maxRetransmits: 0 })
      channel.binaryType = 'arraybuffer'
      channel.onmessage = (event) => receive(peerId, event.data)
      channel.onopen = () => announce(peerId)
      peer.channel = channel
      if (channel.readyState === 'open') announce(peerId)
    }),
    room.onPeerLeave(({ peerId }) => {
      if (peers.has(peerId)) drop(peerId)
    }),
    room.onPeerStream((stream, { peerId }) => {
      on.voice(stream, peerId)
    }),
    room.onError((error) => on.error(error.code)),
  ]
  talk.onMessage((data, { peerId }) => {
    on.message(data, peerId)
  })

  const best = (trips) => trips.reduce((a, b) => (!a || b.rtt < a.rtt ? b : a), null)

  function medianRtt(trips) {
    if (!trips.length) return null
    const sorted = trips.map((trip) => trip.rtt).sort((a, b) => a - b)
    const mid = Math.floor(sorted.length / 2)
    return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
  }

  function hostTrips() {
    if (!clockHost || clockHost === me) return null
    return peers.get(clockHost)?.trips ?? null
  }

  return {
    get me() {
      return me
    },
    // True when this peer's clock is the shared one.
    get leads() {
      return clockHost === me
    },
    get hostId() {
      return clockHost
    },
    get peerIds() {
      return [...peers.keys()]
    },
    get synced() {
      if (!clockHost) return false
      if (clockHost === me) {
        const ids = syncIds ?? [...peers.keys()]
        if (!ids.length) return false
        for (const id of ids) if ((peers.get(id)?.trips.length ?? 0) < 5) return false
        return true
      }
      return (hostTrips()?.length ?? 0) >= 5
    },
    // Joiners: typical round trip to the host. Host: the worst trip among friends, so a laggy seat shows.
    get ping() {
      if (clockHost && clockHost !== me) return medianRtt(hostTrips() ?? [])
      let worst = null
      for (const peer of peers.values()) {
        const ms = medianRtt(peer.trips)
        if (ms != null && (worst == null || ms > worst)) worst = ms
      }
      return worst
    },
    // What the shared clock adds to performance.now(). Host clock is the one everyone uses.
    get clockOffset() {
      if (!clockHost || clockHost === me) return 0
      return best(hostTrips() ?? [])?.offset ?? 0
    },
    // First friend, for older tests that still read a single peer.
    get friend() {
      return peers.keys().next().value ?? null
    },
    setClockHost(id) {
      clockHost = id || null
    },
    setSyncWith(ids) {
      syncIds = Array.isArray(ids) ? ids : null
    },
    addVoice(stream) {
      if (!stream) return
      room.addStream(stream).catch((error) => console.warn('Voice could not be sent', error))
    },
    send,
    say(data, target) {
      later(() => talk.send(data, target ? { target } : undefined).catch(() => {}))
    },
    close() {
      closed = true
      clearTimeout(pingTimer)
      for (const stop of stops) stop()
      for (const peer of peers.values()) {
        try { peer.channel?.close() } catch {}
      }
      peers.clear()
      room.leave().catch(() => {})
    },
  }
}

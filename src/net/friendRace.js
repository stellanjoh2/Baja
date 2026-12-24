// A race with friends: the waiting screen, the shared start, and every truck's news. Opened by CREATE LOBBY
// or ?online, which make a new race, by JOIN LOBBY, which asks for the invite, or by ?race=CODE, the link a
// friend gets. The host confirms name and 2–4 slots, then the room opens. A joiner with a saved name lands at once.
import * as THREE from 'three/webgpu'
import { BLUE, GREEN, RED, YELLOW } from '../palette.js'
import { gridPose } from '../track.js'
import { game } from '../game/state.js'
import { createRemoteTruck, writeState } from './remoteTruck.js'
import { makeCode, openRoom } from './room.js'
import { createVoice } from './voice.js'

// Ms from everyone ready to GO: the screen wipe, a look at the grid, and the three lights.
const START_DELAY = 5200
// One packet every this many physics steps: 30 a second.
const SEND_EVERY = 2
// Waiting longer than this (ms) gets a hint about what may be wrong.
const SLOW = 25000

const NAME_KEY = 'bounce-club-name'
const HOST_KEY = 'bounce-club-host'
const MAX_NAME = 12
const MAX_CHAT = 120
const SLOT_PAINTS = [YELLOW, BLUE, GREEN, RED]
// The nametag: how high over the truck (m), and the distances (m) where it is full size and smallest.
const TAG_UP = 3.1
const TAG_NEAR = 14
const TAG_FAR = 90

// What a friend sends is shown too, so it goes through the same trim.
function clean(text, max) {
  return String(text ?? '').slice(0, 1000).replace(/[\p{C}\s]+/gu, ' ').trim().slice(0, max).trim()
}
const cleanName = (text) => clean(text, MAX_NAME)

function savedName() {
  try {
    return cleanName(localStorage.getItem(NAME_KEY))
  } catch {
    return ''
  }
}

const CODE = /^[A-Z2-9]{8}$/

function raceIn(text) {
  return String(text ?? '').toUpperCase().match(/(?:[?&]|%3F|%26)RACE(?:=|%3D)([A-Z2-9]{8})\b/)?.[1] ?? ''
}

// The invite is a full link, a Facebook or Messenger wrapper around one, or the eight-letter code on its own.
export function raceCodeFrom(text) {
  let raw = String(text ?? '').trim()
  for (let i = 0; i < 6 && raw; i++) {
    try {
      const url = new URL(raw)
      const code = (url.searchParams.get('race') ?? '').toUpperCase()
      if (CODE.test(code)) return code
      const inner = url.searchParams.get('u')
      if (inner) {
        raw = inner.trim()
        continue
      }
    } catch {}
    const upper = raw.toUpperCase()
    if (CODE.test(upper)) return upper
    const found = raceIn(raw)
    if (found) return found
    try {
      const decoded = decodeURIComponent(raw)
      if (decoded !== raw) {
        raw = decoded.trim()
        continue
      }
    } catch {}
    return ''
  }
  return ''
}

function hostedCode(code, invited) {
  try { return localStorage.getItem(HOST_KEY) === code } catch { return !invited }
}

function clampSlots(n) {
  const slots = n | 0
  return slots === 3 || slots === 4 ? slots : 2
}

export function friendRaceWanted() {
  const query = new URLSearchParams(location.search)
  return query.has('online') || query.has('race')
}

// Fetched as the page opens, ahead of the game's own files: asked for at JOIN LOBBY it waits behind them.
if (friendRaceWanted()) import('trystero').catch(() => {})

export function createFriendRace({ race, car, rivals, flow, props, paste = false }) {
  // From the menu this is the first anyone hears of it: fetch it while the name is typed.
  import('trystero').catch(() => {})
  const query = new URLSearchParams(location.search)
  const asked = (query.get('race') ?? '').toUpperCase()
  const lag = Math.min(Math.max(Number(query.get('lag')) || 0, 0), 500)
  const local = /^(localhost|127\.0\.0\.1|\[::1\]|.*\.localhost)$/.test(location.hostname)
  let code = ''
  let host = false
  // What this browser claimed from localStorage, before the peers agree.
  let claimedHost = false
  let hostId = null
  let link = ''
  let pasting = paste
  let pasteError = ''
  // Host has confirmed name + slots. Joiners never pick slots. The room stays closed until then.
  let picked = false
  let slots = 2
  let mySlot = 0
  // Original rival grid slots, restored when the lobby comes back. seatFriends shrinks rivals.list,
  // so the three trucks are kept here from the start.
  const field = [...rivals.list]
  const homeSlot = field.map((r) => r.slot)

  function restoreHomes() {
    field.forEach((r, i) => { r.slot = homeSlot[i] })
  }

  function enterRoom(next, hosting) {
    code = next
    host = claimedHost = hosting
    hostId = null
    pasting = false
    pasteError = ''
    if (hosting) try { localStorage.setItem(HOST_KEY, code) } catch {}
    query.delete('online')
    query.set('race', code)
    link = `${location.origin}${location.pathname}?race=${code}`
    history.replaceState(null, '', `${location.pathname}?${query}`)
  }

  // Joiners with ?race=CODE enter at once. A host (CREATE, ?online, or a reload of a hosted code) waits
  // for name and slots, even when a name is already saved.
  let hostingCreate = false
  if (!paste) {
    if (CODE.test(asked) && !hostedCode(asked, true)) enterRoom(asked, false)
    else {
      hostingCreate = true
      host = claimedHost = true
      mySlot = 0
      if (CODE.test(asked)) code = asked
    }
  }
  if (!paste && !hostingCreate) mySlot = 1

  let name = ''
  const tagAt = new THREE.Vector3()
  let room = null
  let problem = ''
  // 'lobby', 'race', or 'closed': back at the plain menu.
  let mode = 'lobby'
  let ready = false
  let startAt = 0
  let waitingSince = performance.now()
  let stepTime = 0
  let steps = 0
  let seq = 0
  let finishTime = null
  let joinOrder = 0
  // peerId -> driver
  const others = new Map()
  // Finish times of those who left the room, so place() can still rank them. Back in the lobby is not gone.
  const goneTimes = []

  const voice = createVoice((state) => game.hud.setMic(state))

  const shared = (local) => local + (room?.clockOffset ?? 0)

  const drivers = () => [...others.values()].filter((d) => d.accepted)
  const remotes = () => drivers().filter((d) => d.remote)
  const filled = () => 1 + drivers().length
  const anyoneRacing = () => drivers().some((d) => d.racing)
  const claimsHeard = () => drivers().every((d) => typeof d.claimedHost === 'boolean')
  const allReady = () => ready && filled() === slots && drivers().every((d) => d.ready)
  const paintOf = (slot) => SLOT_PAINTS[slot] ?? BLUE

  function driver(peerId) {
    let d = others.get(peerId)
    if (!d) {
      d = {
        id: peerId,
        name: '',
        slot: null,
        ready: false,
        racing: false,
        claimedHost: null,
        accepted: false,
        refused: false,
        order: ++joinOrder,
        remote: null,
        rival: null,
        finishTime: null,
      }
      others.set(peerId, d)
    }
    return d
  }

  function freeSlot() {
    const taken = new Set([mySlot, ...drivers().map((d) => d.slot)])
    for (let s = 1; s < slots; s++) if (!taken.has(s)) return s
    return null
  }

  function hello() {
    return {
      type: 'name',
      name,
      host: claimedHost,
      slot: mySlot,
      slots,
      ready,
      racing: mode === 'race',
    }
  }

  function rosterPayload() {
    return {
      type: 'roster',
      slots,
      hostId: room?.me ?? hostId,
      seats: [
        { id: room?.me, name, slot: mySlot, ready, racing: mode === 'race', host: claimedHost },
        ...drivers().map((d) => ({
          id: d.id, name: d.name, slot: d.slot, ready: d.ready, racing: d.racing, host: d.claimedHost,
        })),
      ],
    }
  }

  function broadcastRoster() {
    if (!host || !room) return
    room.say(rosterPayload())
  }

  function applyRoster(data) {
    if (!Number.isInteger(data.slots)) return
    slots = clampSlots(data.slots)
    if (typeof data.hostId === 'string') hostId = data.hostId
    const seats = Array.isArray(data.seats) ? data.seats : []
    const seen = new Set()
    for (const seat of seats) {
      if (!seat || typeof seat.id !== 'string') continue
      if (seat.id === room?.me) {
        if (Number.isInteger(seat.slot)) mySlot = seat.slot
        continue
      }
      seen.add(seat.id)
      const d = driver(seat.id)
      d.accepted = true
      d.refused = false
      if (seat.name) d.name = cleanName(seat.name)
      if (Number.isInteger(seat.slot)) d.slot = seat.slot
      d.ready = !!seat.ready
      d.racing = !!seat.racing
      if (typeof seat.host === 'boolean') d.claimedHost = seat.host
    }
    for (const d of others.values()) {
      if (d.accepted && !seen.has(d.id) && d.id !== room?.me) {
        d.accepted = false
        d.slot = null
      }
    }
    host = hostId === room?.me
    room?.setClockHost(hostId)
    room?.setSyncWith(drivers().map((d) => d.id))
  }

  function seatsForHud() {
    const list = Array.from({ length: slots }, (_, slot) => ({
      name: '',
      state: 'waiting',
      paint: paintOf(slot),
      mine: false,
    }))
    const mineState = ready ? 'ready' : 'you'
    if (list[mySlot]) list[mySlot] = { name, state: mineState, paint: paintOf(mySlot), mine: true }
    for (const d of drivers()) {
      if (!Number.isInteger(d.slot) || !list[d.slot] || d.slot === mySlot) continue
      list[d.slot] = {
        name: d.name,
        state: d.ready ? 'ready' : 'here',
        paint: paintOf(d.slot),
        mine: false,
      }
    }
    return list
  }

  function show() {
    if (mode !== 'lobby') return
    if (pasting) {
      game.hud.setLobby({ asking: true, pasting: true, name: savedName(), host: false, pasteError })
      return
    }
    if (hostingCreate && !picked) {
      const saved = savedName()
      game.hud.setLobby({
        asking: true,
        pickingSlots: true,
        name: saved,
        host: true,
        slots,
      })
      return
    }
    if (!name) {
      game.hud.setLobby({ asking: true, name: savedName(), host })
      return
    }
    const seats = seatsForHud()
    const waiting = seats.filter((s) => s.state === 'waiting').length
    const firstFriend = drivers()[0]
    let status = slots > 2 ? 'Send the link to your friends' : 'Send the link to your friend'
    if (problem) status = problem
    else if (!room) status = 'Connecting'
    else if (anyoneRacing()) status = 'Someone is still racing'
    else if (waiting) status = waiting === 1 && slots === 2
      ? 'Send the link to your friend'
      : `Waiting for ${waiting} more`
    else if (allReady()) status = 'Everyone is ready'
    else if (ready) status = 'Waiting for everyone to press ready'
    else if (drivers().some((d) => d.ready)) status = 'Someone is ready'
    else status = filled() === slots ? 'Everyone is here' : (slots > 2 ? 'Friends are here' : `${firstFriend?.name || 'Your friend'} is here`)
    if (!problem && room && !drivers().length && local) status = 'This link only works on this computer'
    else if (!problem && room && !drivers().length && performance.now() - waitingSince > SLOW) {
      status = 'Still waiting. If your friends have the link open, try another network'
    }
    const friend = firstFriend
    game.hud.setLobby({
      link,
      name,
      host,
      slots,
      seats,
      status,
      ready,
      ping: drivers().length && room?.synced ? Math.round(room.ping) : null,
      // Old two-seat HUD, until every screen reads `seats`.
      friendName: friend?.name || '',
      friend: !friend ? 'waiting' : friend.ready ? 'ready' : 'here',
      paint: paintOf(mySlot),
      friendPaint: paintOf(friend?.slot ?? (mySlot === 0 ? 1 : 0)),
    })
  }

  function openLobby() {
    mode = 'lobby'
    ready = false
    finishTime = null
    goneTimes.length = 0
    dropRemotes()
    restoreHomes()
    rivals.paintSolo()
    game.online = session
    game.hud.setOnline(true)
    // Into the address, so a reload comes back to the same race. JOIN waits with a plain address.
    history.replaceState(null, '', code ? `${location.pathname}?${query}` : location.pathname)
    room?.say({ type: 'lobby' })
    for (const d of drivers()) {
      d.racing = false
      d.ready = false
    }
    show()
  }

  // The stored host starts when exactly one peer claims it. If none or several claim it, the lowest peer id does.
  function settleHost() {
    if (!room) return
    // A joiner must not elect itself while the host's claim is still on the way.
    if ([...others.values()].some((d) => !d.refused && typeof d.claimedHost !== 'boolean')) return
    // Alone, with nobody connected: keep the stored claim. A guest waiting for friends is not the host.
    // Connected peers still count here even before the host admits them, or two guests never elect a starter.
    const present = [...others.values()].filter((d) => !d.refused)
    if (!present.length) {
      const next = claimedHost
      const nextId = next ? room.me : null
      const changed = host !== next || hostId !== nextId || mySlot !== (next ? 0 : 1)
      host = next
      hostId = nextId
      mySlot = next ? 0 : 1
      room.setClockHost(nextId)
      if (changed) show()
      return
    }
    const heard = present.filter((d) => typeof d.claimedHost === 'boolean')
    const people = [{ id: room.me, claimed: claimedHost }, ...heard.map((d) => ({ id: d.id, claimed: d.claimedHost }))]
    if (!people.length) return
    const claimers = people.filter((p) => p.claimed)
    const nextId = claimers.length === 1
      ? claimers[0].id
      : people.map((p) => p.id).sort()[0]
    const next = nextId === room.me
    // A fallback host (lowest id) does not write the host key, so a stored host can still reclaim after a reload.
    if (claimers.length === 1 && next) {
      claimedHost = true
      try { localStorage.setItem(HOST_KEY, code) } catch {}
    } else if (claimedHost && claimers.length !== 1 && !next) {
      claimedHost = false
      try { if (localStorage.getItem(HOST_KEY) === code) localStorage.removeItem(HOST_KEY) } catch {}
    }
    const changed = hostId !== nextId || host !== next
    hostId = nextId
    host = next
    room.setClockHost(nextId)
    if (host) {
      if (mySlot !== 0) {
        const taken = drivers().find((d) => d.slot === 0)
        if (taken) taken.slot = mySlot >= 1 ? mySlot : freeSlot()
        mySlot = 0
      }
      for (const d of drivers()) if (d.slot == null) d.slot = freeSlot()
      // Names can arrive before anyone is host; seat those peers once this side is elected.
      if (mode === 'lobby') for (const d of present) if (d.name) admit(d.id)
      room.setSyncWith(drivers().map((d) => d.id))
      if (changed) broadcastRoster()
    }
    if (changed) show()
  }

  function noteClaim(d, data) {
    if (typeof data.host !== 'boolean') return
    d.claimedHost = data.host
    settleHost()
  }

  function tryStart() {
    if (mode !== 'lobby' || !allReady() || anyoneRacing()) return
    if (!claimsHeard()) return
    room.setSyncWith(drivers().map((d) => d.id))
    if (!room?.synced) return
    settleHost()
    if (!host) return
    const at = shared(performance.now()) + START_DELAY
    room.say({ type: 'start', at, slots })
    start(at)
  }

  function dropRemotes() {
    for (const d of others.values()) {
      d.remote = null
      d.rival = null
    }
  }

  function copyBody(from, to) {
    if (!from?.body || !to?.body) return
    const p = from.body.translation()
    const q = from.body.rotation()
    const v = from.body.linvel()
    const w = from.body.angvel()
    to.body.setTranslation(p, true)
    to.body.setRotation(q, true)
    to.body.setLinvel(v, true)
    to.body.setAngvel(w, true)
    to.prevPos.copy(from.prevPos)
    to.prevQuat.copy(from.prevQuat)
  }

  // One rival truck per remaining friend. A driver keeps the truck they already had, so a leaver
  // in the middle does not swap the others onto different bodies.
  function seatRemotes(keep) {
    if (!keep.length) {
      dropRemotes()
      rivals.clearField()
      rivals.paintSolo()
      return
    }
    const used = new Set()
    const seated = keep.map((d) => {
      if (d.rival && field.includes(d.rival) && !used.has(d.rival)) {
        used.add(d.rival)
        return d.rival
      }
      const next = field.find((r) => !used.has(r))
      if (next) used.add(next)
      return next
    }).filter(Boolean)
    rivals.seatFriends(seated)
    keep.forEach((d, i) => {
      const rival = seated[i]
      if (!rival) return
      if (d.rival && d.rival !== rival) copyBody(d.rival, rival)
      const fresh = d.rival !== rival || !d.remote
      d.rival = rival
      rival.slot = d.slot
      if (fresh) rival.remote = d.remote = createRemoteTruck(rival)
      else rival.remote = d.remote
      d.remote.name = d.name || 'FRIEND'
    })
    rivals.paintOnline(mySlot, keep.map((d) => d.slot))
  }

  function start(at) {
    if (mode === 'race') return
    mode = 'race'
    startAt = at
    ready = false
    finishTime = null
    goneTimes.length = 0
    for (const d of drivers()) {
      d.ready = false
      d.racing = true
      d.finishTime = null
      d.finishSaid = false
    }
    game.hud.setLobby(null)
    game.hud.transition(() => {
      // They may have gone, or this player left, while the screen was covered.
      if (mode !== 'race') return
      const keep = drivers().slice().sort((a, b) => a.slot - b.slot)
      if (keep.length) seatRemotes(keep)
      else {
        dropRemotes()
        rivals.clearField()
        rivals.paintSolo()
      }
      flow.startOnline(mySlot)
      // rivals.reset() still places AI slots; put every friend back on their online grid slot.
      for (const d of keep) d.remote?.reset(gridPose(d.slot))
    })
  }

  function applyKnock(data, truck) {
    if (!truck || !props) return
    const cones = Array.isArray(data.cones) ? data.cones : []
    for (const i of cones) if (Number.isInteger(i)) props.cones.knock(i, truck)
    const cacti = Array.isArray(data.cacti) ? data.cacti : []
    for (const i of cacti) if (Number.isInteger(i)) props.looseCacti.knock(i, truck)
    props.fences.applyRemote({
      sections: Array.isArray(data.sections) ? data.sections : [],
      posts: Array.isArray(data.posts) ? data.posts : [],
      vx: data.vx,
      vz: data.vz,
    })
    const crowd = Array.isArray(data.crowd) ? data.crowd.filter((id) => Number.isInteger(id)) : []
    props.crowd.knock(crowd, truck)
  }

  function sendKnocks() {
    if (!props) return
    const cones = props.cones.takeKnocks()
    const cacti = props.looseCacti.takeKnocks()
    const fences = props.fences.takeKnocks()
    const crowd = props.crowd.takeKnocks()
    if (mode !== 'race' || !room) return
    if (!cones.length && !cacti.length && !fences.sections.length && !fences.posts.length && !crowd.length) return
    const v = car.body.linvel()
    room.say({
      type: 'knock',
      cones,
      cacti,
      sections: fences.sections,
      posts: fences.posts,
      crowd,
      vx: v.x,
      vz: v.z,
    })
  }

  function refuse(peerId, why) {
    const d = driver(peerId)
    d.accepted = false
    d.refused = true
    room?.setSyncWith(drivers().map((x) => x.id))
    room?.say({ type: 'full', slots, filled: filled(), why }, peerId)
  }

  function admit(peerId) {
    const d = driver(peerId)
    if (d.refused) return
    if (d.accepted) return
    if (mode === 'race') {
      refuse(peerId, 'started')
      return
    }
    if (!host) {
      // Wait for the host roster; still keep the peer so names and claims can land.
      return
    }
    if (filled() >= slots) {
      refuse(peerId, 'full')
      return
    }
    const slot = freeSlot()
    if (slot == null) {
      refuse(peerId, 'full')
      return
    }
    d.accepted = true
    d.slot = slot
    d.racing = false
    broadcastRoster()
  }

  function leaveOne(peerId) {
    const d = others.get(peerId)
    others.delete(peerId)
    voice.hear(null, peerId)
    voice.meet(room)
    if (!d) {
      settleHost()
      show()
      return
    }
    if (mode === 'race') {
      const theirs = d.remote?.finishTime ?? d.finishTime
      if (theirs != null) goneTimes.push(theirs)
      const left = (d.name || 'FRIEND').toUpperCase()
      game.hud.callout(`${left} LEFT`, 2)
      const keep = drivers().slice().sort((a, b) => a.slot - b.slot)
      if (keep.length) seatRemotes(keep)
      else {
        dropRemotes()
        rivals.clearField()
        rivals.paintSolo()
      }
    } else if (host && d.accepted) {
      d.accepted = false
      broadcastRoster()
    }
    if (![...others.values()].some((x) => x.accepted)) waitingSince = performance.now()
    settleHost()
    show()
  }

  const on = {
    join(peerId) {
      problem = ''
      const d = driver(peerId)
      d.ready = false
      if (mode !== 'race') d.racing = false
      room?.say(hello(), peerId)
      room?.say({ type: 'ready', on: ready, racing: mode === 'race', host: claimedHost, slot: mySlot, name }, peerId)
      if (host) {
        // Wait for their name before seating them, so the roster never goes out as DRIVER.
        if (d.name) admit(peerId)
        room?.say(rosterPayload(), peerId)
        room?.say({ type: 'slots', slots }, peerId)
      } else {
        room?.say({ type: 'slots', slots }, peerId)
      }
      voice.meet(room)
      show()
    },
    leave(peerId) {
      leaveOne(peerId)
    },
    message(data, peerId) {
      if (!data || typeof data !== 'object') return
      const d = driver(peerId)
      if (data.type === 'full') {
        const n = clampSlots(data.slots)
        problem = data.why === 'started'
          ? 'This race has already started'
          : n === 2 ? 'This race already has two drivers' : `This race already has ${n} drivers`
        room?.close()
        room = null
        others.clear()
        show()
        return
      }
      if (d.refused) return
      if (data.type === 'ready') {
        d.ready = !!data.on
        d.racing = !!data.racing
        if (data.name) d.name = cleanName(data.name)
        if (Number.isInteger(data.slot) && !host) d.slot = data.slot
        noteClaim(d, data)
        if (host && d.accepted) broadcastRoster()
        tryStart()
        show()
      } else if (data.type === 'name') {
        d.name = cleanName(data.name)
        if (Number.isInteger(data.slots) && host) { /* host owns the slot count */ }
        if (Number.isInteger(data.slot) && !host) d.slot = data.slot
        noteClaim(d, data)
        if (host) {
          admit(peerId)
          if (d.accepted) broadcastRoster()
        }
        show()
      } else if (data.type === 'slots' && Number.isInteger(data.slots) && !host) {
        slots = clampSlots(data.slots)
        show()
      } else if (data.type === 'roster') {
        if (host) return
        if (data.hostId && data.hostId !== peerId) return
        applyRoster(data)
        show()
      } else if (data.type === 'chat') {
        const text = clean(data.text, MAX_CHAT)
        const who = cleanName(data.name) || d.name || 'FRIEND'
        if (text) game.hud.chatLine(who, text, false)
      } else if (data.type === 'lobby') {
        d.racing = false
        d.ready = false
        if (mode === 'race' && d.remote) {
          // Still a driver here, so place() counts this time. In goneTimes too, it would count twice.
          d.finishTime = d.remote.finishTime ?? d.finishTime
          game.hud.callout(`${(d.name || 'FRIEND').toUpperCase()} LEFT`, 2)
          d.remote = null
          d.rival = null
          const keep = drivers().filter((x) => x.remote).sort((a, b) => a.slot - b.slot)
          if (keep.length) seatRemotes(keep)
          else {
            dropRemotes()
            rivals.clearField()
            rivals.paintSolo()
          }
        }
        show()
      } else if (data.type === 'start' && Number.isFinite(data.at)) {
        if (hostId && peerId !== hostId) return
        if (Number.isInteger(data.slots)) slots = clampSlots(data.slots)
        start(data.at)
      } else if (data.type === 'knock' && mode === 'race' && d.accepted) {
        applyKnock(data, d.rival?.body)
      }
    },
    packet(view, peerId) {
      if (mode !== 'race') return
      const d = others.get(peerId)
      d?.remote?.receive(view, performance.now(), shared(performance.now()))
      if (d?.remote?.finishTime != null) d.finishTime = d.remote.finishTime
    },
    voice: (stream, peerId) => voice.hear(stream, peerId),
    error(kind) {
      if (kind === 'room-full' && !drivers().length) problem = 'This race is full'
      else if (kind === 'peer-connect-failed' && !drivers().length) problem = 'Found your friend, but the networks block the connection'
      else if (kind === 'relay-failed' && !drivers().length) console.warn('A meeting point did not answer; trying the others')
      show()
    },
  }

  const session = {
    local,
    beginStep(time) {
      stepTime = time
    },
    settle(phase) {
      const held = phase === 'countdown'
      const time = shared(stepTime)
      for (const d of remotes()) {
        d.remote.settle(time, held)
        // Once per race, and only to someone still driving.
        if (d.finishSaid || d.remote.finishTime == null) continue
        d.finishSaid = true
        if (phase === 'racing') game.hud.callout(`${(d.name || 'FRIEND').toUpperCase()} FINISHED`, 2)
      }
      if (race.phase === 'finished' && !race.out) finishTime ??= race.raceTime
      sendKnocks()
      // Countdown too: friends' copies need a short history by GO.
      if (mode !== 'race' || (phase !== 'countdown' && phase !== 'racing' && phase !== 'finished') || steps++ % SEND_EVERY) return
      room?.send(writeState(car, { seq: ++seq, time: shared(stepTime), finishTime }))
    },
    tick(now) {
      if (mode !== 'race') return
      const since = (shared(now) - startAt) / 1000
      if (race.phase === 'countdown') {
        const left = -since
        if (left <= 0) {
          race.countdown = 0
          race.phase = 'racing'
          race.raceTime = 0
          race.lapTime = 0
        } else if (left < race.countdown) {
          race.countdown = left
        }
      } else if (race.phase === 'racing' && since > 0) {
        const slip = since - race.raceTime
        race.raceTime += slip
        race.lapTime = Math.max(0, race.lapTime + slip)
      }
    },
    place() {
      const mine = finishTime ?? race.raceTime
      let place = 1
      const consider = (theirs) => {
        if (theirs != null && theirs < mine) place++
      }
      for (const d of drivers()) consider(d.remote?.finishTime ?? d.finishTime)
      for (const t of goneTimes) consider(t)
      return place
    },
    note(now) {
      if (mode !== 'race') return ''
      for (const d of remotes()) {
        if (d.remote.silentFor(now) > 1000 && race.phase === 'racing') {
          return `No signal from ${d.name || 'a friend'}`
        }
      }
      const mic = voice.state === 'muted' ? ' · Mic muted' : ''
      // Joiners: ping to the host. Host: the worst ping among friends.
      return room?.ping != null ? `Ping ${Math.round(room.ping)} ms${mic}` : ''
    },
    placeTag(camera) {
      if (mode !== 'race') {
        game.hud.setNametags?.(null)
        return game.hud.setNametag(null)
      }
      camera.updateMatrixWorld()
      const tags = []
      for (const d of remotes()) {
        const truck = d.rival?.model.position
        if (!truck) continue
        const far = camera.position.distanceTo(truck)
        tagAt.copy(truck)
        tagAt.y += TAG_UP
        tagAt.project(camera)
        if (tagAt.z > 1 || Math.abs(tagAt.x) > 1.1 || Math.abs(tagAt.y) > 1.1) continue
        const size = 1 - 0.45 * Math.min(1, Math.max(0, (far - TAG_NEAR) / (TAG_FAR - TAG_NEAR)))
        tags.push({
          name: d.name || 'FRIEND',
          x: (tagAt.x + 1) / 2 * innerWidth,
          y: (1 - tagAt.y) / 2 * innerHeight,
          size,
        })
      }
      if (typeof game.hud.setNametags === 'function') game.hud.setNametags(tags.length ? tags : null)
      else if (!tags.length) game.hud.setNametag(null)
      else game.hud.setNametag(tags[0].name, tags[0].x, tags[0].y, tags[0].size)
    },
    openLobby,
    // CREATE LOBBY from the menu, including after JOIN was opened and left.
    openCreate() {
      room?.close()
      room = null
      others.clear()
      pasting = false
      pasteError = ''
      problem = ''
      picked = false
      hostingCreate = true
      host = claimedHost = true
      name = ''
      slots = 2
      mySlot = 0
      if (code && hostedCode(code, true)) {
        // Keep the same invite if this tab already hosted it.
      } else {
        code = ''
        link = ''
        query.delete('race')
        query.delete('online')
      }
      openLobby()
    },
    beginJoin() {
      if (name) return
      room?.close()
      room = null
      others.clear()
      code = ''
      host = claimedHost = false
      hostId = null
      hostingCreate = false
      picked = false
      mySlot = 1
      link = ''
      pasting = true
      pasteError = ''
      problem = ''
      query.delete('online')
      query.delete('race')
      history.replaceState(null, '', location.pathname)
      openLobby()
    },
    toggleMic() {
      if (name) voice.toggle()
    },
    get named() {
      return !!name
    },
    get stats() {
      const list = remotes()
      let error = 0
      for (const d of list) if (d.remote.error > error) error = d.remote.error
      return {
        mode,
        here: drivers().length > 0,
        host,
        leads: room?.leads,
        ping: room?.ping,
        error: list[0]?.remote.error,
        seq,
        slots,
        filled: filled(),
        peers: drivers().length,
      }
    },
  }

  function connect() {
    if (!code || room) return
    openRoom(code, on, lag).then((made) => {
      room = made
      waitingSince = performance.now()
      room.setClockHost(claimedHost ? room.me : null)
      // They can be in before the room is handed over here.
      for (const id of room.peerIds) on.join(id)
      settleHost()
      if (host) broadcastRoster()
      show()
    }).catch((error) => {
      console.error(error)
      problem = 'Could not connect. Check your internet and reload'
      show()
    })
  }

  function joinLobby(text) {
    const wanted = cleanName(text)
    if (name || !wanted) return
    name = wanted
    try { localStorage.setItem(NAME_KEY, name) } catch {}
    show()
    connect()
  }

  function takeJoin(payload) {
    const typed = typeof payload === 'string' ? payload : payload?.name
    if (pasting) {
      const next = raceCodeFrom(typeof payload === 'object' ? payload.link : '')
      if (!next) {
        pasteError = 'Paste the invite link from your friend'
        show()
        return
      }
      const hosting = hostedCode(next, true)
      if (hosting) {
        hostingCreate = true
        host = claimedHost = true
        code = next
        pasting = false
        // Host reload via paste still has to confirm name and slots.
        if (!picked) {
          show()
          return
        }
      }
      enterRoom(next, hosting)
      hostingCreate = hosting
    }
    if (hostingCreate && !picked) {
      slots = clampSlots(typeof payload === 'object' ? payload.slots : 2)
      picked = true
      mySlot = 0
      if (!code) enterRoom(makeCode(), true)
      else enterRoom(code, true)
      hostingCreate = true
    }
    joinLobby(typed || savedName())
  }

  game.hud.onLobby({
    maxName: MAX_NAME,
    join: takeJoin,
    ready() {
      if (!drivers().length || filled() < slots) return
      ready = !ready
      room.say({ type: 'ready', on: ready, host: claimedHost, slot: mySlot, name, racing: false })
      if (host) broadcastRoster()
      tryStart()
      show()
    },
    mic: () => voice.toggle(),
    chat(text) {
      const line = clean(text, MAX_CHAT)
      if (!line) return
      game.hud.chatLine(name, line, true)
      if (drivers().length) room.say({ type: 'chat', text: line, name })
      else game.hud.chatLine('', 'Nobody is here to read that yet', false)
    },
    maxChat: MAX_CHAT,
    leave() {
      if (!name && !picked) {
        mode = 'closed'
        game.online = null
        game.hud.setLobby(null)
        game.hud.setOnline(false)
        history.replaceState(null, '', location.pathname)
        return
      }
      voice.stop()
      room?.close()
      location.href = location.pathname
    },
    link,
  })
  setInterval(() => {
    settleHost()
    tryStart()
    show()
  }, 250)
  window.addEventListener('pagehide', () => room?.close())

  openLobby()
  // Joiners with a remembered name skip the name card. Hosts always confirm name and slots first.
  if (!pasting && !hostingCreate) joinLobby(savedName())
  if (import.meta.env.DEV) globalThis.__friendRace = { voice, session, car, rivals, race, game }
  return session
}

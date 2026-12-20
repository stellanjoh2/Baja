// A race against a friend: the waiting screen, the shared start, and both trucks' news. Opened by CREATE LOBBY
// or ?online, which make a new race, by JOIN LOBBY, which asks for the invite, or by ?race=CODE, the link a
// friend gets. A saved name joins at once; a first visit asks for one. Until then nothing here runs.
import * as THREE from 'three/webgpu'
import { BLUE, YELLOW } from '../palette.js'
import { gridPose } from '../track.js'
import { game } from '../game/state.js'
import { createRemoteTruck, writeState } from './remoteTruck.js'
import { makeCode, openRoom } from './room.js'
import { createVoice } from './voice.js'

// Ms from both being ready to GO: the screen wipe, a look at the grid, and the three lights.
const START_DELAY = 5200
// One packet every this many physics steps: 30 a second.
const SEND_EVERY = 2
// Waiting longer than this (ms) gets a hint about what may be wrong.
const SLOW = 25000

const NAME_KEY = 'bounce-club-name'
const HOST_KEY = 'bounce-club-host'
const MAX_NAME = 12
const MAX_CHAT = 120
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

// The invite is a full link, or the eight-letter code on its own.
export function raceCodeFrom(text) {
  const raw = String(text ?? '').trim()
  if (!raw) return ''
  try {
    const code = (new URL(raw).searchParams.get('race') ?? '').toUpperCase()
    if (CODE.test(code)) return code
  } catch {}
  const upper = raw.toUpperCase()
  if (CODE.test(upper)) return upper
  return upper.match(/[?&]RACE=([A-Z2-9]{8})\b/)?.[1] ?? ''
}

function hostedCode(code, invited) {
  try { return localStorage.getItem(HOST_KEY) === code } catch { return !invited }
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
  let link = ''
  let pasting = paste
  let pasteError = ''

  function enterRoom(next, hosting) {
    code = next
    host = hosting
    pasting = false
    pasteError = ''
    if (hosting) try { localStorage.setItem(HOST_KEY, code) } catch {}
    query.delete('online')
    query.set('race', code)
    link = `${location.origin}${location.pathname}?race=${code}`
    history.replaceState(null, '', `${location.pathname}?${query}`)
  }

  if (!paste) {
    if (CODE.test(asked)) enterRoom(asked, hostedCode(asked, true))
    else enterRoom(makeCode(), true)
  }

  let name = ''
  let friendName = ''
  const tagAt = new THREE.Vector3()
  let room = null
  let remote = null
  let problem = ''
  let here = false
  // 'lobby', 'race', or 'closed': back at the plain menu.
  let mode = 'lobby'
  let ready = false
  let friendReady = false
  let friendRacing = false
  let startAt = 0
  let waitingSince = performance.now()
  let stepTime = 0
  let steps = 0
  let seq = 0
  let finishTime = null

  const voice = createVoice((state) => game.hud.setMic(state))

  const shared = (local) => local + (room?.clockOffset ?? 0)

  function show() {
    if (mode !== 'lobby') return
    if (pasting) {
      game.hud.setLobby({ asking: true, pasting: true, name: savedName(), host: false, pasteError })
      return
    }
    if (!name) {
      game.hud.setLobby({ asking: true, name: savedName(), host })
      return
    }
    const friend = friendName || 'Your friend'
    const slot = host ? 0 : 1
    const paint = slot === 0 ? YELLOW : BLUE
    const friendPaint = slot === 0 ? BLUE : YELLOW
    let status = 'Send the link to your friend'
    if (problem) status = problem
    else if (!room) status = 'Connecting'
    else if (here && friendRacing) status = `${friend} is still racing`
    else if (here && ready && !friendReady) status = `Waiting for ${friendName || 'your friend'} to press ready`
    else if (here && friendReady && !ready) status = `${friend} is ready`
    else if (here) status = `${friend} is here`
    else if (local) status = 'This link only works on this computer'
    else if (performance.now() - waitingSince > SLOW) status = 'Still waiting. If your friend has the link open, try another network'
    game.hud.setLobby({
      link,
      name,
      friendName,
      status,
      ready,
      friend: here ? (friendReady ? 'ready' : 'here') : 'waiting',
      ping: here && room?.synced ? Math.round(room.ping) : null,
      paint,
      friendPaint,
    })
  }

  function openLobby() {
    mode = 'lobby'
    ready = false
    finishTime = null
    rivals.paintSolo()
    game.online = session
    game.hud.setOnline(true)
    // Into the address, so a reload comes back to the same race. JOIN waits with a plain address.
    history.replaceState(null, '', code ? `${location.pathname}?${query}` : location.pathname)
    room?.say({ type: 'lobby' })
    show()
  }

  function tryStart() {
    if (mode !== 'lobby' || !host || !ready || !friendReady || friendRacing || !room.synced) return
    const at = shared(performance.now()) + START_DELAY
    room.say({ type: 'start', at })
    start(at)
  }

  function start(at) {
    if (mode === 'race') return
    mode = 'race'
    startAt = at
    ready = friendReady = false
    friendRacing = true
    finishTime = null
    const mine = host ? 0 : 1
    game.hud.setLobby(null)
    game.hud.transition(() => {
      // They may have gone, or this player left, while the screen was covered.
      if (mode !== 'race') return
      if (here) {
        const rival = rivals.seatFriend()
        remote = rival.remote = createRemoteTruck(rival)
        rivals.paintOnline(mine)
      } else {
        remote = null
        rivals.clearField()
        rivals.paintSolo()
      }
      flow.startOnline(mine)
      remote?.reset(gridPose(1 - mine))
    })
  }

  function applyKnock(data) {
    const truck = rivals.list[0]?.body
    if (!truck || !props) return
    const cones = Array.isArray(data.cones) ? data.cones : []
    for (const i of cones) if (Number.isInteger(i)) props.cones.knock(i, truck)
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
    const fences = props.fences.takeKnocks()
    const crowd = props.crowd.takeKnocks()
    if (mode !== 'race' || !room) return
    if (!cones.length && !fences.sections.length && !fences.posts.length && !crowd.length) return
    const v = car.body.linvel()
    room.say({
      type: 'knock',
      cones,
      sections: fences.sections,
      posts: fences.posts,
      crowd,
      vx: v.x,
      vz: v.z,
    })
  }

  const on = {
    join() {
      here = true
      friendReady = false
      friendRacing = false
      problem = ''
      room?.say({ type: 'name', name })
      voice.meet(room)
      // They may have come back after a reload, with this player still waiting or out on the track.
      room?.say({ type: 'ready', on: ready, racing: mode === 'race' })
    },
    leave() {
      here = false
      friendReady = false
      friendRacing = false
      voice.meet(room)
      waitingSince = performance.now()
      if (mode === 'race') {
        remote = null
        rivals.clearField()
        game.hud.callout(`${(friendName || 'FRIEND').toUpperCase()} LEFT`)
      }
      friendName = ''
    },
    message(data) {
      if (!data || typeof data !== 'object') return
      if (data.type === 'ready') {
        friendReady = !!data.on
        friendRacing = !!data.racing
      }
      else if (data.type === 'name') friendName = cleanName(data.name)
      else if (data.type === 'chat') {
        const text = clean(data.text, MAX_CHAT)
        if (text) game.hud.chatLine(friendName || 'FRIEND', text, false)
      }
      else if (data.type === 'lobby') {
        friendRacing = false
        friendReady = false
        if (mode === 'race') {
          remote = null
          rivals.clearField()
        }
      } else if (data.type === 'start' && Number.isFinite(data.at)) start(data.at)
      else if (data.type === 'knock' && mode === 'race') applyKnock(data)
    },
    packet(view) {
      if (mode === 'race') remote?.receive(view, performance.now(), shared(performance.now()))
    },
    voice: (stream) => voice.hear(stream),
    error(kind) {
      if (kind === 'room-full' && !here) problem = 'This race already has two drivers'
      else if (kind === 'peer-connect-failed' && !here) problem = 'Found your friend, but the networks block the connection'
      else if (kind === 'relay-failed' && !here) console.warn('A meeting point did not answer; trying the others')
    },
  }

  const session = {
    local,
    // main.js, before each physics step: the moment this step stands for, in performance.now() time.
    beginStep(time) {
      stepTime = time
    },
    settle(phase) {
      remote?.settle(shared(stepTime), phase === 'countdown')
      if (race.phase === 'finished') finishTime ??= race.raceTime
      sendKnocks()
      // Countdown too: the friend's copy needs a short history by GO.
      if (mode !== 'race' || (phase !== 'countdown' && phase !== 'racing' && phase !== 'finished') || steps++ % SEND_EVERY) return
      room?.send(writeState(car, { seq: ++seq, time: shared(stepTime), finishTime }))
    },
    // Once a frame: keeps the lights and the race clock on the clock both players share.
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
      const theirs = remote?.finishTime
      return theirs != null && theirs < (finishTime ?? race.raceTime) ? 2 : 1
    },
    note(now) {
      if (mode !== 'race' || !remote) return ''
      if (remote.silentFor(now) > 1000 && race.phase === 'racing') return `No signal from ${friendName || 'your friend'}`
      const mic = voice.state === 'muted' ? ' · Mic muted' : ''
      return room?.ping != null ? `Ping ${Math.round(room.ping)} ms${mic}` : ''
    },
    // Just before drawing, once the camera is where it will be.
    placeTag(camera) {
      const truck = mode === 'race' && remote ? rivals.list[0]?.model.position : null
      if (!truck) return game.hud.setNametag(null)
      const far = camera.position.distanceTo(truck)
      camera.updateMatrixWorld()
      tagAt.copy(truck)
      tagAt.y += TAG_UP
      tagAt.project(camera)
      // Behind the lens, or out of the picture.
      if (tagAt.z > 1 || Math.abs(tagAt.x) > 1.1 || Math.abs(tagAt.y) > 1.1) return game.hud.setNametag(null)
      const size = 1 - 0.45 * Math.min(1, Math.max(0, (far - TAG_NEAR) / (TAG_FAR - TAG_NEAR)))
      game.hud.setNametag(friendName || 'FRIEND', (tagAt.x + 1) / 2 * innerWidth, (1 - tagAt.y) / 2 * innerHeight, size)
    },
    openLobby,
    // CREATE LOBBY from the menu, including after JOIN was opened and left.
    openCreate() {
      if (pasting || !code) enterRoom(code && host ? code : makeCode(), true)
      openLobby()
      joinLobby(savedName())
    },
    // JOIN LOBBY from the menu: paste the invite, even if this tab already made a room.
    beginJoin() {
      if (name) return
      room?.close()
      room = null
      here = false
      code = ''
      host = false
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
    // For the tests.
    get stats() {
      return { mode, here, host, leads: room?.leads, ping: room?.ping, error: remote?.error, seq }
    },
  }

  function connect() {
    openRoom(code, on, lag).then((made) => {
      room = made
      waitingSince = performance.now()
      // They can be in before the room is handed over here.
      if (here) on.join()
      show()
    }).catch((error) => {
      console.error(error)
      problem = 'Could not connect. Check your internet and reload'
      show()
    })
  }

  // The room opens only once there is a name to bring.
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
      enterRoom(next, hostedCode(next, true))
    }
    joinLobby(typed || savedName())
  }

  game.hud.onLobby({
    maxName: MAX_NAME,
    join: takeJoin,
    ready() {
      if (!here) return
      ready = !ready
      room.say({ type: 'ready', on: ready })
      tryStart()
      show()
    },
    mic: () => voice.toggle(),
    chat(text) {
      const line = clean(text, MAX_CHAT)
      if (!line) return
      game.hud.chatLine(name, line, true)
      if (here) room.say({ type: 'chat', text: line })
      else game.hud.chatLine('', 'Nobody is here to read that yet', false)
    },
    maxChat: MAX_CHAT,
    leave() {
      // Nothing has been opened before there is a name, so the plain menu is right behind the card.
      if (!name) {
        mode = 'closed'
        game.online = null
        game.hud.setLobby(null)
        game.hud.setOnline(false)
        history.replaceState(null, '', location.pathname)
        return
      }
      voice.stop()
      room?.close()
      // Back to the plain game, without the code in the address.
      location.href = location.pathname
    },
    link,
  })
  setInterval(() => {
    tryStart()
    show()
  }, 250)
  window.addEventListener('pagehide', () => room?.close())

  openLobby()
  // A remembered name skips the name card, so a returning friend lands in the room from the link.
  // JOIN LOBBY still waits for the invite to be pasted.
  if (!pasting) joinLobby(savedName())
  // Dev only, for testing two games against each other.
  if (import.meta.env.DEV) globalThis.__friendRace = { voice, session, car, rivals, race, game }
  return session
}

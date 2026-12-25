// What several parts of the game both read and change. Everything else belongs to the file that uses it.

export const game = {
  paused: false,
  placeMode: false,
  autoRace: false,
  // Index into PLAY_CAMS and REPLAY_CAMS, and seconds into the current replay shot.
  playCam: 0,
  replayCam: 0,
  replayCamT: 0,
  // False is Broadcast: auto-race cuts between all its cameras. True holds the one the player chose with C.
  replayPicked: false,
  // The rival whose truck the player follows after their own blew up (game/spectate.js), or null.
  watching: null,
  // A voice line is playing (game/rivalTalk.js): the song steps back for it.
  talking: false,
  // The chase camera jumps to its place on the next frame instead of easing there.
  cameraSnap: true,
  cameraHigh: true,
  // Made during startup; null until then, while the keys already work.
  hud: null,
  photo: null,
  // The race against a friend (net/friendRace.js), or null in the plain game.
  online: null,
}

// Online the world can't stop for one player, so the pause card opens over a race that goes on.
let cardOpen = false

// C while driving. The first two are the chase rig; the last two replace it.
export const PLAY_CAMS = ['high', 'close', 'fps', 'top']
// The same names as Starting camera in the settings.
export const PLAY_LABELS = { high: 'CHASE', close: 'CLOSE', fps: 'DRIVER', top: 'TOP' }
// The crowd angle (REPLAY_CAMS 'crowd') sat too close to the road; it is left out of the cut.
export const REPLAY_CAMS = ['game', 'heli', 'drone', 'fps']
const REPLAY_LABELS = { game: 'CHASE', heli: 'HELICOPTER', drone: 'DRONE', crowd: 'CROWD', fps: 'DRIVER' }

// What the HUD calls the auto-race camera. Broadcast also names the shot it is on.
export function replayLabel() {
  const shot = REPLAY_LABELS[REPLAY_CAMS[game.replayCam]]
  return game.replayPicked ? shot : `BROADCAST · ${shot}`
}

// hudFree pauses with nothing drawn over the frame (F3), for clean screenshots.
export function setPaused(next, hudFree = false) {
  if (game.online) {
    if (hudFree) return
    // Whoever asks with !game.paused always asks to open, so a second time closes.
    cardOpen = next && !cardOpen
    game.hud?.setPaused(cardOpen)
    return
  }
  game.paused = next
  game.hud?.setPaused(game.paused && !hudFree)
  document.body.classList.toggle('hud-free', game.paused && hudFree)
}

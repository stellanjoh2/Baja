// What several parts of the game both read and change. Everything else belongs to the file that uses it.

export const game = {
  paused: false,
  placeMode: false,
  autoRace: false,
  // Index into PLAY_CAMS and REPLAY_CAMS, and seconds into the current replay shot.
  playCam: 0,
  replayCam: 0,
  replayCamT: 0,
  // The chase camera jumps to its place on the next frame instead of easing there.
  cameraSnap: true,
  cameraHigh: true,
  // Made during startup; null until then, while the keys already work.
  hud: null,
  photo: null,
}

// C while driving. The first two are the chase rig; the last two replace it.
export const PLAY_CAMS = ['high', 'close', 'fps', 'top']
// The crowd angle (REPLAY_CAMS 'crowd') sat too close to the road; it is left out of the cut.
export const REPLAY_CAMS = ['game', 'heli', 'drone', 'fps']
export const REPLAY_LABELS = { game: 'game cam', heli: 'helicopter', drone: 'drone', crowd: 'crowd', fps: 'fps' }

// hudFree pauses with nothing drawn over the frame (F3), for clean screenshots.
export function setPaused(next, hudFree = false) {
  game.paused = next
  game.hud?.setPaused(game.paused && !hudFree)
  document.body.classList.toggle('hud-free', game.paused && hudFree)
}

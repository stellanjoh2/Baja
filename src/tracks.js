// The songs on the radio, in the order they come up: left on the D-pad, or Q (nextTrack in game/input.js).
// The first one is the default.
// To add one, master the file to about -10 LUFS, cut it to whole bars so it loops on the beat, and add a line here
// and to license.md. The settings screen (settings.js) and the player (juice.js) read this list.
export const TRACKS = [
  { id: 'arcade-action', name: 'Arcade Action', url: '/sounds/arcade-action.opus' },
  { id: 'piano-jungle', name: 'Piano Jungle Euphoria', url: '/sounds/soundtrack.opus' },
]

export function trackAfter(id) {
  return TRACKS[(TRACKS.findIndex((t) => t.id === id) + 1) % TRACKS.length]
}

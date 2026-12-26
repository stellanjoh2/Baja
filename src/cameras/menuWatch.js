// The start menu's shot of the helicopter: what the camera under his nose looks at, and what is heard of it. On its own
// so that the sound (gimbalSound.js) doesn't need the whole menu.

// Whom the helicopter's camera is on: from which second of the shot, and the grid slot. The player's truck is last.
export const WATCH = [[0, 0], [3, 3], [6, 1], [9, 3]]
// Seconds it takes to swing from one truck to the next.
export const SWING = 1.1
// How loud the motor is: a little under the intro's close-up, where his rotor is far louder.
const LEVEL = 2
// It runs just inside the ends of each swing, where the camera barely turns.
const INSIDE = 0.08
export const MENU_CUES = WATCH.slice(1).map(([since]) => ({ at: since + INSIDE, for: SWING - INSIDE * 2, motor: 'gimbal', level: LEVEL }))

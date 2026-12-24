// Where the TV crew by the church stands and how each of them moves. crowd.js samples the poses into its clips and
// draws the people; what they hold is in tvCrew.js. Poses as in bodyPose.js: model meters, +z ahead, +x to their left.
import { MISSION } from './missionSite.js'

// The asphalt of the church's parking lot.
export const LOT_Y = MISSION.y + 0.06
// The camera's tripod, and how far behind it the operator stands (world meters).
export const TRIPOD = { x: 69.5, z: 33.4 }
export const BEHIND = 0.92

const look = (x, z, toX, toZ) => Math.atan2(toX - x, toZ - z)
const REPORTER = { x: 72.4, z: 34 }
// The camera's rest: on the reporter, who has the road behind them.
export const REST = look(TRIPOD.x, TRIPOD.z, REPORTER.x, REPORTER.z)

const stand = (x, z, yaw) => ({ x, y: LOT_Y, z, yaw, dist: 0 })
// Operator, reporter, sound, producer. The sound man has the reporter on his left, under the end of the pole.
export const tvCrewPeople = () => [
  stand(TRIPOD.x - Math.sin(REST) * BEHIND, TRIPOD.z - Math.cos(REST) * BEHIND, REST),
  stand(REPORTER.x, REPORTER.z, look(REPORTER.x, REPORTER.z, TRIPOD.x, TRIPOD.z)),
  stand(REPORTER.x + 0.15, REPORTER.z - 2.15, -Math.PI / 2),
  stand(68.7, 36.2, look(68.7, 36.2, REPORTER.x, REPORTER.z)),
]

// A few frames each: they are played slowly, and the crowd blends from one frame to the next.
const LENGTH = 0.4
const wave = (t, turns = 1, late = 0) => Math.sin((t / LENGTH) * Math.PI * 2 * turns + late)

export const POLE = { back: [-0.3, 0.66, 0.43], front: [0.36, 1.03, 0.43] }

// How long each loop takes in the game (s).
export const PACE = { TvFilm: 3, TvTalk: 2.6, TvBoom: 4, TvNotes: 5 }
export const speedOf = (name) => LENGTH / PACE[name]

export const TV_CLIPS = [
  { name: 'TvFilm', length: LENGTH, pose: () => ({ hands: { Left: [0.3, 0.93, 0.5], Right: [-0.3, 0.93, 0.5] } }) },
  {
    name: 'TvTalk', length: LENGTH, pose: (t) => ({
      look: wave(t) * 0.12, nod: wave(t, 2) * 0.06,
      hands: { Right: [-0.14, 0.86, 0.48], Left: [0.52 + wave(t) * 0.06, 0.84 + wave(t, 2, 1) * 0.12, 0.34 + wave(t, 1, 2) * 0.08] },
    }),
  },
  { name: 'TvBoom', length: LENGTH, pose: () => ({ hands: { Left: POLE.front, Right: POLE.back } }) },
  // Down at the clipboard, then up at the shot.
  { name: 'TvNotes', length: LENGTH, pose: (t) => ({ nod: 0.1 + wave(t) * 0.16, hands: { Left: [0.2, 0.7, 0.44], Right: [-0.12 + wave(t, 2) * 0.03, 0.84, 0.5] } }) },
]

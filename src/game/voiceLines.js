// Every recorded line: which file, who says it, and when. The words are in driver-voice-scripts.txt, in the folder
// above this repository. When each kind plays is decided in talkCues.js.
import { moodOf } from './voiceMoods.js'

// Evens the recordings out: how loud each was made differs. Measured from the files, 1 is the loudest of the first four.
const LEVELS = {
  // First, as files load in this order and he speaks a second into the opening flight.
  buzz_welcome_1: 2.1, buzz_ready_1: 2.18, vega_ready_1: 1.15, rook_ready_1: 1.02, moss_ready_1: 1.51,
  buzz_ahead_1: 2.04, buzz_behind_1: 2.4, buzz_crowd_1: 1.81, buzz_crowd_2: 2.25,
  buzz_drift_1: 1.82, buzz_drift_2: 2.67, buzz_explosion_1: 3.0, buzz_finish_1: 2.03,
  buzz_fire_1: 1.94, buzz_lead_1: 2.1, buzz_pit_1: 1.73, buzz_start_1: 1.81,
  buzz_final_lap_1: 1.86, buzz_last_stretch_1: 2.1,
  buzz_two_laps_1: 2.21,
  buzz_streak_1: 1.73, buzz_streak_2: 1.88, buzz_water_1: 2.56, buzz_water_2: 2.11,
  finale_moss: 2.07, finale_rook: 0.97, finale_vega: 1.72, moss_ahead_1: 1.53,
  moss_ahead_2: 1.0, moss_behind_1: 2.17, moss_behind_2: 1.1, moss_crowd_1: 1.7,
  moss_crowd_2: 1.6, moss_crowd_3: 1.57, moss_drift_1: 1.5, moss_drift_2: 1.38,
  moss_fire_1: 1.0, moss_fire_2: 1.41, moss_he_beats_you_1: 1.04, moss_he_beats_you_2: 1.93,
  moss_he_beats_you_3: 1.51, moss_hit_1: 1.33, moss_hit_2: 2.18, moss_hit_3: 1.57,
  moss_hit_4: 1.25, moss_passed_1: 1.34, moss_passed_2: 1.23, moss_passed_3: 1.34,
  moss_passed_4: 1.31, moss_passes_you_1: 1.62, moss_passes_you_2: 1.6, moss_passes_you_3: 0.95,
  moss_passes_you_4: 1.7, moss_pit_1: 1.58, moss_pit_2: 1.09, moss_pit_3: 1.44,
  moss_start_1: 1.21, moss_start_2: 1.17, moss_start_3: 1.26, moss_streak_1: 1.28,
  moss_water_1: 1.37, moss_water_2: 2.16, moss_water_3: 1.44, moss_you_beat_him_1: 1.16,
  moss_you_beat_him_2: 1.83, moss_you_beat_him_3: 1.36, rook_ahead_1: 1.04, rook_ahead_2: 2.02,
  rook_behind_1: 1.04, rook_behind_2: 1.77, rook_crowd_1: 1.24, rook_crowd_2: 1.3,
  rook_crowd_3: 1.38, rook_drift_1: 2.22, rook_drift_2: 2.07, rook_fire_1: 1.29,
  rook_fire_2: 1.7, rook_hit_1: 0.99, rook_hit_2: 1.31, rook_hit_3: 1.3,
  rook_hit_4: 1.36, rook_moss_1_moss: 1.52, rook_moss_1_rook: 1.73, rook_moss_2_moss: 1.12,
  rook_moss_2_rook: 1.6, rook_moss_3_moss: 1.88, rook_moss_3_rook: 1.59, rook_passed_1: 1.09,
  rook_passed_2: 0.89, rook_passed_3: 1.79, rook_passed_4: 1.25, rook_passes_you_1: 1.28,
  rook_passes_you_2: 1.41, rook_passes_you_3: 1.8, rook_passes_you_4: 1.49, rook_pit_1: 1.2,
  rook_pit_2: 1.63, rook_pit_3: 1.49, rook_she_beats_you_1: 1.24, rook_she_beats_you_2: 3.0,
  rook_she_beats_you_3: 2.02, rook_start_1: 1.36, rook_start_2: 1.26, rook_start_3: 1.88,
  rook_streak_1: 1.43, rook_water_1: 1.83, rook_water_2: 1.21, rook_water_3: 1.48,
  rook_you_beat_her_1: 2.13, rook_you_beat_her_2: 1.2, rook_you_beat_her_3: 1.46, vega_ahead_1: 2.28,
  vega_ahead_2: 1.44, vega_behind_1: 1.88, vega_behind_2: 1.62, vega_crowd_1: 2.06,
  vega_crowd_2: 2.04, vega_crowd_3: 1.71, vega_drift_1: 2.26, vega_drift_2: 1.42,
  vega_fire_1: 1.09, vega_fire_2: 1.84, vega_hit_1: 1.73, vega_hit_2: 1.15,
  vega_hit_3: 3.0, vega_hit_4: 2.18, vega_moss_1_moss: 1.71, vega_moss_1_vega: 2.0,
  vega_moss_2_moss: 1.46, vega_moss_2_vega: 2.0, vega_moss_3_moss: 1.27, vega_moss_3_vega: 1.11,
  vega_passed_1: 1.18, vega_passed_2: 2.18, vega_passed_3: 2.25, vega_passed_4: 2.02,
  vega_passes_you_1: 1.26, vega_passes_you_2: 1.0, vega_passes_you_3: 1.83, vega_passes_you_4: 1.63,
  vega_pit_1: 1.4, vega_pit_2: 2.06, vega_pit_3: 1.57, vega_rook_1_rook: 1.26,
  vega_rook_1_vega: 2.74, vega_rook_2_rook: 2.71, vega_rook_2_vega: 1.8, vega_rook_3_rook: 2.98,
  vega_rook_3_vega: 1.0, vega_she_beats_you_1: 1.32, vega_she_beats_you_2: 2.77, vega_she_beats_you_3: 1.88,
  vega_start_1: 1.36, vega_start_2: 1.69, vega_start_3: 1.8, vega_streak_1: 1.24,
  vega_water_1: 1.63, vega_water_2: 1.66, vega_water_3: 1.65, vega_you_beat_her_1: 1.18,
  vega_you_beat_her_2: 2.45, vega_you_beat_her_3: 1.15,
  buzz_shock_he: 3.0, buzz_shock_no: 2.62, buzz_shock_she: 2.33, buzz_shock_terrible: 2.74,
  moss_exploded_1: 1.32, moss_exploded_2: 1.38, moss_exploded_3: 1.28, moss_shock_he: 3.0,
  moss_shock_no: 1.16, moss_shock_she: 2.07, moss_shock_terrible: 1.39, nico_exploded_1: 1.88,
  nico_exploded_2: 2.34, nico_exploded_3: 1.77, nico_shock_he: 1.74, nico_shock_no: 1.38,
  nico_shock_she: 1.71, nico_shock_terrible: 2.26, rook_exploded_1: 1.27, rook_exploded_2: 1.22,
  rook_exploded_3: 1.22, rook_shock_he: 2.51, rook_shock_no: 1.19, rook_shock_she: 2.3,
  rook_shock_terrible: 1.15, vega_exploded_1: 2.06, vega_exploded_2: 1.59, vega_exploded_3: 2.94,
  vega_shock_he: 2.02, vega_shock_no: 1.06, vega_shock_she: 1.89, vega_shock_terrible: 2.66,
  vega_nico_start_vega: 2.18, vega_nico_passes_vega: 1.16, vega_passes_you_5: 1.74, vega_nico_passed_vega: 1.53,
  vega_nico_hit_vega: 1.59, vega_nico_pit_vega: 1.29, vega_nico_drift_vega: 1.8, vega_nico_streak_vega: 1.95,
  vega_nico_behind_vega: 2.13, vega_nico_ahead_vega: 2.05, vega_nico_crowd_vega: 1.56,
  vega_nico_water_vega: 1.13, vega_nico_fire_vega: 2.25, vega_nico_beaten_vega: 2.04, vega_nico_won_vega: 2.09,
  vega_moss_4_vega: 3.0, vega_rook_4_vega: 2.33, vega_nico_start_nico: 1.54, vega_nico_passes_nico: 1.39,
  vega_nico_passed_nico: 1.51, vega_nico_passed_nico_2: 3.0, vega_nico_hit_nico: 2.27, vega_nico_pit_nico: 1.58,
  vega_nico_drift_nico: 2.75, vega_nico_streak_nico: 1.67, vega_nico_behind_nico: 1.62,
  vega_nico_ahead_nico: 1.58, vega_nico_crowd_nico: 3.0, vega_nico_water_nico: 1.49, vega_nico_fire_nico: 1.47,
  nico_shock_vega: 1.8, vega_nico_beaten_nico: 1.66, vega_nico_won_nico: 1.97, vega_moss_4_moss: 1.42,
  vega_moss_4_moss_2: 2.14, vega_rook_4_rook: 1.27,
  vega_nico_after_1_vega: 1.71, vega_nico_after_1_vega_2: 1.98, vega_nico_after_2_vega: 1.82, vega_nico_after_2_vega_2: 2.22,
  vega_nico_after_1_nico: 2.15, vega_nico_after_2_nico: 1.91,
  vega_chicken_1: 2.27, vega_nico_chicken_vega: 2.26, vega_nico_chicken_nico: 1.7, rook_chicken_1: 1.18, moss_chicken_1: 1.42,
  buzz_chicken_1: 2.6, rook_moss_4_rook: 2.64, rook_moss_4_moss: 1.8,
  vega_nico_ball_hard_vega: 1.68, vega_nico_ball_hard_nico: 2.41, vega_nico_ball_hard_vega_2: 1.95,
  vega_nico_ball_soft_vega: 1.99, vega_nico_ball_soft_nico: 2.45, vega_nico_ball_soft_vega_2: 2.41,
  vega_nico_ball_hers_nico: 1.53, vega_nico_ball_hers_vega: 1.74,
  rook_crowd_3_nico: 2.24,
}

// Lines that say the same thing in nearly the same words, whoever says them: never one right after the other.
const SAYS = {
  rook_exploded_1: 'exploded', moss_exploded_2: 'exploded', nico_exploded_1: 'exploded',
  vega_exploded_1: 'died', moss_exploded_1: 'died',
  vega_crowd_3: 'should not', moss_crowd_3: 'should not',
  vega_water_1: 'fishes', rook_water_2: 'fishes', buzz_water_1: 'fishes',
}
const line = (file, who) => ({ file, who, level: LEVELS[file], says: SAYS[file] ?? file, mood: moodOf(file) })
// A cue is the list of lines it plays, one after the other: one for a call, two or three for banter.
const takes = (name, who, ids) => ids.map((i) => [line(`${name}_${i}`, who)])
// What someone says of a truck that blew up. about: only for these drivers. says: two people never say the same.
const HE = ['Moss', 'Nico']
const SHE = ['Vega', 'Rook']
const shocked = (name, who) => [
  [{ ...line(`${name}_shock_no`, who), says: 'no' }],
  [{ ...line(`${name}_shock_he`, who), says: 'okay', about: HE }],
  [{ ...line(`${name}_shock_she`, who), says: 'okay', about: SHE }],
  [{ ...line(`${name}_shock_terrible`, who), says: 'terrible' }],
]
// Whoever speaks a second time in it has a file ending in _2.
const talk = (name, ...order) => order.map((who, i) => line(`${name}_${who.toLowerCase()}${order.indexOf(who) < i ? '_2' : ''}`, who))
// Vega and Nico, the player's driver: he has a crush on her that nobody mentions, and she teases him with a straight face.
// Only for when the player is Nico.
const vegaNico = (event, ...order) => talk(`vega_nico_${event}`, ...order)

export const CUES = {
  // Over the opening: as he flies in, and as the camera closes in on the grid.
  welcome: takes('buzz_welcome', 'Buzz', [1]),
  ready: takes('buzz_ready', 'Buzz', [1]),
  // The others answer him, in this order.
  readyToo: [...takes('vega_ready', 'Vega', [1]), ...takes('rook_ready', 'Rook', [1]), ...takes('moss_ready', 'Moss', [1])],
  start: [
    ...takes('vega_start', 'Vega', [1, 2, 3]), ...takes('rook_start', 'Rook', [1, 2, 3]),
    ...takes('moss_start', 'Moss', [1, 2, 3]), ...takes('buzz_start', 'Buzz', [1]),
    vegaNico('start', 'Vega', 'Nico'),
  ],
  // They pass the player, and the player passes them.
  passes: {
    Vega: [...takes('vega_passes_you', 'Vega', [1, 2, 3, 4, 5]), vegaNico('passes', 'Vega', 'Nico')],
    Rook: takes('rook_passes_you', 'Rook', [1, 2, 3, 4]),
    Moss: takes('moss_passes_you', 'Moss', [1, 2, 3, 4]),
  },
  passed: {
    Vega: [...takes('vega_passed', 'Vega', [1, 2, 3, 4]), vegaNico('passed', 'Nico', 'Vega', 'Nico')],
    Rook: takes('rook_passed', 'Rook', [1, 2, 3, 4]),
    Moss: takes('moss_passed', 'Moss', [1, 2, 3, 4]),
  },
  hit: {
    Vega: [...takes('vega_hit', 'Vega', [3, 4]), vegaNico('hit', 'Nico', 'Vega')],
    Rook: takes('rook_hit', 'Rook', [1, 2, 3, 4]),
    Moss: takes('moss_hit', 'Moss', [1, 2, 3, 4]),
  },
  // Two of Vega's blame a wall, so there has to have been one.
  hitWall: { Vega: [...takes('vega_hit', 'Vega', [1, 2, 3, 4]), vegaNico('hit', 'Nico', 'Vega')] },
  // The player runs into the crowd, ends up in the water, or catches fire. Whoever sees it may say so.
  crowd: {
    Vega: [...takes('vega_crowd', 'Vega', [1, 2, 3]), vegaNico('crowd', 'Vega', 'Nico')],
    // Nico has an answer to her line about children.
    Rook: [...takes('rook_crowd', 'Rook', [1, 2]), [line('rook_crowd_3', 'Rook'), line('rook_crowd_3_nico', 'Nico')]],
    Moss: takes('moss_crowd', 'Moss', [1, 2, 3]),
    Buzz: takes('buzz_crowd', 'Buzz', [1, 2]),
  },
  // The player drives past the hens by the church very closely. Every one of these says "chicken", so that it is clear
  // what they talk about. The hens always get away.
  chickens: {
    Vega: [...takes('vega_chicken', 'Vega', [1]), vegaNico('chicken', 'Vega', 'Nico')],
    Rook: [...takes('rook_chicken', 'Rook', [1]), talk('rook_moss_4', 'Rook', 'Moss')],
    Moss: takes('moss_chicken', 'Moss', [1]),
    Buzz: takes('buzz_chicken', 'Buzz', [1]),
  },
  // The player hits a beach ball hard, or only nudges one, or is hit by one that Vega sent. Nobody names the crush.
  ballHard: [vegaNico('ball_hard', 'Vega', 'Nico', 'Vega')],
  ballSoft: [vegaNico('ball_soft', 'Vega', 'Nico', 'Vega')],
  ballHers: [vegaNico('ball_hers', 'Nico', 'Vega')],
  water: {
    Vega: [...takes('vega_water', 'Vega', [1, 2, 3]), vegaNico('water', 'Vega', 'Nico')],
    Rook: takes('rook_water', 'Rook', [1, 2, 3]),
    Moss: takes('moss_water', 'Moss', [1, 2, 3]),
    Buzz: takes('buzz_water', 'Buzz', [1, 2]),
  },
  fire: {
    Vega: [...takes('vega_fire', 'Vega', [1, 2]), vegaNico('fire', 'Vega', 'Nico')],
    Rook: takes('rook_fire', 'Rook', [1, 2]),
    Moss: takes('moss_fire', 'Moss', [1, 2]),
    Buzz: takes('buzz_fire', 'Buzz', [1]),
  },
  // A rival turns in to be mended: they say so, or Buzz tells of it.
  pit: {
    Vega: [...takes('vega_pit', 'Vega', [1, 2, 3]), vegaNico('pit', 'Nico', 'Vega')],
    Rook: takes('rook_pit', 'Rook', [1, 2, 3]),
    Moss: takes('moss_pit', 'Moss', [1, 2, 3]),
    Buzz: takes('buzz_pit', 'Buzz', [1]),
  },
  // Praise: the player nails a powerslide, or passes two rivals in a row. Short and plain, never gushing.
  drift: {
    Vega: [...takes('vega_drift', 'Vega', [1, 2]), vegaNico('drift', 'Vega', 'Nico')],
    Rook: takes('rook_drift', 'Rook', [1, 2]),
    Moss: takes('moss_drift', 'Moss', [1, 2]),
    Buzz: takes('buzz_drift', 'Buzz', [1, 2]),
  },
  streak: {
    Vega: [...takes('vega_streak', 'Vega', [1]), vegaNico('streak', 'Vega', 'Nico')],
    Rook: takes('rook_streak', 'Rook', [1]),
    Moss: takes('moss_streak', 'Moss', [1]),
    Buzz: takes('buzz_streak', 'Buzz', [1, 2]),
  },
  // The player is last by a long way, or leads by one.
  behind: {
    Vega: [...takes('vega_behind', 'Vega', [1, 2]), vegaNico('behind', 'Vega', 'Nico')],
    Rook: takes('rook_behind', 'Rook', [1, 2]),
    Moss: takes('moss_behind', 'Moss', [1, 2]),
    Buzz: takes('buzz_behind', 'Buzz', [1]),
  },
  ahead: {
    Vega: [...takes('vega_ahead', 'Vega', [1, 2]), vegaNico('ahead', 'Vega', 'Nico')],
    Rook: takes('rook_ahead', 'Rook', [1, 2]),
    Moss: takes('moss_ahead', 'Moss', [1, 2]),
    Buzz: takes('buzz_ahead', 'Buzz', [1]),
  },
  // Rare: Vega asks what he does after the race, and gives nothing away. After a huge lead, or a very long powerslide.
  afterLead: [vegaNico('after_1', 'Vega', 'Nico', 'Vega')],
  afterDrift: [vegaNico('after_2', 'Vega', 'Nico', 'Vega')],
  lead: takes('buzz_lead', 'Buzz', [1]),
  // The player starts lap two, then the final lap, and is halfway round that.
  twoLeft: takes('buzz_two_laps', 'Buzz', [1]),
  finalLap: takes('buzz_final_lap', 'Buzz', [1]),
  lastStretch: takes('buzz_last_stretch', 'Buzz', [1]),
  // A truck blows up: its driver has some dry last words, then the others are shocked. Buzz has no truck to blow up.
  exploded: {
    Vega: takes('vega_exploded', 'Vega', [1, 2, 3]),
    Rook: takes('rook_exploded', 'Rook', [1, 2, 3]),
    Moss: takes('moss_exploded', 'Moss', [1, 2, 3]),
    Nico: takes('nico_exploded', 'Nico', [1, 2, 3]),
  },
  shock: {
    Vega: shocked('vega', 'Vega'),
    Rook: shocked('rook', 'Rook'),
    Moss: shocked('moss', 'Moss'),
    Nico: [...shocked('nico', 'Nico'), [{ ...line('nico_shock_vega', 'Nico'), says: 'okay', about: ['Vega'] }]],
    Buzz: [...shocked('buzz', 'Buzz'), ...takes('buzz_explosion', 'Buzz', [1])],
  },
  // After the race: the player finished ahead of them, or behind.
  beaten: {
    Vega: [...takes('vega_you_beat_her', 'Vega', [1, 2, 3]), vegaNico('beaten', 'Nico', 'Vega')],
    Rook: takes('rook_you_beat_her', 'Rook', [1, 2, 3]),
    Moss: takes('moss_you_beat_him', 'Moss', [1, 2, 3]),
  },
  won: {
    Vega: [...takes('vega_she_beats_you', 'Vega', [1, 2, 3]), vegaNico('won', 'Nico', 'Vega')],
    Rook: takes('rook_she_beats_you', 'Rook', [1, 2, 3]),
    Moss: takes('moss_he_beats_you', 'Moss', [1, 2, 3]),
  },
  wrap: takes('buzz_finish', 'Buzz', [1]),
  finale: [talk('finale', 'Moss', 'Vega', 'Rook')],
  // touched: only right after those two have hit each other.
  banter: [
    { pair: ['Vega', 'Rook'], lines: talk('vega_rook_1', 'Rook', 'Vega'), touched: true },
    { pair: ['Vega', 'Rook'], lines: talk('vega_rook_2', 'Vega', 'Rook') },
    { pair: ['Vega', 'Rook'], lines: talk('vega_rook_3', 'Vega', 'Rook') },
    { pair: ['Vega', 'Moss'], lines: talk('vega_moss_1', 'Moss', 'Vega') },
    { pair: ['Vega', 'Moss'], lines: talk('vega_moss_2', 'Moss', 'Vega') },
    { pair: ['Vega', 'Moss'], lines: talk('vega_moss_3', 'Vega', 'Moss') },
    { pair: ['Vega', 'Moss'], lines: talk('vega_moss_4', 'Moss', 'Vega', 'Moss') },
    { pair: ['Vega', 'Rook'], lines: talk('vega_rook_4', 'Rook', 'Vega') },
    { pair: ['Rook', 'Moss'], lines: talk('rook_moss_1', 'Rook', 'Moss') },
    { pair: ['Rook', 'Moss'], lines: talk('rook_moss_2', 'Moss', 'Rook'), touched: true },
    { pair: ['Rook', 'Moss'], lines: talk('rook_moss_3', 'Moss', 'Rook') },
  ],
}
export const FILES = Object.keys(LEVELS)

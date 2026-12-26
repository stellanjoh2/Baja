// The mood of each recorded line, for the picture on the talking card (driverCard.js): excited, mad, or else neutral.
// Shocked and worried lines are neutral too: three pictures a driver is enough. Everyone shouts in their mad picture, so
// a line said quietly or flatly stays neutral, however cross. Mad is in character: Vega is offended, Rook barks, Moss is
// mostly hurt. Nico hardly ever is, and Buzz never. Buzz sounds excited all the time and grins in his neutral picture, so
// his excited one is only for the peak of the race: the final lap and its last stretch.
const EXCITED = `
  vega_drift_2 vega_streak_1 vega_you_beat_her_1 vega_she_beats_you_3 rook_ready_1 rook_start_1
  rook_start_2 rook_start_3 rook_passes_you_1 rook_passes_you_2 rook_passes_you_4 rook_passed_4 rook_drift_1
  rook_drift_2 rook_streak_1 rook_behind_2 rook_ahead_1 rook_you_beat_her_2 finale_rook vega_rook_3_rook
  vega_rook_4_rook vega_rook_1_rook moss_ready_1 moss_start_1 moss_start_2 moss_start_3 moss_passes_you_1
  moss_passes_you_2 moss_passes_you_3 moss_passes_you_4 moss_passed_1 moss_passed_2 moss_passed_3 moss_passed_4
  moss_drift_1 moss_drift_2 moss_streak_1 moss_behind_2 moss_ahead_1 moss_ahead_2 moss_water_1 moss_water_3
  moss_you_beat_him_1 moss_you_beat_him_2 moss_you_beat_him_3 moss_he_beats_you_1 moss_he_beats_you_3
  vega_moss_2_moss vega_moss_3_moss vega_moss_4_moss rook_moss_1_moss moss_exploded_3 buzz_final_lap_1
  buzz_last_stretch_1 vega_nico_passed_nico vega_nico_drift_nico vega_nico_streak_nico
  vega_nico_behind_nico vega_nico_ahead_nico vega_nico_water_nico vega_nico_fire_nico vega_nico_beaten_nico
  vega_nico_after_1_nico vega_nico_after_2_nico vega_nico_pit_nico vega_nico_chicken_nico
  vega_nico_ball_hard_nico vega_nico_ball_soft_nico vega_nico_ball_hers_nico
`
const MAD = `
  vega_passed_1 vega_passed_2 vega_hit_1 vega_hit_2 vega_crowd_3 vega_pit_1 vega_pit_2
  vega_pit_3 vega_nico_hit_vega vega_nico_pit_vega vega_rook_3_vega vega_moss_3_vega rook_passed_1
  rook_passed_2 rook_hit_1 rook_hit_2 rook_hit_3 rook_crowd_1 rook_crowd_2 rook_crowd_3 rook_water_3 rook_exploded_3
  moss_hit_1 moss_crowd_1 moss_crowd_3 rook_moss_2_moss rook_moss_3_moss vega_chicken_1 rook_chicken_1
  moss_chicken_1 vega_nico_crowd_nico
`
const list = (names) => names.trim().split(/\s+/)
export const MOODS = new Map([...list(EXCITED).map((f) => [f, 'excited']), ...list(MAD).map((f) => [f, 'mad'])])
export const moodOf = (file) => MOODS.get(file) ?? 'neutral'

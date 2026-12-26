// Nitro earned in one go: POWERSLIDE!, STUCK IT, OVERTAKE and a pit stop. Fills the tank and sets off the black hole or the
// light wave on the screen (nitroPortal.js) with its sound. The slow fill during a drift is not one of these. A new reward has to go through here.
import { settings } from '../settings.js'
import { fillNitro } from '../vehicle.js'
import { noteEarned } from '../nitroEarned.js'
import { game } from './state.js'

export { REWARD } from '../nitroEarned.js'
// Only this much or more sets off the black hole. The rest get a light cyan wave, softer the less they pay.
const BIG = 1

let portal = null
let juice = null
export function connectReward(made) {
  portal = made.portal
  juice = made.juice
}

// most: how far it may fill the tank.
export function rewardNitro(car, amount, most = 1) {
  const tank = game.autoRace ? car.racer.tank : car.nitro
  fillNitro(tank, amount, most)
  if (game.autoRace) car.nitro.amount = tank.amount
  // The wave over the truck itself (nitroWave.js). The pits have one of their own.
  if (most === 1) noteEarned(car, amount)
  if (!settings.nitroPortal) return
  const bend = settings.reducedMotion ? 0 : 1
  if (amount >= BIG) {
    portal?.fire(1, bend)
    juice?.reward(1)
    return
  }
  const strength = Math.min(1, 0.5 + amount)
  portal?.pulse(strength, bend)
  juice?.reward(strength * 0.35)
}

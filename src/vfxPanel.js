// The VFX tab of the dev panel (P): a button for each effect in the game, set off on a truck of your choice while the
// game runs on. Everything goes through the same functions as in a race. Only the last group touches the race itself.
import { fillNitro } from './vehicle.js'
import { noteEarned, REWARD } from './nitroEarned.js'
import { rewardNitro } from './game/nitroReward.js'
import { game } from './game/state.js'

export function createVfxPage({ car, life, grade, juice, sinkCam, chase, hens, beachBalls }) {
  const page = document.createElement('div')
  page.className = 'tuner-page'
  const body = document.createElement('div')
  body.className = 'tuner-body'
  page.append(body)

  // Which trucks: YOU, the rival closest to the player, or everyone.
  let who = 'you'
  const here = () => life.trucks.filter((truck) => !truck.gone)
  function chosen() {
    if (who === 'you') return [life.player]
    if (who === 'all') return here()
    const { x, z } = car.model.position
    const far = (truck) => Math.hypot(truck.model.position.x - x, truck.model.position.z - z)
    return here().filter((truck) => truck !== life.player).sort((a, b) => far(a) - far(b)).slice(0, 1)
  }

  function group(title) {
    const box = document.createElement('details')
    box.className = 'tuner-group'
    box.open = true
    box.innerHTML = `<summary>${title}</summary><div class="tuner-section vfx-grid"></div>`
    body.append(box)
    return box.lastElementChild
  }
  function button(to, label, run) {
    const node = document.createElement('button')
    node.type = 'button'
    node.className = 'vfx-fire'
    node.textContent = label
    node.addEventListener('click', () => {
      // Or the space bar would press it again.
      node.blur()
      run(node)
    })
    to.append(node)
    return node
  }
  const each = (run) => () => chosen().forEach(run)

  const targets = group('On which truck')
  const picks = [['you', 'YOU'], ['near', 'NEAREST RIVAL'], ['all', 'ALL']].map(([key, label]) => button(targets, label, () => {
    who = key
    show()
  }))
  const show = () => picks.forEach((pick, i) => pick.setAttribute('aria-pressed', String(['you', 'near', 'all'][i] === who)))
  show()

  const wave = (amount) => each((truck) => {
    if (truck.isPlayer) rewardNitro(car, amount)
    else {
      fillNitro(truck.racer.tank, amount)
      noteEarned(truck.racer, amount)
    }
  })
  const nitro = group('Nitro')
  button(nitro, 'LANDING WAVE', wave(REWARD.stuckIt))
  button(nitro, 'POWERSLIDE WAVE', wave(REWARD.powerslide))
  button(nitro, 'OVERTAKE WAVE', wave(REWARD.overtake))
  button(nitro, 'PIT STOP WAVE', each((truck) => life.showSweep(truck)))

  const screen = group('Screen')
  button(screen, 'BLACK HOLE', () => { grade.portal.fire(1); juice.reward(1) })
  button(screen, 'CYAN PULSE', () => { grade.portal.pulse(1); juice.reward(0.35) })
  button(screen, 'LANDING THUMP', () => { chase.kick(1.25, Math.random() < 0.5 ? -1 : 1); juice.landing(12, false) })

  const world = group('World')
  button(world, 'EXPLOSION', each((truck) => life.showBlast(truck)))
  button(world, 'DAMAGE BLINK', each((truck) => life.showHit(truck)))
  button(world, 'LANDING DUST', each((truck) => {
    if (truck.isPlayer) car.landingImpact = 14
    else truck.source.impact = 14
  }))
  // Sparks need a wall and speed: a truck scraping along one on its right, at SCRAPE_SPEED (m/s) or its own if faster.
  // `slower` lets them fall behind it as in a race, however slow it goes, or they would fly on ahead.
  const SCRAPE_SPEED = 26
  button(world, 'WALL SPARKS', each((truck) => scrape(truck, false)))
  button(world, 'WOOD SPLINTERS', each((truck) => scrape(truck, true)))
  // Sounds only: each press is a harder hit, from a tap to a smash.
  const hits = (options) => {
    let n = 0
    return () => {
      const { x, z } = car.model.position
      juice.crash([2, 6, 15][n++ % 3], x, z, true, options)
    }
  }
  button(world, 'TRUCK HIT SOUND', hits({ slide: 8 }))
  button(world, 'WALL HIT SOUND', hits({ wall: true }))
  let ballHits = 0
  button(world, 'BALL HIT SOUND', () => juice.ballHit([4, 10, 20][ballHits++ % 3], car.model.position.x, car.model.position.z))
  let horns = 0
  button(world, 'YACHT HORN', () => juice.horn(horns++ % 2, car.model.position.x + 60, car.model.position.z))
  button(world, 'HEN FEATHERS', each((truck) => hens.feathers(truck.model.position)))
  button(world, 'DROP BEACH BALL', () => beachBalls.dropAt(chosen()[0]?.model.position ?? car.model.position))
  button(world, 'WATER SPLASH', each((truck) => {
    const { x, y, z } = truck.model.position
    const v = truck.body.linvel()
    sinkCam.rivalHit({ x, y, z }, { x: v.x, y: -9, z: v.z }, truck.model.position)
  }))
  function scrape(truck, wood) {
    const { position, quaternion } = truck.model
    const right = position.clone()
    const ahead = position.clone()
    let left = 24
    const run = () => {
      if (!game.paused) {
        right.set(-1, 0, 0).applyQuaternion(quaternion)
        ahead.set(0, 0, 1).applyQuaternion(quaternion)
        const v = truck.body.linvel()
        const own = Math.max(0, v.x * ahead.x + v.z * ahead.z)
        const speed = Math.max(SCRAPE_SPEED, own)
        ahead.multiplyScalar(speed)
        juice.scrape(1 / 60, {
          x: position.x + right.x * 1.1, y: position.y + 0.8, z: position.z + right.z * 1.1,
          nx: -right.x, ny: 0, nz: -right.z, vx: ahead.x, vy: 0, vz: ahead.z, into: 5, grind: 1, first: left === 24, wood,
          slower: 1 - own / speed,
        })
      }
      if (--left > 0) requestAnimationFrame(run)
    }
    run()
  }

  const race = group('Changes the race')
  button(race, 'ENGINE SMOKE', each(({ health }) => Object.assign(health, { health: 0.3, burning: false })))
  button(race, 'ENGINE FIRE', each(({ health }) => Object.assign(health, { health: 0.09, burning: true, burn: 0.09 / 40 })))
  button(race, 'REPAIR', each((truck) => { if (!truck.health.out) Object.assign(truck.health, { health: 1, burning: false, burn: 0 }) }))
  button(race, 'BLOW UP TRUCK', each((truck) => { if (!truck.health.out) life.blowUp(truck) }))
  return page
}

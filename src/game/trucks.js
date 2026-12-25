// Loads the truck and puts the player and the rivals on the road. `car` is the player's truck
// and everything the rest of the game asks about it.
import * as THREE from 'three/webgpu'
import { GLTFLoader } from '../loaders.js'
import { createProgress, createRacer } from '../ai.js'
import { raiseCab } from '../cab.js'
import { dressDriver, seatDrivers } from '../driver.js'
import { BLUE, GREEN, RED, YELLOW } from '../palette.js'
import { createRivals, PLAYER_SLOT } from '../rivals.js'
import { pavedShare } from '../track.js'
import { paintTruck, rigTruck, setTruckBrightness } from '../truck.js'
import { createNitro, createTruckBody, createVehicle } from '../vehicle.js'

export async function createTrucks({ world, scene, sky, tuner }) {
  const gltf = await new GLTFLoader().loadAsync('/baja_truck.glb')
  const model = gltf.scene
  raiseCab(model)
  // Clone before the player's rig starts moving hubs and arms; rivals read rest poses from the clone.
  const rivals = createRivals(world, scene, model)
  // After the rivals: their clones are repainted from the original paint material.
  paintTruck(model, YELLOW)
  scene.add(model)
  const truck = rigTruck(model)
  sky.made.truckModel = model
  setTruckBrightness(model, tuner.settings.carBrightness)
  const driverHeads = await seatDrivers(model, rivals.list)
  const driverActor = model.getObjectByName('Driver')
  const driverEyes = driverActor?.getObjectByName('Eyes') ?? null

  const body = createTruckBody(world)
  const vehicle = createVehicle(world, body, truck.corners, pavedShare)
  const truckBodies = [body, ...rivals.list.map((r) => r.body)]
  const nitro = createNitro(1)
  const playerRacer = createRacer(world, body, vehicle, {
    name: 'Auto',
    color: YELLOW,
    pace: 1.2,
    nitroChance: 0.9,
    bias: 0,
  })
  const playerView = { isPlayer: true, progress: 0 }
  const playerProgress = createProgress()
  // Everyone on the road, player first, for the drivers (and the fps camera) to look at.
  const racers = [{ model, progress: playerProgress }, ...rivals.list.map((r) => ({ model: r.model, progress: r.racer.progress }))]

  // An online race: each friend's truck takes a rival seat and any spare rivals leave the track. The lists
  // are changed in place, since everything that looks at the trucks holds on to them.
  const field = [...rivals.list]
  function seat(keep) {
    rivals.list.splice(0, Infinity, ...keep)
    truckBodies.splice(1, Infinity, ...keep.map((r) => r.body))
    racers.splice(1, Infinity, ...keep.map((r) => ({ model: r.model, progress: r.racer.progress })))
    for (const r of field) {
      r.remote = null
      // One that has blown up stays gone (truckLife.js).
      const here = keep.includes(r) && !r.gone
      r.model.visible = here
      r.body.setEnabled(here)
    }
  }
  // n is how many friends are racing, 1 to 3, or the rival trucks to keep. Returns those trucks.
  rivals.seatFriends = (n) => {
    const keep = Array.isArray(n)
      ? n.filter((r) => field.includes(r))
      : field.slice(0, Math.max(0, Math.min(field.length, n | 0)))
    seat(keep)
    return keep
  }
  rivals.seatFriend = () => rivals.seatFriends(1)[0]
  rivals.clearField = () => seat([])

  const car = {
    // Place on the grid.
    slot: PLAYER_SLOT,
    model,
    truck,
    body,
    vehicle,
    nitro,
    racer: playerRacer,
    view: playerView,
    progress: playerProgress,
    driverActor,
    driverEyes,
    // As drawn this frame, between two physics steps.
    velocity: new THREE.Vector3(),
    forward: new THREE.Vector3(),
    kmh: 0,
    lateral: 0,
    nitroVisual: 0,
    // How close the powerslide is to paying, 0 to 1 (powerslide.js), for the meter.
    slideCharge: 0,
    // The pedals and steering of the last physics step.
    input: null,
    steerAngle: 0,
    // The front wheels as drawn in the sinking scene, where the player may still turn them (cameras/sink.js). Null outside it.
    sunkSteer: null,
    // There the pedals spin the drawn wheels: each one's angle (radians, null outside it), and how hard now, -1 to 1.
    sunkSpins: null,
    sunkDrive: 0,
    grounded: 0,
    airTime: 0,
    // In water that will put it back on the road (sinking.js).
    wet: false,
    hasLanded: false,
    landingImpact: 0,
    // Where the truck last had the road under it; crashes put it back here.
    roadS: 0,
    // Where this race started: one of START_POINTS, or null for the start line.
    startPoint: null,
    finishPlace: 0,
    // Why the truck was last reset, for the status line.
    resetNote: '',
    resetNoteUntil: 0,
    paint: YELLOW,
  }
  const paint = (truckModel, hex) => {
    paintTruck(truckModel, hex)
    dressDriver(truckModel, hex)
  }
  // Online paints match on every screen: slot 0 yellow, then blue, green, red.
  const ONLINE_PAINTS = [YELLOW, BLUE, GREEN, RED]
  rivals.paintOnline = (slot, others = []) => {
    const mine = ONLINE_PAINTS[slot] ?? YELLOW
    paint(model, mine)
    car.paint = mine
    rivals.list.forEach((friend, i) => {
      friend.paint = ONLINE_PAINTS[others[i] ?? (slot === 0 ? 1 : 0)] ?? BLUE
      paint(friend.model, friend.paint)
    })
  }
  rivals.paintSolo = () => {
    paint(model, YELLOW)
    car.paint = YELLOW
    for (const r of field) {
      paint(r.model, r.spec.color)
      r.paint = r.spec.color
    }
  }
  return { car, rivals, racers, truckBodies, driverHeads }
}

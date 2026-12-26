import * as THREE from 'three/webgpu'

// Every model the boot path loads. main() awaits the builders one at a time, so without this each
// download would start only after the previous builder finished. Fetching them all up front, into
// THREE.Cache, lets the downloads overlap; each module's own GLTFLoader then reads the bytes from the
// cache, or joins the request still in flight. A URL missing here still loads, just later.
const MODELS = [
  '/baja_truck.glb',
  '/models/driver_body.glb',
  '/models/driver_head_nico.glb',
  '/models/Classic%20Car_9.glb',
  '/models/Hatchback%20Car_15.glb',
  '/models/N%20Van_10.glb',
  '/models/Pick%20Up_11.glb',
  '/models/beach_kit.glb',
  '/models/billboard.glb',
  '/models/butterflies.glb',
  '/models/cacti.glb',
  '/models/canyon_boulder.glb',
  '/models/cliff_rocks.glb',
  '/models/cruise_ship.glb',
  '/models/dock_kit.glb',
  '/models/fence_kit.glb',
  '/models/fish.glb',
  '/models/fishing_boat2.glb',
  '/models/flag.glb',
  '/models/game_ready_free_inflatable_rings.glb',
  '/models/heli_pilot.glb',
  '/models/helicopter.glb',
  '/models/hen.glb',
  '/models/hot_air_balloon_low_poly.glb',
  '/models/jetski_red_low_poly_cel_shaded.glb',
  '/models/lighthouse.glb',
  '/models/low_poly_drone.glb',
  '/models/lowpoly_toon_characters_free_demo_animations.glb',
  '/models/palms.glb',
  '/models/plane.glb',
  '/models/plants.glb',
  '/models/power_line.glb',
  '/models/road_barrier.glb',
  '/models/road_cone.glb',
  '/models/rocks_small.glb',
  '/models/seagulls_animated.glb',
  '/models/start_arch.glb',
  '/models/stone_bridge.glb',
  '/models/tall_bridge.glb',
  '/models/stylized_food_truck.glb',
  '/models/tanku_rocks.glb',
  '/models/tv_van.glb',
  '/models/yacht.glb',
]

// The sky map is the first thing main() waits on, so it leads.
const FILES = ['/textures/hdri/kloppenheim_06_puresky_2k.hdr', ...MODELS]

export function preloadAssets(onProgress) {
  THREE.Cache.enabled = true
  const loader = new THREE.FileLoader().setResponseType('arraybuffer')
  let done = 0
  const step = () => onProgress?.(++done, FILES.length)
  // Errors are left to the module that loads the file for real; it reports them.
  for (const url of FILES) loader.load(url, step, undefined, step)
}

// Once the world is built the cached bytes are dead weight (~25 MB); later loads go to the network.
export function releasePreload() {
  THREE.Cache.clear()
  THREE.Cache.enabled = false
}

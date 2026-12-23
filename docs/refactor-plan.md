# How `main.js` and `track.js` are split

Split on 2026-12-19. `track.js` was 3,184 lines and `main.js` 2,513. The code was moved as it was: no
tuning, no clean-up. The original plan is in the git history of this file.

## `src/track/`

`src/track.js` only passes names on, so everything else keeps importing from it. Files are listed in
dependency order: each may import only from files above it.

| File | Holds | Lines |
|---|---|---|
| `math.js` | `clamp`, `lerp`, `smoothstep` and friends | 50 |
| `curves.js` | splines and arcs the lap is built from | 115 |
| `detours.js` | chicane, ocean drive, crossing, gorge and beach loop: ranges and splices | 159 |
| `centerline.js` | the finished line, `pointAtT`, `pointAtS` | 245 |
| `nearest.js` | grid search: `nearestOnTrack` | 139 |
| `profile.js` | road widths, rollers, jump, sections, gates | 97 |
| `landform.js` | hills, mesa, island outline | 86 |
| `seaRoads.js` | grading and soil of the ocean drive and beach loop | 155 |
| `lean.js` | how the road banks into its curves | 91 |
| `bridges.js` | where both bridges stand and their shape | 76 |
| `paddockGround.js` | finish frame and paddock lot | 146 |
| `rivers.js` | river beds and the gorge | 77 |
| `lake.js` | lake shore, bowl and banks | 139 |
| `villaGround.js` | villa terrace, beach and lane | 124 |
| `terrain.js` | `terrainHeight`, `onPavement`, `isOffLimits`, `WATER_LEVEL` | 247 |
| `racingLine.js` | turn curvature and wear | 71 |
| `surface.js` | ground tint, beach cover, layer weights | 174 |
| `groundMesh.js` | ground grid and collider | 298 |
| `asphalt.js` | asphalt shader helpers | 56 |
| `groundCover.js` | grass, gravel, forest patches, `groundColorAt` | 255 |
| `groundTextures.js` | the ground textures | 24 |
| `groundMaterial.js` | the terrain shader | 322 |
| `bridgeDeck.js` | the bridge deck shader | 97 |
| `startArch.js` | the start arch | 97 |
| `buildWorld.js` | puts it all in the scene | 199 |

## `src/game/` and `src/cameras/`

| File | Holds | Lines |
|---|---|---|
| `main.js` | startup order and `frame()` | 264 |
| `game/state.js` | what several parts both read and change: paused, cameras, auto-race, `hud`, `photo` | 30 |
| `game/input.js` | keys, gamepad, pointer lock, and `actions` (what keys call once the game is built) | 141 |
| `game/loading.js` | the loading text | 24 |
| `game/renderer.js` | renderer, sizing, inspector (F5) | 55 |
| `game/debugView.js` | wireframe and unlit (F4), stats (F) | 125 |
| `game/sky.js` | HDRI, fog, sun, `applyLook`, shadows | 175 |
| `game/props.js` | builds all scenery in order and moves it each frame | 160 |
| `game/trucks.js` | loads the trucks and makes `car`, the player's truck and its state | 78 |
| `game/truckVisuals.js` | truck pose between physics steps, dust, flames, engine sound, gauges | 107 |
| `game/contacts.js` | truck bumps, object hits, fence breaks | 101 |
| `game/rumble.js` | controller vibration: knocks from hits and landings, a light bed from nitro and ground | 125 |
| `game/hudMotion.js` | how driving moves the race HUD: turns, jumps, nitro, hits | 100 |
| `game/simulate.js` | one physics step, reset, flip and stuck checks | 254 |
| `game/sinking.js` | the truck in water: getting there past the reset line, how water holds it, splash or sink | 210 |
| `game/raceFlow.js` | start, restart, menu, HUD buttons, race readout | 149 |
| `cameras/spring.js` | `damp`, `dampFollow`, `smooth01` | 22 |
| `cameras/intro.js` | grid overview, countdown shots, hands the flight to `introFlight.js` | 212 |
| `cameras/introFlight.js` | the opening flight: the helicopter's line over the grid, and the camera that follows and lets him go | 113 |
| `cameras/menu.js` | slow aerial shots behind the start menu (`SHOTS`), one of them alongside the helicopter | 140 |
| `heliCamera.js` | the camera under the helicopter's nose, which tracks the player's truck and films the replay's helicopter shot | 85 |
| `cameras/chase.js` | high and close cameras, landing thump, mouse look | 290 |
| `cameras/crash.js` | slow-motion crash shot and what sets it off | 266 |
| `cameras/sink.js` | the sinking scene: slow motion, the lens going under, splash, water on the glass | 270 |
| `curiousFish.js` | the fish that gather round the truck in the sinking scene; models from `scripts/fish_blender.py` | 311 |
| `cameras/fps.js` | driver view, head bob, gaze on the truck ahead | 178 |
| `cameras/replay.js` | auto-race cuts, helicopter, drone and crowd shots | 190 |
| `cameras/views.js` | free camera and top-down | 110 |

## Keep in mind when editing

- **The order inside `frame()` is behaviour.** Each camera starts from where the one before it left the
  lens, and the shadows use the result.
- **The build order in `props.js` matters too.** Scattered props draw from random numbers in that order.
- **State has one owner.** `game/state.js` is only for what several parts change. The player's truck is `car`
  from `trucks.js`. Everything else stays private to its file.
- **Kick the chase camera with `chase.kick()`**, don't touch its springs.
- **Lake and villa ground don't import `terrain.js`.** It calls them, so they get `heightFrom` handed to
  them. Importing it would be a loop that crashes while loading.

## Checks

- `node scripts/world-hash.mjs save <file>` before a change that shouldn't alter the world, then
  `node scripts/world-hash.mjs check <file>` after. The match is exact. Shaders aren't covered.
- `node scripts/crash.test.mjs` after a change to `crashBounce.js` (the player thrown back off solid things), and
  `node scripts/barrier.test.mjs --player`
- `node scripts/ai.test.mjs`, `node scripts/vehicle.test.mjs`, `node scripts/barrier.test.mjs`, `npx vite build`

## Left as they were

- `main.js` still has a leftover debug camera override (`__reflCam`) that also ships in builds.
- The crowd replay camera is switched off in `REPLAY_CAMS`, but its code is still in `cameras/replay.js`.

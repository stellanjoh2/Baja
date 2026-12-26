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
| `terrain.js` | `terrainHeight`, `onPavement`, `isOffLimits`, `WATER_LEVEL` | 275 |
| `racingLine.js` | turn curvature and wear | 71 |
| `surface.js` | ground tint, beach cover, layer weights | 174 |
| `groundMesh.js` | ground grid and collider | 330 |
| `deeps.js` | the depth of the open sea floor (`SEABED_Y`), and the deeper stretches where trucks go in | 80 |
| `asphalt.js` | asphalt shader helpers | 56 |
| `groundCover.js` | grass, gravel, forest patches, `groundColorAt` | 255 |
| `groundTextures.js` | the ground textures | 24 |
| `cliffWalls.js` | banks beside the road made sheer: the headland's lagoon side and the one below the church | 78 |
| `cliffCut.js` | makes all other cliffs steeper below their brinks; used by `terrain.js` | 197 |
| `cliffMap.js` | finds the cliffs: tall steep banks out of a truck's reach | 92 |
| `cliffRock.js` | the cliff rock (the ground's `desert` texture) and its on/off switch; `src/cliffs.js` stands ledges, blocks and outcrops in it, `src/cliffEdge.js` lays the rock edge along the brinks | 143 |
| `rockStrip.js` | chipped rock surfaces through rows of points | 34 |
| `hairpinStep.js` | the rock step between the legs of the last hairpin: level road above, a face down to the lower one | 122 |
| `hairpinWall.js` | holds trucks off that face; `scripts/hairpin-wall.test.mjs` drives at it | 73 |
| `bridgeBanks.js` | level ground and rock faces at the corners of both bridges | 50 |
| `groundMaterial.js` | the terrain shader | 374 |
| `bridgeDeck.js` | the bridge deck shader | 97 |
| `startArch.js` | the start arch | 97 |
| `buildWorld.js` | puts it all in the scene | 273 |

## `src/game/` and `src/cameras/`

| File | Holds | Lines |
|---|---|---|
| `main.js` | startup order and `frame()` | 264 |
| `driveLog.js` | dev server only, off unless `RECORD_RACES` is true: records solo races into `recordings/` (saved by `scripts/vite-drive-log.js`, read by `scripts/drive_log.mjs`) | 170 |
| `ultraLine.js` | the line ULTRA-PRO's rivals drive, made by `scripts/ultra_line.mjs` from `recordings/` | 8 |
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
| `ownStretch.js` (in `src/`) | which stretch of the lap a truck is on, and when it counts as lost on another one; player and rivals | 85 |
| `game/simulate.js` | one physics step, reset, flip and stuck checks | 254 |
| `game/sinking.js` | the truck in water: getting there past the reset line, how water holds it, splash or sink | 210 |
| `game/damage.js` | the damage rules: what hits cost, smoke, fire, out. No physics or drawing | 110 |
| `game/truckLife.js` | health, fire, pit stops and elimination for every truck: the one place that joins the rules, the pits, the crew, the fire and the camera | 401 |
| `game/raceFlow.js` | start, restart, menu, HUD buttons, race readout | 149 |
| `game/spectate.js` | watching the others after the player's truck blew up: which truck, places, when it is over | 125 |
| `cameras/spring.js` | `damp`, `dampFollow`, `smooth01` | 22 |
| `cameras/intro.js` | hands the flight to `introFlight.js`, then the glide from the grid into the player's own camera | 154 |
| `cameras/introFlight.js` | the opening flight: the helicopter's line over the grid, and the camera that follows and lets him go | 153 |
| `cameras/introLens.js` | the cut in the middle of that flight: him with the camera under his nose waking up, close on it looking around, then the view through its lens | 181 |
| `cameras/menu.js` | slow aerial shots behind the start menu (`SHOTS`), one of them alongside the helicopter | 140 |
| `heliCamera.js` | the camera under the helicopter's nose, which tracks the player's truck and films the replay's helicopter shot | 85 |
| `heliPilot.js` | the helicopter's pilot: the game's character in red with a headset, his head following the truck he films | 94 |
| `cameras/chase.js` | high and close cameras, landing thump, mouse look | 290 |
| `cameras/crash.js` | slow-motion crash shot and what sets it off | 266 |
| `cameras/sink.js` | the sinking scene: slow motion, the lens going under, splash, water on the glass | 270 |
| `cameras/drama.js` | the pit stop shots, and the gimbal swing round the exploded truck | 173 |
| `cameras/victory.js` | after the finish: slow-motion photo finish, then cuts between the truck, the helicopter and the island (`SHOTS`) | 291 |
| `skidmarks.js` | the marks tires leave while braking or drifting, black on asphalt and brown on dirt: one draw, faded by the shader. `scripts/skidmarks.test.mjs` checks they stay on the ground | 333 |
| `churchHens.js`, `hens.js`, `henSound.js` | three flocks of hens on the road round the church: where they are, how they peck, panic and fly off in feathers, and their sounds. Model from `scripts/hen_blender.py`, which thins the two Meshy hens (wings folded, wings open) and puts them on one skeleton; `scripts/hens.test.mjs` checks no truck ever touches one | 604 |
| `beachBall.js` | the three giant beach balls on the yacht beach (s 208 to 250; places and colors in `BALLS`): trucks boot them about, they bounce off the world and each other, bowl over people and cacti (`strike()` in `crowd.js` and `looseCacti.js`), scare the hens and come back out of the sea. They never push a truck. `hits` counts the player's hits for the drivers' talk. `scripts/beach-ball.test.mjs` | 377 |
| `curiousFish.js` | the fish that gather round the truck in the sinking scene; models from `scripts/fish_blender.py` | 311 |
| `cameras/fps.js` | driver view, head bob, gaze on the truck ahead | 178 |
| `cameras/replay.js` | auto-race cuts, helicopter, drone and crowd shots | 190 |
| `cameras/views.js` | free camera and top-down | 110 |

## `src/pit/` and `src/fire/`

Damage, pit stops and explosions. `simulate.js` and `contacts.js` only report hits to `game/truckLife.js` and ask it
who holds a truck. Nothing else decides about health. Tests: `scripts/damage.test.mjs`, `scripts/pit.test.mjs`, `scripts/crew.test.mjs`.

| File | What | Lines |
| --- | --- | --- |
| `pit/bays.js` | where the four tents and the boxes in front of them are, and the lanes in and out | 86 |
| `pit/pitStop.js` | takes one truck through a stop on its own wheels: into its box, held there, driven off | 122 |
| `pit/laneDriver.js` | drives a rival from the road to its box and back | 99 |
| `pit/crew.js` | the four mechanics of a bay: out with the new wheels, one wheel change each, and home. Hides the truck's own wheel while it is off | 319 |
| `pit/crewMoves.js` | how they move: the poses and times of the wheel change, waiting and cheering | 166 |
| `pit/kit.js` | draws the wheel guns and loose wheels | 57 |
| `pit/nitro.js` | the nitro: the glowing liquid in the pumps' glass, and the clear hose with pulses running through it | 201 |
| `pit/dressing.js` | workbenches, tire stacks (the truck's own wheel, instanced) and tools around the tents, and the boxes trucks bump into | 244 |
| `bodyPose.js` | poses a crowd character by hands, feet and hips; `crowd.js` bakes the result as clips | 101 |
| `pit/guns.js` | when each wheel gun runs, for the sound, sparks and crew | 22 |
| `wheelGunSound.js` | the procedural wheel guns | 168 |
| `exhaustLights.js` | the light behind each truck, cyan on nitro and orange when the exhaust pops, part of the sky light (`seaLight.js`) | 77 |
| `nitroEarned.js` | what a clean landing, a drift and a pass pay, for every truck, and the note each leaves when it is paid | 35 |
| `nitroWave.js` | what a truck that earned nitro looks like: the pits' line of light over its body, then ribbons and glitter off the back. Two draws, none while idle | 289 |
| `vfxPanel.js` | the VFX tab of the dev panel (P): a button per effect. New effects get one here | 115 |
| `groundSound.js` | procedural tire sound on sand, gravel and grass, by the ground under each wheel. Listen at `/sounds.html` | 324 |
| `uiSound.js`, `uiSoundMap.js` | every interface sound, from one file packed by `scripts/ui_sounds.py` | 116 |
| `impactSound.js`, `impactSoundMap.js` | which metal hits a crash makes and how loud, from one file packed by `scripts/impact_sounds.py`. Hear them with the two HIT SOUND buttons in the VFX tab | 75 |
| `yachtHorn.js`, `beachSoundMap.js` | the two yachts blow their horns as the player comes past, once each a lap (`scripts/yacht-horn.test.mjs`). Horns and beach ball bloops are one file packed by `scripts/beach_sounds.py`, played by `horn()` and `ballHit()` in `juice.js`; hear them with BALL HIT SOUND and YACHT HORN in the VFX tab | 48 |
| `gimbalSound.js` | the gimbal motor, lens motor and focus beeps of the camera under the helicopter's nose, in the intro. Listen at `/sounds.html` | 86 |
| `motorPreview.js` | dev only: the camera motors on `/sounds.html` | 40 |
| `sunkSound.js` | procedural drowned engine and tire wash, while the pedals are used in the sinking scene | 91 |
| `pit/marker.js` | the arrows in team color that show the player the way in, once it turns in or burns | 132 |
| `fire/index.js` | what the game asks for: engine smoke and fire, extinguisher, wheel guns, explosion | 168 |
| `fire/flight.js` | particles the graphics card flies by itself | 95 |
| `fire/blobs.js` | the cartoon flames and fireball | 73 |
| `fire/foam.js` | the extinguisher's foam: lumps on the hood and flecks | 41 |
| `fire/puffs.js` | smoke, glow and sparks | 105 |
| `fire/groundBurst.js` | the burning star, the shock wave, the swirl ring and the light on the ground | 157 |
| `blastWave.js` | the shockwave: how far and how hard an explosion throws people, cones, cacti, fences, start barriers and trucks (`WAVE`). `scripts/blast.test.mjs` | 50 |
| `looseWheels.js` | the four wheels of a truck that blew up: they pop off, bounce, squash, roll and fall over. `scripts/wheels.test.mjs` | 285 |
| `tireSquash.js` | the drawn rubber of a driving truck's tires: flat on landings, leaning under braking. `scripts/tire-squash.test.mjs` | 102 |
| `blastLight.js` | the light an explosion throws on everything lit, carried by the sky light in `seaLight.js` | 60 |
| `scripts/truck-parts.test.mjs` | builds trucks from the real model and checks that `truck.js` leaves no object on them that nobody uses | 49 |
| `stillScenery.js` | scenery that never moves, frozen and skipped a whole stretch of the map at a time. A new prop that stands still goes in `STILL`; one that code moves must stay out (`__baja.still.moved()` lists mistakes) | 159 |
| `physicsUpkeep.js` | switches off a walk through every body that Rapier does after each step for soft bodies, which the game has none of | 12 |
| `skyMap.js` | the sky picture in a lighter format, and a half-size copy for the light | 77 |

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

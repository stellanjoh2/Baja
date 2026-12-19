# Refactor plan: `track.js` and `main.js`

Written 2026-12-19 against commit `07c77f9`. Line numbers refer to that commit.

**Goal:** split the two largest files into focused ones, mostly 50–300 lines each, with no change to
how the game looks, drives or sounds.

| File | Now | After |
|---|---|---|
| `src/track.js` | 3,184 lines | about 20 lines of re-exports, plus 19 files in `src/track/` |
| `src/main.js` | 2,513 lines | about 200 lines of startup and frame order, plus 16 files in `src/game/` and `src/cameras/` |

## Rules

1. **Move, don't improve.** No tuning, renaming or clean-up in the same commit as a move. Comments move
   with their code.
2. **One step, one commit.** Each step leaves the game playable, so any step can be undone alone.
3. **`track.js` comes first.** It can be checked automatically. `main.js` mostly needs eyes on the game.
4. **No feature work in these two files during a step.** Parallel edits here would conflict badly.

## Step 0: safety net

Add `scripts/world-hash.mjs`. `track.js` already runs in plain Node (`ai.test.mjs` imports it), so the
script can fingerprint the world and compare it with a saved baseline:

- `terrainHeight`, `onPavement`, `isOffLimits`, `roadDistance`, `pastReach`, `nearestOnTrack`,
  `grassCover` and `groundColorAt` on a grid across the island
- every array from `groundGrid()`
- `CENTERLINE`, `GATES`, `START_POINTS`, `WATER_LEVEL`, `TRACK_LENGTH`, `JUMP_S`, `BRIDGE_S`, `GORGE_S`
- `firstTurnRockSpots()`, `gridPose(0..3)`
- the list of exported names

The baseline must match **exactly**, with no tolerance. Limits: in Node there is no `Image`, so the
texture-driven part of ground colour isn't covered, and neither are the shaders. Those need a look in the game.

**Check after every step:** `world-hash`, `ai.test`, `vehicle.test` and `vite build`, run in parallel, then
load the game and confirm there are no console errors.

## Part 1: `track.js` → `src/track/`

`track.js` stays as a file of re-exports, so the 35 files in `src/` that import it, `ai.test.mjs` and
the placement-auditor need no edits.

Files are listed in dependency order. Each may import only from files above it.

| New file | Holds | From lines | Approx. size |
|---|---|---|---|
| `math.js` | `clamp`, `smoothstep`, `softBank`, `lerp`, `lerpT`, `unit2`, `band`, `hump` | 38–71, 705–714 | 45 |
| `curves.js` | `basePoint`, splines, `arcPoints`, `respline`, `smoothLap`, `lapLength` | parts of 72–357 | 130 |
| `detours.js` | chicane, coast, crossing, gorge and bay: ranges and splices | 134–339 | 180 |
| `centerline.js` | `buildLine`, `line`, `LENGTH`, `pointAtT`, `pointAtS`, `chicaneContest` | 151–165, 358–567 | 220 |
| `nearest.js` | grid search: `closest` (exported as `nearestOnTrack`) | 568–704 | 140 |
| `profile.js` | road widths, rollers, jump, `SECTIONS`, `sectionAt`, gates, turn curvature | 715–888 | 160 |
| `landform.js` | hills, mesa, country, island outline | 889–972 | 85 |
| `seaRoads.js` | ocean drive and beach loop grading, shore and park soil | 973–1134 | 160 |
| `bridges.js` | both bridges' placement and constants, `bridgeOf`, `bridgeAlong`, `bridgeMouth` | 1135–1175, 1225–1258 | 85 |
| `paddockGround.js` | finish frame, paddock lot, entry and exit, `paveInside` | 1176–1180, 1259–1391 | 140 |
| `rivers.js` | `riverFloor`, `gorgeFloor`, `gorgeCut` | 1392–1459 | 70 |
| `lake.js` | lake shore, bowl and banks | 1554–1692 | 140 |
| `villaGround.js` | villa terrace, beach and lane | 1693–1806 | 115 |
| `terrain.js` | `heightFrom`, `terrainHeight`, `onPavement`, `isOffLimits`, `WATER_LEVEL`, `gridPose`, `START_POINTS` | 1460–1553, 1807–1894 | 185 |
| `surface.js` | ground tint, shore distance, beach cover, `groundLayers`, `turnWear` | 790–802, 1895–2045 | 165 |
| `groundMesh.js` | ground grid, collider, `groundFace` | 2046–2330 | 285 |
| `groundCover.js` | gravel, wear and grass specs, forest patches, `grassCover`, `groundColorAt` | 2331–2572 | 240 |
| `groundMaterial.js` | asphalt shader helpers, terrain and bridge deck materials | 1182–1224, 2573–2921 | 390 |
| `buildWorld.js` | start arch, first-turn rocks, bridge colliders, `buildWorld` | 2922–3184 | 265 |

`groundMaterial.js` is the one file over 300 lines. If that's awkward, split the deck material out.

### Traps in `track.js`

- **The lake and villa lane call back into `heightFrom`** (lines 1671 and 1756), which itself calls them.
  As separate files that is an import loop, and `WATER_LEVEL` is calculated while the files load (line 1864),
  so a bad load order would crash. Pass `heightFrom` into them as an argument instead of importing it.
- **`skipLake` is set by the lake and read by `heightFrom`.** An imported variable can't be reassigned from
  another file. Move the check inside `centerLake`, next to the flag.
- **`forestList` is replaced by `setForestPatches`.** Keep it, its writer and its readers in `groundCover.js`.
- **Load order matters for `ROLLER_S`, `START_H`, `BRIDGE_H`, `gorgePt` and `WATER_LEVEL`.** The "only import
  from above" rule protects these.
- **`closest` keeps its scratch variables private.** Move lines 568–704 as one block; it is called constantly.

### Steps

1. `math`, `curves`, `detours`, `centerline`, `nearest`
2. `profile`, `landform`, `seaRoads`, `bridges`, `paddockGround`, `rivers`
3. `lake`, `villaGround`, `terrain` (the riskiest step, because of the loop above)
4. `surface`, `groundMesh`, `groundCover`
5. `groundMaterial`, `buildWorld`, then reduce `track.js` to re-exports. Look at the road, shore, grass and
   both bridge decks in the game.

## Part 2: `main.js` → `src/game/` and `src/cameras/`

The real problem here isn't length. The `main()` function is about 2,000 lines, and everything inside it
shares the same local variables. So the state has to get clear owners before the code can move.

**Shared state:** one object in `game/state.js` holds only what several parts change: `paused`, `placeMode`,
`autoRace`, `playCam`, `replayCam`, `replayCamT`, `cameraSnap`, `cameraHigh`. Everything else belongs to
the file that uses it.

**Shape:** each part is a `createX(...)` function returning its methods, as `juice.js`, `drone.js` and
`helicopter.js` already do.

| New file | Holds | From lines | Approx. size |
|---|---|---|---|
| `game/state.js` | the shared state above, `setPaused` | 56–62, 128–148 | 40 |
| `game/input.js` | held keys, key shortcuts, pointer lock, `readInput` | 154–232, 433–476 | 140 |
| `game/renderer.js` | renderer, sizing, inspector (F5) | 497–547 | 70 |
| `game/debugView.js` | wireframe (F4), stats (F) | 551–618 | 80 |
| `game/sky.js` | HDRI, fog, sun, `applyLook`, shadows following the camera | 241–259, 619–732, 2420–2437 | 180 |
| `game/props.js` | builds the scenery and updates it each frame | 739–781, 1858–1893 | 110 |
| `game/player.js` | truck body, nitro, landing, respawn, stuck checks, `simulate` | 783–842, 944–1000, 1120–1277, 1562–1582 | 330 |
| `game/contacts.js` | truck bumps, object hits, fence breaks | 1279–1359 | 90 |
| `game/raceFlow.js` | start, restart, menu, HUD buttons and race readout | 843–943, 2439–2475 | 150 |
| `cameras/spring.js` | `damp`, `dampFollow`, `smooth01`, roll-and-look helper | 275–298 | 45 |
| `cameras/intro.js` | villa flight, grid overview, countdown shots | 299–432, 2085–2165 | 220 |
| `cameras/chase.js` | high and close cameras, landing thump, mouse look | 1008–1048, 1304–1321, 1907–2084 | 270 |
| `cameras/crash.js` | slow-motion crash shot and its trigger | 97–127, 1361–1549 | 220 |
| `cameras/fps.js` | driver view, head bob, gaze on the truck ahead | 75–93, 1591–1652, 2219–2260, 2340–2375 | 190 |
| `cameras/replay.js` | auto-race cuts, helicopter, drone and crowd shots | 63–74, 1653–1720, 2187–2215, 2268–2338 | 210 |
| `cameras/views.js` | top-down and free camera | 1049–1056, 1901–1917, 2376–2410 | 80 |

`main.js` keeps the startup order, the loading text, and a `frame()` that reads as a list of calls.
Ranges in this table are approximate, since some blocks are interleaved.

### Traps in `main.js`

- **The order inside `frame()` is behaviour.** The crash camera starts from whatever the live camera just
  did, and shadows use the result. Keep the order: physics → truck visuals → effects → chase, intro or free
  camera → replay, fps or top → crash → photo visibility → shadows → HUD → render.
- **Shared scratch vectors** (`tmpA`, `tmpB`, `up`, `look`) are reused everywhere. Give each file its own, but
  first check whether a block reads a value left by the previous one. `up` and `look` are the likely cases.
- **`cameraSnap` is set in five places and cleared by the chase camera.** Keep it in shared state.
- **Landings, bumps and fence breaks all kick the chase camera.** They should call `chase.kick()`, not touch
  its springs.
- **Callbacks registered before `main()` is ready** (`armFreeCam`, `startFromMenu`, `toggleStats` and others)
  exist because the key listeners are added first. Keep keys harmless while loading.

### Steps

1. `cameras/spring.js`, `game/state.js`, `game/input.js`
2. `game/renderer.js`, `game/debugView.js`, `game/sky.js`, `game/props.js`
3. `cameras/intro.js`, `cameras/crash.js`
4. `cameras/chase.js`, `cameras/fps.js`, `cameras/replay.js`, `cameras/views.js`
5. `game/contacts.js`, `game/player.js`, `game/raceFlow.js`, then tidy `frame()`

### What to try in the game after each `main.js` step

- [ ] Intro flight, skip with W, countdown, GO
- [ ] All four cameras with C, mouse look, a big jump landing
- [ ] Hit a truck, a fence and a crowd (slow-motion crash shot)
- [ ] Reset, flip, get stuck, drive out of bounds
- [ ] Pause, restart, back to menu, full race to the finish card
- [ ] Auto-race through helicopter, drone and fps cuts
- [ ] Photo mode (P), free camera (F3), wireframe (F4), stats (F), move tool (M)

## Found along the way, not part of this refactor

- `main.js:2476` has a leftover debug camera override (`__reflCam`) that also ships in production builds.
- The crowd replay camera is switched off in `REPLAY_CAMS`, but its code (about 100 lines) is still there.
  The plan moves it unchanged. Deleting it is a separate decision.

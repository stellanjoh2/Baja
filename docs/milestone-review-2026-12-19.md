# Milestone review, 2026-12-19

Review only: no game files were changed. Covers commit ec2a0a3, whose source files match what was tested.

**Overall: 7.8 / 10** (average of the two area scores). Base tests: 6 of 6 pass.

## Base tests

| Check | Result |
|---|---|
| Truck physics (`vehicle.test.mjs`) | Pass, 23 scenarios |
| Rival race (`ai.test.mjs`, seeds 1-4) | Pass: no respawns, no player hits, 0-3 rival bumps per truck, finishes 258-273 s |
| Suspension (`sway.mjs`) | Pass: no clips, tightest gap 1.9 cm (brake in turn) |
| World generation (`world-hash.mjs`) | Pass: two runs identical. No older baseline to compare with |
| Production build | Pass. Not run in a browser |
| Syntax, all source files | Pass |

## Scores (the reviewing agents' judgement)

| Performance: 7.4 | | Art: 8.1 | |
|---|---|---|---|
| Frame time | 8 | Placement | 7.5 |
| Draw calls and geometry | 7.5 | Ground contact and water | 8 |
| Memory | 7 | Materials and textures | 8.5 |
| Game logic and leaks | 8.5 | Visual consistency | 8.5 |
| Load size | 6 | | |

## Frame time (1920x1080, target 16.7 ms)

CPU plus GPU, one frame at a time, browser pane hidden, OBS and a macOS storage scan running.
Not confirmed as on-screen fps.

| Spot | Typical (run 1 / run 2) | Frames over 16.7 ms |
|---|---|---|
| s 3, start line | 15.2 / 15.0 | 12 of 140 / 2 of 138 |
| s 203, east bay dock | 13.1 / 12.9 | 1 / 0 of 166 |
| s 345, before the worst spot | 12.6 / 11.5 | 35 / 30 of 200 |
| s 714, light spot | 11.3 / 11.2 | 1 of 166 / 1 of 165 |
| s 1307, last stretch | 15.8 / 15.8 | 63 / 53 of 200 |

Slowest frames on the two heavy stretches: 22-25 ms, cause unknown. One 784 ms stall at s 1307 was put down to outside interference.
Draw calls average 394 (worst 536 at s 358; earlier ~430). Triangles average 3.03M. No leaks over a 3-lap race and 5 restarts.

## Fix first

1. **Near-invisible solid boxes in the first turn**, (99.0, -83.6) and (124.2, -66.8). Colliders stand 2.0 and 1.7 m
   above ground; the drawn rocks only 0.2-0.4 m. Fix: mark rocks 6 and 9 `hidden` in `src/track/buildWorld.js`, as rock 5 is.
   Collider size rechecked; nobody has driven a truck into them.
2. **Plane flies through balloons.** In a 700 s simulation: balloon 8 hit 12 times, balloon 2 four times, balloon 0 once.
   Balloon 0 also drifts through the first-turn billboard, palms and a power line (computed, not seen).
   Fix: move or raise them in `src/balloons.js`.
3. **Shader warm-up targets the wrong pass**, `src/main.js:257`. 102 shader pipelines get built in the first visible frame,
   and 87 MB of graphics memory is never used. A trial in the page cut that to 59 pipelines and 415 to 328 MB.
   Fix: compile through the scene pass in `src/grade.js`.
4. **Drive-through palm on the beach loop**, (-168.5, -97.5), inside the reset line with no collider. `BAY_PALMS`, `src/flora.js`.
5. **Hole in the seabed beside the ocean drive**, s 675-775. Cause looks like the 36 m cut-off in `src/track/groundMesh.js:30`.
6. **Debug leftovers that ship:** `src/main.js:230` and `src/water.js:149`.

## Next

- 34 MB of unused files in `public/` (61 files). Makes the upload bigger, not the player's download. Grep each name first;
  the old `.jpg` files feed `compress_textures.py`.
- Rapier is 4.1 MB of the 5.8 MB script, stored as text. A separate `.wasm` saves about 0.44 MB zipped.
- Trucks use 29 draws each. Merging flat-colour parts could save about 40-50 draws with four in view.
- Two copies of the depth buffer, 25 MB each. Test the shoreline if they are merged.
- Small gaps: ocean drive water barriers up to 0.5 m off the ground at the outer edge, sunbed 8 about 0.2-0.4 m.
- Wires pass 0.3-0.7 m from palm crowns in four places.
- Gravel texture statistics in `src/track/groundCover.js:31,44` are out of date.

## Your call

- Food truck 1.75 m from the road edge, about 25 m before the jump (s 899): drama or too tight?
- Food truck print turns blotchy at 256 px. Exempt it, like the start arch?
- Flat boathouse walls beside textured villas.

## Not tested

On-screen fps, driving by hand, audio, the production build in a browser, WebGL2 fallback, load time over a network,
and the helicopter and drone paths against scenery.

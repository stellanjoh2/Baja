# BOUNCE CLUB™: game bible

**Draft 2, 19 Dec 2026. For review by the creative director.**

This is the game bible: what the game is, how it plays and how it looks. How the team works is in
`docs/studio/studio-bible.md`. This document doesn't repeat that one.

### How to read this draft

Every section says how sure it is:

- **[Built]**: in the game today. The numbers come from the code as of commit `ec2a0a3`.
- **[Proposed]**: a suggestion for you to accept, change or cut. Nothing here has been built.
- **[Decided]**: settled by you since the first draft.
- **[Open]**: a question only you can answer. They are all listed again in section 17.

Where code and this document disagree, the code wins until you decide otherwise.

---

## 1. The game in one breath

**[Built]** A short, loud, sunny arcade race for four Baja trucks round a coastal island in Baja California. You
start last on the grid and have three laps to beat three rivals through canyons, over a mesa, along the sea, across
a gorge on a tall bridge and back to a crowd waiting at the finish. It runs in the browser.

**[Proposed] Pitch:** *"A summer Sunday off-road race on the Baja coast: heavy trucks, soft suspension, big air,
and a crowd that gets far too close to the road."*

**[Decided] Name: BOUNCE CLUB™.** Always in capitals, in every doc: BOUNCE CLUB, never "Bounce Club". The ™ goes
on titles and the first mention in a document. Baja stays the name of the place, and "Baja truck" the kind of truck.

**[Built, out of date]** The code still says *Mad Cup*: the page title, the package name and the best-lap save key.
The repository is called *Baja*.

---

## 2. Pillars

These come straight from the studio mantras, turned into promises to the player.

1. **The truck is the toy. [Built]** Driving feels fluid, bouncy and smooth: a heavy truck on soft suspension that
   sways, squats, lands and slides, and is always under control. Everything else in the game is there to give the
   truck something to do. Today's feel is the baseline, and nothing may make it worse.
2. **A postcard at full speed. [Built]** A warm, colorful, stylized coast with something to look at wherever the
   player looks. Detail goes where the eye goes.
3. **Every second has a reaction. [Built]** Dust, gravel, flames, landing thumps, cheering crowds, breaking
   fences, a slow-motion shot when it all goes wrong. The world notices the truck.
4. **Instant and smooth. [Built]** It opens in a browser tab, loads in seconds and aims for 60 fps. The player
   never sees the engineering.
5. **[Proposed] Short and replayable.** A race takes a few minutes. Restarting is one button. Getting better is the
   reward: a cleaner line, a longer drift, a better lap.

---

## 3. Audience and platform

- **[Built] Platform:** desktop browser. Three.js on WebGPU (with TSL node materials), Rapier physics, built with Vite.
- **[Built] Input:** keyboard, gamepad, mouse look (section 6).
- **[Proposed] Audience:** people who like arcade racers and driving toys, who will play a few races in a break and
  come back for a better time. No racing-game experience needed to finish; plenty of depth to go faster.
- **[Proposed] Session:** 3 to 10 minutes. One race, maybe a restart, maybe a photo.
- **[Open]** Should phones and tablets be a target? They have touch controls (§6), but the 60 fps goal assumes a
  desktop GPU.

---

## 4. Setting and tone

**[Built] The place.** A fictional island on a sunny Baja California coast. Desert scrub, cacti and boulders inland;
palms and grass near water; sand, a dock and a lighthouse on the shore. A small town lives around the race: villas on
a terrace, a neighbourhood, a beachfront, an old mission church with tile roofs, power lines heading west.

**[Built] The event.** A race weekend. A start arch, a paddock, a food truck, a TV broadcast van, billboards showing a
promo video, flags, a TV helicopter following the leaders, a drone, a plane circling, hot-air balloons, yachts and
fishing boats offshore, jetskis, seagulls. On the ocean drive waves break up the rock wall beside the road and a
jetski waits by the dock, then races the player along the water on their left (`src/surf.js`, `src/oceanRun.js`). The
beaches by the dock and round the beach loop have surf too; add a stretch to `SHORES` for more. Spectators stand along the road, cheer the trucks past and gather at the
finish.

**[Built] Time of day.** Warm afternoon sun (elevation 33°), orange bounce light from the sand, a turquoise sea, a
light haze in the distance.

**[Proposed] Tone.** Sunny, cheeky and a bit reckless, never mean. A summer festival with trucks. Nobody gets hurt:
spectators knocked over are cartoon tumbles, and they're back on their feet for the next lap.

**[Open] The crowd.** Trucks can knock spectators flying today, and ten of them in about a second sets off the slow
motion crash camera. That is a big part of the game's personality, and also its biggest tone risk. Options:

- **A. Keep it as is (recommended):** slapstick tumbles, no injury shown, crowd "ouch" sounds, people get up.
- B. Make the crowd dive out of the way, so hits are rarer and the slow motion is about near misses.
- C. Fence the crowd off fully and use the crash camera for truck crashes only.

---

## 5. The truck

### 5.1 How it drives [Built]

- A heavy Baja truck: 2,720 kg, four-wheel suspension with a lot of travel, body roll, dive under braking and
  squat under power. The suspension sways as much as it can without a tire ever clipping the body.
- **Steering** gets less sharp as speed rises, so the truck is twitchy in a hairpin and calm on a straight.
  A person's truck bites harder while steering than the rivals' do, for a tighter line at speed. It has more engine
  off the boost and more drive grip uphill too, to make up for how much more it squats and sways.
- **Grip** changes with the ground: the dirt road, asphalt near the finish, loose sand, scrubby desert off the road
  (which costs time on purpose), grass, shallow water.
- **Power drift:** a handbrake tap plus throttle starts a slide and holds it. Steering picks the line: full is
  tight, easing off opens it up. Short corrections don't end it.
- **Jumps:** in the air the player can pitch and roll the truck a little to line up the landing. Landings are
  heavy and settle the truck instead of bouncing it over.
- **Nitro:** one tank, shown on the HUD. Full burns in 3 s and refills in 10 s, starting 0.8 s after letting go. It
  needs 20% in the tank to start. A full tank at every race start. Holding a power drift for more than a second
  fills it faster, up to half a tank a drift, but not while burning. A long, clean one round a bend is called
  POWERSLIDE! and fills the whole tank. Ruin one with a crash, a spin or by leaving the road and it says
  POWERSLIDE FAILED. The nitro bar shows it coming: a gold part grows while you slide, and blinks red if you lose it.
- **Collisions:** trucks bump each other, smash fence planks loose and knock over cones and spectators. Walls,
  bridge parapets, boulders and buildings are solid.
- **Recovery:** the player can reset at any time. A truck that's flipped, stuck or fallen off the world is put back
  on the road automatically. Run past the edge of the drivable ground and there are 2.5 s to steer back, up to 8 m
  out; further than that, or down a drop, it is put back at once. Landing on another part of the lap, ahead or behind,
  or on a bank below the road that can't be climbed, puts it back where it left after 1 s (`src/ownStretch.js`, tested by
  `scripts/out-of-bounds.test.mjs`). The rivals follow the same rule.

### 5.2 The player's truck [Built]

Painted **yellow**. Yellow means *you*: in the world, on the HUD and the minimap. Nothing else in the world uses
strong yellow.

### 5.3 [Proposed] What a "good driver" looks like

To guide tuning and track design, a good lap should include:

- one or two held drifts through the hairpins,
- a clean jump onto the tall bridge,
- nitro saved for the long straights and the run out of the gorge,
- the rollers taken with rhythm, floating over the crests instead of crashing into them.

### 5.4 [Open] Truck variety

Today all four trucks are the same model with the same handling. Do you want:

- **A. One truck, many liveries (recommended for now):** the same feel for everyone, colour and number as identity.
- B. Two or three classes with different handling (a light buggy, a trophy truck, a heavy pickup).
- C. Upgrades between races.

---

## 6. Controls [Built]

| Action | Keyboard | Gamepad | Touch, sideways | Touch, upright |
|---|---|---|---|---|
| Throttle | W | Right trigger | GAS | Hold a thumb down |
| Brake / reverse | S | Left trigger | BRAKE | Pull down |
| Steer | A / D, ← / → | Left stick | Stick under the left thumb | Slide |
| Handbrake (drift) | Space | X / Square | DRIFT | (none) |
| Nitro | Shift | A / Cross, or right bumper | NITRO (drives too) | Flick up: 1 s |
| Pitch in the air | W / S | Left stick up / down | GAS / BRAKE | Hold / pull down |
| Reset truck | R | View / Create | Pause, RESET CAR | The same |
| Change camera | C | Y / Triangle | CAM | Settings, Camera |
| Next song on the radio | Q | D-pad left | Settings, Sound | The same |
| Look around | Mouse (click to capture) | (none yet) | Drag the picture | The same, above the thumb |
| Pause | Esc | Start | II | II |
| Hide HUD | H | (none yet) | Settings, HUD | The same |
| Photo mode | P | (none yet) | (none) | (none) |
| Menus | Mouse, Tab | D-pad or stick, A press, B back, bumpers change tab | Tap | Tap |

Any driving key on the menu starts a race. Space or W, A / Cross on a gamepad, or tapping GAS, skips the intro flight; on an upright phone a tap
anywhere does. Touch controls show on touch screens (or always or never, in the settings), with the HUD moved around them. Held
upright, one thumb anywhere low on the screen does it all: see docs/ui-guide.md.

**[Built] Settings** (main menu and pause): video (resolution, shadows, brightness, colour), every screen effect
on or off, sound and five volume levels, the HUD (on or off, size, km/h or mph, each part on its own) and the
camera (starting view, field of view, shake, crash slow-motion, intro flight). Saved in the browser.
See docs/ui-guide.md, section 6a.

**[Built] Vibration** on a gamepad, while driving with it: hits, landings, nose slams, barrier scrapes, nitro, loose
ground and slides. Strength in the settings (HUD tab). `src/game/rumble.js`.

**[Proposed]** The right stick for looking around on the gamepad.

Developer keys (F, F3, F4, F5, M and the tuning panel) are tools for the team, not part of the game.

---

## 7. The race

### 7.1 Format [Built]

- **4 trucks:** the player and three rivals. **The player starts last** (slot 4), so the race is a chase.
- **3 laps.** A lap is about **1,425 m**.
- **7 gates** in order: Start/Finish, CP1 to CP6. A lap only counts through all of them, so a short cut costs the
  lap. CP2 sits at the top of the mesa hairpin and CP3 down on the ocean drive, which stops the two obvious cuts.
  Passing one wide on the shoulder counts. Leaving the road beside one and coming back well past it puts the truck back just before it, with the note
  "Missed a checkpoint" (`nextGateOnRoad()` in `src/race.js`, tested by `scripts/gates.test.mjs`).
- Position, race time, lap time and best lap on the HUD. **Best lap** is saved in the browser.
- Finishing shows place, total time and best lap or "New best lap".

### 7.2 Flow of one race [Built]

1. **Menu** over the live world. *Play* or *Auto-race*.
2. **Intro (13 s):** the camera follows the TV helicopter in over the villas. He flies on over the grid and away while the
   camera brakes and settles on the trucks, and the engines start. Space skips it, or X on a PlayStation controller; a prompt in the corner says which.
3. **Lights:** three reds a second apart, then green with "GO". Music starts on green.
4. **Race:** three laps.
5. **Finish:** result card. *Again* or *Menu*.

Pause (Esc) offers Resume, Reset truck, Restart, Menu, sound and music.

**Auto-race** lets the AI drive the player's truck too, with the camera cutting between the chase camera, the TV
helicopter, the drone and the driver's view, like a TV broadcast. C steps from *Broadcast* (all of them in turn)
to each camera on its own, and a small label names the one that is on. It doubles as an attract mode.

### 7.3 Rivals [Built]

| Driver | Colour | Pace | Nitro use | Line |
|---|---|---|---|---|
| Vega | Blue | Fastest (1.36) | Always | Keeps a little to one side |
| Rook | Green | Middle (1.32) | Always | Keeps a little to the other side |
| Moss | Red | Slowest (1.28) | Usually | Middle of the road |

The rivals drive the same physics truck as the player, on a planned racing line with a safe speed for every
stretch. They brake a little earlier than they need to, leave room when passing, line up carefully for the jump and
the bridges, and recover on their own when they go off. They powerslide
through the long bends when the road round them is clear, and a good one fills their tank by the same rules as
the player's. They take the hairpin before the jump without a slide, to get a straight, fast run-up.
They are not perfect: they wander off the line, brake late now and then, and lean on a truck beside them, so they lose
some health along the way. Rook is the wildest and Vega the cleanest. They behave on the bridges, at the jump and
where the road runs beside a drop. The knobs are `TEMPER` and each driver's `wild` in `src/ai.js`.

**[Proposed] Personalities.** Give each a face and a voice line or two on the finish card:

- **Vega**, the favourite. Clean, fast, never makes a mistake. The one to beat.
- **Rook**, the brawler. Defends the inside, leans on you in the corners.
- **Moss**, the local hero. Slowest, loved by the crowd, cheered louder than anyone.

**Difficulty [Built].** RACE asks for NOOB, PRO or ULTRA-PRO, and the last choice is kept. PRO is the rivals as described
above. On NOOB they take bends slower, have a lower top speed, use a weaker nitro less often and don't lean on other
trucks (`DIFFICULTY` in `ai.js`, as `easy` and `hard`). Neither has rubber-banding. Auto-race is always PRO.

**ULTRA-PRO** (`ultra`) is for a player who leaves PRO behind. The rivals get the engine and tire bite a person has,
make no mistakes on purpose and only stop at the pits when they are really hurt. They go after people, not each other:
they lean on you often and for longer, push you from behind when there is no way past, and move over to block you. One
that falls behind you hunts you down with extra engine, grip and nitro, full from 60 m. It never waits for you when it is
ahead. Through the S-bends and the big bend at s 400–520 they drive the way the user does, out on the sand, on a line made
from the user's own recorded races (`ultraLine.js`). All three lap in about 72 s, 70 s at best. The knobs are `RUTHLESS` in `ai.js`. In a friend race they hunt everyone who isn't AI.

---

## 8. The island and the lap

### 8.1 The lap, in order [Built]

Positions are fractions of the lap; metres are approximate.

| # | Stretch | Where on the lap | What it asks of the driver |
|---|---|---|---|
| 1 | **Start/Finish and the arch.** Asphalt, paddock, crowd. | 0 | A clean launch from the back of the grid. |
| 2 | **First canyon.** The road runs between low banks. | 5–14% | Settle into the rhythm, first overtakes. |
| 3 | **Second canyon**, to CP1. | 17–25% | Speed through enclosed bends. |
| 4 | **The ridge.** The road rides a low crest with the desert falling away. | 30–35% | Commitment: the scenery opens out. |
| 5 | **The mesa chicane**, with CP2 at the top. A tight right hairpin, a long climb north, a wide left hairpin, a run south, an S back. | 35–44% | The main drift section. |
| 6 | **The ocean drive**, with CP3. Down the hill to the sea, along the waterline, up the bluff, a tight left hairpin. | 43–50% | Sea views, sand at the edges, a slow exit. |
| 7 | **The jump** on the downhill straight, landing onto the **tall bridge** over the gorge. CP4. | 50% | The signature moment. Line up straight. |
| 8 | **The gorge** and its river. | 50–64% | Narrow and tall: stay off the parapets. |
| 9 | **The west rollers**, after the gorge. | ~64% on | Rhythm bumps: float over them. |
| 10 | **Third canyon**, and the **river crossing**, CP5. | 66–75% | A long sweeping arc. |
| 11 | **The back stretch**, CP6. | 75–92% | Nitro and slipstream. |
| 12 | **Last canyon**, then the **beach loop** onto asphalt and the finish. | 92–100% | The final push in front of the crowd. |

**[Open]** Please correct the names and the order from your own driving. Stretch names here are mine, except
"chicane", "ocean drive", "gorge", "crossing" and "beach loop", which are the code's.

### 8.2 Rules for the road [Built]

- The dirt road is 11.5 m wide, worn into a shallow trough with a lip of loose dirt at the edges.
- The road rides a low berm. Off it, the desert is lower and scrubby enough that cutting across is slower.
- The road is there to make driving a joy: turns, bumps and jumps are shaped so the truck can flow through them.
- No start grid on or just before a bridge. A clear run-out after the jump. Level ground onto each bridge deck.
- In places the road runs close to the sea with no fence on that side. That is on purpose. Cones mark the edge there.
- Where the drivable ground ends soon after the road, cones, water barriers or a breakable farm fence show it.
- Track changes start from your sketches.

### 8.3 Landmarks [Built]

Things the player should be able to point to and name: the start arch, the mission church, the lighthouse, the tall
bridge over the gorge, the stone bridge, the villa terrace, the dock, the beachfront, the power lines, the
billboards.

**[Proposed]** Every stretch in 8.1 has one landmark visible from the road, so players learn the lap by its
landmarks ("brake at the church").

### 8.4 [Open] More tracks

One island, one lap today. Options, cheapest first:

- **A. Reverse** the same lap (recommended first: little new art).
- B. Alternative routes on the same island using parts of the current road (a short sprint, a long endurance lap).
- C. A second location (a dry lakebed, a mountain pass), which is a big art job.

---

## 9. Art direction

### 9.1 Look [Built]

- **Stylized, low-poly, warm.** Simple shapes, flat or lightly textured colour, soft baked shading on props, real-time
  sun shadows and ambient occlusion.
- **Light:** warm afternoon sun (#ffc48a), orange sky and ground bounce, turquoise sea, distance haze.
- **Grade:** ACES tone mapping, slight contrast lift, green pulled back, bloom on the brightest highlights,
  a lens flare and a touch of warm lens dirt toward the sun. Tilt-shift is available.
- **Textures:** small (256 px for nearly everything), crisp, shared between props.

### 9.2 Colour [Built]

| Use | Colours |
|---|---|
| **The player** | Yellow `#f2ba16`. Rare everywhere else. |
| **Racing things** (bright): trucks, drivers, tents, arch, barriers, cones | Orange `#f26522`, red `#ff392c`, magenta `#e21678`, teal `#1c9aab`, blue `#3f8fe0`, green `#48b46a` |
| **The world behind** (faded): villas, parked cars, boats | Faded yellow, orange, red, teal, deep blue |
| **Neutrals** | Cream `#f4efe2`, stucco `#e6ddd0`, charcoal `#2a2a28` |

Bright for the race, faded for the world: the eye should find the race first.

### 9.3 Rules [Built]

- Green leafy plants grow only on grass. The tallest palms stand mid-patch, smaller ones toward the sand.
- One wood material for everything wooden. One tile roof material.
- Match detail to distance. Fully modelled roof tiles and a long church path were overkill.
- Nothing solid hides inside a crowd or a bush.

### 9.4 [Proposed] Art goals for the next stage

- A clear silhouette for each landmark from the road.
- Crowds dressed in the race palette (caps and shirts in team colours), denser at the jump and the finish.
- A sponsor-and-livery language for the trucks: a number, one main colour, one accent, simple shapes.

---

## 10. Cameras [Built]

| Camera | Use |
|---|---|
| **High chase** (default) | The race view: behind and above, swinging wide to sell speed. |
| **Close chase** | Lower and tighter, more drama. |
| **Driver's view** | In the cab, with head bob, looking toward the truck ahead. |
| **Top down** | Overhead. |
| **Intro** | Follows the TV helicopter over the villas, lets him go over the grid, grid overview, start lights. |
| **Crash** | Slow motion (one fifth speed for 3.4 s) when the truck knocks ten spectators flying in 1.2 s. The lens swings round to the front of the truck, then glides back to the live camera with no cut. Rests for 10 s afterwards, and gets harder to set off if it keeps happening. |
| **Sinking** | Deep water costs about five seconds. The splash hits and the lens dives in after the truck, all at full speed. Only when both are under does time slow, and the picture bends like liquid. The rivals race on. Then it is back on the road. Shallow water is a splash and a quick reset. Where trucks go in most, the sea floor is dug deep (`src/track/deeps.js`) so they sink instead of landing on it. |
| **Broadcast** (auto-race) | Cuts between chase, TV helicopter, drone and driver's view. |
| **Photo mode** (P) | Pause and frame a shot: free fly or orbit the truck, aspect ratios from 21:9 to 9:16, framing guides, save up to 4K as PNG or JPG. |

Rules: the camera is half of how driving feels. It is smooth, never snaps or jitters, and doesn't lag behind the
truck. Helicopter shots stay close and clear, and never clip through hills.
They are filmed from the stabilized camera under his nose, which follows the player's truck all race.

---

## 11. Feedback and "juice" [Built]

- **Dust** from every wheel, coloured by the ground under it. **Gravel spray** off the tires.
- **Exhaust flames and overrun pops**, nitro flames.
- **Landing thumps:** sound per axle, the camera kicks, the engine dips under the hit.
- **Splashes and wakes** through water.
- **Fences** break plank by plank. **Cones** scatter.
- **Crowds** cheer as trucks pass and say "ouch" when hit.
- **Slow motion** bends every sound with it.

**[Proposed]** Feedback that is missing today:

- A short on-screen call for big moments: "Big air 2.4 s", "Drift 3.1 s", "Overtake".
- A sound and HUD pulse when nitro is full again.
- Rival position changes shown on the HUD ("P2").

---

## 12. Sound [Built]

- **Engines:** a V8 start, idle and running loop, revs layered on top. Each rival has its own engine in 3D.
- **Effects:** nitro, gravel, bumps between trucks, landings, overrun pops, camera flashes from the crowd.
- **World:** desert wind, seagulls, the helicopter, crowds that cheer and groan.
- **Music:** a radio with two songs (`src/tracks.js`), starting on green, mixed level with one engine at full throttle.
  Left on the D-pad or Q switches song through a burst of static. All songs run on from the start, like live stations,
  so one tuned in to again has moved on. The choice is saved.
- **Mix:** the output is already at its peak. To bring one sound forward, lower what covers it.

**[Open]** Music direction. Today there are two songs. What should it be: surf rock, desert rock, cumbia-electronic,
something else? And should the menu, the race and the finish each have their own?

---

## 13. Interface [Built]

The full interface reference (look, parts, layout, rules) is `docs/ui-guide.md`.

- **Menu:** Play, Auto-race, start point (debug), sound and music toggles, over the live world.
- **Race HUD:** speed (km/h), position (e.g. "2nd / 4"), lap (e.g. "LAP 2 / 3"), race time, lap time, best lap,
  nitro, minimap with rivals, start lights.
- **Finish card:** total time, place, best lap or "New best lap", Again / Menu.
- **Pause:** Resume, Reset truck, Restart, Menu, sound, music.
- **Loading screen** with an image.

Rules: readable over bright sand and in shade, at any window size. Yellow means the player. Never rely on colour alone
to tell trucks apart. Flashing and shake stay mild.

**[Proposed]** Remove the developer status line (controller name, wheels on the ground, graphics backend) from what
players see, or move it behind a key.

---

## 14. Technical targets [Built]

- **60 fps** (16.7 ms a frame) on a mid-range desktop GPU. Not fully there yet.
- **Fast loading:** about 3.5 s on a warm local server today.
- **Small downloads:** textures at 256 px and compressed (KTX2), still props merged into one mesh per material, the
  trucks cut from 284 meshes to 77 each.
- **Physics** in fixed steps with interpolated drawing, so the frame rate doesn't change how the truck drives.
- The world is built from seeded random scatter, so it's the same every time.

**[Open]** Minimum hardware and browsers. WebGPU only, or a WebGL fallback for browsers without it?

---

## 15. Scope

### 15.1 In the prototype today [Built]

One island, one lap, one truck model, four trucks, three AI rivals, three-lap races, best-lap saving, five play
cameras plus crash, broadcast and photo modes, auto-race, full sound and music, a tuning panel for the team.

### 15.2 [Proposed] Roadmap

**Stage 1. A finished single race.** Polish what's here until one race feels complete.
- Driving feel locked in (the baseline is protected, not changed).
- 60 fps on the target machine.
- Gamepad covers everything (section 6).
- On-screen calls for big moments (section 11).
- Rival names and faces.
- Player-facing interface only (no developer text).

**Stage 2. Reasons to come back.**
- **Time trial** with a ghost of your best lap.
- **Reverse lap.**
- **The BOUNCE CLUB Championship:** a short championship of three races with points, ending with a podium at the start arch.
- Truck liveries to choose from, some earned in the Cup.

**Stage 3. Bigger (each needs your go-ahead).**
- A second route or location.
- Truck classes.
- Online leaderboards for lap times.
- Split-screen or online multiplayer.

### 15.3 [Proposed] Out of scope

Damage that breaks the truck, fuel and tyre wear, a career with money and upgrades, a licensed real event, night or
rain.

---

## 16. Credits and licensing [Built]

Every outside asset is listed in `license.md` with its source, author, licence and what was changed. New assets are
only downloaded after asking, and their licence is recorded at the same time.

**[Open]** The game can't look like or be presented as any real race, brand or sponsor. The billboards and liveries
should use invented names. Are any of today's billboards or the promo video a real brand?

---

## 17. Open questions for you

1. **Name in the game:** the page title and the code still say *Mad Cup*. Change them to BOUNCE CLUB? (§1)
2. **Crowd:** keep slapstick crowd hits, make the crowd dodge, or fence it off? (§4)
3. **Platform:** are phones and tablets a target? (§3)
4. **Trucks:** one truck with liveries, several classes, or upgrades? (§5.4)
5. **Difficulty:** decided, NOOB, PRO and ULTRA-PRO (§7.3)
6. **Rival personalities:** yes to Vega, Rook and Moss as characters? (§7.3)
7. **Stretch names and order:** please correct §8.1 from your own laps.
8. **More tracks:** reverse first, other routes, or a new place? (§8.4)
9. **Music:** what style, and one track or several? (§12)
10. **Browsers:** WebGPU only, or a WebGL fallback? (§14)
11. **Roadmap:** do the three stages in §15.2 match where you want to go, and in that order?
12. **Brands:** are any billboards, logos or the promo video real brands? (§16)

---

## Glossary

- **Lap fraction (`t`):** a spot on the lap from 0 (start) to 1 (back at start).
- **Gate / checkpoint (CP):** a line across the road that must be crossed in order for the lap to count.
- **Power drift:** the slide held by tapping the handbrake and staying on the throttle.
- **Auto-race:** the AI drives every truck, including yours, with broadcast cameras.
- **Rollers:** the run of rhythm bumps after the gorge.
- **Berm:** the low bank the road runs along, with the desert below it.

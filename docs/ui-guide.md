# BOUNCE CLUB™ interface guide

The reference for the menu, the HUD and every other screen the player sees. Read it before changing any of
them, and update it in the same commit when a rule, a part or a screen changes.

The look comes from the logo (`public/textures/logo.webp`, a temporary logo): fat ink outlines, glossy yellow
running down to orange, cream as the second colour, heavy italic capitals. The loading bar was the first part
built in this style, and everything else follows it.

**Last full pass:** 19 Dec 2026. **Owner:** `ui-camera-designer` (see `docs/studio/`).

---

## 1. Files

| File | Holds |
|---|---|
| `src/hud.js` | Builds every in-game screen and is the only code that changes them. Other files call its methods (section 6). |
| `src/hud.css` | All styles for those screens, and the design tokens (section 2). Imported by `hud.js`. |
| `index.html` | The loading screen's markup and styles, inline so it shows before any script runs. Also the developer panels' styles (tuner, placer, photo mode, stats), which keep their own plainer look. Share cards (`og:image`) use `public/textures/loading.jpg`, the same still. To replace it, press USE AS LOADING SCREEN in photo mode (dev server only); the old one is kept in `originals/loading_screens/`. |
| `src/game/loading.js` | Drives the loading bar: the step names, how far each one is along, the fade out. |
| `src/game/raceFlow.js` | Decides what the HUD shows during a race (race order, times, start lights, finish). |
| `src/settings.js` | The settings: every one with its tab, kind, range and default, saved in the browser. The settings screen is built from it (section 6a). |
| `src/touchControls.js`, `src/thumbDrive.js`, `src/thumbView.js` | The touch controls, and the rules and the drawing of the one-thumb controller (section 5). |
| `src/uiSound.js` | The interface's sounds and how loud each plays (section 6b). Packed by `scripts/ui_sounds.py`. |
| `src/game/applySettings.js` | What the look, shadow, resolution, sound and camera settings do to the game. |
| `ui.html` + `src/uiPreview.js` | **Preview page, dev only.** Every screen with made-up data, no 3D world. Not in the build. |
| `public/cursor/` | The mouse cursor: a large arrow with the ink outline, cream, orange over a button and smaller while pressed, a native CSS cursor so it never lags. `cursor.css` says where each shows. Drawn by `scripts/cursor_art.mjs`. `updateCursor` in `src/game/input.js` hides it whenever there is nothing to click: from the intro flight to the finish. |
| `public/textures/logo.webp` | The logo, 960 px wide. The full-size file is in `originals/textures/logo_temp.png`, which git ignores. |

### The preview page

Run `npx vite`, then open **http://localhost:5173/ui.html**. Buttons along the bottom switch screens: menu, the intro's skip prompt,
each start light, racing, nitro on and low, the powerslide on the nitro bar (growing, ready, full tank, won, lost), health (hurt, on fire, hit), eliminated, every callout, paused, each settings tab, finished, the screen wipe,
HUD off, and the friend-race lobby (create with the slot picker, waiting, 3 drivers, 4 drivers, 4 ready). The
settings screens change the real saved settings, the same ones the game reads.
**B** hides the buttons for a clean screenshot. The screen's name goes in the address (`ui.html#Paused`), so a
link opens straight on it.

Use it for all interface work: it loads in a second and shows states that are slow to reach in the game.
Then check in the real game, where the world behind the HUD moves and changes brightness.

**Rule:** a new screen, or a new state of one, gets a button in `src/uiPreview.js` in the same change.

---

## 2. Design tokens

Defined once, as CSS variables at the top of `src/hud.css`. Use the variable, never the raw value.

| Token | Value | Use |
|---|---|---|
| `--ink` | `#141210` | Every outline, drop shadow and button text. Also `INK` in `hud.js` for the minimap. |
| `--cream` | `#f6ecd2` | Light text, second-rank numbers, the chequer. |
| `--gold` | `#ffd21f` | Key numbers: race time, speed, finish time, percentages. |
| `--gloss` | yellow → orange gradient | Main buttons, chips, filled bars. The logo's "CLUB". |
| `--cyan`, `--gloss-cyan` | `#22dcf5`, cyan gradient | Nitro only: the bar, its glow, and the charge ring on phones. Not messages. |
| `--gloss-cream` | cream gradient | Second buttons. The logo's "BOUNCE". |
| `--gloss-dark` | dark brown gradient | Switched-off toggles, quiet chips (BEST, SHIFT). |
| `--chequer` | dark chequer, 14 px | The empty part of any bar or track. |
| `--panel` | see-through dark chequer, 22 px | Card backgrounds. |
| `--bubble` | League Gothic Condensed Italic | Big type: titles, buttons, race numbers, callouts, names. |
| `--bubble-sm` | League Gothic Italic | Small type: labels, chips, hints, units, touch buttons, chat. |
| `--face-num` | the same with equal-width digits | Set as `font-family` on numbers that run (times, speed). |

`--yellow` and `--magenta` in `index.html` are the game's prop colours (`src/palette.js`), used by the
developer panels. **Yellow means the player** in the world. In the interface, `--gold` is the loud colour, and
the player's own marker on the minimap is `YELLOW` from the palette.

The loading screen in `index.html` repeats a few of these values as plain colours, because it is styled before
`hud.css` loads. Change both together.

---

## 3. Type

- **One family:** League Gothic (SIL Open Font License), always italic, from `public/fonts/`. Big type uses the
  **condensed** cut (`--bubble`), small type the wider regular cut (`--bubble-sm`). As a rule, 20 px and up is
  condensed. Small text inside a condensed parent is listed in the `font-stretch: normal` rule in `hud.css`.
- **Sizes run large.** The font is narrow, so `fonts.css` enlarges it (`size-adjust`: 135% condensed, 125%
  regular). Capitals fill the whole line height of 1, so leave a gap between stacked lines.
- **One weight.** There is no bold; don't ask for one.
- **Running numbers** use `Bounce Digits`, League Gothic's digits at equal width (`scripts/tabular_digits.py`),
  so they don't jitter. `font-variant-numeric: tabular-nums` does nothing with this font.
- Invite links stay in the system's monospace, and the developer panels in the system font.
- **Capitals** for all labels and buttons. Numbers keep their own shapes: `2nd`, `km/h`.
- **Outlined text:** text over the 3D world always has an ink outline and a hard ink drop shadow, so it reads
  on sand, sky and shade alike:

  ```css
  -webkit-text-stroke: var(--line-lg) var(--ink);
  paint-order: stroke fill;
  text-shadow: var(--drop);
  ```

- **One hard shadow, `--drop` (2 px),** for all type and all parts: cards, buttons, chips, bars, the minimap. Ink
  text on a button or chip has none. A pressed part sinks by it, and it disappears.
- **Two text outlines, no others.** `--line-lg` (6 px): messages, titles, place, race time and speed. `--line-sm`
  (4 px): all other outlined text, and that same race type on phones. The user wants these thin: don't scale
  them up with the text.
- **Letter spacing** shrinks as type grows: small labels are spaced out, messages have none (`--track`), only
  optical kerning per pair of letters (`KERN` in `callouts.js`, made by `scripts/optical_kerning.py`).
- **Sizes** are fixed values at the 1600×900 baseline. The interface scale makes them follow the window
  (section 5, Screen sizes).

---

## 4. Parts

Every part has a fat ink outline, round ends and a hard shadow underneath, like the logo's letters.

| Part | Class | What it looks like | States |
|---|---|---|---|
| Main button | `.btn.btn-go` | Pill, `--gloss`, ink text, gloss streak along the top, `--drop` shadow | Hover rises 2 px; pressed sinks 2 px onto its shadow; focus has a cream ring |
| Second button | `.btn.btn-alt` | The same in `--gloss-cream` | As above |
| Switch | `.switch` | Small pill, 4 px ink border, a cream knob; `--gloss-dark` with OFF, `--gloss` with ON | Settings |
| Slider | `.set-range` | The loading bar: chequer track, gloss fill up to the value, cream knob, value in gold beside it | Settings |
| Chip | `.chip`, `.finish-kicker` | Small pill, `--gloss`, ink text | None |
| Quiet chip | `.best`, `.cam`, `.nitro-key`, `.start-opt` | Small pill, `--gloss-dark`, cream text | `.start-opt` turns `--gloss` when chosen |
| Bar | `.load-bar`, `.nitro-track` | Pill track with `--chequer`, filled with `--gloss` (nitro: `--gloss-cyan`) and a gloss streak | Nitro: brighter with a glow when burning, faded when low. Its powerslide part (`.nitro-slide`) is `--gloss`, section 6d |
| Card | `.pause-card`, `.finish-card` | 30 px round corners, 5 px ink border, `--panel`, `--drop` shadow | None |
| Chequer divider | `.accent` | Small slanted cream chequer, from the logo | None |

Buttons in the game interface are scoped as `.hud .btn` and `.pause .btn`. A plain `.btn` is the developer
panels' button, so a new game button must sit inside `.hud` or `.pause`.

---

## 5. Screens and layout

### Where things sit during a race

Standard racing-game placement, as in Forza Horizon, Dirt and GRID: the player looks for each thing where
other racing games have taught them to.

```
┌──────────────────────────────────────────────────────────┐
│ 1st                        ● ● ●                 1:42.18  │
│ 2nd                    start lights              0:38.04  │
│                                             BEST 1:01.77  │
│                                                           │
│                                                           │
│                                                           │
│                                      STUCK IT (callout)   │
│ ┌──────┐                                   ▰▰▰▰▰▰ HEALTH  │
│ │ map  │                 status      SHIFT ▰▰▰▰▱▱ NITRO   │
│ └──────┘                                                  │
└──────────────────────────────────────────────────────────┘
```

- **Top left, race order:** a card per driver (`ranks.js`), leader first: their portrait as it is, 64 px, with a
  4 px stroke in their truck's paint instead of ink (no black round the cards), and the place beside it. The truck being followed is 1.25 times larger, with a cream ring and its
  place in gold. Portraits go by truck paint: Nico yellow, Vega blue, Rook green, Moss red, in friend races too. A truck
  that has blown up goes grey to the bottom and says OUT. There is no lap counter: the big messages say it (section 6c). No cut-outs and no
  coloured plates: the user wants it plain.
  **Swaps:** the one that gains lunges out with speed lines, flies past and slams in with a white flash; the one that
  loses is knocked aside and drops with a bounce, with a red flash if it is the player. A new order has to hold 0.16 s first
  (`HOLD`), so trucks side by side don't make it flicker.
- **Top right, times:** race time, lap time, best lap. In auto-race a quiet chip under them names the camera:
  `BROADCAST · CHASE` while it cuts between all of them, or just `DRIVER` when C holds one. The helicopter
  and drone shots show no race HUD at all (`.is-aerial`), only the cards and touch buttons.
- **Top middle, the start lights:** three lamps that turn red one a second, then all green on GO, which
  pops and fades out. Lights only, no countdown number.
- **Lower right, just above the health bar, callouts** such as "STUCK IT", for one to two seconds each (section 6c).
- **Bottom left, the minimap:** only the road, with no plate behind it: cream with an ink outline, a checkered strip across it at the finish
  line, rivals as coloured dots, the player as a yellow arrow.
- **Over the minimap, who is talking:** the rival's or Buzz's picture with their name (`driverCard.js`, 250 px, also during film shots) while they
  speak in a race without friends. It races in from the left with the same move as the callouts. One at a time. On touch it
  stops beside the map. Pictures are `public/textures/UI/*.webp`, 600 px, three a driver: neutral, excited
  and mad, picked by the line (`game/voiceMoods.js`).
- **Bottom right, health and nitro.** The speedometer over them is off by default (Settings, HUD): no kart racer needs it.
  With it on, the callouts move up to make room (`--speed-room`).
- **Bottom middle:** the small status line, only for messages to the player (a reset), in dev builds too. The start options beside the menu (`src/devMenu.js`) are dev only too.
  Above it, a dark chip names the camera for 1.6 s each time the player switches (`CHASE`, `DRIVER`), over the helicopter and drone shots too.
  The same chip, with a gold music note, names the song for 2.4 s when the radio is switched.
- **Bottom right during the intro flight, the skip prompt:** `SPACEBAR TO SKIP`, or the bottom face button of the plugged-in
  gamepad (`X` on PlayStation, `A` on Xbox and others, `B` on Nintendo). `GAS TO SKIP` on touch, in the status line's spot, and `TAP TO SKIP` on an upright phone.
  Gone once the first red light is due, and never in a friend race.
- **Nametag:** in a race against friends, each other driver's name over their truck, smaller with distance. Your own truck has none on your screen.
- **Speech bubble:** Phosphor's `chat-centered-dots` in the truck's paint, over whoever is talking: a friend on voice chat (above their name), or a rival or the TV helicopter saying a line (`game/rivalTalk.js`, no name). Out of view it stops at the edge of the screen on their side, on an oval clear of the corners (`src/tagSpot.js`).

Edge gaps are `--edge-x` and `--edge-y` (40 and 28 px at the baseline). The race HUD rests at 95% of that layout,
scaled about the middle of the screen, and fills it only on nitro (section 6b). The loading screen keeps 5% of the
window.

### Screen sizes

The whole interface is designed at **1600×900** and scaled as one piece, so it keeps the same proportions on
every screen:

| Window | Scale |
|---|---|
| 1280×720 (small laptop) | 0.8, the smallest |
| 1600×900 | 1 |
| 1920×1080 | 1.2 |
| 2560×1440, 3440×1440 (ultrawide) | 1.6 |
| 3840×2160 (4K) | 2.4 (up to 3) |
| 500 px high or less (phones on their side) | 1, with the phone sizes below |
| 600 px wide or less, upright (phones, 9:16) | Width ÷ 390, from 0.8 to 1.4, with the upright sizes below |

How: `fitUi()` in `hud.js` sets `--ui` to the smaller of height ÷ 900 and width ÷ 1600, on load and on every
resize, and `hud.css` puts `zoom: var(--ui)` on `.hud`, `.pause` and `.settings`. On an ultrawide screen the height
decides, so the HUD keeps its size and the extra width stays open. The minimap canvas draws at the screen's
density times the scale, so it stays sharp.

**Rule:** no `vw` or `vh` in `hud.css` outside the phone media query. Zoom would scale them a second time.
Write a fixed size for 1600×900, and let the scale do the rest.

The loading screen runs before `hud.js`, so its sizes in `index.html` follow the window directly with
`min(…vw, …vh)`.

Check a change at 1280×720, 1600×900, 3840×2160, 814×380 and 390×700.

### The other screens

| Screen | Where | Contents |
|---|---|---|
| **Loading** | Full screen, `index.html` | Bar with the current step and a percentage top left, logo bottom right. Fades out when the world is ready. |
| **Menu** | Dark panel down the left side | Logo, chequer, tagline, SOLO RACE (main), FRIEND RACE, AUTO-RACE and SETTINGS (second). On the dev server a small plain window at the top right (`src/devMenu.js`) picks the start point and start health. SOLO RACE swaps the buttons for the difficulty: NOOB, PRO, ULTRA-PRO and BACK. The last choice is the yellow one and is kept; picking one starts the race. FRIEND RACE swaps them for CREATE LOBBY (main), JOIN LOBBY and BACK. A new choice goes on the page it belongs to, not on the first one. Names are one or two words and name the event, as in Sonic Racing: CrossWorlds (GRAND PRIX, TIME TRIAL). Esc or B goes back to the first page. Scrolls if the window is short. |
| **Paused** | Centered card, on Esc | PAUSED, RESUME (main), SETTINGS, RESET CAR, RESTART RACE, MAIN MENU, a line of key hints. |
| **Settings** | Centered card, 680 px, from the menu, pause or the friend-race lobby. The menu fades out while it is open | SETTINGS, a tab per section, a row per setting (name and hint left, control right), RESET TAB, a hint, BACK. Esc or a click outside goes back. The card is the same height on every tab, so the tabs never move; the body scrolls, title, tabs and buttons stay. While it is open, the keys work its controls and drive nothing. From the lobby, SETTINGS is the floating button at the top right, not a control on the card. It fades out with the lobby card, and stays hidden until the settings card has left. |
| **Friend race** | Centered card, 460 px. The menu fades out while it is open. Opened by CREATE LOBBY or JOIN LOBBY under FRIEND RACE, or by `?online` or `?race=CODE` in the address | JOIN LOBBY asks to paste the invite link, so a friend who already has the game open can join from the menu. CREATE LOBBY always opens a first screen that asks YOUR NAME (12 letters, filled with the saved name so it can be changed) and lets the host pick 2, 3 or 4 DRIVERS (quiet chips, default 2). FILL WITH AI under them (the settings switch, default off) lets the race start once one friend is ready: AI drivers take the empty seats, shown by name with the state AI, and a friend who joins takes an AI's seat. Switching it on with 2 drivers picks 4; picking 2 switches it off. JOIN LOBBY and a pasted invite never show the slot picker; a saved name skips the name, so opening the invite link lands in the room. Then a seat per driver with their state (empty seats say WAITING), the invite link and COPY LINK until every seat is filled, a status line, READY (main, off until every seat is filled, or one friend is here with AI on), LEAVE. A floating SETTINGS button (second look) sits at the top right of the screen, `--edge-x` and `--edge-y` from the edges, outside the card, on every lobby state (name, create, paste, waiting, ready). It pops in with the card, hides when the lobby is closed, fades out with the card when settings opens, and stays hidden until settings has left. On a short phone the lobby card tightens its gaps so LEAVE and its shadow stay inside the card. Esc or LEAVE goes back to the menu. Everyone ready starts the race. |
| **Finished** | Card on the left (at the foot of an upright screen; ELIMINATED stays centered), clear of the victory shots (`cameras/victory.js`). It comes up 3 s after the line, when the photo finish is over | Chip with the result (YOU WON, YOU CAME 2ND), total time, best lap, DRIVE AGAIN (online BACK TO LOBBY). The race HUD is hidden while it shows: results or HUD, never both. |
| **Spectating** | Bar at the bottom middle, after SPECTATE on the ELIMINATED card (`game/spectate.js`) | Whose truck it is with a round arrow button to each side, and a legend of the keys: ← → (gamepad L1 R1 / LB RB) switches truck, C (Triangle / Y) camera, Esc (Options / Menu) menu. It names the keys of what was touched last. Touch shows the arrows only. Place, lap, speed, health, nitro and map are the watched truck's. When the last truck is home or out, the card comes back with the winner, RESTART and MAIN MENU. |

### Phones held sideways

Below 500 px of height, a media query at the end of `hud.css` makes everything a size down: smaller buttons,
speed, place, minimap (100 px) and cards, no lap clock, best lap or CAM while driving, and the start lights move closer to the top. Check every change at
814×380 (an iPhone 14 Pro Max on its side) as well as at desktop size.

### Phones held upright

Desktop at 16:9 is the main platform; **upright (9:16) is the main way to play on a phone**. The last media query in
`hud.css` has its sizes, drawn for a screen 390 px wide. While racing only what the race needs is up:

- **Top:** race order and a 76 px map down the left, clock, speed and health down the right, and
  PAUSE (32 px, with a larger tap area) between the columns. No lap clock and no best lap.
- **Bottom:** nothing but the one-thumb controller (below), and that only while it is held or still being learned.
- **Messages** stand on the middle line of the screen, over the truck's roof. The status line and the camera note go above them.
- **Health** keeps its bar here, smaller and without its label.
- **Nitro** has no bar: its charge is the ring round the controller's puck, red when nearly empty.
- **CAM** is only there in auto-race, where the driving controls go away (on every touch screen) as there is nothing to steer.

Check every change at 390×700 and on a small phone, 360×560.

### Touch controls

`src/touchControls.js`, built by `hud.js` inside the HUD, styled in the **Touch** and **Thumb** sections of `hud.css`. They show
while racing when `html` has `.is-touch`: **Touch controls** in the settings is On, or Auto on a touch screen
(`pointer: coarse`). The preview page has *Touch: racing*, *Touch: watching*, *Touch: intro* and *Touch: lights*, and the *Thumb* states for an upright window.

**Upright phones: one thumb.** No buttons to look for: one finger does everything, in either hand, anywhere in the lower 45% of
the screen. `src/thumbDrive.js` holds the rules and, in `THUMB`, every number (`node scripts/thumb-drive.test.mjs`);
`src/thumbView.js` draws it.

| Gesture | Does |
|---|---|
| Hold | Full gas at once. Where the finger lands is the steering's middle |
| Slide sideways | Steers: nothing for 6 points, full lock at 65, gentler near the middle and more so at speed. Near an edge, full lock comes within the room there is |
| Flick up | Nitro for 1 s (45 points in 180 ms), also mid-corner. Needs 20% in the tank, as Shift does |
| Pull down and hold | Brake, then reverse (55 points, 150 ms). Back within 30 is gas again |
| Let go | Coasts, wheels straighten. Pausing, chat, turning the phone or leaving the page lets go too |

- **Look:** a see-through charcoal rail, a yellow puck, white and cyan arrows. It is flat and light, unlike the buttons, because it
  lies over the road and the user wants it airy. Words and arrows still have their ink edge.
- **Learning:** a new player sees the whole picture low on the screen before the first touch: HOLD, BOOST, REVERSE, SLIDE TO STEER.
  Each word goes once its gesture was used, and all of them after a finished race (`bounce-club-thumb-v1` in `localStorage`).
  Then nothing shows until a finger is down: a faint rail, the puck and the cyan arrows.
- **States:** arrows lit when a flick works, grey when the tank is too low; the puck glows cyan while the nitro burns, and turns
  pale with an arrow down in reverse. The ring round it is the nitro bar (section 6d).
- **Points, not HUD pixels:** its lengths don't follow the interface scale, as a thumb doesn't either.
- **No handbrake:** there is no DRIFT here, so power drifts and POWERSLIDE! are out of reach.
- Android phones buzz lightly on a boost and when reverse engages (off with Controller vibration at 0). iPhones can't from a web page.
- The rest of the screen is the picture, and dragging it turns the view, also with a second finger. Over the intro flight a
  tap anywhere skips it.

**Phones held sideways and tablets:**

| Part | Where | Does |
|---|---|---|
| Stick | Left 42% of the screen, below the top quarter; rests bottom left | Centres where the thumb lands, steers by the sideways slide (56 px to full lock, small dead zone) |
| GAS | Bottom right, 108 px, gloss yellow | Throttle; also skips the intro flight, as Space does |
| BRAKE | Left of GAS, 80 px, dark | Brake and reverse |
| NITRO | Above GAS, 80 px, orange | Nitro, and drives too (one thumb can't hold both) |
| DRIFT | Between, 70 px, dark | Handbrake |
| II, CAM | Top centre, 52 px | Pause; next camera (upright: CAM in auto-race only) |

Around them the HUD moves: the minimap goes to the top left beside the race order (upright: under it), speed and nitro to the bottom
centre, the status line above them, the start lights lower. Dragging the picture itself turns the view.
**Thumbs don't shrink:** the controls never go below their real size, whatever the interface scale.

### Gamepad on menus

`game/input.js` (`pollPad`): on the menu, a card or the settings, the d-pad or left stick moves between buttons
(up and down skip the tabs that aren't chosen; left and right change tab or nudge a slider), A presses, B goes
back, the bumpers change settings tab. Start pauses and resumes, Y (Triangle) changes camera, left on the d-pad switches the song on the radio (only while nothing is open), View (Create) resets the truck, A (Cross) skips the intro flight. A pad sends no browser events, so each
fresh press fires `padpress` on the window: anything that waits for the first click or key (sound does) must listen
for it too. The chosen control gets a
cream ring (`html.pad-nav`), gone again when the mouse moves.

---

## 6. How code drives the HUD

`createHud()` in `src/hud.js` returns these methods. Everything else goes through them: no other file touches
the HUD's elements.

| Method | Called from | Does |
|---|---|---|
| `setMenuDip(0 to 1)` | `cameras/menu.js`, each frame on the menu | Darkens the world behind the menu while its camera cuts |
| `setMenuVisible(bool)` | `raceFlow.js` | Shows the menu and hides the gauges, or the reverse |
| `setRace({ phase, lights, raceTime, lapTime, bestText, order, camera, aerial })` | `raceFlow.js`, each frame | Race readout and start lights. `order` is the drivers, leader first: `[{ id, paint, focus, out }, ...]` (`ranks.js`). `camera` is the auto-race camera's name; empty hides its chip. `aerial` hides the race HUD for the helicopter and drone shots |
| `setHealth(amount, burning, pit)` | `game/truckLife.js`, each frame | Health bar over the nitro bar: green, orange under 50%, red and blinking on fire, with the meters to the pits |
| `setSpeed(kmh)`, `setNitro(amount, active, slide)` | `truckVisuals.js`, each frame | Speedometer, nitro, and how close a powerslide is to paying (0 to 1) |
| `endSlide(won)` | `simulate.js`, once a slide | The powerslide on the bar was paid or lost (section 6d) |
| `setMinimap(points, x, z, yaw, others)` | `raceFlow.js`, each frame | Redraws the minimap canvas |
| `setMotion({ x, y, roll, yaw, pitch, boost })` | `game/hudMotion.js`, each frame | Moves the race HUD's pane with the driving (section 6b) |
| `callout(text, priority = 1)` | `raceCallouts.js`, `simulate.js`, `friendRace.js` | Shows a big message, or puts it in line (section 6c) |
| `showCamera(name)` | `input.js` (`cycleCamera`) | Names the camera just switched to, bottom middle, for 1.6 s |
| `showTrack(name)` | `input.js` (`nextTrack`) | Names the song just switched to, in the same place, for 2.4 s |
| `setSkip(text)` | `raceFlow.js`, each frame | The skip prompt over the intro flight; empty hides it. `skipKey()` in `input.js` names the button |
| `setWarning(text)`, `clearCallouts()` | `raceCallouts.js` | A message that stays until set to null; everything gone at once |
| `setWatching({ name, paint, keys })` | `raceFlow.js`, each frame | The spectating bar and its legend (`watchKeys()` in `input.js`); null hides it |
| `setPaused(bool)`, `setFinished(title, sub, headline, out, spectate)` | `state.js`, `raceFlow.js` | Cards |
| `toggle()` | `input.js` (H) | Flips the Show HUD setting, which is saved |
| `setOff(bool)`, `flash()` | preview page, various | Hides the race HUD for now without saving; a dark flash |
| `onLobby({ join, ready, leave, link, maxName })`, `setLobby(state)`, `lobbyOpen()`, `closeLobby()` | `net/friendRace.js`, `input.js` (Esc) | The friend race card. `join` is called with `{ name, link, slots, fill }` on create (`slots` 2, 3 or 4, `fill` for AI in the empty seats) and without those two on join or paste. `setLobby` takes `pickingSlots`, `slots` and `seats`; old `friend` / `friendName` / `paint` / `friendPaint` still draw two seats. Online the pause card says MENU, since the race goes on under it. Esc leaves, same as LEAVE |
| `openChat()`, `chatOpen()`, `chatLine(name, text, mine)`, `setMic(state)`, `setOnline(on)` | `input.js` (T, V), `net/friendRace.js` | Chat with a friend: lines bottom left above the minimap, gone after 9 s; the mic's state in the lobby and on the pause card |
| `setNametag(name, x, y, size)`, `setNametags(list)` | `net/friendRace.js`, each frame | Other drivers' names, at points in window pixels. `setNametag` is a one-tag wrapper. `setNametags` takes `[{ name, x, y, size, talking, paint }, ...]`, where `talking` shows the speech bubble in `paint`; without friends `game/rivalTalk.js` calls it; empty or null hides every tag |
| `openSettings(tab?)`, `closeSettings()`, `settingsOpen()` | buttons, `input.js` (Esc) | The settings screen |
| `onPlay`, `onFriend`, `onJoin` (`main.js`), `onAuto`, `onAgain`, `onSpectate`, `onWatch`, `onResume`, `onResetCar`, `onRestart`, `onMenu` | `raceFlow.js` | Button handlers |

### 6a. Settings

`src/settings.js` lists every setting in `SECTIONS`: Video, Effects, Sound, HUD, Camera. Each has a key, a
label, a kind (`toggle`, `slider` or `choice`), a default, and for a slider its range and unit. `needs` names
a switch that must be on for the setting to matter; its row is dimmed while that switch is off. The values
are saved in `localStorage` under `bounce-club-settings-v4` as soon as they change (older saves are taken
over, without the values in `OLD_SAVES`: a save holds every setting, so a changed default needs a new version there).

Read them from `settings`; change them only with `setSetting(key, value)`; hear about changes with
`onSettings(fn)`. **To add one,** add a line to `SECTIONS` (the screen gets its row by itself), then make it do
something: the HUD's own in `applyHudSettings()` in `hud.js`, the rest in `src/game/applySettings.js`, or in
the file that uses it (the cameras read camera shake, reduced camera motion and crash shots straight from `settings`).

| Tab | Settings | Done by |
|---|---|---|
| Video | Render resolution 50–100%, shadows, shadow detail (1024, 2048 or 2560 px map), brightness, colour, show FPS (also `?fps` in the address) | `renderer.js`, `applySettings.js` |
| Effects | Bloom, ambient occlusion, sun flare, lens dirt, tilt-shift, vignette, chromatic aberration, nitro blur, nitro reward burst, distance haze, swaying plants | `playerLook()` puts them over the tuner's look; `main.js` for nitro blur, `game/nitroReward.js` for the burst |
| Sound | Sound, master, music on and volume, radio (the song, from `src/tracks.js`), engines, effects, world (crowd, wind, helicopter, seagulls), voice (friend's microphone), menu sounds | `juice.js` buses, `slowmoAudio.js` `setVolume`, and `net/voice.js` |
| HUD | Show HUD (H flips it), interface animations, touch controls (Auto, On, Off), controller vibration (`game/rumble.js`), HUD size 70–150%, km/h or mph, and each part on its own: position, times, best lap, minimap, speedometer, health, nitro, start lights, callouts, status line | `hud.js`: `no-<part>` classes, `--hud-size` |
| Camera | Starting camera, field of view −10° to +20°, reduced camera motion (halves sway, bank, zoom and shake of the driving cameras, `motionShare()` in `spring.js`), camera shake, slow-motion crash shots, race intro flight | `raceFlow.js`, `main.js`, `chase.js`, `fps.js`, `crash.js` |

Switching shadows on or off rebuilds the lit shaders once, so that change can hitch for a moment.

`raceFlow.js` still passes `countdownLabel` to `setRace`, which ignores it. The start beeps still use it.

### 6b. Motion and sound

Every screen plays in and out. The motion is in the **Motion** section at the end of `hud.css`; the timing in
`hud.js` (`layer`, `transition`, the results sequence); the sounds in `src/uiSound.js`.

| Moment | What plays |
|---|---|
| Loading → menu | The bar fills, flies up out of its corner, the logo pops and fades (`index.html`, `loading.js`). `bounce:ready` then plays the menu in: panel slides, logo drops and bounces, the column follows. The logo stays still after that; SOLO RACE glints while you wait. |
| Menu ↔ race | **Screen wipe** (`hud.transition(fn)`): an ink band with a chequer edge crosses right to left, the logo shows while it covers, `fn` runs under it, the band carries on off screen. Used for SOLO RACE, AUTO-RACE, DRIVE AGAIN, RESTART RACE, MAIN MENU and driving off the menu. The menu waits under the wipe and plays in as it is uncovered. |
| Pause | Game blurs and dims, card pops up, buttons follow one by one. Leaving is a quick drop. Whomp sounds in and out. |
| Settings | Card rises over the menu, pause card or lobby card. The menu fades out in 0.25 s. The yellow tab pill slides between tabs, the page slides in from the tab's side, rows follow. Switches fade to yellow under a springy knob; slider values pop. |
| Countdown | The light gantry drops in; each lamp punches as it lights. |
| Race HUD | Hidden during the intro flight and the red lights. Each corner slides in from its own edge on GO (and when H shows it). The race order's cards come in one by one and trade places (section 5, `ranks.js`); best lap pops when it changes; nitro flashes when full again and blinks when low. Callouts: section 6c. |
| Driving | The race HUD (`.hud-pane`) hangs like a loose pane in front of the lens: it rests at 95% and comes up to 100% on nitro, slides and tilts out of turns, floats over jumps, drops with the camera on landings and shakes after every jump (the driver's head shake when rammed, sized by the fall), and rattles for half a second when you hit a truck, wall or fence. Springs in `game/hudMotion.js`; Camera shake in the settings scales the landings and hits. The start lights, nametag, touch controls and cards stay still. |
| Results | Chequered ribbon unrolls and, unless eliminated, sweeps off again, the card drops and slams down with confetti, the time counts up from zero and pops, then the best lap line and DRIVE AGAIN. |

**Rules for motion**

1. Arrivals use `--ease-out`, or `--ease-back` for things that pop. Leaving uses `--ease-in` and is faster
   than arriving (about 0.2 s against 0.45 s).
2. Groups arrive one after another: `stagger()` in `hud.js` numbers the children (`--i`), the delay is that
   times 25–55 ms. Keep a whole group under about 0.8 s.
3. An entrance animation ends with `backwards`, not `both`: a finished animation that holds its transform
   blocks the hover and press movement of buttons.
4. Show and hide a layer with `layer(el, show, ms)`, which plays `.is-leaving` before taking `.on` away. A cut
   that changes the whole screen goes under `transition()`.
5. Nothing waits for an animation to be usable: buttons work from the first frame, and Esc works mid-motion.
6. **Interface animations** off in the settings (`.ui-calm`) or the system's reduced motion makes every change
   instant. Check a new animation with it off.

**Sounds** are arcade style, made with ElevenLabs and packed into one file, `public/sounds/ui.opus`. `uiSound.js`
plays them and sets how loud each is. To swap a take, change its number in `scripts/ui_sounds.py` and run it.

- **Controls:** hover, confirm (main buttons), select (second buttons), back, switch on and off, tick (tabs, chips,
  sliders, the count-up), pause in and out, the wipe. `hud.js` plays these for every control in one place, by its kind.
- **Race:** the start lights, the messages (reward, laps, failed, warning, the rest), the race order (`ranks.js`: up and
  down for the followed truck, a soft flick when others swap), a full nitro bar, a slide ready to pay, low health and
  fire, the driver card, and the camera and radio notes.
- **Results:** the slam, a jingle for won, finished or out, and a ding when the time lands.
- **Lobby:** a friend arrives, leaves, gets ready or writes, and a copied link.

HUD sounds stay silent while their part is hidden (`onScreen`). They follow Sound, Master volume, Effects volume and
**Interface sounds**, except the start lights, which play with Interface sounds off too.

---

## 7. Rules

1. **The logo's language everywhere:** outline, gloss, round ends, hard shadow. Nothing flat or thin-lined in
   the game interface.
2. **Readable over anything:** every word over the 3D world has an ink outline and shadow, or sits on a pill
   or card. Check it over bright sand, sky and dark shade.
3. **Never colour alone:** rivals on the minimap differ by colour, so the place number and their positions
   must also say who is where. Toggles say ON or OFF in words.
4. **The corners stay clear:** each corner and the bottom middle hold one group, as in section 5. A new
   element goes in an existing group, or the layout in this guide changes first.
5. **Cheap to draw:** the HUD updates every frame. Change text and transforms only, never layout-heavy
   properties, in per-frame code. Bars move with `width` or `transform`; prefer `transform` for new ones.
   Write only what changed (`setText`, `setStyle` in `hud.js`): the same value again still repaints. The clock and
   minimap redraw about 30 times a second.
6. **Mild motion:** pops and fades under half a second, no flashing, no shaking text. The one exception is the race
   HUD's small shake on a crash or a landing. Its movement must never take a corner off the screen: check the three
   *Moved* states on the preview page.
7. **Yellow means the player** in the world and on the minimap. Gold and gloss are the interface's own colours.
8. **One layer at a time:** the results card and the race HUD never show together. The pause card is the
   exception, as it dims everything behind it.
9. **Developer things stay out of the player's way:** they keep their plain look and sit where the player won't
   look.

### 6c. Callouts

One system for every big message: `src/callouts.js` draws them all the same way and moves them with GSAP.
A message races in from the right edge with speed lines behind it, brakes above the health bar, and its letters
sway to a stop like a truck on soft springs. The letters come in oversized and glowing white, slam down to size, and
the white burns off into the colour letter by letter (`PUNCH`, `FLASH_*`). To leave it crouches back and launches
off to the right. One that is cut off is knocked up and fades. Long messages shrink to the right half of the
screen, so the truck stays clear. On touch screens they stand above the round buttons, and upright on the middle line of the screen. **Two colours:** yellow,
and red for bad news and warnings (WRONG WAY, PIT LANE RIGHT, POWERSLIDE FAILED). The ones that paid nitro
(STUCK IT, POWERSLIDE!, OVERTAKE) come in
with their wave (`src/nitroPortal.js`), so they cut in on anything but a warning. **Rule:** a new message gets no look or move of its own,
and a negative one is always red (`bad` in `callout`).

**Signal:** a message that stays because it wants something done has a glint running through it, like SOLO RACE in the
menu: every `setWarning` message (each letter also swells as it passes) and the skip prompt over the intro.

`src/game/raceCallouts.js` decides when to say the race ones; `node scripts/callouts.test.mjs` checks that.

| Message | Priority | When |
|---|---|---|
| STUCK IT | 1 | A real jump landed flat. Gives 50% nitro and the small wave |
| POWERSLIDE! | 1 | A good power drift and 0.45 s of clean driving out of it, no crash, spin or running off: 2 s or more sideways, about 15° on average, round 50° of bend, on the road, no hits, out with speed (`game/powerslide.js`). Gives 100% nitro and the black hole |
| POWERSLIDE FAILED | 1 | A slide that was meant (1 s or more, round 20° of bend) ruined by a crash, a spin or running off, during it or on the way out. Red, no nitro. One that just ends early says nothing |
| OVERTAKE | 1 | A rival goes from 4 m ahead to 4 m behind. Not in the first 3 s, at most every 2.5 s. Gives 10% nitro and a softer small wave |
| ENGINE ON FIRE, GET TO THE PIT | 2 | Health under 10%. Red |
| PIT LANE RIGHT | warning | On fire and close to the pit entry, unless WRONG WAY has something to say |
| GOOD AS NEW | 2 | Out of the pits, health full |
| (NAME) ELIMINATED | 2 | A truck blew up. For the player the results card follows: ELIMINATED in red, no confetti, RESTART, SPECTATE while others still race, MAIN MENU (online only BACK TO LOBBY and SPECTATE) |
| TWO LAPS REMAINING, ONE LAP REMAINING | 2 | Starting lap 2 and lap 3 |
| NEW BEST LAP | 2 | A lap beats the saved best, after the laps line. Not on the last lap (the results card says it) |
| NAME FINISHED | 2 | A friend or an AI rival finishes while you still drive |
| NAME LEFT | 2 | A friend leaves mid-race |
| WRONG WAY | 3, `setWarning` | Facing and driving back down the road for 1 s, until the truck is turned round. Not in auto-race |

One shows at a time, longer for a longer text. A higher priority cuts in. The rest wait, and are dropped when
old (2.5 s for priority 1, 5 s for 2). With interface animations off they simply appear and go.

Each plays one sound for its kind (`uiSound.js`), and nothing while it is hidden.

### 6d. The powerslide on the nitro bar

One bar for both. Cyan is the nitro you have; the gold part after it is what the slide you are in would add.

- **Growing:** gold runs from the end of the cyan towards full, and the label says DRIFT. How far it is comes from
  the same rules as POWERSLIDE! (`charge` in `game/powerslide.js`), so it is full exactly when the slide would pay.
  It holds back or shrinks while the slide is too shallow, too slow or not round a bend.
- **Ready:** full, with a gold glow. Now drive out cleanly.
- **Won:** the gold flashes into cyan and the tank is full.
- **Lost:** a slide that was meant (1 s or more, round 20° of bend) was ruined or ended too early: the part blinks red
  three times in 0.75 s and goes. The nitro already in the tank stays. Shorter slides just fade away.
- **Full tank:** the gold covers the last 40% of the cyan, so there is always room to show it.
- **Phones held upright:** the same on the ring round the puck.

---

## 8. Checking a change

1. On `ui.html`: every screen your change touches, at 1600×900, 3840×2160, 814×380 and 390×700.
2. In the game: drive a lap, pause, finish a race, and try auto-race. Watch for text over bright sand and
   anything that flickers.
3. `npx vite build` still passes.
4. Keyboard: Tab reaches every button and the focus ring shows.
5. Update this guide, and the preview page if a screen or state was added.
6. For anything bigger than a tweak, the producer has `ui-reviewer` (`docs/studio/agents/ui-reviewer.md`)
   check it: alignment at 2×, every size, the rules here, readability and motion. It reports; the maker fixes.

---

## 9. Open questions

1. **Font:** League Gothic is on trial since 24 Dec 2026, picked by the user. The start arch's texture still uses
   other fonts.
2. **Touch controls:** built, but only tried with simulated touches. Try them on a real phone: the one-thumb
   controller's distances and times, and sideways the sizes, the stick's reach and the button spread.
3. **Suspension gauges:** hidden from players since 19 Dec 2026. Bring them back as a player feature?
4. **The final logo** replaces `logo.webp` at the same size and shape (about 2:1).
5. **Sound for the interface:** done 2026-12-25 with ElevenLabs (section 6b).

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
| `index.html` | The loading screen's markup and styles, inline so it shows before any script runs. Also the developer panels' styles (tuner, placer, photo mode, stats), which keep their own plainer look. |
| `src/game/loading.js` | Drives the loading bar: the step names, how far each one is along, the fade out. |
| `src/game/raceFlow.js` | Decides what the HUD shows during a race (place, lap, times, start lights, finish). |
| `ui.html` + `src/uiPreview.js` | **Preview page, dev only.** Every screen with made-up data, no 3D world. Not in the build. |
| `public/textures/logo.webp` | The logo, 960 px wide. The full-size file is in `originals/textures/logo_temp.png`, which git ignores. |

### The preview page

Run `npx vite`, then open **http://localhost:5173/ui.html**. Buttons along the bottom switch screens: menu,
each start light, racing, nitro on and low, a callout, paused, paused and muted, finished, HUD off.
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
| `--gloss-cream` | cream gradient | Second buttons. The logo's "BOUNCE". |
| `--gloss-dark` | dark brown gradient | Switched-off toggles, quiet chips (BEST, SHIFT, debug starts). |
| `--chequer` | dark chequer, 14 px | The empty part of any bar or track. |
| `--panel` | see-through dark chequer, 22 px | Card and minimap backgrounds. |
| `--bubble` | italic 900 system font | The type for everything in the game interface. |

`--yellow` and `--magenta` in `index.html` are the game's prop colours (`src/palette.js`), used by the
developer panels. **Yellow means the player** in the world. In the interface, `--gold` is the loud colour, and
the player's own marker on the minimap is `YELLOW` from the palette.

The loading screen in `index.html` repeats a few of these values as plain colours, because it is styled before
`hud.css` loads. Change both together.

---

## 3. Type

- **One face:** the system's heaviest italic (`--bubble`). It is San Francisco on Apple devices and Segoe UI
  on Windows. No web font yet: picking one is an open question (section 9).
- **Capitals** for all labels and buttons. Numbers keep their own shapes: `2nd`, `km/h`.
- **Outlined text:** text over the 3D world always has an ink outline and a hard ink drop shadow, so it reads
  on sand, sky and shade alike:

  ```css
  -webkit-text-stroke: 7px var(--ink);
  paint-order: stroke fill;
  text-shadow: 0 4px 0 var(--ink);
  ```

  The stroke grows with the text: about 5 px at 14–17 px, 7 px at 30–70 px, 9–10 px above that.
- **Sizes** are fixed values at the 1600×900 baseline. The interface scale makes them follow the window
  (section 5, Screen sizes).

---

## 4. Parts

Every part has a fat ink outline, round ends and a hard shadow underneath, like the logo's letters.

| Part | Class | What it looks like | States |
|---|---|---|---|
| Main button | `.btn.btn-go` | Pill, `--gloss`, ink text, gloss streak along the top, 5 px ink shadow | Hover rises 2 px; pressed sinks 4 px onto its shadow; focus has a cream ring |
| Second button | `.btn.btn-alt` | The same in `--gloss-cream` | As above |
| Toggle, off | `.btn.is-off` | The same in `--gloss-dark` with cream text | Used for SOUND and MUSIC when off |
| Chip | `.chip`, `.lap`, `.finish-kicker` | Small pill, `--gloss`, ink text | None |
| Quiet chip | `.best`, `.nitro-key`, `.start-opt` | Small pill, `--gloss-dark`, cream text | `.start-opt` turns `--gloss` when chosen |
| Bar | `.load-bar`, `.nitro-track`, `.bar` | Pill track with `--chequer`, filled with `--gloss` and a gloss streak | Nitro: brighter with a glow when burning, faded when low |
| Card | `.pause-card`, `.finish-card` | 30 px round corners, 5 px ink border, `--panel`, 8 px ink shadow | None |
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
│ 2nd / 4                    ● ● ●                 1:42.18  │
│ LAP 2 / 3              start lights              0:38.04  │
│                                             BEST 1:01.77  │
│                                                           │
│                       STUCK IT (callout)                  │
│                                                           │
│                                                           │
│ ┌──────┐                                        87 km/h   │
│ │ map  │ ▮▮▮▮ (dev)    dev status    SHIFT ▰▰▰▰▱▱ NITRO   │
│ └──────┘                                                  │
└──────────────────────────────────────────────────────────┘
```

- **Top left, place and lap:** place (`2nd` large, `/ 4` small) with the lap chip under it.
- **Top right, times:** race time, lap time, best lap.
- **Top middle, the start lights:** three lamps that turn red one a second, then all green on GO, which
  pops and fades out. Lights only, no countdown number.
- **Upper middle, callouts** such as "STUCK IT", which pop in for about a second.
- **Bottom left, the minimap:** cream road with an ink outline, rivals as coloured dots, the player as a
  yellow arrow.
- **Bottom right, the speedometer and nitro bar.**
- **Bottom middle:** the small developer status line (controller, wheels down, camera, graphics backend).
- **Suspension gauges** (FL, FR, RL, RR): developer builds only, beside the minimap. Players don't see them.

Edge gaps are `--edge-x` and `--edge-y` (40 and 28 px at the baseline). The loading screen keeps 5% of the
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

How: `fitUi()` in `hud.js` sets `--ui` to the smaller of height ÷ 900 and width ÷ 1600, on load and on every
resize, and `hud.css` puts `zoom: var(--ui)` on `.hud` and `.pause`. On an ultrawide screen the height
decides, so the HUD keeps its size and the extra width stays open. The minimap canvas draws at the screen's
density times the scale, so it stays sharp.

**Rule:** no `vw` or `vh` in `hud.css` outside the phone media query. Zoom would scale them a second time.
Write a fixed size for 1600×900, and let the scale do the rest.

The loading screen runs before `hud.js`, so its sizes in `index.html` follow the window directly with
`min(…vw, …vh)`.

Check a change at 1280×720, 1600×900, 3840×2160 and 814×380.

### The other screens

| Screen | Where | Contents |
|---|---|---|
| **Loading** | Full screen, `index.html` | Bar with the current step and a percentage top left, logo bottom right. Fades out when the world is ready. |
| **Menu** | Dark panel down the left side | Logo, chequer, tagline, RACE (main), AUTO-RACE (second), debug start points. Scrolls if the window is short. |
| **Paused** | Centered card, on Esc | PAUSED, RESUME (main), SOUND, MUSIC, RESET CAR, RESTART RACE, MAIN MENU, a line of key hints. |
| **Finished** | Centered card | FINISH chip, total time, place and best lap, DRIVE AGAIN. The race HUD is hidden while it shows: results or HUD, never both. |

### Phones held sideways

Below 500 px of height, a media query at the end of `hud.css` makes everything a size down: smaller buttons,
speed, place, minimap (120 px) and cards, and the start lights move closer to the top. Check every change at
814×380 (an iPhone 14 Pro Max on its side) as well as at desktop size. Touch controls don't exist yet (section 9).

---

## 6. How code drives the HUD

`createHud()` in `src/hud.js` returns these methods. Everything else goes through them: no other file touches
the HUD's elements.

| Method | Called from | Does |
|---|---|---|
| `setMenuVisible(bool)` | `raceFlow.js` | Shows the menu and hides the gauges, or the reverse |
| `setRace({ phase, lights, lap, raceTime, lapTime, bestText, position })` | `raceFlow.js`, each frame | Race readout and start lights. `position` is `"2nd / 4"`, split into its two sizes here |
| `setSpeed(kmh)`, `setNitro(amount, active)`, `setBars([4])` | `truckVisuals.js`, each frame | Gauges. `setBars` only shows in dev builds |
| `setMinimap(points, x, z, yaw, others)` | `raceFlow.js`, each frame | Redraws the minimap canvas |
| `callout(text)` | `simulate.js` | Pops a callout for 1.1 s |
| `setPaused(bool)`, `setFinished(title, sub)` | `state.js`, `raceFlow.js` | Cards |
| `setMuted`, `setMusicOn`, `setOff`, `toggle`, `flash` | various | Toggles, HUD on/off (H), a dark flash |
| `onPlay`, `onAuto`, `onAgain`, `onResume`, `onResetCar`, `onRestart`, `onMenu`, `onMute`, `onMusic` | `raceFlow.js` | Button handlers |

`raceFlow.js` still passes `countdownLabel` to `setRace`, which ignores it. The start beeps still use it.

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
6. **Mild motion:** pops and fades under half a second, no flashing, no shaking text.
7. **Yellow means the player** in the world and on the minimap. Gold and gloss are the interface's own colours.
8. **One layer at a time:** the results card and the race HUD never show together. The pause card is the
   exception, as it dims everything behind it.
9. **Developer things stay out of the player's way:** they keep their plain look and sit where the player won't
   look.

---

## 8. Checking a change

1. On `ui.html`: every screen your change touches, at 1600×900, 3840×2160 and 814×380.
2. In the game: drive a lap, pause, finish a race, and try auto-race. Watch for text over bright sand and
   anything that flickers.
3. `npx vite build` still passes.
4. Keyboard: Tab reaches every button and the focus ring shows.
5. Update this guide, and the preview page if a screen or state was added.

---

## 9. Open questions

1. **Font:** the system font stands in. A rounded heavy display face closer to the logo's letters would bring
   the interface much nearer to it. It would need a licence that allows the web (for example the SIL Open Font
   Licence).
2. **Touch controls** for phones: none yet. They need a layout before anything is built.
3. **The developer status line** and the menu's debug start points: hide them in player builds?
4. **Suspension gauges:** hidden from players since 19 Dec 2026. Bring them back as a player feature?
5. **The final logo** replaces `logo.webp` at the same size and shape (about 2:1).
6. **Sound for the interface:** button clicks, the start lights and the loading bar have no sound design of
   their own yet.

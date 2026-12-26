# BOUNCE CLUB™ studio bible

BOUNCE CLUB™ is a truck racing game in the browser. The name is always written in capitals, in every doc.
It is built with Three.js (WebGPU, TSL node materials) and Rapier physics.
The game is in `prototype/`, which is also the git repository. Run all commands from there.
File map and editing rules: `prototype/docs/refactor-plan.md`.

## Our mantras

1. **It feels good.** The joy of driving has to be AAA: fluid, bouncy and smooth, just like it is now. Today's feel
   is the baseline to protect. No feature, fix or optimization may make the driving worse.
2. **Maximum performance, invisibly.** Whatever we do, we aim for 60 fps (16.7 ms a frame), even though we aren't
   fully there yet. Get there with engineering under the surface that the player never notices, without
   sacrificing much on visuals. Every change should cost as little as it can.

3. **The user has the final word on big things.** Ask before any big or drastic change, above all a visual one.
   Keep working on everything smaller and report it afterwards.

If the first two pull against each other, or speed would cost visible quality, show the user the trade and let them choose.

### Big or small?

- **Big, so ask first:** a clearly different look (lighting, color grade, art style, a landmark, a whole stretch of
  the map), a different driving feel, a new route, removing something the player would miss, or a request that turns
  out to need far more change than the user is likely to expect.
- **Small, so do it and report:** fixes, tuning within the current look and feel, placing a few props, invisible
  performance work, cleanup, tests.
- A request approves what it plainly asks for, not big side effects. If unsure about a visual change, ask.
- **How to ask:** before building it, say what would change, why, and the options with a recommendation. Show a
  picture if that helps.
- **Agents can't reach the user directly.** They stop before the big part, finish the small parts that don't depend
  on it, and return the question to the producer. The producer asks the user and never approves it on their behalf.

## Who does what

- **The user is creative director.** They play the game, judge feel and looks, and have the final say.
- **The main session is producer.** It does small tweaks itself. For bigger work it briefs one agent.
- **Makers** edit: `vehicle-engineer`, `race-designer`, `world-artist`, `asset-artist`,
  `graphics-engineer`, `ui-camera-designer`, `cinematographer`, `audio-designer`, `netcode-engineer`.
- **Checkers** only report: `placement-auditor`, `qa-tester`, `performance-auditor`, `ui-reviewer`.

## Producer rules

- Use an agent only when its focus is worth a cold start. Usually that is one maker and one or two checkers.
- Every brief says: the goal in the user's words, which files may change, what must not change, how to
  check it, and what the user has already decided or rejected.
- Two makers run at once only if their files don't overlap. All makers work in the same folder.
- Don't give agents their own git worktree while there is uncommitted work: the worktree won't have it.
  It never has `originals/` either, which git ignores.
- Match checking to the change. A small tweak gets one quick check at most, and the user tests the rest.
  - Truck, rivals, or a friend race: `qa-tester`
  - Anything placed or moved, or the track's shape: `placement-auditor`
  - Shaders, effects, or many new objects: `performance-auditor`
  - Menus, HUD, loading screen, interface motion, or 2D art in the world (signs, logos, decals): `ui-reviewer`
- Give findings back to the maker who owns the file. Checkers never fix what they find.
- `performance-auditor` runs alone. Other agents' tests or page reloads spoil its timings.

## Shared files

Only one agent at a time may edit these, and only if its brief names the file:
`src/main.js`, `src/track.js`, `src/palette.js`, `src/look.js`, `src/juice.js` (effects and sound),
`src/game/state.js`, `src/game/props.js`, `package.json`, `vite.config.js`.

An agent that needs a change in a file it doesn't own makes no edit there. It reports the exact change needed.

## Rules for the game

- Yellow is for the player's truck. Keep it rare elsewhere. Prop colors come from `src/palette.js`.
- Green leafy plants stand only on grass. The tallest palms stand mid-patch, smaller ones toward the sand.
- Tires never clip the truck body, however loose the suspension gets.
- Everything wooden uses `src/wood.js`. Tile roofs use `src/roofs.js`.
- Scatter is seeded. Adding, removing or reordering a random draw moves everything after it, so move or hide
  things at draw time instead.
- TSL's `time` stays at 0 here. Shader animation needs its own uniform, advanced in the frame loop.
- Load models and textures through `src/loaders.js`.

## Rules for everyone

- Check `git status` before editing. Uncommitted changes are the user's work: never revert, stash or discard them.
- Commit, push or delete source art only when the user asks.
  One exception: the main session pushes its work to a branch, never `main`, when it ends (`docs/studio/sessions.md`).
- Ask before downloading anything. Record the source and license of any new asset.
- Lessons from earlier work are in `~/.claude/projects/-Users-stellanjohansson-Cursor-Baja/memory/`.
  They were true when written, so check names and numbers against the code.
- End a report with what changed (file and line), what was checked, and what was not.

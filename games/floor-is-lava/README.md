# Floor Is Lava

The living room floor has turned to lava. The runner goes right on their own;
your only move is jumping from couch to table to bookshelf. Fall in and the
level restarts instantly. 15 levels, each 30 to 60 seconds on a clean run.

## Run it

- Double-click `index.html`, or
- from the repo root, `npm start` and open the arcade.

Controls: Space, Up, W, a click, or a tap. A tap is a small hop; hold for a
higher, longer jump. M mutes, R restarts the attempt, Esc goes to the level
list.

## Tune it

Every number is in `js/config.js`. After changing anything, run the verifier:

```
node games/floor-is-lava/tests/verify.js --table
```

It replays every level with the game's own physics and fails if a gap is out
of reach, a jump has too small a window, a level can't be finished, or a
clean run falls outside 30 to 60 seconds. `--table` prints each level's
speed, length, and how tight its jumps are.

What to change first:

- **Too hard overall:** lower a level's `speed`, widen its `width` range, or
  lower the top of its `gap` range (gaps are a share of the longest possible
  jump, so 0.85 means "nearly a full jump"). `physics.coyoteTime` and
  `physics.jumpBuffer` make jumps more forgiving.
- **Too easy:** the reverse, plus raise `moving.chance` or `sinking.chance`,
  or shorten `sinking.delay`.
- **Jump feel:** `jumpVelocity` sets the smallest hop; `maxHoldTime` and
  `holdGravityScale` set how much extra a held jump gives. Gaps scale with
  the jump, so the levels stay fair when you change these.
- **A level's layout:** change its `seed` for a new layout with the same rules.

## Files

```
index.html, style.css
js/config.js    every tunable number and the 15 levels
js/model.js     physics, level generation, saves (no drawing, runs in Node)
js/audio.js     synthesized sound effects
js/game.js      screens, input, and drawing
tests/verify.js the level checker
```

Progress is saved in `localStorage` under `floorislava.*`.

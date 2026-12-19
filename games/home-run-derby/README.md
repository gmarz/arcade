# Home Run Derby Pro 2027

A browser home run derby. You're always the batter. You get 25 pitches and
only home runs count. There's no clock: pitches come automatically, and N
calls for the next one sooner.

## Modes

- **Pitcher Challenge**: pick a roster, then clear each pitcher's home run
  target to unlock the next one. The round ends early, as a loss, once the
  pitches left can't reach the target (`round.endWhenOutOfReach`). Each roster
  is its own 8-level ladder with its own progress and champion title:
  - **Today's Aces**: today's MLB pitchers, Logan Webb up to Tarik Skubal.
  - **Hall of Fame**: the greatest of all time, ranked, with #1 as the final
    boss: Sandy Koufax (#8), Lefty Grove, Christy Mathewson, Cy Young, Randy
    Johnson, Greg Maddux, Pedro Martinez, and Walter Johnson (#1). Speeds for
    pitchers from before radar guns are estimates.

  Progress and best scores are saved. Saves from before rosters existed count
  as Today's Aces progress.

  **Spoiler:** beating the Hall of Fame unlocks a hidden bonus round against
  Babe Ruth, "The Babe" (an ace lefty before he was a slugger). He gives no
  location hint, the least reaction time, and the most movement in the game;
  3 home runs off him earns the BEAT THE BABE title. He's the `babe` roster in
  `js/config.js` (`hidden: true`, `unlockedBy: 'hof'`).
- **Points and bats** (Pitcher Challenge): every home run earns points, more
  the farther it goes (330 ft ≈ 10, 450 ft ≈ 34). You keep them even if you
  lose the round. Spend them in the **Bat Shop** (pitcher select screen, the
  pause menu mid-round, or press B) on five upgrades, bought in order:
  Marucci CATX, Louisville Slugger, Rawlings Icon, Easton Hype Fire, and
  Soldier Tank. A bat bought mid-round is in your hands when you resume. Each
  one has a bigger barrel (harder to whiff), a more forgiving sweet spot, and
  more power, and looks flashier than the last. Metal bats ping instead of
  crack. Swing any bat you own. The best bat turns roughly 5 home runs into 10
  against a final boss, but timing windows never change, and The Babe stays
  out of reach.
- **Player vs Player**: 2–4 players (`versus.maxPlayers`) enter their names and
  pick a pitcher (any from either roster, unlocked or not) and how many pitches each
  player gets (5 to 25 in steps of 5, `versus.pitchCountStep`). Each player bats
  one round in turn, passing the device between rounds. Most home runs wins; a tie
  goes to the longest home run, and if that's tied too the players share the
  win. Everyone swings the wood bat, so it's fair. Versus rounds don't affect
  Pitcher Challenge progress or points. Names and the
  last pitcher are remembered for next time.

## Run it

Play it through the Arcade (see the README at the repo root): run `npm start`
there and pick it from the portal, on this computer or an iPad on the same
Wi-Fi. You can also just double-click `index.html`; the game doesn't need the
server. Saved progress is per address, so progress from the double-clicked
file doesn't carry over to the Arcade (or vice versa).

| Action | Mouse / keyboard | Touch |
|---|---|---|
| Aim the sweet spot | Move the mouse | Drag anywhere (relative, so your finger never covers the ball) |
| Swing | Click or Space | SWING button, or a quick tap |
| Next pitch now | N or Enter | NEXT button |
| Pause / quit | P or Esc (Q quits while paused) | ❚❚ button |
| Mute | M | 🔊 button |

## Files

- `js/config.js`: **every tunable number** (the only file you need for balancing)
- `js/model.js`: pure game logic: pitch generation, the hitting model, round rules, save progression
- `js/game.js`: rendering, input, and screens
- `js/audio.js`: synthesized Web Audio sound effects
- `tests/verify.js`: checks for the model and round rules
- `game.json`: how the Arcade lists the game
- `thumbnail.png`: the Arcade card image

## Verify

```
node tests/verify.js
```

This checks that a perfect swing is a home run against every pitcher (2,000
pitches each), that swings 90+ ms early or late never are, that early pulls,
late goes the other way, under is a pop-up, and over is a grounder, that a round
ends after 25 pitches (and not before, however long it takes), or early once
the target is out of reach,
that unlocking works, and that Player vs Player standings and tiebreaks rank
correctly.

## How hitting works

Everything is deterministic: the same swing on the same pitch always gives the
same result.

- **Timing** (swing time minus when the ball crosses the plate) sets the spray
  angle. Early pulls to left field and late goes to right field. Beyond
  `foulWindowSec` the ball is foul, and beyond `contactWindowSec` it's a whiff.
- **Vertical offset** between the sweet spot and the ball sets the launch angle.
  With the bat under the ball you get a pop-up, and on top of it a grounder.
- **Closeness** in timing, height, and side-to-side sets the exit velocity.
- **Carry** = exit velocity² / `carryDivisor` × a launch-angle factor. A fair
  ball is a home run if its carry reaches the fence at that spray angle (330 ft
  down the lines, 400 ft to center).

## Tuning (all in `js/config.js`)

**Too hard? Change these first:**

0. `assist.previewLocation` (default on) flashes where the pitch will cross
   during the windup and hides it on release. Each pitcher's `previewFuzzIn`
   sets how rough that hint is: 0 is the exact spot (Logan Webb), and larger
   values show a "somewhere in here" zone up to that many inches off. It's the
   main difficulty lever, rising level by level and higher in the Hall of
   Fame. Add `previewLocation: false` to a pitcher to hide the hint entirely.
1. `pitch.timeScale` (default 2.0) slows every pitch. Raising it to 2.3 gives
   noticeably more reaction time everywhere.
2. `hit.contactRadiusZFt` and `hit.launchRangeDeg`. A bigger radius or a
   smaller range gives a more forgiving vertical window (the hardest part with
   a mouse).
3. `hit.timingPenalty` (lower) and `hit.foulWindowSec` (higher) widen the
   timing window for home runs.
4. Per pitcher: raise `tempo`, or lower `movement`, `spread`, or
   `previewFuzzIn`.
5. A pitcher's `target` (under `rosters` in `js/config.js`) lowers the home run
   requirement. To change or reorder a roster, edit its `pitchers` list.

**Too easy?** Do the reverse. The per-pitcher knobs (`tempo`, `movement`,
`spread`, arsenal `weight`s) are the cleanest way to change one level without
affecting the others.

Other useful knobs:

- `looks`: each pitcher's cartoon look (skin, hair, beard or mustache, cap
  and trim colors, build), shown on the pitcher cards and on the mound.
- `bats`: each bat's `cost`, `barrel`, `forgiveness`, `powerMph`, and colors
  (`look`). `points.*`: how much a home run is worth. To see what a bat does,
  pass it to `expectedHomeRuns` in `tests/difficulty.js`.

- `hit.latencyCompSec`: if most of your swings read "late" even when they
  feel on time, raise it a little (your display or input adds lag).
- `pacing.*`: windup length, delay between pitches, and how long the flight
  cutaway lasts, which set how long a round takes.
- `park.lineFt` / `park.centerFt`: fence distances.
- `music.*`: background music on/off, volume, tempo, and how much it dips
  while the crowd cheers. The music is an original 80s arena-rock loop
  synthesized in `js/audio.js`.
- `pitchTypes.*`: break (in inches) and how late each pitch moves.

After changing hitting or park numbers, run `node tests/verify.js` to make sure
a perfect swing is still a home run.

To see how hard each pitcher is, run `node tests/difficulty.js`. A simulated
batter (beginner, average, good) swings at thousands of pitches and it prints
expected home runs per round for every pitcher. It's a model, so use it to
compare pitchers, then confirm by playing. `tests/verify.js` uses it to check
that each ladder gets harder level by level, that every Hall of Fame level is
harder than the same Today's Aces level, that a beginner can beat level 1, and
that only a good player beats the final bosses.

Progress is saved in localStorage. Use **Reset progress** on the pitcher select
screen to clear it. Opening `index.html#debug` exposes a read-only `window.HRD`
for automated playtesting.

# Pocket Links

Nine holes of top-down golf, par 36. Play alone, pass the device between up
to 4 players, or send a link and play online. Stroke play: lowest total wins.

## Run it

**With the server** (local and online play), from the repo root:

```
npm install   # nothing to install; the arcade has no dependencies
npm start     # http://localhost:8080, or set PORT
```

Open the arcade and pick Pocket Links, or go straight to
`http://localhost:8080/games/pocket-links/`. Other devices on the same Wi-Fi use
the address the server prints.

**Without a server** (local play only): double-click `index.html`. Online
shows as unavailable with a one-line reason; everything else works. The same
happens on the GitHub Pages copy of the arcade.

## Play

- **Aim:** move the mouse (or drag on a touch screen). The line and target show
  where the club lands with a full, straight shot.
- **Swing:** click (or tap, or Space) to start the meter, again to set power,
  and once more on the green mark for accuracy. Early hooks left, late pushes
  right, in proportion to the miss.
- **Clubs:** the game picks one for the distance; change it with the arrows in
  the top bar or Up/Down. On the green it's the putter, with aim and power only.
  Little arrows on a green show which way it slopes.
- Water and out of bounds cost a penalty stroke, replayed from the same spot.
  Ten strokes on a hole picks you up with 10.
- Everyone tees off in order, then whoever is farthest from the hole plays.

**Online:** choose "Play online" and enter your name. To start a round, pick
1, 3, or 9 holes and create it; you get a 4-character code and a link. Friends
either open the link, or choose "Play online" and type the code under "Join a
round" (up to 4 players). You start the round when everyone's in. If
someone's connection drops, they reopen the link to get their seat back. If the
player whose turn it is has been away for a minute, the host gets a button to
skip them (they score 10 on that hole). The server runs every shot with the
same physics, so everyone sees the same thing.

## Tune it

Every number is in `shared/config.js`; the holes are plain data in
`shared/holes.js`. After changing anything, run:

```
node games/pocket-links/tests/verify.js
```

It fails if a club stops landing near its distance, a hole can't be played in
par or better with ideal shots (calm and in the strongest wind), a hole's
yardage leaves its par range, or the rules break.

What to change first:

- **Too hard:** widen the club `window`s (accuracy), lower
  `accuracy.degreesPerWindow` (smaller misses), slow the meter
  (`meter.powerSeconds`, `meter.accuracySeconds`), raise `green.captureSpeed`
  or `green.cupRadius` (more putts drop), or lower `wind.maxMph`.
- **Too easy:** the reverse, plus a harsher rough (`lies.rough.distance`,
  `lies.rough.window`) and faster greens (lower `lies.green.friction`).
- **Distances:** each club's `carry`, and `roll` for how far it runs out.

## Put it online

Online rounds need the arcade server running somewhere public; GitHub Pages
can't run it. The arcade's README has step-by-step instructions for Render's
free plan ("Put the arcade online"): connect the GitHub repo, use `npm start`,
and share the address it gives you.

## Files

```
index.html, style.css
shared/config.js    every tunable number
shared/holes.js     the nine holes
shared/physics.js   ball flight, roll, putting (pure functions)
shared/rules.js     turns, scoring, rounds; also the online rules the server runs
js/audio.js         synthesized sound effects
js/game.js          menus, the swing, the camera, and drawing
tests/verify.js     physics, rules, and course checks
tests/online.js     a 4-player online round through the real server
```

Best rounds are saved in this browser under `pocketlinks.*`.

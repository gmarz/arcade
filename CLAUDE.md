# Arcade

A local web server and portal for playing our browser games on any device on
the home network. Games live in `games/<id>/`: Home Run Derby Pro 2027
(`games/home-run-derby/`), Floor Is Lava (`games/floor-is-lava/`), Pocket
Links (`games/pocket-links/`), and Spades (`games/spades/`); the last two have
online play. See README.md for the full
layout and how to add a game.

## Live copy: don't touch it

- `~/code/arcade-live` is a git worktree on the `live` branch, served by
  `npm start` on port **8080**. That's what the iPads load.
- **Never edit files in `~/code/arcade-live`.** The server reads files fresh on
  every request, so any edit there goes live immediately. Make all
  changes here in `~/code/arcade` on `main`.
- **Don't stop or restart the live server, or change its port, without asking.**
  Someone may be mid-game, and saved progress is per origin (host + port), so
  moving off 8080 hides their progress.
- Test changes with a second server: `npm start -- --port 8081`.
- **When the user asks to release, in any words ("release", "ship it", "push it
  live", "put it on the iPads"), release right away without asking again:**
  1. If `~/code/arcade` has uncommitted changes, stop and ask whether to commit
     them first (never commit on your own as part of a release).
  2. Run `npm test` in `~/code/arcade`; if anything fails, stop and report.
  3. Run `git -C ~/code/arcade-live merge --ff-only main`. If it can't
     fast-forward, stop and report; never force it or edit the live copy.
  4. Run `git -C ~/code/arcade push origin main live`. GitHub Pages publishes
     `live` to https://gmarz.github.io/arcade/ a minute or two later. Never
     force-push. If the push fails, report it; the local release still stands.
  5. Report what was released (`git -C ~/code/arcade-live log --oneline`). Game
     and portal changes take effect on the iPads' next load. If the release
     touched `server/server.js`, tell the user the live server needs a restart;
     don't restart it yourself.
- Only push to GitHub as part of a release.
- Don't release unless the user asks for it. If it's unclear whether they want
  a release or just a commit or a test, ask.
- Roll back a release: `git -C ~/code/arcade-live reset --hard HEAD@{1}`. Ask
  before pushing a rollback to GitHub, since it needs a force-push.

## Commits

- Don't commit unless the user says to. Make the change, leave it
  uncommitted, and say it's ready. A request like "commit after each change"
  covers only the work it came with.
- Every commit stamps a version, `YYYY.MM.DD.N` (the Nth commit that day), into
  `games/home-run-derby/js/version.js`, and onto the script and stylesheet
  links in `index.html` and the game's `index.html` (`?v=...`), via
  `.githooks/pre-commit`. It needs
  `git config core.hooksPath .githooks` (set in this clone). Don't edit
  `version.js` or those `?v=` values by hand, and don't skip the hook (`--no-verify`).

## Online play

- Online rounds go through the arcade server: `server/ws.js` (WebSockets on the
  standard library), `server/rooms.js` (rooms, seats, turns), and
  `portal/online.js` in the browser. See README.md, "Online play".
- The server is the authority: clients send moves, the game's rules module
  (named by `"online"` in its `game.json`) decides results. Never trust a
  client's result.
- Rule modules load fresh for each new room, but changes to `server/*.js` need a
  live server restart, and a restart ends online rounds in progress.

## Constraints

- Vanilla JavaScript and HTML canvas. No frameworks, no build step, no npm
  dependencies (server included: Node standard library only).
- Each game must also run when its `index.html` is double-clicked (file://), so
  use relative paths and plain `<script>` tags, not ES modules.
- Every game's `localStorage` keys get a game-specific prefix (all games share
  one origin). Home Run Derby uses `hrdp2027.*`, Floor Is Lava `floorislava.*`,
  Pocket Links `pocketlinks.*`, Spades `spades.*`.
- Home Run Derby: every tunable number belongs in `games/home-run-derby/js/config.js`;
  the hitting model stays pure in `js/model.js`, separate from rendering.
- Floor Is Lava: every tunable number belongs in `games/floor-is-lava/js/config.js`;
  physics and level generation stay pure in `js/model.js`, separate from drawing.
- Pocket Links: every tunable number belongs in `games/pocket-links/shared/config.js`
  and the holes in `shared/holes.js`; physics and rules stay pure in `shared/`,
  which the server also runs for online rounds.
- Spades: numbers in `games/spades/shared/config.js`; rules and computer players
  stay pure in `shared/rules.js`, which the server runs for online games. Its
  `view()` must never send a player anyone else's cards or the deck's seed.
- No audio files: sounds and music are synthesized with the Web Audio API.

## Testing

- `npm test` runs the server tests and every `games/*/tests/*.js`. Keep them passing.
- For browser checks, drive headless Chrome over the DevTools protocol. **Always
  pass `--mute-audio`**: the game makes sound, and an unmuted test once played
  through the user's speakers. To judge audio, render it offline
  (`Sound.renderCrowd`, `Sound.renderMusic`) to a WAV the user can play.
- `index.html#debug` exposes a read-only `window.HRD` for automated playtesting.
- Home Run Derby difficulty: `node games/home-run-derby/tests/difficulty.js` prints
  expected home runs per pitcher from a simulated batter. After changing pitchers
  or hitting numbers, keep the ladders getting harder level by level and Hall of
  Fame harder than Today's Aces (`tests/verify.js` checks this). The model
  overrates real players, so anchor tuning on Logan Webb as he is today.
- Put scratch scripts and screenshots outside the repo.
- Floor Is Lava levels: `node games/floor-is-lava/tests/verify.js --table` replays every
  level with the game's physics (reach, jump windows, a full run, 30-60s) and
  prints how tight each level is. Keep it passing after any change to
  `config.js` or `model.js`.
- Pocket Links: `tests/verify.js` checks clubs, lies, the course (par or better
  with ideal shots, calm and windy), penalties, turn order, and round lengths;
  `tests/online.js` plays a 4-player online round through the real server.
- Spades: `tests/verify.js` checks dealing, legal plays, scoring, seats, hidden
  cards, and 300 games with computers; `tests/online.js` plays a whole online
  game through the real server.

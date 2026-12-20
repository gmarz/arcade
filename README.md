# Arcade

A local web server and portal for playing our browser games on any device on
your network: this computer, an iPad, phones. Games live in `games/`, one
folder each; the portal lists whatever it finds there.

Current games:

- **Home Run Derby Pro 2027** (`games/home-run-derby/`)
- **Floor Is Lava** (`games/floor-is-lava/`)
- **Pocket Links** (`games/pocket-links/`), with online play
- **Spades** (`games/spades/`), with online play and computer players

## Play

```
npm start
```

That prints the addresses to use:

```
  On this computer:   http://localhost:8080/
  On iPad / phone:    http://192.168.x.x:8080/
```

On the iPad, open the second address in Safari (same Wi-Fi as this computer).
The portal also shows that address when you open it on this computer.

- **Make it feel like an app:** in Safari tap Share → Add to Home Screen. The
  Arcade then opens full screen with its own icon.
- **No sound on the iPad?** Check the ringer/silent switch (or Control Center's
  silent mode): iPad Safari mutes web audio while silenced. Tap the screen once
  after the game loads; browsers only allow sound after a tap.
- **macOS asks to allow incoming connections for node:** allow it, or the iPad
  can't connect.
- Other options: `npm start -- --port 9000` for a different port,
  `npm start -- --host 127.0.0.1` to keep it to this computer only.

Needs Node 18 or newer. There are no dependencies to install.

## Playing while you work on it

Players use a separate copy so edits never reach them half-finished:

- `~/code/arcade-live` is a git worktree on the `live` branch. Run the server
  there (`npm start`, port 8080) for everyone to play.
- Make changes here in `~/code/arcade` and try them on a second server:
  `npm start -- --port 8081`.
- To release: commit on `main`, run `npm test`, then
  `git -C ~/code/arcade-live merge --ff-only main`. iPads pick it up the next
  time they open a game or reload. Only changes to `server/server.js` need the
  live server restarted.
- To undo the last release: `git -C ~/code/arcade-live reset --hard HEAD@{1}`.
- Keep the live server on port 8080: saved progress is tied to the address,
  port included.
- Lost the live folder? `git worktree add ../arcade-live live` recreates it.

## Layout

```
index.html         the portal: the landing page that lists the games
server/server.js   the web server (Node standard library only)
server/ws.js       WebSocket support for online play, also standard library only
server/rooms.js    online rooms: lobby, seats, turns, reconnecting
portal/            the portal's styles, script, icons, games.json, and online.js
games/<id>/        one folder per game, served at /games/<id>/
tests/             server tests, plus a runner for every game's tests
.githooks/         stamps the version on every commit
```

The server only serves `index.html`, `portal/`, and `games/`, never the rest of the repo, and
only answers GET and HEAD (plus WebSocket connections on `/ws` for online play). Files are sent with `no-cache`, so after you edit a
game, reloading on the iPad picks up the change.

## Online play

Games can offer online rounds through the arcade server: one player creates a
round and gets a link like `/games/<id>/?room=K7QF`, friends open it and join
the lobby (up to 4), and the host starts. The server decides everything:
players only send their moves, the server runs the game's rules, and everyone
gets the same result at the same time.

What the framework handles for every game:

- Room codes, the lobby, and closing it once the round starts.
- Seats: each player's browser keeps a seat token, so a refresh or a dropped
  connection reopens the same link back into the same seat.
- Turns: moves out of turn are rejected.
- If the host leaves for 15 seconds, the next player becomes host. If the
  player whose turn it is has been away for 60 seconds, the host can skip them.
- Rematch with the same players and link.
- Rounds live in the server's memory and are deleted after an hour without
  play. Restarting the server ends any round in progress.

Online play needs the server: from a file or on GitHub Pages, games show online
as unavailable and local play still works.

### Adding online play to a game

1. Write the game's rules as plain JS that loads both as a `<script>` and as a
   Node module (see `games/pocket-links/shared/rules.js`). It exports:
   `minPlayers`, `maxPlayers`, `options(raw)`, `setup({ players, options, seed })`,
   `turn(state)`, `act(state, seat, action, { host })`, `skip(state, seat)`,
   `isOver(state)`, and optionally `view(state, seat)`. State is plain JSON.
2. Point to it from `game.json`: `"online": "shared/rules.js"`. The server loads
   it fresh for each new room, so rule changes don't need a restart.
3. In the page, load `../../portal/online.js` and use `ArcadeOnline`:
   `check()` (can we play online here?), `connect(gameId, handlers)`, then
   `create`, `join`, `resume`, `start`, `act`, `skip`, `rematch`, `leave`.

## Put the arcade online

GitHub Pages serves the games, but it can't run the server, so online rounds
need a Node host. [Render](https://render.com)'s free plan works:

1. Sign in to Render with your GitHub account.
2. **New → Web Service**, and pick the `arcade` repository.
3. Settings:
   - **Branch:** `live`, so it updates when you release.
   - **Runtime:** Node.
   - **Build command:** `npm install` (there's nothing to install, but Render wants one).
   - **Start command:** `npm start`.
   - **Instance type:** Free.
4. **Create Web Service.** After a minute or two you get an address like
   `https://arcade-xxxx.onrender.com`. Share that; online round links work from it.

Render sets `PORT` and the server reads it. Each push to `live` redeploys,
which ends online rounds in progress. The free plan sleeps after 15 minutes
without visitors, and the first visit after that takes about a minute to wake.
Saved progress is per address, so it's separate from the home server's.

## Version

The version is `YYYY.MM.DD.N`: the date of the latest commit and which
commit of that day it is, so `2026.12.19.9` is the ninth commit on December
19, 2026. Home Run Derby shows it in the corner of every screen. A git hook
updates it on every commit and adds it to the script and stylesheet links
(`js/game.js?v=2026.12.19.9`), so browsers load the new files right after a
release instead of a cached copy. Turn the hook on once per clone:

```
git config core.hooksPath .githooks
```

## Adding a game

1. Make a folder in `games/` with a lowercase, URL-safe name, e.g.
   `games/space-blaster/`. The name becomes its URL: `/games/space-blaster/`.
2. Put the game's `index.html` and files in it. Use **relative paths** for
   everything (`js/game.js`, not `/js/game.js`) so the game works both inside
   the Arcade and when opened on its own.
3. Add a `game.json`:

   ```json
   {
     "title": "Space Blaster",
     "description": "One line for the portal card.",
     "entry": "index.html",
     "thumbnail": "thumbnail.png",
     "orientation": "landscape",
     "players": "1-2",
     "tags": ["arcade"]
   }
   ```

   Only `title` is required. `entry` defaults to `index.html`; `thumbnail` is a
   16:9 image in the game folder; `orientation` is `landscape`, `portrait`, or
   `any`.
4. Reload the portal. No server restart needed. A folder with a missing or
   broken `game.json` is skipped, with a warning in the server's output.
5. Run `npm run games-list` to update `portal/games.json`, the list the portal
   uses on a static host like GitHub Pages, where there's no server to ask.
   `npm test` fails until you do.

### Order and hide games

`games/lineup.json` sets the order on the portal and which games are hidden:

```json
{
  "order": ["home-run-derby", "floor-is-lava"],
  "hidden": []
}
```

Use the game's folder name. Games missing from `order` come after the listed
ones, by title. A hidden game is left off the portal but still plays at its own
URL. After editing it, run `npm run games-list` so the GitHub page matches.

Conventions that keep games from stepping on each other:

- **Prefix `localStorage` keys** with the game's name. Every game served by the
  Arcade shares one origin, so `best` in one game would overwrite `best` in
  another. (Home Run Derby uses `hrdp2027.*`, Floor Is Lava `floorislava.*`,
  Pocket Links `pocketlinks.*`, Spades `spades.*`.)
- **Link back to the portal** with `location.href = '../../'` (a relative path,
  so it also works when the arcade lives under a subfolder), shown only when
  `location.protocol !== 'file:'`, so the button doesn't appear when the game
  is opened as a file.
- **Tests:** any `games/<id>/tests/*.js` file runs with `npm test`; it should
  exit non-zero on failure.

## Test

```
npm test
```

Runs the server tests (game discovery, routing, that `portal/games.json` is up
to date, and that nothing outside `index.html`, `portal/`, and `games/` can be
fetched), the online framework tests (rooms, turns, reconnecting, host handoff,
skipping, expiry, and WebSocket framing, using a tiny test game), and every
game's tests. The online tests use Node's built-in WebSocket client, so they
need Node 22 or newer.

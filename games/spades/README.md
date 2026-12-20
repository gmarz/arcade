# Spades

The partnership card game. You and your partner (across the table) bid how
many tricks you'll take; make it and score, miss it and lose points. Play
with three computers, or online with up to 3 friends, with computers in any
empty seats.

## Run it

**With the server** (computers and online), from the repo root:

```
npm install   # nothing to install; the arcade has no dependencies
npm start     # http://localhost:8080, or set PORT
```

Open the arcade and pick Spades, or go to `http://localhost:8080/games/spades/`.

**Without a server:** double-click `index.html` to play with computers. Online
shows as unavailable; the same goes for the GitHub Pages copy.

## Play

- **Bidding:** pick how many tricks you think you'll take (the game suggests a
  number from your hand), or Nil: you promise to take none, for 100 points.
  With Blind Nil on, you can bid it before looking at your cards, for 200.
- **Playing:** follow the suit that was led if you can. Spades beat every
  other suit, and can't be led until one has been played. Highest spade wins
  the trick, or else the highest card of the suit that was led.
- **2s are spades** (a rule option, off unless you turn it on): all four 2s
  play as the highest spades, in the order 2♥, 2♦, 2♣, 2♠, then the ace of
  spades and down. A 2 doesn't follow its printed suit, and counts for
  breaking spades. In your hand they sort with the spades and wear a small ♠.
- **Scoring:** a team that makes its bid scores 10 a trick, plus 1 for each
  extra trick (a bag); every 10 bags costs 100. Missing the bid loses 10 a
  trick. First to the target (250, 300, or 500) wins; a team at −200 loses.

**Online:** choose "Play online", enter your name, and create a game; you get a
4-character code and a link. Friends open the link, or choose "Play online"
and type the code. In the lobby the host picks the rules, and with two people,
whether they're partners or opponents. Computers fill the empty seats. If
someone drops, they reopen the link to get their seat and cards back. If the
person whose turn it is is away for a minute, the host can have the computer
play for them until they return.

## Tune it

Numbers are in `shared/config.js`: points for tricks, bags, and Nil, the
bag limit, the losing score, the target choices and defaults, the computers'
names and how readily they bid Nil, and animation speed. After changing
anything, run:

```
node games/spades/tests/verify.js
```

## Files

```
index.html, style.css
shared/config.js   every tunable number
shared/rules.js    dealing, bidding, tricks, scoring, the computer players;
                   also the online rules the server runs
js/audio.js        synthesized sound effects
js/game.js         menus, the table, and drawing
tests/verify.js    rules, scoring, and 300 computer games
tests/online.js    a whole online game through the real server
```

Your wins are counted in this browser under `spades.*`.

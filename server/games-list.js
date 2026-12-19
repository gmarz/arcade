// Writes portal/games.json, the game list the portal falls back to on a static
// host like GitHub Pages, where /api/games doesn't exist. Run it after adding a
// game or editing a game.json: npm run games-list
'use strict';

const fs = require('fs');
const path = require('path');
const { listGames } = require('./server.js');

const FILE = path.join(__dirname, '..', 'portal', 'games.json');

// Same list as /api/games, with paths relative to the portal page.
function staticGamesJson() {
  const games = listGames().map((g) => ({
    ...g,
    url: g.url.replace(/^\//, ''),
    thumbnail: g.thumbnail && g.thumbnail.replace(/^\//, ''),
  }));
  return JSON.stringify({ games }, null, 2) + '\n';
}

if (require.main === module) {
  fs.writeFileSync(FILE, staticGamesJson());
  console.log(`Wrote ${path.relative(process.cwd(), FILE)}`);
}

module.exports = { FILE, staticGamesJson };

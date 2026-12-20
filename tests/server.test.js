// Checks the arcade server: game discovery, routing, and that it never serves
// files outside portal/ and games/. Run with: node tests/server.test.js
'use strict';

const http = require('http');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createServer, listGames } = require('../server/server.js');
const { FILE: GAMES_JSON, staticGamesJson } = require('../server/games-list.js');

let passed = 0;
let failed = 0;
function check(name, ok, detail) {
  if (ok) { passed++; console.log(`  ok    ${name}`); } else { failed++; console.log(`  FAIL  ${name}${detail ? `\n        ${detail}` : ''}`); }
}

// Raw request so paths like /../ reach the server unnormalized.
function get(port, reqPath, method = 'GET') {
  return new Promise((resolve, reject) => {
    const req = http.request({ host: '127.0.0.1', port, path: reqPath, method }, (res) => {
      let body = '';
      res.on('data', (c) => { body += c; });
      res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, body }));
    });
    req.on('error', reject);
    req.end();
  });
}

function listen(server) {
  return new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
}

(async () => {
  console.log('\nGame discovery');
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arcade-test-'));
  const mk = (dir, files) => {
    fs.mkdirSync(path.join(tmp, dir), { recursive: true });
    for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(tmp, dir, f), c);
  };
  mk('good-game', { 'game.json': JSON.stringify({ title: 'Good Game', players: '1', tags: ['puzzle'] }), 'index.html': '<p>good</p>' });
  mk('custom-entry', { 'game.json': JSON.stringify({ title: 'Custom', entry: 'play.html' }), 'play.html': '<p>custom</p>' });
  mk('no-manifest', { 'index.html': '' });
  mk('bad-json', { 'game.json': '{ nope', 'index.html': '' });
  mk('no-title', { 'game.json': '{}', 'index.html': '' });
  mk('missing-entry', { 'game.json': JSON.stringify({ title: 'Missing' }) });
  mk('Bad_Name', { 'game.json': JSON.stringify({ title: 'Bad name' }), 'index.html': '' });
  const warn = console.warn;
  console.warn = () => {};
  const found = listGames(tmp);
  console.warn = warn;
  check('lists valid games only, sorted by title', found.map((g) => g.id).join() === 'custom-entry,good-game', JSON.stringify(found.map((g) => g.id)));
  check('a custom entry file is linked directly', found[0].url === '/games/custom-entry/play.html');
  check('manifest fields come through', found[1].players === '1' && found[1].tags[0] === 'puzzle' && found[1].orientation === 'any' && found[1].thumbnail === null);

  fs.writeFileSync(path.join(tmp, 'lineup.json'), JSON.stringify({ order: ['good-game'], hidden: [] }));
  check('lineup.json puts games first in its order', listGames(tmp).map((g) => g.id).join() === 'good-game,custom-entry');
  fs.writeFileSync(path.join(tmp, 'lineup.json'), JSON.stringify({ order: [], hidden: ['good-game'] }));
  check('lineup.json hides games', listGames(tmp).map((g) => g.id).join() === 'custom-entry');
  fs.writeFileSync(path.join(tmp, 'lineup.json'), '{ broken');
  console.warn = () => {};
  const broken = listGames(tmp);
  console.warn = warn;
  check('a broken lineup.json falls back to title order', broken.map((g) => g.id).join() === 'custom-entry,good-game');
  fs.unlinkSync(path.join(tmp, 'lineup.json'));

  const real = listGames();
  check('Home Run Derby is listed first', real[0] && real[0].id === 'home-run-derby', JSON.stringify(real.map((g) => g.id)));
  const derby = real.find((g) => g.id === 'home-run-derby');
  check('the real games/ folder includes Home Run Derby', !!derby && derby.url === '/games/home-run-derby/');
  const saved = fs.existsSync(GAMES_JSON) ? fs.readFileSync(GAMES_JSON, 'utf8') : '';
  check('portal/games.json matches games/ (run npm run games-list)', saved === staticGamesJson());

  console.log('\nRouting');
  const server = createServer();
  const port = await listen(server);
  const portal = await get(port, '/');
  check('/ serves the portal', portal.status === 200 && portal.body.includes('src="portal/portal.js') && portal.headers['content-type'].startsWith('text/html'));
  const api = await get(port, '/api/games');
  check('/api/games returns JSON', api.status === 200 && JSON.parse(api.body).games.some((g) => g.id === 'home-run-derby'));
  const info = await get(port, '/api/info');
  check('/api/info returns network URLs', info.status === 200 && Array.isArray(JSON.parse(info.body).urls));
  const redirect = await get(port, '/games/home-run-derby');
  check('a game folder without a trailing slash redirects', redirect.status === 301 && redirect.headers.location === '/games/home-run-derby/');
  const game = await get(port, '/games/home-run-derby/');
  check('the game page is served', game.status === 200 && game.body.includes('js/game.js'));
  const js = await get(port, '/games/home-run-derby/js/config.js?v=1');
  check('game scripts are served as JavaScript (query strings ignored)', js.status === 200 && js.headers['content-type'].startsWith('text/javascript'));
  const css = await get(port, '/portal/portal.css');
  check('portal assets are served', css.status === 200 && css.headers['content-type'].startsWith('text/css'));
  const head = await get(port, '/games/home-run-derby/index.html', 'HEAD');
  check('HEAD works without a body', head.status === 200 && head.body === '');
  const fav = await get(port, '/favicon.ico');
  check('/favicon.ico serves the arcade icon', fav.status === 200 && fav.headers['content-type'] === 'image/png');
  check('unknown paths are 404', (await get(port, '/nope')).status === 404 && (await get(port, '/games/nope/')).status === 404);
  check('POST is refused', (await get(port, '/', 'POST')).status === 405);

  console.log('\nNever serves files outside portal/ and games/');
  for (const p of [
    '/games/home-run-derby/../../server/server.js',
    '/games/home-run-derby/%2e%2e/%2e%2e/server/server.js',
    '/games/..%2fserver/server.js',
    '/portal/../package.json',
    '/portal/%2e%2e/package.json',
    '/games/home-run-derby/..%5c..%5cpackage.json',
    '/server/server.js',
    '/package.json',
    '/.git/config',
    '/games/home-run-derby/%00.html',
  ]) {
    const r = await get(port, p);
    check(`${p} -> ${r.status}`, r.status >= 400 && !r.body.includes('createServer') && !r.body.includes('"scripts"') && !r.body.includes('[core]'));
  }

  server.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(`\n${passed} passed, ${failed} failed`);
  process.exit(failed ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });

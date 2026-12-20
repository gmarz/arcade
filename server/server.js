// Local game server: serves the portal and every game in games/ to any device
// on your network. No dependencies; needs Node 18+.
//
//   node server/server.js [--port 8080] [--host 0.0.0.0]
//
// Routes:
//   /                   the portal (index.html)
//   /portal/...         portal assets
//   /games/<id>/...     a game's files
//   /api/games          JSON list of games, read from games/*/game.json
//   /api/info           server name and the URLs other devices can use
//   /ws                 WebSocket for online rounds (see rooms.js)
'use strict';

const http = require('http');
const ws = require('./ws.js');
const { createRooms } = require('./rooms.js');
const fs = require('fs');
const path = require('path');
const os = require('os');

const ROOT = path.resolve(__dirname, '..');
const PORTAL_DIR = path.join(ROOT, 'portal');
const GAMES_DIR = path.join(ROOT, 'games');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon',
  '.wav': 'audio/wav',
  '.mp3': 'audio/mpeg',
  '.ogg': 'audio/ogg',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

// A game folder name doubles as its URL id, so keep it URL-safe.
const GAME_ID = /^[a-z0-9][a-z0-9-]*$/;

function listGames(gamesDir = GAMES_DIR) {
  let entries = [];
  try {
    entries = fs.readdirSync(gamesDir, { withFileTypes: true });
  } catch (e) {
    return [];
  }
  const games = [];
  for (const dir of entries) {
    if (!dir.isDirectory() || !GAME_ID.test(dir.name)) continue;
    const manifestPath = path.join(gamesDir, dir.name, 'game.json');
    let manifest;
    try {
      manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
    } catch (e) {
      if (e.code !== 'ENOENT') console.warn(`Skipping games/${dir.name}: bad game.json (${e.message})`);
      continue;
    }
    if (!manifest || typeof manifest.title !== 'string' || !manifest.title.trim()) {
      console.warn(`Skipping games/${dir.name}: game.json needs a "title"`);
      continue;
    }
    const entry = typeof manifest.entry === 'string' ? manifest.entry : 'index.html';
    if (!fs.existsSync(path.join(gamesDir, dir.name, entry))) {
      console.warn(`Skipping games/${dir.name}: entry file ${entry} not found`);
      continue;
    }
    const thumb = typeof manifest.thumbnail === 'string' && fs.existsSync(path.join(gamesDir, dir.name, manifest.thumbnail))
      ? `/games/${dir.name}/${manifest.thumbnail}`
      : null;
    games.push({
      id: dir.name,
      title: manifest.title.trim(),
      description: typeof manifest.description === 'string' ? manifest.description : '',
      url: `/games/${dir.name}/${entry === 'index.html' ? '' : entry}`,
      thumbnail: thumb,
      orientation: ['landscape', 'portrait', 'any'].includes(manifest.orientation) ? manifest.orientation : 'any',
      players: typeof manifest.players === 'string' ? manifest.players : '',
      tags: Array.isArray(manifest.tags) ? manifest.tags.filter((t) => typeof t === 'string') : [],
    });
  }
  return arrange(games, gamesDir);
}

// games/lineup.json sets the portal's order and hides games:
//   { "order": ["home-run-derby", ...], "hidden": ["some-game"] }
// Games not in "order" come after, by title. Hidden games aren't listed but
// still play at their own URL. Read on every request, so edits show on reload.
function arrange(games, gamesDir) {
  let lineup = {};
  try {
    lineup = JSON.parse(fs.readFileSync(path.join(gamesDir, 'lineup.json'), 'utf8')) || {};
  } catch (e) {
    if (e.code !== 'ENOENT') console.warn(`Ignoring games/lineup.json: ${e.message}`);
  }
  const order = Array.isArray(lineup.order) ? lineup.order : [];
  const hidden = new Set(Array.isArray(lineup.hidden) ? lineup.hidden : []);
  const rank = (g) => (order.includes(g.id) ? order.indexOf(g.id) : order.length);
  return games
    .filter((g) => !hidden.has(g.id))
    .sort((a, b) => rank(a) - rank(b) || a.title.localeCompare(b.title));
}

// Addresses other devices can use. Physical Wi-Fi/Ethernet adapters (en0, eth0,
// wlan0, …) come first; virtual ones (VM bridges, VPN tunnels, Docker) are only
// listed when there's nothing else, since a phone usually can't reach them.
function lanUrls(port) {
  const physical = [];
  const other = [];
  for (const [name, addrs] of Object.entries(os.networkInterfaces())) {
    for (const a of addrs || []) {
      if (a.family !== 'IPv4' || a.internal) continue;
      (/^(en|eth|wlan|wl|Wi-Fi|Ethernet)/i.test(name) ? physical : other).push(`http://${a.address}:${port}/`);
    }
  }
  return physical.length ? physical : other;
}

function send(res, status, body, type) {
  res.writeHead(status, {
    'Content-Type': type || 'text/plain; charset=utf-8',
    'Content-Length': Buffer.byteLength(body),
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff',
  });
  res.end(body);
}

// Resolves a URL path inside `base`, refusing anything that escapes it.
function safeJoin(base, urlPath) {
  const target = path.resolve(base, '.' + path.posix.normalize('/' + urlPath));
  return target === base || target.startsWith(base + path.sep) ? target : null;
}

function serveFile(req, res, filePath) {
  fs.stat(filePath, (err, stat) => {
    if (!err && stat.isDirectory()) {
      // /games/foo -> /games/foo/ so the game's relative paths resolve.
      if (!req.url.split('?')[0].endsWith('/')) {
        res.writeHead(301, { Location: req.url.split('?')[0] + '/' });
        res.end();
        return;
      }
      return serveFile(req, res, path.join(filePath, 'index.html'));
    }
    if (err || !stat.isFile()) return send(res, 404, 'Not found');
    res.writeHead(200, {
      'Content-Type': MIME[path.extname(filePath).toLowerCase()] || 'application/octet-stream',
      'Content-Length': stat.size,
      'Cache-Control': 'no-cache', // edits show up on the next reload, even on the iPad
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(filePath).pipe(res);
  });
}

// shareUrls: whether other devices can reach this server (false when bound to localhost).
function createServer({ name = 'Arcade', gamesDir = GAMES_DIR, shareUrls = true, online = {} } = {}) {
  const server = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, 'Method not allowed');
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch (e) {
      return send(res, 400, 'Bad request');
    }
    if (pathname.includes('\0')) return send(res, 400, 'Bad request');

    if (pathname === '/api/games') return send(res, 200, JSON.stringify({ games: listGames(gamesDir) }), MIME['.json']);
    if (pathname === '/api/info') {
      const port = req.socket.localPort;
      return send(res, 200, JSON.stringify({ name, urls: shareUrls ? lanUrls(port) : [] }), MIME['.json']);
    }
    if (pathname === '/' || pathname === '/index.html') return serveFile(req, res, path.join(ROOT, 'index.html'));
    // Browsers ask for this on every page, games included.
    if (pathname === '/favicon.ico') return serveFile(req, res, path.join(PORTAL_DIR, 'icon-180.png'));
    if (pathname.startsWith('/portal/')) {
      const file = safeJoin(PORTAL_DIR, pathname.slice('/portal/'.length));
      return file ? serveFile(req, res, file) : send(res, 404, 'Not found');
    }
    if (pathname === '/games' || pathname === '/games/') {
      res.writeHead(302, { Location: '/' });
      return res.end();
    }
    if (pathname.startsWith('/games/')) {
      const id = pathname.split('/')[2];
      if (!GAME_ID.test(id)) return send(res, 404, 'Not found');
      const file = safeJoin(gamesDir, pathname.slice('/games/'.length));
      return file ? serveFile(req, res, file) : send(res, 404, 'Not found');
    }
    return send(res, 404, 'Not found');
  });

  // Online rounds: WebSocket connections on /ws, handed to the rooms service.
  const rooms = createRooms({ gamesDir, ...online });
  server.rooms = rooms;
  server.on('upgrade', (req, socket, head) => {
    let pathname = '';
    try { pathname = new URL(req.url, 'http://localhost').pathname; } catch (e) { /* bad URL */ }
    if (pathname !== '/ws') { socket.destroy(); return; }
    const conn = ws.accept(req, socket);
    if (!conn) return;
    rooms.handle(conn);
    if (head && head.length) conn.onData(head);
  });
  server.on('close', () => rooms.close());
  return server;
}

if (require.main === module) {
  const arg = (flag, fallback) => {
    const i = process.argv.indexOf(flag);
    return i > -1 && process.argv[i + 1] ? process.argv[i + 1] : fallback;
  };
  const port = Number(arg('--port', process.env.PORT || 8080));
  const host = arg('--host', '0.0.0.0');
  const shared = host === '0.0.0.0' || host === '::';
  const server = createServer({ shareUrls: shared });
  server.on('error', (e) => {
    if (e.code === 'EADDRINUSE') console.error(`Port ${port} is already in use. Try: npm start -- --port ${port + 1}`);
    else console.error(e.message);
    process.exit(1);
  });
  server.listen(port, host, () => {
    const games = listGames();
    console.log(`\nArcade is running with ${games.length} game${games.length === 1 ? '' : 's'}.\n`);
    console.log(`  On this computer:   http://localhost:${port}/`);
    if (shared) {
      for (const url of lanUrls(port)) console.log(`  On iPad / phone:    ${url}`);
      console.log('\nOther devices must be on the same Wi-Fi. Press Ctrl+C to stop.\n');
    } else {
      console.log(`\nOnly reachable from this computer (--host ${host}). Press Ctrl+C to stop.\n`);
    }
  });
}

module.exports = { createServer, listGames };

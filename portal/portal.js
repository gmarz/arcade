// Lists the games in games/ and links to each one.
(function () {
  'use strict';

  const statusEl = document.getElementById('status');
  const listEl = document.getElementById('games');
  const shareEl = document.getElementById('share');

  function el(tag, className, text) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function card(game) {
    const li = el('li');
    const a = el('a', 'card');
    a.href = game.url;
    if (game.thumbnail) {
      const img = el('img', 'thumb');
      img.src = game.thumbnail;
      img.alt = '';
      img.loading = 'lazy';
      a.append(img);
    } else {
      a.append(el('div', 'thumb placeholder', game.title.charAt(0)));
    }
    const body = el('div', 'body');
    body.append(el('h2', null, game.title));
    if (game.description) body.append(el('p', null, game.description));
    const meta = el('div', 'meta');
    if (game.players) meta.append(el('span', 'chip', `${game.players} players`));
    if (game.orientation === 'landscape') meta.append(el('span', 'chip', 'Landscape'));
    if (game.orientation === 'portrait') meta.append(el('span', 'chip', 'Portrait'));
    for (const tag of game.tags) meta.append(el('span', 'chip', tag));
    if (meta.children.length) body.append(meta);
    body.append(el('span', 'play', 'Play'));
    a.append(body);
    li.append(a);
    return li;
  }

  // The home server lists games/ live. A static host like GitHub Pages has no
  // server, so fall back to the saved copy in portal/games.json.
  async function fetchGames() {
    for (const url of ['api/games', 'portal/games.json']) {
      try {
        const res = await fetch(url, { cache: 'no-store' });
        if (res.ok) return (await res.json()).games;
      } catch (e) { /* try the next one */ }
    }
    return null;
  }

  async function load() {
    const games = await fetchGames();
    if (!games) {
      statusEl.innerHTML = 'Couldn’t load the games. Start the server with <code>npm start</code> and open the address it prints.';
      return;
    }
    if (!games.length) {
      statusEl.innerHTML = 'No games yet. Add a folder to <code>games/</code> with a <code>game.json</code> and reload.';
      return;
    }
    listEl.replaceChildren(...games.map(card));
    listEl.hidden = false;
    statusEl.hidden = true;
  }

  // When you open the arcade on the computer running it, show the address to type on the iPad.
  async function showShareUrl() {
    const local = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
    if (!local) return;
    try {
      const info = await (await fetch('api/info', { cache: 'no-store' })).json();
      if (!info.urls.length) return;
      shareEl.replaceChildren(
        document.createTextNode('Play on an iPad or phone on the same Wi-Fi: '),
        ...info.urls.flatMap((u, i) => [i ? document.createTextNode(' or ') : '', el('strong', null, u)]),
      );
      shareEl.hidden = false;
    } catch (e) { /* not important */ }
  }

  load();
  showShareUrl();
})();

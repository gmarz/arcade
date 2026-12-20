// Spades: menus, the table, bidding, playing cards, and drawing. The rules
// and computer players live in shared/rules.js (the server runs the same file
// for online games) and every number in shared/config.js.
(function () {
  'use strict';

  const C = window.SPADES_CONFIG;
  const R = window.SPADES_RULES;
  const Sound = window.SPADES_SOUND;
  const Online = window.ArcadeOnline || null;
  const GAME_ID = 'spades';
  const W = 1280;
  const H = 720;
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const $ = (id) => document.getElementById(id);
  const DEBUG = location.hash === '#debug';
  const SYM = { S: '♠', H: '♥', C: '♣', D: '♦' };
  const RANK = { 11: 'J', 12: 'Q', 13: 'K', 14: 'A' };
  const rankText = (c) => RANK[R.rank(c)] || String(R.rank(c));

  const canvas = $('game');
  const ctx = canvas.getContext('2d');
  function resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = Math.min(window.innerWidth / W, window.innerHeight / H);
    canvas.style.width = `${Math.floor(W * scale)}px`;
    canvas.style.height = `${Math.floor(H * scale)}px`;
    canvas.width = Math.floor(W * scale * dpr);
    canvas.height = Math.floor(H * scale * dpr);
    ctx.setTransform(scale * dpr, 0, 0, scale * dpr, 0, 0);
  }
  window.addEventListener('resize', resize);
  resize();

  // ------------------------------------------------------------------ state

  let mode = null;      // null | 'solo' | 'online'
  let full = null;      // solo: the whole game state (the view below hides other hands)
  let view = null;      // what this player sees, shown when nothing is animating
  const queue = [];     // events to animate: { events, view }
  let anim = null;
  let banner = null;
  let speed = 1;
  let clock = 0;
  let soloOpts = R.options({});
  let quitArmed = -10;
  let hover = -1;
  let buttons = [];

  let net = null;
  let room = null;
  let netStatus = 'open';
  let onlineOk = false;
  let onlineReason = 'Checking for the arcade server…';
  let sentBack = false;
  let pendingCard = null; // online: a card you played that the server hasn't confirmed yet

  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
  };
  const savedName = () => store.get(C.namesKey, '') || '';
  const saveName = (n) => store.set(C.namesKey, n);

  // ---------------------------------------------------------------- panels

  const PANELS = ['menu', 'setup-solo', 'setup-online', 'join', 'lobby', 'hand', 'final'];
  function showPanel(id) { PANELS.forEach((p) => { $(p).hidden = p !== id; }); }
  const panelOpen = () => PANELS.some((p) => !$(p).hidden);
  let toastTimer = null;
  function toast(msg, ms = 2800) {
    const el = $('toast');
    el.textContent = msg;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, ms);
  }
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

  // The rule choices, shown in solo setup and the online lobby (editable by the host).
  function renderRules(el, opts, editable, onChange, people) {
    el.replaceChildren();
    const row = (label, choices, value, key) => {
      const r = document.createElement('div');
      r.className = 'opt-row';
      const l = document.createElement('span');
      l.className = 'label';
      l.textContent = label;
      const g = document.createElement('div');
      g.className = 'toggle';
      for (const [text, v] of choices) {
        const b = document.createElement('button');
        b.type = 'button';
        b.textContent = text;
        b.className = v === value ? 'on' : '';
        b.disabled = !editable;
        b.onclick = () => { Sound.click(); onChange({ ...opts, [key]: v }); };
        g.append(b);
      }
      r.append(l, g);
      el.append(r);
    };
    row('Play to', C.targets.map((t) => [String(t), t]), opts.target, 'target');
    row('Nil bids', [['On', true], ['Off', false]], opts.nil, 'nil');
    row('Blind Nil', [['On', true], ['Off', false]], opts.blindNil, 'blindNil');
    row(`${C.bagLimit} bags −${C.bagPenalty}`, [['On', true], ['Off', false]], opts.bags, 'bags');
    row('2s are spades', [['On', true], ['Off', false]], opts.deuces, 'deuces');
    if (people === 2) row('Two players', [['Partners', 'partners'], ['Opponents', 'opponents']], opts.teams, 'teams');
    const note = document.createElement('p');
    note.className = 'rules-note';
    note.textContent = `Partners sit across. First team to ${opts.target} wins; a team at ${C.loseAt} loses.${opts.deuces ? ' All 2s are the highest spades: 2♥, 2♦, 2♣, 2♠, then A♠.' : ''}`;
    el.append(note);
  }

  // ------------------------------------------------------------------ menu

  function statsText() {
    const st = store.get(C.storageKey, { played: 0, won: 0 });
    return st.played ? `Games won here: ${st.won} of ${st.played}` : '';
  }
  function renderMenu() {
    showPanel('menu');
    $('m-stats').textContent = statsText();
    $('m-online').disabled = !onlineOk;
    $('m-online-note').textContent = onlineOk ? 'Share a code or link with up to 3 friends' : onlineReason;
    $('m-back').hidden = location.protocol === 'file:';
  }
  function goMenu() {
    mode = null;
    full = null;
    view = null;
    room = null;
    queue.length = 0;
    anim = null;
    if (location.search) history.replaceState(null, '', location.pathname + location.hash);
    renderMenu();
  }
  $('m-solo').onclick = () => {
    Sound.click();
    $('s-name').value = savedName();
    const draw = () => renderRules($('s-rules'), soloOpts, true, (o) => { soloOpts = R.options(o); draw(); }, 1);
    draw();
    showPanel('setup-solo');
  };
  $('m-online').onclick = () => {
    Sound.click();
    if (!onlineOk) return;
    $('o-name').value = savedName();
    $('o-code').value = '';
    onlineError(null);
    showPanel('setup-online');
  };
  document.querySelectorAll('[data-back]').forEach((b) => { b.onclick = () => { Sound.click(); goMenu(); }; });

  // ------------------------------------------------------------------- solo

  $('setup-solo').addEventListener('submit', (e) => {
    e.preventDefault();
    Sound.click();
    const name = $('s-name').value.trim().slice(0, 16) || 'You';
    saveName(name);
    startSolo(name, soloOpts);
  });

  function startSolo(name, opts, seed = Math.floor(Math.random() * 2 ** 31)) {
    mode = 'solo';
    full = R.setup({ players: [{ name }], options: opts, seed });
    queue.length = 0;
    anim = null;
    view = R.view(full, 0);
    showPanel(null);
    Sound.deal();
    if (full.opening && full.opening.length) enqueue(full.opening, view);
    else handlePhase();
  }

  // ----------------------------------------------------------------- online

  function connectOnline() {
    if (net) return net;
    net = Online.connect(GAME_ID, {
      onJoined({ code }) { if (Online.roomFromUrl() !== code) history.replaceState(null, '', Online.linkFor(code)); },
      onRoom,
      onError(e) {
        if (['not-found', 'bad-token', 'expired', 'started', 'full'].includes(e.error)) {
          if (mode === 'online' && view && e.error === 'expired') { toast(e.message, 5000); goMenu(); return; }
          if (!$('setup-online').hidden) { onlineError(e.message); return; }
          openJoin(e.message);
          return;
        }
        pendingCard = null; // the card goes back if the server refused it
        toast(e.message || 'That didn’t work.');
      },
      onStatus(s) { netStatus = s; },
    });
    return net;
  }
  function onlineName() {
    const n = $('o-name').value.trim().slice(0, 16) || 'Player';
    saveName(n);
    return n;
  }
  function onlineError(msg) { $('o-error').hidden = !msg; $('o-error').textContent = msg || ''; }
  $('o-create').onclick = () => { Sound.click(); onlineError(null); connectOnline().create(onlineName(), {}); };
  function joinByCode() {
    Sound.click();
    const code = $('o-code').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 4) { onlineError('Game codes are 4 letters and numbers.'); return; }
    onlineError(null);
    connectOnline().join(code, onlineName());
  }
  $('o-join').onclick = joinByCode;
  $('o-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); joinByCode(); } });
  $('o-code').addEventListener('input', () => onlineError(null));
  $('setup-online').addEventListener('submit', (e) => e.preventDefault());

  function openJoin(error) {
    mode = 'online';
    view = null;
    $('j-name').value = savedName();
    $('j-sub').textContent = `Game ${Online.roomFromUrl() || ''}: enter your name to join.`;
    $('j-error').hidden = !error;
    $('j-error').textContent = error || '';
    $('j-go').disabled = !!error;
    showPanel('join');
  }
  $('join').addEventListener('submit', (e) => {
    e.preventDefault();
    Sound.click();
    const name = $('j-name').value.trim().slice(0, 16) || 'Player';
    saveName(name);
    connectOnline().join(Online.roomFromUrl(), name);
  });
  $('j-menu').onclick = () => { Sound.click(); leaveOnline(); };
  function leaveOnline() {
    if (net) { net.leave(); net.close(); net = null; }
    goMenu();
  }

  function renderLobby(r) {
    showPanel('lobby');
    $('lb-code').textContent = r.code;
    $('lb-sub').textContent = `Send this link, or have friends choose Play online and enter ${r.code}. Computers take any empty seats.`;
    $('lb-link').value = Online.linkFor(r.code);
    const seats = R.seatsFor(r.seats.length, r.options.teams);
    $('lb-players').replaceChildren(...r.seats.map((s, i) => {
      const li = document.createElement('li');
      if (!s.connected) li.className = 'away';
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = [i === r.host ? 'host' : '', i === r.you ? 'you' : '', R.team(seats[i]) === R.team(seats[0]) ? 'team 1' : 'team 2', s.connected ? '' : 'away'].filter(Boolean).join(' · ');
      li.append(document.createTextNode(s.name), tag);
      return li;
    }));
    const isHost = r.you === r.host;
    renderRules($('lb-rules'), r.options, isHost, (o) => net.options(o), r.seats.length);
    $('lb-start').hidden = !isHost;
    const empty = 4 - r.seats.length;
    $('lb-note').textContent = isHost
      ? (empty ? `${empty} computer${empty > 1 ? 's' : ''} will fill the empty seat${empty > 1 ? 's' : ''}. Nobody can join after you start.` : 'The table is full.')
      : `Waiting for ${r.seats[r.host].name} to start the game.`;
  }
  $('lb-copy').onclick = async () => {
    try { await navigator.clipboard.writeText($('lb-link').value); toast('Link copied'); } catch (e) { $('lb-link').select(); toast('Select the link and copy it'); }
  };
  $('lb-start').onclick = () => { Sound.click(); net.start(); };
  $('lb-leave').onclick = () => { Sound.click(); leaveOnline(); };

  function onRoom(r, events) {
    room = r;
    pendingCard = null;
    mode = 'online';
    if (r.phase === 'lobby') { view = null; renderLobby(r); return; }
    const st = r.state;
    if (st.auto[st.you] && !sentBack && netStatus === 'open') {
      // We were away and the computer played for us; take our seat back.
      sentBack = true;
      net.act({ type: 'back' });
      toast('The computer played for you while you were away.', 4000);
    }
    if (!st.auto[st.you]) sentBack = false;
    const fresh = !view || events.some((e) => e.type === 'start' || e.type === 'rematch');
    if (fresh) {
      queue.length = 0;
      anim = null;
      view = st;
      showPanel(null);
      Sound.deal();
      if (st.opening && st.opening.length && events.some((e) => e.type === 'start' || e.type === 'rematch')) enqueue(st.opening, st);
      else handlePhase();
      return;
    }
    const shown = events.filter((e) => e.snap || e.type === 'auto');
    if (shown.length) enqueue(shown, st);
    else if (!anim && !queue.length) apply(st);
    else queue.push({ events: [], view: st });
  }

  // -------------------------------------------------------- moves and turns

  const myTurn = () => !!view && (view.phase === 'bid' || view.phase === 'play') && view.turn === view.you && !view.auto[view.you];
  const idle = () => !anim && !queue.length && !panelOpen();
  const canAct = () => myTurn() && idle();

  function act(action) {
    if (mode === 'solo') {
      const res = R.act(full, 0, action, { host: true });
      if (!res.ok) { toast(res.message || 'You can’t do that.'); return; }
      full = res.state;
      enqueue(res.events, R.view(full, 0));
    } else if (net) {
      if (action.type === 'play') pendingCard = action.card;
      net.act(action);
    }
  }

  function legalNow() {
    if (!view || view.phase !== 'play') return [];
    const trick = anim ? anim.snap.trick : view.trick;
    return R.legalCards(view.hand, trick, view.spadesBroken, view.options);
  }

  // -------------------------------------------------------------- animation

  function enqueue(events, v) {
    queue.push({ events: events.slice(), view: v });
    if (!anim) nextAnim();
  }

  function nextAnim() {
    while (queue.length) {
      const item = queue[0];
      const ev = item.events.shift();
      if (!ev) { queue.shift(); apply(item.view); continue; }
      startAnim(ev);
      return;
    }
  }

  function startAnim(ev) {
    const P = C.pace;
    let dur = 0.2;
    if (ev.type === 'bid') { dur = P.bid; Sound.click(); }
    else if (ev.type === 'play') { dur = P.play; if (R.suit(ev.card) === 'S') Sound.trump(); else Sound.card(); }
    else if (ev.type === 'trick') { dur = P.trickHold + P.sweep; }
    else if (ev.type === 'deal') { dur = 0.6; Sound.deal(); }
    else if (ev.type === 'auto') { dur = 0.1; banner = { text: `The computer is playing for ${seatName(ev.seat)}`, t: 0 }; }
    anim = { ev, t: 0, dur, snap: ev.snap || (anim && anim.snap) || snapOfView(view) };
  }

  function updateAnim(dt) {
    if (!anim) return;
    const before = anim.t;
    anim.t += dt * speed;
    const ev = anim.ev;
    if (ev.type === 'trick' && before < C.pace.trickHold && anim.t >= C.pace.trickHold) {
      if (R.team(ev.winner) === R.team(view.you)) Sound.win(); else Sound.lose();
    }
    if (anim.t >= anim.dur) {
      anim = null;
      nextAnim();
    }
  }

  function apply(v) {
    view = v;
    handlePhase();
  }

  function handlePhase() {
    if (!view) return;
    if (view.phase === 'handOver') showHand();
    else if (view.phase === 'over') showFinal();
    else if (!$('hand').hidden || !$('final').hidden) showPanel(null);
  }

  // What the table shows: the animating step, or the current view.
  function snapOfView(v) {
    return { phase: v.phase, bids: v.bids, blind: v.blind, tricks: v.tricks, trick: v.trick, lastTrick: v.lastTrick, counts: v.counts, turn: v.turn, spadesBroken: v.spadesBroken, scores: v.scores, bags: v.bags };
  }
  const table = () => (anim ? anim.snap : snapOfView(view));

  // ------------------------------------------------------------- summaries

  const seatName = (seat) => (view ? view.seats[seat].name : '');
  const teamNames = (t) => `${seatName(t)} & ${seatName(t + 2)}`;
  const isHostish = () => mode === 'solo' || (room && room.you === room.host);
  const bagText = (n) => `${n} bag${n === 1 ? '' : 's'}`;
  const bidText = (b, blind) => (b === 'nil' ? (blind ? 'Blind Nil' : 'Nil') : b == null ? '—' : String(b));

  // One team's side of the scorecard for a hand: who bid what, then the points line by line.
  function teamCard(h, t, us) {
    const side = t === us ? 'us' : 'them';
    const who = [t, t + 2].map((m) => `<div class="who"><span>${esc(seatName(m))}${m === view.you ? ' (you)' : ''}</span><span>bid ${bidText(h.bids[m], h.blind[m])} · won ${h.tricks[m]}</span></div>`).join('');
    const lines = (h.lines ? h.lines[t] : []).map((l) => `<li><span>${esc(l.text)}</span><span class="${l.pts < 0 ? 'neg' : 'pos'}">${l.pts > 0 ? '+' : l.pts < 0 ? '−' : ''}${Math.abs(l.pts)}</span></li>`).join('');
    const verdict = h.made && h.made[t] === true ? '<span class="made">Made it</span>' : h.made && h.made[t] === false ? '<span class="set">Set</span>' : '';
    const teamWon = h.tricks[t] + h.tricks[t + 2];
    return `<div class="team ${side}">
      <div class="team-head"><span>${t === us ? 'You' : 'Them'}: ${esc(teamNames(t))}</span><span class="${h.points[t] < 0 ? 'neg' : 'pos'}">${h.points[t] > 0 ? '+' : h.points[t] < 0 ? '−' : ''}${Math.abs(h.points[t])}</span></div>
      ${who}
      <div class="sum">Team bid ${h.teamBid ? h.teamBid[t] : '—'} · won ${teamWon} ${verdict}</div>
      <ul class="lines">${lines}</ul>
      <div class="total"><span>Score</span><span>${h.scores[t]}</span></div>
      <div class="bagline">${bagText(h.bagsAfter[t])}${view.options.bags ? ` (${C.bagLimit} cost ${C.bagPenalty})` : ''}</div>
    </div>`;
  }

  // Every hand so far, one row each, the two teams side by side.
  function historyTable(el) {
    const us = R.team(view.you);
    const them = 1 - us;
    const cells = (h, t) => {
      const nil = [t, t + 2].filter((m) => h.bids[m] === 'nil').length;
      const bid = `${h.teamBid ? h.teamBid[t] : ''}${nil ? ' + Nil' : ''}`;
      const won = h.tricks[t] + h.tricks[t + 2];
      return `<td class="${t === us ? 'us' : 'them'} first">${bid}</td><td class="${t === us ? 'us' : 'them'}">${won}</td><td class="${t === us ? 'us' : 'them'} ${h.points[t] < 0 ? 'neg' : 'pos'}">${h.points[t] > 0 ? '+' : ''}${h.points[t]}</td><td class="${t === us ? 'us' : 'them'} total">${h.scores[t]}</td>`;
    };
    el.innerHTML = `<tr><th></th><th colspan="4" class="us first">You: ${esc(teamNames(us))}</th><th colspan="4" class="them first">Them: ${esc(teamNames(them))}</th></tr>`
      + '<tr><th>Hand</th><th class="us first">Bid</th><th class="us">Won</th><th class="us">Points</th><th class="us">Score</th><th class="them first">Bid</th><th class="them">Won</th><th class="them">Points</th><th class="them">Score</th></tr>'
      + view.history.map((h, i) => `<tr><td>${i + 1}</td>${cells(h, us)}${cells(h, them)}</tr>`).join('');
  }

  function scorecard(teamsEl, tableEl) {
    const us = R.team(view.you);
    const h = view.history[view.history.length - 1];
    teamsEl.innerHTML = teamCard(h, us, us) + teamCard(h, 1 - us, us);
    historyTable(tableEl);
  }

  function showHand() {
    const h = view.history[view.history.length - 1];
    const us = R.team(view.you);
    $('h-title').textContent = `End of hand ${view.history.length}`;
    scorecard($('h-teams'), $('h-table'));
    $('h-next').disabled = !isHostish();
    $('h-note').textContent = isHostish() ? `Playing to ${view.options.target}.` : `Waiting for ${room.seats[room.host].name} to deal the next hand.`;
    showPanel('hand');
  }
  $('h-next').onclick = () => { Sound.click(); if (isHostish()) act({ type: 'next' }); };

  let counted = null;
  function showFinal() {
    const us = R.team(view.you);
    const won = view.winner === us;
    $('f-title').textContent = won ? 'You win!' : `${teamNames(1 - us)} win`;
    $('f-sub').textContent = `${teamNames(us)} ${view.scores[us]} · ${teamNames(1 - us)} ${view.scores[1 - us]}`;
    scorecard($('f-teams'), $('f-table'));
    const key = `${view.history.length}:${view.scores.join(',')}:${view.seats.map((s) => s.name).join(',')}`;
    if (counted !== key) {
      counted = key;
      const st = store.get(C.storageKey, { played: 0, won: 0 });
      st.played++;
      if (won) st.won++;
      store.set(C.storageKey, st);
      if (won) Sound.fanfare();
    }
    $('f-note').textContent = isHostish() ? statsText() : `Waiting for ${room.seats[room.host].name} to start a rematch.`;
    $('f-rematch').disabled = !isHostish();
    showPanel('final');
  }
  $('f-rematch').onclick = () => {
    Sound.click();
    if (mode === 'solo') startSolo(view.seats[0].name, full.options);
    else if (net && isHostish()) net.rematch();
  };
  $('f-menu').onclick = () => { Sound.click(); if (mode === 'online') leaveOnline(); else goMenu(); };

  // ---------------------------------------------------------------- drawing

  function rr(x, y, w, h, r) {
    r = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, y);
    ctx.arcTo(x + w, y, x + w, y + h, r);
    ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r);
    ctx.arcTo(x, y, x + w, y, r);
    ctx.closePath();
  }
  function text(str, x, y, size, color, align = 'left', weight = 700) {
    ctx.font = `${weight} ${size}px ${FONT}`;
    ctx.textAlign = align;
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(str, x, y);
  }
  function button(x, y, w, h, label, action, opts = {}) {
    buttons.push({ x, y, w, h, action: () => { Sound.click(); action(); } });
    rr(x, y, w, h, 10);
    ctx.fillStyle = opts.fill || 'rgba(255,255,255,0.14)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = opts.stroke || 'rgba(255,255,255,0.35)';
    ctx.stroke();
    if (label) text(label, x + w / 2, y + h / 2 + 1, opts.size || 18, opts.color || '#fff', 'center', 800);
  }

  const CW = 78;
  const CH = 112;
  function drawCard(card, x, y, w = CW, h = CH, opts = {}) {
    ctx.save();
    if (opts.alpha != null) ctx.globalAlpha = opts.alpha;
    ctx.shadowColor = 'rgba(0,0,0,0.35)';
    ctx.shadowBlur = 6;
    ctx.shadowOffsetY = 2;
    rr(x, y, w, h, 8);
    ctx.fillStyle = '#fdfbf6';
    ctx.fill();
    ctx.shadowColor = 'transparent';
    ctx.lineWidth = opts.glow ? 3 : 1;
    ctx.strokeStyle = opts.glow ? '#ffcc4d' : 'rgba(0,0,0,0.25)';
    ctx.stroke();
    const red = R.suit(card) === 'H' || R.suit(card) === 'D';
    const color = red ? '#d0302a' : '#1b1b22';
    const k = w / CW;
    text(rankText(card), x + 7 * k, y + 15 * k, 19 * k, color, 'left', 900);
    text(SYM[R.suit(card)], x + 7 * k, y + 34 * k, 17 * k, color, 'left', 700);
    text(SYM[R.suit(card)], x + w / 2 + 6 * k, y + h / 2 + 12 * k, 40 * k, color, 'center', 700);
    // With "2s are spades", mark the 2s so it's clear they play as spades.
    if (view && view.options.deuces && R.rank(card) === 2) {
      rr(x + 5 * k, y + 46 * k, 20 * k, 20 * k, 5 * k);
      ctx.fillStyle = '#1b1b22';
      ctx.fill();
      text('♠', x + 15 * k, y + 56.5 * k, 14 * k, '#fff', 'center', 700);
    }
    ctx.restore();
  }
  function drawBack(x, y, w, h, rot = 0) {
    ctx.save();
    ctx.translate(x + w / 2, y + h / 2);
    ctx.rotate(rot);
    rr(-w / 2, -h / 2, w, h, 6);
    ctx.fillStyle = '#1f4fa8';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = '#fdfbf6';
    ctx.stroke();
    rr(-w / 2 + 5, -h / 2 + 5, w - 10, h - 10, 4);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    text('♠', 0, 1, w * 0.45, 'rgba(255,255,255,0.4)', 'center', 700);
    ctx.restore();
  }

  // Where each seat sits on screen, relative to you (you're always at the bottom).
  const rel = (seat) => (seat - view.you + 4) % 4;
  const SPOT = [{ x: 640, y: 640 }, { x: 96, y: 330 }, { x: 640, y: 74 }, { x: 1184, y: 330 }];
  const TRICK = [{ x: 640, y: 400 }, { x: 548, y: 330 }, { x: 640, y: 262 }, { x: 732, y: 330 }];
  const TW = 70;
  const TH = 100;

  function drawTable() {
    const g = ctx.createRadialGradient(W / 2, H / 2, 80, W / 2, H / 2, 760);
    g.addColorStop(0, '#1d7a4f');
    g.addColorStop(1, '#0c3a26');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(255,255,255,0.06)';
    ctx.lineWidth = 3;
    ctx.beginPath(); ctx.ellipse(W / 2, H / 2 - 10, 430, 250, 0, 0, Math.PI * 2); ctx.stroke();
  }

  // Your hand as it should look right now: during an animation, the hand after
  // the move being shown, and without a card you just played online.
  function shownHand() {
    const h = queue.length ? queue[0].view.hand : view.hand;
    return pendingCard ? h.filter((c) => c !== pendingCard) : h;
  }

  function myHandLayout() {
    const hand = shownHand();
    const n = hand.length;
    const gap = n > 1 ? Math.min(60, (960 - CW) / (n - 1)) : 0;
    const x0 = W / 2 - (CW + gap * (n - 1)) / 2;
    return hand.map((c, i) => ({ card: c, x: x0 + i * gap, y: H - CH - 18, w: i === n - 1 ? CW : gap }));
  }

  function drawHands(snap) {
    // The others' hands as card backs.
    for (const seat of [0, 1, 2, 3]) {
      if (seat === view.you) continue;
      const r = rel(seat);
      const n = snap.counts[seat];
      for (let i = 0; i < n; i++) {
        if (r === 2) drawBack(640 - (n - 1) * 9 + i * 18 - 23, 8, 46, 64);
        else {
          const x = r === 1 ? 20 : W - 66;
          drawBack(x, 330 - (n - 1) * 8 + i * 16 - 32 + 60, 46, 64, Math.PI / 2);
        }
      }
    }
    // Your hand
    if (!shownHand().length && !view.looked[view.you] && snap.counts[view.you] > 0) {
      const n = snap.counts[view.you];
      for (let i = 0; i < n; i++) drawBack(W / 2 - (n - 1) * 24 + i * 48 - 39, H - CH - 18, CW, CH);
      return;
    }
    const legal = myTurn() && view.phase === 'play' && idle() ? legalNow() : null;
    myHandLayout().forEach((c, i) => {
      const ok = !legal || legal.includes(c.card);
      const lift = legal && ok && i === hover ? 18 : legal && ok ? 6 : 0;
      drawCard(c.card, c.x, c.y - lift, CW, CH, { alpha: legal && !ok ? 0.5 : 1, glow: legal && ok && i === hover });
    });
  }

  function seatPlate(seat, snap) {
    const r = rel(seat);
    const s = view.seats[seat];
    const turn = snap.turn === seat && (snap.phase === 'bid' || snap.phase === 'play');
    const ours = R.team(seat) === R.team(view.you);
    const w = 190;
    const h = 52;
    let x;
    let y;
    if (r === 0) { x = 20; y = H - 76; }
    else if (r === 1) { x = 74; y = 186; }
    else if (r === 2) { x = 640 + 130; y = 30; }
    else { x = W - 74 - w; y = 186; }
    rr(x, y, w, h, 12);
    ctx.fillStyle = turn ? 'rgba(255,204,77,0.22)' : 'rgba(0,0,0,0.35)';
    ctx.fill();
    ctx.lineWidth = turn ? 3 : 2;
    ctx.strokeStyle = turn ? '#ffcc4d' : ours ? 'rgba(120,200,255,0.6)' : 'rgba(255,140,140,0.5)';
    ctx.stroke();
    const away = mode === 'online' && room && !s.bot && s.player != null && room.seats[s.player] && !room.seats[s.player].connected;
    const tag = seat === view.you ? (s.name === 'You' ? '' : ' (you)') : s.bot ? ' (computer)' : view.auto[seat] ? ' (computer playing)' : away ? ' (away)' : '';
    text(s.name + tag, x + 12, y + 17, 15, '#fff', 'left', 800);
    const bid = snap.bids[seat];
    const line = bid == null ? (snap.phase === 'bid' ? (turn ? 'Bidding…' : 'Hasn’t bid') : '') : `Bid ${bidText(bid, snap.blind[seat])} · Won ${snap.tricks[seat]}`;
    text(line, x + 12, y + 37, 14, bid === 'nil' ? '#ffcc4d' : '#d7eadb', 'left', 700);
  }

  function drawTrick(snap) {
    let cards = snap.trick;
    let sweep = 0;
    let winner = null;
    if (anim && anim.ev.type === 'trick') {
      cards = anim.snap.lastTrick.cards;
      winner = anim.ev.winner;
      sweep = clamp((anim.t - C.pace.trickHold) / C.pace.sweep, 0, 1);
    }
    cards.forEach((t, i) => {
      const r = rel(t.seat);
      let x = TRICK[r].x - TW / 2;
      let y = TRICK[r].y - TH / 2;
      // The card being played flies in from the player's spot.
      if (anim && anim.ev.type === 'play' && i === cards.length - 1) {
        const k = clamp(anim.t / (C.pace.play * 0.6), 0, 1);
        const e = 1 - (1 - k) * (1 - k);
        x = lerp(SPOT[r].x - TW / 2, x, e);
        y = lerp(SPOT[r].y - TH / 2, y, e);
      }
      if (winner != null && sweep > 0) {
        const w = rel(winner);
        x = lerp(x, SPOT[w].x - TW / 2, sweep);
        y = lerp(y, SPOT[w].y - TH / 2, sweep);
      }
      drawCard(t.card, x, y, TW, TH, { glow: winner != null && t.seat === winner && sweep === 0 });
    });
    if (winner != null && sweep === 0) {
      text(`${seatName(winner)} wins the trick`, 640, 470, 18, '#ffcc4d', 'center', 900);
    }
  }

  // A team's bid and tricks this hand, e.g. "Bid 7 · Won 3" or "Bid 4 + Nil · Won 2".
  function teamLine(snap, t) {
    const bids = [t, t + 2].map((m) => snap.bids[m]);
    const won = snap.tricks[t] + snap.tricks[t + 2];
    if (bids.some((b) => b == null)) return snap.phase === 'bid' ? 'Bidding…' : '';
    const nums = bids.filter((b) => b !== 'nil').reduce((a, b) => a + b, 0);
    const nils = [t, t + 2].filter((m) => snap.bids[m] === 'nil').map((m) => (snap.blind[m] ? 'Blind Nil' : 'Nil'));
    const bid = nils.length === 2 ? nils.join(' + ') : nils.length ? `${nums} + ${nils[0]}` : String(nums);
    return `Bid ${bid} · Won ${won}`;
  }

  function drawScores(snap) {
    const us = R.team(view.you);
    rr(14, 14, 270, 128, 14);
    ctx.fillStyle = 'rgba(0,0,0,0.4)';
    ctx.fill();
    text(`Hand ${view.history.length + (view.phase === 'handOver' || view.phase === 'over' ? 0 : 1)} · to ${view.options.target}`, 28, 32, 13, '#b7d0b1', 'left', 700);
    const row = (y, label, color, t) => {
      text(label, 28, y, 16, color, 'left', 900);
      text(`${snap.scores[t]}`, 200, y, 18, '#fff', 'right', 900);
      text(bagText(snap.bags[t]), 270, y, 12, '#b7d0b1', 'right', 700);
      text(teamLine(snap, t), 28, y + 20, 13, '#e4f2e0', 'left', 700);
    };
    row(56, 'You', '#9fd8ff', us);
    row(100, 'Them', '#ffb0a8', 1 - us);
    if (snap.spadesBroken && snap.phase === 'play') text('♠ broken', 28, 158, 14, '#e4f2e0', 'left', 800);
  }

  function drawBidding(snap) {
    if (!view || view.phase !== 'bid' || !idle()) return;
    const me = view.you;
    // Blind Nil: decide before looking.
    if (!view.looked[me] && view.bids[me] === null) {
      rr(W / 2 - 250, 250, 500, 150, 16);
      ctx.fillStyle = 'rgba(0,0,0,0.6)';
      ctx.fill();
      text('Blind Nil?', W / 2, 282, 26, '#ffcc4d', 'center', 900);
      text(`Bid Nil without looking at your cards for ${C.blindNilPoints} points.`, W / 2, 314, 15, '#e4f2e0', 'center', 700);
      if (myTurn()) button(W / 2 - 220, 338, 200, 46, 'Blind Nil', () => act({ type: 'bid', bid: 'nil', blind: true }), { fill: 'rgba(255,204,77,0.3)' });
      else text('(on your turn)', W / 2 - 120, 361, 14, '#b7d0b1', 'center', 700);
      button(W / 2 + 20, 338, 200, 46, 'Look at my cards', () => act({ type: 'look' }));
      return;
    }
    if (!myTurn()) return;
    const opts = R.bidOptions(view, me);
    const p = R.partner(me);
    const pb = view.bids[p];
    rr(W / 2 - 330, 230, 660, 200, 16);
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fill();
    text('Your bid: how many tricks will you take?', W / 2, 256, 20, '#fff', 'center', 900);
    text(pb == null ? 'Your partner hasn’t bid yet' : `Your partner bid ${bidText(pb, view.blind[p])}`, W / 2, 284, 14, '#cfe6d3', 'center', 700);
    const nums = opts.filter((o) => o !== 'nil');
    const bw = 64;
    const cols = 7;
    nums.forEach((n, i) => {
      const x = W / 2 - (cols * (bw + 8)) / 2 + (i % cols) * (bw + 8) + 4;
      const y = 306 + Math.floor(i / cols) * 54;
      button(x, y, bw, 46, String(n), () => act({ type: 'bid', bid: n }), { size: 20 });
    });
    if (opts.includes('nil')) {
      const x = W / 2 - (cols * (bw + 8)) / 2 + (6 % cols) * (bw + 8) + 4;
      button(x, 306 + 54, bw, 46, 'Nil', () => act({ type: 'bid', bid: 'nil' }), { size: 18, fill: 'rgba(255,140,140,0.25)' });
    }
  }

  function drawStatus(snap) {
    if (!view || (view.phase !== 'bid' && view.phase !== 'play') || panelOpen()) return;
    let msg = null;
    let color = '#fff';
    if (mode === 'online' && netStatus !== 'open') { msg = 'Reconnecting…'; color = '#ffd2a0'; }
    else if (anim || queue.length) msg = null;
    else if (myTurn()) { msg = view.phase === 'play' ? (view.trick.length ? 'Your turn: play a card' : 'Your lead: play any card') : null; color = '#9dff9d'; }
    else if (view.turn != null) msg = `Waiting for ${seatName(view.turn)}`;
    if (msg) text(msg, 640, H - CH - 40, 17, color, 'center', 900);
    if (mode === 'online' && room && room.canSkip && room.you === room.host && idle()) {
      button(W / 2 - 140, 470, 280, 42, `Let the computer play for ${seatName(view.turn)}`, () => net.skip(), { size: 15, fill: 'rgba(232,68,58,0.6)' });
    }
  }

  function drawTop() {
    button(W - 150, 16, 50, 38, Sound.isMuted() ? '🔇' : '🔊', () => Sound.setMuted(!Sound.isMuted()), { size: 18 });
    button(W - 92, 16, 76, 38, 'Menu', menuPressed, { size: 15 });
  }

  function drawBanner(dt) {
    if (!banner) return;
    banner.t += dt;
    if (banner.t > 2.4 || panelOpen()) { banner = null; return; }
    ctx.globalAlpha = Math.min(1, banner.t * 5, (2.4 - banner.t) * 3);
    text(banner.text, W / 2, 200, 20, '#ffcc4d', 'center', 900);
    ctx.globalAlpha = 1;
  }

  function menuPressed() {
    if (clock - quitArmed < 2.5) { quitArmed = -10; if (mode === 'online') leaveOnline(); else goMenu(); return; }
    quitArmed = clock;
    toast(mode === 'online' ? 'Tap Menu again to leave. Your seat is kept if you reopen the link.' : 'Tap Menu again to end this game.');
  }

  function drawBackdrop() {
    drawTable();
    const fan = ['S14', 'H13', 'C12', 'D11', 'S13'];
    fan.forEach((c, i) => {
      ctx.save();
      ctx.translate(640 + (i - 2) * 70, 610);
      ctx.rotate((i - 2) * 0.12 + Math.sin(clock * 0.8 + i) * 0.02);
      drawCard(c, -CW / 2, -CH / 2, CW, CH);
      ctx.restore();
    });
  }

  // ------------------------------------------------------------------ input

  function toLogical(e) {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  }
  function hitButton(p) {
    for (let i = buttons.length - 1; i >= 0; i--) {
      const b = buttons[i];
      if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) return b;
    }
    return null;
  }
  function cardAt(p) {
    if (!view || !shownHand().length) return -1;
    const lay = myHandLayout();
    for (let i = lay.length - 1; i >= 0; i--) {
      const c = lay[i];
      if (p.x >= c.x && p.x <= c.x + (i === lay.length - 1 ? CW : c.w) && p.y >= c.y - 20 && p.y <= c.y + CH) return i;
    }
    return -1;
  }
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    Sound.unlock();
    const p = toLogical(e);
    const b = hitButton(p);
    if (b) { b.action(); return; }
    if (!canAct() || view.phase !== 'play') return;
    const i = cardAt(p);
    if (i < 0) return;
    const card = shownHand()[i];
    if (!legalNow().includes(card)) {
      const led = view.trick.length ? view.trick[0].card : null;
      toast(led ? `You have to follow suit (${SYM[R.playSuit(led, view.options)]}).` : 'Spades aren’t broken yet; lead another suit.');
      return;
    }
    hover = -1;
    act({ type: 'play', card });
  });
  canvas.addEventListener('pointermove', (e) => { hover = cardAt(toLogical(e)); });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());
  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON')) return;
    if (e.code === 'KeyM') Sound.setMuted(!Sound.isMuted());
  });

  // -------------------------------------------------------------------- loop

  let last = performance.now() / 1000;
  function frame() {
    const now = performance.now() / 1000;
    const dt = Math.min(0.1, now - last);
    last = now;
    clock += dt;
    buttons = [];
    if (view) {
      updateAnim(dt);
      const snap = table();
      drawTable();
      drawScores(snap);
      for (const seat of [0, 1, 2, 3]) seatPlate(seat, snap);
      drawHands(snap);
      drawTrick(snap);
      drawBidding(snap);
      drawStatus(snap);
      drawTop();
      drawBanner(dt);
    } else {
      drawBackdrop();
    }
    if (window.SPADES_VERSION) text(`v${window.SPADES_VERSION}`, W - 10, H - 9, 12, 'rgba(255,255,255,0.5)', 'right', 600);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ----------------------------------------------------------------- start

  const linkCode = Online ? Online.roomFromUrl() : null;
  renderMenu();
  if (!Online) {
    onlineReason = 'Online play needs the arcade; open this game from the arcade portal.';
    renderMenu();
  } else {
    const reason = Online.unavailableReason();
    if (reason) { onlineReason = reason; renderMenu(); }
    Online.check().then((r) => {
      onlineOk = r.ok;
      onlineReason = r.reason || '';
      if (!view && mode !== 'online' && !linkCode) renderMenu();
      if (linkCode && r.ok) {
        mode = 'online';
        if (!connectOnline().resume(linkCode)) openJoin();
      } else if (linkCode) {
        toast(r.reason, 5000);
      }
    });
  }

  if (DEBUG) {
    window.SPADES = {
      get view() { return view; },
      get room() { return room; },
      get mode() { return mode; },
      get busy() { return !!anim || queue.length > 0; },
      get canAct() { return canAct(); },
      get shownHand() { return shownHand(); },
      panel: () => PANELS.find((p) => !$(p).hidden) || null,
      startSolo,
      speed(n) { speed = n; },
      act,
      legal: legalNow,
      // What the computer would do in your seat, for automated playtests.
      suggest() {
        if (view.phase === 'bid') return { type: 'bid', bid: Math.max(view.options.nil ? 1 : 0, Math.min(13, Math.round(R.estimateTricks(view.hand, view.options)) || 1)) };
        return { type: 'play', card: legalNow()[0] };
      },
      next() { $('h-next').click(); },
    };
  }
})();

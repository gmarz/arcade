// Pocket Links: menus, turns, the swing, the camera, and drawing. The rules
// and physics live in shared/ (the server runs the same files for online
// rounds) and every number in shared/config.js.
(function () {
  'use strict';

  const C = window.LINKS_CONFIG;
  const HOLES = window.LINKS_HOLES;
  const PH = window.LINKS_PHYSICS;
  const R = window.LINKS_RULES;
  const Sound = window.LINKS_SOUND;
  const Online = window.ArcadeOnline || null; // missing if the arcade's portal/ isn't next to this game
  const GAME_ID = 'pocket-links';
  const W = 1280;
  const H = 720;
  const FONT = 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif';
  const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const $ = (id) => document.getElementById(id);
  const DEBUG = location.hash === '#debug';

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

  let mode = null;      // null (menus) | 'local' | 'online'
  let shown = null;     // the game state on screen
  const queue = [];     // results waiting to be animated: { events, state }
  let anim = null;      // the shot being animated
  let banner = null;    // big text after a shot: { text, sub, t }
  let animSpeed = 1;
  let clock = 0;
  let lastShooter = null;
  let passFor = null;   // local play: seat we're waiting to be passed to
  let localSetup = { count: 1, holes: 9 };
  let quitArmed = 0;

  // Online
  let net = null;
  let room = null;
  let netStatus = 'open';
  let onlineOk = false;
  let onlineReason = 'Checking for the arcade server…';

  // The swing: 'aim' -> 'power' -> 'accuracy' (full shots) -> 'wait'
  const swing = { stage: 'aim', aim: 0, club: 'driver', t: 0, power: 0, key: '' };

  const cam = { x: 0, y: 0, s: 3 };
  let camSnap = true;
  let buttons = [];
  let lastPointerType = 'mouse';

  // ------------------------------------------------------------- storage

  const store = {
    get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch (e) { return d; } },
    set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch (e) { /* ignore */ } },
  };
  const NAMES_KEY = 'pocketlinks.names';

  // ---------------------------------------------------------------- panels

  const PANELS = ['menu', 'setup-local', 'setup-online', 'join', 'lobby', 'card', 'final'];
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

  function segButtons(el, value, onPick, enabled = true) {
    el.replaceChildren(...R.LENGTHS.map((n) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = n === 1 ? '1 hole' : `${n} holes`;
      b.className = n === value ? 'on' : '';
      b.disabled = !enabled;
      b.onclick = () => { Sound.click(); onPick(n); };
      return b;
    }));
  }

  function dot(color) {
    const d = document.createElement('span');
    d.className = 'dot';
    d.style.background = color;
    return d;
  }

  // ------------------------------------------------------------------ menu

  function bestText() {
    const best = store.get(C.storageKey, {});
    const parts = R.LENGTHS.filter((n) => best[n]).map((n) => `${n === 1 ? '1 hole' : `${n} holes`}: ${fmtToPar(best[n].toPar)} (${best[n].name})`);
    return parts.length ? `Best rounds here: ${parts.join(' · ')}` : '';
  }

  // Back to the menu, leaving any room link behind.
  function goMenu() {
    mode = null;
    shown = null;
    room = null;
    queue.length = 0;
    anim = null;
    $('pass').hidden = true;
    if (location.search) history.replaceState(null, '', location.pathname + location.hash);
    renderMenu();
  }

  function renderMenu() {
    showPanel('menu');
    $('m-best').textContent = bestText();
    $('m-online').disabled = !onlineOk;
    $('m-online-note').textContent = onlineOk ? 'Share a link; up to 4 players' : onlineReason;
    $('m-back').hidden = location.protocol === 'file:';
  }

  $('m-local').onclick = () => { Sound.click(); openLocalSetup(); };
  $('m-online').onclick = () => {
    Sound.click();
    if (!onlineOk) return;
    $('o-name').value = store.get(NAMES_KEY, [])[0] || '';
    $('o-code').value = '';
    onlineError(null);
    renderOnlineHoles();
    showPanel('setup-online');
    $('o-name').focus();
  };
  document.querySelectorAll('[data-back]').forEach((b) => { b.onclick = () => { Sound.click(); goMenu(); }; });

  // ------------------------------------------------------------ local setup

  function openLocalSetup() {
    renderLocalSetup();
    showPanel('setup-local');
  }

  function renderLocalSetup() {
    const names = store.get(NAMES_KEY, []);
    const box = $('l-names');
    const existing = [...box.querySelectorAll('input')].map((i) => i.value);
    box.replaceChildren();
    for (let i = 0; i < localSetup.count; i++) {
      const row = document.createElement('div');
      row.className = 'name-row';
      const input = document.createElement('input');
      input.maxLength = 16;
      input.placeholder = `Player ${i + 1}`;
      input.value = existing[i] !== undefined ? existing[i] : (names[i] || '');
      input.setAttribute('aria-label', `Player ${i + 1} name`);
      row.append(dot(C.ballColors[i]), input);
      box.append(row);
    }
    $('l-count').textContent = localSetup.count;
    $('l-minus').disabled = localSetup.count <= 1;
    $('l-plus').disabled = localSetup.count >= C.maxPlayers;
    segButtons($('l-holes'), localSetup.holes, (n) => { localSetup.holes = n; renderLocalSetup(); });
  }
  $('l-minus').onclick = () => { localSetup.count = Math.max(1, localSetup.count - 1); renderLocalSetup(); };
  $('l-plus').onclick = () => { localSetup.count = Math.min(C.maxPlayers, localSetup.count + 1); renderLocalSetup(); };

  $('setup-local').addEventListener('submit', (e) => {
    e.preventDefault();
    Sound.click();
    const names = [...$('l-names').querySelectorAll('input')].map((inp, i) => inp.value.trim().slice(0, 16) || `Player ${i + 1}`);
    store.set(NAMES_KEY, names);
    startLocal(names, localSetup.holes);
  });

  function startLocal(names, holes, seed = Math.floor(Math.random() * 2 ** 31)) {
    mode = 'local';
    queue.length = 0;
    anim = null;
    banner = null;
    lastShooter = null;
    shown = R.setup({ players: names.map((name) => ({ name })), options: { holes }, seed });
    showPanel(null);
    camSnap = true;
    beginTurn(true);
  }

  // ----------------------------------------------------------------- online

  function renderOnlineHoles() {
    segButtons($('o-holes'), localSetup.holes, (n) => { localSetup.holes = n; renderOnlineHoles(); });
  }

  function connectOnline() {
    if (net) return net;
    net = Online.connect(GAME_ID, {
      onJoined({ code }) {
        if (Online.roomFromUrl() !== code) history.replaceState(null, '', Online.linkFor(code));
      },
      onRoom,
      onError(e) {
        if (['not-found', 'bad-token', 'expired', 'started', 'full'].includes(e.error)) {
          if (mode === 'online' && shown && e.error === 'expired') { toast(e.message, 5000); goMenu(); return; }
          // Joining by code: say what went wrong right there.
          if (!$('setup-online').hidden) { onlineError(e.message); return; }
          openJoin(e.message);
          return;
        }
        if (swing.stage === 'wait' && !anim) swing.stage = 'aim';
        toast(e.message || 'That didn’t work.');
      },
      onStatus(s) { netStatus = s; },
    });
    return net;
  }

  function onlineName() {
    const name = $('o-name').value.trim().slice(0, 16) || 'Player';
    const names = store.get(NAMES_KEY, []);
    names[0] = name;
    store.set(NAMES_KEY, names);
    return name;
  }
  function onlineError(msg) {
    $('o-error').hidden = !msg;
    $('o-error').textContent = msg || '';
  }
  function createRound() {
    Sound.click();
    onlineError(null);
    connectOnline().create(onlineName(), { holes: localSetup.holes });
  }
  // Codes are letters and digits; spaces and dashes typed along with them are ignored.
  function joinByCode() {
    Sound.click();
    const code = $('o-code').value.toUpperCase().replace(/[^A-Z0-9]/g, '');
    if (code.length !== 4) { onlineError('Round codes are 4 letters and numbers.'); $('o-code').focus(); return; }
    onlineError(null);
    connectOnline().join(code, onlineName());
  }
  $('o-create').onclick = createRound;
  $('o-join').onclick = joinByCode;
  $('o-code').addEventListener('input', () => onlineError(null));
  $('o-code').addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); joinByCode(); } });
  $('setup-online').addEventListener('submit', (e) => e.preventDefault());

  function openJoin(error) {
    mode = 'online';
    shown = null;
    $('j-name').value = store.get(NAMES_KEY, [])[0] || '';
    $('j-sub').textContent = `Round ${Online.roomFromUrl() || ''}: enter your name to join.`;
    $('j-error').hidden = !error;
    $('j-error').textContent = error || '';
    $('j-go').disabled = !!error && /exist|started|full/.test(error);
    showPanel('join');
  }
  $('join').addEventListener('submit', (e) => {
    e.preventDefault();
    Sound.click();
    const name = $('j-name').value.trim().slice(0, 16) || 'Player';
    const names = store.get(NAMES_KEY, []);
    names[0] = name;
    store.set(NAMES_KEY, names);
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
    $('lb-sub').textContent = `Send this link, or have friends choose Play online and enter ${r.code}. Up to 4 players.`;
    $('lb-link').value = Online.linkFor(r.code);
    const list = $('lb-players');
    list.replaceChildren(...r.seats.map((s, i) => {
      const li = document.createElement('li');
      if (!s.connected) li.className = 'away';
      const tags = [i === r.host ? 'host' : '', i === r.you ? 'you' : '', s.connected ? '' : 'away'].filter(Boolean).join(' · ');
      const tag = document.createElement('span');
      tag.className = 'tag';
      tag.textContent = tags;
      li.append(dot(C.ballColors[i]), document.createTextNode(s.name), tag);
      return li;
    }));
    const isHost = r.you === r.host;
    segButtons($('lb-holes'), r.options.holes, (n) => net.options({ holes: n }), isHost);
    $('lb-start').hidden = !isHost;
    $('lb-note').textContent = isHost ? (r.seats.length < 2 ? 'You can start alone, or wait for friends to join.' : 'Start when everyone’s here. Nobody can join after.') : `Waiting for ${r.seats[r.host].name} to start the round.`;
  }
  $('lb-copy').onclick = async () => {
    const link = $('lb-link').value;
    try { await navigator.clipboard.writeText(link); toast('Link copied'); } catch (e) { $('lb-link').select(); toast('Select the link and copy it'); }
  };
  $('lb-start').onclick = () => { Sound.click(); net.start(); };
  $('lb-leave').onclick = () => { Sound.click(); leaveOnline(); };

  function onRoom(r, events) {
    room = r;
    mode = 'online';
    if (r.phase === 'lobby') { shown = null; renderLobby(r); return; }
    const fresh = !shown || shown.seed !== r.state.seed || events.some((e) => e.type === 'start' || e.type === 'rematch');
    if (fresh) {
      queue.length = 0;
      anim = null;
      banner = null;
      shown = r.state;
      camSnap = true;
      showPanel(null);
      handlePhase();
      return;
    }
    if (events.some((e) => e.type === 'shot' || e.type === 'skip')) enqueue(events, r.state);
    else if (!anim && !queue.length) apply(r.state);
    else queue.push({ events: [], state: r.state });
    if (shown && shown.phase !== 'play' && !anim && !queue.length) handlePhase();
  }

  // ------------------------------------------------------------------ turns

  const holeNow = () => R.holeOf(shown);
  const turnBall = () => (shown && shown.turn != null ? shown.balls[shown.turn] : null);
  const myTurn = () => !!shown && shown.phase === 'play' && shown.turn != null && (mode === 'local' || (!!room && room.phase === 'playing' && room.turn === room.you));
  const canSwing = () => myTurn() && !anim && !queue.length && $('pass').hidden && !panelOpen();

  // Sets up the swing for whoever's turn it is.
  function beginTurn(force) {
    if (!shown || shown.phase !== 'play') return;
    const b = turnBall();
    const key = `${shown.hole}:${shown.turn}:${shown.shots}`;
    if (!force && swing.key === key) return;
    swing.key = key;
    swing.stage = 'aim';
    swing.club = PH.suggestClub(holeNow(), b);
    swing.aim = PH.aimAtPin(holeNow(), b.x, b.y);
    // Local play with more than one player: hand the device over.
    if (mode === 'local' && shown.players.length > 1 && shown.turn !== lastShooter) {
      passFor = shown.turn;
      $('p-name').textContent = shown.players[shown.turn].name;
      $('p-dot').style.background = shown.players[shown.turn].color;
      $('pass').hidden = false;
    }
  }
  $('pass').addEventListener('pointerdown', (e) => { e.preventDefault(); Sound.unlock(); Sound.click(); $('pass').hidden = true; lastShooter = passFor; });

  function enqueue(events, state) {
    queue.push({ events, state });
    if (!anim) nextAnim();
  }

  function nextAnim() {
    const item = queue.shift();
    if (!item) return;
    const ev = item.events.find((e) => e.type === 'shot');
    if (!ev) {
      const sk = item.events.find((e) => e.type === 'skip');
      if (sk) banner = { text: `${shown.players[sk.seat].name} picked up`, sub: 'Skipped while away: 10 strokes', t: 0 };
      apply(item.state);
      nextAnim();
      return;
    }
    const p = ev.path;
    const fl = ev.flight;
    const carry = fl ? Math.hypot(p[fl][0] - p[0][0], p[fl][1] - p[0][1]) : 0;
    anim = {
      ev,
      item,
      t: 0,
      flightDur: fl ? C.flight.baseSeconds + carry * C.flight.secondsPerYard : 0,
      rollDur: Math.max(0.15, ((p.length - 1 - fl) * 3 * C.rollStep) / 1.4),
      landed: !fl,
      hold: 0,
    };
    if (ev.club === 'putter') Sound.putt(); else Sound.strike(Math.min(1, carry / 220));
  }

  function finishAnim() {
    const ev = anim.ev;
    const name = shown.players[ev.seat].name;
    if (ev.holed) { Sound.cup(); banner = { text: ev.result, sub: `${name}: ${ev.strokes} stroke${ev.strokes > 1 ? 's' : ''}`, t: 0, big: true }; }
    else if (ev.outcome === 'water') { Sound.splash(); banner = { text: 'In the water', sub: `${name}: +1 penalty stroke, play again`, t: 0 }; }
    else if (ev.outcome === 'oob') { banner = { text: 'Out of bounds', sub: `${name}: +1 penalty stroke, play again`, t: 0 }; }
    else if (ev.pickedUp) { banner = { text: 'Picked up', sub: `${name}: 10 strokes on this hole`, t: 0 }; }
    else if (ev.tree) { banner = { text: 'Off the tree!', sub: '', t: 0, small: true }; }
    if (ev.pickedUp && ev.outcome !== 'water' && ev.outcome !== 'oob') banner = { text: 'Picked up', sub: `${name}: 10 strokes on this hole`, t: 0 };
  }

  function updateAnim(dt) {
    if (!anim) return;
    anim.t += dt * animSpeed;
    const a = anim;
    if (!a.landed && a.t >= a.flightDur) {
      a.landed = true;
      if (a.ev.tree) Sound.tree(); else if (a.ev.outcome !== 'water') Sound.land();
    }
    if (a.t >= a.flightDur + a.rollDur) {
      if (!a.done) { a.done = true; finishAnim(); }
      a.hold += dt * animSpeed;
      if (a.hold >= (banner ? 1.1 : 0.35)) {
        anim = null;
        apply(a.item.state);
        nextAnim();
      }
    }
  }

  // Where the animated ball is now: [x, y, z].
  function animBall() {
    const a = anim;
    const p = a.ev.path;
    const fl = a.ev.flight;
    if (a.t < a.flightDur && fl) {
      const f = (a.t / a.flightDur) * fl;
      const i = Math.min(fl - 1, Math.floor(f));
      const k = f - i;
      return [lerp(p[i][0], p[i + 1][0], k), lerp(p[i][1], p[i + 1][1], k), lerp(p[i][2], p[i + 1][2], k)];
    }
    const rest = p.length - 1 - fl;
    if (rest <= 0) return p[p.length - 1];
    const u = clamp((a.t - a.flightDur) / a.rollDur, 0, 1);
    // Ease out so the ball slows as it stops.
    const f = fl + (1 - (1 - u) * (1 - u)) * rest;
    const i = Math.min(p.length - 2, Math.floor(f));
    const k = f - i;
    return [lerp(p[i][0], p[i + 1][0], k), lerp(p[i][1], p[i + 1][1], k), 0];
  }

  function apply(state) {
    shown = state;
    handlePhase();
  }

  function handlePhase() {
    if (!shown) return;
    if (shown.phase === 'scorecard') showCard();
    else if (shown.phase === 'over') showFinal();
    else {
      if (!$('card').hidden || !$('final').hidden) showPanel(null);
      beginTurn(false);
    }
  }

  // ------------------------------------------------------------ the swing

  function act(action) {
    if (mode === 'local') {
      const res = R.act(shown, shown.turn != null ? shown.turn : 0, action, { host: true });
      if (!res.ok) { toast(res.message || 'That didn’t work.'); swing.stage = 'aim'; return; }
      enqueue(res.events, res.state);
    } else if (net) {
      net.act(action);
    }
  }

  function fire(power, accuracy) {
    swing.stage = 'wait';
    lastShooter = shown.turn;
    act({ type: 'shot', club: swing.club, aim: swing.aim, power: clamp(power, 0, 1), accuracy: accuracy || 0 });
  }

  const isPutt = () => swing.club === 'putter';
  const powerSeconds = () => (isPutt() ? C.meter.puttSeconds : C.meter.powerSeconds);
  const meterPower = () => { const T = powerSeconds(); return swing.t <= T ? swing.t / T : 2 - swing.t / T; };
  const needle = () => swing.power - swing.t / C.meter.accuracySeconds;

  // One click (or tap, or Space) of the three-click swing.
  function press() {
    if (!canSwing()) return;
    if (swing.stage === 'aim') { swing.stage = 'power'; swing.t = 0; return; }
    if (swing.stage === 'power') {
      const p = meterPower();
      if (isPutt()) { fire(p, 0); return; }
      swing.power = p;
      swing.stage = 'accuracy';
      swing.t = 0;
      return;
    }
    if (swing.stage === 'accuracy') fire(swing.power, needle());
  }

  function updateSwing(dt) {
    if (swing.stage === 'power') {
      swing.t += dt;
      if (swing.t >= powerSeconds() * 2) swing.stage = 'aim'; // let it run back to zero: cancel
    } else if (swing.stage === 'accuracy') {
      swing.t += dt;
      if (needle() <= -C.meter.overshoot) fire(swing.power, -C.meter.overshoot);
    }
  }

  function changeClub(dir) {
    if (!canSwing() || swing.stage !== 'aim') return;
    const list = PH.clubsFor(turnBall().lie);
    const i = list.indexOf(swing.club);
    swing.club = list[(i + dir + list.length) % list.length];
    Sound.click();
  }

  // ------------------------------------------------------------ scorecards

  const fmtToPar = (d) => (d === 0 ? 'E' : d > 0 ? `+${d}` : `−${-d}`);

  function cardTable(el, s) {
    const played = s.scores[0].length;
    const head = ['<tr><th>Hole</th>'];
    const parRow = ['<tr><th>Par</th>'];
    s.holes.forEach((k, i) => { head.push(`<th>${k + 1}</th>`); parRow.push(`<td>${HOLES[k].par}</td>`); });
    head.push('<th>Total</th><th>±</th></tr>');
    const parTotal = s.holes.slice(0, played).reduce((a, k) => a + HOLES[k].par, 0);
    parRow.push(`<td>${s.holes.reduce((a, k) => a + HOLES[k].par, 0)}</td><td></td></tr>`);
    const best = Math.min(...s.scores.map((c) => c.reduce((a, v) => a + v, 0)));
    const rows = s.players.map((p, k) => {
      const card = s.scores[k];
      const total = card.reduce((a, v) => a + v, 0);
      const cells = s.holes.map((h, i) => {
        if (i >= card.length) return '<td></td>';
        const d = card[i] - HOLES[h].par;
        return `<td><span class="${d < 0 ? 'under' : d > 0 ? 'over' : ''}">${card[i]}</span></td>`;
      }).join('');
      const esc = p.name.replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
      return `<tr class="${s.phase === 'over' && total === best ? 'win' : ''}"><td class="name"><span class="dot" style="background:${p.color}"></span> ${esc}</td>${cells}<td class="total">${total}</td><td>${fmtToPar(total - parTotal)}</td></tr>`;
    }).join('');
    el.innerHTML = head.join('') + parRow.join('') + rows;
  }

  const isHostish = () => mode === 'local' || (room && room.you === room.host);

  function showCard() {
    const n = shown.hole + 1;
    $('c-title').textContent = `After hole ${n} of ${shown.holes.length}`;
    cardTable($('c-table'), shown);
    $('c-next').textContent = `Hole ${shown.hole + 2}`;
    $('c-next').disabled = !isHostish();
    $('c-note').textContent = isHostish() ? '' : `Waiting for ${room.seats[room.host].name} to start the next hole.`;
    showPanel('card');
  }
  $('c-next').onclick = () => {
    Sound.click();
    if (!isHostish()) return;
    lastShooter = null;
    act({ type: 'next' });
  };

  let savedFor = null;
  function showFinal() {
    const table = R.standings(shown);
    const winners = table.filter((r) => r.place === 1);
    $('f-title').textContent = shown.players.length === 1 ? 'Round complete' : winners.length > 1 ? 'It’s a tie!' : `${winners[0].name} wins!`;
    $('f-sub').textContent = table.map((r) => `${r.name} ${r.strokes} (${fmtToPar(r.toPar)})`).join(' · ');
    cardTable($('f-table'), shown);
    // Best rounds in this browser, for each round length.
    let note = '';
    if (savedFor !== `${shown.seed}:${shown.shots}`) {
      savedFor = `${shown.seed}:${shown.shots}`;
      const best = store.get(C.storageKey, {});
      const n = shown.holes.length;
      const mine = mode === 'local' ? table : table.filter((r) => room && r.seat === room.you);
      for (const r of mine) {
        if (!best[n] || r.toPar < best[n].toPar) {
          best[n] = { toPar: r.toPar, strokes: r.strokes, name: r.name, date: new Date().toLocaleDateString() };
          note = `New best ${n === 1 ? '1-hole' : `${n}-hole`} round here: ${r.name}, ${fmtToPar(r.toPar)}!`;
        }
      }
      store.set(C.storageKey, best);
      $('f-note').dataset.note = note;
      Sound.fanfare();
    }
    $('f-note').textContent = $('f-note').dataset.note || (isHostish() ? '' : `Waiting for ${room.seats[room.host].name} to start a rematch.`);
    $('f-rematch').disabled = !isHostish();
    showPanel('final');
  }
  $('f-rematch').onclick = () => {
    Sound.click();
    if (mode === 'local') startLocal(shown.players.map((p) => p.name), shown.holes.length);
    else if (net && isHostish()) net.rematch();
  };
  $('f-menu').onclick = () => { Sound.click(); if (mode === 'online') leaveOnline(); else goMenu(); };

  // ------------------------------------------------------------------ input

  function toLogical(e) {
    const r = canvas.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * W, y: ((e.clientY - r.top) / r.height) * H };
  }
  const toWorld = (p) => ({ x: (p.x - W / 2) / cam.s + cam.x, y: (p.y - H / 2) / cam.s + cam.y });
  function hitButton(p) {
    for (let i = buttons.length - 1; i >= 0; i--) {
      const b = buttons[i];
      if (p.x >= b.x && p.x <= b.x + b.w && p.y >= b.y && p.y <= b.y + b.h) return b;
    }
    return null;
  }
  function aimAt(p) {
    const b = turnBall();
    if (!b) return;
    const w = toWorld(p);
    if (Math.hypot(w.x - b.x, w.y - b.y) * cam.s < 8) return;
    swing.aim = Math.atan2(w.y - b.y, w.x - b.x);
  }

  const drag = { id: null, x: 0, y: 0, moved: false };
  canvas.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    Sound.unlock();
    lastPointerType = e.pointerType || 'mouse';
    const p = toLogical(e);
    const b = hitButton(p);
    if (b) { b.action(); return; }
    if (!canSwing()) return;
    if (swing.stage === 'aim' && e.pointerType !== 'mouse') {
      // Touch: drag to aim, tap to start the swing.
      drag.id = e.pointerId;
      drag.x = p.x;
      drag.y = p.y;
      drag.moved = false;
      return;
    }
    if (swing.stage === 'aim') aimAt(p);
    press();
  });
  canvas.addEventListener('pointermove', (e) => {
    const p = toLogical(e);
    if (drag.id === e.pointerId) {
      if (Math.hypot(p.x - drag.x, p.y - drag.y) > 10) drag.moved = true;
      if (drag.moved && canSwing() && swing.stage === 'aim') aimAt(p);
      return;
    }
    if (e.pointerType === 'mouse' && canSwing() && swing.stage === 'aim' && p.y > 80) aimAt(p);
  });
  const endDrag = (e) => {
    if (drag.id !== e.pointerId) return;
    drag.id = null;
    if (!drag.moved && canSwing() && swing.stage === 'aim') press();
  };
  canvas.addEventListener('pointerup', endDrag);
  canvas.addEventListener('pointercancel', (e) => { if (drag.id === e.pointerId) drag.id = null; });
  canvas.addEventListener('contextmenu', (e) => e.preventDefault());

  window.addEventListener('keydown', (e) => {
    if (e.target && (e.target.tagName === 'INPUT' || e.target.tagName === 'BUTTON')) return;
    if (!$('pass').hidden && (e.code === 'Space' || e.code === 'Enter')) { e.preventDefault(); $('pass').hidden = true; lastShooter = passFor; return; }
    if (e.code === 'KeyM') { Sound.setMuted(!Sound.isMuted()); return; }
    if (!shown || panelOpen()) return;
    if (e.code === 'Space' || e.code === 'Enter') { e.preventDefault(); if (!e.repeat) press(); }
    else if (e.code === 'ArrowLeft' || e.code === 'ArrowRight') {
      if (canSwing() && swing.stage === 'aim') { e.preventDefault(); swing.aim += (e.code === 'ArrowLeft' ? -1 : 1) * (isPutt() ? 0.004 : 0.01) * (e.shiftKey ? 5 : 1); }
    } else if (e.code === 'ArrowUp' || e.code === 'ArrowDown') { e.preventDefault(); changeClub(e.code === 'ArrowUp' ? -1 : 1); }
  });

  function menuPressed() {
    if (clock - quitArmed < 2.5) {
      quitArmed = 0;
      if (mode === 'online') leaveOnline(); else goMenu();
      return;
    }
    quitArmed = clock;
    toast(mode === 'online' ? 'Tap Menu again to leave. Your seat is kept if you reopen the link.' : 'Tap Menu again to end this round.');
  }

  // ---------------------------------------------------------------- camera

  function frameBox(pts, padX, padY, maxS) {
    let x0 = Infinity; let y0 = Infinity; let x1 = -Infinity; let y1 = -Infinity;
    for (const [x, y] of pts) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    const s = clamp(Math.min((W - padX * 2) / Math.max(1, x1 - x0), (H - padY * 2) / Math.max(1, y1 - y0)), 1.4, maxS);
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2 + 14 / s, s };
  }

  function cameraTarget() {
    if (!shown) return null;
    const hole = holeNow();
    if (anim) {
      const p = anim.ev.path;
      const ball = animBall();
      const fromGreen = anim.ev.club === 'putter';
      return frameBox([p[0], p[p.length - 1], ball], fromGreen ? 260 : 200, fromGreen ? 170 : 150, fromGreen ? 24 : 9);
    }
    const b = turnBall();
    if (!b) return frameBox([hole.tee, hole.pin], 120, 120, 8);
    if (b.lie === 'green') {
      const g = hole.green;
      return frameBox([[g.x - g.rx, g.y - g.ry], [g.x + g.rx, g.y + g.ry], [b.x, b.y], hole.pin], 200, 140, 24);
    }
    const target = swing.club && swing.club !== 'putter' ? PH.landingPreview(b, swing.club, swing.aim) : hole.pin;
    const pts = [[b.x, b.y], target];
    if (PH.distToPin(hole, b.x, b.y) < PH.fullCarry(swing.club, b.lie) * 1.35) pts.push(hole.pin);
    return frameBox(pts, 150, 150, 10);
  }

  function updateCamera(dt) {
    const t = cameraTarget();
    if (!t) return;
    if (camSnap) { cam.x = t.x; cam.y = t.y; cam.s = t.s; camSnap = false; return; }
    const k = 1 - Math.exp(-dt * (anim ? 4 : 3));
    cam.x = lerp(cam.x, t.x, k);
    cam.y = lerp(cam.y, t.y, k);
    cam.s = Math.exp(lerp(Math.log(cam.s), Math.log(t.s), k));
  }

  const sx = (x) => (x - cam.x) * cam.s + W / 2;
  const sy = (y) => (y - cam.y) * cam.s + H / 2;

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
    ctx.fillStyle = opts.fill || 'rgba(255,255,255,0.12)';
    ctx.fill();
    ctx.lineWidth = 2;
    ctx.strokeStyle = 'rgba(255,255,255,0.3)';
    ctx.stroke();
    if (label) text(label, x + w / 2, y + h / 2 + 1, opts.size || 18, opts.color || '#fff', 'center', 800);
  }

  function ellipsePath(e, pad = 0) {
    ctx.beginPath();
    ctx.ellipse(e.x, e.y, e.rx + pad, e.ry + pad, e.rot || 0, 0, Math.PI * 2);
  }
  function shapePath(s) {
    if (s.poly) {
      ctx.beginPath();
      s.poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
    } else ellipsePath(s);
  }
  function stripPath(strip) {
    ctx.beginPath();
    strip.points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
  }

  function drawCourse(hole) {
    ctx.fillStyle = '#2b5626';
    ctx.fillRect(0, 0, W, H);
    ctx.save();
    ctx.translate(W / 2, H / 2);
    ctx.scale(cam.s, cam.s);
    ctx.translate(-cam.x, -cam.y);
    const px = 1 / cam.s;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    // Out-of-bounds edge, then rough inside the bounds
    for (const b of hole.bounds) { stripPath(b); ctx.lineWidth = b.width + 3; ctx.strokeStyle = '#f4f4f0'; ctx.stroke(); }
    for (const b of hole.bounds) { stripPath(b); ctx.lineWidth = b.width; ctx.strokeStyle = '#5d9c44'; ctx.stroke(); }
    // Fairway with mowing stripes
    for (const f of hole.fairway) {
      stripPath(f);
      ctx.lineWidth = f.width;
      ctx.strokeStyle = '#7fc75c';
      ctx.stroke();
      ctx.setLineDash([10, 10]);
      ctx.lineCap = 'butt';
      ctx.lineWidth = f.width - 2;
      ctx.strokeStyle = 'rgba(255,255,255,0.07)';
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.lineCap = 'round';
    }
    // Tee box
    ctx.save();
    ctx.translate(hole.tee[0], hole.tee[1]);
    const first = hole.fairway[0].points[0];
    ctx.rotate(Math.atan2(first[1] - hole.tee[1], first[0] - hole.tee[0]));
    ctx.fillStyle = '#93d870';
    ctx.fillRect(-6, -4.5, 12, 9);
    ctx.fillStyle = '#fff';
    ctx.beginPath(); ctx.arc(-1, -3, 0.9, 0, Math.PI * 2); ctx.arc(-1, 3, 0.9, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    // Water
    for (const w of hole.water || []) {
      shapePath(w);
      ctx.fillStyle = '#3d8fd6';
      ctx.fill();
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = '#a8dcff';
      ctx.stroke();
      if (!w.poly) {
        ctx.strokeStyle = 'rgba(255,255,255,0.35)';
        ctx.lineWidth = 2 * px;
        for (let k = 0; k < 4; k++) {
          const a = clock * 0.6 + k * 1.7;
          const rx = w.x + Math.cos(a) * w.rx * 0.45;
          const ry = w.y + Math.sin(a * 1.3) * w.ry * 0.45;
          ctx.beginPath(); ctx.arc(rx, ry, 3, Math.PI * 1.1, Math.PI * 1.9); ctx.stroke();
        }
      }
    }
    // Sand
    for (const s of hole.sand || []) {
      shapePath(s);
      ctx.fillStyle = '#ecdba2';
      ctx.fill();
      ctx.lineWidth = 0.8;
      ctx.strokeStyle = '#c8b273';
      ctx.stroke();
    }
    // Green and fringe
    ellipsePath(hole.green, C.green.fringe);
    ctx.fillStyle = '#8fd56f';
    ctx.fill();
    ellipsePath(hole.green);
    ctx.fillStyle = '#a8e688';
    ctx.fill();
    ctx.save();
    ellipsePath(hole.green);
    ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,0.06)';
    for (let x = hole.green.x - hole.green.rx; x < hole.green.x + hole.green.rx; x += 6) ctx.fillRect(x, hole.green.y - hole.green.ry - 2, 3, hole.green.ry * 2 + 4);
    // Slope arrows, pointing downhill
    if (hole.slope) {
      const a = (hole.slope.angle * Math.PI) / 180;
      ctx.strokeStyle = 'rgba(255,255,255,0.55)';
      ctx.lineWidth = Math.max(0.18, 1.5 * px);
      const sz = 1.1;
      for (let gx = hole.green.x - hole.green.rx; gx <= hole.green.x + hole.green.rx; gx += 5) {
        for (let gy = hole.green.y - hole.green.ry; gy <= hole.green.y + hole.green.ry; gy += 5) {
          const ox = gx + ((Math.floor(gy / 5) % 2) * 2.5);
          if (!PH.inEllipse(hole.green, ox, gy, -1.5)) continue;
          if (Math.hypot(ox - hole.pin[0], gy - hole.pin[1]) < 2) continue;
          ctx.beginPath();
          ctx.moveTo(ox - Math.cos(a - 0.6) * sz, gy - Math.sin(a - 0.6) * sz);
          ctx.lineTo(ox, gy);
          ctx.lineTo(ox - Math.cos(a + 0.6) * sz, gy - Math.sin(a + 0.6) * sz);
          ctx.stroke();
        }
      }
    }
    ctx.restore();
    // Cup
    ctx.fillStyle = '#1b1b1b';
    ctx.beginPath(); ctx.arc(hole.pin[0], hole.pin[1], Math.max(0.3, 3 * px), 0, Math.PI * 2); ctx.fill();
    // Trees
    const trees = PH.prepare(hole).trees;
    ctx.fillStyle = 'rgba(0,0,0,0.25)';
    for (const t of trees) { ctx.beginPath(); ctx.ellipse(t.x + t.r * 0.45, t.y + t.r * 0.35, t.r, t.r * 0.85, 0, 0, Math.PI * 2); ctx.fill(); }
    for (const t of trees) {
      ctx.beginPath(); ctx.arc(t.x, t.y, t.r, 0, Math.PI * 2); ctx.fillStyle = '#2d7a33'; ctx.fill();
      ctx.lineWidth = 0.5; ctx.strokeStyle = '#1e5a24'; ctx.stroke();
      ctx.beginPath(); ctx.arc(t.x - t.r * 0.3, t.y - t.r * 0.3, t.r * 0.5, 0, Math.PI * 2); ctx.fillStyle = '#3f9a45'; ctx.fill();
    }
    ctx.restore();

    // Flag, drawn in screen space so it reads at any zoom
    const fx = sx(hole.pin[0]);
    const fy = sy(hole.pin[1]);
    ctx.strokeStyle = 'rgba(0,0,0,0.3)';
    ctx.lineWidth = 2;
    ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx + 14, fy + 6); ctx.stroke();
    ctx.strokeStyle = '#f4f4f4';
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.moveTo(fx, fy); ctx.lineTo(fx, fy - 34); ctx.stroke();
    ctx.fillStyle = '#e8443a';
    const wave = Math.sin(clock * 5) * 2;
    ctx.beginPath(); ctx.moveTo(fx, fy - 34); ctx.lineTo(fx + 20, fy - 28 + wave); ctx.lineTo(fx, fy - 21); ctx.closePath(); ctx.fill();
  }

  function drawBall(x, y, z, color, current) {
    const r = clamp(cam.s * 0.5, 4, 7) + z * 0.12;
    if (z > 0.3) {
      ctx.fillStyle = 'rgba(0,0,0,0.25)';
      ctx.beginPath(); ctx.ellipse(sx(x) + 2, sy(y) + 2, r, r * 0.7, 0, 0, Math.PI * 2); ctx.fill();
    }
    const bx = sx(x);
    const by = sy(y) - z * Math.min(cam.s, 6) * 0.45;
    if (current) {
      ctx.strokeStyle = `rgba(255,255,255,${0.4 + 0.3 * Math.sin(clock * 6)})`;
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(bx, by, r + 6 + Math.sin(clock * 6) * 1.5, 0, Math.PI * 2); ctx.stroke();
    }
    ctx.beginPath(); ctx.arc(bx, by, r + 1.5, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(0,0,0,0.6)';
    ctx.fill();
    ctx.beginPath(); ctx.arc(bx, by, r, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();
    ctx.beginPath(); ctx.arc(bx - r * 0.3, by - r * 0.3, r * 0.35, 0, Math.PI * 2);
    ctx.fillStyle = 'rgba(255,255,255,0.7)';
    ctx.fill();
  }

  function drawBalls() {
    const s = shown;
    s.balls.forEach((b, k) => {
      if (b.done) return;
      if (anim && anim.ev.seat === k) return;
      drawBall(b.x, b.y, 0, s.players[k].color, !anim && k === s.turn);
    });
    if (anim) {
      const p = anim.ev.path;
      const cur = animBall();
      // Trail
      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 2;
      ctx.setLineDash([4, 6]);
      ctx.beginPath();
      ctx.moveTo(sx(p[0][0]), sy(p[0][1]));
      const fl = anim.ev.flight;
      const upTo = anim.t < anim.flightDur ? Math.floor((anim.t / anim.flightDur) * fl) : p.length - 1;
      for (let i = 1; i <= Math.min(upTo, p.length - 1); i++) ctx.lineTo(sx(p[i][0]), sy(p[i][1]));
      ctx.lineTo(sx(cur[0]), sy(cur[1]));
      ctx.stroke();
      ctx.setLineDash([]);
      const hidden = anim.done && (anim.ev.holed || anim.ev.outcome === 'water');
      if (!hidden) drawBall(cur[0], cur[1], cur[2], s.players[anim.ev.seat].color, false);
    }
  }

  function drawAim() {
    const b = turnBall();
    if (!b || anim || queue.length || !myTurn() || swing.stage === 'wait') return;
    const x0 = sx(b.x);
    const y0 = sy(b.y);
    if (isPutt()) {
      const d = swing.stage === 'power' ? PH.puttDistance(meterPower()) : Math.min(PH.distToPin(holeNow(), b.x, b.y), PH.puttDistance(1));
      const x1 = sx(b.x + Math.cos(swing.aim) * d);
      const y1 = sy(b.y + Math.sin(swing.aim) * d);
      ctx.strokeStyle = 'rgba(255,255,255,0.85)';
      ctx.lineWidth = 2.5;
      ctx.setLineDash([6, 6]);
      ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
      ctx.setLineDash([]);
      ctx.beginPath(); ctx.arc(x1, y1, 5, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,0.9)'; ctx.fill();
      return;
    }
    const [lx, ly] = PH.landingPreview(b, swing.club, swing.aim);
    const x1 = sx(lx);
    const y1 = sy(ly);
    ctx.strokeStyle = 'rgba(255,255,255,0.8)';
    ctx.lineWidth = 2.5;
    ctx.setLineDash([8, 8]);
    ctx.beginPath(); ctx.moveTo(x0, y0); ctx.lineTo(x1, y1); ctx.stroke();
    ctx.setLineDash([]);
    ctx.lineWidth = 2.5;
    ctx.beginPath(); ctx.arc(x1, y1, 12, 0, Math.PI * 2); ctx.stroke();
    ctx.beginPath(); ctx.moveTo(x1 - 18, y1); ctx.lineTo(x1 - 6, y1); ctx.moveTo(x1 + 6, y1); ctx.lineTo(x1 + 18, y1); ctx.moveTo(x1, y1 - 18); ctx.lineTo(x1, y1 - 6); ctx.moveTo(x1, y1 + 6); ctx.lineTo(x1, y1 + 18); ctx.stroke();
  }

  function drawMeter() {
    if (!myTurn() || anim || queue.length || swing.stage === 'wait' || !turnBall()) return;
    const putt = isPutt();
    const over = putt ? 0 : C.meter.overshoot;
    const mw = 560;
    const mx = W / 2 - mw / 2;
    const my = H - 74;
    const mh = 30;
    const xu = (u) => mx + ((u + over) / (1 + over)) * mw;
    rr(mx - 14, my - 34, mw + 28, mh + 50, 14);
    ctx.fillStyle = 'rgba(10,24,12,0.82)';
    ctx.fill();
    rr(mx, my, mw, mh, 8);
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.fill();
    const b = turnBall();
    if (!putt) {
      const w = PH.accuracyWindow(swing.club, b.lie);
      ctx.fillStyle = 'rgba(120,230,120,0.55)';
      ctx.fillRect(xu(-w), my, xu(w) - xu(-w), mh);
    }
    let fill = 0;
    if (swing.stage === 'power') fill = meterPower();
    else if (swing.stage === 'accuracy') fill = swing.power;
    if (fill > 0) {
      const g = ctx.createLinearGradient(xu(0), 0, xu(1), 0);
      g.addColorStop(0, '#ffe066');
      g.addColorStop(1, '#ff7a3a');
      ctx.fillStyle = g;
      ctx.fillRect(xu(0), my + 6, xu(fill) - xu(0), mh - 12);
    }
    ctx.fillStyle = '#fff';
    ctx.fillRect(xu(0) - 1.5, my - 4, 3, mh + 8);
    ctx.fillRect(xu(1) - 1, my, 2, mh);
    if (swing.stage === 'accuracy') {
      const n = needle();
      ctx.fillStyle = '#ffffff';
      ctx.beginPath(); ctx.moveTo(xu(n), my - 2); ctx.lineTo(xu(n) - 7, my - 14); ctx.lineTo(xu(n) + 7, my - 14); ctx.closePath(); ctx.fill();
      ctx.fillRect(xu(n) - 1.5, my, 3, mh);
    }
    let label;
    const p = swing.stage === 'aim' ? 1 : fill;
    if (putt) label = `${Math.round(PH.puttDistance(p) * 3)} ft putt`;
    else label = `${Math.round(PH.fullCarry(swing.club, b.lie) * p)} yd carry`;
    const hint = swing.stage === 'aim'
      ? (lastPointerType === 'mouse' ? 'Move to aim · click to start the swing' : 'Drag to aim · tap to start the swing')
      : swing.stage === 'power' ? (putt ? 'Click to set the power' : 'Click to set the power') : 'Click on the green mark for a straight shot';
    text(hint, mx, my - 18, 15, '#e4f2e0', 'left', 700);
    text(`${Math.round(p * 100)}% · ${label}`, mx + mw, my - 18, 15, '#ffe28a', 'right', 800);
  }

  function windArrow(x, y, wind) {
    ctx.save();
    ctx.translate(x, y);
    ctx.beginPath(); ctx.arc(0, 0, 17, 0, Math.PI * 2); ctx.fillStyle = 'rgba(255,255,255,0.12)'; ctx.fill();
    if (wind.mph > 0) {
      ctx.rotate((wind.angle * Math.PI) / 180);
      ctx.fillStyle = '#9fe0ff';
      ctx.beginPath(); ctx.moveTo(12, 0); ctx.lineTo(-2, -8); ctx.lineTo(-2, -3); ctx.lineTo(-11, -3); ctx.lineTo(-11, 3); ctx.lineTo(-2, 3); ctx.lineTo(-2, 8); ctx.closePath(); ctx.fill();
    }
    ctx.restore();
  }

  function drawHud() {
    const s = shown;
    const hole = holeNow();
    rr(10, 10, W - 20, 60, 14);
    ctx.fillStyle = 'rgba(10,24,12,0.82)';
    ctx.fill();
    text(`HOLE ${s.hole + 1}/${s.holes.length}`, 26, 30, 19, '#ffd23f', 'left', 900);
    text(`Par ${hole.par} · ${PH.prepare(hole).length} yd`, 26, 52, 14, '#c8dcc4', 'left', 700);
    const b = turnBall();
    const k = s.turn;
    if (b && k != null) {
      ctx.beginPath(); ctx.arc(196, 41, 9, 0, Math.PI * 2); ctx.fillStyle = s.players[k].color; ctx.fill();
      ctx.lineWidth = 2; ctx.strokeStyle = 'rgba(0,0,0,0.5)'; ctx.stroke();
      text(s.players[k].name, 212, 31, 18, '#fff', 'left', 800);
      text(`Stroke ${b.strokes + 1}`, 212, 52, 14, '#c8dcc4', 'left', 700);
      const d = PH.distToPin(hole, b.x, b.y);
      text('To pin', 380, 30, 13, '#a9c2a4', 'left', 700);
      text(b.lie === 'green' ? `${Math.round(d * 3)} ft` : `${Math.round(d)} yd`, 380, 51, 19, '#fff', 'left', 900);
      // Club picker
      const canPick = canSwing() && swing.stage === 'aim' && b.lie !== 'green';
      text('Club', 520, 30, 13, '#a9c2a4', 'left', 700);
      if (canPick) button(476, 24, 34, 34, '◀', () => changeClub(-1), { size: 16 });
      const club = PH.club(swing.club);
      text(myTurn() ? club.name : '—', 520, 51, 18, '#fff', 'left', 900);
      if (canPick) button(676, 24, 34, 34, '▶', () => changeClub(1), { size: 16 });
      text('Lie', 730, 30, 13, '#a9c2a4', 'left', 700);
      text((C.lies[b.lie] || C.lies.fairway).name, 730, 51, 18, '#fff', 'left', 900);
    }
    const wind = s.winds[s.hole];
    windArrow(866, 40, wind);
    text('Wind', 892, 30, 13, '#a9c2a4', 'left', 700);
    text(wind.mph ? `${wind.mph} mph` : 'Calm', 892, 51, 18, '#fff', 'left', 900);
    // Mute and menu
    button(W - 150, 22, 50, 36, Sound.isMuted() ? '🔇' : '🔊', () => Sound.setMuted(!Sound.isMuted()), { size: 18 });
    button(W - 92, 22, 70, 36, 'Menu', menuPressed, { size: 15 });

    // Players this hole
    const rows = s.players.length;
    rr(10, 80, 210, 14 + rows * 26, 12);
    ctx.fillStyle = 'rgba(10,24,12,0.7)';
    ctx.fill();
    const tot = R.totals(s);
    s.players.forEach((p, i) => {
      const y = 98 + i * 26;
      ctx.beginPath(); ctx.arc(26, y, 6, 0, Math.PI * 2); ctx.fillStyle = p.color; ctx.fill();
      const away = mode === 'online' && room && room.seats[i] && !room.seats[i].connected;
      text(p.name + (away ? ' (away)' : ''), 40, y, 14, i === s.turn ? '#ffd23f' : away ? '#8aa486' : '#fff', 'left', 800);
      const bb = s.balls[i];
      text(bb.done ? `${bb.strokes}✓` : `${bb.strokes}`, 172, y, 14, '#fff', 'right', 800);
      text(fmtToPar(tot[i].toPar), 208, y, 13, '#c8dcc4', 'right', 700);
    });

    // Online: whose turn, and the skip button for the host
    if (mode === 'online' && room && s.phase === 'play') {
      let msg;
      let color = '#fff';
      if (netStatus !== 'open') { msg = 'Reconnecting…'; color = '#ffd2a0'; }
      else if (anim || queue.length) msg = null;
      else if (room.turn === room.you) { msg = 'Your turn'; color = '#9dff9d'; }
      else if (s.turn != null) {
        const seat = room.seats[s.turn];
        msg = seat && !seat.connected ? `Waiting for ${s.players[s.turn].name} (away)` : `Waiting for ${s.players[s.turn].name}`;
      }
      if (msg) {
        rr(W / 2 - 200, 80, 400, 40, 12);
        ctx.fillStyle = 'rgba(10,24,12,0.8)';
        ctx.fill();
        text(msg, W / 2, 101, 18, color, 'center', 900);
      }
      if (room.canSkip && room.you === room.host && !anim) button(W / 2 + 210, 80, 150, 40, `Skip ${s.players[s.turn].name}`, () => net.skip(), { size: 15, fill: 'rgba(232,68,58,0.7)' });
    }
  }

  function drawBanner(dt) {
    if (!banner) return;
    if (panelOpen()) { banner = null; return; }
    banner.t += dt;
    const life = 2.2;
    if (banner.t > life) { banner = null; return; }
    const a = Math.min(1, banner.t * 5, (life - banner.t) * 3);
    ctx.globalAlpha = a;
    const size = banner.small ? 34 : banner.big ? 64 : 48;
    ctx.font = `900 ${size}px ${FONT}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineWidth = 8;
    ctx.lineJoin = 'round';
    ctx.strokeStyle = 'rgba(0,0,0,0.55)';
    ctx.strokeText(banner.text, W / 2, H / 2 - 40);
    ctx.fillStyle = banner.big ? '#ffd23f' : '#fff';
    ctx.fillText(banner.text, W / 2, H / 2 - 40);
    if (banner.sub) {
      ctx.font = `800 20px ${FONT}`;
      ctx.lineWidth = 5;
      ctx.strokeText(banner.sub, W / 2, H / 2 + 6);
      ctx.fillStyle = '#fff';
      ctx.fillText(banner.sub, W / 2, H / 2 + 6);
    }
    ctx.globalAlpha = 1;
  }

  // Behind the menus: the first hole, slowly drifting.
  function drawBackdrop() {
    const hole = HOLES[(Math.floor(clock / 12)) % HOLES.length];
    const t = (clock % 12) / 12;
    cam.s = 2.6;
    cam.x = lerp(hole.tee[0] + 60, hole.pin[0] - 40, t);
    cam.y = lerp(hole.tee[1], hole.pin[1], t);
    drawCourse(hole);
    ctx.fillStyle = 'rgba(10,30,12,0.35)';
    ctx.fillRect(0, 0, W, H);
  }

  // -------------------------------------------------------------------- loop

  let last = performance.now() / 1000;
  function frame() {
    const now = performance.now() / 1000;
    const dt = Math.min(0.1, now - last);
    last = now;
    clock += dt;
    buttons = [];
    if (shown) {
      updateAnim(dt);
      if (canSwing()) updateSwing(dt);
      updateCamera(dt);
      drawCourse(holeNow());
      drawAim();
      drawBalls();
      drawHud();
      drawMeter();
      drawBanner(dt);
    } else {
      drawBackdrop();
    }
    if (window.LINKS_VERSION) text(`v${window.LINKS_VERSION}`, W - 10, H - 9, 12, 'rgba(255,255,255,0.5)', 'right', 600);
    requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);

  // ----------------------------------------------------------------- start

  // Read the room link (if any) before anything can change the address.
  const linkCode = Online ? Online.roomFromUrl() : null;
  renderMenu();
  if (!Online) {
    onlineReason = 'Online play needs the arcade; open this game from the arcade portal.';
    renderMenu();
  } else {
    const code = linkCode;
    const reason = Online.unavailableReason();
    if (reason) { onlineReason = reason; renderMenu(); }
    Online.check().then((r) => {
      onlineOk = r.ok;
      onlineReason = r.reason || '';
      if (!shown && mode !== 'online' && !code) renderMenu();
      if (code && r.ok) {
        mode = 'online';
        const n = connectOnline();
        if (!n.resume(code)) openJoin();
      } else if (code) {
        toast(r.reason, 5000);
      }
    });
  }

  // Hooks for automated playtesting (index.html#debug).
  if (DEBUG) {
    window.LINKS = {
      get shown() { return shown; },
      get room() { return room; },
      get mode() { return mode; },
      get busy() { return !!anim || queue.length > 0; },
      get swing() { return swing; },
      get canSwing() { return canSwing(); },
      panel: () => PANELS.find((p) => !$(p).hidden) || (!$('pass').hidden ? 'pass' : null),
      startLocal,
      speed(n) { animSpeed = n; },
      // Takes a shot as if the meter were clicked at these values.
      shoot(input) { if (!canSwing()) return false; swing.club = input.club; swing.aim = input.aim; fire(input.power, input.accuracy || 0); return true; },
      next() { $('c-next').click(); },
      pass() { $('pass').hidden = true; lastShooter = passFor; },
    };
  }
})();

// Мультиплеер (комната на двоих через PeerJS).
// Каждое утро игроки держат свои ходы при себе. Нажав «Начать волну», игрок кладёт итог своей
// подготовки в presence. Когда у обоих готово, каждый берёт поле соперника из его presence и
// считает волну у себя: симуляция детерминирована, поэтому у обоих выходит один и тот же бой.
const MP = (function () {
  'use strict';
  const C = Core, B = C.BAL;

  let mp = null; // { code, role, ready, room, oppPeer, lost, started, offSince }
  let roomP = null;
  let timer = null;
  let hooks = null;

  const shareUrl = () => location.href.split('#')[0];
  const newCode = () => String(1000 + Math.floor(Math.random() * 9000));
  const num = (v, d) => typeof v === 'number' && isFinite(v) ? v : d;

  function init(h) {
    hooks = h;
    if (!timer) timer = setInterval(mpTick, 1000);
  }

  // Комната на двоих через PeerJS: браузеры соединяются напрямую,
  // сервер PeerJS только знакомит их; при сложной сети трафик идёт через их TURN.
  function peerRoom() {
    if (typeof Peer === 'undefined') return null;
    const q = new URLSearchParams(location.search);
    const opts = q.get('peerhost') ? { host: q.get('peerhost'), port: +q.get('peerport') || 9000, path: '/', secure: false } : {};
    return { join(name, role) { return new Promise((resolve, reject) => {
      const hostId = 'zastava-v1-' + name;
      const peer = role === 'host' ? new Peer(hostId, opts) : new Peer(opts);
      // other — последнее известное состояние соперника: при обрыве оно НЕ стирается,
      // чтобы после переподключения игра продолжилась с того же места
      let conn = null, mine = {}, other = null, oppId = null, paired = null, cur = Object.freeze([]);
      let left = false, done = false, tries = 0, seen = 0, lastDial = 0, ever = false;
      const subs = [];
      const snap = () => { const a = [{ peer: peer.id, isMe: true, sameTab: true, presence: Object.freeze({ ...mine }) }];
        if (other && oppId) a.push({ peer: oppId, isMe: false, sameTab: false, presence: other }); return Object.freeze(a); };
      const fire = () => { cur = snap(); setTimeout(() => subs.slice().forEach(f => f({ peers: cur })), 0); };
      const open = () => !!(conn && conn.open);
      const send = () => { if (open()) try { conn.send({ t: 'p', pr: mine }); } catch (e) {} };
      const attach = c => {
        const old = conn; conn = c;
        if (old && old !== c) try { old.close(); } catch (e) {}
        c.on('open', () => { if (conn !== c) return; ever = true; seen = Date.now(); send(); fire(); });
        c.on('data', d => { if (conn !== c) return; seen = Date.now(); if (d && d.t === 'p' && d.pr && typeof d.pr === 'object') { oppId = c.peer; other = Object.freeze({ ...d.pr }); fire(); } });
        c.on('close', () => { if (conn === c) { conn = null; fire(); } });
        c.on('error', () => {});
      };
      // гость сам набирает хозяина заново, не чаще раза в 3 с
      const dial = force => {
        if (left || role === 'host' || open() || peer.disconnected || peer.destroyed) return;
        if (!force && Date.now() - lastDial < 3000) return;
        lastDial = Date.now();
        try { attach(peer.connect(hostId, { reliable: true })); } catch (e) {}
      };
      const revive = () => { if (!left && peer.disconnected && !peer.destroyed) try { peer.reconnect(); } catch (e) {} };
      const api = {
        presence(p) { mine = { ...mine, ...p }; for (const k in p) if (p[k] === null) delete mine[k]; send(); fire(); return Promise.resolve(); },
        peers() { return cur; },
        onPeers(f) {
          subs.push(f);
          setTimeout(() => { if (subs.includes(f)) f({ peers: cur }); }, 0);
          return () => { const i = subs.indexOf(f); if (i >= 0) subs.splice(i, 1); };
        },
        leave() {
          left = true;
          clearInterval(beat);
          document.removeEventListener('visibilitychange', vis);
          removeEventListener('online', vis);
          try { peer.destroy(); } catch (e) {}
          return Promise.resolve();
        },
        linked() { return open() && Date.now() - seen < 10000; },
        _drop() { try { conn && conn.close(); } catch (e) {} },
      };
      // пульс каждые 2,5 с: шлём своё состояние; зависшее соединение закрываем и набираем заново
      const beat = setInterval(() => {
        if (left) return;
        revive(); send();
        if (open() && seen && Date.now() - seen > 15000) { try { conn.close(); } catch (e) {} conn = null; fire(); }
        if (!open()) dial();
      }, 2500);
      // телефон вернулся из фона или экран включился — сразу проверяем связь
      const vis = () => { if (document.hidden || left) return; revive(); send(); dial(true); };
      document.addEventListener('visibilitychange', vis);
      addEventListener('online', vis);
      peer.on('open', () => { cur = snap(); if (role !== 'host') dial(true); if (!done) { done = true; resolve(api); } });
      peer.on('connection', c => {
        // хозяин принимает только своего соперника (в том числе когда он переподключается)
        if (role !== 'host' || (paired && c.peer !== paired)) { c.on('open', () => c.close()); return; }
        paired = c.peer; attach(c);
      });
      peer.on('error', e => {
        if (e && e.type === 'peer-unavailable' && role !== 'host') { if (ever || tries++ < 45) setTimeout(() => dial(true), 2500); return; }
        if (!done) { done = true; reject(e); }
      });
      peer.on('disconnected', () => setTimeout(revive, 1000));
    }); } };
  }

  function getRoom() {
    if (!roomP) roomP = Promise.resolve(peerRoom()).catch(() => null);
    return roomP;
  }

  function mpOpp() {
    if (!mp || !mp.room) return null;
    const ps = mp.room.peers().filter(p => !p.isMe && p.presence && p.presence.code === mp.code && p.presence.role !== mp.role);
    if (mp.oppPeer) return ps.find(p => p.peer === mp.oppPeer) || null;
    return ps.sort((a, b) => a.peer < b.peer ? -1 : 1)[0] || null;
  }

  // есть ли сейчас живая связь с соперником
  function linkOk() { return !(mp && mp.room && mp.room.linked) || mp.room.linked(); }
  function myPeer() { return mp?.room?.peers().find(p => p.isMe && p.sameTab)?.peer || null; }

  const validMode = m => m === 'prophet' || (m && C.KITS && C.KITS[m]);

  async function joinGame(code, role, opts) {
    hooks.setMode('mp');
    const gameMode = (opts && validMode(opts.mode)) ? opts.mode : 'prophet';
    mp = { code, role, gameMode, ready: false, room: null, oppPeer: null, lost: false, started: false, offSince: 0 };
    const room = await getRoom();
    if (!room) { hooks.onShowNoRoom(); return; }
    let r;
    try { r = await room.join('z-' + code, role); }
    catch (e) {
      if (role === 'host' && e && e.type === 'unavailable-id' && mp && mp.code === code) { hooks.onShowHost(); return; }
      hooks.onShowNoRoom(); return;
    }
    if (!mp || mp.code !== code) { r.leave(); return; }
    mp.room = r;
    const initPr = { v: 2, code, role, day: 0, ready: false, st: null, with: null };
    if (role === 'host') initPr.mode = gameMode;
    r.presence(initPr).catch(() => {});
    r.onPeers(() => mpUpdate());
    mpUpdate();
  }

  function leaveGame() {
    if (mp && mp.room) mp.room.leave().catch(() => {});
    mp = null;
    try { history.replaceState(null, '', ' '); } catch (e) {}
  }

  function mpUpdate() {
    if (!mp || !mp.room) return;
    const opp = mpOpp();
    if (!mp.started) {
      if (!opp) return;
      if (mp.role === 'host') {
        mp.oppPeer = opp.peer; mp.started = true;
        mp.room.presence({ with: opp.peer, mode: mp.gameMode }).catch(() => {});
        mpStart(mp.gameMode);
      } else {
        const me = myPeer();
        if (opp.presence.with && me && opp.presence.with === me) {
          mp.oppPeer = opp.peer; mp.started = true;
          const m = validMode(opp.presence.mode) ? opp.presence.mode : 'prophet';
          mp.gameMode = m;
          mpStart(m);
        } else if (opp.presence.with && me && opp.presence.with !== me) hooks.onShowBusy();
      }
      return;
    }
    if (!opp) { if (!mp.lost) { mp.lost = true; hooks.onToast('Соперник отключился', true, 3500); hooks.onRenderPanel(); } return; }
    if (mp.lost) { mp.lost = false; hooks.onRenderPanel(); }
    mpCheck();
  }

  function mpStart(gameMode) {
    mp.started = true;
    mp.room.presence({ day: 1, ready: false, st: null }).catch(() => {});
    hooks.onStart({ code: mp.code, role: mp.role, mode: gameMode || mp.gameMode || 'prophet' });
  }

  function mySt() {
    const g = hooks.getGame(), s = g.sides[0];
    return {
      mode: s.mode, palette: s.palette, rerollsLeft: s.rerollsLeft || 0,
      coins: s.coins, influence: s.influence, conn: s.conn, bonus: s.bonus,
      trust: s.trust, trustMax: s.trustMax, upg: s.upg,
      nextId: s.nextId, ordered: s.ordered, earnedTotal: s.earnedTotal,
      shops: s.shops.map(({ id, type, up, col, side, row, builtDay, invested, spentTodayDay, spentToday }) =>
        ({ id, type, up, col, side, row, builtDay, invested, spentTodayDay, spentToday })),
    };
  }

  function applyOpp(st) {
    const g = hooks.getGame(), o = g.sides[1], U = B.council.upgrades;
    if (validMode(st.mode)) o.mode = st.mode;
    if (Array.isArray(st.palette) && st.palette.length === 6 && st.palette.every(t => C.TYPES.includes(t))) {
      o.palette = st.palette.slice();
    }
    if (typeof st.rerollsLeft === 'number') o.rerollsLeft = Math.max(0, st.rerollsLeft | 0);
    o.coins = num(st.coins, o.coins); o.influence = num(st.influence, o.influence);
    o.conn = num(st.conn, o.conn) | 0; o.bonus = num(st.bonus, o.bonus);
    o.trust = num(st.trust, o.trust); o.trustMax = num(st.trustMax, o.trustMax);
    o.earnedTotal = num(st.earnedTotal, o.earnedTotal); o.nextId = num(st.nextId, o.nextId) | 0;
    const up = st.upg || {};
    for (const k of Object.keys(U)) o.upg[k] = Math.max(0, Math.min(3, num(up[k], 0) | 0));
    o.ordered = (Array.isArray(st.ordered) ? st.ordered : []).filter(id => C.INTR[id]).slice(0, 40);
    const seen = new Set();
    o.shops = (Array.isArray(st.shops) ? st.shops : [])
      .filter(sh => sh && C.TYPES.includes(sh.type) && [1, -1].includes(sh.side) && [1, 2].includes(sh.row)
        && Number.isInteger(sh.col) && sh.col >= 0 && sh.col < 10
        && !seen.has(sh.col + ':' + sh.side + ':' + sh.row) && seen.add(sh.col + ':' + sh.side + ':' + sh.row))
      .slice(0, 40)
      .map(sh => ({
        id: num(sh.id, 0) | 0,
        type: sh.type,
        up: (sh.up === 'a' || sh.up === 'b') ? sh.up : false,
        col: sh.col,
        side: sh.side,
        row: sh.row,
        builtDay: num(sh.builtDay, 0),
        invested: num(sh.invested, 0),
        spentTodayDay: num(sh.spentTodayDay, 0),
        spentToday: num(sh.spentToday, 0),
      }));
  }

  // текст ожидания: ждём хода соперника или восстанавливаем связь
  function mpStatus() {
    if (!mp) return '';
    if (mp.lost) return 'Связь с соперником потеряна. Можно подождать или выйти в меню.';
    if (!linkOk()) return 'Нет связи с соперником, переподключаемся… ' + (mp.offSince ? Math.round((Date.now() - mp.offSince) / 1000) + ' с' : '');
    return 'Вы готовы. Ждём, пока соперник закончит подготовку…';
  }

  function mpTick() { // раз в секунду: следим за связью и обновляем подписи
    if (!hooks || hooks.getMode() !== 'mp' || !mp || !mp.started) return;
    const ok = linkOk();
    if (!ok && !mp.offSince) mp.offSince = Date.now();
    if (ok && mp.offSince) { if (Date.now() - mp.offSince > 5000) hooks.onToast('Связь с соперником восстановлена'); mp.offSince = 0; mpCheck(); }
    const st = hooks.getEl('mpStat'); if (st) st.textContent = mpStatus();
    const mm = hooks.getEl('mpMenu'); if (mm) mm.innerHTML = (mp.lost || (mp.offSince && Date.now() - mp.offSince > 45000)) ? '<button class="btn alt" style="width:100%" data-menu="1">Выйти в меню</button>' : '';
  }

  function mpReady() {
    const g = hooks.getGame();
    if (!mp || mp.ready || g.phase !== 'morning') return;
    mp.ready = true;
    mp.room?.presence({ day: g.day, ready: true, st: mySt() }).catch(() => {});
    hooks.onRenderPanel();
    mpCheck();
  }

  function mpCancelReady() {
    const g = hooks.getGame();
    if (!mp || !mp.ready || g.phase !== 'morning') return;
    mp.ready = false;
    mp.room?.presence({ day: g.day, ready: false, st: null }).catch(() => {});
    hooks.onRenderPanel();
  }

  function mpCheck() {
    const g = hooks.getGame();
    if (!mp || !mp.ready || g.phase !== 'morning') return;
    const opp = mpOpp(), pr = opp && opp.presence;
    if (!pr || pr.day !== g.day || !pr.ready || !pr.st) return;
    applyOpp(pr.st);
    mp.ready = false;
    hooks.onStartWave();
  }

  function resetDayReady(day) {
    if (!mp) return;
    mp.ready = false;
    mp.room?.presence({ day, ready: false, st: null }).catch(() => {});
  }

  return {
    init, shareUrl, newCode, peerRoom,
    getState: () => mp,
    isReady: () => !!(mp && mp.ready),
    isStarted: () => !!(mp && mp.started),
    joinGame, leaveGame, mpUpdate, mpStart, mpReady, mpCancelReady, mpCheck, mpTick,
    applyOpp, mySt, linkOk, mpStatus, mpOpp, resetDayReady,
    dropConnection: () => mp?.room?._drop?.(),
  };
})();

// Мультиплеер (комната на двоих через PeerJS).
// Хозяин задаёт масштаб (1× или ×3) и расу в presence.
// Каждый раунд игроки держат свои ходы при себе; по «Начать волну» кладут состояние в presence.
// Симуляция полностью детерминирована с независимым PRNG на каждую линию,
// поэтому у обоих игроков выходит один и тот же живой бой.
const MP = (function () {
  'use strict';
  const C = Core;

  let mp = null; // { code, role, scale, race, ready, room, oppPeer, lost, started, offSince }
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

  function peerRoom() {
    if (typeof Peer === 'undefined') return null;
    const q = new URLSearchParams(location.search);
    const opts = q.get('peerhost') ? { host: q.get('peerhost'), port: +q.get('peerport') || 9000, path: '/', secure: false } : {};
    return {
      join(name, role) {
        return new Promise((resolve, reject) => {
          const hostId = 'zastava-v2-' + name;
          const peer = role === 'host' ? new Peer(hostId, opts) : new Peer(opts);
          let conn = null, mine = {}, other = null, oppId = null, paired = null, cur = Object.freeze([]);
          let left = false, done = false, tries = 0, seen = 0, lastDial = 0, ever = false;
          const subs = [];
          const snap = () => {
            const a = [{ peer: peer.id, isMe: true, sameTab: true, presence: Object.freeze({ ...mine }) }];
            if (other && oppId) a.push({ peer: oppId, isMe: false, sameTab: false, presence: other });
            return Object.freeze(a);
          };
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
          const beat = setInterval(() => {
            if (left) return;
            revive(); send();
            if (open() && seen && Date.now() - seen > 15000) { try { conn.close(); } catch (e) {} conn = null; fire(); }
            if (!open()) dial();
          }, 2500);
          const vis = () => { if (document.hidden || left) return; revive(); send(); dial(true); };
          document.addEventListener('visibilitychange', vis);
          addEventListener('online', vis);
          peer.on('open', () => { cur = snap(); if (role !== 'host') dial(true); if (!done) { done = true; resolve(api); } });
          peer.on('connection', c => {
            if (role !== 'host' || (paired && c.peer !== paired)) { c.on('open', () => c.close()); return; }
            paired = c.peer; attach(c);
          });
          peer.on('error', e => {
            if (e && e.type === 'peer-unavailable' && role !== 'host') { if (ever || tries++ < 45) setTimeout(() => dial(true), 2500); return; }
            if (!done) { done = true; reject(e); }
          });
          peer.on('disconnected', () => setTimeout(revive, 1000));
        });
      },
    };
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

  function linkOk() { return !(mp && mp.room && mp.room.linked) || mp.room.linked(); }
  function myPeer() { return mp?.room?.peers().find(p => p.isMe && p.sameTab)?.peer || null; }

  const validRace = r => (r === 'prophet' || (r && C.RACE_BY_ID[r])) ? r : 'prophet';

  async function joinGame(code, role, opts) {
    opts = opts || {};
    hooks.setMode('mp');
    const scale = opts.scale === 3 ? 3 : 1;
    const race = validRace(opts.race);
    mp = { code, role, scale, race, ready: false, room: null, oppPeer: null, lost: false, started: false, offSince: 0 };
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
    const initPr = { v: 2, code, role, wave: 0, ready: false, st: null, with: null };
    if (role === 'host') {
      initPr.scale = scale;
      initPr.race = race;
    }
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
        mp.oppPeer = opp.peer;
        mp.started = true;
        mp.room.presence({ with: opp.peer, scale: mp.scale, race: mp.race }).catch(() => {});
        mpStart(mp.scale, mp.race);
      } else {
        const me = myPeer();
        if (opp.presence.with && me && opp.presence.with === me) {
          mp.oppPeer = opp.peer;
          mp.started = true;
          const sc = opp.presence.scale === 3 ? 3 : 1;
          const rc = validRace(opp.presence.race);
          mp.scale = sc;
          mp.race = rc;
          mpStart(sc, rc);
        } else if (opp.presence.with && me && opp.presence.with !== me) {
          hooks.onShowBusy();
        }
      }
      return;
    }
    if (!opp) {
      if (!mp.lost) { mp.lost = true; hooks.onToast('Соперник отключился', true, 3500); hooks.onRenderPanel(); }
      return;
    }
    if (mp.lost) { mp.lost = false; hooks.onRenderPanel(); }
    mpCheck();
  }

  function mpStart(scale, race) {
    mp.started = true;
    mp.room.presence({ wave: 1, ready: false, st: null }).catch(() => {});
    hooks.onStart({ code: mp.code, scale, race, role: mp.role });
  }

  function mySt() {
    const g = hooks.getGame();
    const s = g.sides[0];
    return {
      raceId: s.raceId,
      palette: s.palette.slice(),
      rerollsLeft: s.rerollsLeft || 0,
      gold: s.gold,
      lumber: s.lumber,
      income: s.income,
      foodCap: s.foodCap,
      wisps: s.wisps,
      lumberLv: s.lumberLv,
      farmLv: s.farmLv,
      kingHp: s.kingHp,
      kingMaxHp: s.kingMaxHp,
      kingUpg: { hp: s.kingUpg.hp, atk: s.kingUpg.atk, regen: s.kingUpg.regen },
      healsLeft: s.healsLeft,
      earnedTotal: s.earnedTotal,
      sentTotal: s.sentTotal,
      nextId: s.nextId,
      ordered: s.ordered.slice(),
      units: s.units.map(({ id, typeId, col, row, builtWave, invested, spentWave, spentAmount }) =>
        ({ id, typeId, col, row, builtWave, invested, spentWave, spentAmount })),
    };
  }

  function applyOpp(st) {
    const g = hooks.getGame();
    const o = g.sides[1];
    const cfg = C.scaleCfg(g.scale);
    o.gold = num(st.gold, o.gold);
    o.lumber = num(st.lumber, o.lumber);
    o.income = num(st.income, o.income);
    o.foodCap = Math.max(cfg.startFoodCap, Math.min(cfg.maxFoodCap, num(st.foodCap, o.foodCap) | 0));
    o.wisps = Math.max(0, Math.min(C.ECONOMY.wispMax, num(st.wisps, o.wisps) | 0));
    o.lumberLv = Math.max(0, Math.min(C.ECONOMY.lumberUpgrades.length, num(st.lumberLv, o.lumberLv) | 0));
    o.farmLv = Math.max(0, num(st.farmLv, o.farmLv) | 0);
    o.kingMaxHp = Math.max(100, num(st.kingMaxHp, o.kingMaxHp));
    o.kingHp = Math.max(0, Math.min(o.kingMaxHp, num(st.kingHp, o.kingHp)));
    const ku = st.kingUpg || {};
    o.kingUpg = {
      hp: Math.max(0, Math.min(cfg.kingUpgMax, num(ku.hp, 0) | 0)),
      atk: Math.max(0, Math.min(cfg.kingUpgMax, num(ku.atk, 0) | 0)),
      regen: Math.max(0, Math.min(cfg.kingUpgMax, num(ku.regen, 0) | 0)),
    };
    o.healsLeft = Math.max(0, Math.min(10, num(st.healsLeft, o.healsLeft) | 0));
    o.earnedTotal = num(st.earnedTotal, o.earnedTotal);
    o.sentTotal = Math.max(0, num(st.sentTotal, o.sentTotal) | 0);
    o.nextId = Math.max(1, num(st.nextId, o.nextId) | 0);
    if (st.raceId === 'prophet' || (st.raceId && C.RACE_BY_ID[st.raceId])) o.raceId = st.raceId;
    if (typeof st.rerollsLeft === 'number') {
      o.rerollsLeft = Math.max(0, Math.min(C.PROPHET_CFG.rerollsMax, st.rerollsLeft | 0));
    }
    if (Array.isArray(st.palette) && st.palette.length === 6 && st.palette.every(id => C.FIGHTERS[id])) {
      o.palette = st.palette.slice();
    }
    o.ordered = (Array.isArray(st.ordered) ? st.ordered : []).filter(id => C.MERC_BY_ID[id]).slice(0, 60);

    const seen = new Set();
    o.units = (Array.isArray(st.units) ? st.units : [])
      .filter(u => u && C.FIGHTERS[u.typeId]
        && Number.isInteger(u.col) && u.col >= 0 && u.col < C.GRID.cols
        && Number.isInteger(u.row) && u.row >= 0 && u.row < C.GRID.buildRows
        && !seen.has(u.col + ':' + u.row) && seen.add(u.col + ':' + u.row))
      .slice(0, 80)
      .map(u => ({
        id: num(u.id, 0) | 0,
        typeId: u.typeId,
        col: u.col,
        row: u.row,
        builtWave: num(u.builtWave, 1),
        invested: num(u.invested, 0),
        spentWave: num(u.spentWave, 1),
        spentAmount: num(u.spentAmount, 0),
      }));
  }

  function mpStatus() {
    if (!mp) return '';
    if (mp.lost) return 'Связь с соперником потеряна. Подождите или выйдите в меню.';
    if (!linkOk()) return 'Нет связи с соперником, переподключаемся… ' + (mp.offSince ? Math.round((Date.now() - mp.offSince) / 1000) + ' с' : '');
    return 'Вы готовы. Ждём, пока соперник закончит расстановку…';
  }

  function mpTick() {
    if (!hooks || hooks.getMode() !== 'mp' || !mp || !mp.started) return;
    const ok = linkOk();
    if (!ok && !mp.offSince) mp.offSince = Date.now();
    if (ok && mp.offSince) {
      if (Date.now() - mp.offSince > 5000) hooks.onToast('Связь восстановлена');
      mp.offSince = 0;
      mpCheck();
    }
    const st = hooks.getEl('mpStat');
    if (st) st.textContent = mpStatus();
    const mm = hooks.getEl('mpMenu');
    if (mm) mm.innerHTML = (mp.lost || (mp.offSince && Date.now() - mp.offSince > 45000)) ? '<button class="btn alt" style="width:100%" data-menu="1">Выйти в меню</button>' : '';
  }

  function mpReady() {
    const g = hooks.getGame();
    if (!mp || mp.ready || g.phase !== 'morning') return;
    mp.ready = true;
    mp.room?.presence({ wave: g.wave, ready: true, st: mySt() }).catch(() => {});
    hooks.onRenderPanel();
    mpCheck();
  }

  function mpCancelReady() {
    const g = hooks.getGame();
    if (!mp || !mp.ready || g.phase !== 'morning') return;
    mp.ready = false;
    mp.room?.presence({ wave: g.wave, ready: false, st: null }).catch(() => {});
    hooks.onRenderPanel();
  }

  function mpCheck() {
    const g = hooks.getGame();
    if (!mp || !mp.ready || g.phase !== 'morning') return;
    const opp = mpOpp(), pr = opp && opp.presence;
    if (!pr || pr.wave !== g.wave || !pr.ready || !pr.st) return;
    applyOpp(pr.st);
    mp.ready = false;
    hooks.onStartWave();
  }

  function resetWaveReady(wave) {
    if (!mp) return;
    mp.ready = false;
    mp.room?.presence({ wave, ready: false, st: null }).catch(() => {});
  }

  return {
    init, shareUrl, newCode, peerRoom,
    getState: () => mp,
    isReady: () => !!(mp && mp.ready),
    isStarted: () => !!(mp && mp.started),
    joinGame, leaveGame, mpUpdate, mpStart, mpReady, mpCancelReady, mpCheck, mpTick,
    applyOpp, mySt, linkOk, mpStatus, mpOpp, resetWaveReady,
    dropConnection: () => mp?.room?._drop?.(),
  };
})();
